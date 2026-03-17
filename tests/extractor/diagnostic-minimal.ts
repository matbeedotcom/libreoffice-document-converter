/**
 * Minimal test: reproduce the exact extractor flow and probe at the known-working position.
 * Run with: npx tsx tests/extractor/diagnostic-minimal.ts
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
  console.log('=== Minimal Extraction Flow Test ===\n');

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
    // ---- Replicate EXACT extractor initialization ----
    lok.documentInitializeForRendering(docPtr);
    const viewId = lok.createView(docPtr);
    lok.setView(docPtr, viewId);
    lok.enableSyncEvents();
    lok.registerCallback(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Edit');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.documentSetPart(docPtr, 0);
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    // ---- Break ----
    console.log('--- Single break ---');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    // Check state after break
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    const events1 = lok.pollAllCallbacks();
    const ctx1 = events1.find(e => e.payload.includes('.uno:Context='));
    console.log(`After break: ${ctx1?.payload ?? '(no context)'}`);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // ---- Test: click on background image FIRST, then try text position ----
    console.log('\n--- Click at (200, 200) first (background image area) ---');
    lok.clearCallbackQueue();
    lok.postMouseEvent(docPtr, 0, 200, 200, 2, 1, 0);
    lok.postMouseEvent(docPtr, 1, 200, 200, 2, 1, 0);
    lok.flushCallbacks(docPtr);
    const bgEvents = lok.pollAllCallbacks();
    console.log(`Events: ${bgEvents.length}`);
    for (const e of bgEvents.slice(0, 5)) {
      console.log(`  [${e.typeName}] ${e.payload.substring(0, 80)}`);
    }
    // Escape to exit
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    // ---- Now try text position (should work if escape was effective) ----
    console.log('\n--- Probe at (6121, 2000) after escaping image ---');
    lok.clearCallbackQueue();
    lok.postMouseEvent(docPtr, 0, 6121, 2000, 2, 1, 0);
    lok.postMouseEvent(docPtr, 1, 6121, 2000, 2, 1, 0);
    lok.flushCallbacks(docPtr);
    let events = lok.pollAllCallbacks();
    console.log(`Events: ${events.length}`);
    for (const e of events.slice(0, 10)) {
      console.log(`  [${e.typeName}] ${e.payload.substring(0, 100)}`);
    }
    const gs1 = events.find(e => e.typeName === 'GRAPHIC_SELECTION');
    if (gs1) {
      console.log('GRAPHIC_SELECTION found!');
      lok.clearCallbackQueue();
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
      const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      console.log(`Text: "${text ?? '(null)'}"`);
    } else {
      console.log('NO GRAPHIC_SELECTION');
    }
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // ---- Now try what the diagnostic did differently: ----
    // The comprehensive diagnostic's F3 ran after multiple break/undo cycles.
    // Let's see if a second break changes anything.
    console.log('\n--- Second break + probe ---');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    // Check state
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    const events2 = lok.pollAllCallbacks();
    const ctx2 = events2.find(e => e.payload.includes('.uno:Context='));
    console.log(`After 2nd break: ${ctx2?.payload ?? '(no context)'}`);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    lok.clearCallbackQueue();
    lok.postMouseEvent(docPtr, 0, 6121, 2000, 2, 1, 0);
    lok.postMouseEvent(docPtr, 1, 6121, 2000, 2, 1, 0);
    lok.flushCallbacks(docPtr);
    events = lok.pollAllCallbacks();
    console.log(`Events: ${events.length}`);
    for (const e of events.slice(0, 10)) {
      console.log(`  [${e.typeName}] ${e.payload.substring(0, 100)}`);
    }
    const gs2 = events.find(e => e.typeName === 'GRAPHIC_SELECTION');
    if (gs2) {
      console.log('GRAPHIC_SELECTION found!');
      lok.clearCallbackQueue();
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
      const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      console.log(`Text: "${text ?? '(null)'}"`);
    } else {
      console.log('NO GRAPHIC_SELECTION');
    }
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // ---- Undo both breaks, then break once more (like the comprehensive diag) ----
    console.log('\n--- Undo all + re-break + probe ---');
    for (let i = 0; i < 5; i++) {
      lok.postUnoCommand(docPtr, '.uno:Undo');
      lok.flushCallbacks(docPtr);
    }
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    // Check state
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    const events3 = lok.pollAllCallbacks();
    const ctx3 = events3.find(e => e.payload.includes('.uno:Context='));
    console.log(`After undo+re-break: ${ctx3?.payload ?? '(no context)'}`);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    lok.clearCallbackQueue();
    lok.postMouseEvent(docPtr, 0, 6121, 2000, 2, 1, 0);
    lok.postMouseEvent(docPtr, 1, 6121, 2000, 2, 1, 0);
    lok.flushCallbacks(docPtr);
    events = lok.pollAllCallbacks();
    console.log(`Events: ${events.length}`);
    for (const e of events.slice(0, 10)) {
      console.log(`  [${e.typeName}] ${e.payload.substring(0, 100)}`);
    }
    const gs3 = events.find(e => e.typeName === 'GRAPHIC_SELECTION');
    if (gs3) {
      console.log('GRAPHIC_SELECTION found!');
      lok.clearCallbackQueue();
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
      const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      console.log(`Text: "${text ?? '(null)'}"`);
    } else {
      console.log('NO GRAPHIC_SELECTION');
    }

    lok.disableSyncEvents();
    lok.unregisterCallback(docPtr);

  } finally {
    lok.documentDestroy(docPtr);
    try { mod.FS.unlink(inputPath); } catch { /* ignore */ }
    try { mod.FS.rmdir('/tmp/diag'); } catch { /* ignore */ }
    await converter.destroy();
  }

  console.log('\n=== Done ===');
  process.exit(0);
}

main().catch((err: Error) => {
  console.error('Failed:', err);
  process.exit(1);
});
