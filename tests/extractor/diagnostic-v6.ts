/**
 * Diagnostic v6: Navigate through broken PDF objects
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
  console.log('=== PDF Extraction Diagnostic v6: Navigate Broken Objects ===\n');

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

    // Step 1: Select and break the PDF object
    console.log('=== Step 1: Break PDF ===');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    console.log('PDF broken into objects');

    // Escape to deselect
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // Step 2: Try clicking at the top-left corner to select first object
    console.log('\n=== Step 2: Click to select objects ===');

    const docSize = lok.documentGetDocumentSize(docPtr);
    console.log('Page size:', docSize);

    // Click near top of page where text likely starts
    const testPositions = [
      { x: 1000, y: 1000 },
      { x: 6000, y: 1000 },  // center-top
      { x: 1000, y: 3000 },
      { x: 6000, y: 3000 },
      { x: 1000, y: 5000 },
    ];

    for (const pos of testPositions) {
      lok.clearCallbackQueue();

      // Click to select
      lok.postMouseEvent(docPtr, 0, pos.x, pos.y, 1, 1, 0); // down
      lok.postMouseEvent(docPtr, 1, pos.x, pos.y, 1, 1, 0); // up
      lok.flushCallbacks(docPtr);

      const events = lok.pollAllCallbacks();
      const gs = events.find(e => e.typeName === 'GRAPHIC_SELECTION');

      if (gs && gs.payload !== 'EMPTY') {
        console.log(`  Click (${pos.x}, ${pos.y}): Selected object`);

        // Try to enter and get text
        lok.postKeyEvent(docPtr, 0, 13, 1280); // Enter
        lok.flushCallbacks(docPtr);

        lok.postUnoCommand(docPtr, '.uno:SelectAll');
        lok.flushCallbacks(docPtr);

        const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
        if (text && text.trim()) {
          console.log(`    TEXT: "${text.substring(0, 100)}"`);
        } else {
          // Check what type of object this is
          const stateEvents = lok.pollAllCallbacks();
          const context = stateEvents.find(e => e.payload.includes('.uno:Context='));
          if (context) {
            console.log(`    Context: ${context.payload}`);
          } else {
            console.log(`    (no text)`);
          }
        }

        lok.postUnoCommand(docPtr, '.uno:Escape');
        lok.flushCallbacks(docPtr);
        lok.postUnoCommand(docPtr, '.uno:Escape');
        lok.flushCallbacks(docPtr);
      } else {
        console.log(`  Click (${pos.x}, ${pos.y}): No selection`);
      }
    }

    // Step 3: Select all, then use Tab to navigate within selection
    console.log('\n=== Step 3: Navigate within multi-selection ===');

    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);

    let events = lok.pollAllCallbacks();
    console.log('SelectAll events:', events.map(e => e.typeName).join(', '));

    // Try Tab while objects are selected
    for (let i = 0; i < 5; i++) {
      lok.clearCallbackQueue();
      lok.postKeyEvent(docPtr, 0, 9, 0x0F09); // Tab
      lok.flushCallbacks(docPtr);

      events = lok.pollAllCallbacks();
      if (events.length > 0) {
        console.log(`  Tab ${i}: ${events.length} events - ${events.map(e => e.typeName).slice(0, 3).join(', ')}`);
      }
    }

    // Step 4: Try clicking directly where text should be, then triple-click to select paragraph
    console.log('\n=== Step 4: Triple-click for paragraph selection ===');

    // First escape
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // Triple-click at center of page
    const centerX = docSize.width / 2;
    const centerY = 2000; // Near top

    lok.clearCallbackQueue();
    lok.postMouseEvent(docPtr, 0, centerX, centerY, 3, 1, 0); // triple-click down
    lok.postMouseEvent(docPtr, 1, centerX, centerY, 3, 1, 0); // triple-click up
    lok.flushCallbacks(docPtr);

    events = lok.pollAllCallbacks();
    console.log(`Triple-click events: ${events.map(e => e.typeName).join(', ')}`);

    const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
    console.log(`Triple-click text: ${text ? `"${text.substring(0, 200)}"` : '(empty)'}`);

    // Step 5: Check if breaking again helps (recursive break)
    console.log('\n=== Step 5: Try recursive break ===');

    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);

    // Break again
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);

    events = lok.pollAllCallbacks();
    console.log(`Second break: ${events.length} events`);

    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);

    events = lok.pollAllCallbacks();
    const contextEvent = events.find(e => e.payload.includes('.uno:Context='));
    if (contextEvent) {
      console.log(`After second break: ${contextEvent.payload}`);
    }

    // Step 6: Try getAllText after all breaks
    console.log('\n=== Step 6: getAllText after breaks ===');
    const allText = lok.getAllText(docPtr);
    console.log(`getAllText: ${allText ? `${allText.length} chars - "${allText.substring(0, 200)}"` : '(empty)'}`);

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
