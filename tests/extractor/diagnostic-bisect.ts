/**
 * Bisect what makes the comprehensive diagnostic's F3 work.
 * Run with: npx tsx tests/extractor/diagnostic-bisect.ts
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

function probe(lok: any, docPtr: number, x: number, y: number, label: string) {
  lok.clearCallbackQueue();
  lok.postMouseEvent(docPtr, 0, x, y, 2, 1, 0);
  lok.postMouseEvent(docPtr, 1, x, y, 2, 1, 0);
  lok.flushCallbacks(docPtr);
  const events = lok.pollAllCallbacks();
  const gs = events.find((e: any) => e.typeName === 'GRAPHIC_SELECTION');
  if (gs) {
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
    console.log(`  ${label}: FOUND "${text ?? '(null)'}" GS=${gs.payload.substring(0, 50)}`);
  } else {
    console.log(`  ${label}: miss (${events.length} events: ${events.map((e: any) => e.typeName).slice(0, 3).join(', ')})`);
  }
  for (let i = 0; i < 3; i++) {
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
  }
}

async function main() {
  console.log('=== Bisect: What makes F3 work? ===\n');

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

    // Test 1: Fresh break + probe (this is what the extractor does)
    console.log('Test 1: Fresh break + probe at (6121, 2000)');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    probe(lok, docPtr, 6121, 2000, 'T1');

    // Undo
    for (let i = 0; i < 3; i++) {
      lok.postUnoCommand(docPtr, '.uno:Undo');
      lok.flushCallbacks(docPtr);
    }

    // Test 2: Run A3-like double-break cycle first, undo, THEN break + probe
    console.log('\nTest 2: A3-style double break + undo + fresh break + probe');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    // Second break (like A5)
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    // Undo (like between A5 and B1)
    for (let i = 0; i < 5; i++) {
      lok.postUnoCommand(docPtr, '.uno:Undo');
      lok.flushCallbacks(docPtr);
    }
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    // Now fresh break (like F3)
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    probe(lok, docPtr, 6121, 2000, 'T2');

    // Undo
    for (let i = 0; i < 5; i++) {
      lok.postUnoCommand(docPtr, '.uno:Undo');
      lok.flushCallbacks(docPtr);
    }

    // Test 3: Just do B1's EnterGroup cycle, THEN break + probe
    console.log('\nTest 3: EnterGroup cycle + break + probe');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:EnterGroup');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:LeaveGroup');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    // Now break + probe
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    probe(lok, docPtr, 6121, 2000, 'T3');

    // Undo
    for (let i = 0; i < 3; i++) {
      lok.postUnoCommand(docPtr, '.uno:Undo');
      lok.flushCallbacks(docPtr);
    }

    // Test 4: Accessibility enable/disable cycle, THEN break + probe
    console.log('\nTest 4: Accessibility cycle + break + probe');
    lok.setAccessibilityState(docPtr, viewId, true);
    lok.setAccessibilityState(docPtr, viewId, false);
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    probe(lok, docPtr, 6121, 2000, 'T4');

    // Undo
    for (let i = 0; i < 3; i++) {
      lok.postUnoCommand(docPtr, '.uno:Undo');
      lok.flushCallbacks(docPtr);
    }

    // Test 5: F1/F2-like mouse clicks (no break), THEN break + probe
    console.log('\nTest 5: Pre-click cycle + break + probe');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    // F1-like double-click (no break)
    lok.postMouseEvent(docPtr, 0, 6121, 2000, 2, 1, 0);
    lok.postMouseEvent(docPtr, 1, 6121, 2000, 2, 1, 0);
    lok.flushCallbacks(docPtr);
    lok.pollAllCallbacks(); // consume
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    // Now break + probe
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    probe(lok, docPtr, 6121, 2000, 'T5');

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
