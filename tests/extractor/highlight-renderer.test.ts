// tests/extractor/highlight-renderer.test.ts
import { describe, it, expect, vi } from 'vitest';
import type { LOKBindings } from '../../src/lok-bindings.js';
import {
  parseColor,
  paintRect,
  paintRectBorder,
  renderHighlightedPage,
} from '../../src/extractor/highlight-renderer.js';
import type { ExtractionResult, TextBlock } from '../../src/extractor/types.js';

// ============================================
// Color Parsing Tests
// ============================================

describe('parseColor', () => {
  it('should parse rgba() format', () => {
    const color = parseColor('rgba(255, 128, 0, 0.5)');
    expect(color).toEqual({ r: 255, g: 128, b: 0, a: 128 });
  });

  it('should parse rgb() format (defaults to full opacity)', () => {
    const color = parseColor('rgb(100, 200, 50)');
    expect(color).toEqual({ r: 100, g: 200, b: 50, a: 255 });
  });

  it('should parse #rrggbb format', () => {
    const color = parseColor('#ff8000');
    expect(color).toEqual({ r: 255, g: 128, b: 0, a: 255 });
  });

  it('should parse #rgb shorthand', () => {
    const color = parseColor('#f80');
    expect(color).toEqual({ r: 255, g: 136, b: 0, a: 255 });
  });

  it('should return yellow fallback for invalid color', () => {
    const color = parseColor('not-a-color');
    expect(color.r).toBe(255);
    expect(color.g).toBe(255);
    expect(color.b).toBe(0);
  });

  it('should return fallback for empty string', () => {
    const color = parseColor('');
    expect(color.r).toBe(255);
  });
});

// ============================================
// RGBA Buffer Painting Tests
// ============================================

describe('paintRect', () => {
  it('should paint a rectangle on an RGBA buffer', () => {
    // 4x4 pixel buffer, initially all black (with alpha=255)
    const buffer = new Uint8Array(4 * 4 * 4).fill(0);
    for (let i = 3; i < buffer.length; i += 4) buffer[i] = 255; // set alpha to 255

    // Paint a 2x2 red rect at (1,1) with full opacity
    paintRect(buffer, 4, 4, 1, 1, 2, 2, { r: 255, g: 0, b: 0, a: 255 });

    // Check pixel at (1,1)
    const offset = (1 * 4 + 1) * 4;
    expect(buffer[offset]).toBe(255); // R
    expect(buffer[offset + 1]).toBe(0); // G
    expect(buffer[offset + 2]).toBe(0); // B

    // Check pixel at (0,0) - should still be black
    expect(buffer[0]).toBe(0); // R
    expect(buffer[1]).toBe(0); // G
    expect(buffer[2]).toBe(0); // B
  });

  it('should alpha-blend semi-transparent colors', () => {
    const buffer = new Uint8Array(2 * 2 * 4);
    // Set pixel (0,0) to white
    buffer[0] = 255; buffer[1] = 255; buffer[2] = 255; buffer[3] = 255;

    // Paint 50% opacity red
    paintRect(buffer, 2, 2, 0, 0, 1, 1, { r: 255, g: 0, b: 0, a: 128 });

    // Result should be ~halfway between white and red
    // R: 255*0.5 + 255*0.5 = 255
    expect(buffer[0]).toBeGreaterThan(200);
    // G: 0*0.5 + 255*0.5 = ~128
    expect(buffer[1]).toBeGreaterThan(100);
    expect(buffer[1]).toBeLessThan(160);
  });

  it('should clamp to buffer bounds', () => {
    const buffer = new Uint8Array(4 * 4 * 4).fill(0);
    // Should not throw when painting outside bounds
    expect(() => {
      paintRect(buffer, 4, 4, -2, -2, 10, 10, { r: 255, g: 0, b: 0, a: 255 });
    }).not.toThrow();
  });
});

