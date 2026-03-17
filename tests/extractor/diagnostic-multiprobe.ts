/**
 * Test: Can we probe MULTIPLE shapes from a single break?
 * Run with: npx tsx tests/extractor/diagnostic-multiprobe.ts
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
  console.log('=== Multi-probe test ===\n');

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

    // Break the PDF
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    // Find and delete background images (>50% of page area)
    const docSize = lok.documentGetDocumentSize(docPtr);
    const pageArea = docSize.width * docSize.height;
    // Delete ALL background images by probing multiple positions
    const bgProbePositions = [
      [200, 200], [200, docSize.height - 200],
      [docSize.width - 200, 200], [docSize.width - 200, docSize.height - 200],
      [docSize.width / 2, docSize.height / 2],
      [200, docSize.height / 2], [docSize.width / 2, 200],
    ];
    let deletedImages = 0;
    for (let round = 0; round < 3; round++) {
      let foundAny = false;
      for (const [px, py] of bgProbePositions) {
        lok.clearCallbackQueue();
        lok.postMouseEvent(docPtr, 0, px, py, 2, 1, 0);
        lok.postMouseEvent(docPtr, 1, px, py, 2, 1, 0);
        lok.flushCallbacks(docPtr);
        const events = lok.pollAllCallbacks();
        const imageCtx = events.find((e: any) =>
          e.typeName === 'STATE_CHANGED' && e.payload.includes('Image selected'));
        if (imageCtx) {
          console.log(`  Deleting image at (${px},${py})`);
          lok.postUnoCommand(docPtr, '.uno:Delete');
          lok.flushCallbacks(docPtr);
          deletedImages++;
          foundAny = true;
        } else {
          lok.postUnoCommand(docPtr, '.uno:Escape');
          lok.flushCallbacks(docPtr);
          lok.postUnoCommand(docPtr, '.uno:Escape');
          lok.flushCallbacks(docPtr);
        }
      }
      if (!foundAny) break;
    }
    console.log(`Deleted ${deletedImages} background images\n`);

    // Probe multiple positions SEQUENTIALLY from a single break
    // Known positions from comprehensive diagnostic F4:
    //   (6121, 2000): text shape ("LEASE") 
    //   (6121, 6000): text shape (small, 244x135)
    // Also try a dense scan around where text should be
    const positions = [
      [6121, 2000],
      [6121, 6000],
      [6121, 4000],
      [3000, 3000],
      [4000, 4000],
      [5000, 5000],
      [7000, 7000],
      [2000, 2000],
      [8000, 3000],
      [6121, 3000],
      [6121, 5000],
      [6121, 7000],
      [6121, 9000],
      [6121, 11000],
      [6121, 13000],
    ];

    for (const [x, y] of positions) {
      lok.clearCallbackQueue();
      // Use SINGLE click (count=1) — F4 in comprehensive diagnostic showed
      // single clicks find MULTIPLE shapes where double-clicks only find one
      lok.postMouseEvent(docPtr, 0, x, y, 1, 1, 0);
      lok.postMouseEvent(docPtr, 1, x, y, 1, 1, 0);
      lok.flushCallbacks(docPtr);

      const events = lok.pollAllCallbacks();
      const gs = events.find((e: any) => e.typeName === 'GRAPHIC_SELECTION');
      const textSel = events.find((e: any) => e.typeName === 'TEXT_SELECTION_START');
      const cursor = events.find((e: any) => e.typeName === 'INVALIDATE_VISIBLE_CURSOR');

      const anyHit = gs || textSel || cursor;
      if (anyHit) {
        // Log what single-click found
        const gsPayload = gs ? gs.payload.substring(0, 80) : 'none';
        
        // Try SelectAll + getTextSelection after single-click
        lok.clearCallbackQueue();
        lok.postUnoCommand(docPtr, '.uno:SelectAll');
        lok.flushCallbacks(docPtr);
        const text1 = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
        lok.resetSelection(docPtr);
        
        // Now double-click at same position to enter edit mode
        lok.clearCallbackQueue();
        lok.postMouseEvent(docPtr, 0, x, y, 2, 1, 0);
        lok.postMouseEvent(docPtr, 1, x, y, 2, 1, 0);
        lok.flushCallbacks(docPtr);
        const dblEvents = lok.pollAllCallbacks();
        const dblGS = dblEvents.find((e: any) => e.typeName === 'GRAPHIC_SELECTION');
        
        // SelectAll + getTextSelection after double-click
        lok.clearCallbackQueue();
        lok.postUnoCommand(docPtr, '.uno:SelectAll');
        lok.flushCallbacks(docPtr);
        const text2 = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
        
        console.log(`(${x},${y}): GS=${gsPayload}`);
        console.log(`  click+SelectAll: "${text1?.substring(0, 60) ?? '(null)'}"`);
        console.log(`  dblClick+SelectAll: "${text2?.substring(0, 60) ?? '(null)'}" dblGS=${dblGS ? 'yes' : 'no'}`);
      } else {
        console.log(`(${x},${y}): miss (${events.length} events)`);
      }

      // Reset between probes
      lok.resetSelection(docPtr);
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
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
