/**
 * Host-side Multi-Signal Automatic PDF Figure & Table Extractor (`FR-25.2`).
 *
 * Uses bundled `unpdf` (`pdfjs-dist` v5) inside Zotero's privileged sandbox to inspect each
 * candidate PDF page with three cooperating signals:
 * 1. `page.getOperatorList()` — exact PDF raster & vector drawing geometry
 * 2. `page.getTextContent()` — exact column layout, caption boxes & body-prose barriers
 * 3. High-DPI XHTML `<canvas>` rendering + downsampled chroma-aware luminance mask
 *
 * Crops each recognized figure directly from the lossless rendered PDF `<canvas>` (avoiding
 * double JPEG compression) so charts, equations, diagrams, and tables stay razor sharp inside
 * Slides Studio, PowerPoint (`.pptx`), LaTeX Beamer, and Marp exports.
 */

import {
  analyzePageTextLayout,
  detectAccurateFiguresOnPage,
  extractGraphicPrimitivesFromOperatorList,
  type GrayscalePageMask,
  type Matrix2D,
  type PdfOperatorListLike,
  type PdfTextSpanInput,
  type RecognizedPageFigure,
} from "../core/pdfFigureDetector";
import type { SlideCropBox, SlideFigureCandidate, SlideSourcePaperMeta } from "../core/types";
import { logger } from "./logger";
import { readPdfAttachmentBytes } from "./pdfTextIndex";
import { destroyUnpdfDocument, openUnpdfDocument } from "./unpdfCompat";
import { formatZoteroError } from "./zoteroDbHelpers";

const XHTML_NS = "http://www.w3.org/1999/xhtml";

interface UnpdfPageLike {
  getViewport: (opts: { scale: number }) => {
    width: number;
    height: number;
    transform?: ArrayLike<number>;
  };
  getTextContent: () => Promise<{ items?: ArrayLike<unknown> }>;
  getOperatorList?: () => Promise<PdfOperatorListLike>;
  render: (params: Record<string, unknown>) => { promise: Promise<unknown> };
}

function readViewportTransform(
  rawTransform: ArrayLike<number> | undefined,
  vpWidth: number,
  vpHeight: number,
): Matrix2D {
  if (rawTransform && rawTransform.length >= 6) {
    const m: [number, number, number, number, number, number] = [
      Number(rawTransform[0]),
      Number(rawTransform[1]),
      Number(rawTransform[2]),
      Number(rawTransform[3]),
      Number(rawTransform[4]),
      Number(rawTransform[5]),
    ];
    if (m.every((n) => Number.isFinite(n))) return m;
  }
  // Fallback identity with standard PDF Y-flip
  return [1, 0, 0, -1, 0, vpHeight > 0 ? vpHeight : vpWidth];
}

function normalizeTextContentSpans(items: ArrayLike<unknown> | undefined): PdfTextSpanInput[] {
  if (!items || typeof items.length !== "number") return [];
  const spans: PdfTextSpanInput[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i] as
      | { str?: unknown; transform?: ArrayLike<number>; width?: unknown; height?: unknown }
      | null
      | undefined;
    if (!raw || typeof raw.str !== "string" || !raw.str.trim() || !raw.transform) continue;
    spans.push({
      str: raw.str,
      transform: raw.transform,
      width: typeof raw.width === "number" ? raw.width : 0,
      height: typeof raw.height === "number" ? raw.height : undefined,
    });
  }
  return spans;
}

/**
 * Downsamples a rendered PDF `<canvas>` into a compact chroma-aware grayscale mask (~420px wide)
 * so faint pastel diagram boxes, subtle colored bars, and dark strokes are all detected cleanly.
 */
