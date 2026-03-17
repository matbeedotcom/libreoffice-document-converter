/**
 * Diagnostic v5: Focus on .uno:Break to decompose PDF into shapes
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
  console.log('=== PDF Extraction Diagnostic v5: Break Strategy ===\n');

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

    lok.documentSetPart(docPtr, 0);
    console.log('On page 0\n');

    // Step 1: Select all (selects the PDF object)
    console.log('=== Step 1: Select PDF Object ===');
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);

    let events = lok.pollAllCallbacks();
    const graphicSel = events.find(e => e.typeName === 'GRAPHIC_SELECTION');
    if (graphicSel) {
      console.log('Selected graphic:', graphicSel.payload.substring(0, 150));
    }

    let text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
    console.log('Text before break:', text ? `"${text.substring(0, 100)}"` : '(empty)');

    // Step 2: Break the PDF object
    console.log('\n=== Step 2: Break PDF Object (.uno:Break) ===');
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);

    events = lok.pollAllCallbacks();
    console.log(`Break produced ${events.length} events:`);
    for (const e of events.slice(0, 15)) {
      console.log(`  [${e.typeName}] ${e.payload.substring(0, 100)}`);
    }

    // Step 3: Check if we now have multiple objects
    console.log('\n=== Step 3: Check for shapes after break ===');

    // Escape and re-select
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);

    events = lok.pollAllCallbacks();
    console.log(`SelectAll after break: ${events.length} events`);
    for (const e of events.slice(0, 10)) {
      console.log(`  [${e.typeName}] ${e.payload.substring(0, 100)}`);
    }

    text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
    console.log('Text after break:', text ? `"${text.substring(0, 200)}"` : '(empty)');

    // Step 4: Try Tab navigation to cycle through shapes
    console.log('\n=== Step 4: Tab through shapes ===');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    const shapes: string[] = [];
    let firstShapeBounds: string | null = null;

    for (let i = 0; i < 20; i++) {
      lok.clearCallbackQueue();
      lok.postKeyEvent(docPtr, 0, 0, 0x0F09); // Tab
      lok.flushCallbacks(docPtr);

      events = lok.pollAllCallbacks();
      const gs = events.find(e => e.typeName === 'GRAPHIC_SELECTION');

      if (!gs || gs.payload === 'EMPTY') {
        console.log(`  Tab ${i}: No graphic selection`);
        if (i === 0) break; // No shapes at all
        continue;
      }

      const boundsMatch = gs.payload.match(/^(\d+),\s*(\d+),\s*(\d+),\s*(\d+)/);
      const boundsKey = boundsMatch ? boundsMatch.slice(1, 5).join(',') : gs.payload.substring(0, 50);

      if (i === 0) {
        firstShapeBounds = boundsKey;
      } else if (boundsKey === firstShapeBounds) {
        console.log(`  Tab ${i}: Cycled back to first shape`);
        break;
      }

      // Enter the shape and try to get text
      lok.postKeyEvent(docPtr, 0, 13, 1280); // Enter
      lok.flushCallbacks(docPtr);

      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);

      const shapeText = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');

      if (shapeText && shapeText.trim().length > 0) {
        shapes.push(shapeText.trim());
        console.log(`  Tab ${i}: Found text "${shapeText.substring(0, 60)}..."`);
      } else {
        console.log(`  Tab ${i}: Shape at ${boundsKey.substring(0, 30)} (no text)`);
      }

      // Exit shape
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
    }

    console.log(`\nFound ${shapes.length} shapes with text`);
    if (shapes.length > 0) {
      console.log('Sample texts:');
      for (const s of shapes.slice(0, 5)) {
        console.log(`  "${s.substring(0, 100)}"`);
      }
    }

    // Step 5: Try saving to ODP/ODG to see structure
    console.log('\n=== Step 5: Save to native format ===');
    const odgPath = '/tmp/diag/output.odg';
    try {
      lok.documentSaveAs(docPtr, odgPath, 'odg', '');
      const stats = mod.FS.stat(odgPath);
      console.log(`Saved as ODG: ${stats.size} bytes`);
      mod.FS.unlink(odgPath);
    } catch (err) {
      console.log(`Save as ODG failed: ${(err as Error).message}`);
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
