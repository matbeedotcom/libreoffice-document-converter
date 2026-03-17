// src/extractor/types.ts

/**
 * Font metadata for a text block
 */
export interface FontInfo {
  /** Font family name (e.g., "Arial", "Times New Roman") */
  name: string;
  /** Font size in points */
  size: number;
  /** Whether the text is bold */
  bold: boolean;
  /** Whether the text is italic */
  italic: boolean;
  /** Whether the text is underlined */
  underline: boolean;
  /** Font color as hex string (e.g., "#000000") */
  color?: string;
}

/**
 * Bounding box with normalized coordinates (0-1 relative to page dimensions)
 */
export interface NormalizedBoundingBox {
  /** X position (0-1), left edge */
  x: number;
  /** Y position (0-1), top edge */
  y: number;
  /** Width (0-1) */
  width: number;
  /** Height (0-1) */
  height: number;
}

/**
 * Bounding box in raw twips coordinates
 */
export interface TwipsBoundingBox {
  /** X position in twips */
  x: number;
  /** Y position in twips */
  y: number;
  /** Width in twips */
  width: number;
  /** Height in twips */
  height: number;
}

/**
 * A 2D point
 */
export interface Point {
  x: number;
  y: number;
}

/**
 * Geometry for a text block (Textract-compatible structure)
 */
export interface BlockGeometry {
  /** Normalized bounding box (0-1 relative to page) */
  boundingBox: NormalizedBoundingBox;
  /** Four corner points in normalized coordinates (top-left, top-right, bottom-right, bottom-left) */
  polygon: [Point, Point, Point, Point];
  /** Raw bounding box in twips for precise coordinate operations */
  twips: TwipsBoundingBox;
}

/**
 * A text block extracted from the document.
 * Modeled after Amazon Textract's block structure.
 */
export interface TextBlock {
  /** Unique block identifier (e.g., "page_0_block_0") */
  id: string;
  /** Block type */
  type: 'LINE' | 'WORD' | 'PAGE';
  /** Text content of the block */
  text: string;
  /** Confidence score (always 1.0 since this is not OCR) */
  confidence: number;
  /** Spatial geometry of the block */
  geometry: BlockGeometry;
  /** Page index (0-based) */
  page: number;
  /** Font metadata for the block */
  font: FontInfo;
  /** Paragraph/object style name if available (e.g., "Heading 1", "Normal") */
  style?: string;
  /** Child block IDs (e.g., LINE blocks contain WORD block IDs) */
  childIds?: string[];
  /** Parent block ID */
  parentId?: string;
}

/**
 * Page-level extraction data
 */
export interface PageExtraction {
  /** Page index (0-based) */
  index: number;
  /** Page width in twips */
  widthTwips: number;
  /** Page height in twips */
  heightTwips: number;
  /** All text blocks on this page */
  blocks: TextBlock[];
}

/**
 * Full extraction result from a document
 */
export interface ExtractionResult {
  /** Array of pages with extracted blocks */
  pages: PageExtraction[];
  /** Total number of pages */
  pageCount: number;
  /** Total number of blocks across all pages */
  totalBlocks: number;
  /** Document type that was detected */
  documentType: 'draw' | 'writer' | 'calc' | 'impress';
  /** Flat array of all blocks across all pages for easy lookup */
  allBlocks: TextBlock[];
}

/**
 * Options for the highlight renderer
 */
export interface HighlightOptions {
  /** Highlight fill color as CSS color (default: "rgba(255, 255, 0, 0.3)") */
  fillColor?: string;
  /** Highlight border color as CSS color (default: "rgba(255, 200, 0, 0.8)") */
  borderColor?: string;
  /** Border width in pixels (default: 2) */
  borderWidth?: number;
  /** DPI for page rendering (default: 150) */
  dpi?: number;
  /** Max dimension cap to prevent memory issues */
  maxDimension?: number;
  /** Output image format (default: 'png') */
  format?: 'png' | 'jpeg' | 'webp';
  /** JPEG/WebP quality (1-100, default: 90) */
  quality?: number;
}

/**
 * Result of rendering a page with highlights
 */
export interface HighlightedPage {
  /** Page index */
  pageIndex: number;
  /** Rendered image as RGBA pixel data */
  rgbaData: Uint8Array;
  /** Rendered image width in pixels */
  width: number;
  /** Rendered image height in pixels */
  height: number;
  /** Encoded image buffer (PNG/JPEG/WebP) */
  encodedImage: Buffer;
  /** MIME type of the encoded image */
  mimeType: string;
  /** The block IDs that were highlighted */
  highlightedBlockIds: string[];
  /** Blocks that were requested but not found */
  missingBlockIds: string[];
}

/**
 * Options for structured text extraction
 */
export interface ExtractionOptions {
  /** Whether to extract WORD-level blocks in addition to LINE blocks (default: false) */
  extractWords?: boolean;
  /** Pages to extract (default: all pages). 0-indexed. */
  pages?: number[];
  /** Whether to include rendered page images in the result (default: false) */
  includePageImages?: boolean;
  /** DPI for page rendering if includePageImages is true (default: 150) */
  dpi?: number;
  /**
   * Optional reference to the Emscripten module for WASM filesystem access.
   * If not provided, the extractor will attempt getAllText() as a fallback.
   */
  wasmModule?: { FS: EmscriptenFS };
  /**
   * Grid step size in twips for shape discovery in Draw/PDF documents.
   * Smaller values find more shapes but take longer. Default: 200 (~0.14 inches).
   */
  gridStep?: number;
}

/**
 * Minimal Emscripten filesystem interface needed for text extraction.
 */
export interface EmscriptenFS {
  readFile(path: string, opts?: { encoding: string }): string;
  readFile(path: string): Uint8Array;
  writeFile(path: string, data: Uint8Array | string): void;
  mkdir(path: string): void;
  unlink(path: string): void;
  rmdir(path: string): void;
}
