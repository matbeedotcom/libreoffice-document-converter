/**
 * Diagnostic v7: Grid-based extraction after breaking PDF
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
  console.log('=== PDF Extraction Diagnostic v7: Grid Extraction ===\n');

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
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    console.log('PDF broken');

    // Step 2: Fine-grained grid scan
    console.log('\n=== Step 2: Grid scan for text objects ===');

    const gridStepX = 500;  // ~0.35 inches in twips
    const gridStepY = 500;
    const extractedTexts: Map<string, { x: number; y: number; text: string }> = new Map();

    let totalClicks = 0;
    let objectsFound = 0;

    for (let y = 500; y < docSize.height - 500; y += gridStepY) {
      for (let x = 500; x < docSize.width - 500; x += gridStepX) {
        totalClicks++;

        // Triple-click to select paragraph at this position
        lok.clearCallbackQueue();
        lok.postMouseEvent(docPtr, 0, x, y, 3, 1, 0);
        lok.postMouseEvent(docPtr, 1, x, y, 3, 1, 0);
        lok.flushCallbacks(docPtr);

        const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');

        if (text && text.trim().length > 0) {
          const trimmed = text.trim();
          // Use text as key to dedupe
          if (!extractedTexts.has(trimmed)) {
            extractedTexts.set(trimmed, { x, y, text: trimmed });
            objectsFound++;
            if (objectsFound <= 20) {
              console.log(`  Found at (${x}, ${y}): "${trimmed.substring(0, 60)}${trimmed.length > 60 ? '...' : ''}"`);
            }
          }
        }

        // Escape to deselect
        lok.postUnoCommand(docPtr, '.uno:Escape');
        lok.flushCallbacks(docPtr);
      }

      // Progress indicator
      if (y % 2000 === 0) {
        process.stdout.write(`  Scanning y=${y}/${docSize.height}... (${extractedTexts.size} unique texts found)\r`);
      }
    }

    console.log(`\nGrid scan complete: ${totalClicks} clicks, ${extractedTexts.size} unique text blocks found`);

    // Step 3: Also try Tab navigation after break
    console.log('\n=== Step 3: Tab navigation ===');

    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    const tabTexts: string[] = [];
    let prevBounds = '';

    for (let i = 0; i < 100; i++) {
      lok.clearCallbackQueue();
      lok.postKeyEvent(docPtr, 0, 0, 0x0F09); // Tab
      lok.flushCallbacks(docPtr);

      const events = lok.pollAllCallbacks();
      const gs = events.find(e => e.typeName === 'GRAPHIC_SELECTION');

      if (!gs || gs.payload === 'EMPTY') {
        if (i === 0) {
          console.log('  No shapes found via Tab');
          break;
        }
        continue;
      }

      // Check for cycle
      const bounds = gs.payload.substring(0, 50);
      if (bounds === prevBounds && i > 0) {
        console.log(`  Cycled after ${i} tabs`);
        break;
      }
      if (i === 0) prevBounds = bounds;

      // Enter shape and get text
      lok.postKeyEvent(docPtr, 0, 13, 1280);
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);

      const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      if (text && text.trim()) {
        tabTexts.push(text.trim());
      }

      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
    }

    console.log(`Tab navigation found ${tabTexts.length} text blocks`);

    // Step 4: Combine and output results
    console.log('\n=== Step 4: Results ===');

    // Add tab texts to map
    for (const t of tabTexts) {
      if (!extractedTexts.has(t)) {
        extractedTexts.set(t, { x: -1, y: -1, text: t });
      }
    }

    console.log(`Total unique text blocks: ${extractedTexts.size}`);

    // Sort by Y position then X
    const sorted = Array.from(extractedTexts.values())
      .filter(t => t.y >= 0)
      .sort((a, b) => a.y - b.y || a.x - b.x);

    console.log('\nFirst 30 text blocks (sorted by position):');
    for (const item of sorted.slice(0, 30)) {
      console.log(`  (${item.x}, ${item.y}): "${item.text.substring(0, 80)}${item.text.length > 80 ? '...' : ''}"`);
    }

    // Concatenate all text
    const fullText = sorted.map(t => t.text).join('\n');
    console.log(`\nTotal extracted text: ${fullText.length} characters`);
    console.log('\nFirst 1000 chars of extracted text:');
    console.log(fullText.substring(0, 1000));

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
