/**
 * Enhanced diagnostic script to probe PDF extraction strategies.
 * Tests:
 * 1. getCommandValues queries for shape/object information
 * 2. Click-to-select at various positions
 * 3. Writer-based PDF import as fallback
 *
 * Run with: npx tsx tests/extractor/diagnostic-v2.ts
 */

import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { LibreOfficeConverter } from '../../src/converter-node.js';
import type { WasmLoaderModule } from '../../src/types.js';
import {
  LOK_MOUSEEVENT_BUTTONDOWN,
  LOK_MOUSEEVENT_BUTTONUP,
} from '../../src/lok-bindings.js';

const require = createRequire(import.meta.url);
const wasmLoader = require('../../wasm/loader.cjs') as WasmLoaderModule;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const TEST_PDF = join(__dirname, '..', '300_orenda_lease.pdf');

async function main() {
  console.log('=== PDF Extraction Diagnostic v2 ===\n');

  const converter = new LibreOfficeConverter({
    wasmPath: join(__dirname, '..', '..', 'wasm'),
    verbose: false,
    wasmLoader,
  });
  await converter.initialize();

  const lok = converter.getLokBindings()!;
  const mod = converter.getModule()!;

  const pdfBuffer = readFileSync(TEST_PDF);

  // ====== STRATEGY 1: Draw mode with getCommandValues queries ======
  console.log('=== STRATEGY 1: Draw Mode + getCommandValues Queries ===\n');

  const inputPath = '/tmp/diag/doc.pdf';
  try { mod.FS.mkdir('/tmp/diag'); } catch { /* exists */ }
  mod.FS.writeFile(inputPath, new Uint8Array(pdfBuffer));

  const docPtr = lok.documentLoad(inputPath);
  console.log('docPtr:', docPtr);

  try {
    const docType = lok.documentGetDocumentType(docPtr);
    const numParts = lok.documentGetParts(docPtr);
    console.log(`documentType: ${docType} (3=Draw), pages: ${numParts}\n`);

    lok.documentInitializeForRendering(docPtr);

    // Create and set a view — required for UNO commands and key events to work
    const viewId = lok.createView(docPtr);
    lok.setView(docPtr, viewId);
    console.log('Created view:', viewId);

    // Enable edit mode
    lok.postUnoCommand(docPtr, '.uno:Edit');

    lok.documentSetPart(docPtr, 0);

    const docSize = lok.documentGetDocumentSize(docPtr);
    console.log('Page 0 size:', docSize);

    // Try various getCommandValues queries that might reveal objects
    const queries = [
      '.uno:DrawingObjects',
      '.uno:ObjectProperties',
      '.uno:GetShapeInfo',
      '.uno:SelectObject',
      '.uno:CharFontName',
      '.uno:StatusDocPos',
      '.uno:StateTableCell',
      '.uno:DocumentStatus',
      '.uno:LayoutStatus',
    ];

    console.log('\ngetCommandValues queries:');
    for (const query of queries) {
      const result = lok.getCommandValues(docPtr, query);
      if (result && result.length > 0) {
        console.log(`  ${query}: ${result.substring(0, 200)}${result.length > 200 ? '...' : ''}`);
      } else {
        console.log(`  ${query}: (empty)`);
      }
    }

    // ====== STRATEGY 2: Click-based selection ======
    console.log('\n=== STRATEGY 2: Click-based Selection ===\n');

    lok.enableSyncEvents();
    lok.registerCallback(docPtr);

    // Generate a grid of click positions across the page
    const gridSize = 5;
    const stepX = docSize.width / gridSize;
    const stepY = docSize.height / gridSize;

    const foundTexts: Array<{ x: number; y: number; text: string }> = [];

    for (let gy = 1; gy < gridSize; gy++) {
      for (let gx = 1; gx < gridSize; gx++) {
        const x = Math.round(gx * stepX);
        const y = Math.round(gy * stepY);

        // Clear any previous selection
        lok.clearCallbackQueue();
        lok.postUnoCommand(docPtr, '.uno:Escape');
        lok.flushCallbacks(docPtr);

        // Click at this position
        lok.postMouseEvent(docPtr, LOK_MOUSEEVENT_BUTTONDOWN, x, y, 1, 1, 0);
        lok.postMouseEvent(docPtr, LOK_MOUSEEVENT_BUTTONUP, x, y, 1, 1, 0);
        lok.flushCallbacks(docPtr);

        // Check for graphic selection
        const clickEvents = lok.pollAllCallbacks();
        const hasGraphicSelection = clickEvents.some(e => e.typeName === 'GRAPHIC_SELECTION');
        const hasTextSelection = clickEvents.some(e => e.typeName === 'TEXT_SELECTION');

        if (hasGraphicSelection || hasTextSelection) {
          // Enter the shape
          lok.postKeyEvent(docPtr, 0, 13, 1280); // Enter
          lok.flushCallbacks(docPtr);

          // Select all inside
          lok.postUnoCommand(docPtr, '.uno:SelectAll');
          lok.flushCallbacks(docPtr);

          const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
          if (text && text.trim().length > 0) {
            foundTexts.push({ x, y, text: text.substring(0, 50) });
          }

          // Exit
          lok.postUnoCommand(docPtr, '.uno:Escape');
          lok.flushCallbacks(docPtr);
          lok.postUnoCommand(docPtr, '.uno:Escape');
          lok.flushCallbacks(docPtr);
        }
      }
    }

    console.log(`Click grid (${gridSize}x${gridSize}) results:`);
    if (foundTexts.length > 0) {
      for (const ft of foundTexts) {
        console.log(`  At (${ft.x}, ${ft.y}): "${ft.text}"`);
      }
    } else {
      console.log('  No text found via click-based selection');
    }

    // Try double-click at center of page
    console.log('\nDouble-click at page center:');
    const centerX = docSize.width / 2;
    const centerY = docSize.height / 2;
    lok.postMouseEvent(docPtr, LOK_MOUSEEVENT_BUTTONDOWN, centerX, centerY, 2, 1, 0);
    lok.postMouseEvent(docPtr, LOK_MOUSEEVENT_BUTTONUP, centerX, centerY, 2, 1, 0);
    lok.flushCallbacks(docPtr);
    const dblClickEvents = lok.pollAllCallbacks();
    console.log(`  Events: ${dblClickEvents.map(e => e.typeName).join(', ')}`);
    const dblText = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
    console.log(`  getTextSelection: ${dblText ? `"${dblText}"` : '(empty)'}`);

    lok.disableSyncEvents();
    lok.unregisterCallback(docPtr);

    // ====== STRATEGY 3: Save as TXT to extract text ======
    console.log('\n=== STRATEGY 3: Save as TXT ===\n');

    const txtPath = '/tmp/diag/output.txt';
    try {
      lok.documentSaveAs(docPtr, txtPath, 'txt', '');
      const txtContent = mod.FS.readFile(txtPath, { encoding: 'utf8' }) as string;
      console.log(`saveAs txt result (${txtContent.length} chars):`);
      console.log(`  "${txtContent.substring(0, 300)}${txtContent.length > 300 ? '...' : ''}"`);
    } catch (err) {
      console.log(`  saveAs txt failed: ${(err as Error).message}`);
    } finally {
      try { mod.FS.unlink(txtPath); } catch { /* ignore */ }
    }

    lok.documentDestroy(docPtr);

    // ====== STRATEGY 4: Writer-based PDF Import ======
    console.log('\n=== STRATEGY 4: Writer PDF Import ===\n');

    // Try loading with writer_pdf_import filter
    const writerPath = '/tmp/diag/writer.pdf';
    mod.FS.writeFile(writerPath, new Uint8Array(pdfBuffer));

    // Use loadWithOptions to specify the writer_pdf_import filter
    // FilterName=writer_pdf_import
    const writerDocPtr = lok.documentLoadWithOptions(writerPath, 'FilterName=writer_pdf_import');
    console.log('Writer import docPtr:', writerDocPtr);

    if (writerDocPtr !== 0) {
      const writerDocType = lok.documentGetDocumentType(writerDocPtr);
      const writerNumParts = lok.documentGetParts(writerDocPtr);
      console.log(`documentType: ${writerDocType} (0=Writer), pages: ${writerNumParts}`);

      lok.documentInitializeForRendering(writerDocPtr);
      lok.documentSetPart(writerDocPtr, 0);

      // Try getAllText
      const writerText = lok.getAllText(writerDocPtr);
      console.log(`getAllText (${writerText?.length ?? 0} chars):`);
      if (writerText && writerText.length > 0) {
        console.log(`  "${writerText.substring(0, 500)}${writerText.length > 500 ? '...' : ''}"`);
      } else {
        console.log('  (empty)');
      }

      // Try SelectAll + getTextSelection
      lok.enableSyncEvents();
      lok.registerCallback(writerDocPtr);
      lok.postUnoCommand(writerDocPtr, '.uno:SelectAll');
      lok.flushCallbacks(writerDocPtr);
      const writerSelText = lok.getTextSelection(writerDocPtr, 'text/plain;charset=utf-8');
      console.log(`SelectAll -> getTextSelection (${writerSelText?.length ?? 0} chars):`);
      if (writerSelText && writerSelText.length > 0) {
        console.log(`  "${writerSelText.substring(0, 500)}${writerSelText.length > 500 ? '...' : ''}"`);
      } else {
        console.log('  (empty)');
      }

      // Try save as txt
      const writerTxtPath = '/tmp/diag/writer-output.txt';
      try {
        lok.documentSaveAs(writerDocPtr, writerTxtPath, 'txt', '');
        const writerTxtContent = mod.FS.readFile(writerTxtPath, { encoding: 'utf8' }) as string;
        console.log(`saveAs txt (${writerTxtContent.length} chars):`);
        console.log(`  "${writerTxtContent.substring(0, 500)}${writerTxtContent.length > 500 ? '...' : ''}"`);
      } catch (err) {
        console.log(`  saveAs txt failed: ${(err as Error).message}`);
      } finally {
        try { mod.FS.unlink(writerTxtPath); } catch { /* ignore */ }
      }

      lok.disableSyncEvents();
      lok.unregisterCallback(writerDocPtr);
      lok.documentDestroy(writerDocPtr);
    } else {
      console.log('Writer import failed - docPtr is 0');
      const error = lok.getError();
      console.log('Error:', error);
    }

    try { mod.FS.unlink(writerPath); } catch { /* ignore */ }

  } finally {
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
