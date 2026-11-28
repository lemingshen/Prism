/**
 * Click-to-Jump & Sentence-Level Flash Highlight controller for Zotero PDF/EPUB Reader (FR-4.3).
 * Opens or focuses the cited paper at the exact page/position, maps `rects` or `quoteSnippet`
 * against live PDF.js viewports & `.textLayer` spans, scrolls smoothly to the supporting sentence,
 * and flashes an animated temporary highlight overlay directly over the matched bounding boxes.
 */

import {
  computeCenteredScrollTarget,
  matchQuoteToTextSpans,
  mergeLineRects,
  type RectBox,
  type TextLayerSpan,
} from "../core/pdfHighlightMatch";
import type { CitationAnchor } from "../core/types";
import { logger } from "./logger";
import {
  cloneIntoWindow,
  findAndFlashDomQuoteInReader,
  findReaderForAttachment,
  getReaderContentWindows,
  getReaderDocumentType,
  getReaderPdfViewerApp,
  getReaderPdfViewerWindow,
  readPdfPageDimensions,
  type PdfJsPageViewLike,
  type ZoteroReaderCompat,
} from "./readerAccess";

const FLASH_STYLE_ID = "prism-citation-flash-style";
const FLASH_LAYER_CLASS = "prism-citation-flash-layer";

/** Monotonic token so a newer citation click supersedes any pending post-navigation re-center. */
let activeJumpSeq = 0;

function sleep(win: Window, ms: number): Promise<void> {
  return new Promise((resolve) => {
    win.setTimeout(resolve, ms);
  });
}

function parseHexToRgb(hex: string | undefined): [number, number, number] | null {
  if (!hex) return null;
  const m = hex.trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return null;
  const raw = m[1]!;
  return [
    Number.parseInt(raw.slice(0, 2), 16),
    Number.parseInt(raw.slice(2, 4), 16),
    Number.parseInt(raw.slice(4, 6), 16),
  ];
}

