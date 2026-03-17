// src/extractor/text-extractor.ts
/**
 * Structured text extraction from documents using LibreOfficeKit.
 *
 * PDFs are loaded as Draw documents where content is organized as shapes on pages.
 * This module walks through shapes, extracts text content, and captures font metadata
 * and spatial positions for each text block.
 *
 * For Writer/Calc/Impress documents, stub implementations are provided that
 * return basic text blocks without full positional data.
 */

import type { LOKBindings, LOKCallbackEvent } from '../lok-bindings.js';
import {
  LOK_CALLBACK_INVALIDATE_VISIBLE_CURSOR,
  LOK_CALLBACK_TEXT_SELECTION,
  LOK_CALLBACK_STATE_CHANGED,
  LOK_CALLBACK_GRAPHIC_SELECTION,
} from '../lok-bindings.js';

import type {
  TextBlock,
  FontInfo,
  BlockGeometry,
  NormalizedBoundingBox,
  TwipsBoundingBox,
  Point,
  PageExtraction,
  ExtractionResult,
  ExtractionOptions,
} from './types.js';

// ============================================
// Geometry Helpers
// ============================================

/**
 * Parse a LOK rectangle string "x, y, width, height" into a TwipsBoundingBox.
 * LOK separates values with ", " (comma-space).
 */
export function parseRectString(rectStr: string): TwipsBoundingBox | null {
  if (!rectStr || rectStr.trim() === '') return null;

  // Handle both "x, y, w, h" and "x,y,w,h" formats
  const parts = rectStr.split(/[,;]/).map(s => parseInt(s.trim(), 10));
  if (parts.length < 4 || parts.some(isNaN)) return null;

  return {
    x: parts[0]!,
    y: parts[1]!,
    width: parts[2]!,
    height: parts[3]!,
  };
}

/**
 * Normalize a twips bounding box to 0-1 coordinates relative to page dimensions.
 */
