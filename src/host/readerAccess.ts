/**
 * Cross-version Zotero 7–10 PDF Reader DOM & PDF.js accessor helpers.
 *
 * In Zotero 7.0+, Zotero's built-in reader wraps the PDF.js viewer inside a React shell:
 *   `reader._internalReader._primaryView._iframeWindow` (with Xray `.wrappedJSObject` in privileged scope)
 * rather than directly on `reader._iframeWindow`.
 * All reader features (text extraction, AI PDF annotations, click-to-jump highlights,
 * reading context detection, and area-crop capture) share these resilient helpers.
 */

import type { PdfTextItemLike } from "../core/annotations";
import {
  extractReadableTextFromHtml,
  splitReadableTextIntoSectionPages,
  type ExtractedHtmlSectionPage,
} from "../core/htmlText";
import type { ReaderDocumentType, SelectedAnnotationSnapshot } from "../core/types";
import { getAllZoteroMainWindows } from "./zotero11Compat";

export interface PdfJsTextItemRaw {
  str?: string;
  hasEOL?: boolean;
  transform?: ArrayLike<number>;
  width?: number;
  height?: number;
  fontName?: string;
}

export interface PdfJsAnnotationRaw {
  subtype?: string;
  url?: string;
  unsafeUrl?: string;
  title?: string;
}

export interface PdfJsPageProxyLike {
  view?: ArrayLike<number>;
  rotate?: number;
  getViewport?: (opts: { scale: number }) => { width: number; height: number; viewBox?: ArrayLike<number> };
  getTextContent: () => Promise<{ items?: ArrayLike<PdfJsTextItemRaw | undefined> }>;
  getOperatorList?: () => Promise<{ fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }>;
  getAnnotations?: () => Promise<ArrayLike<PdfJsAnnotationRaw | undefined>>;
  render?: (params: Record<string, unknown>) => { promise: Promise<unknown> };
}

export interface PdfJsDocumentProxyLike {
  numPages?: number;
  getPage?: (pageNum: number) => Promise<PdfJsPageProxyLike>;
}

export interface PdfJsPageViewLike {
  pdfPage?: PdfJsPageProxyLike;
  canvas?: HTMLCanvasElement;
  viewport?: {
    width: number;
    height: number;
    scale?: number;
    viewBox?: ArrayLike<number>;
    convertToViewportRectangle?: (rect: number[]) => ArrayLike<number>;
    convertToPdfPoint?: (x: number, y: number) => ArrayLike<number>;
  };
}

export interface PdfViewerApplicationLike {
  page?: number;
  pagesCount?: number;
  pdfDocument?: PdfJsDocumentProxyLike;
  pdfLoadingTask?: {
    promise?: Promise<PdfJsDocumentProxyLike>;
  };
  pdfViewer?: {
    pdfDocument?: PdfJsDocumentProxyLike;
    _pages?: PdfJsPageViewLike[];
    scrollPageIntoView?: (params: { pageNumber: number }) => void;
  };
}

/**
 * Clones a plain JS object/array into `targetWin`'s JS compartment when running under Gecko
 * (`Components.utils.cloneInto`), preventing `Permission denied to access property "..."` Xray
 * errors when System Principal plugin code passes arguments into Zotero's `resource://` PDF viewer.
 */
export function cloneIntoWindow<T>(value: T, targetWin: Window | null | undefined): T {
  if (!targetWin) return value;
  try {
    const cu = (
      globalThis as unknown as {
        Components?: { utils?: { cloneInto?: <V>(val: V, scope: unknown) => V } };
        Cu?: { cloneInto?: <V>(val: V, scope: unknown) => V };
      }
    );
    const cloneFn = cu.Cu?.cloneInto ?? cu.Components?.utils?.cloneInto;
    if (typeof cloneFn === "function") {
      const targetScope =
        (targetWin as ReaderWindowWithPdfJs).wrappedJSObject ?? targetWin;
      return cloneFn(value, targetScope);
    }
  } catch {
    // Non-Gecko or non-cloneable value; fall back to original reference
  }
  return value;
}

