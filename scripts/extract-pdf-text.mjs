#!/usr/bin/env node
/**
 * Extract full text from a PDF to stdout or a file.
 * Uses extractStructuredText for full-document extraction (all pages).
 * Usage: node scripts/extract-pdf-text.mjs [pdf-path] [output-path]
 * Example: node scripts/extract-pdf-text.mjs tests/300_orenda_lease.pdf output.txt
 */
import { SubprocessConverter } from '../dist/index.js';
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pdfPath = process.argv[2] || join(__dirname, '..', 'tests', '300_orenda_lease.pdf');
const outPath = process.argv[3];

const converter = new SubprocessConverter({
  wasmPath: join(__dirname, '..', 'wasm'),
  verbose: false,
});
await converter.initialize();

const buf = readFileSync(pdfPath);
const result = await converter.extractStructuredText(buf, 'pdf', { gridStep: 500 });
await converter.destroy();

const text = result.allBlocks
  .filter(b => b.type === 'LINE' && b.text)
  .map(b => b.text)
  .join('\n');

if (outPath) {
  try { mkdirSync(dirname(outPath), { recursive: true }); } catch {}
  writeFileSync(outPath, text, 'utf8');
  console.error(`Wrote ${text.length} chars to ${outPath}`);
} else {
  console.log(text);
}