function buildGrayscaleMaskFromCanvas(
  win: Window,
  sourceCanvas: HTMLCanvasElement,
  targetWidth = 420,
): GrayscalePageMask | null {
  try {
    if (sourceCanvas.width < 16 || sourceCanvas.height < 16) return null;
    const scale = Math.min(1, targetWidth / sourceCanvas.width);
    const w = Math.max(32, Math.round(sourceCanvas.width * scale));
    const h = Math.max(32, Math.round(sourceCanvas.height * scale));

    const small = win.document.createElementNS(XHTML_NS, "canvas") as HTMLCanvasElement;
    small.width = w;
    small.height = h;
    const ctx = small.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(sourceCanvas, 0, 0, sourceCanvas.width, sourceCanvas.height, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h).data;
    const lum = new Uint8Array(w * h);
    for (let i = 0, p = 0; p < lum.length; i += 4, p += 1) {
      const r = imgData[i]!;
      const g = imgData[i + 1]!;
      const b = imgData[i + 2]!;
      const gray = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      // Treat saturated light colors (e.g., light blue/amber chart bars or shaded diagram boxes)
      // as darker ink so tight whitespace trimming never slices off light-tinted figure regions.
      lum[p] = Math.max(0, Math.min(255, Math.min(gray, Math.round(255 - chroma * 1.45))));
    }
    return { width: w, height: h, luminance: lum };
  } catch (err) {
    logger.debug(`buildGrayscaleMaskFromCanvas skipped: ${formatZoteroError(err)}`);
    return null;
  }
}

/**
 * Crops a normalized `[0..1]` box directly from a high-DPI rendered `<canvas>` without lossy
 * intermediate JPEG encoding.
 */
function cropNormalizedBoxFromCanvas(
  win: Window,
  sourceCanvas: HTMLCanvasElement,
  box: SlideCropBox,
): { dataUrl: string; mimeType: string; width: number; height: number } | null {
  try {
    const natW = sourceCanvas.width;
    const natH = sourceCanvas.height;
    if (natW < 16 || natH < 16) return null;

    const sx = Math.max(0, Math.min(natW - 10, Math.round(box.x * natW)));
    const sy = Math.max(0, Math.min(natH - 10, Math.round(box.y * natH)));
    const sw = Math.max(10, Math.min(natW - sx, Math.round(box.w * natW)));
    const sh = Math.max(10, Math.min(natH - sy, Math.round(box.h * natH)));

    const maxDim = 1500;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const outW = Math.max(1, Math.round(sw * scale));
    const outH = Math.max(1, Math.round(sh * scale));

    const outCanvas = win.document.createElementNS(XHTML_NS, "canvas") as HTMLCanvasElement;
    outCanvas.width = outW;
    outCanvas.height = outH;
    const ctx = outCanvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, outW, outH);

    let dataUrl = outCanvas.toDataURL("image/png");
    let mimeType = "image/png";
    if (dataUrl.length > 680_000) {
      dataUrl = outCanvas.toDataURL("image/jpeg", 0.9);
      mimeType = "image/jpeg";
    }
    return { dataUrl, mimeType, width: outW, height: outH };
  } catch (err) {
    logger.debug(`cropNormalizedBoxFromCanvas failed: ${formatZoteroError(err)}`);
    return null;
  }
}

async function renderPageToCanvas(
  win: Window,
  page: UnpdfPageLike,
  targetLongEdge = 1650,
): Promise<{ canvas: HTMLCanvasElement; vp1Width: number; vp1Height: number; vp1Transform: Matrix2D } | null> {
  const vp1 = page.getViewport({ scale: 1 });
  const vp1Width = Math.max(1, Number(vp1.width || 612));
  const vp1Height = Math.max(1, Number(vp1.height || 792));
  const vp1Transform = readViewportTransform(vp1.transform, vp1Width, vp1Height);

  const scale = Math.min(2.4, Math.max(1.4, targetLongEdge / Math.max(vp1Width, vp1Height, 1)));
  const vp = page.getViewport({ scale });

  const canvas = win.document.createElementNS(XHTML_NS, "canvas") as HTMLCanvasElement;
  canvas.width = Math.max(1, Math.round(vp.width));
  canvas.height = Math.max(1, Math.round(vp.height));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({
    canvas,
    canvasContext: ctx as unknown as Record<string, unknown>,
    viewport: vp,
    background: "#ffffff",
  }).promise;

  return { canvas, vp1Width, vp1Height, vp1Transform };
}

