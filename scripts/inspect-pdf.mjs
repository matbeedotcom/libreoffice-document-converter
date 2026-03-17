#!/usr/bin/env node
/**
 * Verify PDF text extraction via getDocumentText.
 * Run: npm run inspect:pdf
 */
import { WorkerConverter } from '../dist/index.js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pdfPath = join(__dirname, '..', 'tests', '300_orenda_lease.pdf');

const c = new WorkerConverter({ verbose: false });
await c.initialize();
const buf = readFileSync(pdfPath);
const text = await c.getDocumentText(buf, 'pdf');
await c.destroy();

console.log('Text length:', text?.length ?? 0);
console.log('Preview:', (text || 'null').substring(0, 300));
if (!text || text.length === 0) {
  process.exit(1);
}
