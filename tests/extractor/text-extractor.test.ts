// tests/extractor/text-extractor.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LOKBindings, LOKCallbackEvent } from '../../src/lok-bindings.js';
import {
  LOK_CALLBACK_INVALIDATE_VISIBLE_CURSOR,
  LOK_CALLBACK_TEXT_SELECTION,
  LOK_CALLBACK_STATE_CHANGED,
  LOK_CALLBACK_GRAPHIC_SELECTION,
} from '../../src/lok-bindings.js';
import {
  parseRectString,
  normalizeBoundingBox,
  createBlockGeometry,
  boundingBoxToPolygon,
  generateBlockId,
  parseFontFromStateChanges,
  extractCursorPosition,
  extractTextSelectionBounds,
  extractGraphicSelectionBounds,
  extractStructuredText,
  extractFromDrawDocument,
  extractFromWriterDocument,
  extractFromCalcDocument,
  extractFromImpressDocument,
  getBlocksById,
  getBlocksByPage,
} from '../../src/extractor/text-extractor.js';

// ============================================
// Geometry Helpers Tests
// ============================================

describe('parseRectString', () => {
  it('should parse "x, y, w, h" format', () => {
    expect(parseRectString('100, 200, 300, 400')).toEqual({
      x: 100, y: 200, width: 300, height: 400,
    });
  });

  it('should parse "x,y,w,h" format (no spaces)', () => {
    expect(parseRectString('100,200,300,400')).toEqual({
      x: 100, y: 200, width: 300, height: 400,
    });
  });

  it('should return null for empty string', () => {
    expect(parseRectString('')).toBeNull();
  });

  it('should return null for invalid input', () => {
    expect(parseRectString('abc')).toBeNull();
  });

  it('should return null for insufficient parts', () => {
    expect(parseRectString('100, 200')).toBeNull();
  });
});