export function normalizeBoundingBox(
  twips: TwipsBoundingBox,
  pageWidthTwips: number,
  pageHeightTwips: number
): NormalizedBoundingBox {
  if (pageWidthTwips === 0 || pageHeightTwips === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  return {
    x: twips.x / pageWidthTwips,
    y: twips.y / pageHeightTwips,
    width: twips.width / pageWidthTwips,
    height: twips.height / pageHeightTwips,
  };
}

/**
 * Create a polygon (4 corners) from a normalized bounding box.
 */
export function boundingBoxToPolygon(
  bb: NormalizedBoundingBox
): [Point, Point, Point, Point] {
  return [
    { x: bb.x, y: bb.y }, // top-left
    { x: bb.x + bb.width, y: bb.y }, // top-right
    { x: bb.x + bb.width, y: bb.y + bb.height }, // bottom-right
    { x: bb.x, y: bb.y + bb.height }, // bottom-left
  ];
}

/**
 * Create a full BlockGeometry from a twips bounding box and page dimensions.
 */
export function createBlockGeometry(
  twips: TwipsBoundingBox,
  pageWidthTwips: number,
  pageHeightTwips: number
): BlockGeometry {
  const normalized = normalizeBoundingBox(twips, pageWidthTwips, pageHeightTwips);
  return {
    boundingBox: normalized,
    polygon: boundingBoxToPolygon(normalized),
    twips,
  };
}

// ============================================
// Font Extraction Helpers
// ============================================

/** Default font info when no formatting data is available */
const DEFAULT_FONT: FontInfo = {
  name: 'Unknown',
  size: 12,
  bold: false,
  italic: false,
  underline: false,
};

/**
 * Parse font info from LOK STATE_CHANGED callback events.
 */
export function parseFontFromStateChanges(states: Map<string, string>): FontInfo {
  const font: FontInfo = { ...DEFAULT_FONT };

  const fontName = states.get('.uno:CharFontName');
  if (fontName && fontName.length > 0) {
    font.name = fontName;
  }

  const fontSize = states.get('.uno:FontHeight');
  if (fontSize !== undefined) {
    const size = parseFloat(fontSize);
    if (!isNaN(size)) {
      font.size = size;
    }
  }

  const bold = states.get('.uno:Bold');
  if (bold !== undefined) {
    font.bold = bold === 'true';
  }

  const italic = states.get('.uno:Italic');
  if (italic !== undefined) {
    font.italic = italic === 'true';
  }

  const underline = states.get('.uno:Underline');
  if (underline !== undefined) {
    font.underline = underline === 'true';
  }

  const color = states.get('.uno:FontColor');
  if (color !== undefined && color.length > 0) {
    // LOK reports color as a decimal number
    const colorNum = parseInt(color, 10);
    if (!isNaN(colorNum)) {
      font.color = '#' + colorNum.toString(16).padStart(6, '0');
    }
  }

  return font;
}

/**
 * Extract cursor position from LOK callback events.
 * Returns the first INVALIDATE_VISIBLE_CURSOR rectangle found.
 */
export function extractCursorPosition(events: LOKCallbackEvent[]): TwipsBoundingBox | null {
  for (const event of events) {
    if (event.type === LOK_CALLBACK_INVALIDATE_VISIBLE_CURSOR) {
      // Payload format: "x, y, width, height" or JSON {"rectangle":"x, y, w, h",...}
      let rectStr = event.payload;
      try {
        const parsed = JSON.parse(event.payload);
        if (parsed.rectangle) {
          rectStr = parsed.rectangle;
        }
      } catch {
        // Not JSON, use raw payload
      }
      const rect = parseRectString(rectStr);
      if (rect) return rect;
    }
  }
  return null;
}

/**
 * Extract text selection rectangles from LOK callback events.
 * Returns the combined bounding box of all selection rectangles.
 */
export function extractTextSelectionBounds(events: LOKCallbackEvent[]): TwipsBoundingBox | null {
  for (const event of events) {
    if (event.type === LOK_CALLBACK_TEXT_SELECTION) {
      if (!event.payload || event.payload === 'EMPTY') return null;

      // Payload can be multiple rectangles separated by ";"
      const rects = event.payload.split(';')
        .map(s => s.trim())
        .filter(s => s.length > 0)
        .map(parseRectString)
        .filter((r): r is TwipsBoundingBox => r !== null);

      if (rects.length === 0) return null;

      // Compute combined bounding box
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const r of rects) {
        minX = Math.min(minX, r.x);
        minY = Math.min(minY, r.y);
        maxX = Math.max(maxX, r.x + r.width);
        maxY = Math.max(maxY, r.y + r.height);
      }

      return {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
      };
    }
  }
  return null;
}

/**
 * Extract graphic selection bounds from LOK callback events.
 * When a shape is selected in Draw, LOK sends GRAPHIC_SELECTION with the shape bounds.
 */
export function extractGraphicSelectionBounds(events: LOKCallbackEvent[]): TwipsBoundingBox | null {
  for (const event of events) {
    if (event.type === LOK_CALLBACK_GRAPHIC_SELECTION) {
      if (!event.payload || event.payload === 'EMPTY') return null;
      const rect = parseRectString(event.payload);
      if (rect) return rect;
    }
  }
  return null;
}

/** Shape type 22 = image (background/raster). Filter these out for text extraction. */
const SHAPE_TYPE_IMAGE = 22;

/**
 * Parse GRAPHIC_SELECTION payload into bounds and optional shape type.
 * Payload format: "x, y, width, height" at start, optional "type":N in JSON.
 */
function parseGraphicSelectionPayload(payload: string): { bounds: TwipsBoundingBox; type?: number } | null {
  if (!payload || payload === 'EMPTY') return null;
  const boundsMatch = payload.match(/^(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/);
  if (!boundsMatch) return null;
  const bounds: TwipsBoundingBox = {
    x: parseInt(boundsMatch[1]!, 10),
    y: parseInt(boundsMatch[2]!, 10),
    width: parseInt(boundsMatch[3]!, 10),
    height: parseInt(boundsMatch[4]!, 10),
  };
  const typeMatch = payload.match(/"type"\s*:\s*(\d+)/);
  const type = typeMatch ? parseInt(typeMatch[1]!, 10) : undefined;
  return { bounds, type };
}

// ============================================
// Shape Discovery Helpers
// ============================================

/**
 * Check if a point falls inside any of the given rectangles.
 * Used to skip grid positions that are already covered by a found shape.
 */
function isInsideAnyRect(x: number, y: number, rects: TwipsBoundingBox[]): boolean {
  for (const r of rects) {
    if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) {
      return true;
    }
  }
  return false;
}

