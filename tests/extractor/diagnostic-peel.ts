/**
 * Peel approach: Break → probe → extract → delete → probe again.
 * Iteratively uncover and extract all text shapes by removing them one by one.
 * Run with: npx tsx tests/extractor/diagnostic-peel.ts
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
  console.log('=== Peel approach: extract + delete layers ===\n');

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

    const docSize = lok.documentGetDocumentSize(docPtr);
    const extracted: Array<{ text: string; bounds: string; type: string }> = [];

    // Peel: probe at center, extract or delete, repeat
    const probeX = Math.round(docSize.width / 2);
    const probeY = 2000; // Near top where "LEASE" is

    for (let peel = 0; peel < 60; peel++) {
      lok.clearCallbackQueue();
      lok.postMouseEvent(docPtr, 0, probeX, probeY, 2, 1, 0);
      lok.postMouseEvent(docPtr, 1, probeX, probeY, 2, 1, 0);
      lok.flushCallbacks(docPtr);

      const events = lok.pollAllCallbacks();
      const gs = events.find((e: any) => e.typeName === 'GRAPHIC_SELECTION');
      const imageCtx = events.find((e: any) =>
        e.typeName === 'STATE_CHANGED' && e.payload.includes('Image selected'));

      if (!gs && !imageCtx) {
        console.log(`Peel ${peel}: no shape found, stopping`);
        break;
      }

      if (imageCtx) {
        // Background image — delete it
        console.log(`Peel ${peel}: IMAGE — deleting`);
        lok.postUnoCommand(docPtr, '.uno:Delete');
        lok.flushCallbacks(docPtr);
        continue;
      }

      // Shape found via GRAPHIC_SELECTION
      const boundsMatch = gs!.payload.match(/^(-?\d+),\s*(-?\d+),\s*(-?\d+),\s*(-?\d+)/);
      const bounds = boundsMatch
        ? `${boundsMatch[1]},${boundsMatch[2]},${boundsMatch[3]},${boundsMatch[4]}`
        : 'unknown';

      // Extract type from JSON
      const typeMatch = gs!.payload.match(/"type":(\d+)/);
      const shapeType = typeMatch ? typeMatch[1] : '?';

      // Try to get text
      lok.clearCallbackQueue();
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
      const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');

      if (text && text.trim()) {
        extracted.push({ text: text.trim(), bounds, type: shapeType! });
        console.log(`Peel ${peel}: TEXT type=${shapeType} bounds=[${bounds}] "${text.trim().substring(0, 60)}"`);
      } else {
        console.log(`Peel ${peel}: SHAPE type=${shapeType} bounds=[${bounds}] (no text)`);
      }

      // Escape text mode (shape should still be selected), then delete
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:Delete');
      lok.flushCallbacks(docPtr);
    }

    console.log(`\n=== Extracted ${extracted.length} text shapes ===`);
    for (const e of extracted) {
      console.log(`  [${e.bounds}] type=${e.type} "${e.text.substring(0, 80)}"`);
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