describe('paintRectBorder', () => {
  it('should paint only the border of a rectangle', () => {
    const buffer = new Uint8Array(10 * 10 * 4).fill(0);

    paintRectBorder(buffer, 10, 10, 2, 2, 6, 6, 1, { r: 255, g: 0, b: 0, a: 255 });

    // Top-left corner should be painted
    const topLeft = ((2) * 10 + 2) * 4;
    expect(buffer[topLeft]).toBe(255);

    // Center should NOT be painted (it's inside the border)
    const center = (5 * 10 + 5) * 4;
    expect(buffer[center]).toBe(0);
  });
});

// ============================================
// renderHighlightedPage Tests
// ============================================

function createMockLokForRender(): LOKBindings {
  return {
    documentSetPart: vi.fn(),
    renderPageFullQuality: vi.fn().mockReturnValue({
      data: new Uint8Array(20 * 20 * 4).fill(200), // 20x20 grey image
      width: 20,
      height: 20,
      dpi: 150,
    }),
  } as unknown as LOKBindings;
}

function createMockExtractionResult(): ExtractionResult {
  const block: TextBlock = {
    id: 'page_0_line_0',
    type: 'LINE',
    text: 'Hello World',
    confidence: 1.0,
    geometry: {
      boundingBox: { x: 0.1, y: 0.2, width: 0.5, height: 0.1 },
      polygon: [
        { x: 0.1, y: 0.2 },
        { x: 0.6, y: 0.2 },
        { x: 0.6, y: 0.3 },
        { x: 0.1, y: 0.3 },
      ],
      twips: { x: 100, y: 200, width: 500, height: 100 },
    },
    page: 0,
    font: { name: 'Arial', size: 12, bold: false, italic: false, underline: false },
  };

  return {
    pages: [{
      index: 0,
      widthTwips: 1000,
      heightTwips: 1000,
      blocks: [block],
    }],
    pageCount: 1,
    totalBlocks: 1,
    documentType: 'draw',
    allBlocks: [block],
  };
}

describe('renderHighlightedPage', () => {
  it('should render page with highlight overlay', async () => {
    const lok = createMockLokForRender();
    const extraction = createMockExtractionResult();

    const result = await renderHighlightedPage(
      lok, 12345, 0, extraction,
      ['page_0_line_0'],
      { fillColor: 'rgba(255, 255, 0, 0.3)', format: 'png' }
    );

    expect(result.pageIndex).toBe(0);
    expect(result.width).toBe(20);
    expect(result.height).toBe(20);
    expect(result.highlightedBlockIds).toContain('page_0_line_0');
    expect(result.missingBlockIds).toHaveLength(0);
    expect(result.encodedImage).toBeInstanceOf(Buffer);
    expect(result.mimeType).toBe('image/png');
  });

  it('should report missing block IDs', async () => {
    const lok = createMockLokForRender();
    const extraction = createMockExtractionResult();

    const result = await renderHighlightedPage(
      lok, 12345, 0, extraction,
      ['page_0_line_0', 'page_0_line_99'],
    );

    expect(result.missingBlockIds).toContain('page_0_line_99');
  });

  it('should handle empty block ID list', async () => {
    const lok = createMockLokForRender();
    const extraction = createMockExtractionResult();

    const result = await renderHighlightedPage(
      lok, 12345, 0, extraction, [],
    );

    expect(result.highlightedBlockIds).toHaveLength(0);
    // Should still produce a rendered image
    expect(result.encodedImage.length).toBeGreaterThan(0);
  });

  it('should handle blocks on wrong page', async () => {
    const lok = createMockLokForRender();
    const extraction = createMockExtractionResult();
    // page_0_line_0 is on page 0, but we render page 1
    const result = await renderHighlightedPage(
      lok, 12345, 1, extraction,
      ['page_0_line_0'],
    );

    // Block exists but is not on page 1
    expect(result.highlightedBlockIds).toHaveLength(0);
  });
});