// ============================================
// Main Extraction Functions
// ============================================

/**
 * Generate a unique block ID for a given page and block index.
 */
export function generateBlockId(pageIndex: number, blockIndex: number, type: 'LINE' | 'WORD' | 'PAGE' = 'LINE'): string {
  const typePrefix = type.toLowerCase();
  return `page_${pageIndex}_${typePrefix}_${blockIndex}`;
}

/**
 * Extract structured text blocks from a PDF loaded as a Draw document.
 *
 * Strategy (flow-based shape discovery):
 * 1. Break the PDF to decompose groups into individual shapes
 * 2. Double-click at first grid position to prime LOK state
 * 3. Sequential single-clicks at grid positions (no escape between)
 * 4. GRAPHIC_SELECTION callback gives shape bounds; SelectAll + getTextSelection for text
 * 5. Filter: type 22 (image), area > 50% page (background)
 *
 * Key insight: Break-per-probe fails (LOK state corruption). Single Break + flow of
 * clicks without resets allows discovering multiple shapes.
 *
 * @param lok - LOK bindings instance
 * @param docPtr - Document pointer
 * @param options - Extraction options
 * @returns ExtractionResult with all text blocks
 */
export function extractFromDrawDocument(
  lok: LOKBindings,
  docPtr: number,
  options: ExtractionOptions = {}
): ExtractionResult {
  const pageCount = lok.documentGetParts(docPtr);
  const pages: PageExtraction[] = [];
  const allBlocks: TextBlock[] = [];
  let globalBlockIndex = 0;

  // Determine which pages to extract
  const pagesToExtract = options.pages ?? Array.from({ length: pageCount }, (_, i) => i);

  // Initialize for rendering (needed for cursor geometry)
  lok.documentInitializeForRendering(docPtr);

  // Create and set a view — required for UNO commands and key events to work
  const viewId = lok.createView(docPtr);
  lok.setView(docPtr, viewId);

  // Enable sync events so key/mouse events are processed immediately
  lok.enableSyncEvents();

  // Register callback to capture events
  lok.registerCallback(docPtr);

  // Enable edit mode — required for SelectAll, Break, mouse events etc.
  lok.postUnoCommand(docPtr, '.uno:Edit');
  lok.flushCallbacks(docPtr);
  lok.clearCallbackQueue();

  try {
    for (const pageIndex of pagesToExtract) {
      if (pageIndex < 0 || pageIndex >= pageCount) continue;

      // Switch to the page
      lok.documentSetPart(docPtr, pageIndex);

      // Get page dimensions in twips
      const pageSize = lok.documentGetDocumentSize(docPtr);
      const pageWidthTwips = pageSize.width;
      const pageHeightTwips = pageSize.height;

      const pageBlocks: TextBlock[] = [];
      let lineIndex = 0;

      // Create a PAGE-level block
      const pageBlockId = generateBlockId(pageIndex, 0, 'PAGE');
      const pageBlock: TextBlock = {
        id: pageBlockId,
        type: 'PAGE',
        text: '',
        confidence: 1.0,
        geometry: createBlockGeometry(
          { x: 0, y: 0, width: pageWidthTwips, height: pageHeightTwips },
          pageWidthTwips,
          pageHeightTwips
        ),
        page: pageIndex,
        font: { ...DEFAULT_FONT },
        childIds: [],
      };

      // ---- Primary strategy: Flow-based shape discovery ----
      // In Draw mode (PDFs), text lives inside individual shapes.
      // Keyboard events (Tab/Enter) don't work in WASM headless mode.
      // Break-per-probe fails due to LOK state corruption (only first probe works).
      //
      // Working approach (diagnostic-flow):
      // 1. Single Break + Escape
      // 2. Double-click at first grid position to "prime" LOK state
      // 3. Sequential single-clicks at all grid positions WITHOUT escape/reset
      // 4. Each click: GRAPHIC_SELECTION gives bounds; SelectAll + getTextSelection for text
      // 5. Filter: type 22 (image), area > 50% page (background)

      lok.postUnoCommand(docPtr, '.uno:SelectAll');
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:Break');
      lok.flushCallbacks(docPtr);
      lok.postUnoCommand(docPtr, '.uno:Escape');
      lok.flushCallbacks(docPtr);
      lok.clearCallbackQueue();

      const shapeTexts: string[] = [];
      const shapeBounds: TwipsBoundingBox[] = [];
      const shapeFonts: FontInfo[] = [];

      const foundShapeKeys = new Set<string>();
      const foundShapeRects: TwipsBoundingBox[] = [];

      const gridStep = options.gridStep ?? 500;
      const pageArea = pageWidthTwips * pageHeightTwips;

      // Build grid positions (row-major)
      const gridPositions: [number, number][] = [];
      for (let y = gridStep; y < pageHeightTwips; y += gridStep) {
        for (let x = gridStep; x < pageWidthTwips; x += gridStep) {
          gridPositions.push([x, y]);
        }
      }

      if (gridPositions.length === 0) {
        // Tiny page
      } else {
        // Step 1: Double-click at first position to prime LOK state
        const [firstX, firstY] = gridPositions[0]!;
        lok.postMouseEvent(docPtr, 0, firstX, firstY, 2, 1, 0);
        lok.postMouseEvent(docPtr, 1, firstX, firstY, 2, 1, 0);
        lok.flushCallbacks(docPtr);
        lok.pollAllCallbacks();

        // Step 2: Sequential single-clicks at all positions (no escape between)
        for (const [x, y] of gridPositions) {
          if (isInsideAnyRect(x, y, foundShapeRects)) continue;

          lok.clearCallbackQueue();
          lok.postMouseEvent(docPtr, 0, x, y, 1, 1, 0);
          lok.postMouseEvent(docPtr, 1, x, y, 1, 1, 0);
          lok.flushCallbacks(docPtr);

          const events = lok.pollAllCallbacks();
          const gs = events.find((e: LOKCallbackEvent) => e.typeName === 'GRAPHIC_SELECTION');

          if (!gs || !gs.payload || gs.payload === 'EMPTY') continue;

          const parsed = parseGraphicSelectionPayload(gs.payload);
          if (!parsed) continue;

          const { bounds: graphicBounds, type: shapeType } = parsed;

          // Skip images (type 22) and full-page background (>50% area)
          const shapeArea = graphicBounds.width * graphicBounds.height;
          if (shapeType === SHAPE_TYPE_IMAGE || shapeArea > pageArea * 0.5) continue;

          const boundsKey = `${graphicBounds.x},${graphicBounds.y},${graphicBounds.width},${graphicBounds.height}`;
          if (foundShapeKeys.has(boundsKey)) continue;

          // SelectAll inside shape to get text
          lok.clearCallbackQueue();
          lok.postUnoCommand(docPtr, '.uno:SelectAll');
          lok.flushCallbacks(docPtr);

          const shapeText = lok.getTextSelection(docPtr, 'text/plain;charset=utf-8');

          const stateEvents = lok.pollAllCallbacks();
          const statesFromEvents = parseStatesFromEvents(stateEvents);
          const fontStates = lok.pollStateChanges();
          for (const [k, v] of statesFromEvents) {
            if (!fontStates.has(k)) fontStates.set(k, v);
          }
          const font = parseFontFromStateChanges(fontStates);

          foundShapeKeys.add(boundsKey);
          foundShapeRects.push(graphicBounds);

          const text = shapeText?.trim() ?? '';
          if (text.length > 0) {
            shapeTexts.push(text);
            shapeBounds.push(graphicBounds);
            shapeFonts.push(font);
          }
        }
      }

      // Set page text to concatenation of all shape texts
      const fullPageText = shapeTexts.join('\n');
      pageBlock.text = fullPageText;

      // ---- Build blocks from extracted data ----
      if (shapeTexts.length > 0) {
        // We got shapes — create blocks from shape data with accurate bounds
        for (let si = 0; si < shapeTexts.length; si++) {
          const shapeText = shapeTexts[si]!;
          const bounds = shapeBounds[si]!;
          const font = shapeFonts[si]!;

          // Split shape text into lines
          const lines = shapeText.split('\n').filter(l => l.trim().length > 0);
          if (lines.length === 0) continue;

          // Distribute lines within the shape's bounding box
          const shapeLineHeight = bounds.height / Math.max(lines.length, 1);

          for (let li = 0; li < lines.length; li++) {
            const line = lines[li]!;
            const blockId = generateBlockId(pageIndex, lineIndex, 'LINE');
            const lineBounds: TwipsBoundingBox = {
              x: bounds.x,
              y: bounds.y + li * shapeLineHeight,
              width: bounds.width,
              height: shapeLineHeight,
            };

            const block: TextBlock = {
              id: blockId,
              type: 'LINE',
              text: line,
              confidence: 1.0,
              geometry: createBlockGeometry(lineBounds, pageWidthTwips, pageHeightTwips),
              page: pageIndex,
              font: { ...font },
              parentId: pageBlockId,
            };

            pageBlocks.push(block);
            pageBlock.childIds!.push(blockId);
            allBlocks.push(block);

            // Word-level extraction
            if (options.extractWords) {
              const words = line.split(/\s+/).filter(w => w.length > 0);
              let charOffset = 0;
              for (const word of words) {
                const wordIdx = line.indexOf(word, charOffset);
                const wordX = bounds.x + (wordIdx / Math.max(line.length, 1)) * bounds.width;
                const wordW = (word.length / Math.max(line.length, 1)) * bounds.width;

                const wordBlockId = generateBlockId(pageIndex, globalBlockIndex++, 'WORD');
                const wordBounds: TwipsBoundingBox = {
                  x: wordX,
                  y: bounds.y + li * shapeLineHeight,
                  width: wordW,
                  height: shapeLineHeight,
                };

                const wordBlock: TextBlock = {
                  id: wordBlockId,
                  type: 'WORD',
                  text: word,
                  confidence: 1.0,
                  geometry: createBlockGeometry(wordBounds, pageWidthTwips, pageHeightTwips),
                  page: pageIndex,
                  font: { ...font },
                  parentId: blockId,
                };

                pageBlocks.push(wordBlock);
                block.childIds = block.childIds || [];
                block.childIds.push(wordBlockId);
                allBlocks.push(wordBlock);
                charOffset = wordIdx + word.length;
              }
            }

            lineIndex++;
          }
        }
      } else {
        // Fallback: no shapes detected, split page text into lines
        const lines = fullPageText.split('\n').filter(l => l.trim().length > 0);
        const fallbackLineHeight = pageHeightTwips / Math.max(lines.length, 1);

        for (const line of lines) {
          const blockId = generateBlockId(pageIndex, lineIndex, 'LINE');
          const approxBounds: TwipsBoundingBox = {
            x: 0,
            y: lineIndex * fallbackLineHeight,
            width: pageWidthTwips,
            height: fallbackLineHeight,
          };

          const block: TextBlock = {
            id: blockId,
            type: 'LINE',
            text: line,
            confidence: 1.0,
            geometry: createBlockGeometry(approxBounds, pageWidthTwips, pageHeightTwips),
            page: pageIndex,
            font: { ...DEFAULT_FONT },
            parentId: pageBlockId,
          };

          pageBlocks.push(block);
          pageBlock.childIds!.push(blockId);
          allBlocks.push(block);

          // Word-level extraction
          if (options.extractWords) {
            const words = line.split(/\s+/).filter(w => w.length > 0);
            let charOffset = 0;
            for (const word of words) {
              const wordIdx = line.indexOf(word, charOffset);
              const wordX = (wordIdx / Math.max(line.length, 1)) * pageWidthTwips;
              const wordW = (word.length / Math.max(line.length, 1)) * pageWidthTwips;

              const wordBlockId = generateBlockId(pageIndex, globalBlockIndex++, 'WORD');
              const wordBounds: TwipsBoundingBox = {
                x: wordX,
                y: lineIndex * fallbackLineHeight,
                width: wordW,
                height: fallbackLineHeight,
              };

              const wordBlock: TextBlock = {
                id: wordBlockId,
                type: 'WORD',
                text: word,
                confidence: 1.0,
                geometry: createBlockGeometry(wordBounds, pageWidthTwips, pageHeightTwips),
                page: pageIndex,
                font: { ...DEFAULT_FONT },
                parentId: blockId,
              };

              pageBlocks.push(wordBlock);
              block.childIds = block.childIds || [];
              block.childIds.push(wordBlockId);
              allBlocks.push(wordBlock);
              charOffset = wordIdx + word.length;
            }
          }

          lineIndex++;
        }
      }

      // Add PAGE block at the beginning
      allBlocks.push(pageBlock);
      pages.push({
        index: pageIndex,
        widthTwips: pageWidthTwips,
        heightTwips: pageHeightTwips,
        blocks: [pageBlock, ...pageBlocks],
      });
    }
  } finally {
    // Cleanup: disable sync events and unregister callback
    lok.disableSyncEvents();
    lok.unregisterCallback(docPtr);
  }

  return {
    pages,
    pageCount,
    totalBlocks: allBlocks.length,
    documentType: 'draw',
    allBlocks,
  };
}

