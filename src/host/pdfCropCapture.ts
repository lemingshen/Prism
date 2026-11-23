/**
 * PDF Reader figure/table area-crop PNG capture and Zotero Note image saving (FR-3.4 & FR-3.5).
 * Captures cropped figures/equations directly from Zotero's area annotation cache or PDF.js canvas.
 */

import { logger } from "./logger";

export interface CapturedPdfCrop {
  mimeType: string;
  dataBase64: string;
  name: string;
  caption: string;
  pdfCropRef?: {
    attachmentKey: string;
    pageIndex: number;
    rect: [number, number, number, number];
  };
}

interface ReaderWindowLike extends Window {
  PDFViewerApplication?: {
    page?: number;
    pdfViewer?: {
      _pages?: Array<{
        canvas?: HTMLCanvasElement;
        viewport?: {
          width: number;
          height: number;
          convertToViewportRectangle?: (rect: number[]) => number[];
        };
      }>;
    };
  };
}

export interface ZoteroReaderLike {
  itemID?: number;
  _primaryViewState?: { pageIndex?: number };
  _iframeWindow?: ReaderWindowLike;
}

export interface ReaderAnnotationLike {
  id?: number;
  key?: string;
  type?: string;
  annotationType?: string;
  text?: string;
  comment?: string;
  position?: {
    pageIndex?: number;
    rects?: number[][];
  };
}

const MAX_CROP_DIM = 1500;

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function cropCanvasRegion(
  doc: Document,
  sourceCanvas: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
): { mimeType: string; dataBase64: string } | null {
  const safeX = Math.max(0, Math.min(sourceCanvas.width - 1, Math.floor(sx)));
  const safeY = Math.max(0, Math.min(sourceCanvas.height - 1, Math.floor(sy)));
  const safeW = Math.max(1, Math.min(sourceCanvas.width - safeX, Math.ceil(sw)));
  const safeH = Math.max(1, Math.min(sourceCanvas.height - safeY, Math.ceil(sh)));

  const scale = Math.min(1, MAX_CROP_DIM / Math.max(safeW, safeH));
  const outW = Math.max(1, Math.round(safeW * scale));
  const outH = Math.max(1, Math.round(safeH * scale));

  const outCanvas = doc.createElement("canvas");
  outCanvas.width = outW;
  outCanvas.height = outH;
  const ctx = outCanvas.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(sourceCanvas, safeX, safeY, safeW, safeH, 0, 0, outW, outH);

  let dataUrl = outCanvas.toDataURL("image/png");
  if (dataUrl.length > 1_200_000) {
    dataUrl = outCanvas.toDataURL("image/jpeg", 0.88);
  }
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match || !match[1] || !match[2]) return null;
  return { mimeType: match[1], dataBase64: match[2] };
}

/**
 * Captures a PNG crop for a Zotero PDF area/image annotation (figure, table, or equation).
 * Uses Zotero's cached annotation image first, falling back to live PDF.js canvas cropping.
 */