function ensureFlashHighlightStyles(doc: Document): void {
  if (doc.getElementById(FLASH_STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = FLASH_STYLE_ID;
  style.textContent = `
    .${FLASH_LAYER_CLASS} {
      position: absolute;
      inset: 0;
      pointer-events: none;
      z-index: 40;
      overflow: visible;
    }
    .prism-citation-flash-rect {
      position: absolute;
      border-radius: 3px;
      background: rgba(250, 185, 25, 0.42);
      box-shadow: 0 0 0 1.5px rgba(245, 158, 11, 0.92), 0 0 14px rgba(250, 185, 25, 0.52);
      animation: prism-cite-flash 3.8s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    .prism-citation-page-flash-frame {
      position: absolute;
      inset: 3px;
      border-radius: 4px;
      border: 2.5px solid rgba(245, 158, 11, 0.85);
      box-shadow: inset 0 0 22px rgba(250, 185, 25, 0.24);
      animation: prism-cite-flash 3.2s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    .prism-citation-page-toast {
      position: absolute;
      top: 10px;
      right: 12px;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(64, 114, 229, 0.92);
      color: #ffffff;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 11px;
      font-weight: 600;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
      animation: prism-cite-toast-fade 3.2s ease forwards;
    }
    @keyframes prism-cite-flash {
      0% { opacity: 0; transform: scale(1.02); }
      10% { opacity: 1; transform: scale(1); }
      20% { opacity: 0.35; }
      32% { opacity: 1; transform: scale(1.01); }
      44% { opacity: 0.88; transform: scale(1); }
      74% { opacity: 0.78; }
      100% { opacity: 0; }
    }
    @keyframes prism-cite-toast-fade {
      0% { opacity: 0; transform: translateY(-4px); }
      10% { opacity: 1; transform: translateY(0); }
      76% { opacity: 0.92; }
      100% { opacity: 0; }
    }
  `;
  (doc.head ?? doc.documentElement).appendChild(style);
}

function findLiveReaderByAttachmentId(win: Window, attachmentId: number): ZoteroReaderCompat | null {
  try {
    const readerApi = Zotero.Reader as unknown as {
      _readers?: ZoteroReaderCompat[];
    };
    const readers = readerApi?._readers ?? [];
    for (const r of readers) {
      if (r?.itemID === attachmentId && !r._isTabClosed) {
        return r;
      }
    }
  } catch {
    // Non-fatal
  }
  const fallback = findReaderForAttachment(win, attachmentId);
  return fallback && !fallback._isTabClosed ? fallback : fallback;
}

function pickAttachmentFromItem(item: Zotero.Item): Zotero.Item | null {
  if (!item || item.deleted) return null;
  if (item.isAttachment?.()) {
    return item;
  }
  const attachmentIds = item.getAttachments?.() ?? [];
  let fallbackEpub: Zotero.Item | null = null;
  for (const id of attachmentIds) {
    const att = Zotero.Items.get(id);
    if (!att || att.deleted) continue;
    const mime = String(att.attachmentContentType ?? "").toLowerCase();
    if (att.isPDFAttachment?.() || mime === "application/pdf") {
      return att;
    }
    if (!fallbackEpub && (mime.includes("epub") || mime.includes("html"))) {
      fallbackEpub = att;
    }
  }
  return fallbackEpub;
}

async function resolveAttachmentForCitation(citation: CitationAnchor): Promise<Zotero.Item | null> {
  const candidateKeys = [citation.attachmentKey, citation.itemKey].filter(
    (k): k is string => Boolean(k && k.trim()),
  );
  if (candidateKeys.length === 0) return null;

  // Build ordered candidate libraries: explicit libraryID -> user library -> all other Zotero libraries (Group Libraries)
  const libraryIds: number[] = [];
  const pushLib = (id: unknown) => {
    if (typeof id === "number" && Number.isInteger(id) && id > 0 && !libraryIds.includes(id)) {
      libraryIds.push(id);
    }
  };
  pushLib(citation.libraryID);
  try {
    pushLib(Zotero.Libraries.userLibraryID);
  } catch {
    // Non-fatal
  }
  try {
    const libsApi = Zotero.Libraries as unknown as {
      getAll?: () => Array<{ libraryID?: number; id?: number }>;
    };
    for (const lib of libsApi?.getAll?.() ?? []) {
      pushLib(lib?.libraryID ?? lib?.id);
    }
  } catch {
    // Non-fatal
  }

  for (const libraryId of libraryIds) {
    for (const key of candidateKeys) {
      try {
        const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryId, key);
        const resolved = item ? pickAttachmentFromItem(item) : null;
        if (resolved) return resolved;
      } catch {
        // Try next key/library
      }
    }
  }

  // Last resort: check currently open Zotero Reader tabs directly by key (covers unloaded/group libraries)
  try {
    const readerApi = Zotero.Reader as unknown as { _readers?: ZoteroReaderCompat[] };
    for (const r of readerApi?._readers ?? []) {
      if (!r || r._isTabClosed || typeof r.itemID !== "number") continue;
      const att = Zotero.Items.get(r.itemID);
      if (!att || att.deleted) continue;
      if (
        (citation.attachmentKey && att.key === citation.attachmentKey) ||
        (citation.itemKey && (att.key === citation.itemKey || att.parentKey === citation.itemKey))
      ) {
        return att;
      }
    }
  } catch {
    // Non-fatal
  }

  return null;
}

/**
 * Projects PDF user-space rects (`[[x1, y1, x2, y2], ...]`, origin bottom-left) into
 * CSS pixel boxes relative to `pageEl`'s top-left corner for direct flash-highlight rendering.
 */
export function projectPdfRectsToViewportBoxes(
  pdfRects: ReadonlyArray<readonly [number, number, number, number]>,
  pageRect: { width: number; height: number },
  viewBox: readonly [number, number, number, number],
  viewport?: PdfJsPageViewLike["viewport"] | null,
  viewerWin?: Window | null,
): RectBox[] {
  if (pdfRects.length === 0 || pageRect.width < 10 || pageRect.height < 10) {
    return [];
  }
  const [vx0, vy0, vx1, vy1] = viewBox;
  const pageW = vx1 - vx0;
  const pageH = vy1 - vy0;
  const hasViewportConvert = Boolean(
    viewport && typeof viewport.convertToViewportRectangle === "function",
  );
  const rawBoxes: RectBox[] = [];

  for (const rect of pdfRects) {
    const x1 = Number(rect[0]);
    const y1 = Number(rect[1]);
    const x2 = Number(rect[2]);
    const y2 = Number(rect[3]);
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
      continue;
    }

    let box: RectBox | null = null;
    if (hasViewportConvert && viewport?.convertToViewportRectangle) {
      try {
        const vr = viewport.convertToViewportRectangle(cloneIntoWindow([x1, y1, x2, y2], viewerWin));
        if (vr && vr.length >= 4) {
          const rx1 = Number(vr[0]);
          const ry1 = Number(vr[1]);
          const rx2 = Number(vr[2]);
          const ry2 = Number(vr[3]);
          if (
            Number.isFinite(rx1) &&
            Number.isFinite(ry1) &&
            Number.isFinite(rx2) &&
            Number.isFinite(ry2)
          ) {
            const left = Math.min(rx1, rx2);
            const top = Math.min(ry1, ry2);
            const width = Math.abs(rx2 - rx1);
            const height = Math.abs(ry2 - ry1);
            if (width > 0.5 && height > 0.5) {
              box = { left, top, width, height };
            }
          }
        }
      } catch {
        // Fall through to linear viewBox projection
      }
    }

    if (!box && pageW > 10 && pageH > 10) {
      const left = ((Math.min(x1, x2) - vx0) / pageW) * pageRect.width;
      const right = ((Math.max(x1, x2) - vx0) / pageW) * pageRect.width;
      const top = ((vy1 - Math.max(y1, y2)) / pageH) * pageRect.height;
      const bottom = ((vy1 - Math.min(y1, y2)) / pageH) * pageRect.height;
      const width = right - left;
      const height = bottom - top;
      if (width > 0.5 && height > 0.5) {
        box = { left, top, width, height };
      }
    }

    if (box) {
      rawBoxes.push(box);
    }
  }

  return mergeLineRects(rawBoxes);
}