/**
 * Extract structured text from a Writer document (stub).
 * Uses paragraph-level extraction with basic formatting.
 */
export function extractFromWriterDocument(
  lok: LOKBindings,
  docPtr: number,
  _options?: ExtractionOptions
): ExtractionResult {
  const pageCount = lok.documentGetParts(docPtr);
  const allBlocks: TextBlock[] = [];

  // Get full document text
  const allText = lok.getAllText(docPtr);
  if (!allText) {
    return {
      pages: [{
        index: 0,
        widthTwips: 0,
        heightTwips: 0,
        blocks: [],
      }],
      pageCount,
      totalBlocks: 0,
      documentType: 'writer',
      allBlocks: [],
    };
  }

  const pageSize = lok.documentGetDocumentSize(docPtr);
  const paragraphs = allText.split(/\n\n|\r\n\r\n/).map(p => p.trim()).filter(p => p.length > 0);
  const lineHeight = pageSize.height / Math.max(paragraphs.length, 1);

  const pageBlock: TextBlock = {
    id: 'page_0_page_0',
    type: 'PAGE',
    text: allText,
    confidence: 1.0,
    geometry: createBlockGeometry(
      { x: 0, y: 0, width: pageSize.width, height: pageSize.height },
      pageSize.width,
      pageSize.height
    ),
    page: 0,
    font: { ...DEFAULT_FONT },
    childIds: [],
  };

  allBlocks.push(pageBlock);

  paragraphs.forEach((text, index) => {
    const blockId = generateBlockId(0, index, 'LINE');
    const block: TextBlock = {
      id: blockId,
      type: 'LINE',
      text,
      confidence: 1.0,
      geometry: createBlockGeometry(
        { x: 0, y: index * lineHeight, width: pageSize.width, height: lineHeight },
        pageSize.width,
        pageSize.height
      ),
      page: 0,
      font: { ...DEFAULT_FONT },
      parentId: pageBlock.id,
    };
    allBlocks.push(block);
    pageBlock.childIds!.push(blockId);
  });

  return {
    pages: [{
      index: 0,
      widthTwips: pageSize.width,
      heightTwips: pageSize.height,
      blocks: allBlocks,
    }],
    pageCount,
    totalBlocks: allBlocks.length,
    documentType: 'writer',
    allBlocks,
  };
}

