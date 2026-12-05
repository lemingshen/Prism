/**
 * Multi-Signal Offline PDF Figure & Table Recognition Engine (`FR-25.2`).
 *
 * Inspired by AllenAI PDFFigures 2.0 + hybrid canvas ink segmentation. Combines three
 * cooperating signals to produce tight, publication-grade automatic crops without manual effort:
 *
 * 1. **PDF Operator-List Graphics Geometry (`extractGraphicPrimitivesFromOperatorList`):**
 *    Tracks PDF's 2D affine CTM stack (`save`/`restore`/`transform`/`paintFormXObject`/`group`)
 *    to recover exact normalized bounding boxes for embedded raster images (`paintImageXObject*`)
 *    and painted vector paths/charts (`constructPath` — excluding invisible clip paths and
 *    full-page background fills), separating horizontal table rules from diagram geometry.
 * 2. **PDF Text Layout & Column Geometry (`analyzePageTextLayout`):**
 *    Reconstructs physical text lines without merging across column gutters, auto-detects
 *    single-column vs. two-column academic layouts, pinpoints exact multi-line `Figure N` /
 *    `Table N` caption bounding boxes (including CJK captions), and identifies real body-prose
 *    paragraphs as hard barriers that crops must never cross.
 * 3. **Canvas Pixel Ink Segmentation & Tight Trim (`refineCropBoxWithGrayscaleMask`):**
 *    Masks out body-prose barriers and captions on a fast downsampled grayscale mask of the
 *    rendered page, refines graphics clusters to include tightly hugging axis labels/sub-labels
 *    `(a)/(b)`, handles borderless tables/unusual XObjects cleanly, and trims blank whitespace
 *    to a uniform crisp breathing margin.
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import type { SlideCropBox } from "./types";

export type Matrix2D = readonly [number, number, number, number, number, number];

export interface NormalizedBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type GraphicPrimitiveKind = "raster" | "vector" | "rule";

export interface GraphicPrimitive extends NormalizedBox {
  kind: GraphicPrimitiveKind;
}

export interface GraphicCluster extends NormalizedBox {
  primitiveCount: number;
  hasRaster: boolean;
  hasVector: boolean;
}

export interface PdfTextSpanInput {
  str: string;
  transform: ArrayLike<number>;
  width: number;
  height?: number;
}

export interface PhysicalTextLine extends NormalizedBox {
  text: string;
  fontSize: number;
  wordCount: number;
}

export type PageColumnSpan = "left" | "right" | "full";

export interface DetectedCaptionBlock {
  label: string;
  isTable: boolean;
  caption: string;
  box: NormalizedBox;
  column: PageColumnSpan;
  lineIndices: number[];
}

export interface PageTextLayoutAnalysis {
  lines: PhysicalTextLine[];
  bodyFontSize: number;
  isTwoColumn: boolean;
  gutterX: number;
  contentLeft: number;
  contentRight: number;
  captions: DetectedCaptionBlock[];
  bodyProseLineIndices: Set<number>;
}

export interface GrayscalePageMask {
  width: number;
  height: number;
  /** Row-major luminance values `[0..255]` (`255` = pure white background). */
  luminance: Uint8Array;
}

export interface RecognizedPageFigure {
  label: string;
  isTable: boolean;
  caption: string;
  cropBox: SlideCropBox;
  /** Confidence `[0..1]` reflecting how many cooperating signals agreed. */
  confidence: number;
  detectionSource: "graphics+caption" | "pixel+caption" | "standalone-graphics";
  captionBox?: NormalizedBox;
}

export interface PdfOperatorListLike {
  fnArray: ArrayLike<number>;
  argsArray: ArrayLike<unknown>;
}

// Standard PDF.js OPS numeric opcodes (consistent across pdfjs-dist v3, v4, and v5 / unpdf)
const OP_SAVE = 10;
const OP_RESTORE = 11;
const OP_TRANSFORM = 12;
const OP_MOVE_TO = 13;
const OP_LINE_TO = 14;
const OP_CURVE_TO = 15;
const OP_CURVE_TO2 = 16;
const OP_CURVE_TO3 = 17;
const OP_RECTANGLE = 19;
const OP_STROKE = 20;
const OP_CLOSE_STROKE = 21;
const OP_FILL = 22;
const OP_EO_FILL = 23;
const OP_FILL_STROKE = 24;
const OP_EO_FILL_STROKE = 25;
const OP_CLOSE_FILL_STROKE = 26;
const OP_CLOSE_EO_FILL_STROKE = 27;
const OP_PAINT_FORM_XOBJECT_BEGIN = 74;
const OP_PAINT_FORM_XOBJECT_END = 75;
const OP_BEGIN_GROUP = 76;
const OP_END_GROUP = 77;
const OP_PAINT_JPEG_XOBJECT = 82;
const OP_PAINT_IMAGE_MASK_XOBJECT = 83;
const OP_PAINT_IMAGE_XOBJECT = 85;
const OP_PAINT_INLINE_IMAGE_XOBJECT = 86;
const OP_PAINT_IMAGE_XOBJECT_REPEAT = 88;
const OP_CONSTRUCT_PATH = 91;

const PAINTING_PATH_OPS = new Set<number>([
  OP_STROKE,
  OP_CLOSE_STROKE,
  OP_FILL,
  OP_EO_FILL,
  OP_FILL_STROKE,
  OP_EO_FILL_STROKE,
  OP_CLOSE_FILL_STROKE,
  OP_CLOSE_EO_FILL_STROKE,
]);

const IMAGE_PAINT_OPS = new Set<number>([
  OP_PAINT_JPEG_XOBJECT,
  OP_PAINT_IMAGE_MASK_XOBJECT,
  OP_PAINT_IMAGE_XOBJECT,
  OP_PAINT_INLINE_IMAGE_XOBJECT,
  OP_PAINT_IMAGE_XOBJECT_REPEAT,
]);

const CAPTION_START_RE =
  /^\s*(?:(Figure|Fig\.?|Table|Tab\.?)\s*([A-Z]?\d+(?:\.\d+)?[a-z]?)|(图|圖|表|図|그림|표)\s*([A-Z]?\d+(?:\.\d+)?[a-z]?))(?:\s*[:.\-–—]\s*(.*)|\s+([A-Z\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af].{4,})|$)/i;

const SECTION_HEADING_RE =
  /^\s*(?:(?:\d+(?:\.\d+)*|[IVX]+)\.?\s+[A-Z]|Abstract\b|Introduction\b|References\b|Acknowledgments?\b|Appendix\b)/;

// ── 2D Affine Geometry Helpers ──────────────────────────────────────────────

function multiplyMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function transformRectToNormalized(
  m: Matrix2D,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  vpWidth: number,
  vpHeight: number,
  clipBox?: NormalizedBox | null,
): NormalizedBox | null {
  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY) ||
    vpWidth <= 0 ||
    vpHeight <= 0
  ) {
    return null;
  }
  const c1 = applyMatrix(m, minX, minY);
  const c2 = applyMatrix(m, maxX, minY);
  const c3 = applyMatrix(m, minX, maxY);
  const c4 = applyMatrix(m, maxX, maxY);

  let x0 = Math.min(c1[0], c2[0], c3[0], c4[0]) / vpWidth;
  let y0 = Math.min(c1[1], c2[1], c3[1], c4[1]) / vpHeight;
  let x1 = Math.max(c1[0], c2[0], c3[0], c4[0]) / vpWidth;
  let y1 = Math.max(c1[1], c2[1], c3[1], c4[1]) / vpHeight;

  if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) {
    return null;
  }

  x0 = Math.max(0, Math.min(1, x0));
  y0 = Math.max(0, Math.min(1, y0));
  x1 = Math.max(0, Math.min(1, x1));
  y1 = Math.max(0, Math.min(1, y1));

  if (clipBox) {
    x0 = Math.max(x0, clipBox.x0);
    y0 = Math.max(y0, clipBox.y0);
    x1 = Math.min(x1, clipBox.x1);
    y1 = Math.min(y1, clipBox.y1);
  }

  if (x1 <= x0 || y1 <= y0) return null;
  return { x0, y0, x1, y1 };
}

function boxWidth(b: NormalizedBox): number {
  return Math.max(0, b.x1 - b.x0);
}

function boxHeight(b: NormalizedBox): number {
  return Math.max(0, b.y1 - b.y0);
}

function boxArea(b: NormalizedBox): number {
  return boxWidth(b) * boxHeight(b);
}

function boxesIntersect(a: NormalizedBox, b: NormalizedBox, padX = 0, padY = 0): boolean {
  return (
    a.x0 - padX <= b.x1 &&
    a.x1 + padX >= b.x0 &&
    a.y0 - padY <= b.y1 &&
    a.y1 + padY >= b.y0
  );
}

function horizontalOverlapRatio(a: NormalizedBox, b: NormalizedBox): number {
  const overlap = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const minW = Math.max(1e-6, Math.min(boxWidth(a), boxWidth(b)));
  return overlap / minW;
}

function unionBoxes(a: NormalizedBox, b: NormalizedBox): NormalizedBox {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

function toSlideCropBox(b: NormalizedBox): SlideCropBox {
  const x = Math.max(0, Math.min(0.95, b.x0));
  const y = Math.max(0, Math.min(0.95, b.y0));
  const w = Math.max(0.04, Math.min(1 - x, b.x1 - x));
  const h = Math.max(0.04, Math.min(1 - y, b.y1 - y));
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    w: Number(w.toFixed(4)),
    h: Number(h.toFixed(4)),
  };
}

function readMatrixArg(raw: unknown): Matrix2D | null {
  if (!raw || typeof raw !== "object" || typeof (raw as ArrayLike<number>).length !== "number") {
    return null;
  }
  const arr = raw as ArrayLike<number>;
  if (arr.length < 6) return null;
  const out: [number, number, number, number, number, number] = [
    Number(arr[0]),
    Number(arr[1]),
    Number(arr[2]),
    Number(arr[3]),
    Number(arr[4]),
    Number(arr[5]),
  ];
  return out.every((n) => Number.isFinite(n)) ? out : null;
}

function readMinMaxFromConstructPathArgs(args: unknown): [number, number, number, number] | null {
  if (!Array.isArray(args)) return null;

  // pdfjs-dist v3/v4/v5 all provide precomputed `minMax = [minX, minY, maxX, maxY]` in `args[2]`
  const minMax = args[2] as ArrayLike<number> | null | undefined;
  if (minMax && typeof minMax.length === "number" && minMax.length >= 4) {
    const x0 = Number(minMax[0]);
    const y0 = Number(minMax[1]);
    const x1 = Number(minMax[2]);
    const y1 = Number(minMax[3]);
    if (Number.isFinite(x0) && Number.isFinite(y0) && Number.isFinite(x1) && Number.isFinite(y1)) {
      return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    }
  }

  // Fallback for legacy constructPath(ops[], coords[]) without precomputed minMax
  const ops = args[0];
  const coords = args[1];
  if (
    Array.isArray(ops) &&
    coords &&
    typeof (coords as ArrayLike<number>).length === "number"
  ) {
    const cArr = coords as ArrayLike<number>;
    let ci = 0;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    const addPt = (x: number, y: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };
    for (let i = 0; i < ops.length; i += 1) {
      const op = Number(ops[i]);
      if (op === OP_MOVE_TO || op === OP_LINE_TO) {
        if (ci + 1 < cArr.length) addPt(Number(cArr[ci]), Number(cArr[ci + 1]));
        ci += 2;
      } else if (op === OP_CURVE_TO) {
        if (ci + 5 < cArr.length) {
          addPt(Number(cArr[ci]), Number(cArr[ci + 1]));
          addPt(Number(cArr[ci + 2]), Number(cArr[ci + 3]));
          addPt(Number(cArr[ci + 4]), Number(cArr[ci + 5]));
        }
        ci += 6;
      } else if (op === OP_CURVE_TO2 || op === OP_CURVE_TO3) {
        if (ci + 3 < cArr.length) {
          addPt(Number(cArr[ci]), Number(cArr[ci + 1]));
          addPt(Number(cArr[ci + 2]), Number(cArr[ci + 3]));
        }
        ci += 4;
      } else if (op === OP_RECTANGLE) {
        if (ci + 3 < cArr.length) {
          const rx = Number(cArr[ci]);
          const ry = Number(cArr[ci + 1]);
          const rw = Number(cArr[ci + 2]);
          const rh = Number(cArr[ci + 3]);
          addPt(rx, ry);
          addPt(rx + rw, ry + rh);
        }
        ci += 4;
      }
    }
    if (Number.isFinite(minX) && Number.isFinite(maxX)) {
      return [minX, minY, maxX, maxY];
    }
  }

  return null;
}

// ── Signal 1: PDF Operator-List Graphics Geometry Extraction ──────────────────

/**
 * Parses a PDF.js / `unpdf` operator list to extract exact normalized `[0..1]` top-left
 * bounding boxes for embedded raster images, painted vector figures/charts, and table rules.
 */