function collectLeafTextSpans(textLayer: HTMLElement): {
  elements: HTMLElement[];
  spans: TextLayerSpan[];
} {
  const rawNodes = textLayer.querySelectorAll<HTMLElement>("span, div");
  const elements: HTMLElement[] = [];
  const spans: TextLayerSpan[] = [];

  for (let i = 0; i < rawNodes.length; i += 1) {
    const el = rawNodes[i]!;
    if (el.children.length > 0) continue;
    const text = el.textContent ?? "";
    if (!text.trim()) continue;
    spans.push({ index: elements.length, text });
    elements.push(el);
  }
  return { elements, spans };
}

function findPdfScrollContainer(
  doc: Document,
  iframeWin: Window,
  pageEl: HTMLElement,
): HTMLElement | null {
  const viewerContainer = doc.getElementById("viewerContainer");
  if (viewerContainer && viewerContainer.clientHeight > 0) {
    return viewerContainer;
  }

  let cur: HTMLElement | null = pageEl.parentElement;
  while (cur && cur !== doc.documentElement) {
    try {
      const overflowY = iframeWin.getComputedStyle(cur)?.overflowY ?? "";
      if (
        (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
        cur.scrollHeight > cur.clientHeight + 2
      ) {
        return cur;
      }
    } catch {
      // Ignore cross-compartment style reads
    }
    cur = cur.parentElement;
  }

  return (doc.scrollingElement as HTMLElement | null) ?? null;
}

function applyContainerCenteredScroll(
  container: HTMLElement,
  iframeWin: Window,
  pageEl: HTMLElement,
  rects: ReadonlyArray<RectBox>,
  behavior: ScrollBehavior,
): ReturnType<typeof computeCenteredScrollTarget> | null {
  try {
    const containerRect = container.getBoundingClientRect();
    const pageRect = pageEl.getBoundingClientRect();
    const target = computeCenteredScrollTarget({
      containerScrollTop: container.scrollTop,
      containerScrollLeft: container.scrollLeft,
      containerClientHeight: container.clientHeight,
      containerClientWidth: container.clientWidth,
      containerScrollHeight: container.scrollHeight,
      containerScrollWidth: container.scrollWidth,
      containerTop: containerRect.top,
      containerLeft: containerRect.left,
      pageTop: pageRect.top,
      pageLeft: pageRect.left,
      rects,
    });

    const scrollOpts: Record<string, unknown> = { top: target.top, behavior };
    if (typeof target.left === "number") {
      scrollOpts.left = target.left;
    }
    if (typeof container.scrollTo === "function") {
      try {
        container.scrollTo(cloneIntoWindow(scrollOpts, iframeWin) as ScrollToOptions);
        return target;
      } catch {
        // Fall through to direct numeric assignment
      }
    }
    container.scrollTop = target.top;
    if (typeof target.left === "number") {
      container.scrollLeft = target.left;
    }
    return target;
  } catch {
    return null;
  }
}

function scrollPageTargetIntoCenter(
  hostWin: Window,
  iframeWin: Window,
  pageEl: HTMLElement,
  targetEl: HTMLElement | null,
  rects: ReadonlyArray<RectBox>,
  jumpSeq: number,
): void {
  const doc = iframeWin.document;
  const container = findPdfScrollContainer(doc, iframeWin, pageEl);

  if (container) {
    const applied = applyContainerCenteredScroll(container, iframeWin, pageEl, rects, "smooth");
    if (applied) {
      // Zotero's internal reader.navigate() occasionally finishes an async top-align scroll
      // shortly after resolving. Verify once after 220ms and re-center only if the target
      // drifted out of the middle band (and no newer citation jump superseded this one).
      if (rects.length > 0) {
        hostWin.setTimeout(() => {
          if (jumpSeq !== activeJumpSeq) return;
          try {
            if (!pageEl.isConnected || !container.isConnected) return;
            const containerRect = container.getBoundingClientRect();
            const pageRect = pageEl.getBoundingClientRect();
            const recheck = computeCenteredScrollTarget({
              containerScrollTop: container.scrollTop,
              containerScrollLeft: container.scrollLeft,
              containerClientHeight: container.clientHeight,
              containerClientWidth: container.clientWidth,
              containerScrollHeight: container.scrollHeight,
              containerScrollWidth: container.scrollWidth,
              containerTop: containerRect.top,
              containerLeft: containerRect.left,
              pageTop: pageRect.top,
              pageLeft: pageRect.left,
              rects,
            });
            const outsideMiddleBand =
              recheck.currentCenterOffsetInViewport < container.clientHeight * 0.22 ||
              recheck.currentCenterOffsetInViewport > container.clientHeight * 0.78;
            if (outsideMiddleBand && Math.abs(container.scrollTop - recheck.top) > 28) {
              applyContainerCenteredScroll(container, iframeWin, pageEl, rects, "smooth");
            }
          } catch {
            // Non-fatal if tab closed during settle delay
          }
        }, 220);
      }
      return;
    }
  }

  if (targetEl) {
    try {
      targetEl.scrollIntoView(
        cloneIntoWindow(
          { behavior: "smooth", block: "center", inline: "nearest" },
          iframeWin,
        ) as ScrollIntoViewOptions,
      );
      return;
    } catch {
      // Fall through to pageEl scroll
    }
  }

  try {
    pageEl.scrollIntoView(
      cloneIntoWindow(
        { behavior: "smooth", block: rects.length > 0 ? "center" : "start" },
        iframeWin,
      ) as ScrollIntoViewOptions,
    );
  } catch {
    try {
      pageEl.scrollIntoView(true);
    } catch {
      // Non-fatal
    }
  }
}

function flashHighlightOverlayOnPage(
  hostWin: Window,
  iframeWin: Window,
  pageEl: HTMLElement,
  rects: RectBox[],
  toastLabel?: string,
  highlightColor?: string,
): HTMLElement | null {
  const doc = pageEl.ownerDocument;
  ensureFlashHighlightStyles(doc);

  // Remove any previous temporary Prism flash overlay on this document
  doc.querySelectorAll(`.${FLASH_LAYER_CLASS}`).forEach((el) => el.remove());

  const layer = doc.createElement("div");
  layer.className = FLASH_LAYER_CLASS;
  const rgb = parseHexToRgb(highlightColor);

  let firstBoxEl: HTMLElement | null = null;
  if (rects.length === 0) {
    const frame = doc.createElement("div");
    frame.className = "prism-citation-page-flash-frame";
    if (rgb) {
      frame.style.borderColor = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.9)`;
      frame.style.boxShadow = `inset 0 0 22px rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.24)`;
    }
    layer.appendChild(frame);
  } else {
    for (const r of rects) {
      const box = doc.createElement("div");
      box.className = "prism-citation-flash-rect";
      box.style.left = `${Math.max(0, r.left - 2)}px`;
      box.style.top = `${Math.max(0, r.top - 1)}px`;
      box.style.width = `${r.width + 4}px`;
      box.style.height = `${r.height + 2}px`;
      if (rgb) {
        box.style.background = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.42)`;
        box.style.boxShadow = `0 0 0 1.5px rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.95), 0 0 14px rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.52)`;
      }
      if (!firstBoxEl) firstBoxEl = box;
      layer.appendChild(box);
    }
  }

  if (toastLabel) {
    const toast = doc.createElement("div");
    toast.className = "prism-citation-page-toast";
    toast.textContent = toastLabel;
    layer.appendChild(toast);
  }

  try {
    const computedPos = iframeWin.getComputedStyle(pageEl)?.position ?? "static";
    if (computedPos === "static") {
      pageEl.style.position = "relative";
    }
  } catch {
    if (!pageEl.style.position) {
      pageEl.style.position = "relative";
    }
  }
  pageEl.appendChild(layer);

  // Schedule cleanup on the Chrome host window (avoid passing System Principal closures into iframeWin.setTimeout)
  hostWin.setTimeout(() => {
    try {
      layer.remove();
    } catch {
      // Layer may already be detached if tab closed
    }
  }, 3800);

  return firstBoxEl;
}

