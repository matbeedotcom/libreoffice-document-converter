// src/extractor/highlight-renderer.ts
/**
 * Highlight renderer for painting colored overlays on rendered document pages.
 *
 * Given an ExtractionResult and a set of block IDs, this module:
 * 1. Renders the page via LOK's renderPageFullQuality
 * 2. Paints semi-transparent rectangles over the specified blocks
 * 3. Encodes the result as PNG/JPEG/WebP
 */

import type { LOKBindings } from '../lok-bindings.js';
import { encodeImage } from '../image-utils.js';
import type {
  TextBlock,
  ExtractionResult,
  HighlightOptions,
  HighlightedPage,
} from './types.js';
import { getBlocksById } from './text-extractor.js';

// ============================================
// Color Parsing
// ============================================

/**
 * Parse a CSS color string into RGBA components (0-255).
 * Supports: "rgba(r,g,b,a)", "rgb(r,g,b)", "#rrggbb", "#rgb"
 */
export function parseColor(color: string): { r: number; g: number; b: number; a: number } {
  // Default: yellow semi-transparent
  const fallback = { r: 255, g: 255, b: 0, a: 77 }; // ~0.3 opacity

  if (!color) return fallback;

  // rgba(r, g, b, a)
  const rgbaMatch = color.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)/);
  if (rgbaMatch) {
    return {
      r: Math.min(255, parseInt(rgbaMatch[1]!, 10)),
      g: Math.min(255, parseInt(rgbaMatch[2]!, 10)),
      b: Math.min(255, parseInt(rgbaMatch[3]!, 10)),
      a: rgbaMatch[4] !== undefined
        ? Math.min(255, Math.round(parseFloat(rgbaMatch[4]) * 255))
        : 255,
    };
  }

  // #rrggbb or #rgb
  const hexMatch = color.match(/^#([0-9a-fA-F]+)$/);
  if (hexMatch) {
    const hex = hexMatch[1]!;
    if (hex.length === 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: 255,
      };
    }
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0]! + hex[0]!, 16),
        g: parseInt(hex[1]! + hex[1]!, 16),
        b: parseInt(hex[2]! + hex[2]!, 16),
        a: 255,
      };
    }
  }

  return fallback;
}

// ============================================
// RGBA Buffer Painting
// ============================================

/**
 * Paint a semi-transparent filled rectangle on an RGBA buffer.
 * Uses alpha blending: result = src * alpha + dst * (1 - alpha)
 */
export function paintRect(
  buffer: Uint8Array,
  bufferWidth: number,
  bufferHeight: number,
  x: number,
  y: number,
  width: number,
  height: number,
  color: { r: number; g: number; b: number; a: number }
): void {
  // Clamp to buffer bounds
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(bufferWidth, Math.ceil(x + width));
  const y1 = Math.min(bufferHeight, Math.ceil(y + height));

  const alpha = color.a / 255;
  const oneMinusAlpha = 1 - alpha;

  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++) {
      const offset = (py * bufferWidth + px) * 4;
      buffer[offset] = Math.round(color.r * alpha + (buffer[offset] ?? 0) * oneMinusAlpha);
      buffer[offset + 1] = Math.round(color.g * alpha + (buffer[offset + 1] ?? 0) * oneMinusAlpha);
      buffer[offset + 2] = Math.round(color.b * alpha + (buffer[offset + 2] ?? 0) * oneMinusAlpha);
      // Keep original alpha (fully opaque page render)
    }
  }
}

/**
 * Paint a rectangle border (outline only) on an RGBA buffer.
 */
export function paintRectBorder(
  buffer: Uint8Array,
  bufferWidth: number,
  bufferHeight: number,
  x: number,
  y: number,
  width: number,
  height: number,
  borderWidth: number,
  color: { r: number; g: number; b: number; a: number }
): void {
  // Top edge
  paintRect(buffer, bufferWidth, bufferHeight, x, y, width, borderWidth, color);
  // Bottom edge
  paintRect(buffer, bufferWidth, bufferHeight, x, y + height - borderWidth, width, borderWidth, color);
  // Left edge
  paintRect(buffer, bufferWidth, bufferHeight, x, y, borderWidth, height, color);
  // Right edge
  paintRect(buffer, bufferWidth, bufferHeight, x + width - borderWidth, y, borderWidth, height, color);
}