async function inspectAndCropSinglePage(params: {
  win: Window;
  page: UnpdfPageLike;
  pageNumber: number;
  meta: SlideSourcePaperMeta;
  includeStandaloneUncaptioned?: boolean;
}): Promise<{
  figures: SlideFigureCandidate[];
  recognized: RecognizedPageFigure[];
  previewDataUrl?: string;
}> {
  const { win, page, pageNumber, meta, includeStandaloneUncaptioned } = params;
  const rendered = await renderPageToCanvas(win, page, 1650);
  if (!rendered) {
    return { figures: [], recognized: [] };
  }

  const { canvas, vp1Width, vp1Height, vp1Transform } = rendered;

  // Signal 1: PDF Operator-List graphics geometry (images + vector diagrams + table rules)
  let primitives: ReturnType<typeof extractGraphicPrimitivesFromOperatorList> = [];
  if (typeof page.getOperatorList === "function") {
    try {
      const opList = await page.getOperatorList();
      primitives = extractGraphicPrimitivesFromOperatorList(
        opList,
        vp1Transform,
        vp1Width,
        vp1Height,
      );
    } catch (err) {
      logger.debug(`PDF operatorList extraction skipped on p.${pageNumber}: ${formatZoteroError(err)}`);
    }
  }

  // Signal 2: PDF Text Layout (column gutters, exact caption blocks, body-prose barriers)
  let spans: PdfTextSpanInput[] = [];
  try {
    const tc = await page.getTextContent();
    spans = normalizeTextContentSpans(tc?.items);
  } catch (err) {
    logger.debug(`PDF textContent extraction skipped on p.${pageNumber}: ${formatZoteroError(err)}`);
  }
  const layout = analyzePageTextLayout(spans, vp1Transform, vp1Width, vp1Height);

  // Signal 3: Chroma-aware grayscale pixel mask from the rendered canvas
  const pixelMask = buildGrayscaleMaskFromCanvas(win, canvas, 420);

  const recognized = detectAccurateFiguresOnPage({
    primitives,
    layout,
    pixelMask,
    includeStandaloneUncaptioned,
  });

  const figures: SlideFigureCandidate[] = [];
  recognized.forEach((rec, idx) => {
    const cropped = cropNormalizedBoxFromCanvas(win, canvas, rec.cropBox);
    if (!cropped) return;
    const slug = rec.label.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 14) || `fig${idx + 1}`;
    figures.push({
      id: `fig-${meta.itemKey.slice(0, 6)}-${slug}-p${pageNumber}-${idx + 1}`,
      itemKey: meta.itemKey,
      attachmentKey: meta.attachmentKey,
      paperTitle: meta.title,
      pageNumber,
      label: rec.label,
      caption: rec.caption,
      source: "auto-caption",
      cropBox: rec.cropBox,
      dataUrl: cropped.dataUrl,
      mimeType: cropped.mimeType,
      width: cropped.width,
      height: cropped.height,
    });
  });

  // Also build a clean compressed full-page preview data URL when requested by page auto-detector
  let previewDataUrl: string | undefined;
  if (includeStandaloneUncaptioned) {
    try {
      const maxPrev = 1150;
      const pScale = Math.min(1, maxPrev / Math.max(canvas.width, canvas.height));
      const pCanvas = win.document.createElementNS(XHTML_NS, "canvas") as HTMLCanvasElement;
      pCanvas.width = Math.max(1, Math.round(canvas.width * pScale));
      pCanvas.height = Math.max(1, Math.round(canvas.height * pScale));
      const pCtx = pCanvas.getContext("2d");
      if (pCtx) {
        pCtx.fillStyle = "#ffffff";
        pCtx.fillRect(0, 0, pCanvas.width, pCanvas.height);
        pCtx.drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, pCanvas.width, pCanvas.height);
        previewDataUrl = pCanvas.toDataURL("image/jpeg", 0.85);
      }
    } catch {
      // Ignore preview encode failure
    }
  }

  return { figures, recognized, previewDataUrl };
}

/**
 * Automatically recognizes and accurately crops key figures & tables across candidate pages
 * of a Zotero paper using a single reused `unpdf` document handle (`FR-25.2`).
 */