/**
 * Opens or focuses the cited paper's PDF/EPUB in Zotero Reader, jumps to `pageIndex` (or exact
 * PDF `rects` when previewing a proposed annotation), scrolls to the exact passage, and flashes
 * a temporary bounding-box highlight over the supporting spans (`FR-4.3` & `FR-5.1`).
 */
export async function jumpToCitationAndHighlight(
  win: Window,
  citation: CitationAnchor,
): Promise<boolean> {
  const jumpSeq = ++activeJumpSeq;
  try {
    const attachment = await resolveAttachmentForCitation(citation);
    if (!attachment) {
      logger.debug(
        `Could not resolve attachment for citation jump (itemKey=${citation.itemKey}, attachmentKey=${citation.attachmentKey ?? ""}, libraryID=${citation.libraryID ?? "default"})`,
      );
      return false;
    }

    const safePageIndex = Math.max(
      0,
      Number.isFinite(citation.pageIndex)
        ? Math.floor(citation.pageIndex)
        : Math.max(0, Math.floor((citation.pageNumber || 1) - 1)),
    );
    const pageNumber = Math.max(1, Math.floor(citation.pageNumber || safePageIndex + 1));
    const mime = String(attachment.attachmentContentType ?? "").toLowerCase();
    const isNonPdfAttachment =
      citation.readerType === "epub" ||
      citation.readerType === "snapshot" ||
      mime.includes("epub") ||
      mime.includes("html") ||
      mime.includes("xhtml");

    const hasExactPdfRects =
      !isNonPdfAttachment &&
      Array.isArray(citation.rects) &&
      citation.rects.length > 0 &&
      (citation.matchConfidence === undefined || citation.matchConfidence >= 0.5);

    const openParams: Record<string, unknown> = citation.cfi
      ? { cfi: citation.cfi }
      : hasExactPdfRects
        ? { position: { pageIndex: safePageIndex, rects: citation.rects } }
        : { pageIndex: safePageIndex };

    const existingReaderBeforeOpen = findLiveReaderByAttachmentId(win, attachment.id);
    await Zotero.Reader.open(attachment.id, openParams as never);

    if (isNonPdfAttachment) {
      let reader: ZoteroReaderCompat | null = null;
      for (let attempt = 0; attempt < 25; attempt += 1) {
        reader = findLiveReaderByAttachmentId(win, attachment.id);
        if (reader && getReaderContentWindows(reader).length > 0) {
          break;
        }
        await sleep(win, 120);
      }
      if (reader) {
        try {
          reader._window?.focus?.();
        } catch {
          // Non-fatal
        }
        if (citation.cfi) {
          const navFn =
            reader.navigate ?? reader._internalReader?.navigate ?? reader._primaryView?.navigate;
          if (typeof navFn === "function") {
            try {
              await navFn.call(reader, { cfi: citation.cfi });
              await sleep(win, 180);
            } catch {
              // Non-fatal CFI navigation failure
            }
          }
        }
        const docType = getReaderDocumentType(reader, attachment);
        const toast = citation.label
          ? `Cited · ${citation.label}`
          : citation.sectionTitle
            ? `Cited · ${citation.sectionTitle}`
            : docType === "epub"
              ? `Cited · EPUB Sec ${pageNumber}`
              : `Cited · Snapshot`;
        if (citation.quoteSnippet?.trim()) {
          findAndFlashDomQuoteInReader(reader, citation.quoteSnippet, toast);
        }
      }
      return true;
    }

    // If the PDF was already open (e.g. in a standalone ReaderWindow or existing tab), ensure
    // its window is focused and `reader.navigate(openParams)` is explicitly awaited.
    if (existingReaderBeforeOpen) {
      try {
        existingReaderBeforeOpen._window?.focus?.();
      } catch {
        // Non-fatal
      }
      if (typeof existingReaderBeforeOpen.navigate === "function") {
        try {
          await existingReaderBeforeOpen.navigate(openParams);
        } catch {
          // Fall through to PDFViewerApplication scroll fallback below
        }
      }
    }

    // Poll briefly (non-blocking) until the reader viewer iframe & target page finish rendering
    let reader: ZoteroReaderCompat | null = null;
    let viewerWin: Window | null = null;
    let pageEl: HTMLElement | null = null;
    let textLayer: HTMLElement | null = null;

    let jumpedPage = false;

    for (let attempt = 0; attempt < 25; attempt += 1) {
      reader = findLiveReaderByAttachmentId(win, attachment.id);
      if (reader?._initPromise && attempt === 0) {
        await Promise.race([reader._initPromise.catch(() => {}), sleep(win, 250)]);
      }
      viewerWin = getReaderPdfViewerWindow(reader);
      const pdfApp = getReaderPdfViewerApp(reader);
      const doc = viewerWin?.document;
      if (viewerWin && doc) {
        if (!jumpedPage && pdfApp) {
          try {
            if (typeof pdfApp.page === "number" && pdfApp.page !== pageNumber) {
              if (typeof pdfApp.pdfViewer?.scrollPageIntoView === "function") {
                pdfApp.pdfViewer.scrollPageIntoView(cloneIntoWindow({ pageNumber }, viewerWin));
              } else {
                pdfApp.page = pageNumber;
              }
              jumpedPage = true;
            }
          } catch {
            // Non-fatal cross-compartment fallback
          }
        }

        pageEl =
          doc.querySelector<HTMLElement>(`.page[data-page-number="${pageNumber}"]`) ??
          doc.querySelector<HTMLElement>(`[data-page-number="${pageNumber}"]`);
        textLayer = pageEl?.querySelector<HTMLElement>(".textLayer") ?? null;

        if (pageEl) {
          const rect = pageEl.getBoundingClientRect();
          const hasPageLayout = rect.width > 20 && rect.height > 20;
          const hasCanvas = Boolean(pageEl.querySelector("canvas"));
          const hasTextSpans = Boolean(textLayer && textLayer.querySelectorAll("span").length > 0);
          if (hasPageLayout && (hasTextSpans || (hasExactPdfRects && (hasCanvas || attempt >= 8)))) {
            break;
          }
        }
      }
      await sleep(win, 120);
    }

    const iframeWin = viewerWin;
    if (!iframeWin || !pageEl) {
      return true; // Page open succeeded even if viewer DOM wasn't accessible
    }

    const toastPrefix = citation.highlightColor ? "Preview" : "Cited";
    const resolvedToastLabel = citation.label
      ? `${toastPrefix} · ${citation.label}`
      : `${toastPrefix} · p. ${pageNumber}`;

    // Fast exact path: when exact PDF user-space rects were already resolved (e.g., ProposedPdfAnnotationItem),
    // project them straight onto the live PDF.js page viewport for instant, exact colored preview highlight!
    if (hasExactPdfRects && citation.rects) {
      const pdfApp = getReaderPdfViewerApp(reader);
      const pageView = pdfApp?.pdfViewer?._pages?.[safePageIndex] ?? null;
      const dims = readPdfPageDimensions(pageView?.pdfPage, iframeWin, pageView);
      const pageRect = pageEl.getBoundingClientRect();
      const projectedBoxes = projectPdfRectsToViewportBoxes(
        citation.rects,
        pageRect,
        dims.viewBox,
        pageView?.viewport,
        iframeWin,
      );
      if (projectedBoxes.length > 0) {
        const firstBox = flashHighlightOverlayOnPage(
          win,
          iframeWin,
          pageEl,
          projectedBoxes,
          resolvedToastLabel,
          citation.highlightColor,
        );
        scrollPageTargetIntoCenter(
          win,
          iframeWin,
          pageEl,
          firstBox,
          projectedBoxes,
          jumpSeq,
        );
        return true;
      }
    }

    if (citation.quoteSnippet?.trim()) {
      const doc = iframeWin.document;
      const candidatePages: number[] = [pageNumber];
      if (pageNumber > 1) candidatePages.push(pageNumber - 1);
      candidatePages.push(pageNumber + 1);

      for (const candidatePageNum of candidatePages) {
        const candPageEl =
          candidatePageNum === pageNumber
            ? pageEl
            : (doc.querySelector<HTMLElement>(`.page[data-page-number="${candidatePageNum}"]`) ??
              doc.querySelector<HTMLElement>(`[data-page-number="${candidatePageNum}"]`));
        const candTextLayer = candPageEl?.querySelector<HTMLElement>(".textLayer") ?? null;
        if (!candPageEl || !candTextLayer) continue;

        const { elements, spans } = collectLeafTextSpans(candTextLayer);
        if (spans.length === 0) continue;

        // Direct pure-JS matching (< 1 ms per page), avoiding any ChromeWorker initialization/timeout stalls
        const match = matchQuoteToTextSpans(citation.quoteSnippet, spans);
        if (match && match.matchedSpanIndices.length > 0) {
          const pageRect = candPageEl.getBoundingClientRect();
          const rawRects: RectBox[] = [];
          let firstSpanEl: HTMLElement | null = null;

          for (const spanIdx of match.matchedSpanIndices) {
            const el = elements[spanIdx];
            if (!el) continue;
            if (!firstSpanEl) firstSpanEl = el;
            const r = el.getBoundingClientRect();
            if (r.width > 0.5 && r.height > 0.5) {
              rawRects.push({
                left: r.left - pageRect.left,
                top: r.top - pageRect.top,
                width: r.width,
                height: r.height,
              });
            }
          }

          const mergedRects = mergeLineRects(rawRects);
          if (mergedRects.length > 0) {
            const firstBox = flashHighlightOverlayOnPage(
              win,
              iframeWin,
              candPageEl,
              mergedRects,
              citation.label
                ? `${toastPrefix} · ${citation.label}`
                : `${toastPrefix} · p. ${candidatePageNum}`,
              citation.highlightColor,
            );
            scrollPageTargetIntoCenter(
              win,
              iframeWin,
              candPageEl,
              firstSpanEl ?? firstBox,
              mergedRects,
              jumpSeq,
            );
            return true;
          }
        }
      }
    }

    // Passage-level fallback: scroll smoothly to the target page with a brief indicator badge
    scrollPageTargetIntoCenter(win, iframeWin, pageEl, null, [], jumpSeq);
    flashHighlightOverlayOnPage(
      win,
      iframeWin,
      pageEl,
      [],
      `Jumped to p. ${pageNumber}`,
      citation.highlightColor,
    );
    return true;
  } catch (err) {
    logger.error(err, "Failed to jump and highlight cited passage");
    return false;
  }
}
