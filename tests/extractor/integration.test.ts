/**
 * Integration test for structured text extraction from a real PDF.
 *
 * Uses SubprocessConverter to run WASM in a separate process.
 * Test_NAPA.pdf is image-only; 300_orenda_lease.pdf has text.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { SubprocessConverter } from '../../src/subprocess.worker-converter.js';
import type { TextBlock } from '../../src/extractor/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const WASM_PATH = join(__dirname, '..', '..', 'wasm');
const OUTPUT_DIR = join(__dirname, '..', '..', 'test-output');

describe('PDF extraction integration', () => {
  it('should extract from text PDF (300_orenda_lease.pdf)', async () => {
    const pdfPath = join(__dirname, '..', '300_orenda_lease.pdf');
    if (!existsSync(pdfPath)) {
      console.warn('Skipping: 300_orenda_lease.pdf not found');
      return;
    }

    const converter = new SubprocessConverter({ wasmPath: WASM_PATH, verbose: false });
    await converter.initialize();

    try {
      const pdfBuffer = readFileSync(pdfPath);
      const result = await converter.extractStructuredText(pdfBuffer, 'pdf', {
        pages: [0],
        gridStep: 500,
        extractWords: false,
      });

      expect(result.documentType).toBe('draw');
      expect(result.pageCount).toBeGreaterThan(0);

      const lineBlocks = result.allBlocks.filter((b: TextBlock) => b.type === 'LINE');
      expect(lineBlocks.length).toBeGreaterThan(0);

      for (const block of lineBlocks) {
        expect(block.geometry.boundingBox).toBeDefined();
        expect(block.geometry.twips).toBeDefined();
        expect(block.geometry.polygon).toHaveLength(4);
      }
    } finally {
      await converter.destroy();
    }
  }, 120000);

  it('should extract from image PDF (Test_NAPA.pdf, may have no text)', async () => {
    const pdfPath = join(__dirname, '..', 'Test_NAPA.pdf');
    if (!existsSync(pdfPath)) {
      console.warn('Skipping: Test_NAPA.pdf not found');
      return;
    }

    try {
      mkdirSync(OUTPUT_DIR, { recursive: true });
    } catch {
      /* exists */
    }

    const converter = new SubprocessConverter({ wasmPath: WASM_PATH, verbose: false });
    await converter.initialize();

    try {
      const pdfBuffer = readFileSync(pdfPath);
      const result = await converter.extractStructuredText(pdfBuffer, 'pdf', {
        pages: [0],
        extractWords: false,
      });

      expect(result.documentType).toBe('draw');
      expect(result.pageCount).toBeGreaterThan(0);
      // Test_NAPA is image-only; may have 0 LINE blocks
    } finally {
      await converter.destroy();
    }
  }, 120000);
});