// ============================================
// Main Highlight Rendering
// ============================================

/**
 * Convert a block's normalized bounding box to pixel coordinates.
 */
function blockToPixelRect(
  block: TextBlock,
  renderWidth: number,
  renderHeight: number
): { x: number; y: number; width: number; height: number } {
  const bb = block.geometry.boundingBox;
  return {
    x: bb.x * renderWidth,
    y: bb.y * renderHeight,
    width: bb.width * renderWidth,
    height: bb.height * renderHeight,
  };
}

/**
 * Render a page with highlight overlays on specified blocks.
 *
 * @param lok - LOK bindings instance
 * @param docPtr - Document pointer
 * @param pageIndex - Page index to render
 * @param extractionResult - Pre-computed extraction result with block data
 * @param blockIds - Block IDs to highlight
 * @param options - Highlight rendering options
 * @returns HighlightedPage with rendered image and metadata
 */
export async function renderHighlightedPage(
  lok: LOKBindings,
  docPtr: number,
  pageIndex: number,
  extractionResult: ExtractionResult,
  blockIds: string[],
  options: HighlightOptions = {}
): Promise<HighlightedPage> {
  const {
    fillColor = 'rgba(255, 255, 0, 0.3)',
    borderColor = 'rgba(255, 200, 0, 0.8)',
    borderWidth = 2,
    dpi = 150,
    maxDimension,
    format = 'png',
    quality = 90,
  } = options;

  // Look up the blocks to highlight
  const { found, missing } = getBlocksById(extractionResult, blockIds);
  const blocksOnPage = found.filter(b => b.page === pageIndex);

  // Render the page
  lok.documentSetPart(docPtr, pageIndex);
  const rendered = lok.renderPageFullQuality(docPtr, pageIndex, dpi, maxDimension);

  // Make a mutable copy of the RGBA data
  const rgbaData = new Uint8Array(rendered.data.length);
  rgbaData.set(rendered.data);

  const renderWidth = rendered.width;
  const renderHeight = rendered.height;

  // Parse colors
  const fill = parseColor(fillColor);
  const border = parseColor(borderColor);

  // Paint highlights on each block
  for (const block of blocksOnPage) {
    const pixelRect = blockToPixelRect(block, renderWidth, renderHeight);

    // Paint fill
    paintRect(
      rgbaData,
      renderWidth,
      renderHeight,
      pixelRect.x,
      pixelRect.y,
      pixelRect.width,
      pixelRect.height,
      fill
    );

    // Paint border
    if (borderWidth > 0) {
      paintRectBorder(
        rgbaData,
        renderWidth,
        renderHeight,
        pixelRect.x,
        pixelRect.y,
        pixelRect.width,
        pixelRect.height,
        borderWidth,
        border
      );
    }
  }

  // Encode the image
  const encodedImage = await encodeImage(rgbaData, renderWidth, renderHeight, {
    format,
    quality,
  });

  const mimeTypes: Record<string, string> = {
    png: 'image/png',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
  };

  return {
    pageIndex,
    rgbaData,
    width: renderWidth,
    height: renderHeight,
    encodedImage,
    mimeType: mimeTypes[format] ?? 'image/png',
    highlightedBlockIds: blocksOnPage.map(b => b.id),
    missingBlockIds: missing,
  };
}

/**
 * Render multiple pages with highlights.
 * Convenience wrapper that handles pagination.
 */
export async function renderHighlightedPages(
  lok: LOKBindings,
  docPtr: number,
  extractionResult: ExtractionResult,
  blockIds: string[],
  options: HighlightOptions = {}
): Promise<HighlightedPage[]> {
  // Determine which pages have blocks that need highlighting
  const { found } = getBlocksById(extractionResult, blockIds);
  const pageIndices = [...new Set(found.map(b => b.page))].sort((a, b) => a - b);

  const results: HighlightedPage[] = [];
  for (const pageIndex of pageIndices) {
    const result = await renderHighlightedPage(
      lok,
      docPtr,
      pageIndex,
      extractionResult,
      blockIds,
      options
    );
    results.push(result);
  }

  return results;
}