export function extractGraphicPrimitivesFromOperatorList(
  opList: PdfOperatorListLike,
  viewportTransform: Matrix2D,
  vpWidth: number,
  vpHeight: number,
): GraphicPrimitive[] {
  if (vpWidth <= 0 || vpHeight <= 0) return [];

  const fnArray = opList.fnArray;
  const argsArray = opList.argsArray;
  const count = Math.min(fnArray.length, argsArray.length);

  const stack: Array<{ ctm: Matrix2D; clip: NormalizedBox | null }> = [];
  let ctm: Matrix2D = viewportTransform;
  let activeClip: NormalizedBox | null = null;
  const primitives: GraphicPrimitive[] = [];

  // Accumulator for standalone path ops if a PDF.js build emits moveTo/lineTo/rectangle outside constructPath
  let pathMinX = Number.POSITIVE_INFINITY;
  let pathMinY = Number.POSITIVE_INFINITY;
  let pathMaxX = Number.NEGATIVE_INFINITY;
  let pathMaxY = Number.NEGATIVE_INFINITY;
  const resetPath = () => {
    pathMinX = Number.POSITIVE_INFINITY;
    pathMinY = Number.POSITIVE_INFINITY;
    pathMaxX = Number.NEGATIVE_INFINITY;
    pathMaxY = Number.NEGATIVE_INFINITY;
  };
  const addPathPt = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < pathMinX) pathMinX = x;
    if (y < pathMinY) pathMinY = y;
    if (x > pathMaxX) pathMaxX = x;
    if (y > pathMaxY) pathMaxY = y;
  };
  const emitPaintedVector = (minX: number, minY: number, maxX: number, maxY: number) => {
    const box = transformRectToNormalized(ctm, minX, minY, maxX, maxY, vpWidth, vpHeight, activeClip);
    if (!box) return;
    const w = boxWidth(box);
    const h = boxHeight(box);
    // Skip full-page white background fills and running header/footer margin lines
    if (w > 0.93 && h > 0.93) return;
    if (w < 0.002 && h < 0.002) return;
    if (box.y1 < 0.042 || box.y0 > 0.958) return;

    if (h <= 0.0085 && w >= 0.14) {
      primitives.push({ ...box, kind: "rule" });
    } else if (w <= 0.006 && h >= 0.65) {
      return;
    } else {
      primitives.push({ ...box, kind: "vector" });
    }
  };

  for (let i = 0; i < count; i += 1) {
    const op = Number(fnArray[i]);
    const args = argsArray[i];

    if (op === OP_SAVE || op === OP_BEGIN_GROUP) {
      stack.push({ ctm, clip: activeClip });
      continue;
    }

    if (op === OP_RESTORE || op === OP_END_GROUP || op === OP_PAINT_FORM_XOBJECT_END) {
      const prev = stack.pop();
      if (prev) {
        ctm = prev.ctm;
        activeClip = prev.clip;
      }
      continue;
    }

    if (op === OP_TRANSFORM) {
      const m = readMatrixArg(args);
      if (m) ctm = multiplyMatrix(ctm, m);
      continue;
    }

    if (op === OP_PAINT_FORM_XOBJECT_BEGIN) {
      stack.push({ ctm, clip: activeClip });
      if (Array.isArray(args)) {
        const m = readMatrixArg(args[0]);
        if (m) ctm = multiplyMatrix(ctm, m);
        const bbox = args[1] as ArrayLike<number> | null | undefined;
        if (bbox && typeof bbox.length === "number" && bbox.length >= 4) {
          const clipNorm = transformRectToNormalized(
            ctm,
            Number(bbox[0]),
            Number(bbox[1]),
            Number(bbox[2]),
            Number(bbox[3]),
            vpWidth,
            vpHeight,
            activeClip,
          );
          if (clipNorm) activeClip = clipNorm;
        }
      }
      continue;
    }

    if (IMAGE_PAINT_OPS.has(op)) {
      const box = transformRectToNormalized(ctm, 0, 0, 1, 1, vpWidth, vpHeight, activeClip);
      if (!box) continue;
      const w = boxWidth(box);
      const h = boxHeight(box);
      // Skip full-page background watermarks and tiny decorative dots/bullets
      if (w > 0.96 && h > 0.96) continue;
      if (w < 0.018 && h < 0.018) continue;
      if (w < 0.008 || h < 0.008) continue;
      primitives.push({ ...box, kind: "raster" });
      continue;
    }

    if (op === OP_CONSTRUCT_PATH && Array.isArray(args)) {
      // In pdfjs-dist v5, `args[0]` is a single numeric paint/clip op — skip non-painting clip paths!
      if (typeof args[0] === "number" && !PAINTING_PATH_OPS.has(args[0])) {
        resetPath();
        continue;
      }
      const mm = readMinMaxFromConstructPathArgs(args);
      if (mm) emitPaintedVector(mm[0], mm[1], mm[2], mm[3]);
      resetPath();
      continue;
    }

    if ((op === OP_MOVE_TO || op === OP_LINE_TO) && Array.isArray(args) && args.length >= 2) {
      addPathPt(Number(args[0]), Number(args[1]));
      continue;
    }
    if (op === OP_RECTANGLE && Array.isArray(args) && args.length >= 4) {
      const rx = Number(args[0]);
      const ry = Number(args[1]);
      addPathPt(rx, ry);
      addPathPt(rx + Number(args[2]), ry + Number(args[3]));
      continue;
    }
    if (op === OP_CURVE_TO && Array.isArray(args) && args.length >= 6) {
      addPathPt(Number(args[0]), Number(args[1]));
      addPathPt(Number(args[2]), Number(args[3]));
      addPathPt(Number(args[4]), Number(args[5]));
      continue;
    }
    if ((op === OP_CURVE_TO2 || op === OP_CURVE_TO3) && Array.isArray(args) && args.length >= 4) {
      addPathPt(Number(args[0]), Number(args[1]));
      addPathPt(Number(args[2]), Number(args[3]));
      continue;
    }
    if (PAINTING_PATH_OPS.has(op)) {
      if (Number.isFinite(pathMinX) && Number.isFinite(pathMaxX)) {
        emitPaintedVector(pathMinX, pathMinY, pathMaxX, pathMaxY);
      }
      resetPath();
    }
  }

  return primitives;
}

// ── Signal 2: PDF Text Layout, Column & Caption Geometry ────────────────────

/**
 * Reconstructs physical text lines, detects 1-column vs. 2-column layout, locates exact
 * `Figure N` / `Table N` caption bounding boxes, and identifies body-prose barrier lines.
 */
