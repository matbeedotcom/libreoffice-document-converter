// src/extractor/index.ts
/**
 * Structured text extraction and highlight rendering module.
 *
 * Provides Textract-like structured data extraction from documents,
 * with text blocks containing IDs, bounding boxes, and font metadata.
 *
 * @example
 * ```typescript
 * import { extractStructuredText, renderHighlightedPage } from '@matbee/libreoffice-converter';
 *
 * // Extract text blocks from a PDF
 * const result = extractStructuredText(lok, docPtr);
 *
 * // Render a page with highlights on specific blocks
 * const highlighted = await renderHighlightedPage(
 *   lok, docPtr, 0, result,
 *   ['page_0_line_0', 'page_0_line_1'],
 *   { fillColor: 'rgba(255, 255, 0, 0.3)' }
 * );
 * ```
 */

// Export all types
export type {
  TextBlock,
  FontInfo,
  NormalizedBoundingBox,
  TwipsBoundingBox,
  Point,
  BlockGeometry,
  PageExtraction,
  ExtractionResult,
  ExtractionOptions,
  HighlightOptions,
  HighlightedPage,
} from './types.js';

// Export extraction functions
export {
  extractStructuredText,
  extractFromDrawDocument,
  extractFromWriterDocument,
  extractFromCalcDocument,
  extractFromImpressDocument,
  getBlocksById,
  getBlocksByPage,
  // Geometry helpers (useful for consumers)
  parseRectString,
  normalizeBoundingBox,
  createBlockGeometry,
  generateBlockId,
  parseFontFromStateChanges,
} from './text-extractor.js';

// Export highlight rendering
export {
  renderHighlightedPage,
  renderHighlightedPages,
  parseColor,
  paintRect,
  paintRectBorder,
} from './highlight-renderer.js';
