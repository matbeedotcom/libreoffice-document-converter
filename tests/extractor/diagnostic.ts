/**
 * Diagnostic script to probe what LOK returns for a PDF.
 * Run with: npx tsx tests/extractor/diagnostic.ts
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

const TEST_PDF = join(__dirname, '..', 'Test_NAPA.pdf');

async function main() {
  console.log('=== LOK PDF Diagnostic ===\n');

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
    const docType = lok.documentGetDocumentType(docPtr);
    console.log('documentType:', docType, '(3=Draw)');

    const numParts = lok.documentGetParts(docPtr);
    console.log('numParts (pages):', numParts);

    lok.documentInitializeForRendering(docPtr);

    for (let page = 0; page < Math.min(numParts, 2); page++) {
      console.log(`\n--- Page ${page} ---`);

      lok.documentSetPart(docPtr, page);

      const docSize = lok.documentGetDocumentSize(docPtr);
      console.log('  documentSize:', docSize);

      // Try getAllText
      const allText = lok.getAllText(docPtr);
      console.log('  getAllText():', allText ? `"${allText.substring(0, 200)}..."` : 'null/empty');
      console.log('  getAllText length:', allText?.length ?? 0);

      // Try getTextSelection without selecting first
      const textSel1 = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      console.log('  getTextSelection (no select):', textSel1 ? `"${textSel1.substring(0, 100)}"` : 'null/empty');

      // Try SelectAll + getTextSelection
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
      const textSel2 = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      console.log('  SelectAll -> getTextSelection:', textSel2 ? `"${textSel2.substring(0, 200)}"` : 'null/empty');
      console.log('  SelectAll -> getTextSelection length:', textSel2?.length ?? 0);

      // Escape
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);

      // Try Tab navigation to shapes
      console.log('\n  Shape navigation:');
      lok.enableSyncEvents();
      lok.registerCallback(docPtr);
      lok.clearCallbackQueue();

      // Press Tab to select first shape
      lok.postKeyEvent(docPtr, 0, 0, 0x0F09); // Tab
      lok.flushCallbacks(docPtr);
      const tabEvents = lok.pollAllCallbacks();
      console.log('  After Tab: got', tabEvents.length, 'events');
      for (const e of tabEvents.slice(0, 8)) {
        console.log(`    [${e.typeName}] ${e.payload.substring(0, 100)}`);
      }

      // Try entering the shape (Enter key)
      lok.clearCallbackQueue();
      lok.postKeyEvent(docPtr, 0, 13, 1280); // Enter
      lok.flushCallbacks(docPtr);
      const enterEvents = lok.pollAllCallbacks();
      console.log('  After Enter: got', enterEvents.length, 'events');
      for (const e of enterEvents.slice(0, 8)) {
        console.log(`    [${e.typeName}] ${e.payload.substring(0, 100)}`);
      }

      // Now try SelectAll inside the shape
      lok.clearCallbackQueue();
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
      const innerText = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      console.log('  Enter -> SelectAll -> getTextSelection:', innerText ? `"${innerText.substring(0, 200)}"` : 'null/empty');
      console.log('  Enter -> SelectAll -> getTextSelection length:', innerText?.length ?? 0);

      // Check state changes for font info
      const states = lok.pollStateChanges();
      console.log('  State changes:', states.size, 'entries');
      for (const [k, v] of states) {
        const shortV = v.substring(0, 60);
        console.log(`    ${k} = ${shortV}`);
      }

      // Escape back
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);

      lok.disableSyncEvents();
      lok.unregisterCallback(docPtr);
    }

  } finally {
    lok.documentDestroy(docPtr);
    try { mod.FS.unlink(inputPath); } catch { /* ignore */ }
    try { mod.FS.rmdir('/tmp/diag'); } catch { /* ignore */ }
    await converter.destroy();
  }
}

main().catch((err: Error) => {
  console.error('❌ Diagnostic failed:', err);
  console.error(err.stack);
  process.exit(1);
});