export function analyzePageTextLayout(
  spans: readonly PdfTextSpanInput[],
  viewportTransform: Matrix2D,
  vpWidth: number,
  vpHeight: number,
): PageTextLayoutAnalysis {
  if (vpWidth <= 0 || vpHeight <= 0 || spans.length === 0) {
    return {
      lines: [],
      bodyFontSize: 0.012,
      isTwoColumn: false,
      gutterX: 0.5,
      contentLeft: 0.06,
      contentRight: 0.94,
      captions: [],
      bodyProseLineIndices: new Set<number>(),
    };
  }

  interface NormSpan extends NormalizedBox {
    text: string;
    fontSize: number;
  }

  const normSpans: NormSpan[] = [];
  for (const sp of spans) {
    const text = String(sp.str ?? "");
    if (!text.trim()) continue;
    const t = readMatrixArg(sp.transform);
    if (!t) continue;

    // Text baseline origin in PDF user space is (t[4], t[5])
    const userFontH =
      typeof sp.height === "number" && Number.isFinite(sp.height) && sp.height > 0.5
        ? sp.height
        : Math.max(Math.hypot(t[0], t[1]), Math.hypot(t[2], t[3]), 6);
    const userW =
      typeof sp.width === "number" && Number.isFinite(sp.width) && sp.width > 0
        ? sp.width
        : Math.max(userFontH * 0.45 * text.length, 2);

    // Skip vertically rotated axis labels (90°/270°) from horizontal line merging,
    // while still keeping horizontal text spans exact
    const isRotated = Math.abs(t[1]) > Math.abs(t[0]) * 0.85 && Math.abs(t[1]) > 0.5;
    if (isRotated) continue;

    const box = transformRectToNormalized(
      viewportTransform,
      t[4],
      t[5] - userFontH * 0.16,
      t[4] + userW,
      t[5] + userFontH * 0.92,
      vpWidth,
      vpHeight,
    );
    if (!box) continue;
    normSpans.push({
      ...box,
      text,
      fontSize: Math.max(0.004, boxHeight(box)),
    });
  }

  // Sort top-to-bottom (quantized slightly by baseline) then left-to-right
  normSpans.sort((a, b) => {
    const dy = a.y0 - b.y0;
    if (Math.abs(dy) > 0.005) return dy;
    return a.x0 - b.x0;
  });

  // Group into physical lines WITHOUT crossing column gutters (max horizontal gap 0.042)
  const lines: PhysicalTextLine[] = [];
  for (const sp of normSpans) {
    let bestLineIdx = -1;
    let bestGap = Number.POSITIVE_INFINITY;

    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 18); i -= 1) {
      const ln = lines[i]!;
      const vertTol = Math.max(0.006, Math.min(ln.fontSize, sp.fontSize) * 0.65);
      const midA = (ln.y0 + ln.y1) * 0.5;
      const midB = (sp.y0 + sp.y1) * 0.5;
      if (Math.abs(midA - midB) > vertTol) continue;

      const gap = sp.x0 - ln.x1;
      if (gap >= -0.015 && gap <= 0.042 && gap < bestGap) {
        bestGap = gap;
        bestLineIdx = i;
      }
    }

    if (bestLineIdx >= 0) {
      const ln = lines[bestLineIdx]!;
      const needsSpace =
        bestGap > Math.min(ln.fontSize, sp.fontSize) * 0.18 &&
        !ln.text.endsWith(" ") &&
        !sp.text.startsWith(" ");
      ln.text = `${ln.text}${needsSpace ? " " : ""}${sp.text}`;
      ln.x0 = Math.min(ln.x0, sp.x0);
      ln.y0 = Math.min(ln.y0, sp.y0);
      ln.x1 = Math.max(ln.x1, sp.x1);
      ln.y1 = Math.max(ln.y1, sp.y1);
      ln.fontSize = Math.max(ln.fontSize, sp.fontSize);
    } else {
      lines.push({
        x0: sp.x0,
        y0: sp.y0,
        x1: sp.x1,
        y1: sp.y1,
        text: sp.text,
        fontSize: sp.fontSize,
        wordCount: 0,
      });
    }
  }

  for (const ln of lines) {
    ln.text = ln.text.replace(/\s+/g, " ").trim();
    ln.wordCount = ln.text.split(/\s+/).filter(Boolean).length;
  }

  // Compute median body font size from substantial lines
  const substantialSizes = lines
    .filter((l) => l.text.length >= 22 && l.y0 > 0.05 && l.y1 < 0.95)
    .map((l) => l.fontSize)
    .sort((a, b) => a - b);
  const bodyFontSize =
    substantialSizes.length > 0
      ? substantialSizes[Math.floor(substantialSizes.length / 2)]!
      : 0.013;

  // Detect 1-column vs 2-column layout
  const bodyCandidateLines = lines.filter(
    (l) => l.text.length >= 18 && l.y0 > 0.05 && l.y1 < 0.95,
  );
  const leftLines = bodyCandidateLines.filter((l) => l.x1 <= 0.515);
  const rightLines = bodyCandidateLines.filter((l) => l.x0 >= 0.485);
  const crossingLines = bodyCandidateLines.filter((l) => l.x0 < 0.46 && l.x1 > 0.54);

  const isTwoColumn =
    leftLines.length >= 4 &&
    rightLines.length >= 4 &&
    crossingLines.length < (leftLines.length + rightLines.length) * 0.3;

  let gutterX = 0.5;
  if (isTwoColumn) {
    const leftEdges = leftLines.map((l) => l.x1).sort((a, b) => b - a);
    const rightEdges = rightLines.map((l) => l.x0).sort((a, b) => a - b);
    const maxLeft = leftEdges[Math.min(2, leftEdges.length - 1)] ?? 0.485;
    const minRight = rightEdges[Math.min(2, rightEdges.length - 1)] ?? 0.515;
    if (minRight > maxLeft - 0.01) {
      gutterX = Math.max(0.45, Math.min(0.55, (maxLeft + minRight) * 0.5));
    }
  }

  const x0s = bodyCandidateLines.map((l) => l.x0).sort((a, b) => a - b);
  const x1s = bodyCandidateLines.map((l) => l.x1).sort((a, b) => b - a);
  const contentLeft = x0s.length >= 3 ? Math.max(0.02, Math.min(0.18, x0s[Math.floor(x0s.length * 0.08)]!)) : 0.06;
  const contentRight = x1s.length >= 3 ? Math.min(0.98, Math.max(0.82, x1s[Math.floor(x1s.length * 0.08)]!)) : 0.94;

  const classifyColumn = (box: NormalizedBox): PageColumnSpan => {
    if (!isTwoColumn) return "full";
    if (box.x1 <= gutterX + 0.015) return "left";
    if (box.x0 >= gutterX - 0.015) return "right";
    return "full";
  };

  // Detect caption blocks and grow them across continuation lines in the same column
  const captions: DetectedCaptionBlock[] = [];
  const captionLineSet = new Set<number>();

  for (let i = 0; i < lines.length; i += 1) {
    if (captionLineSet.has(i)) continue;
    const ln = lines[i]!;
    if (ln.y0 < 0.035 || ln.y1 > 0.965) continue;

    const match = ln.text.match(CAPTION_START_RE);
    if (!match) continue;

    // Avoid false positives when a sentence merely references "Figure 2 shows..." in body prose
    const rawKind = (match[1] ?? match[3] ?? "Figure").trim();
    const num = (match[2] ?? match[4] ?? "").trim();
    const restAfterPunct = (match[5] ?? match[6] ?? "").trim();
    const hasExplicitDelim = /^\s*(?:Figure|Fig\.?|Table|Tab\.?|图|圖|表|図|그림|표)\s*[A-Z]?\d+(?:\.\d+)?[a-z]?\s*[:.\-–—]/i.test(
      ln.text,
    );
    if (!hasExplicitDelim && /^[a-z]/.test(restAfterPunct)) {
      continue;
    }

    const isTable = /^(?:table|tab\.?|表|표)$/i.test(rawKind);
    const normLabel = `${isTable ? "Table" : "Figure"} ${num}`;
    let box: NormalizedBox = { x0: ln.x0, y0: ln.y0, x1: ln.x1, y1: ln.y1 };
    const startCol = classifyColumn(box);
    const captionParts = [restAfterPunct];
    const lineIndices = [i];
    captionLineSet.add(i);

    // Gather continuation lines directly beneath this caption line
    const baseLineH = Math.max(0.011, boxHeight(ln));
    for (let j = i + 1; j < lines.length && lineIndices.length < 7; j += 1) {
      if (captionLineSet.has(j)) continue;
      const cand = lines[j]!;
      const dy = cand.y0 - box.y1;
      if (dy < -0.004) continue;
      if (dy > Math.max(0.015, baseLineH * 1.45)) {
        // Past vertical continuation gap in reading order — keep scanning a couple more lines in case of 2-column interleaving
        if (cand.y0 - box.y1 > 0.05) break;
        continue;
      }

      const candCol = classifyColumn(cand);
      if (startCol !== "full" && candCol !== startCol) continue;
      if (startCol === "full" && cand.x1 < box.x0 - 0.04) continue;

      if (CAPTION_START_RE.test(cand.text) || SECTION_HEADING_RE.test(cand.text)) break;
      if (cand.fontSize > bodyFontSize * 1.15) break;

      // Require reasonable horizontal alignment with the caption block
      const aligned =
        Math.abs(cand.x0 - box.x0) <= 0.14 ||
        (cand.x0 >= box.x0 - 0.04 && cand.x1 <= box.x1 + 0.06);
      if (!aligned) continue;

      // Stop if the previous caption line already ended cleanly and this line looks indented like a body paragraph
      const prevText = captionParts[captionParts.length - 1] ?? "";
      if (
        lineIndices.length >= 2 &&
        /[.!?。！？]$/.test(prevText) &&
        cand.x0 > box.x0 + 0.015 &&
        dy > baseLineH * 0.45
      ) {
        break;
      }

      box = unionBoxes(box, cand);
      captionParts.push(cand.text);
      lineIndices.push(j);
      captionLineSet.add(j);
    }

    const fullCaption = captionParts
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240);

    captions.push({
      label: normLabel,
      isTable,
      caption: fullCaption || `${normLabel}`,
      box,
      column: classifyColumn(box),
      lineIndices,
    });
  }

  // Classify Body Prose Barrier lines (lines that belong to normal paper narrative, not captions or tiny plot labels)
  const bodyProseLineIndices = new Set<number>();
  const minProseW = isTwoColumn ? 0.24 : 0.42;
  for (let i = 0; i < lines.length; i += 1) {
    if (captionLineSet.has(i)) continue;
    const ln = lines[i]!;
    if (ln.y0 < 0.042 || ln.y1 > 0.958) continue;

    const w = boxWidth(ln);
    const cjkChars = (ln.text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
    const looksLikeProseText = ln.wordCount >= 5 || cjkChars >= 16;
    const isSectionHead =
      SECTION_HEADING_RE.test(ln.text) &&
      ln.fontSize >= bodyFontSize * 0.95 &&
      w >= 0.08 &&
      ln.text.length <= 80;
    const nearBodyFont =
      ln.fontSize >= bodyFontSize * 0.78 && ln.fontSize <= bodyFontSize * 1.45;

    if ((w >= minProseW && looksLikeProseText && nearBodyFont) || isSectionHead) {
      bodyProseLineIndices.add(i);
    }
  }

  return {
    lines,
    bodyFontSize,
    isTwoColumn,
    gutterX,
    contentLeft,
    contentRight,
    captions,
    bodyProseLineIndices,
  };
}

