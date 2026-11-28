/**
 * Zotero host manager for Epic 5:
 * - FR-5.1 Native AI PDF Annotation Writer (Preview -> Approve -> Commit -> Undo Batch)
 * - FR-5.2 Library-Wide Multi-Facet Annotation Search (Zotero 8+ native conditions + Zotero 7 fallback)
 */

import {
  buildZoteroSortIndex,
  computePdfRectsFromTextItems,
  filterAndRankAnnotations,
  normalizeAnnotationColor,
  type PdfTextItemLike,
} from "../core/annotations";
import {
  buildCollectionPaths,
  getDescendantCollectionKeys,
  resolveCollectionReferences,
} from "../core/libraryMutations";
import type {
  AnnotationKind,
  AnnotationSearchQuery,
  AnnotationSearchResult,
  ApprovalProposal,
  ProposedPdfAnnotationItem,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { logger } from "./logger";
import { formatAuthorYear } from "./pdfTextIndex";
import {
  clonePdfTextItems,
  findReaderForAttachment,
  getReaderPageInfo,
  getReaderPdfDocument,
  getReaderPdfViewerApp,
  getReaderPdfViewerWindow,
  readPdfPageDimensions,
  type PdfJsDocumentProxyLike,
  type PdfJsPageViewLike,
  type PdfViewerApplicationLike,
  type ReaderWindowWithPdfJs,
  type ZoteroReaderCompat,
} from "./readerAccess";
import {
  eraseZoteroItemsPermanently,
  formatZoteroError,
  runTransactionWithTagRetry,
} from "./zoteroDbHelpers";

export interface ProposeAnnotationSpec {
  pageNumber: number;
  quoteText: string;
  color?: string;
  type?: "highlight" | "underline";
  comment?: string;
  tags?: string[];
}

function sleep(win: Window, ms: number): Promise<void> {
  return new Promise((resolve) => {
    win.setTimeout(resolve, ms);
  });
}

async function resolvePdfAttachment(
  itemKey: string,
  libraryIDOverride?: number,
): Promise<{ paper: Zotero.Item; attachment: Zotero.Item } | null> {
  const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
  const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
  if (!item || item.deleted) return null;

  if (item.isAttachment?.()) {
    const parent = await resolveItemParentAsync(item);
    return {
      paper: parent && !parent.deleted && parent.isRegularItem?.() ? parent : item,
      attachment: item,
    };
  }

  const loadable = item as Zotero.Item & { loadDataType?: (type: string) => Promise<void> };
  if (typeof loadable.loadDataType === "function") {
    await loadable.loadDataType("childItems").catch(() => {});
  }
  const attIds = item.getAttachments?.(false) ?? [];
  const hydratedAtts = await hydrateItemsByIds(attIds);
  for (const att of hydratedAtts) {
    if (att && !att.deleted && (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")) {
      return { paper: item, attachment: att };
    }
  }
  return null;
}

interface LoadedPdfReaderContext {
  reader: ZoteroReaderCompat | null;
  viewerWin: ReaderWindowWithPdfJs | null;
  pdfApp: PdfViewerApplicationLike | null;
  pdfDoc: PdfJsDocumentProxyLike | null;
}

async function ensurePdfContextLoaded(
  win: Window,
  attachment: Zotero.Item,
): Promise<LoadedPdfReaderContext> {
  let reader = findReaderForAttachment(win, attachment.id);
  let viewerWin = getReaderPdfViewerWindow(reader);
  let pdfApp = getReaderPdfViewerApp(reader);
  let pdfDoc = getReaderPdfDocument(reader);

  if (!pdfDoc && pdfApp?.pdfLoadingTask?.promise) {
    try {
      const loaded = await Promise.race([
        pdfApp.pdfLoadingTask.promise,
        sleep(win, 1500).then(() => null),
      ]);
      if (loaded && typeof loaded.getPage === "function") {
        pdfDoc = loaded;
      }
    } catch {
      // Continue with polling below
    }
  }

  if (!pdfDoc) {
    try {
      if (!reader) {
        await Zotero.Reader.open(attachment.id);
      }
    } catch {
      return { reader, viewerWin, pdfApp, pdfDoc: null };
    }
    for (let attempt = 0; attempt < 25; attempt += 1) {
      reader = findReaderForAttachment(win, attachment.id);
      if (reader?._initPromise) {
        await Promise.race([reader._initPromise.catch(() => {}), sleep(win, 180)]);
      }
      viewerWin = getReaderPdfViewerWindow(reader);
      pdfApp = getReaderPdfViewerApp(reader);
      pdfDoc = getReaderPdfDocument(reader);
      if (!pdfDoc && pdfApp?.pdfLoadingTask?.promise) {
        try {
          const loaded = await Promise.race([
            pdfApp.pdfLoadingTask.promise,
            sleep(win, 400).then(() => null),
          ]);
          if (loaded && typeof loaded.getPage === "function") {
            pdfDoc = loaded;
          }
        } catch {
          // Keep waiting
        }
      }
      if (pdfDoc || (viewerWin?.document?.querySelector?.(".textLayer span") && pdfApp)) {
        break;
      }
      await sleep(win, 120);
    }
  }
  return { reader, viewerWin, pdfApp, pdfDoc };
}

/**
 * Fallback strategy when `PDFDocumentProxy.getPage()` is unavailable: reads rendered
 * PDF.js `.textLayer` DOM spans for a visible page and projects their bounding boxes
 * back into PDF user-space coordinates (`[x1, y1, x2, y2]`, origin bottom-left).
 */
function extractPageTextItemsFromDom(
  viewerWin: ReaderWindowWithPdfJs | null,
  pageView: PdfJsPageViewLike | null | undefined,
  pageNum: number,
): { items: PdfTextItemLike[]; height: number; viewBox: [number, number, number, number] } | null {
  const doc = viewerWin?.document;
  if (!doc) return null;

  const pageEl =
    doc.querySelector<HTMLElement>(`.page[data-page-number="${pageNum}"]`) ??
    doc.querySelector<HTMLElement>(`[data-page-number="${pageNum}"]`);
  const textLayer = pageEl?.querySelector<HTMLElement>(".textLayer") ?? null;
  if (!pageEl || !textLayer) return null;

  const pageRect = pageEl.getBoundingClientRect();
  if (!pageRect || pageRect.width < 20 || pageRect.height < 20) return null;

  const dims = readPdfPageDimensions(pageView?.pdfPage, viewerWin, pageView);
  const [vx0, vy0, vx1, vy1] = dims.viewBox;
  const pageW = vx1 - vx0;
  const pageH = vy1 - vy0;
  const vp = pageView?.viewport;
  const hasConvertToPdf = Boolean(vp && typeof vp.convertToPdfPoint === "function");

  const rawNodes = textLayer.querySelectorAll<HTMLElement>("span, div");
  const items: PdfTextItemLike[] = [];

  for (let i = 0; i < rawNodes.length; i += 1) {
    const el = rawNodes[i]!;
    if (el.children.length > 0) continue;
    const str = el.textContent ?? "";
    if (!str.trim()) continue;

    const r = el.getBoundingClientRect();
    if (r.width <= 0.5 || r.height <= 0.5) continue;

    const relLeft = r.left - pageRect.left;
    const relTop = r.top - pageRect.top;
    const relRight = r.right - pageRect.left;
    const relBottom = r.bottom - pageRect.top;

    let x1: number;
    let x2: number;
    let y1: number;
    let y2: number;

    if (hasConvertToPdf && vp?.convertToPdfPoint) {
      try {
        const pt1 = vp.convertToPdfPoint(relLeft, relTop);
        const pt2 = vp.convertToPdfPoint(relRight, relBottom);
        const px1 = Number(pt1?.[0]);
        const py1 = Number(pt1?.[1]);
        const px2 = Number(pt2?.[0]);
        const py2 = Number(pt2?.[1]);
        if (
          Number.isFinite(px1) &&
          Number.isFinite(py1) &&
          Number.isFinite(px2) &&
          Number.isFinite(py2)
        ) {
          x1 = Math.min(px1, px2);
          x2 = Math.max(px1, px2);
          y1 = Math.min(py1, py2);
          y2 = Math.max(py1, py2);
        } else {
          continue;
        }
      } catch {
        x1 = vx0 + (relLeft / pageRect.width) * pageW;
        x2 = vx0 + (relRight / pageRect.width) * pageW;
        y2 = vy1 - (relTop / pageRect.height) * pageH;
        y1 = vy1 - (relBottom / pageRect.height) * pageH;
      }
    } else {
      x1 = vx0 + (relLeft / pageRect.width) * pageW;
      x2 = vx0 + (relRight / pageRect.width) * pageW;
      y2 = vy1 - (relTop / pageRect.height) * pageH;
      y1 = vy1 - (relBottom / pageRect.height) * pageH;
    }

    const boxW = Math.max(2, x2 - x1);
    const boxH = Math.max(6, y2 - y1);
    // Align synthetic baseline `ty` so `ty - 0.22 * fontH ≈ y1` and `ty + 0.94 * fontH ≈ y2`
    const fontH = boxH / 1.16;
    const ty = y1 + fontH * 0.22;

    items.push({
      str,
      transform: [fontH, 0, 0, fontH, x1, ty],
      width: boxW,
      height: fontH,
    });
  }

  return items.length > 0 ? { items, height: dims.height, viewBox: dims.viewBox } : null;
}

function normalizeAnnotationKind(raw: string | undefined): AnnotationKind {
  switch ((raw ?? "").toLowerCase()) {
    case "underline":
      return "underline";
    case "image":
      return "image";
    case "note":
      return "note";
    case "ink":
      return "ink";
    default:
      return "highlight";
  }
}

function parseAnnotationPosition(ann: Zotero.Item): {
  pageIndex: number;
  pageNumber: number;
  rects?: Array<[number, number, number, number]>;
} {
  let pageIndex: number | null = null;
  let rects: Array<[number, number, number, number]> | undefined;
  try {
    const rawPos = String(
      (ann as unknown as { annotationPosition?: string }).annotationPosition ?? "",
    );
    if (rawPos) {
      const parsed = JSON.parse(rawPos) as {
        pageIndex?: number;
        rects?: unknown[];
      };
      if (typeof parsed.pageIndex === "number" && parsed.pageIndex >= 0) {
        pageIndex = Math.floor(parsed.pageIndex);
      }
      if (Array.isArray(parsed.rects) && parsed.rects.length > 0) {
        const cleanRects: Array<[number, number, number, number]> = [];
        for (const r of parsed.rects) {
          if (Array.isArray(r) && r.length >= 4) {
            const x1 = Number(r[0]);
            const y1 = Number(r[1]);
            const x2 = Number(r[2]);
            const y2 = Number(r[3]);
            if (
              Number.isFinite(x1) &&
              Number.isFinite(y1) &&
              Number.isFinite(x2) &&
              Number.isFinite(y2)
            ) {
              cleanRects.push([x1, y1, x2, y2]);
            }
          }
        }
        if (cleanRects.length > 0) {
          rects = cleanRects;
        }
      }
    }
  } catch {
    // Fallback to annotationPageLabel
  }
  if (pageIndex !== null) {
    return { pageIndex, pageNumber: pageIndex + 1, rects };
  }
  const labelNum = Number.parseInt(String(ann.annotationPageLabel ?? ""), 10);
  if (Number.isFinite(labelNum) && labelNum > 0) {
    return { pageIndex: labelNum - 1, pageNumber: labelNum, rects };
  }
  return { pageIndex: 0, pageNumber: 1, rects };
}

function collectCandidateLibraryIds(preferred?: number): number[] {
  const ids: number[] = [];
  const push = (id: unknown) => {
    if (typeof id === "number" && Number.isInteger(id) && id > 0 && !ids.includes(id)) {
      ids.push(id);
    }
  };
  push(preferred);
  try {
    push(Zotero.Libraries.userLibraryID);
  } catch {
    // Non-fatal
  }
  try {
    const libsApi = Zotero.Libraries as unknown as {
      getAll?: () => Array<{ libraryID?: number; id?: number }>;
    };
    for (const lib of libsApi?.getAll?.() ?? []) {
      push(lib?.libraryID ?? lib?.id);
    }
  } catch {
    // Non-fatal
  }
  return ids;
}

async function hydrateItemsByIds(ids: number[]): Promise<Zotero.Item[]> {
  const unique = Array.from(
    new Set(ids.filter((id) => typeof id === "number" && Number.isInteger(id) && id > 0)),
  );
  if (unique.length === 0) return [];
  const itemsApi = Zotero.Items as unknown as {
    getAsync?: (itemIds: number | number[]) => Promise<Zotero.Item | Zotero.Item[] | false>;
    get?: (itemId: number) => Zotero.Item | false | undefined;
  };
  if (typeof itemsApi.getAsync === "function") {
    try {
      const loaded = await itemsApi.getAsync(unique);
      if (Array.isArray(loaded)) {
        return loaded.filter((it): it is Zotero.Item => Boolean(it && typeof it === "object"));
      }
    } catch {
      // Fall back to individual loads
    }
  }
  const out: Zotero.Item[] = [];
  for (const id of unique) {
    try {
      const raw =
        typeof itemsApi.getAsync === "function" ? await itemsApi.getAsync(id) : itemsApi.get?.(id);
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        out.push(raw as Zotero.Item);
      }
    } catch {
      // Skip unreadable item
    }
  }
  return out;
}

async function resolveItemParentAsync(item: Zotero.Item): Promise<Zotero.Item | null> {
  try {
    const direct = item.parentItem;
    if (direct && typeof direct === "object") {
      return direct;
    }
  } catch {
    // Fall through to async lookup
  }
  const parentId = (item as Zotero.Item & { parentID?: number }).parentID ?? item.parentItemID;
  if (typeof parentId === "number" && parentId > 0) {
    const hydrated = await hydrateItemsByIds([parentId]);
    if (hydrated[0]) return hydrated[0];
  }
  if (item.parentKey) {
    try {
      const byKey = await Zotero.Items.getByLibraryAndKeyAsync(item.libraryID, item.parentKey);
      if (byKey) return byKey;
    } catch {
      // Non-fatal
    }
  }
  return null;
}

async function resolvePaperAttachmentsForSearch(
  query: AnnotationSearchQuery,
  libraryIDOverride?: number,
): Promise<{ paper: Zotero.Item; attachments: Zotero.Item[] } | null> {
  const candidateLibraries = collectCandidateLibraryIds(query.libraryID ?? libraryIDOverride);
  const candidateKeys = [query.attachmentKey, query.itemKey].filter(
    (k): k is string => Boolean(k && k.trim()),
  );
  if (candidateKeys.length === 0) return null;

  let resolvedPaper: Zotero.Item | null = null;
  const attachmentById = new Map<number, Zotero.Item>();

  const addAttachment = (att: Zotero.Item | null | undefined) => {
    if (!att || att.deleted || typeof att.id !== "number") return;
    attachmentById.set(att.id, att);
  };

  for (const libId of candidateLibraries) {
    for (const key of candidateKeys) {
      try {
        const item = await Zotero.Items.getByLibraryAndKeyAsync(libId, key);
        if (!item || item.deleted) continue;
        if (item.isAttachment?.()) {
          addAttachment(item);
          if (!resolvedPaper) {
            const parent = await resolveItemParentAsync(item);
            resolvedPaper =
              parent && !parent.deleted && parent.isRegularItem?.() ? parent : item;
          }
        } else if (item.isRegularItem?.() || typeof item.getAttachments === "function") {
          if (!resolvedPaper) {
            resolvedPaper = item;
          }
        }
      } catch {
        // Try next candidate
      }
    }
    if (resolvedPaper) break;
  }

  // Fallback: match against currently open Zotero Reader tabs directly
  if (!resolvedPaper && attachmentById.size === 0) {
    try {
      const readerApi = Zotero.Reader as unknown as { _readers?: ZoteroReaderCompat[] };
      for (const r of readerApi?._readers ?? []) {
        if (!r || r._isTabClosed || typeof r.itemID !== "number") continue;
        const hydrated = await hydrateItemsByIds([r.itemID]);
        const att = hydrated[0];
        if (!att || att.deleted) continue;
        if (
          (query.attachmentKey && att.key === query.attachmentKey) ||
          (query.itemKey && (att.key === query.itemKey || att.parentKey === query.itemKey))
        ) {
          addAttachment(att);
          const parent = await resolveItemParentAsync(att);
          resolvedPaper = parent && !parent.deleted && parent.isRegularItem?.() ? parent : att;
          break;
        }
      }
    } catch {
      // Non-fatal
    }
  }

  if (!resolvedPaper && attachmentById.size === 0) {
    return null;
  }

  // Expand all non-deleted child file attachments of the resolved paper
  if (resolvedPaper && typeof resolvedPaper.getAttachments === "function") {
    try {
      const loadable = resolvedPaper as Zotero.Item & {
        loadDataType?: (type: string) => Promise<void>;
        loadAllData?: () => Promise<void>;
      };
      if (typeof loadable.loadDataType === "function") {
        await loadable.loadDataType("childItems").catch(() => {});
      }
      const attIds = resolvedPaper.getAttachments(false) ?? [];
      const hydratedAtts = await hydrateItemsByIds(attIds);
      for (const att of hydratedAtts) {
        if (!att || att.deleted) continue;
        const mime = String(att.attachmentContentType ?? "").toLowerCase();
        if (
          att.isPDFAttachment?.() ||
          mime === "application/pdf" ||
          mime.includes("epub") ||
          mime.includes("html") ||
          typeof (att as Zotero.Item & { getAnnotations?: unknown }).getAnnotations === "function"
        ) {
          addAttachment(att);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  const paper = resolvedPaper ?? Array.from(attachmentById.values())[0]!;
  return {
    paper,
    attachments: Array.from(attachmentById.values()),
  };
}

function buildRecordFromZoteroAnnotation(
  ann: Zotero.Item,
  attachment: Zotero.Item,
  paper: Zotero.Item,
  paperMeta: {
    paperTitle: string;
    authorsSummary: string;
    year?: string;
    collectionKeys: string[];
  },
): AnnotationSearchResult {
  const { pageIndex, pageNumber, rects } = parseAnnotationPosition(ann);
  const rawColor = String(ann.annotationColor ?? "#ffd400");
  const { hex, name: colorName } = normalizeAnnotationColor(rawColor);

  let tags: string[] = [];
  try {
    tags = (ann.getTags?.() ?? [])
      .map((t) => (typeof t === "string" ? t : t?.tag ?? ""))
      .filter((t) => Boolean(t) && !t.startsWith("_ai_"));
  } catch {
    // Non-fatal: keep empty tags if tag data is unavailable
  }

  const rawDate = String(
    (ann as unknown as { dateModified?: string; dateAdded?: string }).dateModified ??
      (ann as unknown as { dateAdded?: string }).dateAdded ??
      "",
  );
  const sortIndex = String(
    (ann as unknown as { annotationSortIndex?: string }).annotationSortIndex ?? "",
  );

  return {
    annotationKey: ann.key,
    itemKey: paper.key,
    libraryID: attachment.libraryID || paper.libraryID,
    attachmentKey: attachment.key,
    paperTitle: paperMeta.paperTitle,
    authorsSummary: paperMeta.authorsSummary,
    year: paperMeta.year,
    collectionKeys: paperMeta.collectionKeys,
    annotationType: normalizeAnnotationKind(ann.annotationType),
    color: hex,
    colorName,
    pageNumber,
    pageIndex,
    ...(rects ? { rects } : {}),
    ...(sortIndex ? { sortIndex } : {}),
    text: String(ann.annotationText ?? "").trim(),
    comment: String(ann.annotationComment ?? "").trim(),
    tags,
    dateModified: rawDate,
  };
}

interface LiveReaderAnnotationLike {
  id?: string;
  type?: string;
  color?: string;
  text?: string;
  comment?: string;
  pageLabel?: string;
  sortIndex?: string;
  dateModified?: string;
  tags?: Array<string | { name?: string; tag?: string }>;
  readOnly?: boolean;
  isExternal?: boolean;
  position?: {
    pageIndex?: number;
    rects?: ArrayLike<ArrayLike<number>>;
  };
}

function collectLiveReaderAnnotationsForAttachment(
  win: Window | null | undefined,
  attachment: Zotero.Item,
  paper: Zotero.Item,
  paperMeta: {
    paperTitle: string;
    authorsSummary: string;
    year?: string;
    collectionKeys: string[];
  },
  existingKeys: Set<string>,
): AnnotationSearchResult[] {
  const extra: AnnotationSearchResult[] = [];
  try {
    const reader = findReaderForAttachment(win, attachment.id) as (ZoteroReaderCompat & {
      _internalReader?: {
        _state?: { annotations?: ArrayLike<LiveReaderAnnotationLike> };
        _annotationManager?: { _annotations?: ArrayLike<LiveReaderAnnotationLike> };
      };
    }) | null;
    const rawList =
      reader?._internalReader?._state?.annotations ??
      reader?._internalReader?._annotationManager?._annotations;
    if (!rawList || typeof rawList.length !== "number") return extra;

    for (let i = 0; i < rawList.length; i += 1) {
      try {
        const ra = rawList[i];
        if (!ra) continue;
        const key = String(ra.id ?? "").trim() || `ext-${attachment.key}-${i}`;
        if (existingKeys.has(key)) continue;

        let pageIndex =
          typeof ra.position?.pageIndex === "number" && ra.position.pageIndex >= 0
            ? Math.floor(ra.position.pageIndex)
            : -1;
        if (pageIndex < 0) {
          const parsedLabel = Number.parseInt(String(ra.pageLabel ?? ""), 10);
          pageIndex = Number.isFinite(parsedLabel) && parsedLabel > 0 ? parsedLabel - 1 : 0;
        }
        const pageNumber = pageIndex + 1;

        let rects: Array<[number, number, number, number]> | undefined;
        const rawRects = ra.position?.rects;
        if (rawRects && typeof rawRects.length === "number" && rawRects.length > 0) {
          const parsedRects: Array<[number, number, number, number]> = [];
          for (let rIdx = 0; rIdx < rawRects.length; rIdx += 1) {
            const r = rawRects[rIdx];
            if (!r || typeof r.length !== "number" || r.length < 4) continue;
            const x1 = Number(r[0]);
            const y1 = Number(r[1]);
            const x2 = Number(r[2]);
            const y2 = Number(r[3]);
            if (
              Number.isFinite(x1) &&
              Number.isFinite(y1) &&
              Number.isFinite(x2) &&
              Number.isFinite(y2)
            ) {
              parsedRects.push([x1, y1, x2, y2]);
            }
          }
          if (parsedRects.length > 0) rects = parsedRects;
        }

        const { hex, name: colorName } = normalizeAnnotationColor(String(ra.color ?? "#ffd400"));
        const tags: string[] = [];
        if (ra.tags && typeof ra.tags.length === "number") {
          for (let tIdx = 0; tIdx < ra.tags.length; tIdx += 1) {
            const rawTag = ra.tags[tIdx];
            const tagName =
              typeof rawTag === "string"
                ? rawTag
                : String(rawTag?.name ?? rawTag?.tag ?? "").trim();
            if (tagName && !tagName.startsWith("_ai_")) {
              tags.push(tagName);
            }
          }
        }

        existingKeys.add(key);
        extra.push({
          annotationKey: key,
          itemKey: paper.key,
          libraryID: attachment.libraryID || paper.libraryID,
          attachmentKey: attachment.key,
          paperTitle: paperMeta.paperTitle,
          authorsSummary: paperMeta.authorsSummary,
          year: paperMeta.year,
          collectionKeys: paperMeta.collectionKeys,
          annotationType: normalizeAnnotationKind(ra.type),
          color: hex,
          colorName,
          pageNumber,
          pageIndex,
          ...(rects ? { rects } : {}),
          ...(ra.sortIndex ? { sortIndex: String(ra.sortIndex) } : {}),
          text: String(ra.text ?? "").trim(),
          comment: String(ra.comment ?? "").trim(),
          tags,
          dateModified: String(ra.dateModified ?? ""),
          ...(ra.readOnly || ra.isExternal ? { isExternal: true } : {}),
        });
      } catch {
        // Skip unreadable Xray entry
      }
    }
  } catch {
    // Non-fatal
  }
  return extra;
}

function summarizePaperAuthors(paper: Zotero.Item): string {
  try {
    const creators = paper.getCreators?.() ?? [];
    return creators
      .map((c) => [c.firstName, c.lastName].filter(Boolean).join(" ").trim())
      .filter(Boolean)
      .join(", ");
  } catch {
    return "";
  }
}

function getPaperCollectionKeys(paper: Zotero.Item): string[] {
  try {
    const colIds = paper.getCollections?.() ?? [];
    const keys: string[] = [];
    for (const id of colIds) {
      const col = Zotero.Collections.get(id);
      if (col && !col.deleted) {
        keys.push(col.key);
      }
    }
    return keys;
  } catch {
    return [];
  }
}

class AnnotationManager {
  private readonly proposals = new Map<string, ApprovalProposal>();
  private readonly inFlightProposalIds = new Set<string>();

  public getProposal(proposalId: string): ApprovalProposal | undefined {
    return this.proposals.get(proposalId);
  }

  /**
   * Phase 1 (`propose()`): Resolves PDF.js text-layer spans and computes exact Zotero native
   * `annotationPosition` JSON rects without writing anything to the Zotero database (`FR-5.1`).
   */
  public async proposePdfAnnotations(
    win: Window,
    input: {
      itemKey: string;
      libraryID?: number;
      summary?: string;
      annotations: ProposeAnnotationSpec[];
    },
  ): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    if (typeof Zotero === "undefined") {
      return { error: "Zotero host is unavailable." };
    }
    if (!input.annotations || input.annotations.length === 0) {
      return { error: "No annotations were specified to propose." };
    }

    const resolved = await resolvePdfAttachment(input.itemKey, input.libraryID);
    if (!resolved) {
      return {
        error: "Could not find a PDF attachment for this paper to annotate.",
      };
    }

    const { paper, attachment } = resolved;
    const paperTitle = String(paper.getField?.("title") ?? "Untitled paper").trim();
    const { reader, viewerWin, pdfApp, pdfDoc } = await ensurePdfContextLoaded(win, attachment);
    const readerPageInfo = getReaderPageInfo(reader);
    const maxRequestedPage = input.annotations.reduce(
      (maxP, spec) => Math.max(maxP, Math.round(Number(spec.pageNumber) || 1)),
      1,
    );
    const numPages = Math.max(
      1,
      Number(pdfDoc?.numPages ?? 0) ||
        Number(pdfApp?.pagesCount ?? 0) ||
        Number(readerPageInfo.totalPages ?? 0) ||
        maxRequestedPage,
    );

    // Cache fetched page text contents within this batch proposal
    type CachedPageData = {
      items: PdfTextItemLike[];
      height: number;
      viewBox: [number, number, number, number];
    };
    const pageCache = new Map<number, CachedPageData | null>();
    let loggedLoadWarning = false;

    const loadPage = async (pageNum: number): Promise<CachedPageData | null> => {
      if (pageNum < 1 || pageNum > numPages) return null;
      if (pageCache.has(pageNum)) {
        return pageCache.get(pageNum) ?? null;
      }

      const pageView = pdfApp?.pdfViewer?._pages?.[pageNum - 1] ?? null;

      // Strategy A: Primary PDF.js `pdfDoc.getPage(pageNum)` using Xray-safe `page.view` & cloned text items
      if (pdfDoc && typeof pdfDoc.getPage === "function") {
        try {
          const page = await pdfDoc.getPage(pageNum);
          const dims = readPdfPageDimensions(page, viewerWin, pageView);
          const tc = await page.getTextContent();
          const items = clonePdfTextItems(tc?.items);
          if (items.length > 0) {
            const entry: CachedPageData = { items, height: dims.height, viewBox: dims.viewBox };
            pageCache.set(pageNum, entry);
            return entry;
          }
        } catch (err) {
          if (!loggedLoadWarning) {
            loggedLoadWarning = true;
            logger.debug(`PDF.js getPage(${pageNum}) extraction failed: ${formatZoteroError(err)}`);
          }
        }
      }

      // Strategy B: Fallback to viewer's already-instantiated `pdfViewer._pages[i].pdfPage`
      if (pageView?.pdfPage && typeof pageView.pdfPage.getTextContent === "function") {
        try {
          const dims = readPdfPageDimensions(pageView.pdfPage, viewerWin, pageView);
          const tc = await pageView.pdfPage.getTextContent();
          const items = clonePdfTextItems(tc?.items);
          if (items.length > 0) {
            const entry: CachedPageData = { items, height: dims.height, viewBox: dims.viewBox };
            pageCache.set(pageNum, entry);
            return entry;
          }
        } catch (err) {
          logger.debug(`pdfPage fallback for p.${pageNum} failed: ${formatZoteroError(err)}`);
        }
      }

      // Strategy C: Live rendered DOM `.textLayer` spans projected back into PDF user-space coordinates
      try {
        const domEntry = extractPageTextItemsFromDom(viewerWin, pageView, pageNum);
        if (domEntry && domEntry.items.length > 0) {
          pageCache.set(pageNum, domEntry);
          return domEntry;
        }
      } catch (err) {
        logger.debug(`DOM textLayer fallback for p.${pageNum} failed: ${formatZoteroError(err)}`);
      }

      pageCache.set(pageNum, null);
      return null;
    };

    const proposedItems: ProposedPdfAnnotationItem[] = [];

    for (const spec of input.annotations.slice(0, 30)) {
      const quoteText = String(spec.quoteText ?? "").trim();
      if (!quoteText) continue;

      const requestedPage = Math.max(1, Math.min(numPages, Math.round(Number(spec.pageNumber) || 1)));
      const { hex, name: colorName } = normalizeAnnotationColor(spec.color);
      const annotationType: "highlight" | "underline" =
        spec.type === "underline" ? "underline" : "highlight";
      const cleanTags = Array.isArray(spec.tags)
        ? spec.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8)
        : undefined;

      // Try requested page first, then neighboring ±1 pages, then expand across the document (handles printed vs PDF page offset!)
      const candidatePages: number[] = [requestedPage];
      if (requestedPage > 1) candidatePages.push(requestedPage - 1);
      if (requestedPage < numPages) candidatePages.push(requestedPage + 1);
      const maxScanPages = Math.min(numPages, 40);
      for (let p = 1; p <= maxScanPages; p += 1) {
        if (!candidatePages.includes(p)) {
          candidatePages.push(p);
        }
      }

      let matchedPageNum = requestedPage;
      let matchedRects: Array<[number, number, number, number]> | null = null;
      let sortIndex = buildZoteroSortIndex(requestedPage - 1, 0, 100);
      let confidence = 0;

      for (const pNum of candidatePages) {
        const pageData = await loadPage(pNum);
        if (!pageData) continue;
        const computed = computePdfRectsFromTextItems(
          quoteText,
          pageData.items,
          pNum - 1,
          pageData.height,
          pageData.viewBox,
        );
        if (computed && computed.rects.length > 0 && computed.confidence > confidence) {
          matchedPageNum = pNum;
          matchedRects = computed.rects;
          sortIndex = computed.sortIndex;
          confidence = computed.confidence;
          if (confidence >= 0.95 || (pNum === requestedPage && confidence >= 0.9)) {
            break;
          }
        }
      }

      if (!matchedRects) {
        logger.debug(
          `Annotation quote fell back to page anchor on p.${matchedPageNum} (pdfDoc=${Boolean(pdfDoc)}, viewerWin=${Boolean(viewerWin)}): "${quoteText.slice(0, 80)}"`,
        );
        // Fallback page-top anchor when PDF lacks a matching text layer (clearly marked low confidence)
        matchedRects = [[72, 700, 520, 718]];
        sortIndex = buildZoteroSortIndex(matchedPageNum - 1, 0, 74);
        confidence = 0.2;
      }

      proposedItems.push({
        id: `ann-${createUuid().slice(0, 10)}`,
        itemKey: paper.key,
        attachmentKey: attachment.key,
        libraryID: attachment.libraryID,
        paperTitle,
        annotationType,
        color: hex,
        colorName,
        pageNumber: matchedPageNum,
        pageIndex: Math.max(0, matchedPageNum - 1),
        text: quoteText,
        comment: spec.comment?.trim() || undefined,
        tags: cleanTags && cleanTags.length > 0 ? cleanTags : undefined,
        rects: matchedRects,
        sortIndex,
        matchConfidence: confidence,
        selected: true,
      });
    }

    if (proposedItems.length === 0) {
      return { error: "No valid annotation quotes could be prepared." };
    }

    const now = Date.now();
    const proposal: ApprovalProposal = {
      id: `prop-${createUuid().slice(0, 12)}`,
      kind: "create_annotations",
      title: `Create ${proposedItems.length} PDF ${proposedItems.length === 1 ? "Annotation" : "Annotations"}`,
      summary:
        input.summary?.trim() ||
        `Add ${proposedItems.length} native Zotero highlight${proposedItems.length === 1 ? "" : "s"} to "${paperTitle}"`,
      status: "pending",
      libraryID: attachment.libraryID || input.libraryID || Zotero.Libraries.userLibraryID,
      items: proposedItems,
      createdAt: now,
      updatedAt: now,
    };

    this.proposals.set(proposal.id, proposal);
    return { proposal };
  }

  /**
   * Phase 2 (`commit()`): Executes ONLY after explicit user approval on the Approval Card.
   * Writes real native Zotero `annotation` items atomically inside `Zotero.DB.executeTransaction`
   * and captures created item IDs for one-click Undo Batch (`FR-5.1` & `FR-7.1`).
   */
  public async commitAnnotationProposal(
    proposalId: string,
    selectedItemIds?: string[],
    fallbackProposal?: ApprovalProposal,
  ): Promise<ApprovalProposal | null> {
    if (this.inFlightProposalIds.has(proposalId)) {
      return this.proposals.get(proposalId) ?? fallbackProposal ?? null;
    }
    const existing = this.proposals.get(proposalId) ?? fallbackProposal;
    if (!existing) {
      return null;
    }
    if (existing.status === "committed") {
      return existing;
    }
    this.inFlightProposalIds.add(proposalId);
    try {
      return await this.commitAnnotationProposalInternal(existing, selectedItemIds);
    } finally {
      this.inFlightProposalIds.delete(proposalId);
    }
  }

  private async commitAnnotationProposalInternal(
    existing: ApprovalProposal,
    selectedItemIds?: string[],
  ): Promise<ApprovalProposal | null> {

    const selectedSet = selectedItemIds ? new Set(selectedItemIds) : null;
    const toCreate = existing.items.filter((it) =>
      selectedSet ? selectedSet.has(it.id) : it.selected !== false,
    );

    if (toCreate.length === 0) {
      const updated: ApprovalProposal = {
        ...existing,
        status: "pending",
        error: "Select at least one annotation before approving.",
        updatedAt: Date.now(),
      };
      this.proposals.set(updated.id, updated);
      return updated;
    }

    const defaultLibraryID = Zotero.Libraries.userLibraryID;
    const createdIds: number[] = [];
    const createdKeys: string[] = [];

    try {
      // Pre-resolve attachment items outside transaction
      const attByKey = new Map<string, Zotero.Item>();
      for (const item of toCreate) {
        const itemLibId = item.libraryID ?? defaultLibraryID;
        const mapKey = `${itemLibId}:${item.attachmentKey}`;
        if (!attByKey.has(mapKey)) {
          const att = await Zotero.Items.getByLibraryAndKeyAsync(itemLibId, item.attachmentKey);
          if (!att || att.deleted) {
            throw new Error(`PDF attachment "${item.attachmentKey}" not found in Zotero library.`);
          }
          attByKey.set(mapKey, att);
        }
      }

      const allTags = toCreate.flatMap((it) => it.tags ?? []);
      const dbApi = Zotero.DB as unknown as {
        executeTransaction?: (fn: () => Promise<void>) => Promise<void>;
      };

      const writeBatch = async () => {
        createdIds.length = 0;
        createdKeys.length = 0;
        for (const item of toCreate) {
          const itemLibId = item.libraryID ?? defaultLibraryID;
          const att = attByKey.get(`${itemLibId}:${item.attachmentKey}`);
          if (!att) continue;

          const ann = new Zotero.Item("annotation") as Zotero.Item & {
            parentID?: number;
            annotationType?: string;
            annotationColor?: string;
            annotationText?: string;
            annotationComment?: string;
            annotationPageLabel?: string;
            annotationSortIndex?: string;
            annotationPosition?: string;
            save?: (opts?: { skipSelect?: boolean }) => Promise<number>;
          };

          ann.libraryID = att.libraryID || itemLibId;
          ann.parentID = att.id;
          ann.annotationType = item.annotationType;
          ann.annotationColor = item.color;
          ann.annotationText = item.text;
          ann.annotationComment = item.comment ?? "";
          ann.annotationPageLabel = String(item.pageNumber);
          ann.annotationSortIndex = item.sortIndex;
          ann.annotationPosition = JSON.stringify({
            pageIndex: item.pageIndex,
            rects: item.rects,
          });

          for (const tag of item.tags ?? []) {
            ann.addTag?.(tag);
          }

          const savedId =
            typeof dbApi?.executeTransaction === "function" && typeof ann.save === "function"
              ? await ann.save({ skipSelect: true })
              : await ann.saveTx();

          const finalId = typeof ann.id === "number" && ann.id > 0 ? ann.id : Number(savedId);
          if (Number.isInteger(finalId) && finalId > 0) {
            createdIds.push(finalId);
          }
          if (ann.key) {
            createdKeys.push(ann.key);
          }
        }
      };

      await runTransactionWithTagRetry(allTags, writeBatch);

      const updated: ApprovalProposal = {
        ...existing,
        status: "committed",
        items: existing.items.map((it) => ({
          ...it,
          selected: selectedSet ? selectedSet.has(it.id) : it.selected !== false,
        })),
        createdAnnotationIds: createdIds,
        createdAnnotationKeys: createdKeys,
        error: undefined,
        updatedAt: Date.now(),
      };
      this.proposals.set(updated.id, updated);
      logger.debug(`Committed Prism annotation batch ${updated.id} (${createdIds.length} items)`);
      return updated;
    } catch (err) {
      logger.error(err, `Failed committing annotation proposal ${existing.id}`);
      const failed: ApprovalProposal = {
        ...existing,
        status: "pending",
        error: formatZoteroError(err),
        updatedAt: Date.now(),
      };
      this.proposals.set(failed.id, failed);
      return failed;
    }
  }

  public rejectAnnotationProposal(
    proposalId: string,
    fallbackProposal?: ApprovalProposal,
  ): ApprovalProposal | null {
    const existing = this.proposals.get(proposalId) ?? fallbackProposal;
    if (!existing) return null;
    const updated: ApprovalProposal = {
      ...existing,
      status: "rejected",
      error: undefined,
      updatedAt: Date.now(),
    };
    this.proposals.set(updated.id, updated);
    return updated;
  }

  /**
   * One-click atomic Undo Batch: permanently erases the exact annotations written by `commit()`
   * and immediately synchronizes any open Zotero PDF Reader tabs so highlights vanish on screen.
   */
  public async undoAnnotationProposal(
    proposalId: string,
    fallbackProposal?: ApprovalProposal,
  ): Promise<ApprovalProposal | null> {
    if (this.inFlightProposalIds.has(proposalId)) {
      return this.proposals.get(proposalId) ?? fallbackProposal ?? null;
    }
    const inMemory = this.proposals.get(proposalId);
    const existing = inMemory ?? fallbackProposal;
    if (!existing) return null;
    if (existing.status !== "committed") {
      return existing;
    }
    this.inFlightProposalIds.add(proposalId);
    try {
      return await this.undoAnnotationProposalInternal(inMemory, existing, fallbackProposal);
    } finally {
      this.inFlightProposalIds.delete(proposalId);
    }
  }

  private async undoAnnotationProposalInternal(
    inMemory: ApprovalProposal | undefined,
    existing: ApprovalProposal,
    fallbackProposal?: ApprovalProposal,
  ): Promise<ApprovalProposal | null> {

    const candidateKeys = new Set<string>([
      ...(inMemory?.createdAnnotationKeys ?? []),
      ...(fallbackProposal?.createdAnnotationKeys ?? []),
    ]);
    const candidateIds = new Set<number>([
      ...(inMemory?.createdAnnotationIds ?? []),
      ...(fallbackProposal?.createdAnnotationIds ?? []),
    ]);

    if (candidateKeys.size === 0 && candidateIds.size === 0) {
      const errored: ApprovalProposal = {
        ...existing,
        error: "No created annotation references were found to undo.",
        updatedAt: Date.now(),
      };
      this.proposals.set(errored.id, errored);
      return errored;
    }

    const candidateLibraries = Array.from(
      new Set<number>([
        ...existing.items
          .map((it) => it.libraryID)
          .filter((id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0),
        Zotero.Libraries.userLibraryID,
      ]),
    );
    const expectedAttachmentKeys = new Set<string>(
      existing.items.map((it) => it.attachmentKey).filter(Boolean),
    );

    const idsToErase = new Set<number>();
    const keysToUnset = new Set<string>(candidateKeys);
    const affectedAttachmentIds = new Set<number>();

    // 1. Primary lookup by globally unique `createdAnnotationKeys` (cross-device safe;
    //    intentionally includes already-trashed items so they are permanently purged).
    for (const key of candidateKeys) {
      for (const libId of candidateLibraries) {
        try {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libId, key);
          if (item && (!item.isAnnotation || item.isAnnotation())) {
            idsToErase.add(item.id);
            if (item.key) keysToUnset.add(item.key);
            const parentId = (item as Zotero.Item & { parentID?: number }).parentID ?? item.parentItemID;
            if (typeof parentId === "number" && parentId > 0) {
              affectedAttachmentIds.add(parentId);
            }
            break;
          }
        } catch {
          // Try next library or ignore already-erased item
        }
      }
    }

    // 2. Fallback lookup by numeric `createdAnnotationIds` ONLY for IDs not resolved via keys,
    //    strictly guarded by `isAnnotation()` + matching key/parent attachment to avoid touching unrelated items.
    if (idsToErase.size < Math.max(candidateKeys.size, candidateIds.size)) {
      const itemsApi = Zotero.Items as unknown as {
        getAsync?: (id: number) => Promise<Zotero.Item | false | undefined>;
        get?: (id: number) => Zotero.Item | false | undefined;
      };
      for (const id of candidateIds) {
        if (idsToErase.has(id)) continue;
        try {
          const raw =
            typeof itemsApi.getAsync === "function"
              ? await itemsApi.getAsync(id)
              : itemsApi.get?.(id);
          const item = raw && typeof raw === "object" ? (raw as Zotero.Item) : null;
          if (!item) continue;
          if (typeof item.isAnnotation === "function" && !item.isAnnotation()) continue;
          if (candidateKeys.size > 0 && item.key && !candidateKeys.has(item.key)) continue;
          if (
            candidateKeys.size === 0 &&
            expectedAttachmentKeys.size > 0 &&
            item.parentKey &&
            !expectedAttachmentKeys.has(item.parentKey)
          ) {
            continue;
          }
          idsToErase.add(item.id);
          if (item.key) keysToUnset.add(item.key);
          const parentId = (item as Zotero.Item & { parentID?: number }).parentID ?? item.parentItemID;
          if (typeof parentId === "number" && parentId > 0) {
            affectedAttachmentIds.add(parentId);
          }
        } catch {
          // Ignore already-erased item
        }
      }
    }

    // Also resolve parent attachment IDs from proposal items so open reader sync can always target them
    if (affectedAttachmentIds.size === 0) {
      for (const attKey of expectedAttachmentKeys) {
        for (const libId of candidateLibraries) {
          try {
            const att = await Zotero.Items.getByLibraryAndKeyAsync(libId, attKey);
            if (att && typeof att.id === "number" && att.id > 0) {
              affectedAttachmentIds.add(att.id);
              break;
            }
          } catch {
            // Non-fatal
          }
        }
      }
    }

    try {
      const eraseList = Array.from(idsToErase);
      if (eraseList.length > 0) {
        await eraseZoteroItemsPermanently(eraseList);
      }

      // Proactively unset removed annotations in any open Zotero PDF Reader tabs (idempotent
      // alongside Zotero.Notifier `'delete'`, ensuring stale/previously-trashed highlights vanish too).
      const unsetKeys = Array.from(keysToUnset);
      if (unsetKeys.length > 0) {
        try {
          const readerApi = Zotero.Reader as unknown as {
            _readers?: Array<
              ZoteroReaderCompat & {
                annotationItemIDs?: number[];
                unsetAnnotations?: (keys: string[]) => Promise<void> | void;
              }
            >;
          };
          for (const reader of readerApi?._readers ?? []) {
            if (!reader) continue;
            if (
              affectedAttachmentIds.size > 0 &&
              typeof reader.itemID === "number" &&
              !affectedAttachmentIds.has(reader.itemID)
            ) {
              continue;
            }
            if (Array.isArray(reader.annotationItemIDs) && idsToErase.size > 0) {
              reader.annotationItemIDs = reader.annotationItemIDs.filter((id) => !idsToErase.has(id));
            }
            if (typeof reader.unsetAnnotations === "function") {
              await reader.unsetAnnotations(unsetKeys);
            }
          }
        } catch (readerErr) {
          logger.debug(`Non-fatal open reader annotation unset sync: ${formatZoteroError(readerErr)}`);
        }
      }

      const updated: ApprovalProposal = {
        ...existing,
        status: "undone",
        createdAnnotationIds: [],
        createdAnnotationKeys: [],
        error: undefined,
        updatedAt: Date.now(),
      };
      this.proposals.set(updated.id, updated);
      logger.debug(`Undid Prism annotation batch ${updated.id} (${eraseList.length} permanently erased)`);
      return updated;
    } catch (err) {
      logger.error(err, `Failed undoing annotation proposal ${existing.id}`);
      const errored: ApprovalProposal = {
        ...existing,
        error: formatZoteroError(err),
        updatedAt: Date.now(),
      };
      this.proposals.set(errored.id, errored);
      return errored;
    }
  }

  /**
   * Paper-scoped annotation search: loads EVERY non-deleted annotation on all attachments of the
   * currently opened paper directly from SQLite `itemAnnotations`, `attachment.getAnnotations(false)`,
   * and live Zotero Reader state (covering manual, AI-created, Group Library, and embedded PDF annotations).
   */
  public async searchPaperAnnotations(
    win: Window | null | undefined,
    query: AnnotationSearchQuery,
    libraryIDOverride?: number,
  ): Promise<{
    results: AnnotationSearchResult[];
    collections: Array<{ key: string; name: string }>;
    tags: string[];
  }> {
    if (typeof Zotero === "undefined") {
      return { results: [], collections: [], tags: [] };
    }

    const resolved = await resolvePaperAttachmentsForSearch(query, libraryIDOverride);
    if (!resolved || resolved.attachments.length === 0) {
      return { results: [], collections: [], tags: [] };
    }

    const { paper, attachments } = resolved;
    const authorYear = formatAuthorYear(paper);
    const yearMatch = authorYear?.match(/\b(19|20)\d{2}\b/)?.[0];
    const paperMeta = {
      paperTitle: String(
        paper.getField?.("title") ?? attachments[0]?.attachmentFilename ?? "Untitled",
      ),
      authorsSummary: summarizePaperAuthors(paper) || (authorYear ?? ""),
      year: yearMatch,
      collectionKeys: getPaperCollectionKeys(paper),
    };

    const records: AnnotationSearchResult[] = [];
    const seenKeys = new Set<string>();
    const seenTags = new Set<string>();

    const dbApi = Zotero.DB as unknown as {
      columnQueryAsync?: (sql: string, params?: unknown[]) => Promise<number[]>;
    };

    for (const attachment of attachments) {
      const attachmentAnnotationItems = new Map<string, Zotero.Item>();

      // Source A: Direct SQLite query on `itemAnnotations` (authoritative across Zotero 7–10,
      // immune to unloaded `childItems` caches or `Zotero.Search` quirks).
      if (typeof dbApi?.columnQueryAsync === "function") {
        try {
          const sql =
            "SELECT A.itemID FROM itemAnnotations A " +
            "WHERE A.parentItemID = ? " +
            "AND A.itemID NOT IN (SELECT itemID FROM deletedItems)";
          const annIds = await dbApi.columnQueryAsync(sql, [attachment.id]);
          const hydrated = await hydrateItemsByIds(annIds ?? []);
          for (const ann of hydrated) {
            if (ann && !ann.deleted && (!ann.isAnnotation || ann.isAnnotation()) && ann.key) {
              attachmentAnnotationItems.set(ann.key, ann);
            }
          }
        } catch (err) {
          logger.debug(
            `Direct SQL annotation lookup failed for attachment ${attachment.key}: ${formatZoteroError(err)}`,
          );
        }
      }

      // Source B: `attachment.getAnnotations(false)` (ensures childItems-cached or mocked annotations are included)
      try {
        const loadable = attachment as Zotero.Item & {
          loadDataType?: (type: string) => Promise<void>;
          getAnnotations?: (includeTrashed?: boolean) => Zotero.Item[];
        };
        if (typeof loadable.loadDataType === "function") {
          await loadable.loadDataType("childItems").catch(() => {});
        }
        const fromAttachment = loadable.getAnnotations?.(false) ?? [];
        for (const ann of fromAttachment) {
          if (ann && !ann.deleted && (!ann.isAnnotation || ann.isAnnotation()) && ann.key) {
            if (!attachmentAnnotationItems.has(ann.key)) {
              attachmentAnnotationItems.set(ann.key, ann);
            }
          }
        }
      } catch (err) {
        logger.debug(
          `attachment.getAnnotations() fallback skipped for ${attachment.key}: ${formatZoteroError(err)}`,
        );
      }

      for (const ann of attachmentAnnotationItems.values()) {
        if (seenKeys.has(ann.key)) continue;
        try {
          const loadableAnn = ann as Zotero.Item & {
            isLoaded?: () => boolean;
            loadAllData?: () => Promise<void>;
          };
          if (typeof loadableAnn.loadAllData === "function") {
            if (typeof loadableAnn.isLoaded !== "function" || !loadableAnn.isLoaded()) {
              await loadableAnn.loadAllData().catch(() => {});
            }
          }
          const rec = buildRecordFromZoteroAnnotation(ann, attachment, paper, paperMeta);
          seenKeys.add(rec.annotationKey);
          for (const tg of rec.tags) seenTags.add(tg);
          records.push(rec);
        } catch {
          // Skip malformed annotation
        }
      }

      // Source C: Open Zotero Reader live state (captures embedded/read-only PDF annotations
      // and any freshly created in-memory annotations pending debounced save).
      const liveExtras = collectLiveReaderAnnotationsForAttachment(
        win,
        attachment,
        paper,
        paperMeta,
        seenKeys,
      );
      for (const rec of liveExtras) {
        for (const tg of rec.tags) seenTags.add(tg);
        records.push(rec);
      }
    }

    const effectiveQuery: AnnotationSearchQuery = {
      ...query,
      itemKey: paper.key,
      limit: Math.min(500, Math.max(1, query.limit ?? 500)),
    };

    return {
      results: filterAndRankAnnotations(records, effectiveQuery),
      collections: [],
      tags: Array.from(seenTags).sort((a, b) => a.localeCompare(b)),
    };
  }

  /**
   * Multi-facet annotation search (`FR-5.2`).
   * Delegates directly to `searchPaperAnnotations` whenever scoped to a paper/attachment;
   * otherwise scans the library via direct SQLite `itemAnnotations` + async hydration.
   */
  public async searchLibraryAnnotations(
    query: AnnotationSearchQuery,
    libraryIDOverride?: number,
  ): Promise<{
    results: AnnotationSearchResult[];
    collections: Array<{ key: string; name: string }>;
    tags: string[];
  }> {
    if (typeof Zotero === "undefined") {
      return { results: [], collections: [], tags: [] };
    }

    if (query.itemKey?.trim() || query.attachmentKey?.trim()) {
      const mainWin =
        typeof Zotero.getMainWindow === "function" ? Zotero.getMainWindow() : undefined;
      return this.searchPaperAnnotations(mainWin, query, libraryIDOverride);
    }

    const libraryID = query.libraryID ?? libraryIDOverride ?? Zotero.Libraries.userLibraryID;
    let annotationItems: Zotero.Item[] = [];

    // Path A: Direct SQLite query on `itemAnnotations` for the target library (complete & fast)
    const dbApi = Zotero.DB as unknown as {
      columnQueryAsync?: (sql: string, params?: unknown[]) => Promise<number[]>;
    };
    if (typeof dbApi?.columnQueryAsync === "function") {
      try {
        const sql =
          "SELECT A.itemID FROM itemAnnotations A " +
          "JOIN items I USING (itemID) " +
          "WHERE I.libraryID = ? " +
          "AND A.itemID NOT IN (SELECT itemID FROM deletedItems)";
        const ids = await dbApi.columnQueryAsync(sql, [libraryID]);
        annotationItems = (await hydrateItemsByIds(ids ?? [])).filter(
          (it) => it && !it.deleted && (!it.isAnnotation || it.isAnnotation()),
        );
      } catch (err) {
        logger.debug(`Direct SQL library annotation scan fallback: ${formatZoteroError(err)}`);
      }
    }

    // Path B: Fallback via `Zotero.Items.getAll` when direct SQL isn't available (e.g. unit mocks)
    if (annotationItems.length === 0) {
      try {
        const itemsApi = Zotero.Items as unknown as {
          getAll?: (
            libId: number,
            onlyTopLevel?: boolean,
            includeDeleted?: boolean,
            asIDs?: boolean,
          ) => Promise<Zotero.Item[]>;
        };
        const all =
          typeof itemsApi.getAll === "function"
            ? await itemsApi.getAll(libraryID, false, false, false)
            : [];
        annotationItems = all.filter((it) => it && !it.deleted && it.isAnnotation?.());
      } catch (err) {
        logger.error(err, "Fallback annotation library scan failed");
      }
    }

    // Hydrate annotation records with async parent PDF + grandparent paper resolution
    const records: AnnotationSearchResult[] = [];
    const seenTags = new Set<string>();
    const paperMetaCache = new Map<
      number,
      { paperTitle: string; authorsSummary: string; year?: string; collectionKeys: string[] }
    >();

    for (const ann of annotationItems) {
      try {
        const attachment = await resolveItemParentAsync(ann);
        if (!attachment || attachment.deleted) continue;
        const parentOfAtt = await resolveItemParentAsync(attachment);
        const paper =
          parentOfAtt && !parentOfAtt.deleted && parentOfAtt.isRegularItem?.()
            ? parentOfAtt
            : attachment;
        if (!paper || paper.deleted) continue;

        let paperMeta = paperMetaCache.get(paper.id);
        if (!paperMeta) {
          const authorYear = formatAuthorYear(paper);
          const yearMatch = authorYear?.match(/\b(19|20)\d{2}\b/)?.[0];
          paperMeta = {
            paperTitle: String(paper.getField?.("title") ?? attachment.attachmentFilename ?? "Untitled"),
            authorsSummary: summarizePaperAuthors(paper) || (authorYear ?? ""),
            year: yearMatch,
            collectionKeys: getPaperCollectionKeys(paper),
          };
          paperMetaCache.set(paper.id, paperMeta);
        }

        const rec = buildRecordFromZoteroAnnotation(ann, attachment, paper, paperMeta);
        for (const t of rec.tags) seenTags.add(t);
        records.push(rec);
      } catch {
        // Skip malformed annotation
      }
    }

    const collections: Array<{ key: string; name: string }> = [];
    let effectiveQuery: AnnotationSearchQuery = query;
    try {
      const rawCols = (Zotero.Collections.getByLibrary(libraryID, true) ?? [])
        .filter((col) => Boolean(col && !col.deleted))
        .map((col) => {
          const parentCol = col.parentID ? Zotero.Collections.get(col.parentID) : false;
          return {
            key: col.key,
            name: col.name,
            parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
          };
        });
      for (const col of buildCollectionPaths(rawCols)) {
        collections.push({ key: col.key, name: col.path });
      }
      collections.sort((a, b) => a.name.localeCompare(b.name));

      if (
        query.collectionKey?.trim() &&
        (!query.collectionKeys || query.collectionKeys.length === 0)
      ) {
        const resolved = resolveCollectionReferences([query.collectionKey.trim()], rawCols, {
          createIfMissing: false,
        });
        const matchedKey = resolved.matched[0]?.key ?? query.collectionKey.trim();
        effectiveQuery = {
          ...query,
          collectionKey: matchedKey,
          collectionKeys: getDescendantCollectionKeys(matchedKey, rawCols),
        };
      }
    } catch {
      // Non-fatal
    }

    return {
      results: filterAndRankAnnotations(records, effectiveQuery),
      collections,
      tags: Array.from(seenTags).sort((a, b) => a.localeCompare(b)),
    };
  }

  public destroy(): void {
    this.proposals.clear();
  }
}

export const annotationManager = new AnnotationManager();
