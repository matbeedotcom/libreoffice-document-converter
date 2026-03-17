/**
 * Comprehensive diagnostic: test EVERY untried approach for PDF text extraction.
 * Run with: npx tsx tests/extractor/diagnostic-comprehensive.ts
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
const TEST_PDF_NAPA = join(__dirname, '..', 'Test_NAPA.pdf');

function logResult(label: string, text: string | null | undefined) {
  if (text && text.trim().length > 0) {
    console.log(`  ✅ ${label}: ${text.trim().length} chars — "${text.trim().substring(0, 150)}"`);
  } else {
    console.log(`  ❌ ${label}: (empty)`);
  }
}

function logEvents(label: string, events: Array<{ typeName: string; payload: string }>) {
  console.log(`  ${label}: ${events.length} events`);
  for (const e of events.slice(0, 8)) {
    console.log(`    [${e.typeName}] ${e.payload.substring(0, 120)}`);
  }
}

async function main() {
  console.log('=== Comprehensive PDF Text Extraction Diagnostic ===\n');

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
    const docType = lok.documentGetDocumentType(docPtr);
    const numParts = lok.documentGetParts(docPtr);
    const docSize = lok.documentGetDocumentSize(docPtr);
    console.log(`Document: type=${docType} (3=Draw), pages=${numParts}, size=${docSize.width}x${docSize.height}\n`);

    lok.documentInitializeForRendering(docPtr);
    const viewId = lok.createView(docPtr);
    lok.setView(docPtr, viewId);
    lok.documentSetPart(docPtr, 0);

    // ============================================================
    // GROUP A: Simple text APIs
    // ============================================================
    console.log('═══════════════════════════════════════');
    console.log('GROUP A: Simple text APIs');
    console.log('═══════════════════════════════════════');

    // A1: getAllText (baseline, no setup)
    console.log('\n--- A1: getAllText (baseline, no break) ---');
    logResult('getAllText', lok.getAllText(docPtr));

    // A2: Enable sync + edit mode, then getAllText
    console.log('\n--- A2: getAllText with sync+edit mode ---');
    lok.enableSyncEvents();
    lok.registerCallback(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Edit');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    logResult('getAllText (edit mode)', lok.getAllText(docPtr));

    // A3: Break + getAllText
    console.log('\n--- A3: Break + getAllText ---');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    logResult('getAllText (after break)', lok.getAllText(docPtr));

    // A4: Break + SelectAll + getTextSelection
    console.log('\n--- A4: Break + SelectAll + getTextSelection ---');
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    const a4events = lok.pollAllCallbacks();
    logEvents('SelectAll events', a4events);
    logResult('getTextSelection', lok.getTextSelection(docPtr, 'text/plain;charset=utf-8'));
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // A5: Double break + getAllText
    console.log('\n--- A5: Double break + getAllText ---');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    logResult('getAllText (double break)', lok.getAllText(docPtr));

    // Undo all breaks to reset state
    for (let i = 0; i < 5; i++) {
      lok.postUnoCommand(docPtr, '.uno:Undo');
      lok.flushCallbacks(docPtr);
    }
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    // ============================================================
    // GROUP B: UNO commands for shape access
    // ============================================================
    console.log('\n═══════════════════════════════════════');
    console.log('GROUP B: UNO commands for shape access');
    console.log('═══════════════════════════════════════');

    // B1: .uno:EnterGroup (without break)
    console.log('\n--- B1: EnterGroup (no break) ---');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:EnterGroup');
    lok.flushCallbacks(docPtr);
    const b1events = lok.pollAllCallbacks();
    logEvents('EnterGroup events', b1events);
    logResult('getTextSelection after EnterGroup', lok.getTextSelection(docPtr, 'text/plain;charset=utf-8'));
    // Try SelectAll inside the group
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    logResult('SelectAll inside group', lok.getTextSelection(docPtr, 'text/plain;charset=utf-8'));
    lok.postUnoCommand(docPtr, '.uno:LeaveGroup');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // B2: EnterGroup + Tab inside group
    console.log('\n--- B2: EnterGroup + Tab inside group ---');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:EnterGroup');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.postKeyEvent(docPtr, 0, 0, 0x0F09); // Tab
    lok.flushCallbacks(docPtr);
    const b2tabEvents = lok.pollAllCallbacks();
    logEvents('Tab inside group', b2tabEvents);
    lok.postUnoCommand(docPtr, '.uno:LeaveGroup');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // B3: .uno:NextObject / .uno:PreviousObject
    console.log('\n--- B3: NextObject / PreviousObject ---');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:NextObject');
    lok.flushCallbacks(docPtr);
    const b3events = lok.pollAllCallbacks();
    logEvents('NextObject events', b3events);
    const b3gs = b3events.find(e => e.typeName === 'GRAPHIC_SELECTION');
    if (b3gs) {
      console.log(`  GRAPHIC_SELECTION: ${b3gs.payload.substring(0, 100)}`);
      // Try entering it
      lok.clearCallbackQueue();
      lok.postUnoCommand(docPtr, '.uno:EnterGroup');
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
      logResult('Text after NextObject+EnterGroup+SelectAll', lok.getTextSelection(docPtr, 'text/plain;charset=utf-8'));
      lok.postUnoCommand(docPtr, '.uno:LeaveGroup');
      lok.flushCallbacks(docPtr);
    }
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // B4: .uno:TabCycleForward
    console.log('\n--- B4: TabCycleForward ---');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:TabCycleForward');
    lok.flushCallbacks(docPtr);
    const b4events = lok.pollAllCallbacks();
    logEvents('TabCycleForward events', b4events);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // ============================================================
    // GROUP C: getCommandValues queries
    // ============================================================
    console.log('\n═══════════════════════════════════════');
    console.log('GROUP C: getCommandValues queries');
    console.log('═══════════════════════════════════════');

    const commands = [
      '.uno:DrawingObjects',
      '.uno:ObjectProperties',
      '.uno:DrawingObjectProperties',
      '.uno:ShapeType',
      '.uno:CharFontName',
      '.uno:PageStatus',
      '.uno:Context',
      '.uno:ViewAnnotations',
      '.uno:Outline',
    ];

    for (const cmd of commands) {
      try {
        const val = lok.getCommandValues(docPtr, cmd);
        if (val && val.length > 0 && val !== '{}') {
          console.log(`  ${cmd}: ${val.substring(0, 200)}`);
        } else {
          console.log(`  ${cmd}: (empty/null)`);
        }
      } catch (e) {
        console.log(`  ${cmd}: ERROR — ${(e as Error).message}`);
      }
    }

    // getPartInfo for each page
    console.log('\n--- getPartInfo per page ---');
    for (let p = 0; p < Math.min(numParts, 3); p++) {
      const info = lok.getPartInfo(docPtr, p);
      console.log(`  Page ${p}: ${info || '(null)'}`);
    }

    // getPartName for each page
    console.log('\n--- getPartName per page ---');
    for (let p = 0; p < Math.min(numParts, 3); p++) {
      const name = lok.getPartName(docPtr, p);
      console.log(`  Page ${p}: ${name || '(null)'}`);
    }

    // ============================================================
    // GROUP D: Accessibility API
    // ============================================================
    console.log('\n═══════════════════════════════════════');
    console.log('GROUP D: Accessibility API');
    console.log('═══════════════════════════════════════');

    // D1: Enable accessibility, get focused paragraph
    console.log('\n--- D1: Accessibility API (no break) ---');
    lok.setAccessibilityState(docPtr, viewId, true);
    const a11yText1 = lok.getA11yFocusedParagraph(docPtr);
    const a11yPos1 = lok.getA11yCaretPosition(docPtr);
    logResult('getA11yFocusedParagraph', a11yText1);
    console.log(`  Caret position: ${a11yPos1}`);

    // D2: Click somewhere then check a11y
    console.log('\n--- D2: Click + Accessibility ---');
    lok.postMouseEvent(docPtr, 0, docSize.width / 2, 2000, 1, 1, 0);
    lok.postMouseEvent(docPtr, 1, docSize.width / 2, 2000, 1, 1, 0);
    lok.flushCallbacks(docPtr);
    const a11yText2 = lok.getA11yFocusedParagraph(docPtr);
    logResult('A11y after single click', a11yText2);

    // D3: Double-click + a11y
    console.log('\n--- D3: Double-click + Accessibility ---');
    lok.postMouseEvent(docPtr, 0, docSize.width / 2, 2000, 2, 1, 0);
    lok.postMouseEvent(docPtr, 1, docSize.width / 2, 2000, 2, 1, 0);
    lok.flushCallbacks(docPtr);
    const a11yText3 = lok.getA11yFocusedParagraph(docPtr);
    logResult('A11y after double click', a11yText3);

    // D4: Triple-click + a11y
    console.log('\n--- D4: Triple-click + Accessibility ---');
    lok.postMouseEvent(docPtr, 0, docSize.width / 2, 2000, 3, 1, 0);
    lok.postMouseEvent(docPtr, 1, docSize.width / 2, 2000, 3, 1, 0);
    lok.flushCallbacks(docPtr);
    const a11yText4 = lok.getA11yFocusedParagraph(docPtr);
    logResult('A11y after triple click', a11yText4);
    lok.setAccessibilityState(docPtr, viewId, false);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // ============================================================
    // GROUP E: Search / Find
    // ============================================================
    console.log('\n═══════════════════════════════════════');
    console.log('GROUP E: Search / Find API');
    console.log('═══════════════════════════════════════');

    console.log('\n--- E1: ExecuteSearch for common words ---');
    const searchTerms = ['LEASE', 'the'];
    for (const term of searchTerms) {
      try {
        lok.clearCallbackQueue();
        lok.postUnoCommand(docPtr, '.uno:ExecuteSearch', JSON.stringify({
          'SearchItem.SearchString': { type: 'string', value: term },
          'SearchItem.Backward': { type: 'boolean', value: false },
          'SearchItem.RegularExpression': { type: 'boolean', value: false },
        }));
        lok.flushCallbacks(docPtr);
        const searchEvents = lok.pollAllCallbacks();
        const found = searchEvents.find(e => e.typeName === 'SEARCH_RESULT_SELECTION');
        const notFound = searchEvents.find(e => e.typeName === 'SEARCH_NOT_FOUND');
        if (found) {
          console.log(`  Search "${term}": FOUND — ${found.payload.substring(0, 100)}`);
          const selText = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
          logResult(`  Selected text for "${term}"`, selText);
        } else if (notFound) {
          console.log(`  Search "${term}": NOT FOUND`);
        } else {
          console.log(`  Search "${term}": ${searchEvents.length} events — ${searchEvents.map(e => e.typeName).join(', ')}`);
        }
      } catch (e) {
        console.log(`  Search "${term}": ERROR — ${(e as Error).message}`);
      }
    }
    try {
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
    } catch { /* ignore */ }

    // ============================================================
    // GROUP F: Mouse-click with SelectAll (the fix)
    // ============================================================
    console.log('\n═══════════════════════════════════════');
    console.log('GROUP F: Mouse-click + SelectAll (the missing step)');
    console.log('═══════════════════════════════════════');

    // F1: Double-click at center + SelectAll + getTextSelection
    console.log('\n--- F1: Double-click + SelectAll (no break) ---');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    const cx = Math.round(docSize.width / 2);
    const cy = 2000;
    lok.postMouseEvent(docPtr, 0, cx, cy, 2, 1, 0);
    lok.postMouseEvent(docPtr, 1, cx, cy, 2, 1, 0);
    lok.flushCallbacks(docPtr);
    const f1events = lok.pollAllCallbacks();
    logEvents('Double-click events', f1events);
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    logResult('SelectAll + getTextSelection', lok.getTextSelection(docPtr, 'text/plain;charset=utf-8'));
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // F2: Triple-click + SelectAll + getTextSelection
    console.log('\n--- F2: Triple-click + SelectAll (no break) ---');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.postMouseEvent(docPtr, 0, cx, cy, 3, 1, 0);
    lok.postMouseEvent(docPtr, 1, cx, cy, 3, 1, 0);
    lok.flushCallbacks(docPtr);
    const f2events = lok.pollAllCallbacks();
    logEvents('Triple-click events', f2events);
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    logResult('SelectAll + getTextSelection', lok.getTextSelection(docPtr, 'text/plain;charset=utf-8'));
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // F3: Break THEN double-click + SelectAll
    console.log('\n--- F3: Break + double-click + SelectAll ---');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Break');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    // Scan a few positions after break
    const testPositions = [
      { x: cx, y: 2000 },
      { x: cx, y: 4000 },
      { x: cx, y: 6000 },
      { x: cx, y: 8000 },
      { x: 2000, y: 2000 },
      { x: 2000, y: 4000 },
      { x: 9000, y: 2000 },
    ];

    for (const pos of testPositions) {
      lok.clearCallbackQueue();
      lok.postMouseEvent(docPtr, 0, pos.x, pos.y, 2, 1, 0);
      lok.postMouseEvent(docPtr, 1, pos.x, pos.y, 2, 1, 0);
      lok.flushCallbacks(docPtr);

      const events = lok.pollAllCallbacks();
      const gs = events.find(e => e.typeName === 'GRAPHIC_SELECTION');

      if (gs && gs.payload !== 'EMPTY') {
        console.log(`  DblClick (${pos.x},${pos.y}): GRAPHIC_SELECTION = ${gs.payload.substring(0, 60)}`);
        lok.clearCallbackQueue();
        lok.postUnoCommand(docPtr, '.uno:SelectAll');
        lok.flushCallbacks(docPtr);
        const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
        logResult(`    Text at (${pos.x},${pos.y})`, text);
      } else {
        console.log(`  DblClick (${pos.x},${pos.y}): no GRAPHIC_SELECTION`);
      }

      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
    }

    // F4: Break + single click to see if GRAPHIC_SELECTION fires
    console.log('\n--- F4: Break + single click ---');
    for (const pos of testPositions.slice(0, 3)) {
      lok.clearCallbackQueue();
      lok.postMouseEvent(docPtr, 0, pos.x, pos.y, 1, 1, 0);
      lok.postMouseEvent(docPtr, 1, pos.x, pos.y, 1, 1, 0);
      lok.flushCallbacks(docPtr);

      const events = lok.pollAllCallbacks();
      const gs = events.find(e => e.typeName === 'GRAPHIC_SELECTION');

      if (gs && gs.payload !== 'EMPTY') {
        console.log(`  Click (${pos.x},${pos.y}): GRAPHIC_SELECTION = ${gs.payload.substring(0, 60)}`);
      } else {
        console.log(`  Click (${pos.x},${pos.y}): no GRAPHIC_SELECTION (${events.length} events: ${events.map(e => e.typeName).slice(0, 5).join(', ')})`);
      }

      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
    }

    // Undo breaks
    for (let i = 0; i < 5; i++) {
      lok.postUnoCommand(docPtr, '.uno:Undo');
      lok.flushCallbacks(docPtr);
    }

    // ============================================================
    // GROUP G: EnterGroup + mouse (combined)
    // ============================================================
    console.log('\n═══════════════════════════════════════');
    console.log('GROUP G: EnterGroup + mouse navigation');
    console.log('═══════════════════════════════════════');

    // G1: SelectAll + EnterGroup + double-click
    console.log('\n--- G1: SelectAll + EnterGroup + double-click ---');
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:EnterGroup');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    for (const pos of testPositions.slice(0, 3)) {
      lok.clearCallbackQueue();
      lok.postMouseEvent(docPtr, 0, pos.x, pos.y, 2, 1, 0);
      lok.postMouseEvent(docPtr, 1, pos.x, pos.y, 2, 1, 0);
      lok.flushCallbacks(docPtr);

      const events = lok.pollAllCallbacks();
      const gs = events.find(e => e.typeName === 'GRAPHIC_SELECTION');
      const cursor = events.find(e => e.typeName === 'INVALIDATE_VISIBLE_CURSOR');

      if (gs || cursor) {
        console.log(`  InsideGroup DblClick (${pos.x},${pos.y}):`);
        if (gs) console.log(`    GRAPHIC_SELECTION: ${gs.payload.substring(0, 60)}`);
        if (cursor) console.log(`    CURSOR: ${cursor.payload.substring(0, 60)}`);

        lok.clearCallbackQueue();
        lok.postUnoCommand(docPtr, '.uno:SelectAll');
        lok.flushCallbacks(docPtr);
        logResult(`    Text`, lok.getTextSelection(docPtr, 'text/plain;charset=utf-8'));
      } else {
        console.log(`  InsideGroup DblClick (${pos.x},${pos.y}): nothing (${events.length} events)`);
      }

      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
    }

    lok.postUnoCommand(docPtr, '.uno:LeaveGroup');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // G2: SelectAll + EnterGroup + NextObject loop
    console.log('\n--- G2: EnterGroup + NextObject loop ---');
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:EnterGroup');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    for (let i = 0; i < 10; i++) {
      lok.clearCallbackQueue();
      lok.postUnoCommand(docPtr, '.uno:NextObject');
      lok.flushCallbacks(docPtr);
      const events = lok.pollAllCallbacks();
      const gs = events.find(e => e.typeName === 'GRAPHIC_SELECTION');
      if (gs && gs.payload !== 'EMPTY') {
        console.log(`  NextObject ${i}: GRAPHIC_SELECTION = ${gs.payload.substring(0, 60)}`);
        // Enter this object
        lok.clearCallbackQueue();
        lok.postUnoCommand(docPtr, '.uno:EnterGroup');
        lok.flushCallbacks(docPtr);
        lok.postUnoCommand(docPtr, '.uno:SelectAll');
        lok.flushCallbacks(docPtr);
        const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
        if (text?.trim()) {
          logResult(`    Text`, text);
        }
        lok.postUnoCommand(docPtr, '.uno:LeaveGroup');
        lok.flushCallbacks(docPtr);
      } else if (events.length === 0) {
        console.log(`  NextObject ${i}: no events — stopping`);
        break;
      } else {
        console.log(`  NextObject ${i}: ${events.map(e => e.typeName).slice(0, 3).join(', ')}`);
      }
    }

    lok.postUnoCommand(docPtr, '.uno:LeaveGroup');
    lok.flushCallbacks(docPtr);
    lok.postUnoCommand(docPtr, '.uno:Escape');
    lok.flushCallbacks(docPtr);

    // ============================================================
    // Cleanup
    // ============================================================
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
  console.error('Diagnostic failed:', err);
  console.error(err.stack);
  process.exit(1);
});