// ── Signal 1+2 Fusion: Graphics Clustering with Prose-Barrier Protection ────

/**
 * Merges nearby raster/vector primitives into coherent visual figure clusters while refusing to
 * merge across body-prose barriers or unrelated left/right page columns.
 */
export function clusterGraphicPrimitives(
  primitives: readonly GraphicPrimitive[],
  layout: PageTextLayoutAnalysis,
): GraphicCluster[] {
  // Exclude isolated thin horizontal rules from standalone figure clustering (used separately for tables)
  const visuals = primitives.filter((p) => p.kind === "raster" || p.kind === "vector");
  if (visuals.length === 0) return [];

  // Body prose lines that are NOT strictly inside a raster image
  const rasterBoxes = visuals.filter((v) => v.kind === "raster");
  const proseBarriers: NormalizedBox[] = [];
  for (const idx of layout.bodyProseLineIndices) {
    const ln = layout.lines[idx]!;
    const insideRaster = rasterBoxes.some(
      (r) =>
        ln.x0 >= r.x0 - 0.01 &&
        ln.x1 <= r.x1 + 0.01 &&
        ln.y0 >= r.y0 - 0.01 &&
        ln.y1 <= r.y1 + 0.01,
    );
    if (!insideRaster) {
      proseBarriers.push(ln);
    }
  }

  const clusters: GraphicCluster[] = visuals.map((v) => ({
    x0: v.x0,
    y0: v.y0,
    x1: v.x1,
    y1: v.y1,
    primitiveCount: 1,
    hasRaster: v.kind === "raster",
    hasVector: v.kind === "vector",
  }));

  const wouldCrossProseBarrier = (a: NormalizedBox, b: NormalizedBox): boolean => {
    const merged = unionBoxes(a, b);
    for (const bar of proseBarriers) {
      if (horizontalOverlapRatio(merged, bar) < 0.35) continue;
      const barMidY = (bar.y0 + bar.y1) * 0.5;
      // Only block if the prose barrier lies strictly between A and B vertically
      if (
        (a.y1 <= barMidY && b.y0 >= barMidY) ||
        (b.y1 <= barMidY && a.y0 >= barMidY)
      ) {
        return true;
      }
    }
    // Also never merge across a detected caption block vertically
    for (const cap of layout.captions) {
      if (horizontalOverlapRatio(merged, cap.box) < 0.3) continue;
      const capMidY = (cap.box.y0 + cap.box.y1) * 0.5;
      if (
        (a.y1 <= capMidY && b.y0 >= capMidY) ||
        (b.y1 <= capMidY && a.y0 >= capMidY)
      ) {
        return true;
      }
    }
    return false;
  };

  const crossesColumnGutterWithoutBridge = (a: NormalizedBox, b: NormalizedBox): boolean => {
    if (!layout.isTwoColumn) return false;
    const aLeft = a.x1 <= layout.gutterX + 0.008;
    const aRight = a.x0 >= layout.gutterX - 0.008;
    const bLeft = b.x1 <= layout.gutterX + 0.008;
    const bRight = b.x0 >= layout.gutterX - 0.008;
    return (aLeft && bRight) || (aRight && bLeft);
  };

  let changed = true;
  let guard = 0;
  while (changed && guard < 12) {
    changed = false;
    guard += 1;
    for (let i = 0; i < clusters.length; i += 1) {
      const a = clusters[i]!;
      for (let j = i + 1; j < clusters.length; j += 1) {
        const b = clusters[j]!;
        if (!boxesIntersect(a, b, 0.032, 0.028)) continue;
        if (crossesColumnGutterWithoutBridge(a, b)) continue;
        if (wouldCrossProseBarrier(a, b)) continue;

        const merged = unionBoxes(a, b);
        a.x0 = merged.x0;
        a.y0 = merged.y0;
        a.x1 = merged.x1;
        a.y1 = merged.y1;
        a.primitiveCount += b.primitiveCount;
        a.hasRaster = a.hasRaster || b.hasRaster;
        a.hasVector = a.hasVector || b.hasVector;
        clusters.splice(j, 1);
        j -= 1;
        changed = true;
      }
    }
  }

  return clusters.filter((c) => {
    const w = boxWidth(c);
    const h = boxHeight(c);
    // Keep meaningful visual figures (either raster, multi-primitive vector plot, or sizable vector block)
    if (w < 0.06 || h < 0.04) return false;
    if (w * h < 0.0045) return false;
    if (!c.hasRaster && c.primitiveCount < 2 && w * h < 0.018) return false;
    return true;
  });
}

// ── Signal 3: Canvas Grayscale Pixel Segmentation & Tight Auto-Trim ─────────

