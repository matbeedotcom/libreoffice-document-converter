/**
 * Flow approach: mimic the comprehensive diagnostic's F3→F4 pattern.
 * Break, double-click first shape, then single-click at many positions
 * WITHOUT any escape/reset between clicks.
 * Run with: npx tsx tests/extractor/diagnostic-flow.ts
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
  console.log('=== Flow approach ===\n');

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

    // Break
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    // Step 1: double-click at first known text position to enter edit mode
    console.log('Step 1: Double-click at (6121, 2000) to enter first shape');
    lok.postMouseEvent(docPtr, 0, 6121, 2000, 2, 1, 0);
    lok.postMouseEvent(docPtr, 1, 6121, 2000, 2, 1, 0);
    lok.flushCallbacks(docPtr);
    lok.pollAllCallbacks(); // consume events

    // Step 2: Sequential single-clicks at various positions WITHOUT escape/reset
    console.log('\nStep 2: Sequential single-clicks (no escape between):');

    const positions: [number, number][] = [];
    const docSize = lok.documentGetDocumentSize(docPtr);
    // Scan vertical strip at x=6121 (center)
    for (let y = 500; y < docSize.height; y += 500) {
      positions.push([6121, y]);
    }
    // Also scan some horizontal positions
    for (let x = 1000; x < docSize.width; x += 1000) {
      positions.push([x, 2000]);
      positions.push([x, 6000]);
      positions.push([x, 10000]);
    }

    const found = new Map<string, { text: string | null; bounds: string }>();

    for (const [x, y] of positions) {
      lok.clearCallbackQueue();
      lok.postMouseEvent(docPtr, 0, x, y, 1, 1, 0);
      lok.postMouseEvent(docPtr, 1, x, y, 1, 1, 0);
      lok.flushCallbacks(docPtr);

      const events = lok.pollAllCallbacks();
      const gs = events.find((e: any) => e.typeName === 'GRAPHIC_SELECTION');

      if (gs && gs.payload !== 'EMPTY') {
        const bm = gs.payload.match(/^(-?\d+),\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)/);
        const tm = gs.payload.match(/"type":(\d+)/);
        if (bm && tm) {
          const key = `${bm[1]},${bm[2]},${bm[3]},${bm[4]}`;
          const type = tm[1];
          const w = Number(bm[3]);
          const h = Number(bm[4]);
          if (w * h < docSize.width * docSize.height * 0.5 && !found.has(key)) {
            // Small shape — try to get text
            lok.clearCallbackQueue();
            lok.postUnoCommand(docPtr, '.uno:SelectAll');
            lok.flushCallbacks(docPtr);
            const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
            found.set(key, { text: text?.trim() ?? null, bounds: key });
            console.log(`  (${x},${y}): type=${type} [${key}] "${text?.trim().substring(0, 60) ?? '(null)'}"`);
          }
        }
      }
    }

    console.log(`\n=== Found ${found.size} unique shapes ===`);
    const withText = [...found.values()].filter(f => f.text);
    console.log(`Shapes with text: ${withText.length}`);
    for (const f of withText) {
      console.log(`  [${f.bounds}] "${f.text!.substring(0, 80)}"`);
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