describe('normalizeBoundingBox', () => {
  it('should normalize twips to 0-1 coordinates', () => {
    const result = normalizeBoundingBox(
      { x: 1000, y: 2000, width: 3000, height: 4000 },
      10000,
      20000
    );
    expect(result).toEqual({
      x: 0.1, y: 0.1, width: 0.3, height: 0.2,
    });
  });

  it('should handle zero page dimensions', () => {
    const result = normalizeBoundingBox(
      { x: 100, y: 200, width: 300, height: 400 },
      0, 0
    );
    expect(result).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});

describe('boundingBoxToPolygon', () => {
  it('should create 4-corner polygon from bounding box', () => {
    const polygon = boundingBoxToPolygon({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
    expect(polygon).toHaveLength(4);
    expect(polygon[0]!.x).toBeCloseTo(0.1); expect(polygon[0]!.y).toBeCloseTo(0.2); // top-left
    expect(polygon[1]!.x).toBeCloseTo(0.4); expect(polygon[1]!.y).toBeCloseTo(0.2); // top-right
    expect(polygon[2]!.x).toBeCloseTo(0.4); expect(polygon[2]!.y).toBeCloseTo(0.6); // bottom-right
    expect(polygon[3]!.x).toBeCloseTo(0.1); expect(polygon[3]!.y).toBeCloseTo(0.6); // bottom-left
  });
});

describe('createBlockGeometry', () => {
  it('should create full geometry with normalized + twips + polygon', () => {
    const geom = createBlockGeometry(
      { x: 500, y: 1000, width: 2000, height: 500 },
      10000, 5000
    );
    expect(geom.twips).toEqual({ x: 500, y: 1000, width: 2000, height: 500 });
    expect(geom.boundingBox.x).toBeCloseTo(0.05);
    expect(geom.boundingBox.y).toBeCloseTo(0.2);
    expect(geom.polygon).toHaveLength(4);
  });
});

describe('generateBlockId', () => {
  it('should generate LINE block ID', () => {
    expect(generateBlockId(0, 5, 'LINE')).toBe('page_0_line_5');
  });

  it('should generate WORD block ID', () => {
    expect(generateBlockId(2, 10, 'WORD')).toBe('page_2_word_10');
  });

  it('should generate PAGE block ID', () => {
    expect(generateBlockId(1, 0, 'PAGE')).toBe('page_1_page_0');
  });

  it('should default to LINE type', () => {
    expect(generateBlockId(0, 3)).toBe('page_0_line_3');
  });
});

// ============================================
// Font Parsing Tests
// ============================================

describe('parseFontFromStateChanges', () => {
  it('should parse all font properties', () => {
    const states = new Map([
      ['.uno:CharFontName', 'Arial'],
      ['.uno:FontHeight', '14'],
      ['.uno:Bold', 'true'],
      ['.uno:Italic', 'false'],
      ['.uno:Underline', 'true'],
      ['.uno:FontColor', '16711680'], // red = 0xFF0000 = 16711680
    ]);
    const font = parseFontFromStateChanges(states);
    expect(font.name).toBe('Arial');
    expect(font.size).toBe(14);
    expect(font.bold).toBe(true);
    expect(font.italic).toBe(false);
    expect(font.underline).toBe(true);
    expect(font.color).toBe('#ff0000');
  });

  it('should use defaults when no states provided', () => {
    const font = parseFontFromStateChanges(new Map());
    expect(font.name).toBe('Unknown');
    expect(font.size).toBe(12);
    expect(font.bold).toBe(false);
    expect(font.italic).toBe(false);
    expect(font.underline).toBe(false);
  });
});

// ============================================
// Callback Extraction Tests
// ============================================

describe('extractCursorPosition', () => {
  it('should extract cursor position from plain rect payload', () => {
    const events: LOKCallbackEvent[] = [{
      type: LOK_CALLBACK_INVALIDATE_VISIBLE_CURSOR,
      typeName: 'INVALIDATE_VISIBLE_CURSOR',
      payload: '100, 200, 50, 20',
    }];
    const pos = extractCursorPosition(events);
    expect(pos).toEqual({ x: 100, y: 200, width: 50, height: 20 });
  });

  it('should extract cursor position from JSON payload', () => {
    const events: LOKCallbackEvent[] = [{
      type: LOK_CALLBACK_INVALIDATE_VISIBLE_CURSOR,
      typeName: 'INVALIDATE_VISIBLE_CURSOR',
      payload: '{"rectangle":"300, 400, 10, 15"}',
    }];
    const pos = extractCursorPosition(events);
    expect(pos).toEqual({ x: 300, y: 400, width: 10, height: 15 });
  });

  it('should return null if no cursor events', () => {
    expect(extractCursorPosition([])).toBeNull();
  });
});

describe('extractTextSelectionBounds', () => {
  it('should compute combined bounding box of selection rects', () => {
    const events: LOKCallbackEvent[] = [{
      type: LOK_CALLBACK_TEXT_SELECTION,
      typeName: 'TEXT_SELECTION',
      payload: '100, 200, 300, 50; 100, 250, 200, 50',
    }];
    const bounds = extractTextSelectionBounds(events);
    expect(bounds).toEqual({
      x: 100, y: 200,
      width: 300, height: 100,
    });
  });

  it('should return null for EMPTY payload', () => {
    const events: LOKCallbackEvent[] = [{
      type: LOK_CALLBACK_TEXT_SELECTION,
      typeName: 'TEXT_SELECTION',
      payload: 'EMPTY',
    }];
    expect(extractTextSelectionBounds(events)).toBeNull();
  });
});

describe('extractGraphicSelectionBounds', () => {
  it('should extract graphic bounds', () => {
    const events: LOKCallbackEvent[] = [{
      type: LOK_CALLBACK_GRAPHIC_SELECTION,
      typeName: 'GRAPHIC_SELECTION',
      payload: '500, 1000, 3000, 2000',
    }];
    const bounds = extractGraphicSelectionBounds(events);
    expect(bounds).toEqual({ x: 500, y: 1000, width: 3000, height: 2000 });
  });

  it('should return null for EMPTY', () => {
    const events: LOKCallbackEvent[] = [{
      type: LOK_CALLBACK_GRAPHIC_SELECTION,
      typeName: 'GRAPHIC_SELECTION',
      payload: 'EMPTY',
    }];
    expect(extractGraphicSelectionBounds(events)).toBeNull();
  });
});

// ============================================
// Extraction Function Tests (with mocked LOK)
// ============================================

function createMockLok(overrides?: Partial<LOKBindings>): LOKBindings {
  const gsEvent: LOKCallbackEvent = {
    type: LOK_CALLBACK_GRAPHIC_SELECTION,
    typeName: 'GRAPHIC_SELECTION',
    payload: '500, 1000, 3000, 2000',
  };
  return {
    documentGetParts: vi.fn().mockReturnValue(2),
    documentSetPart: vi.fn(),
    documentGetDocumentSize: vi.fn().mockReturnValue({ width: 12240, height: 15840 }), // Letter size in twips
    documentGetDocumentType: vi.fn().mockReturnValue(3), // Draw
    documentInitializeForRendering: vi.fn(),
    createView: vi.fn().mockReturnValue(1),
    setView: vi.fn(),
    enableSyncEvents: vi.fn(),
    disableSyncEvents: vi.fn(),
    registerCallback: vi.fn(),
    unregisterCallback: vi.fn(),
    clearCallbackQueue: vi.fn(),
    flushCallbacks: vi.fn(),
    postUnoCommand: vi.fn(),
    postKeyEvent: vi.fn(),
    postMouseEvent: vi.fn(),
    getTextSelection: vi.fn().mockReturnValue('Hello World\nLine two'),
    getAllText: vi.fn().mockReturnValue('Hello World\nLine two'),
    resetSelection: vi.fn(),
    selectAll: vi.fn(),
    pollAllCallbacks: vi.fn().mockReturnValue([gsEvent]),
    pollStateChanges: vi.fn().mockReturnValue(new Map()),
    renderPageFullQuality: vi.fn().mockReturnValue({
      data: new Uint8Array(100 * 100 * 4),
      width: 100,
      height: 100,
      dpi: 150,
    }),
    ...overrides,
  } as unknown as LOKBindings;
}

describe('extractFromDrawDocument', () => {
  it('should extract blocks from pages with text', () => {
    const lok = createMockLok();
    const result = extractFromDrawDocument(lok, 12345);

    expect(result.documentType).toBe('draw');
    expect(result.pageCount).toBe(2);
    expect(result.pages.length).toBe(2);
    expect(result.totalBlocks).toBeGreaterThan(0);

    // Should have LINE blocks
    const lineBlocks = result.allBlocks.filter(b => b.type === 'LINE');
    expect(lineBlocks.length).toBeGreaterThan(0);

    // Each LINE block should have text, geometry, and font
    for (const block of lineBlocks) {
      expect(block.text).toBeTruthy();
      expect(block.geometry.boundingBox).toBeDefined();
      expect(block.geometry.twips).toBeDefined();
      expect(block.geometry.polygon).toHaveLength(4);
      expect(block.font).toBeDefined();
      expect(block.page).toBeGreaterThanOrEqual(0);
    }
  });

  it('should handle empty pages', () => {
    const lok = createMockLok({
      getTextSelection: vi.fn().mockReturnValue(''),
    });
    const result = extractFromDrawDocument(lok, 12345);

    // Should still have PAGE blocks
    const pageBlocks = result.allBlocks.filter(b => b.type === 'PAGE');
    expect(pageBlocks.length).toBe(2);
  });

  it('should generate unique block IDs', () => {
    const lok = createMockLok();
    const result = extractFromDrawDocument(lok, 12345);
    const ids = result.allBlocks.map(b => b.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });

  it('should normalize bounding boxes to 0-1 range', () => {
    const lok = createMockLok();
    const result = extractFromDrawDocument(lok, 12345);
    for (const block of result.allBlocks) {
      const bb = block.geometry.boundingBox;
      expect(bb.x).toBeGreaterThanOrEqual(0);
      expect(bb.x).toBeLessThanOrEqual(1);
      expect(bb.y).toBeGreaterThanOrEqual(0);
      expect(bb.y).toBeLessThanOrEqual(1);
    }
  });

  it('should extract only specified pages', () => {
    const lok = createMockLok();
    const result = extractFromDrawDocument(lok, 12345, { pages: [0] });
    expect(result.pages.length).toBe(1);
    expect(result.pages[0]!.index).toBe(0);
  });

  it('should extract words when extractWords option is set', () => {
    const lok = createMockLok();
    const result = extractFromDrawDocument(lok, 12345, { extractWords: true });
    const wordBlocks = result.allBlocks.filter(b => b.type === 'WORD');
    expect(wordBlocks.length).toBeGreaterThan(0);
    expect(wordBlocks[0]!.text).toBeTruthy();
  });
});

describe('extractFromWriterDocument', () => {
  it('should extract paragraphs as LINE blocks', () => {
    const lok = createMockLok({
      documentGetDocumentType: vi.fn().mockReturnValue(0),
    });
    const result = extractFromWriterDocument(lok, 12345);

    expect(result.documentType).toBe('writer');
    const lineBlocks = result.allBlocks.filter(b => b.type === 'LINE');
    expect(lineBlocks.length).toBeGreaterThan(0);
  });

  it('should handle empty documents', () => {
    const lok = createMockLok({
      documentGetDocumentType: vi.fn().mockReturnValue(0),
      getAllText: vi.fn().mockReturnValue(null),
    });
    const result = extractFromWriterDocument(lok, 12345);
    expect(result.totalBlocks).toBe(0);
  });
});

describe('extractFromCalcDocument', () => {
  it('should return a single block with all text', () => {
    const lok = createMockLok({
      documentGetDocumentType: vi.fn().mockReturnValue(1),
    });
    const result = extractFromCalcDocument(lok, 12345);
    expect(result.documentType).toBe('calc');
    expect(result.totalBlocks).toBe(1);
  });
});

describe('extractFromImpressDocument', () => {
  it('should create blocks for each slide', () => {
    const lok = createMockLok({
      documentGetDocumentType: vi.fn().mockReturnValue(2),
    });
    const result = extractFromImpressDocument(lok, 12345);
    expect(result.documentType).toBe('impress');
    expect(result.pages.length).toBe(2);
  });
});

describe('extractStructuredText', () => {
  it('should dispatch to Draw extractor for type 3', () => {
    const lok = createMockLok({ documentGetDocumentType: vi.fn().mockReturnValue(3) });
    const result = extractStructuredText(lok, 12345);
    expect(result.documentType).toBe('draw');
  });

  it('should dispatch to Writer extractor for type 0', () => {
    const lok = createMockLok({ documentGetDocumentType: vi.fn().mockReturnValue(0) });
    const result = extractStructuredText(lok, 12345);
    expect(result.documentType).toBe('writer');
  });

  it('should throw for unsupported document types', () => {
    const lok = createMockLok({ documentGetDocumentType: vi.fn().mockReturnValue(99) });
    expect(() => extractStructuredText(lok, 12345)).toThrow('Unsupported document type');
  });
});

// ============================================
// Utility Function Tests
// ============================================

describe('getBlocksById', () => {
  it('should find blocks by ID and report missing', () => {
    const result = {
      pages: [],
      pageCount: 1,
      totalBlocks: 2,
      documentType: 'draw' as const,
      allBlocks: [
        { id: 'page_0_line_0', type: 'LINE' as const, text: 'Hello', confidence: 1, geometry: {} as any, page: 0, font: {} as any },
        { id: 'page_0_line_1', type: 'LINE' as const, text: 'World', confidence: 1, geometry: {} as any, page: 0, font: {} as any },
      ],
    };

    const { found, missing } = getBlocksById(result, ['page_0_line_0', 'page_0_line_99']);
    expect(found.length).toBe(1);
    expect(found[0]!.text).toBe('Hello');
    expect(missing).toEqual(['page_0_line_99']);
  });
});

describe('getBlocksByPage', () => {
  it('should filter blocks by page index', () => {
    const result = {
      pages: [],
      pageCount: 2,
      totalBlocks: 3,
      documentType: 'draw' as const,
      allBlocks: [
        { id: 'page_0_line_0', type: 'LINE' as const, text: 'A', confidence: 1, geometry: {} as any, page: 0, font: {} as any },
        { id: 'page_0_line_1', type: 'LINE' as const, text: 'B', confidence: 1, geometry: {} as any, page: 0, font: {} as any },
        { id: 'page_1_line_0', type: 'LINE' as const, text: 'C', confidence: 1, geometry: {} as any, page: 1, font: {} as any },
      ],
    };

    const page0Blocks = getBlocksByPage(result, 0);
    expect(page0Blocks.length).toBe(2);

    const page1Blocks = getBlocksByPage(result, 1);
    expect(page1Blocks.length).toBe(1);
    expect(page1Blocks[0]!.text).toBe('C');
  });
});

