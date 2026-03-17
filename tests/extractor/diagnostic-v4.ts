/**
 * Diagnostic v4: Try to break apart PDF object or access its text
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
  console.log('=== PDF Extraction Diagnostic v4 ===\n');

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

    // Select the PDF object
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();

    // ====== Try various commands to break apart or access PDF content ======
    console.log('=== Trying commands to access PDF text ===\n');

    const commands = [
      // Break apart commands
      '.uno:Break',
      '.uno:BreakLink',
      '.uno:ConvertInto3D',
      '.uno:ConvertIntoBitmap',
      '.uno:ConvertIntoMetaFile',
      '.uno:ConvertToContour',
      '.uno:ChangeBezier',
      '.uno:Dismantle',
      '.uno:ExplodeGroup',
      '.uno:EnterGroup',
      // Convert to editable
      '.uno:FontWork',
      '.uno:EditStyle',
      '.uno:EditHyperlink',
      // Export text
      '.uno:ExportToPDF',
      '.uno:ExportDirectToPDF',
    ];

    for (const cmd of commands) {
      lok.clearCallbackQueue();
      lok.postUnoCommand(docPtr, cmd);
      lok.flushCallbacks(docPtr);

      const events = lok.pollAllCallbacks();
      const stateChanges = events.filter(e => e.typeName === 'STATE_CHANGED');
      const commandResults = events.filter(e => e.typeName === 'UNO_COMMAND_RESULT');

      console.log(`${cmd}:`);
      if (commandResults.length > 0) {
        for (const r of commandResults) {
          console.log(`  Result: ${r.payload.substring(0, 100)}`);
        }
      }
      if (events.length > 0 && commandResults.length === 0) {
        console.log(`  ${events.length} events (${events.map(e => e.typeName).slice(0, 5).join(', ')})`);
      }
      if (events.length === 0) {
        console.log(`  (no events)`);
      }

      // Check if text is now available
      const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
      if (text && text.trim().length > 0) {
        console.log(`  *** TEXT FOUND: "${text.substring(0, 200)}" ***`);
      }

      // Re-select after each command
      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
    }

    // ====== Try getCommandValues with object-related queries ======
    console.log('\n=== getCommandValues for selected object ===\n');

    const queries = [
      '.uno:TransformDialog',
      '.uno:ObjectTitleDescription',
      '.uno:FrameDialog',
      '.uno:ObjectMenue',
      '.uno:CurrentURL',
      '.uno:FullName',
      '.uno:Text',
      '.uno:CharacterMenu',
      '.uno:ParagraphMenu',
      '.uno:FormatObjectMenu',
    ];

    for (const query of queries) {
      const result = lok.getCommandValues(docPtr, query);
      if (result && result.length > 0) {
        console.log(`${query}: ${result.substring(0, 200)}`);
      }
    }

    // ====== Try double-clicking to edit the object ======
    console.log('\n=== Try entering edit mode for PDF object ===\n');

    // First select the object
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);

    // Double-click / Enter to try to edit
    lok.clearCallbackQueue();
    lok.postKeyEvent(docPtr, 0, 13, 1280); // Enter
    lok.flushCallbacks(docPtr);

    let events = lok.pollAllCallbacks();
    console.log(`After Enter: ${events.length} events`);
    for (const e of events.slice(0, 10)) {
      console.log(`  [${e.typeName}] ${e.payload.substring(0, 100)}`);
    }

    // Try F2 to edit
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);
    lok.clearCallbackQueue();
    lok.postKeyEvent(docPtr, 0, 0, 0x1101); // F2 key
    lok.flushCallbacks(docPtr);

    events = lok.pollAllCallbacks();
    console.log(`After F2: ${events.length} events`);
    for (const e of events.slice(0, 10)) {
      console.log(`  [${e.typeName}] ${e.payload.substring(0, 100)}`);
    }

    // Try SelectAll again after entering
    lok.clearCallbackQueue();
    lok.postUnoCommand(docPtr, '.uno:SelectAll');
    lok.flushCallbacks(docPtr);

    const text = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');
    console.log(`\ngetTextSelection after entering: ${text ? `"${text.substring(0, 200)}"` : '(empty)'}`);

    // ====== Check what file formats we can save to ======
    console.log('\n=== Try saving to different formats ===\n');

    const formats = ['odt', 'docx', 'html', 'txt', 'rtf'];
    for (const fmt of formats) {
      const outPath = `/tmp/diag/output.${fmt}`;
      try {
        lok.documentSaveAs(docPtr, outPath, fmt, '');
        const content = mod.FS.readFile(outPath, { encoding: 'utf8' }) as string;
        console.log(`Save as ${fmt}: ${content.length} chars`);
        if (content.length > 0 && content.length < 1000) {
          console.log(`  Content: ${content.substring(0, 300)}`);
        } else if (content.length > 0) {
          console.log(`  First 300 chars: ${content.substring(0, 300)}`);
        }
        mod.FS.unlink(outPath);
      } catch (err) {
        console.log(`Save as ${fmt}: failed - ${(err as Error).message}`);
      }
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