function buildMaskedLuminance(
  mask: GrayscalePageMask,
  excludedBoxes: readonly NormalizedBox[],
  protectedBoxes: readonly NormalizedBox[],
): Uint8Array {
  const { width, height, luminance } = mask;
  const copy = new Uint8Array(luminance);

  const paintWhite = (b: NormalizedBox) => {
    const x0 = Math.max(0, Math.floor(b.x0 * width));
    const y0 = Math.max(0, Math.floor(b.y0 * height));
    const x1 = Math.min(width - 1, Math.ceil(b.x1 * width));
    const y1 = Math.min(height - 1, Math.ceil(b.y1 * height));
    for (let y = y0; y <= y1; y += 1) {
      const rowOff = y * width;
      for (let x = x0; x <= x1; x += 1) {
        copy[rowOff + x] = 255;
      }
    }
  };

  // Mask out running page header / footer margins
  paintWhite({ x0: 0, y0: 0, x1: 1, y1: 0.032 });
  paintWhite({ x0: 0, y0: 0.968, x1: 1, y1: 1 });

  for (const ex of excludedBoxes) {
    // Never wipe pixels inside a protected raster image
    const overlapsProtected = protectedBoxes.some((pr) => boxesIntersect(ex, pr, -0.005, -0.005));
    if (!overlapsProtected) {
      paintWhite({
        x0: Math.max(0, ex.x0 - 0.003),
        y0: Math.max(0, ex.y0 - 0.002),
        x1: Math.min(1, ex.x1 + 0.003),
        y1: Math.min(1, ex.y1 + 0.002),
      });
    }
  }

  return copy;
}

const INK_LUM_THRESHOLD = 242;

