/**
 * Validate the new double-click extraction approach end-to-end.
 * Run with: npx tsx tests/extractor/validate-extraction.ts
 */

import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { LibreOfficeConverter } from '../../src/converter-node.js';
import type { WasmLoaderModule } from '../../src/types.js';
import { extractStructuredText } from '../../src/extractor/text-extractor.js';

const require = createRequire(import.meta.url);
const wasmLoader = require('../../wasm/loader.cjs') as WasmLoaderModule;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function testPdf(pdfPath: string, label: string) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`Testing: ${label}`);
  console.log(`${'='.repeat(60)}`);

  const converter = new LibreOfficeConverter({
    wasmPath: join(__dirname, '..', '..', 'wasm'),
    verbose: false,
    wasmLoader,
  });
  await converter.initialize();

  const lok = converter.getLokBindings()!;
  const mod = converter.getModule()!;

  const pdfBuffer = readFileSync(pdfPath);
  const inputPath = '/tmp/validate/doc.pdf';
  try { mod.FS.mkdir('/tmp/validate'); } catch { /* exists */ }
  mod.FS.writeFile(inputPath, new Uint8Array(pdfBuffer));

  const docPtr = lok.documentLoad(inputPath);

  try {
    const startTime = Date.now();
    const result = extractStructuredText(lok, docPtr, {
      pages: [0],
      gridStep: 200,
    });
    const elapsed = Date.now() - startTime;

    console.log(`\nExtraction completed in ${elapsed}ms`);
    console.log(`Pages: ${result.pageCount}`);
    console.log(`Total blocks: ${result.totalBlocks}`);
    console.log(`Document type: ${result.documentType}`);

    const lineBlocks = result.allBlocks.filter(b => b.type === 'LINE');
    console.log(`LINE blocks: ${lineBlocks.length}`);

    if (lineBlocks.length > 0) {
      console.log(`\nFirst 20 LINE blocks:`);
      for (const block of lineBlocks.slice(0, 20)) {
        const bb = block.geometry.twips;
        console.log(`  [${block.id}] (${bb.x},${bb.y} ${bb.width}x${bb.height}) "${block.text.substring(0, 80)}"`);
      }

      const allText = lineBlocks.map(b => b.text).join('\n');
      console.log(`\nTotal text length: ${allText.length} chars`);
      console.log(`Preview: "${allText.substring(0, 300)}"`);
    } else {
      console.log('\nNo text blocks found.');
    }
  } finally {
    lok.documentDestroy(docPtr);
    try { mod.FS.unlink(inputPath); } catch { /* ignore */ }
    try { mod.FS.rmdir('/tmp/validate'); } catch { /* ignore */ }
    await converter.destroy();
  }
}

async function main() {
  console.log('=== Extraction Validation ===');

  await testPdf(
    join(__dirname, '..', '300_orenda_lease.pdf'),
    '300_orenda_lease.pdf (text PDF, 63 pages)'
  );

  console.log('\n\nDone.');
  process.exit(0);
}

main().catch((err: Error) => {
  console.error('Validation failed:', err);
  console.error(err.stack);
  process.exit(1);
});