function readBoxTuple(raw: ArrayLike<number> | null | undefined): [number, number, number, number] | null {
  if (!raw || typeof raw.length !== "number" || raw.length < 4) return null;
  try {
    const x0 = Number(raw[0]);
    const y0 = Number(raw[1]);
    const x1 = Number(raw[2]);
    const y1 = Number(raw[3]);
    if (
      Number.isFinite(x0) &&
      Number.isFinite(y0) &&
      Number.isFinite(x1) &&
      Number.isFinite(y1) &&
      Math.abs(x1 - x0) > 10 &&
      Math.abs(y1 - y0) > 10
    ) {
      return [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
    }
  } catch {
    // Ignore Xray read errors
  }
  return null;
}

/**
 * Reads a PDF.js page's unscaled user-space dimensions and viewBox without triggering
 * Gecko cross-compartment Xray permission errors on `page.getViewport({ scale: 1 })`.
 */
export function readPdfPageDimensions(
  page: PdfJsPageProxyLike | null | undefined,
  viewerWin?: Window | null,
  pageView?: PdfJsPageViewLike | null,
): { width: number; height: number; viewBox: [number, number, number, number] } {
  // 1. Direct property read of `page.view` (`[x0, y0, x1, y1]`) — passes ZERO objects across Xray
  try {
    const box = readBoxTuple(page?.view);
    if (box) {
      return { width: box[2] - box[0], height: box[3] - box[1], viewBox: box };
    }
  } catch {
    // Try next source
  }

  // 2. Existing viewer-compartment `pageView.viewport` (already constructed inside PDF.js)
  try {
    const vp = pageView?.viewport;
    if (vp) {
      const box = readBoxTuple(vp.viewBox);
      if (box) {
        return { width: box[2] - box[0], height: box[3] - box[1], viewBox: box };
      }
      const scale = Number(vp.scale) > 0 ? Number(vp.scale) : 1;
      const w = Number(vp.width) / scale;
      const h = Number(vp.height) / scale;
      if (Number.isFinite(w) && Number.isFinite(h) && w > 10 && h > 10) {
        return { width: w, height: h, viewBox: [0, 0, w, h] };
      }
    }
  } catch {
    // Try next source
  }

  // 3. Call `page.getViewport(cloneIntoWindow({ scale: 1 }, viewerWin))` safely
  try {
    if (page && typeof page.getViewport === "function") {
      const vp = page.getViewport(cloneIntoWindow({ scale: 1 }, viewerWin));
      const box = readBoxTuple(vp?.viewBox);
      if (box) {
        return { width: box[2] - box[0], height: box[3] - box[1], viewBox: box };
      }
      const w = Number(vp?.width);
      const h = Number(vp?.height);
      if (Number.isFinite(w) && Number.isFinite(h) && w > 10 && h > 10) {
        return { width: w, height: h, viewBox: [0, 0, w, h] };
      }
    }
  } catch {
    // Fall back to standard US Letter PDF points
  }

  return { width: 612, height: 792, viewBox: [0, 0, 612, 792] };
}

/**
 * Safely copies PDF.js `getTextContent().items` out of the reader iframe compartment into
 * plain local-compartment `PdfTextItemLike[]` records (immune to Xray arrays & TypedArrays).
 */
export function clonePdfTextItems(rawItems: unknown): PdfTextItemLike[] {
  if (!rawItems || typeof (rawItems as { length?: unknown }).length !== "number") {
    return [];
  }
  const list = rawItems as ArrayLike<PdfJsTextItemRaw | undefined>;
  const out: PdfTextItemLike[] = [];
  for (let i = 0; i < list.length; i += 1) {
    try {
      const it = list[i];
      if (!it) continue;
      const str = typeof it.str === "string" ? it.str : String(it.str ?? "");
      const rawT = it.transform;
      if (!rawT || typeof rawT.length !== "number" || rawT.length < 6) {
        continue;
      }
      const transform = [
        Number(rawT[0] ?? 0),
        Number(rawT[1] ?? 0),
        Number(rawT[2] ?? 0),
        Number(rawT[3] ?? 0),
        Number(rawT[4] ?? 0),
        Number(rawT[5] ?? 0),
      ];
      if (!transform.every(Number.isFinite)) continue;
      const fontName = typeof it.fontName === "string" && it.fontName ? it.fontName : undefined;
      out.push({
        str,
        transform,
        width: Number(it.width ?? 0) || 0,
        height: Number(it.height ?? 0) || 0,
        hasEOL: Boolean(it.hasEOL),
        ...(fontName ? { fontName } : {}),
      });
    } catch {
      // Skip unreadable text item
    }
  }
  return out;
}

export interface ReaderWindowWithPdfJs extends Window {
  wrappedJSObject?: Window & {
    PDFViewerApplication?: PdfViewerApplicationLike;
  };
  PDFViewerApplication?: PdfViewerApplicationLike;
}

export interface ReaderViewStateLike {
  pageIndex?: number;
  cfi?: string;
  sectionIndex?: number;
  pageLabel?: string;
  scrollPercent?: number;
}

export interface ReaderViewStatsLike {
  pageIndex?: number;
  pagesCount?: number;
  sectionIndex?: number;
  sectionsCount?: number;
  cfi?: string;
  pageLabel?: string;
  title?: string;
  sectionTitle?: string;
  progress?: number;
}

export interface ZoteroReaderCompat {
  itemID?: number;
  tabID?: string;
  type?: string;
  _isTabClosed?: boolean;
  _window?: Window;
  _initPromise?: Promise<unknown>;
  _iframeWindow?: ReaderWindowWithPdfJs;
  _primaryViewState?: ReaderViewStateLike;
  navigate?: (target: Record<string, unknown>) => void | Promise<void>;
  _state?: {
    primaryViewState?: ReaderViewStateLike;
    primaryViewStats?: ReaderViewStatsLike;
  };
  _primaryView?: {
    initializedPromise?: Promise<unknown>;
    _iframeWindow?: ReaderWindowWithPdfJs;
    navigate?: (target: Record<string, unknown>) => void | Promise<void>;
  };
  _internalReader?: {
    type?: string;
    navigate?: (target: Record<string, unknown>) => void | Promise<void>;
    _state?: {
      primaryViewState?: ReaderViewStateLike;
      primaryViewStats?: ReaderViewStatsLike;
    };
    _primaryView?: {
      initializedPromise?: Promise<unknown>;
      _iframeWindow?: ReaderWindowWithPdfJs;
      navigate?: (target: Record<string, unknown>) => void | Promise<void>;
    };
  };
}

function readPdfAppFromWindow(win: ReaderWindowWithPdfJs | null | undefined): PdfViewerApplicationLike | null {
  if (!win) return null;
  try {
    const direct = win.PDFViewerApplication;
    if (direct) return direct;
  } catch {
    // Try wrappedJSObject across Xray wrapper
  }
  try {
    const unwrapped = win.wrappedJSObject?.PDFViewerApplication;
    if (unwrapped) return unwrapped;
  } catch {
    // Non-fatal
  }
  return null;
}

/**
 * Finds an open Zotero 7–10 Reader instance for a given attachment item ID across
 * `Zotero.Reader._readers`, the selected tab, and all open reader tabs.
 */
export function findReaderForAttachment(
  win: Window | null | undefined,
  attachmentId: number,
): ZoteroReaderCompat | null {
  try {
    const readerApi = Zotero.Reader as unknown as {
      _readers?: ZoteroReaderCompat[];
      getByTabID?: (tabId: string) => ZoteroReaderCompat | undefined;
    };
    for (const r of readerApi?._readers ?? []) {
      if (r?.itemID === attachmentId) return r;
    }
    const zWin = win as (Window & {
      Zotero_Tabs?: { selectedID?: string; _tabs?: Array<{ id: string; type?: string }> };
    }) | null | undefined;
    if (zWin?.Zotero_Tabs?.selectedID) {
      const active = readerApi?.getByTabID?.(zWin.Zotero_Tabs.selectedID);
      if (active?.itemID === attachmentId) return active;
    }
    for (const tab of zWin?.Zotero_Tabs?._tabs ?? []) {
      if (tab.type === "reader" || tab.id) {
        const candidate = readerApi?.getByTabID?.(tab.id);
        if (candidate?.itemID === attachmentId) return candidate;
      }
    }
    // Zotero 11 multi-window fallback: scan open reader tabs across all main windows
    for (const otherWin of getAllZoteroMainWindows()) {
      if (otherWin === win) continue;
      const otherTabs = (
        otherWin as Window & {
          Zotero_Tabs?: { _tabs?: Array<{ id?: string; type?: string }> };
        }
      ).Zotero_Tabs?._tabs;
      for (const tab of otherTabs ?? []) {
        if (tab.id && (tab.type === "reader" || tab.id)) {
          const candidate = readerApi?.getByTabID?.(tab.id);
          if (candidate?.itemID === attachmentId) return candidate;
        }
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}

/**
 * Resolves the actual PDF.js viewer `Window` for a Zotero 7–10 `ReaderInstance`.
 */
export function getReaderPdfViewerWindow(
  reader: ZoteroReaderCompat | null | undefined,
): ReaderWindowWithPdfJs | null {
  if (!reader) return null;

  const candidates: Array<ReaderWindowWithPdfJs | undefined> = [
    reader._internalReader?._primaryView?._iframeWindow,
    reader._primaryView?._iframeWindow,
    reader._iframeWindow,
  ];

  // 1. Prefer the window that explicitly exposes PDFViewerApplication
  for (const cand of candidates) {
    if (cand && readPdfAppFromWindow(cand)) {
      return cand;
    }
  }

  // 2. Search nested <iframe> inside reader._iframeWindow (Zotero 7/8 React reader shell)
  try {
    const outerDoc = reader._iframeWindow?.document;
    if (outerDoc) {
      const frames = outerDoc.querySelectorAll("iframe");
      for (let i = 0; i < frames.length; i += 1) {
        const cw = frames[i]?.contentWindow as ReaderWindowWithPdfJs | null | undefined;
        if (cw && readPdfAppFromWindow(cw)) {
          return cw;
        }
      }
      // Fallback: iframe containing rendered `.page[data-page-number]` elements
      for (let i = 0; i < frames.length; i += 1) {
        const cw = frames[i]?.contentWindow as ReaderWindowWithPdfJs | null | undefined;
        if (cw?.document?.querySelector?.(".page[data-page-number], .textLayer")) {
          return cw;
        }
      }
    }
  } catch {
    // Non-fatal
  }

  // 3. Fallback to first available view window
  for (const cand of candidates) {
    if (cand?.document) return cand;
  }
  return null;
}

/**
 * Returns the live PDF.js `PDFViewerApplication` instance for an open Zotero reader.
 */
export function getReaderPdfViewerApp(
  reader: ZoteroReaderCompat | null | undefined,
): PdfViewerApplicationLike | null {
  const viewerWin = getReaderPdfViewerWindow(reader);
  return readPdfAppFromWindow(viewerWin);
}

/**
 * Returns the live PDF.js `PDFDocumentProxy` (`getPage`, `numPages`) for an open Zotero reader.
 */
export function getReaderPdfDocument(
  reader: ZoteroReaderCompat | null | undefined,
): PdfJsDocumentProxyLike | null {
  const app = getReaderPdfViewerApp(reader);
  if (!app) return null;
  const doc = app.pdfDocument ?? app.pdfViewer?.pdfDocument ?? null;
  return doc && typeof doc.getPage === "function" ? doc : null;
}

/**
 * Resolves the 1-based current page number and total page count from any Zotero 7–10 reader.
 */
export function getReaderPageInfo(
  reader: ZoteroReaderCompat | null | undefined,
): { currentPage: number | null; totalPages: number | null } {
  if (!reader) return { currentPage: null, totalPages: null };

  const app = getReaderPdfViewerApp(reader);
  const statePageIdx =
    reader._internalReader?._state?.primaryViewStats?.pageIndex ??
    reader._internalReader?._state?.primaryViewState?.pageIndex ??
    reader._state?.primaryViewStats?.pageIndex ??
    reader._state?.primaryViewState?.pageIndex ??
    reader._primaryViewState?.pageIndex;

  const currentPage =
    typeof app?.page === "number" && app.page > 0
      ? app.page
      : typeof statePageIdx === "number" && statePageIdx >= 0
        ? statePageIdx + 1
        : null;

  const docPages = app?.pdfDocument?.numPages ?? app?.pdfViewer?.pdfDocument?.numPages;
  const statsPages =
    reader._internalReader?._state?.primaryViewStats?.pagesCount ??
    reader._state?.primaryViewStats?.pagesCount;
  const totalPages =
    typeof app?.pagesCount === "number" && app.pagesCount > 0
      ? app.pagesCount
      : typeof docPages === "number" && docPages > 0
        ? docPages
        : typeof statsPages === "number" && statsPages > 0
          ? statsPages
          : null;

  return { currentPage, totalPages };
}

/**
 * Classifies an open Zotero reader / attachment into `"pdf"`, `"epub"`, or `"snapshot"` (FR-12.3).
 */
export function getReaderDocumentType(
  reader: ZoteroReaderCompat | null | undefined,
  attachment?: Zotero.Item | null,
): ReaderDocumentType {
  const rawType = String(reader?.type ?? reader?._internalReader?.type ?? "")
    .trim()
    .toLowerCase();
  if (rawType === "epub") return "epub";
  if (rawType === "snapshot" || rawType === "html") return "snapshot";
  if (rawType === "pdf") return "pdf";

  const mime = String(attachment?.attachmentContentType ?? "").toLowerCase();
  if (mime.includes("epub")) return "epub";
  if (mime.includes("html") || mime.includes("xhtml")) return "snapshot";
  if (attachment?.isPDFAttachment?.() || mime === "application/pdf") return "pdf";

  if (reader && getReaderPdfViewerApp(reader)) {
    return "pdf";
  }
  return "pdf";
}

/**
 * Collects all readable content document `Window`s inside a Zotero PDF, EPUB, or HTML Snapshot
 * reader tab (walking nested iframes safely across Zotero 7–10 reader shells).
 */
export function getReaderContentWindows(
  reader: ZoteroReaderCompat | null | undefined,
): Window[] {
  if (!reader) return [];
  const results: Window[] = [];
  const visited = new Set<Window>();

  const collect = (win: Window | null | undefined, depth: number) => {
    if (!win || visited.has(win) || depth > 3) return;
    visited.add(win);

    try {
      const doc = win.document;
      if (!doc) return;

      // Inspect nested iframes first (EPUB chapters & HTML snapshots typically live inside child iframes)
      const frames = doc.querySelectorAll("iframe");
      let foundNestedContent = false;
      for (let i = 0; i < frames.length; i += 1) {
        const frame = frames[i];
        const cw = frame?.contentWindow;
        if (!cw || visited.has(cw)) continue;
        try {
          const textLen = (cw.document?.body?.textContent ?? "").trim().length;
          if (textLen >= 30 || cw.document?.querySelector?.(".textLayer, article, main, p")) {
            foundNestedContent = true;
            collect(cw, depth + 1);
          }
        } catch {
          // Cross-origin or inaccessible iframe
        }
      }

      if (!foundNestedContent) {
        const bodyTextLen = (doc.body?.textContent ?? "").trim().length;
        if (bodyTextLen >= 20) {
          results.push(win);
        }
      }
    } catch {
      // Ignore Xray/DOM access errors
    }
  };

  const roots: Array<Window | undefined> = [
    reader._internalReader?._primaryView?._iframeWindow,
    reader._primaryView?._iframeWindow,
    reader._iframeWindow,
  ];
  for (const root of roots) {
    if (root) {
      collect(root, 0);
      if (results.length > 0) break;
    }
  }
  return results;
}

function detectVisibleHeadingInWindows(windows: Window[]): string | null {
  for (const win of windows) {
    try {
      const doc = win.document;
      if (!doc) continue;
      const headings = doc.querySelectorAll<HTMLElement>("h1, h2, h3, h4");
      let bestText: string | null = null;
      let bestTop = -Infinity;
      const viewH = win.innerHeight || 900;
      for (let i = 0; i < headings.length; i += 1) {
        const h = headings[i]!;
        const txt = (h.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!txt || txt.length > 140) continue;
        const rect = h.getBoundingClientRect();
        if (rect.top <= viewH * 0.65 && rect.top >= bestTop) {
          bestTop = rect.top;
          bestText = txt;
        }
      }
      if (bestText) return bestText;
      if (headings[0]?.textContent?.trim()) {
        return headings[0].textContent.replace(/\s+/g, " ").trim().slice(0, 120);
      }
    } catch {
      // Ignore
    }
  }
  return null;
}

/**
 * Resolves unified format, page/section progress, heading label, and optional EPUB CFI
 * across PDF, EPUB, and HTML Web Snapshot Zotero readers (FR-12.3).
 */
export function getReaderLocationInfo(
  reader: ZoteroReaderCompat | null | undefined,
  attachment?: Zotero.Item | null,
): {
  readerType: ReaderDocumentType;
  currentPage: number | null;
  totalPages: number | null;
  sectionLabel: string | null;
  locationCfi: string | null;
} {
  const readerType = getReaderDocumentType(reader, attachment);
  const { currentPage, totalPages } = getReaderPageInfo(reader);

  if (!reader || readerType === "pdf") {
    return {
      readerType,
      currentPage,
      totalPages,
      sectionLabel: null,
      locationCfi: null,
    };
  }

  const stats =
    reader._internalReader?._state?.primaryViewStats ?? reader._state?.primaryViewStats;
  const viewState =
    reader._internalReader?._state?.primaryViewState ??
    reader._state?.primaryViewState ??
    reader._primaryViewState;

  const locationCfi =
    (typeof viewState?.cfi === "string" && viewState.cfi.trim()) ||
    (typeof stats?.cfi === "string" && stats.cfi.trim()) ||
    null;

  const contentWins = getReaderContentWindows(reader);
  const domHeading = detectVisibleHeadingInWindows(contentWins);
  const rawLabel =
    (typeof stats?.sectionTitle === "string" && stats.sectionTitle.trim()) ||
    (typeof stats?.title === "string" && stats.title.trim()) ||
    domHeading ||
    (typeof stats?.pageLabel === "string" && stats.pageLabel.trim()) ||
    (typeof viewState?.pageLabel === "string" && viewState.pageLabel.trim()) ||
    null;

  const sectionIdx =
    typeof stats?.sectionIndex === "number"
      ? stats.sectionIndex
      : typeof viewState?.sectionIndex === "number"
        ? viewState.sectionIndex
        : null;
  const sectionsCount = typeof stats?.sectionsCount === "number" ? stats.sectionsCount : null;

  return {
    readerType,
    currentPage: currentPage ?? (sectionIdx !== null && sectionIdx >= 0 ? sectionIdx + 1 : null),
    totalPages: totalPages ?? (sectionsCount && sectionsCount > 0 ? sectionsCount : null),
    sectionLabel: rawLabel ? rawLabel.slice(0, 80) : null,
    locationCfi,
  };
}

/**
 * Synchronously extracts visible viewport text from an open EPUB or HTML Web Snapshot reader (FR-12.3).
 */
export function extractReaderVisibleNonPdfPassage(
  reader: ZoteroReaderCompat | null | undefined,
): string | null {
  const contentWins = getReaderContentWindows(reader);
  if (contentWins.length === 0) return null;

  const visibleParts: string[] = [];
  const fallbackParts: string[] = [];
  let visibleChars = 0;
  let fallbackChars = 0;

  for (const win of contentWins) {
    try {
      const doc = win.document;
      if (!doc?.body) continue;
      const viewHeight = win.innerHeight || 900;
      const blocks = doc.body.querySelectorAll<HTMLElement>(
        "h1, h2, h3, h4, h5, p, li, blockquote, pre, td, th, figcaption",
      );
      for (let i = 0; i < blocks.length; i += 1) {
        const el = blocks[i]!;
        if (el.closest("nav, script, style, noscript, .prism-citation-flash-layer")) continue;
        const txt = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        if (txt.length < 3) continue;

        if (fallbackChars < 6500) {
          fallbackParts.push(txt);
          fallbackChars += txt.length + 1;
        }
        const rect = el.getBoundingClientRect();
        if (rect.height > 0 && rect.bottom >= 0 && rect.top <= viewHeight) {
          visibleParts.push(txt);
          visibleChars += txt.length + 1;
          if (visibleChars >= 6500) break;
        }
      }
      if (visibleChars >= 6500) break;
    } catch {
      // Ignore inaccessible frame
    }
  }

  const chosen = visibleParts.length >= 2 ? visibleParts : fallbackParts;
  const joined = chosen.join("\n\n").trim();
  return joined.length >= 20 ? joined.slice(0, 6500) : null;
}

/**
 * Extracts structured, section-indexed text pages from an open EPUB or Web Snapshot reader DOM (FR-12.3).
 */
export function extractReaderDomDocumentPages(
  reader: ZoteroReaderCompat | null | undefined,
): ExtractedHtmlSectionPage[] {
  const contentWins = getReaderContentWindows(reader);
  if (contentWins.length === 0) return [];

  const chunks: string[] = [];
  for (const win of contentWins) {
    try {
      const html = win.document?.body?.innerHTML ?? "";
      if (!html.trim()) continue;
      const { text } = extractReadableTextFromHtml(html);
      if (text.trim().length >= 20) {
        chunks.push(text.trim());
      }
    } catch {
      // Ignore frame read errors
    }
  }

  if (chunks.length === 0) return [];
  return splitReadableTextIntoSectionPages(chunks.join("\n\n"));
}

function normalizeSearchableText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\u2010-\u2015-]\s+/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Navigates to a cited passage inside an open EPUB or HTML Web Snapshot reader by locating
 * the matching DOM text range, scrolling it smoothly into view, and flashing a highlight (FR-12.3).
 */
export function findAndFlashDomQuoteInReader(
  reader: ZoteroReaderCompat | null | undefined,
  quoteSnippet: string,
  toastLabel?: string,
): boolean {
  const contentWins = getReaderContentWindows(reader);
  if (contentWins.length === 0) return false;

  const cleanQuote = quoteSnippet.trim();
  const normQuote = normalizeSearchableText(cleanQuote);
  const queryTokens = normQuote.split(" ").filter((t) => t.length >= 3);

  for (const win of contentWins) {
    try {
      const doc = win.document;
      if (!doc?.body) continue;

      let bestEl: HTMLElement | null = null;
      let bestScore = 0;

      const blocks = doc.body.querySelectorAll<HTMLElement>(
        "p, li, blockquote, h1, h2, h3, h4, td, pre, section, div",
      );
      for (let i = 0; i < blocks.length; i += 1) {
        const el = blocks[i]!;
        if (el.querySelector("p, li, blockquote") && el.tagName !== "P") continue;
        const txt = (el.textContent ?? "").trim();
        if (txt.length < 10) continue;
        const normEl = normalizeSearchableText(txt);
        if (!normEl) continue;

        if (normQuote.length >= 10 && normEl.includes(normQuote.slice(0, 60))) {
          bestEl = el;
          bestScore = 100;
          break;
        }

        if (queryTokens.length >= 2) {
          let hits = 0;
          for (const tok of queryTokens) {
            if (normEl.includes(tok)) hits += 1;
          }
          const score = hits / queryTokens.length;
          if (score > bestScore && hits >= Math.min(3, queryTokens.length)) {
            bestScore = score;
            bestEl = el;
          }
        }
      }

      if (bestEl && bestScore >= 0.45) {
        try {
          bestEl.scrollIntoView(
            cloneIntoWindow(
              { behavior: "smooth", block: "center", inline: "nearest" },
              win,
            ) as ScrollIntoViewOptions,
          );
        } catch {
          try {
            const rect = bestEl.getBoundingClientRect();
            const targetTop = Math.max(
              0,
              Math.round(win.scrollY + rect.top + rect.height / 2 - win.innerHeight / 2),
            );
            win.scrollTo(0, targetTop);
          } catch {
            // Non-fatal scroll fallback
          }
        }

        // Flash subtle temporary highlight directly on the matched DOM element
        const prevBg = bestEl.style.backgroundColor;
        const prevTransition = bestEl.style.transition;
        const prevOutline = bestEl.style.outline;
        const prevRadius = bestEl.style.borderRadius;

        bestEl.style.transition = "background-color 280ms ease, outline-color 280ms ease";
        bestEl.style.backgroundColor = "rgba(250, 185, 25, 0.34)";
        bestEl.style.outline = "2px solid rgba(245, 158, 11, 0.85)";
        bestEl.style.borderRadius = "4px";

        let toastEl: HTMLDivElement | null = null;
        if (toastLabel) {
          toastEl = doc.createElement("div");
          toastEl.textContent = toastLabel;
          toastEl.style.cssText =
            "position:fixed;top:12px;right:14px;z-index:2147483647;padding:4px 10px;" +
            "border-radius:999px;background:rgba(64,114,229,0.94);color:#fff;" +
            "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;" +
            "font-size:11px;font-weight:600;box-shadow:0 4px 12px rgba(0,0,0,0.2);pointer-events:none;";
          doc.body.appendChild(toastEl);
        }

        const matchedEl = bestEl;
        win.setTimeout(() => {
          matchedEl.style.backgroundColor = prevBg;
          matchedEl.style.outline = prevOutline;
          matchedEl.style.borderRadius = prevRadius;
          matchedEl.style.transition = prevTransition;
          toastEl?.remove();
        }, 3200);

        return true;
      }
    } catch {
      // Try next window
    }
  }
  return false;
}

type ZoteroReaderPopupAnnotationCompat = {
  annotation?: { id?: string | number; key?: string };
};

type ZoteroReaderSelectedStateCompat = ZoteroReaderCompat & {
  _state?: {
    selectedAnnotationIDs?: Array<string | number>;
    primaryViewState?: { selectedAnnotationIDs?: Array<string | number> };
    sidebarViewState?: { selectedAnnotationIDs?: Array<string | number> };
    selectionPopup?: ZoteroReaderPopupAnnotationCompat;
    annotationPopup?: ZoteroReaderPopupAnnotationCompat;
  };
  _primaryView?: {
    _selectedAnnotationIDs?: Array<string | number>;
  };
  _internalReader?: {
    _state?: {
      selectedAnnotationIDs?: Array<string | number>;
      primaryViewState?: { selectedAnnotationIDs?: Array<string | number> };
      sidebarViewState?: { selectedAnnotationIDs?: Array<string | number> };
      selectionPopup?: ZoteroReaderPopupAnnotationCompat;
      annotationPopup?: ZoteroReaderPopupAnnotationCompat;
    };
    _primaryView?: {
      _selectedAnnotationIDs?: Array<string | number>;
    };
    _sidebarView?: {
      _selectedAnnotationIDs?: Array<string | number>;
    };
  };
};

function normalizeSelectedAnnotationType(
  rawType: unknown,
): SelectedAnnotationSnapshot["annotationType"] {
  const lower = String(rawType ?? "").trim().toLowerCase();
  if (
    lower === "highlight" ||
    lower === "underline" ||
    lower === "note" ||
    lower === "image" ||
    lower === "ink" ||
    lower === "text"
  ) {
    return lower;
  }
  return "other";
}

function parseAnnotationPositionSafe(rawPos: unknown): {
  pageIndex?: number;
  rects?: number[][];
} {
  try {
    const parsed =
      typeof rawPos === "string" && rawPos.trim()
        ? (JSON.parse(rawPos) as { pageIndex?: unknown; rects?: unknown })
        : rawPos && typeof rawPos === "object"
          ? (rawPos as { pageIndex?: unknown; rects?: unknown })
          : null;
    if (!parsed) return {};
    const pageIndex =
      typeof parsed.pageIndex === "number" && Number.isFinite(parsed.pageIndex)
        ? Math.max(0, Math.floor(parsed.pageIndex))
        : undefined;
    const rects: number[][] | undefined = Array.isArray(parsed.rects)
      ? parsed.rects
          .filter((r): r is number[] => Array.isArray(r) && r.length >= 4 && r.every((n) => typeof n === "number" && Number.isFinite(n)))
          .map((r) => [r[0]!, r[1]!, r[2]!, r[3]!])
      : undefined;
    return {
      ...(typeof pageIndex === "number" ? { pageIndex } : {}),
      ...(rects && rects.length > 0 ? { rects } : {}),
    };
  } catch {
    return {};
  }
}

/**
 * Inspects Zotero 7–10 PDF Reader's currently selected annotation(s) (in the PDF canvas or
 * left annotations sidebar) synchronously without forcing layout reflows (`FR-49.2`).
 */
export function getReaderSelectedAnnotations(
  win: Window | null | undefined,
  readerOverride?: ZoteroReaderCompat | null,
  attachmentOverride?: Zotero.Item | null,
): SelectedAnnotationSnapshot[] {
  if (typeof Zotero === "undefined") return [];
  try {
    let reader = readerOverride ?? null;
    if (!reader && win) {
      const zWin = win as Window & {
        Zotero_Tabs?: { selectedID?: string; _tabs?: Array<{ id: string; type?: string }> };
      };
      const tabId = zWin.Zotero_Tabs?.selectedID;
      const activeTab = zWin.Zotero_Tabs?._tabs?.find((t) => t.id === tabId);
      if (tabId && activeTab?.type === "reader") {
        reader = (Zotero.Reader.getByTabID(tabId) as ZoteroReaderCompat | undefined) ?? null;
      }
    }
    if (!reader) return [];

    const rCompat = reader as ZoteroReaderSelectedStateCompat;
    const selectedKeys = new Set<string>();
    const selectedIds = new Set<number>();

    const collectRawIds = (arr: unknown) => {
      if (!arr || typeof (arr as { length?: unknown }).length !== "number") return;
      const list = arr as ArrayLike<unknown>;
      const cap = Math.min(list.length, 60);
      for (let i = 0; i < cap; i += 1) {
        const entry = list[i];
        if (typeof entry === "number" && Number.isFinite(entry)) {
          selectedIds.add(entry);
        } else if (typeof entry === "string" && entry.trim()) {
          selectedKeys.add(entry.trim());
        }
      }
    };

    try {
      collectRawIds(rCompat._internalReader?._state?.selectedAnnotationIDs);
      collectRawIds(rCompat._internalReader?._state?.primaryViewState?.selectedAnnotationIDs);
      collectRawIds(rCompat._internalReader?._state?.sidebarViewState?.selectedAnnotationIDs);
      collectRawIds(rCompat._internalReader?._primaryView?._selectedAnnotationIDs);
      collectRawIds(rCompat._internalReader?._sidebarView?._selectedAnnotationIDs);
      collectRawIds(rCompat._state?.selectedAnnotationIDs);
      collectRawIds(rCompat._state?.primaryViewState?.selectedAnnotationIDs);
      collectRawIds(rCompat._state?.sidebarViewState?.selectedAnnotationIDs);
      collectRawIds(rCompat._primaryView?._selectedAnnotationIDs);

      // Also capture a highlight clicked directly on the PDF canvas (annotation popup open)
      const popupAnns = [
        rCompat._internalReader?._state?.selectionPopup?.annotation,
        rCompat._internalReader?._state?.annotationPopup?.annotation,
        rCompat._state?.selectionPopup?.annotation,
        rCompat._state?.annotationPopup?.annotation,
      ];
      for (const pAnn of popupAnns) {
        if (!pAnn) continue;
        if (typeof pAnn.key === "string" && pAnn.key.trim()) selectedKeys.add(pAnn.key.trim());
        else if (typeof pAnn.id === "string" && pAnn.id.trim()) selectedKeys.add(pAnn.id.trim());
        else if (typeof pAnn.id === "number" && Number.isFinite(pAnn.id)) selectedIds.add(pAnn.id);
      }
    } catch {
      // Non-fatal Xray state read
    }

    // Secondary DOM fallback: Zotero Reader left annotations sidebar selected rows
    if (selectedKeys.size === 0 && selectedIds.size === 0) {
      const candidateDocs = [rCompat._iframeWindow?.document, rCompat._window?.document];
      for (const shellDoc of candidateDocs) {
        if (!shellDoc) continue;
        try {
          const selectedEls = shellDoc.querySelectorAll<HTMLElement>(
            ".annotation.selected[data-annotation-key], .annotation.selected[data-sidebar-annotation-id], .sidebar-annotations-view .annotation.selected[data-annotation-key], [data-annotation-key][aria-selected='true']",
          );
          for (let i = 0; i < Math.min(selectedEls.length, 40); i += 1) {
            const el = selectedEls[i]!;
            const key =
              el.getAttribute("data-annotation-key") ||
              el.getAttribute("data-sidebar-annotation-id") ||
              "";
            if (key.trim()) selectedKeys.add(key.trim());
          }
          if (selectedKeys.size > 0) break;
        } catch {
          // Non-fatal DOM fallback
        }
      }
    }

    if (selectedKeys.size === 0 && selectedIds.size === 0) {
      return [];
    }

    let attachment = attachmentOverride ?? null;
    if (!attachment && typeof reader.itemID === "number") {
      const rawAtt = Zotero.Items.get(reader.itemID);
      if (rawAtt && !rawAtt.deleted) {
        attachment = rawAtt;
      }
    }
    if (!attachment) return [];

    const parentItemKey =
      attachment.parentItem && !attachment.parentItem.deleted && attachment.parentItem.isRegularItem?.()
        ? attachment.parentItem.key
        : attachment.key;

    const getAnnotationsFn = (attachment as Zotero.Item & { getAnnotations?: () => Zotero.Item[] })
      .getAnnotations;
    const rawAnnotations =
      typeof getAnnotationsFn === "function" ? (getAnnotationsFn.call(attachment) ?? []) : [];

    const matched: Zotero.Item[] = [];
    const seen = new Set<string>();
    for (const ann of rawAnnotations) {
      if (!ann || ann.deleted) continue;
      if (selectedKeys.has(ann.key) || selectedIds.has(ann.id)) {
        if (!seen.has(ann.key)) {
          seen.add(ann.key);
          matched.push(ann);
        }
      }
    }

    // Fallback direct lookup by key/id if getAnnotations() didn't include a freshly created annotation
    if (matched.length === 0) {
      const libId = attachment.libraryID ?? Zotero.Libraries.userLibraryID;
      for (const key of selectedKeys) {
        if (seen.has(key)) continue;
        const ann = Zotero.Items.getByLibraryAndKey?.(libId, key);
        if (ann && !ann.deleted && ann.isAnnotation?.()) {
          seen.add(ann.key);
          matched.push(ann);
        }
      }
      for (const id of selectedIds) {
        const ann = Zotero.Items.get(id);
        if (ann && !ann.deleted && ann.isAnnotation?.() && !seen.has(ann.key)) {
          seen.add(ann.key);
          matched.push(ann);
        }
      }
    }

    matched.sort((a, b) =>
      String(a.annotationSortIndex ?? "").localeCompare(String(b.annotationSortIndex ?? "")),
    );

    const out: SelectedAnnotationSnapshot[] = [];
    for (const ann of matched.slice(0, 30)) {
      const rawPos = (ann as unknown as { annotationPosition?: unknown }).annotationPosition;
      const pos = parseAnnotationPositionSafe(rawPos);
      const rawPageLabel = String(ann.annotationPageLabel ?? "").trim();
      const parsedLabelNum = /^\d+$/.test(rawPageLabel) ? Number(rawPageLabel) : undefined;
      const pageNumber =
        typeof pos.pageIndex === "number"
          ? pos.pageIndex + 1
          : parsedLabelNum && parsedLabelNum > 0
            ? parsedLabelNum
            : undefined;
      const annType = normalizeSelectedAnnotationType(
        (ann as unknown as { annotationType?: unknown }).annotationType,
      );
      const text = String(ann.annotationText ?? "").trim();
      const comment = String(ann.annotationComment ?? "").trim();
      const color = String(ann.annotationColor ?? "").trim();

      out.push({
        annotationKey: ann.key,
        annotationType: annType,
        text,
        ...(comment ? { comment } : {}),
        ...(color ? { color } : {}),
        ...(rawPageLabel ? { pageLabel: rawPageLabel } : {}),
        ...(typeof pos.pageIndex === "number" ? { pageIndex: pos.pageIndex } : {}),
        ...(typeof pageNumber === "number" ? { pageNumber } : {}),
        ...(pos.rects && pos.rects.length > 0 ? { rects: pos.rects } : {}),
        itemKey: parentItemKey,
        attachmentKey: attachment.key,
      });
    }
    return out;
  } catch {
    return [];
  }
}
