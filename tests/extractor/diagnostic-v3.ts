/**
 * Diagnostic v3: Try Search-based text extraction and other methods
 */

import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { LibreOfficeConverter } from '../../src/converter-node.js';
import type { WasmLoaderModule } from '../../src/types.js';

const require = createRequire(import.meta.url);
const wasmLoader = require('../../wasm/loader.cjs') as WasmLoaderModule;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const TEST_PDF = join(__dirname, '..', '300_orenda_lease.pdf');

async function main() {
  console.log('=== PDF Extraction Diagnostic v3 ===\n');

  const converter = new LibreOfficeConverter({
    wasmPath: join(__dirname, '..', '..', 'wasm'),
    verbose: false,
    wasmLoader,
  });
  await converter.initialize();

  const lok = converter.getLokBindings()!;
  const mod = converter.getModule()!;

  const pdfBuffer = readFileSync(TEST_PDF);
  const inputPath = '/tmp/diag/doc.pdf';
  try { mod.FS.mkdir('/tmp/diag'); } catch { /* exists */ }
  mod.FS.writeFile(inputPath, new Uint8Array(pdfBuffer));

  const docPtr = lok.documentLoad(inputPath);
  console.log('docPtr:', docPtr);

  try {
    lok.documentInitializeForRendering(docPtr);
    const viewId = lok.createView(docPtr);
    lok.setView(docPtr, viewId);
    lok.enableSyncEvents();
    lok.registerCallback(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Edit');
    lok.flushCallbacks(docPtr);

    const docType = lok.documentGetDocumentType(docPtr);
    const numParts = lok.documentGetParts(docPtr);
    console.log(`documentType: ${docType}, pages: ${numParts}`);

    lok.documentSetPart(docPtr, 0);
    const docSize = lok.documentGetDocumentSize(docPtr);
    console.log('Page 0 size:', docSize);

    // ====== STRATEGY 1: Search for common words ======
    console.log('\n=== STRATEGY 1: Search for Text ===');

    const searchTerms = ['the', 'and', 'lease', 'agreement', 'property'];
    for (const term of searchTerms) {
      lok.clearCallbackQueue();

      // Use .uno:ExecuteSearch command
      const searchArgs = JSON.stringify({
        SearchItem: {
          SearchString: { type: 'string', value: term },
          Backward: { type: 'boolean', value: false },
          SearchAll: { type: 'boolean', value: true },
        }
      });
      lok.postUnoCommand(docPtr, '.uno:ExecuteSearch', searchArgs, true);
      lok.flushCallbacks(docPtr);

      const events = lok.pollAllCallbacks();
      const searchResultEvent = events.find(e => e.typeName === 'SEARCH_RESULT_SELECTION');
      const textSelEvent = events.find(e => e.typeName === 'TEXT_SELECTION');

      console.log(`  Search "${term}": ${events.length} events`);
      if (searchResultEvent) {
        console.log(`    SEARCH_RESULT: ${searchResultEvent.payload.substring(0, 200)}`);
      }
      if (textSelEvent) {
        console.log(`    TEXT_SELECTION: ${textSelEvent.payload.substring(0, 200)}`);
      }

      // Try to get selected text after search
      const selectedText = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      if (selectedText) {
        console.log(`    Selected: "${selectedText}"`);
      }
    }

    // ====== STRATEGY 2: Try Ctrl+A (SelectAll with modifier) ======
    console.log('\n=== STRATEGY 2: Different SelectAll approaches ===');

    // First escape any selection
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // Try .uno:SelectAll with notifyViewStates
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll', '', true);
    lok.flushCallbacks(docPtr);

    let events = lok.pollAllCallbacks();
    console.log(`SelectAll events: ${events.length}`);
    for (const e of events.slice(0, 10)) {
      console.log(`  [${e.typeName}] ${e.payload.substring(0, 100)}`);
    }

    let text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
    console.log(`getTextSelection after SelectAll: ${text ? `"${text.substring(0, 200)}"` : '(empty)'}`);

    // ====== STRATEGY 3: Get text via different mime types ======
    console.log('\n=== STRATEGY 3: Different MIME types ===');

    const mimeTypes = [
      'text/plain',
      'text/plain;charset=utf-8',
      'text/html',
      'text/rtf',
      'application/x-openoffice-embed-source-xml;windows_formatname="Star Embed Source (XML)"',
    ];

    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);

    for (const mime of mimeTypes) {
      try {
        const result = lok.getTextSelection(docPtr, mime);
        console.log(`  ${mime}: ${result ? `${result.length} chars` : '(empty)'}`);
        if (result && result.length > 0 && result.length < 500) {
          console.log(`    "${result}"`);
        }
      } catch (err) {
        console.log(`  ${mime}: error - ${(err as Error).message}`);
      }
    }

    // ====== STRATEGY 4: Check getPartInfo and getPartName ======
    console.log('\n=== STRATEGY 4: Part/Page Info ===');

    for (let i = 0; i < Math.min(3, numParts); i++) {
      lok.documentSetPart(docPtr, i);
      const partName = lok.getPartName(docPtr, i);
      const partInfo = lok.getPartInfo(docPtr, i);
      console.log(`  Part ${i}: name="${partName}", info=${partInfo?.substring(0, 100) || '(null)'}`);
    }

    // ====== STRATEGY 5: Try rendering to check if text is visible ======
    console.log('\n=== STRATEGY 5: Check if PDF renders with text ===');
    lok.documentSetPart(docPtr, 0);
    const rendered = lok.renderPageFullQuality(docPtr, 0, 72, 2000);
    console.log(`  Rendered page: ${rendered.width}x${rendered.height}`);

    // Save a small preview to check
    const { encodeImage } = await import('../../src/image-utils.js');
    const previewBuffer = await encodeImage(rendered.data, rendered.width, rendered.height, { format: 'png' });
    mod.FS.writeFile('/tmp/diag/page0.png', previewBuffer);
    console.log(`  Saved preview to /tmp/diag/page0.png`);

    // Copy to host filesystem
    const fs = await import('fs');
    fs.writeFileSync(join(__dirname, '..', '..', 'test-output', 'page0-preview.png'), previewBuffer);
    console.log(`  Copied to test-output/page0-preview.png`);

    // ====== STRATEGY 6: Try using .uno:Paste after SelectAll to see clipboard ======
    console.log('\n=== STRATEGY 6: Check clipboard/copy ===');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Copy');
    lok.flushCallbacks(docPtr);

    // getClipboard might work
    const clipboardTypes = ['text/plain;charset=utf-8', 'text/html'];
    for (const ctype of clipboardTypes) {
      try {
        // Note: getClipboard may not be available in all builds
        const clipResult = (lok as any).getClipboard?.(docPtr, ctype);
        console.log(`  Clipboard ${ctype}: ${clipResult ? `${clipResult.length} chars` : '(not available)'}`);
      } catch {
        console.log(`  Clipboard ${ctype}: (error or not available)`);
      }
    }

    lok.disableSyncEvents();
    lok.unregisterCallback(docPtr);

  } finally {
    lok.documentDestroy(docPtr);
    try { mod.FS.unlink(inputPath); } catch { /* ignore */ }
    try { mod.FS.rmdir('/tmp/diag'); } catch { /* ignore */ }
    await converter.destroy();
  }

  console.log('\n=== Diagnostic Complete ===');
  process.exit(0);
}

main().catch((err: Error) => {
  console.error('❌ Diagnostic failed:', err);
  console.error(err.stack);
  process.exit(1);
});
