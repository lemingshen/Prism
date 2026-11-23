/**
 * Cross-version Zotero 7–10 PDF Reader DOM & PDF.js accessor helpers.
 *
 * In Zotero 7.0+, Zotero's built-in reader wraps the PDF.js viewer inside a React shell:
 *   `reader._internalReader._primaryView._iframeWindow` (with Xray `.wrappedJSObject` in privileged scope)
 * rather than directly on `reader._iframeWindow`.
 * All reader features (text extraction, AI PDF annotations, click-to-jump highlights,
 * reading context detection, and area-crop capture) share these resilient helpers.
 */

export interface PdfJsTextItemRaw {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
  width?: number;
  height?: number;
}

export interface PdfJsPageProxyLike {
  getViewport: (opts: { scale: number }) => { width: number; height: number };
  getTextContent: () => Promise<{ items?: PdfJsTextItemRaw[] }>;
}

export interface PdfJsDocumentProxyLike {
  numPages?: number;
  getPage?: (pageNum: number) => Promise<PdfJsPageProxyLike>;
}

export interface PdfJsPageViewLike {
  canvas?: HTMLCanvasElement;
  viewport?: {
    width: number;
    height: number;
    convertToViewportRectangle?: (rect: number[]) => number[];
  };
}

export interface PdfViewerApplicationLike {
  page?: number;
  pagesCount?: number;
  pdfDocument?: PdfJsDocumentProxyLike;
  pdfViewer?: {
    pdfDocument?: PdfJsDocumentProxyLike;
    _pages?: PdfJsPageViewLike[];
  };
}

export interface ReaderWindowWithPdfJs extends Window {
  wrappedJSObject?: Window & {
    PDFViewerApplication?: PdfViewerApplicationLike;
  };
  PDFViewerApplication?: PdfViewerApplicationLike;
}

export interface ZoteroReaderCompat {
  itemID?: number;
  tabID?: string;
  _initPromise?: Promise<unknown>;
  _iframeWindow?: ReaderWindowWithPdfJs;
  _primaryViewState?: { pageIndex?: number };
  _state?: {
    primaryViewState?: { pageIndex?: number };
    primaryViewStats?: { pageIndex?: number; pagesCount?: number };
  };
  _primaryView?: {
    initializedPromise?: Promise<unknown>;
    _iframeWindow?: ReaderWindowWithPdfJs;
  };
  _internalReader?: {
    _state?: {
      primaryViewState?: { pageIndex?: number };
      primaryViewStats?: { pageIndex?: number; pagesCount?: number };
    };
    _primaryView?: {
      initializedPromise?: Promise<unknown>;
      _iframeWindow?: ReaderWindowWithPdfJs;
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