function tightenInkBoundsInWindow(
  lum: Uint8Array,
  width: number,
  height: number,
  win: NormalizedBox,
): { box: NormalizedBox; inkRatio: number } | null {
  const px0 = Math.max(0, Math.floor(win.x0 * width));
  const py0 = Math.max(0, Math.floor(win.y0 * height));
  const px1 = Math.min(width - 1, Math.ceil(win.x1 * width));
  const py1 = Math.min(height - 1, Math.ceil(win.y1 * height));
  if (px1 <= px0 + 2 || py1 <= py0 + 2) return null;

  let minX = px1;
  let maxX = px0;
  let minY = py1;
  let maxY = py0;
  let inkCount = 0;

  for (let y = py0; y <= py1; y += 1) {
    const rowOff = y * width;
    for (let x = px0; x <= px1; x += 1) {
      if (lum[rowOff + x]! < INK_LUM_THRESHOLD) {
        inkCount += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const totalPx = Math.max(1, (px1 - px0 + 1) * (py1 - py0 + 1));
  const inkRatio = inkCount / totalPx;
  if (inkCount < 16 || maxX <= minX + 2 || maxY <= minY + 2) return null;

  return {
    box: {
      x0: minX / width,
      y0: minY / height,
      x1: (maxX + 1) / width,
      y1: (maxY + 1) / height,
    },
    inkRatio,
  };
}

/**
 * Scans row-by-row ink density away from the caption inside `corridor` to segment a visual
 * figure or table cleanly when no PDF graphics cluster directly matched.
 */
function segmentVisualBandFromCaption(
  lum: Uint8Array,
  width: number,
  height: number,
  corridor: NormalizedBox,
  scanDirection: "up" | "down",
): NormalizedBox | null {
  const px0 = Math.max(0, Math.floor(corridor.x0 * width));
  const px1 = Math.min(width - 1, Math.ceil(corridor.x1 * width));
  const py0 = Math.max(0, Math.floor(corridor.y0 * height));
  const py1 = Math.min(height - 1, Math.ceil(corridor.y1 * height));
  if (px1 <= px0 + 4 || py1 <= py0 + 4) return null;

  const rowHasInk = (y: number): boolean => {
    const rowOff = y * width;
    let count = 0;
    for (let x = px0; x <= px1; x += 1) {
      if (lum[rowOff + x]! < INK_LUM_THRESHOLD) {
        count += 1;
        if (count >= 3) return true;
      }
    }
    return false;
  };

  const maxInitialGapPx = Math.max(8, Math.round(height * 0.08));
  const maxInternalGapPx = Math.max(10, Math.round(height * 0.048));

  let foundStart = -1;
  let lastInkRow = -1;
  let emptyStreak = 0;

  if (scanDirection === "up") {
    for (let y = py1; y >= py0; y -= 1) {
      if (rowHasInk(y)) {
        if (foundStart < 0) foundStart = y;
        lastInkRow = y;
        emptyStreak = 0;
      } else {
        emptyStreak += 1;
        if (foundStart < 0 && emptyStreak > maxInitialGapPx) break;
        if (foundStart >= 0 && emptyStreak > maxInternalGapPx) break;
      }
    }
    if (foundStart < 0 || lastInkRow < 0) return null;
    const band: NormalizedBox = {
      x0: corridor.x0,
      y0: lastInkRow / height,
      x1: corridor.x1,
      y1: (foundStart + 1) / height,
    };
    const tight = tightenInkBoundsInWindow(lum, width, height, band);
    return tight?.box ?? null;
  }

  for (let y = py0; y <= py1; y += 1) {
    if (rowHasInk(y)) {
      if (foundStart < 0) foundStart = y;
      lastInkRow = y;
      emptyStreak = 0;
    } else {
      emptyStreak += 1;
      if (foundStart < 0 && emptyStreak > maxInitialGapPx) break;
      if (foundStart >= 0 && emptyStreak > maxInternalGapPx) break;
    }
  }
  if (foundStart < 0 || lastInkRow < 0) return null;
  const band: NormalizedBox = {
    x0: corridor.x0,
    y0: foundStart / height,
    x1: corridor.x1,
    y1: (lastInkRow + 1) / height,
  };
  const tight = tightenInkBoundsInWindow(lum, width, height, band);
  return tight?.box ?? null;
}

/**
 * Expands a graphics-seeded bounding box gently outward inside `corridor` to pick up closely
 * hugging ink (e.g., axis tick marks, axis titles, or `(a)`/`(b)` labels placed just outside
 * vector paths) without crossing whitespace gaps into unrelated content.
 */
function expandBoxToHuggingInk(
  lum: Uint8Array,
  width: number,
  height: number,
  seed: NormalizedBox,
  corridor: NormalizedBox,
): NormalizedBox {
  const expandWin: NormalizedBox = {
    x0: Math.max(corridor.x0, seed.x0 - 0.03),
    y0: Math.max(corridor.y0, seed.y0 - 0.025),
    x1: Math.min(corridor.x1, seed.x1 + 0.03),
    y1: Math.min(corridor.y1, seed.y1 + 0.025),
  };
  const tight = tightenInkBoundsInWindow(lum, width, height, expandWin);
  return tight ? tight.box : seed;
}

// ── Unified Multi-Signal Page Figure & Table Recognition ────────────────────

/**
 * Combines PDF operator-list graphics geometry, text/column/caption geometry, and optional
 * canvas pixel luminance mask to accurately recognize and tightly crop every figure and table
 * on a PDF page.
 */
export function detectAccurateFiguresOnPage(input: {
  primitives: readonly GraphicPrimitive[];
  layout: PageTextLayoutAnalysis;
  pixelMask?: GrayscalePageMask | null;
  includeStandaloneUncaptioned?: boolean;
}): RecognizedPageFigure[] {
  const { primitives, layout, pixelMask, includeStandaloneUncaptioned } = input;
  const clusters = clusterGraphicPrimitives(primitives, layout);
  const rules = primitives.filter((p) => p.kind === "rule");
  const rasterBoxes = primitives.filter((p) => p.kind === "raster");

  // Build prose barrier boxes (excluding prose lines nested inside raster images)
  const proseBarriers: NormalizedBox[] = [];
  for (const idx of layout.bodyProseLineIndices) {
    const ln = layout.lines[idx]!;
    const insideRaster = rasterBoxes.some(
      (r) =>
        ln.x0 >= r.x0 - 0.01 &&
        ln.x1 <= r.x1 + 0.01 &&
        ln.y0 >= r.y0 - 0.01 &&
        ln.y1 <= r.y1 + 0.01,
    );
    if (!insideRaster) proseBarriers.push(ln);
  }

  const captionLineSet = new Set<number>();
  for (const cap of layout.captions) {
    for (const li of cap.lineIndices) captionLineSet.add(li);
  }

  // Non-prose, non-caption text lines (diagram labels, axis titles, subfigure "(a)/(b)", table cells)
  const auxTextLines: PhysicalTextLine[] = [];
  for (let i = 0; i < layout.lines.length; i += 1) {
    if (captionLineSet.has(i) || layout.bodyProseLineIndices.has(i)) continue;
    const ln = layout.lines[i]!;
    if (ln.y0 < 0.035 || ln.y1 > 0.965) continue;
    auxTextLines.push(ln);
  }

  const maskedLum = pixelMask
    ? buildMaskedLuminance(
        pixelMask,
        [...proseBarriers, ...layout.captions.map((c) => c.box)],
        rasterBoxes,
      )
    : null;

  const getColumnBounds = (col: PageColumnSpan): [number, number] => {
    // Allow wide figures & tables to extend into outer page margins while strictly enforcing
    // the center column gutter on 2-column pages.
    const leftEdge = 0.015;
    const rightEdge = 0.985;
    if (!layout.isTwoColumn || col === "full") {
      return [leftEdge, rightEdge];
    }
    if (col === "left") {
      return [leftEdge, Math.max(leftEdge + 0.2, layout.gutterX - 0.004)];
    }
    return [Math.min(rightEdge - 0.2, layout.gutterX + 0.004), rightEdge];
  };

  const computeCorridor = (
    cap: DetectedCaptionBlock,
    col: PageColumnSpan,
    direction: "above" | "below",
  ): NormalizedBox => {
    const [colX0, colX1] = getColumnBounds(col);
    const colBox: NormalizedBox = { x0: colX0, y0: 0, x1: colX1, y1: 1 };

    const allBarriers: NormalizedBox[] = [
      ...proseBarriers,
      ...layout.captions.filter((other) => other !== cap).map((other) => other.box),
    ];

    if (direction === "above") {
      let topY = 0.035;
      const bottomY = Math.max(topY, cap.box.y0 - 0.003);
      for (const bar of allBarriers) {
        if (horizontalOverlapRatio(colBox, bar) < 0.28) continue;
        if (bar.y1 <= cap.box.y0 - 0.008 && bar.y1 > topY) {
          topY = bar.y1 + 0.004;
        }
      }
      return { x0: colX0, y0: topY, x1: colX1, y1: bottomY };
    }

    const topY = Math.min(0.965, cap.box.y1 + 0.003);
    let bottomY = 0.965;
    for (const bar of allBarriers) {
      if (horizontalOverlapRatio(colBox, bar) < 0.28) continue;
      if (bar.y0 >= cap.box.y1 + 0.008 && bar.y0 < bottomY) {
        bottomY = bar.y0 - 0.004;
      }
    }
    return { x0: colX0, y0: topY, x1: colX1, y1: bottomY };
  };

  const claimedClusterIndices = new Set<number>();
  const results: RecognizedPageFigure[] = [];

  for (const cap of layout.captions) {
    // Check if a short left/right caption actually belongs to a full-width figure directly above/below
    let effectiveCol: PageColumnSpan = cap.column;
    if (layout.isTwoColumn && effectiveCol !== "full") {
      const fullAbove = computeCorridor(cap, "full", "above");
      const fullBelow = computeCorridor(cap, "full", "below");
      const targetFull = cap.isTable ? fullBelow : fullAbove;
      const wideCluster = clusters.find(
        (cl) =>
          cl.x0 < layout.gutterX - 0.06 &&
          cl.x1 > layout.gutterX + 0.06 &&
          boxesIntersect(cl, targetFull, 0.01, 0.01) &&
          (cap.isTable ? cl.y0 - cap.box.y1 < 0.12 : cap.box.y0 - cl.y1 < 0.12),
      );
      if (wideCluster) {
        effectiveCol = "full";
      }
    }

    const primaryDir: "above" | "below" = cap.isTable ? "below" : "above";
    const fallbackDir: "above" | "below" = cap.isTable ? "above" : "below";

    const tryDetectInDirection = (
      dir: "above" | "below",
    ): { box: NormalizedBox; confidence: number; source: "graphics+caption" | "pixel+caption"; matchedIdx: number[] } | null => {
      const corridor = computeCorridor(cap, effectiveCol, dir);
      if (boxHeight(corridor) < 0.045 || boxWidth(corridor) < 0.08) return null;

      // 1) For Tables: prioritize horizontal booktabs/grid rules + enclosed tabular rows FIRST
      // so shaded table header/row fills never cause partial-table crops!
      if (cap.isTable) {
        const tableRules = rules
          .filter(
            (r) =>
              boxesIntersect(r, corridor, 0.01, 0.008) &&
              horizontalOverlapRatio(r, corridor) >= 0.35,
          )
          .sort((a, b) => a.y0 - b.y0);
        if (tableRules.length >= 2) {
          const anchorRule =
            dir === "below" ? tableRules[0]! : tableRules[tableRules.length - 1]!;
          const ruleDist =
            dir === "below"
              ? Math.max(0, anchorRule.y0 - cap.box.y1)
              : Math.max(0, cap.box.y0 - anchorRule.y1);
          if (ruleDist <= 0.12) {
            let merged: NormalizedBox = { ...anchorRule };
            for (const r of tableRules) {
              if (
                Math.abs(r.y0 - merged.y1) <= 0.36 &&
                Math.abs(merged.y0 - r.y1) <= 0.36
              ) {
                merged = unionBoxes(merged, r);
              }
            }
            for (let li = 0; li < layout.lines.length; li += 1) {
              if (captionLineSet.has(li)) continue;
              const ln = layout.lines[li]!;
              if (
                ln.y0 >= merged.y0 - 0.012 &&
                ln.y1 <= merged.y1 + 0.012 &&
                ln.x0 >= corridor.x0 - 0.01 &&
                ln.x1 <= corridor.x1 + 0.01
              ) {
                merged = unionBoxes(merged, ln);
              }
            }
            if (maskedLum && pixelMask) {
              merged = expandBoxToHuggingInk(
                maskedLum,
                pixelMask.width,
                pixelMask.height,
                merged,
                corridor,
              );
            }
            if (boxWidth(merged) >= 0.14 && boxHeight(merged) >= 0.04) {
              return {
                box: merged,
                confidence: 0.94,
                source: "graphics+caption",
                matchedIdx: [],
              };
            }
          }
        }
      }

      // 2) Try matching PDF graphic clusters inside this corridor
      const matchingIndices: number[] = [];
      for (let ci = 0; ci < clusters.length; ci += 1) {
        if (claimedClusterIndices.has(ci)) continue;
        const cl = clusters[ci]!;
        // Must have substantial overlap inside the corridor
        const ix0 = Math.max(cl.x0, corridor.x0);
        const iy0 = Math.max(cl.y0, corridor.y0);
        const ix1 = Math.min(cl.x1, corridor.x1);
        const iy1 = Math.min(cl.y1, corridor.y1);
        if (ix1 <= ix0 || iy1 <= iy0) continue;
        const overlapFrac = ((ix1 - ix0) * (iy1 - iy0)) / Math.max(1e-6, boxArea(cl));
        if (overlapFrac >= 0.45) {
          matchingIndices.push(ci);
        }
      }

      if (matchingIndices.length > 0) {
        // Prefer clusters nearest to the caption (chains multi-panel subfigures without pulling unrelated distant clusters)
        matchingIndices.sort((ia, ib) => {
          const a = clusters[ia]!;
          const b = clusters[ib]!;
          const da = dir === "above" ? Math.max(0, cap.box.y0 - a.y1) : Math.max(0, a.y0 - cap.box.y1);
          const db = dir === "above" ? Math.max(0, cap.box.y0 - b.y1) : Math.max(0, b.y0 - cap.box.y1);
          return da - db;
        });

        const seed = clusters[matchingIndices[0]!]!;
        const anchorDist =
          dir === "above"
            ? Math.max(0, cap.box.y0 - seed.y1)
            : Math.max(0, seed.y0 - cap.box.y1);

        if (anchorDist <= 0.22) {
          let merged: NormalizedBox = { x0: seed.x0, y0: seed.y0, x1: seed.x1, y1: seed.y1 };
          const usedIdx = [matchingIndices[0]!];

          // Chain multi-panel subfigures (side-by-side or stacked with <= 0.065 gap)
          let added = true;
          while (added) {
            added = false;
            for (const ci of matchingIndices) {
              if (usedIdx.includes(ci)) continue;
              const cl = clusters[ci]!;
              if (boxesIntersect(merged, cl, 0.09, 0.065)) {
                merged = unionBoxes(merged, cl);
                usedIdx.push(ci);
                added = true;
              }
            }
          }

          // Absorb figure-internal labels / axis titles / "(a)(b)" sub-captions inside or tightly hugging merged box
          for (const ln of auxTextLines) {
            if (!boxesIntersect(ln, corridor, 0.005, 0.005)) continue;
            if (boxesIntersect(merged, ln, 0.045, 0.032)) {
              merged = unionBoxes(merged, ln);
            }
          }

          // Clamp inside corridor
          merged = {
            x0: Math.max(corridor.x0, merged.x0),
            y0: Math.max(corridor.y0, merged.y0),
            x1: Math.min(corridor.x1, merged.x1),
            y1: Math.min(corridor.y1, merged.y1),
          };

          // Refine with pixel mask if available (tightens borders and picks up axis ticks/arrows)
          if (maskedLum && pixelMask) {
            merged = expandBoxToHuggingInk(
              maskedLum,
              pixelMask.width,
              pixelMask.height,
              merged,
              corridor,
            );
          }

          return {
            box: merged,
            confidence: maskedLum ? 0.96 : 0.88,
            source: "graphics+caption",
            matchedIdx: usedIdx,
          };
        }
      }

      // 3) Pixel-based visual band segmentation inside the prose-bounded corridor
      if (maskedLum && pixelMask) {
        const segmented = segmentVisualBandFromCaption(
          maskedLum,
          pixelMask.width,
          pixelMask.height,
          corridor,
          dir === "above" ? "up" : "down",
        );
        if (segmented && boxWidth(segmented) >= 0.08 && boxHeight(segmented) >= 0.045) {
          return {
            box: segmented,
            confidence: 0.78,
            source: "pixel+caption",
            matchedIdx: [],
          };
        }
      }

      return null;
    };

    const detected = tryDetectInDirection(primaryDir) ?? tryDetectInDirection(fallbackDir);
    if (!detected) continue;

    for (const idx of detected.matchedIdx) {
      claimedClusterIndices.add(idx);
    }

    // Add uniform crisp breathing padding (1.2% X, 1.0% Y) without crossing caption or page edges
    const padX = 0.012;
    const padY = 0.01;
    const padded: NormalizedBox = {
      x0: Math.max(0.005, detected.box.x0 - padX),
      y0: Math.max(0.005, detected.box.y0 - padY),
      x1: Math.min(0.995, detected.box.x1 + padX),
      y1: Math.min(0.995, detected.box.y1 + padY),
    };

    // Never bleed into the caption itself
    if (detected.box.y1 <= cap.box.y0 + 0.004) {
      padded.y1 = Math.min(padded.y1, Math.max(padded.y0 + 0.04, cap.box.y0 - 0.003));
    } else if (detected.box.y0 >= cap.box.y1 - 0.004) {
      padded.y0 = Math.max(padded.y0, Math.min(padded.y1 - 0.04, cap.box.y1 + 0.003));
    }

    results.push({
      label: cap.label,
      isTable: cap.isTable,
      caption: cap.caption,
      cropBox: toSlideCropBox(padded),
      confidence: detected.confidence,
      detectionSource: detected.source,
      captionBox: cap.box,
    });
  }

  // Optional: emit prominent unclaimed standalone graphic figures (e.g., diagrams without explicit captions)
  if (includeStandaloneUncaptioned) {
    let extraNum = 1;
    for (let ci = 0; ci < clusters.length; ci += 1) {
      if (claimedClusterIndices.has(ci)) continue;
      const cl = clusters[ci]!;
      const w = boxWidth(cl);
      const h = boxHeight(cl);
      if (w < 0.2 || h < 0.12 || w * h < 0.03) continue;

      let merged: NormalizedBox = { x0: cl.x0, y0: cl.y0, x1: cl.x1, y1: cl.y1 };
      for (const ln of auxTextLines) {
        if (boxesIntersect(merged, ln, 0.035, 0.025)) {
          merged = unionBoxes(merged, ln);
        }
      }
      if (maskedLum && pixelMask) {
        merged = expandBoxToHuggingInk(
          maskedLum,
          pixelMask.width,
          pixelMask.height,
          merged,
          {
            x0: Math.max(0.01, merged.x0 - 0.03),
            y0: Math.max(0.035, merged.y0 - 0.03),
            x1: Math.min(0.99, merged.x1 + 0.03),
            y1: Math.min(0.965, merged.y1 + 0.03),
          },
        );
      }
      const padded: NormalizedBox = {
        x0: Math.max(0.005, merged.x0 - 0.012),
        y0: Math.max(0.005, merged.y0 - 0.01),
        x1: Math.min(0.995, merged.x1 + 0.012),
        y1: Math.min(0.995, merged.y1 + 0.01),
      };
      results.push({
        label: `Detected Graphic ${extraNum++}`,
        isTable: false,
        caption: "Automatically recognized visual diagram",
        cropBox: toSlideCropBox(padded),
        confidence: cl.hasRaster ? 0.84 : 0.76,
        detectionSource: "standalone-graphics",
      });
    }
  }

  // Sort reading order (top-to-bottom, left-to-right)
  results.sort((a, b) => {
    const dy = a.cropBox.y - b.cropBox.y;
    if (Math.abs(dy) > 0.06) return dy;
    return a.cropBox.x - b.cropBox.x;
  });

  return results;
}
