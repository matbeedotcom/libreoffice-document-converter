/**
 * Diagnostic v8: Focus on what made getAllText work in v6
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
  console.log('=== PDF Extraction Diagnostic v8: Replicate v6 Success ===\n');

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

  try {
    lok.documentInitializeForRendering(docPtr);
    const viewId = lok.createView(docPtr);
    lok.setView(docPtr, viewId);
    lok.enableSyncEvents();
    lok.registerCallback(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Edit');
    lok.flushCallbacks(docPtr);

    lok.documentSetPart(docPtr, 0);
    const docSize = lok.documentGetDocumentSize(docPtr);
    console.log('Page size:', docSize);

    // Replicate exact v6 sequence that produced "LEASE "
    console.log('\n=== Replicating v6 sequence ===');

    // Step 1: Select and break
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    console.log('Step 1: Break done');

    // Step 2: Click positions (like v6 did)
    const positions = [
      { x: 1000, y: 1000 },
      { x: 6000, y: 1000 },
      { x: 1000, y: 3000 },
      { x: 6000, y: 3000 },
      { x: 1000, y: 5000 },
    ];
    for (const pos of positions) {
      lok.postMouseEvent(docPtr, 0, pos.x, pos.y, 1, 1, 0);
      lok.postMouseEvent(docPtr, 1, pos.x, pos.y, 1, 1, 0);
      lok.flushCallbacks(docPtr);
      lok.postKeyEvent(docPtr, 0, 13, 1280);
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
      lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
    }
    console.log('Step 2: Click positions done');

    // Step 3: SelectAll and Tab
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    for (let i = 0; i < 5; i++) {
      lok.postKeyEvent(docPtr, 0, 9, 0x0F09);
      lok.flushCallbacks(docPtr);
    }
    console.log('Step 3: Tab navigation done');

    // Step 4: Triple-click at center
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    const centerX = docSize.width / 2;
    lok.postMouseEvent(docPtr, 0, centerX, 2000, 3, 1, 0);
    lok.postMouseEvent(docPtr, 1, centerX, 2000, 3, 1, 0);
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    console.log('Step 4: Triple-click done');

    // Step 5: Second break attempt
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    console.log('Step 5: Second break done');

    // Step 6: NOW try getAllText
    console.log('\n=== Now getAllText ===');
    const allText = lok.getAllText(docPtr);
    console.log(`getAllText: ${allText ? `${allText.length} chars` : '(empty)'}`);
    if (allText) {
      console.log(`Content: "${allText}"`);
    }

    // Try with explicit SelectAll then getTextSelection
    console.log('\n=== Explicit SelectAll + getTextSelection ===');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);

    const sel1 = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
    console.log(`After SelectAll: ${sel1 ? `${sel1.length} chars - "${sel1}"` : '(empty)'}`);

    // Try without escape
    console.log('\n=== Multiple SelectAll without escape ===');
    for (let i = 0; i < 3; i++) {
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
      const sel = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      console.log(`  SelectAll ${i + 1}: ${sel ? `"${sel}"` : '(empty)'}`);
    }

    // Try clicking at known text position (based on typical lease doc layout)
    console.log('\n=== Click at likely text positions ===');
    const textPositions = [
      { x: 6120, y: 800, label: 'top center (likely title)' },
      { x: 1000, y: 1500, label: 'left margin area' },
      { x: 3000, y: 2000, label: 'body text start' },
      { x: 6000, y: 4000, label: 'body middle' },
    ];

    for (const pos of textPositions) {
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);

      // Single click first
      lok.clearCallbackQueue();
      lok.postMouseEvent(docPtr, 0, pos.x, pos.y, 1, 1, 0);
      lok.postMouseEvent(docPtr, 1, pos.x, pos.y, 1, 1, 0);
      lok.flushCallbacks(docPtr);

      let events = lok.pollAllCallbacks();
      const hasGraphic = events.some(e => e.typeName === 'GRAPHIC_SELECTION');
      const hasCursor = events.some(e => e.typeName === 'INVALIDATE_VISIBLE_CURSOR');

      if (hasGraphic || hasCursor) {
        console.log(`  ${pos.label}: Got ${hasGraphic ? 'GRAPHIC' : ''} ${hasCursor ? 'CURSOR' : ''}`);

        // Enter and SelectAll
        lok.postKeyEvent(docPtr, 0, 13, 1280);
        lok.flushCallbacks(docPtr);
        lok.postUnoCommand(docPtr, '.uno:SelectAll');
        lok.flushCallbacks(docPtr);

        const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
        if (text) {
          console.log(`    Text: "${text.substring(0, 100)}"`);
        }

        lok.postUnoCommand(docPtr, '.uno:Escape');
        lok.flushCallbacks(docPtr);
      } else {
        console.log(`  ${pos.label}: No selection`);
      }
    }

    // Final test: double-click should select word
    console.log('\n=== Double-click to select word ===');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    lok.clearCallbackQueue();
    lok.postMouseEvent(docPtr, 0, 6000, 1500, 2, 1, 0);
    lok.postMouseEvent(docPtr, 1, 6000, 1500, 2, 1, 0);
    lok.flushCallbacks(docPtr);

    const dblEvents = lok.pollAllCallbacks();
    console.log(`Double-click events: ${dblEvents.map(e => e.typeName).join(', ')}`);

    const dblText = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
    console.log(`Double-click text: ${dblText ? `"${dblText}"` : '(empty)'}`);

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