/**
 * Extract structured text from a Calc document (stub).
 */
export function extractFromCalcDocument(
  lok: LOKBindings,
  docPtr: number,
  _options?: ExtractionOptions
): ExtractionResult {
  const pageCount = lok.documentGetParts(docPtr);
  const allText = lok.getAllText(docPtr) || '';
  const pageSize = lok.documentGetDocumentSize(docPtr);

  const block: TextBlock = {
    id: 'page_0_line_0',
    type: 'LINE',
    text: allText,
    confidence: 1.0,
    geometry: createBlockGeometry(
      { x: 0, y: 0, width: pageSize.width, height: pageSize.height },
      pageSize.width,
      pageSize.height
    ),
    page: 0,
    font: { ...DEFAULT_FONT },
  };

  return {
    pages: [{
      index: 0,
      widthTwips: pageSize.width,
      heightTwips: pageSize.height,
      blocks: [block],
    }],
    pageCount,
    totalBlocks: 1,
    documentType: 'calc',
    allBlocks: [block],
  };
}

/**
 * Extract structured text from an Impress document (stub).
 */
export function extractFromImpressDocument(
  lok: LOKBindings,
  docPtr: number,
  _options?: ExtractionOptions
): ExtractionResult {
  const pageCount = lok.documentGetParts(docPtr);
  const pages: PageExtraction[] = [];
  const allBlocks: TextBlock[] = [];

  for (let i = 0; i < pageCount; i++) {
    lok.documentSetPart(docPtr, i);
    const pageSize = lok.documentGetDocumentSize(docPtr);
    const text = lok.getAllText(docPtr) || '';

    const block: TextBlock = {
      id: generateBlockId(i, 0, 'LINE'),
      type: 'LINE',
      text,
      confidence: 1.0,
      geometry: createBlockGeometry(
        { x: 0, y: 0, width: pageSize.width, height: pageSize.height },
        pageSize.width,
        pageSize.height
      ),
      page: i,
      font: { ...DEFAULT_FONT },
    };

    allBlocks.push(block);
    pages.push({
      index: i,
      widthTwips: pageSize.width,
      heightTwips: pageSize.height,
      blocks: [block],
    });
  }

  return {
    pages,
    pageCount,
    totalBlocks: allBlocks.length,
    documentType: 'impress',
    allBlocks,
  };
}

