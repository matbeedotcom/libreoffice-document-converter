/**
 * Diagnostic v9: Find and hide full-page images to reveal text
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
  console.log('=== PDF Extraction Diagnostic v9: Hide Full-Page Images ===\n');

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

    // Step 1: Break the PDF
    console.log('\n=== Step 1: Break PDF ===');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    console.log('PDF broken');

    // Step 2: Select all and check what we have
    console.log('\n=== Step 2: Analyze objects ===');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);

    let events = lok.pollAllCallbacks();
    const contextEvent = events.find(e => e.payload.includes('.uno:Context='));
    if (contextEvent) {
      console.log('Context:', contextEvent.payload);
    }

    // Step 3: Try to find and delete large objects (likely images)
    console.log('\n=== Step 3: Find large objects via Tab ===');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    const pageArea = docSize.width * docSize.height;
    const objects: Array<{ bounds: string; area: number; isLarge: boolean }> = [];

    // Tab through objects
    for (let i = 0; i < 100; i++) {
      lok.clearCallbackQueue();
      lok.postKeyEvent(docPtr, 0, 0, 0x0F09); // Tab
      lok.flushCallbacks(docPtr);

      events = lok.pollAllCallbacks();
      const gs = events.find(e => e.typeName === 'GRAPHIC_SELECTION');

      if (!gs || gs.payload === 'EMPTY') {
        if (i === 0) {
          console.log('No objects found via Tab');
        }
        break;
      }

      // Parse bounds
      const match = gs.payload.match(/^(\d+),\s*(\d+),\s*(\d+),\s*(\d+)/);
      if (match) {
        const [, x, y, w, h] = match.map(Number);
        const area = w * h;
        const isLarge = area > pageArea * 0.5; // More than 50% of page

        objects.push({
          bounds: `${x},${y},${w},${h}`,
          area,
          isLarge,
        });

        if (i < 10 || isLarge) {
          const pct = ((area / pageArea) * 100).toFixed(1);
          console.log(`  Object ${i}: ${w}x${h} = ${pct}% of page ${isLarge ? '*** LARGE ***' : ''}`);
        }

        // If this is a large object, try to delete it
        if (isLarge) {
          console.log(`    Attempting to delete large object...`);
          lok.clearCallbackQueue();
          lok.postKeyEvent(docPtr, 0, 0, 0xFFFF); // Delete key
          lok.flushCallbacks(docPtr);

          const delEvents = lok.pollAllCallbacks();
          console.log(`    Delete produced ${delEvents.length} events`);
        }
      }

      // Check for cycle
      if (objects.length > 1 && objects[objects.length - 1].bounds === objects[0].bounds) {
        console.log(`Cycled after ${i} objects`);
        break;
      }
    }

    console.log(`\nFound ${objects.length} objects, ${objects.filter(o => o.isLarge).length} large`);

    // Step 4: After deleting large objects, try getAllText
    console.log('\n=== Step 4: getAllText after removing large objects ===');
    const text1 = lok.getAllText(docPtr);
    console.log(`getAllText: ${text1 ? `${text1.length} chars - "${text1.substring(0, 200)}"` : '(empty)'}`);

    // Step 5: Alternative - use SendToBack on large objects
    console.log('\n=== Step 5: Try SendToBack on large objects ===');

    // Re-break (in case delete didn't work)
    lok.postUnoCommand(docPtr, '.uno:Undo'); // Undo any deletes
    lok.flushCallbacks(docPtr);

    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // Tab to find large objects again
    for (let i = 0; i < 50; i++) {
      lok.clearCallbackQueue();
      lok.postKeyEvent(docPtr, 0, 0, 0x0F09); // Tab
      lok.flushCallbacks(docPtr);

      events = lok.pollAllCallbacks();
      const gs = events.find(e => e.typeName === 'GRAPHIC_SELECTION');

      if (!gs || gs.payload === 'EMPTY') break;

      const match = gs.payload.match(/^(\d+),\s*(\d+),\s*(\d+),\s*(\d+)/);
      if (match) {
        const [, , , w, h] = match.map(Number);
        const area = w * h;
        const isLarge = area > pageArea * 0.5;

        if (isLarge) {
          console.log(`  Found large object, sending to back...`);
          lok.postUnoCommand(docPtr, '.uno:SendToBack');
          lok.flushCallbacks(docPtr);
        }
      }
    }

    // Try getAllText again
    const text2 = lok.getAllText(docPtr);
    console.log(`getAllText after SendToBack: ${text2 ? `${text2.length} chars - "${text2.substring(0, 200)}"` : '(empty)'}`);

    // Step 6: Try clicking through the page after modifications
    console.log('\n=== Step 6: Grid click after modifications ===');

    const foundTexts = new Set<string>();
    for (let y = 1000; y < docSize.height; y += 1000) {
      for (let x = 1000; x < docSize.width; x += 1000) {
        lok.postMouseEvent(docPtr, 0, x, y, 3, 1, 0); // Triple-click
        lok.postMouseEvent(docPtr, 1, x, y, 3, 1, 0);
        lok.flushCallbacks(docPtr);

        const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
        if (text && text.trim()) {
          foundTexts.add(text.trim());
        }

        lok.postUnoCommand(docPtr, '.uno:Escape');
        lok.flushCallbacks(docPtr);
      }
    }

    console.log(`Found ${foundTexts.size} unique text blocks via grid click`);
    for (const t of Array.from(foundTexts).slice(0, 10)) {
      console.log(`  "${t.substring(0, 80)}"`);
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