export async function extractAccurateFiguresFromPdfPaper(params: {
  win: Window;
  meta: SlideSourcePaperMeta;
  candidatePages: number[];
  libraryID?: number;
  maxFigures?: number;
  signal?: AbortSignal;
}): Promise<SlideFigureCandidate[]> {
  const { win, meta, libraryID, signal } = params;
  const maxFigures = Math.max(1, Math.min(12, params.maxFigures ?? 8));
  const pagesToInspect = Array.from(
    new Set(
      params.candidatePages
        .map((n) => Math.round(n))
        .filter((n) => Number.isFinite(n) && n >= 1),
    ),
  )
    .sort((a, b) => a - b)
    .slice(0, 10);

  if (pagesToInspect.length === 0) return [];

  const rawData = await readPdfAttachmentBytes(meta.itemKey, libraryID);
  if (!rawData || signal?.aborted) return [];

  const doc = await openUnpdfDocument(rawData.bytes, win);
  const collected: SlideFigureCandidate[] = [];
  const seenLabels = new Set<string>();

  try {
    const numPages = Math.max(0, Number(doc.numPages ?? 0));
    for (const pageNum of pagesToInspect) {
      if (signal?.aborted) break;
      if (numPages > 0 && pageNum > numPages) continue;

      try {
        const page = (await doc.getPage(pageNum)) as unknown as UnpdfPageLike;
        const { figures } = await inspectAndCropSinglePage({
          win,
          page,
          pageNumber: pageNum,
          meta,
          includeStandaloneUncaptioned: false,
        });
        for (const fig of figures) {
          const dedupKey = `${meta.itemKey}:${fig.label.toLowerCase()}`;
          if (seenLabels.has(dedupKey)) continue;
          seenLabels.add(dedupKey);
          collected.push(fig);
        }
      } catch (pageErr) {
        logger.debug(
          `Automatic figure recognition skipped on ${meta.itemKey} p.${pageNum}: ${formatZoteroError(pageErr)}`,
        );
      }

      if (collected.length >= maxFigures + 3) break;
    }

    // If no captioned figures were detected across candidate pages, scan pages 1..3 for prominent
    // uncaptioned visual diagrams/charts so the deck still gets real figures automatically.
    if (collected.length === 0 && !signal?.aborted) {
      const fallbackPages = [1, 2, 3].filter((p) => numPages === 0 || p <= numPages);
      for (const pageNum of fallbackPages) {
        if (signal?.aborted || collected.length >= 4) break;
        try {
          const page = (await doc.getPage(pageNum)) as unknown as UnpdfPageLike;
          const { figures } = await inspectAndCropSinglePage({
            win,
            page,
            pageNumber: pageNum,
            meta,
            includeStandaloneUncaptioned: true,
          });
          for (const fig of figures) {
            collected.push(fig);
            if (collected.length >= 4) break;
          }
        } catch {
          // Ignore fallback page failure
        }
      }
    }
  } finally {
    await destroyUnpdfDocument(doc);
  }

  // Prioritize Figures over Tables when trimming to `maxFigures`, preserving paper reading order
  const figs = collected.filter((c) => !c.label.toLowerCase().startsWith("table"));
  const tabs = collected.filter((c) => c.label.toLowerCase().startsWith("table"));
  return [...figs, ...tabs].slice(0, maxFigures);
}

/**
 * On-demand single-page automatic figure recognition for the Slides Studio Figures tab.
 * Recognizes and tightly crops all figures/tables (including standalone uncaptioned visuals)
 * on the requested PDF page so the user never has to drag crop boxes manually.
 */
export async function autoDetectFiguresOnSinglePdfPage(params: {
  win: Window;
  meta: SlideSourcePaperMeta;
  pageNumber: number;
  libraryID?: number;
}): Promise<{
  ok: boolean;
  totalPages: number;
  pageDataUrl?: string;
  figures: SlideFigureCandidate[];
  error?: string;
}> {
  const { win, meta, pageNumber, libraryID } = params;
  const rawData = await readPdfAttachmentBytes(meta.itemKey, libraryID);
  if (!rawData) {
    return {
      ok: false,
      totalPages: 0,
      figures: [],
      error: "Could not read PDF attachment bytes for this paper.",
    };
  }

  const doc = await openUnpdfDocument(rawData.bytes, win);
  try {
    const totalPages = Math.max(1, Number(doc.numPages ?? 1));
    const safePage = Math.max(1, Math.min(totalPages, Math.round(pageNumber)));
    const page = (await doc.getPage(safePage)) as unknown as UnpdfPageLike;
    const { figures, previewDataUrl } = await inspectAndCropSinglePage({
      win,
      page,
      pageNumber: safePage,
      meta,
      includeStandaloneUncaptioned: true,
    });
    return {
      ok: true,
      totalPages,
      pageDataUrl: previewDataUrl,
      figures,
    };
  } catch (err) {
    logger.debug(`autoDetectFiguresOnSinglePdfPage failed: ${formatZoteroError(err)}`);
    return {
      ok: false,
      totalPages: 0,
      figures: [],
      error: formatZoteroError(err),
    };
  } finally {
    await destroyUnpdfDocument(doc);
  }
}