/**
 * Main entry point: extract structured text from any document type.
 *
 * @param lok - LOK bindings instance
 * @param docPtr - Document pointer (from lok.documentLoad())
 * @param options - Extraction options
 * @returns ExtractionResult with all text blocks, positions, and font metadata
 */
export function extractStructuredText(
  lok: LOKBindings,
  docPtr: number,
  options: ExtractionOptions = {}
): ExtractionResult {
  const docType = lok.documentGetDocumentType(docPtr);

  switch (docType) {
    case 3: // LOK_DOCTYPE_DRAWING (PDF)
      return extractFromDrawDocument(lok, docPtr, options);
    case 0: // LOK_DOCTYPE_TEXT
      return extractFromWriterDocument(lok, docPtr, options);
    case 1: // LOK_DOCTYPE_SPREADSHEET
      return extractFromCalcDocument(lok, docPtr, options);
    case 2: // LOK_DOCTYPE_PRESENTATION
      return extractFromImpressDocument(lok, docPtr, options);
    default:
      throw new Error(`Unsupported document type: ${docType}`);
  }
}

// ============================================
// Utility: lookup blocks by ID
// ============================================

/**
 * Look up text blocks by their IDs from an ExtractionResult.
 */
export function getBlocksById(
  result: ExtractionResult,
  blockIds: string[]
): { found: TextBlock[]; missing: string[] } {
  const blockMap = new Map(result.allBlocks.map(b => [b.id, b]));
  const found: TextBlock[] = [];
  const missing: string[] = [];

  for (const id of blockIds) {
    const block = blockMap.get(id);
    if (block) {
      found.push(block);
    } else {
      missing.push(id);
    }
  }

  return { found, missing };
}

/**
 * Get all blocks on a specific page.
 */
export function getBlocksByPage(
  result: ExtractionResult,
  pageIndex: number
): TextBlock[] {
  return result.allBlocks.filter(b => b.page === pageIndex);
}

// ============================================
// Internal helpers
// ============================================

function parseStatesFromEvents(events: LOKCallbackEvent[]): Map<string, string> {
  const states = new Map<string, string>();
  for (const event of events) {
    if (event.type === LOK_CALLBACK_STATE_CHANGED) {
      const eqIndex = event.payload.indexOf('=');
      if (eqIndex !== -1) {
        const key = event.payload.substring(0, eqIndex);
        const value = event.payload.substring(eqIndex + 1);
        states.set(key, value);
      }
    }
  }
  return states;
}