export async function captureAnnotationCropImage(
  reader: ZoteroReaderLike,
  annotation: ReaderAnnotationLike,
): Promise<CapturedPdfCrop | null> {
  const rawAtt = reader.itemID ? Zotero.Items.get(reader.itemID) : false;
  const att = rawAtt || null;
  const attachmentKey = att?.key ?? "";
  const pageIndex =
    typeof annotation.position?.pageIndex === "number"
      ? annotation.position.pageIndex
      : (reader._primaryViewState?.pageIndex ?? 0);
  const pageNum = pageIndex + 1;
  const rawRect = annotation.position?.rects?.[0];
  const rectTuple: [number, number, number, number] | undefined =
    rawRect && rawRect.length >= 4
      ? [rawRect[0]!, rawRect[1]!, rawRect[2]!, rawRect[3]!]
      : undefined;

  const caption =
    annotation.comment?.trim() ||
    `PDF crop (p. ${pageNum})`;
  const name = `pdf-crop-p${pageNum}.png`;

  // Path A: Try Zotero's built-in annotation cache image file (for saved image annotations)
  try {
    const io = (globalThis as unknown as {
      IOUtils?: { exists: (p: string) => Promise<boolean>; read: (p: string) => Promise<Uint8Array> };
    }).IOUtils;
    const annApi = (
      Zotero as unknown as {
        Annotations?: { getCacheImagePath?: (item: Zotero.Item) => string };
      }
    ).Annotations;

    if (io && annApi?.getCacheImagePath && annotation.key) {
      const annItem = await Zotero.Items.getByLibraryAndKeyAsync(
        Zotero.Libraries.userLibraryID,
        annotation.key,
      );
      if (annItem) {
        const cachePath = annApi.getCacheImagePath(annItem);
        if (cachePath && (await io.exists(cachePath))) {
          const bytes = await io.read(cachePath);
          if (bytes.length > 0) {
            return {
              mimeType: "image/png",
              dataBase64: uint8ArrayToBase64(bytes),
              name,
              caption,
              ...(attachmentKey && rectTuple
                ? { pdfCropRef: { attachmentKey, pageIndex, rect: rectTuple } }
                : {}),
            };
          }
        }
      }
    }
  } catch (err) {
    logger.debug(`Annotation cache image lookup skipped: ${String(err)}`);
  }

  // Path B: Crop directly from live PDF.js canvas using PDF viewport coordinate transform
  try {
    const iframeWin = reader._iframeWindow;
    const doc = iframeWin?.document;
    if (!iframeWin || !doc) return null;

    const pdfPageView = iframeWin.PDFViewerApplication?.pdfViewer?._pages?.[pageIndex];
    const pageEl = doc.querySelector<HTMLElement>(`.page[data-page-number="${pageNum}"]`);
    const canvas =
      pdfPageView?.canvas ?? pageEl?.querySelector<HTMLCanvasElement>("canvas") ?? null;
    if (!canvas || canvas.width === 0 || canvas.height === 0) {
      return null;
    }

    const convertRect = pdfPageView?.viewport?.convertToViewportRectangle;
    if (rectTuple && pdfPageView?.viewport && typeof convertRect === "function") {
      const vp = pdfPageView.viewport;
      const vpRect = convertRect.call(vp, rectTuple);
      const cssX1 = Math.min(vpRect[0] ?? 0, vpRect[2] ?? 0);
      const cssY1 = Math.min(vpRect[1] ?? 0, vpRect[3] ?? 0);
      const cssX2 = Math.max(vpRect[0] ?? 0, vpRect[2] ?? 0);
      const cssY2 = Math.max(vpRect[1] ?? 0, vpRect[3] ?? 0);

      const scaleX = canvas.width / Math.max(1, vp.width);
      const scaleY = canvas.height / Math.max(1, vp.height);
      const pad = 8;
      const cropped = cropCanvasRegion(
        doc,
        canvas,
        cssX1 * scaleX - pad,
        cssY1 * scaleY - pad,
        (cssX2 - cssX1) * scaleX + pad * 2,
        (cssY2 - cssY1) * scaleY + pad * 2,
      );
      if (cropped) {
        return {
          ...cropped,
          name,
          caption,
          ...(attachmentKey ? { pdfCropRef: { attachmentKey, pageIndex, rect: rectTuple } } : {}),
        };
      }
    }

    // Fallback to whole active page capture if rect transform unavailable
    const full = cropCanvasRegion(doc, canvas, 0, 0, canvas.width, canvas.height);
    if (!full) return null;
    return {
      ...full,
      name: `pdf-page-${pageNum}.png`,
      caption: `PDF page ${pageNum}`,
    };
  } catch (err) {
    logger.error(err, "Failed cropping PDF annotation from canvas");
    return null;
  }
}

/**
 * Captures the currently visible PDF reader page (or visible viewport region) into a PNG image
 * so users can one-click ask Prism to explain figures, tables, or equations on screen (FR-3.5).
 */
