/**
 * Click-to-Jump & Sentence-Level Flash Highlight controller for Zotero PDF/EPUB Reader (FR-4.3).
 * Opens or focuses the cited paper at the exact page, maps `quoteSnippet` against live PDF.js
 * `.textLayer` spans, scrolls smoothly to the supporting sentence, and flashes an animated
 * temporary highlight overlay directly over the matched bounding-box rectangles.
 */

import {
  mergeLineRects,
  type RectBox,
  type TextLayerSpan,
} from "../core/pdfHighlightMatch";
import type { CitationAnchor } from "../core/types";
import { computeWorkerClient } from "./computeWorkerClient";
import { logger } from "./logger";
import {
  findAndFlashDomQuoteInReader,
  getReaderContentWindows,
  getReaderDocumentType,
  getReaderPdfViewerApp,
  getReaderPdfViewerWindow,
  type ZoteroReaderCompat,
} from "./readerAccess";

const FLASH_STYLE_ID = "prism-citation-flash-style";
const FLASH_LAYER_CLASS = "prism-citation-flash-layer";

function sleep(win: Window, ms: number): Promise<void> {
  return new Promise((resolve) => {
    win.setTimeout(resolve, ms);
  });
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
      background: rgba(250, 185, 25, 0.38);
      box-shadow: 0 0 0 1.5px rgba(245, 158, 11, 0.85), 0 0 12px rgba(250, 185, 25, 0.45);
      animation: prism-cite-flash 3.6s cubic-bezier(0.22, 1, 0.36, 1) forwards;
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
      animation: prism-cite-flash 3.2s ease forwards;
    }
    @keyframes prism-cite-flash {
      0% { opacity: 0; transform: scale(1.015); }
      10% { opacity: 1; transform: scale(1); }
      35% { opacity: 0.92; }
      70% { opacity: 0.82; }
      100% { opacity: 0; }
    }
  `;
  (doc.head ?? doc.documentElement).appendChild(style);
}

function findReaderByAttachmentId(attachmentId: number): ZoteroReaderCompat | null {
  try {
    const readerApi = Zotero.Reader as unknown as {
      _readers?: ZoteroReaderCompat[];
    };
    for (const r of readerApi?._readers ?? []) {
      if (r?.itemID === attachmentId) {
        return r;
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}

async function resolveAttachmentForCitation(citation: CitationAnchor): Promise<Zotero.Item | null> {
  const libraryId = citation.libraryID ?? Zotero.Libraries.userLibraryID;
  const candidateKeys = [citation.attachmentKey, citation.itemKey].filter(
    (k): k is string => Boolean(k && k.trim()),
  );

  for (const key of candidateKeys) {
    try {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryId, key);
      if (!item || item.deleted) continue;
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
      if (fallbackEpub) return fallbackEpub;
    } catch {
      // Try next key
    }
  }
  return null;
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

function flashHighlightOverlayOnPage(
  iframeWin: Window,
  pageEl: HTMLElement,
  rects: RectBox[],
  toastLabel?: string,
): void {
  const doc = pageEl.ownerDocument;
  ensureFlashHighlightStyles(doc);

  // Remove any previous temporary Prism flash overlay on this document
  doc.querySelectorAll(`.${FLASH_LAYER_CLASS}`).forEach((el) => el.remove());

  const layer = doc.createElement("div");
  layer.className = FLASH_LAYER_CLASS;

  for (const r of rects) {
    const box = doc.createElement("div");
    box.className = "prism-citation-flash-rect";
    box.style.left = `${Math.max(0, r.left - 2)}px`;
    box.style.top = `${Math.max(0, r.top - 1)}px`;
    box.style.width = `${r.width + 4}px`;
    box.style.height = `${r.height + 2}px`;
    layer.appendChild(box);
  }

  if (toastLabel) {
    const toast = doc.createElement("div");
    toast.className = "prism-citation-page-toast";
    toast.textContent = toastLabel;
    layer.appendChild(toast);
  }

  const computedPos = iframeWin.getComputedStyle(pageEl)?.position ?? "static";
  if (computedPos === "static") {
    pageEl.style.position = "relative";
  }
  pageEl.appendChild(layer);

  iframeWin.setTimeout(() => {
    layer.remove();
  }, 3800);
}

/**
 * Opens or focuses the cited paper's PDF/EPUB in Zotero Reader, jumps to `pageIndex`,
 * scrolls to the exact cited sentence in the PDF.js text layer, and flashes a temporary
 * bounding-box highlight over the supporting spans (`FR-4.3`).
 */
export async function jumpToCitationAndHighlight(
  win: Window,
  citation: CitationAnchor,
): Promise<boolean> {
  try {
    const attachment = await resolveAttachmentForCitation(citation);
    if (!attachment) {
      return false;
    }

    const safePageIndex = Math.max(0, Number.isFinite(citation.pageIndex) ? citation.pageIndex : 0);
    const pageNumber = Math.max(1, citation.pageNumber || safePageIndex + 1);
    const mime = String(attachment.attachmentContentType ?? "").toLowerCase();
    const isNonPdfAttachment =
      citation.readerType === "epub" ||
      citation.readerType === "snapshot" ||
      mime.includes("epub") ||
      mime.includes("html") ||
      mime.includes("xhtml");

    const openParams: Record<string, unknown> = citation.cfi
      ? { cfi: citation.cfi }
      : { pageIndex: safePageIndex };
    await Zotero.Reader.open(attachment.id, openParams as never);

    if (isNonPdfAttachment) {
      let reader: ZoteroReaderCompat | null = null;
      for (let attempt = 0; attempt < 25; attempt += 1) {
        reader = findReaderByAttachmentId(attachment.id);
        if (reader && getReaderContentWindows(reader).length > 0) {
          break;
        }
        await sleep(win, 120);
      }
      if (reader) {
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

    // Poll briefly (non-blocking) until the reader viewer iframe & target page textLayer finish rendering
    let reader: ZoteroReaderCompat | null = null;
    let viewerWin: Window | null = null;
    let pageEl: HTMLElement | null = null;
    let textLayer: HTMLElement | null = null;

    for (let attempt = 0; attempt < 25; attempt += 1) {
      reader = findReaderByAttachmentId(attachment.id);
      viewerWin = getReaderPdfViewerWindow(reader);
      const pdfApp = getReaderPdfViewerApp(reader);
      const doc = viewerWin?.document;
      if (viewerWin && doc) {
        if (
          pdfApp &&
          typeof pdfApp.page === "number" &&
          pdfApp.page !== pageNumber &&
          attempt === 0
        ) {
          pdfApp.page = pageNumber;
        }

        pageEl =
          doc.querySelector<HTMLElement>(`.page[data-page-number="${pageNumber}"]`) ??
          doc.querySelector<HTMLElement>(`[data-page-number="${pageNumber}"]`);
        textLayer = pageEl?.querySelector<HTMLElement>(".textLayer") ?? null;

        if (pageEl && textLayer && textLayer.querySelectorAll("span").length > 0) {
          break;
        }
      }
      await sleep(win, 120);
    }

    const iframeWin = viewerWin;
    if (!iframeWin || !pageEl) {
      return true; // Page open succeeded even if viewer is non-PDF (e.g. EPUB)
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

        const match = await computeWorkerClient.matchQuoteSpans(citation.quoteSnippet, spans);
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

          if (firstSpanEl) {
            firstSpanEl.scrollIntoView({ behavior: "smooth", block: "center" });
          }
          const mergedRects = mergeLineRects(rawRects);
          if (mergedRects.length > 0) {
            flashHighlightOverlayOnPage(
              iframeWin,
              candPageEl,
              mergedRects,
              citation.label ? `Cited · ${citation.label}` : `Cited · p. ${candidatePageNum}`,
            );
            return true;
          }
        }
      }
    }

    // Passage-level fallback: scroll smoothly to the target page with a brief indicator badge
    pageEl.scrollIntoView({ behavior: "smooth", block: "start" });
    flashHighlightOverlayOnPage(iframeWin, pageEl, [], `Jumped to p. ${pageNumber}`);
    return true;
  } catch (err) {
    logger.error(err, "Failed to jump and highlight cited passage");
    return false;
  }
}