export function captureCurrentReaderPageImage(win: Window): CapturedPdfCrop | null {
  try {
    const zWin = win as Window & {
      Zotero_Tabs?: { selectedID?: string; _tabs?: Array<{ id: string; type: string }> };
    };
    const selectedTabId = zWin.Zotero_Tabs?.selectedID;
    const activeTab = zWin.Zotero_Tabs?._tabs?.find((t) => t.id === selectedTabId);
    if (!selectedTabId || activeTab?.type !== "reader") {
      return null;
    }

    const reader = Zotero.Reader.getByTabID(selectedTabId) as ZoteroReaderLike | undefined;
    const iframeWin = reader?._iframeWindow;
    const doc = iframeWin?.document;
    if (!reader || !iframeWin || !doc) {
      return null;
    }

    const currentPage =
      iframeWin.PDFViewerApplication?.page ??
      (typeof reader._primaryViewState?.pageIndex === "number"
        ? reader._primaryViewState.pageIndex + 1
        : 1);
    const pageIndex = Math.max(0, currentPage - 1);

    const pdfPageView = iframeWin.PDFViewerApplication?.pdfViewer?._pages?.[pageIndex];
    const pageEl = doc.querySelector<HTMLElement>(`.page[data-page-number="${currentPage}"]`);
    const canvas =
      pdfPageView?.canvas ?? pageEl?.querySelector<HTMLCanvasElement>("canvas") ?? null;
    if (!canvas || canvas.width === 0 || canvas.height === 0) {
      return null;
    }

    const captured = cropCanvasRegion(doc, canvas, 0, 0, canvas.width, canvas.height);
    if (!captured) return null;

    const rawAtt = reader.itemID ? Zotero.Items.get(reader.itemID) : false;
    const attachmentKey = rawAtt ? rawAtt.key : "";
    return {
      ...captured,
      name: `pdf-page-${currentPage}.png`,
      caption: `PDF page ${currentPage}`,
      ...(attachmentKey
        ? { pdfCropRef: { attachmentKey, pageIndex, rect: [0, 0, 1, 1] } }
        : {}),
    };
  } catch (err) {
    logger.error(err, "Failed capturing current PDF page");
    return null;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Saves a model-generated or chat image cleanly into a Zotero child note (FR-3.5).
 * Respects Zotero's 250K-char note sync guardrail by compressing oversized images automatically.
 */
export async function saveImageAsZoteroNote(
  win: Window,
  dataUrl: string,
  caption: string,
  targetItemKey?: string | null,
): Promise<{ ok: boolean; message: string }> {
  if (typeof Zotero === "undefined") {
    return { ok: false, message: "Zotero host is unavailable." };
  }

  let safeDataUrl = dataUrl;
  // Compress into JPEG if needed so the Zotero Note stays safely under Zotero's 250K sync cap
  if (safeDataUrl.length > 180_000 && safeDataUrl.startsWith("data:image/")) {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = win.document.createElement("img");
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Image load failed"));
        el.src = safeDataUrl;
      });
      const scale = Math.min(1, 960 / Math.max(img.width || 1, img.height || 1));
      const canvas = win.document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        safeDataUrl = canvas.toDataURL("image/jpeg", 0.78);
      }
    } catch {
      // Keep original if compression fails
    }
  }

  if (safeDataUrl.length > 230_000) {
    return {
      ok: false,
      message: "Image is too large for a Zotero Note (250 KB limit). Use Download instead.",
    };
  }

  try {
    const libraryID = Zotero.Libraries.userLibraryID;
    const note = new Zotero.Item("note");
    note.libraryID = libraryID;

    let parentTitle = "";
    if (targetItemKey) {
      const parent = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, targetItemKey);
      if (parent && !parent.deleted) {
        const regular = parent.isAttachment?.() && parent.parentItem ? parent.parentItem : parent;
        if (regular.isRegularItem?.()) {
          note.parentID = regular.id;
          parentTitle = String(regular.getField?.("title") ?? "");
        }
      }
    }

    const title = caption.trim() || "Prism Visual Output";
    const html = [
      `<div data-schema-version="9">`,
      `<h2>${escapeHtml(title)}</h2>`,
      `<p><img src="${safeDataUrl}" alt="${escapeHtml(title)}" /></p>`,
      `<p><em>Saved from Prism AI${parentTitle ? ` · ${escapeHtml(parentTitle)}` : ""}</em></p>`,
      `</div>`,
    ].join("\n");

    note.setNote(html);
    await note.saveTx();
    return {
      ok: true,
      message: note.parentID
        ? "Saved image as a child Zotero Note under this paper."
        : "Saved image as a standalone Zotero Note.",
    };
  } catch (err) {
    logger.error(err, "Failed saving image to Zotero Note");
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Failed to save image to Zotero Note.",
    };
  }
}
