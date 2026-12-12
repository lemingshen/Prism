/**
 * Page-indexed PDF/EPUB text extraction & query-aware evidence catalog builder (FR-4.1 & FR-4.4).
 * Reads exact page text from open PDF.js readers or Zotero's built-in `.zotero-ft-cache` fulltext
 * index without blocking the UI thread, enabling grounded single-paper & cross-paper citations.
 */

import { reconstructPageTextFromPdfItems } from "../core/annotations";
import { computeSinglePaperCharBudget } from "../core/chat/compaction";
import type { EvidenceSource } from "../core/citations";
import { extractHtmlDocumentPages } from "../core/htmlText";
import { buildCollectionPaths, getDescendantCollectionKeys } from "../core/libraryMutations";
import { convertPdfBytesToMarkdownPages } from "../core/pdf2mdAdapter";
import {
  detectReferencesSectionBoundary,
  filterReferencesFromPages,
  queryExplicitlyTargetsReferences,
} from "../core/pdfReferencesFilter";
import type {
  AttachedMentionContext,
  ChatScope,
  ReadingContextSnapshot,
} from "../core/types";
import {
  PRISM_BRIEF_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { logger } from "./logger";
import { readCachedOcrForAttachment } from "./pdfOcrCache";
import { isZoteroItemBlockedForCloudProvider } from "./privacyGuardHost";
import {
  clonePdfTextItems,
  extractReaderDomDocumentPages,
  findReaderForAttachment,
  getReaderDocumentType,
  getReaderPdfDocument,
  getReaderPdfViewerApp,
  getReaderPdfViewerWindow,
  type ZoteroReaderCompat,
} from "./readerAccess";
import { ensurePdfJsSandboxGlobals } from "./unpdfCompat";

export { detectReferencesSectionBoundary, filterReferencesFromPages };

export type PdfExtractionSource =
  | "vision_ocr"
  | "pdf2md"
  | "pdfjs"
  | "reader_dom"
  | "html_snapshot"
  | "dom"
  | "pdfworker"
  | "fulltext_cache"
  | "metadata";

export interface ExtractedPaperPage {
  pageNumber: number;
  pageIndex: number;
  sectionTitle?: string;
  text: string;
}

export interface ExtractedPaperBundle {
  itemKey: string;
  attachmentKey?: string;
  paperTitle: string;
  authorYear?: string;
  totalPages?: number;
  extractionSource?: PdfExtractionSource;
  pages: ExtractedPaperPage[];
}

const SOURCE_PRIORITY: Record<PdfExtractionSource, number> = {
  vision_ocr: 6,
  pdf2md: 5,
  pdfjs: 4,
  reader_dom: 4,
  html_snapshot: 3,
  pdfworker: 3,
  dom: 2,
  fulltext_cache: 1,
  metadata: 0,
};

const MAX_CACHE_ENTRIES = 24;
const MAX_CONCURRENT_PDF_EXTRACTIONS = 2;

const pageCache = new Map<
  string,
  {
    cachedAt: number;
    source: PdfExtractionSource;
    totalPages: number;
    pagesByNumber: Map<number, ExtractedPaperPage>;
  }
>();
const inFlightExtractions = new Map<string, Promise<ExtractedPaperBundle>>();
let activePdfExtractions = 0;
const pdfExtractionWaiters: Array<() => void> = [];

async function acquirePdfExtractionSlot(): Promise<void> {
  if (activePdfExtractions < MAX_CONCURRENT_PDF_EXTRACTIONS) {
    activePdfExtractions += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    pdfExtractionWaiters.push(resolve);
  });
  activePdfExtractions += 1;
}

function releasePdfExtractionSlot(): void {
  activePdfExtractions = Math.max(0, activePdfExtractions - 1);
  const next = pdfExtractionWaiters.shift();
  if (next) next();
}

export interface ExtractPaperBundleOptions {
  /** Skip main-thread `@opendocsg/pdf2md` / `unpdf` conversion and use worker/cache sources only. */
  skipPdf2Md?: boolean;
  /** Cap pages read from an open PDF.js document (defaults to 40). */
  maxPages?: number;
  /** Optional AbortSignal to stop extraction early when switching papers. */
  signal?: AbortSignal;
}

/**
 * Releases cached extracted PDF page text during plugin shutdown (`NFR-2`).
 */
export function clearPaperTextCache(): void {
  pageCache.clear();
  inFlightExtractions.clear();
}

/**
 * Invalidates cached page text for a specific attachment (e.g. after Vision OCR completes or clears).
 */
export function invalidatePaperTextCache(attachmentKey?: string): void {
  if (!attachmentKey) {
    pageCache.clear();
    return;
  }
  pageCache.delete(attachmentKey);
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function mergePagesIntoCache(
  key: string,
  pages: ExtractedPaperPage[],
  source: PdfExtractionSource,
  totalPages: number,
): ExtractedPaperPage[] {
  let entry = pageCache.get(key);
  if (!entry || SOURCE_PRIORITY[source] > SOURCE_PRIORITY[entry.source]) {
    if (!entry && pageCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = pageCache.keys().next().value;
      if (oldestKey) pageCache.delete(oldestKey);
    }
    entry = { cachedAt: Date.now(), source, totalPages, pagesByNumber: new Map() };
    pageCache.set(key, entry);
  }
  entry.cachedAt = Date.now();
  entry.totalPages = Math.max(entry.totalPages, totalPages);
  for (const p of pages) {
    entry.pagesByNumber.set(p.pageNumber, p);
  }
  return Array.from(entry.pagesByNumber.values()).sort((a, b) => a.pageNumber - b.pageNumber);
}

export function formatAuthorYear(item: Zotero.Item): string | undefined {
  try {
    const creators = item.getCreators?.() ?? [];
    const first = creators[0]?.lastName || creators[0]?.firstName || "";
    const rawDate = String(item.getField?.("date") ?? "");
    const year = rawDate.match(/\b(19|20)\d{2}\b/)?.[0] ?? "";
    if (first && year) {
      return creators.length > 2 ? `${first} et al. ${year}` : `${first} ${year}`;
    }
    if (first) return creators.length > 2 ? `${first} et al.` : first;
    if (year) return year;
  } catch {
    // Ignore metadata read issues
  }
  return undefined;
}

function isPrismInternal(item: Zotero.Item): boolean {
  try {
    if (
      item.hasTag?.(PRISM_CHAT_STORE_TAG) ||
      item.hasTag?.(PRISM_CHAT_MEDIA_TAG) ||
      item.hasTag?.(PRISM_WORKSPACE_TAG) ||
      item.hasTag?.(PRISM_BRIEF_TAG)
    ) {
      return true;
    }
    if (item.isNote?.()) {
      return String(item.getNote?.() ?? "").includes('data-prism-chat-store="1"');
    }
  } catch {
    // Ignore
  }
  return false;
}

function resolvePrimaryAttachment(item: Zotero.Item): {
  paper: Zotero.Item;
  attachment: Zotero.Item | null;
} {
  if (item.isAttachment?.()) {
    const parent = item.parentItem;
    return {
      paper: parent && parent.isRegularItem?.() ? parent : item,
      attachment: item,
    };
  }
  const attIds = item.getAttachments?.() ?? [];
  let epubCandidate: Zotero.Item | null = null;
  let htmlCandidate: Zotero.Item | null = null;
  for (const id of attIds) {
    const att = Zotero.Items.get(id);
    if (!att || att.deleted || isPrismInternal(att)) continue;
    const mime = String(att.attachmentContentType ?? "").toLowerCase();
    if (att.isPDFAttachment?.() || mime === "application/pdf") {
      return { paper: item, attachment: att };
    }
    if (!epubCandidate && mime.includes("epub")) {
      epubCandidate = att;
    } else if (!htmlCandidate && (mime.includes("html") || mime.includes("xhtml"))) {
      htmlCandidate = att;
    }
  }
  return { paper: item, attachment: epubCandidate ?? htmlCandidate };
}

export interface RawPdfAttachmentData {
  paper: Zotero.Item;
  attachment: Zotero.Item;
  bytes: Uint8Array;
  filename: string;
  title: string;
  mtimeMs?: number;
}

const MAX_PDF2MD_BYTES = 45 * 1024 * 1024;
const PDF2MD_CONVERSION_TIMEOUT_MS = 12_000;

/**
 * Reads the raw PDF binary bytes directly from disk for a Zotero paper or attachment item.
 * Used both for native raw PDF upload via provider Files APIs and for `@opendocsg/pdf2md`.
 */
export async function readPdfAttachmentBytes(
  itemKey: string,
  libraryIDOverride?: number,
): Promise<RawPdfAttachmentData | null> {
  if (typeof Zotero === "undefined") return null;
  try {
    const libraryID = libraryIDOverride ?? Zotero.Libraries.userLibraryID;
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
    if (!item || item.deleted) return null;

    const { paper, attachment } = resolvePrimaryAttachment(item);
    if (!attachment || attachment.deleted) return null;
    const mime = String(attachment.attachmentContentType ?? "").toLowerCase();
    const isPdf = Boolean(attachment.isPDFAttachment?.() || mime === "application/pdf");
    if (!isPdf) return null;

    const io = (
      globalThis as unknown as {
        IOUtils?: {
          exists: (p: string) => Promise<boolean>;
          read: (p: string) => Promise<Uint8Array>;
          stat?: (p: string) => Promise<{ lastModified?: number; size?: number }>;
        };
      }
    ).IOUtils;
    if (!io || typeof attachment.getFilePathAsync !== "function") return null;

    const filePath = await attachment.getFilePathAsync();
    if (!filePath || !(await io.exists(filePath))) return null;

    let mtimeMs: number | undefined;
    try {
      const st = await io.stat?.(filePath);
      if (typeof st?.lastModified === "number") {
        mtimeMs = st.lastModified;
      }
    } catch {
      // Non-fatal
    }

    const rawBytes = await io.read(filePath);
    if (!rawBytes || rawBytes.byteLength === 0) return null;
    // Copy into clean Uint8Array in current compartment
    const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
    const title = String(paper.getField?.("title") ?? attachment.attachmentFilename ?? "Paper").trim();
    const filename = String(attachment.attachmentFilename ?? `${paper.key}.pdf`).trim() || `${paper.key}.pdf`;

    return {
      paper,
      attachment,
      bytes,
      filename,
      title,
      mtimeMs,
    };
  } catch (err) {
    logger.debug(`Failed reading raw PDF attachment bytes: ${String(err)}`);
    return null;
  }
}

/**
 * Off-the-shelf LLM-tailored PDF-to-Markdown processor (`@opendocsg/pdf2md` + `unpdf`).
 * Converts the raw PDF binary on disk into clean heading/list/paragraph-structured Markdown pages.
 */
async function readPagesWithPdf2Md(
  att: Zotero.Item,
): Promise<{ pages: ExtractedPaperPage[]; totalPages: number }> {
  try {
    const mime = String(att.attachmentContentType ?? "").toLowerCase();
    if (!att.isPDFAttachment?.() && mime !== "application/pdf") {
      return { pages: [], totalPages: 0 };
    }
    const io = (
      globalThis as unknown as {
        IOUtils?: {
          exists: (p: string) => Promise<boolean>;
          read: (p: string) => Promise<Uint8Array>;
          stat?: (p: string) => Promise<{ size?: number }>;
        };
      }
    ).IOUtils;
    if (!io || typeof att.getFilePathAsync !== "function") {
      return { pages: [], totalPages: 0 };
    }
    const filePath = await att.getFilePathAsync();
    if (!filePath || !(await io.exists(filePath))) {
      return { pages: [], totalPages: 0 };
    }
    try {
      const st = await io.stat?.(filePath);
      if (typeof st?.size === "number" && st.size > MAX_PDF2MD_BYTES) {
        return { pages: [], totalPages: 0 };
      }
    } catch {
      // Proceed and check byteLength after read
    }
    const rawBytes = await io.read(filePath);
    if (!rawBytes || rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_PDF2MD_BYTES) {
      return { pages: [], totalPages: 0 };
    }
    ensurePdfJsSandboxGlobals();
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const result = await Promise.race([
        convertPdfBytesToMarkdownPages(rawBytes),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => {
            logger.debug(
              `@opendocsg/pdf2md exceeded ${PDF2MD_CONVERSION_TIMEOUT_MS}ms for "${att.attachmentFilename ?? att.key}"; falling back to fast PDF.js/fulltext reader.`,
            );
            resolve(null);
          }, PDF2MD_CONVERSION_TIMEOUT_MS);
        }),
      ]);
      if (!result) {
        return { pages: [], totalPages: 0 };
      }
      return {
        pages: result.pages,
        totalPages: result.totalPages,
      };
    } finally {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
  } catch (err) {
    logger.debug(`@opendocsg/pdf2md conversion fell back to PDF.js/fulltext: ${String(err)}`);
    return { pages: [], totalPages: 0 };
  }
}

function splitRawFulltextIntoPages(raw: string): ExtractedPaperPage[] {
  if (!raw.trim()) return [];

  // Prefer explicit form-feed `\f` page separators whenever present
  if (raw.includes("\f")) {
    const rawPages = raw.split("\f");
    const pages: ExtractedPaperPage[] = [];
    rawPages.forEach((txt, idx) => {
      const cleaned = txt
        .replace(/\r\n/g, "\n")
        .replace(/[ \t]+/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      if (cleaned) {
        pages.push({ pageNumber: idx + 1, pageIndex: idx, text: cleaned });
      }
    });
    if (pages.length > 0) return pages;
  }

  // Fallback when `\f` markers aren't present: split cleanly on paragraph/sentence boundaries
  // at realistic academic page size (~4,800 chars) instead of mid-word truncation.
  const targetChunkSize = 4800;
  const pages: ExtractedPaperPage[] = [];
  const normalized = raw
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  let cursor = 0;
  while (cursor < normalized.length && pages.length < 80) {
    let end = Math.min(normalized.length, cursor + targetChunkSize);
    if (end < normalized.length) {
      const paraBreak = normalized.lastIndexOf("\n\n", end);
      if (paraBreak > cursor + targetChunkSize * 0.55) {
        end = paraBreak + 2;
      } else {
        const lineBreak = normalized.lastIndexOf("\n", end);
        if (lineBreak > cursor + targetChunkSize * 0.65) {
          end = lineBreak + 1;
        } else {
          const spaceBreak = normalized.lastIndexOf(" ", end);
          if (spaceBreak > cursor + targetChunkSize * 0.8) {
            end = spaceBreak + 1;
          }
        }
      }
    }
    const slice = normalized.slice(cursor, end).trim();
    if (slice) {
      const idx = pages.length;
      pages.push({ pageNumber: idx + 1, pageIndex: idx, text: slice });
    }
    if (end <= cursor) break;
    cursor = end;
  }
  return pages;
}

async function readPagesFromOpenPdfJs(
  reader: ZoteroReaderCompat,
  focusPage?: number | null,
  requestedPages?: number[],
  maxPages = 40,
  signal?: AbortSignal,
): Promise<{ pages: ExtractedPaperPage[]; totalPages: number; source: PdfExtractionSource }> {
  if (signal?.aborted) {
    return { pages: [], totalPages: 0, source: "metadata" };
  }
  const pdfApp = getReaderPdfViewerApp(reader);
  let pdfDoc = getReaderPdfDocument(reader);

  if (!pdfDoc && pdfApp?.pdfLoadingTask?.promise) {
    try {
      const loaded = await Promise.race([
        pdfApp.pdfLoadingTask.promise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ]);
      if (loaded && typeof loaded.getPage === "function") {
        pdfDoc = loaded;
      }
    } catch {
      // Fall through to fallback paths
    }
  }
  if (signal?.aborted) {
    return { pages: [], totalPages: 0, source: "metadata" };
  }

  const numPages = Math.max(
    0,
    Number(pdfDoc?.numPages ?? 0) || Number(pdfApp?.pagesCount ?? 0),
  );

  if (pdfDoc && typeof pdfDoc.getPage === "function" && numPages > 0) {
    const pageNums = new Set<number>();
    // Always guarantee explicitly requested pages are extracted first
    for (const rp of requestedPages ?? []) {
      const p = Math.round(rp);
      if (p >= 1 && p <= numPages) pageNums.add(p);
    }

    if (numPages <= maxPages) {
      for (let p = 1; p <= numPages; p += 1) pageNums.add(p);
    } else {
      for (let p = 1; p <= Math.min(12, numPages); p += 1) pageNums.add(p);
      if (focusPage && focusPage >= 1 && focusPage <= numPages) {
        for (let p = Math.max(1, focusPage - 3); p <= Math.min(numPages, focusPage + 4); p += 1) {
          pageNums.add(p);
        }
      }
      for (let p = Math.max(1, numPages - 4); p <= numPages; p += 1) pageNums.add(p);
      let step = 13;
      while (pageNums.size < maxPages && step < numPages) {
        pageNums.add(step);
        step += Math.max(1, Math.floor((numPages - 12) / 14));
      }
    }

    const ordered = Array.from(pageNums).sort((a, b) => a - b);
    const pages: ExtractedPaperPage[] = [];

    for (const pageNum of ordered) {
      if (signal?.aborted) {
        break;
      }
      try {
        let tc: { items?: ArrayLike<import("./readerAccess").PdfJsTextItemRaw | undefined> } | null =
          null;
        try {
          const pageObj = await pdfDoc.getPage(pageNum);
          tc = await pageObj.getTextContent();
        } catch {
          const pageViewObj = pdfApp?.pdfViewer?._pages?.[pageNum - 1]?.pdfPage;
          if (pageViewObj && typeof pageViewObj.getTextContent === "function") {
            tc = await pageViewObj.getTextContent();
          }
        }
        const clonedItems = clonePdfTextItems(tc?.items);
        const reconstructed = reconstructPageTextFromPdfItems(clonedItems);
        if (reconstructed) {
          pages.push({ pageNumber: pageNum, pageIndex: pageNum - 1, text: reconstructed });
        }
      } catch (err) {
        logger.debug(`PDF.js page ${pageNum} extraction skipped: ${String(err)}`);
      }
      // Yield every page to keep Zotero PDF scrolling & tab switching responsive (`NFR-1`)
      await yieldFrame();
    }

    if (pages.length > 0) {
      return { pages, totalPages: numPages, source: "pdfjs" };
    }
  }

  // Fallback for open reader when `pdfDoc.getPage()` is unavailable: read rendered `.textLayer` DOM pages
  try {
    const viewerWin = getReaderPdfViewerWindow(reader);
    const doc = viewerWin?.document;
    if (doc) {
      const pageEls = doc.querySelectorAll<HTMLElement>(".page[data-page-number]");
      const domPages: ExtractedPaperPage[] = [];
      for (let i = 0; i < pageEls.length; i += 1) {
        const el = pageEls[i]!;
        const pNum = Number.parseInt(el.getAttribute("data-page-number") ?? "", 10);
        if (!Number.isFinite(pNum) || pNum < 1) continue;
        const textLayer = el.querySelector<HTMLElement>(".textLayer");
        if (!textLayer) continue;
        const spans = textLayer.querySelectorAll<HTMLElement>("span, div");
        const parts: string[] = [];
        for (let j = 0; j < spans.length; j += 1) {
          const sp = spans[j]!;
          if (sp.children.length > 0) continue;
          const t = (sp.textContent ?? "").trim();
          if (t) parts.push(t);
        }
        const text = parts.join(" ").replace(/[ \t]+/g, " ").trim();
        if (text) {
          domPages.push({ pageNumber: pNum, pageIndex: pNum - 1, text });
        }
      }
      if (domPages.length > 0) {
        domPages.sort((a, b) => a.pageNumber - b.pageNumber);
        return {
          pages: domPages,
          totalPages: Math.max(numPages, domPages[domPages.length - 1]!.pageNumber),
          source: "dom",
        };
      }
    }
  } catch (err) {
    logger.debug(`Open reader DOM fallback skipped: ${String(err)}`);
  }

  return { pages: [], totalPages: numPages, source: "pdfjs" };
}

async function readPagesFromPdfWorker(
  att: Zotero.Item,
): Promise<{ pages: ExtractedPaperPage[]; totalPages: number }> {
  try {
    const workerApi = (
      Zotero as unknown as {
        PDFWorker?: {
          getFullText?: (
            attachmentId: number,
            maxPages?: number,
          ) => Promise<
            | {
                text?: string;
                totalPages?: number;
                pages?: Array<string | { text?: string; pageNumber?: number }>;
              }
            | string
            | null
          >;
        };
      }
    ).PDFWorker;
    if (typeof workerApi?.getFullText !== "function") {
      return { pages: [], totalPages: 0 };
    }
    const res = await Promise.race([
      workerApi.getFullText(att.id),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
    ]);
    if (!res) return { pages: [], totalPages: 0 };
    if (typeof res === "string") {
      const pages = splitRawFulltextIntoPages(res);
      return { pages, totalPages: pages.length };
    }
    if (Array.isArray(res.pages) && res.pages.length > 0) {
      const pages: ExtractedPaperPage[] = [];
      res.pages.forEach((entry, idx) => {
        const rawText = typeof entry === "string" ? entry : String(entry?.text ?? "");
        const cleaned = rawText
          .replace(/\r\n/g, "\n")
          .replace(/[ \t]+/g, " ")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
        const pageNumber =
          typeof entry === "object" && typeof entry?.pageNumber === "number" && entry.pageNumber > 0
            ? Math.round(entry.pageNumber)
            : idx + 1;
        if (cleaned) {
          pages.push({ pageNumber, pageIndex: pageNumber - 1, text: cleaned });
        }
      });
      if (pages.length > 0) {
        return {
          pages,
          totalPages: Math.max(Number(res.totalPages ?? 0), pages.length),
        };
      }
    }
    if (typeof res.text === "string" && res.text.trim()) {
      const pages = splitRawFulltextIntoPages(res.text);
      return {
        pages,
        totalPages: Math.max(Number(res.totalPages ?? 0), pages.length),
      };
    }
  } catch (err) {
    logger.debug(`Zotero.PDFWorker.getFullText skipped: ${String(err)}`);
  }
  return { pages: [], totalPages: 0 };
}

async function readPagesFromHtmlSnapshotFile(
  att: Zotero.Item,
): Promise<ExtractedPaperPage[]> {
  try {
    const mime = String(att.attachmentContentType ?? "").toLowerCase();
    if (!mime.includes("html") && !mime.includes("xhtml")) {
      return [];
    }
    const io = (
      globalThis as unknown as {
        IOUtils?: { exists: (p: string) => Promise<boolean>; readUTF8: (p: string) => Promise<string> };
      }
    ).IOUtils;
    if (!io || typeof att.getFilePathAsync !== "function") {
      return [];
    }
    const filePath = await att.getFilePathAsync();
    if (!filePath || !(await io.exists(filePath))) {
      return [];
    }
    const html = await io.readUTF8(filePath);
    const { pages } = extractHtmlDocumentPages(html);
    return pages;
  } catch (err) {
    logger.debug(`HTML snapshot extraction skipped: ${String(err)}`);
    return [];
  }
}

async function readPagesFromZoteroFulltextCache(
  att: Zotero.Item,
): Promise<ExtractedPaperPage[]> {
  try {
    const fulltextApi = (
      Zotero as unknown as {
        Fulltext?: { getItemCacheFile?: (item: Zotero.Item) => { path?: string } | null };
      }
    ).Fulltext;
    const io = (
      globalThis as unknown as {
        IOUtils?: { exists: (p: string) => Promise<boolean>; readUTF8: (p: string) => Promise<string> };
      }
    ).IOUtils;

    const cacheFile = fulltextApi?.getItemCacheFile?.(att);
    if (!cacheFile?.path || !io || !(await io.exists(cacheFile.path))) {
      return [];
    }
    const raw = await io.readUTF8(cacheFile.path);
    return splitRawFulltextIntoPages(raw);
  } catch {
    return [];
  }
}

/**
 * Extracts page-numbered text for a Zotero paper item (using live PDF.js when open,
 * Zotero PDFWorker / fulltext cache when unopened, and abstract metadata fallback).
 */
export async function extractPaperBundle(
  win: Window,
  item: Zotero.Item,
  focusPage?: number | null,
  requestedPages?: number[],
  options?: ExtractPaperBundleOptions,
): Promise<ExtractedPaperBundle> {
  const { paper, attachment } = resolvePrimaryAttachment(item);
  const skipPdf2Md = Boolean(options?.skipPdf2Md);
  const maxPages = options?.maxPages ?? 40;
  const signal = options?.signal;

  // Deduplicate concurrent extractions of the same attachment & mode so simultaneous chats,
  // OCR inspections, and Tier-2 indexing never double-parse the same PDF on the main thread.
  const canDedup = Boolean(attachment && (!requestedPages || requestedPages.length === 0) && !signal);
  const dedupKey = attachment
    ? `${attachment.key}|${skipPdf2Md ? "fast" : "full"}|${maxPages}`
    : "";
  if (canDedup) {
    const existing = inFlightExtractions.get(dedupKey);
    if (existing) {
      return existing;
    }
  }

  const run = async (): Promise<ExtractedPaperBundle> => {
    const paperTitle = String(paper.getField?.("title") ?? "Untitled paper").trim();
    const authorYear = formatAuthorYear(paper);

    let pages: ExtractedPaperPage[] = [];
    let totalPages = 0;
    let extractionSource: PdfExtractionSource = "metadata";

    if (attachment && !signal?.aborted) {
      const openReader = findReaderForAttachment(win, attachment.id);
      const cached = pageCache.get(attachment.key);
      const cacheValid = Boolean(cached && Date.now() - cached.cachedAt < 5 * 60_000);
      // Upgrade cache if an open PDF.js reader is now available and cache came from a low-fidelity fallback
      const needsUpgrade = Boolean(
        !skipPdf2Md &&
          openReader &&
          cached &&
          cached.source !== "metadata" &&
          SOURCE_PRIORITY[cached.source] < SOURCE_PRIORITY.pdfjs,
      );
      const requiredPages = [
        ...(focusPage && focusPage >= 1 ? [Math.round(focusPage)] : []),
        ...(requestedPages ?? []).map((p) => Math.round(p)).filter((p) => p >= 1),
      ];
      const allRequiredCovered =
        cached?.source === "metadata" ||
        requiredPages.every((p) => Boolean(cached?.pagesByNumber.has(p)));

      if (cacheValid && cached && !needsUpgrade && allRequiredCovered) {
        pages = Array.from(cached.pagesByNumber.values()).sort(
          (a, b) => a.pageNumber - b.pageNumber,
        );
        totalPages = cached.totalPages || pages.length;
        extractionSource = cached.source;
      } else {
        await acquirePdfExtractionSlot();
        try {
          if (!signal?.aborted) {
            let freshlyRead: ExtractedPaperPage[] = [];
            let freshSource: PdfExtractionSource = "metadata";
            let freshTotal = 0;

            const docType = getReaderDocumentType(openReader, attachment);

            if (docType === "pdf") {
              // 0. Prefer validated local Vision OCR cache when present (FR-15.3)
              const ocrRecord = await readCachedOcrForAttachment(attachment);
              const ocrPages: ExtractedPaperPage[] = ocrRecord
                ? Object.values(ocrRecord.pages)
                    .sort((a, b) => a.pageNumber - b.pageNumber)
                    .map((p) => ({
                      pageNumber: p.pageNumber,
                      pageIndex: Math.max(0, p.pageNumber - 1),
                      text: p.text,
                    }))
                : [];
              const ocrCoversWholePdf = Boolean(
                ocrRecord && ocrRecord.totalPages > 0 && ocrPages.length >= ocrRecord.totalPages,
              );

              if (ocrCoversWholePdf && ocrRecord) {
                freshlyRead = ocrPages;
                freshSource = "vision_ocr";
                freshTotal = Math.max(ocrRecord.totalPages, ocrPages.length);
              } else if (skipPdf2Md) {
                // Fast non-blocking worker/cache pipeline (never runs main-thread `pdf2md`/`unpdf`):
                if (openReader && !signal?.aborted) {
                  const res = await readPagesFromOpenPdfJs(
                    openReader,
                    focusPage,
                    requiredPages,
                    maxPages,
                    signal,
                  );
                  freshlyRead = res.pages;
                  freshSource = res.source;
                  freshTotal = res.totalPages;
                }
                if (freshlyRead.length === 0 && !signal?.aborted) {
                  const cachePages = await readPagesFromZoteroFulltextCache(attachment);
                  if (cachePages.length > 0) {
                    freshlyRead = cachePages;
                    freshSource = "fulltext_cache";
                    freshTotal = cachePages.length;
                  }
                }
                if (freshlyRead.length === 0 && !signal?.aborted) {
                  const workerRes = await readPagesFromPdfWorker(attachment);
                  if (workerRes.pages.length > 0) {
                    freshlyRead = workerRes.pages;
                    freshSource = "pdfworker";
                    freshTotal = workerRes.totalPages;
                  }
                }
                if (ocrPages.length > 0 && ocrRecord) {
                  const mergedByNum = new Map<number, ExtractedPaperPage>();
                  for (const p of freshlyRead) mergedByNum.set(p.pageNumber, p);
                  for (const p of ocrPages) mergedByNum.set(p.pageNumber, p);
                  freshlyRead = Array.from(mergedByNum.values()).sort(
                    (a, b) => a.pageNumber - b.pageNumber,
                  );
                  freshSource = "vision_ocr";
                  freshTotal = Math.max(freshTotal, ocrRecord.totalPages, freshlyRead.length);
                }
              } else {
                // Full LLM Markdown mode: try `@opendocsg/pdf2md` -> open PDF.js -> PDFWorker
                if (!signal?.aborted) {
                  const mdRes = await readPagesWithPdf2Md(attachment);
                  if (mdRes.pages.length > 0) {
                    freshlyRead = mdRes.pages;
                    freshSource = "pdf2md";
                    freshTotal = mdRes.totalPages;
                  }
                }

                if (freshlyRead.length === 0 && openReader && !signal?.aborted) {
                  const res = await readPagesFromOpenPdfJs(
                    openReader,
                    focusPage,
                    requiredPages,
                    maxPages,
                    signal,
                  );
                  freshlyRead = res.pages;
                  freshSource = res.source;
                  freshTotal = res.totalPages;
                }
                if (freshlyRead.length === 0 && !signal?.aborted) {
                  const workerRes = await readPagesFromPdfWorker(attachment);
                  if (workerRes.pages.length > 0) {
                    freshlyRead = workerRes.pages;
                    freshSource = "pdfworker";
                    freshTotal = workerRes.totalPages;
                  }
                }

                // Overlay any partial Vision OCR pages on top of native text-layer pages
                if (ocrPages.length > 0 && ocrRecord) {
                  const mergedByNum = new Map<number, ExtractedPaperPage>();
                  for (const p of freshlyRead) mergedByNum.set(p.pageNumber, p);
                  for (const p of ocrPages) mergedByNum.set(p.pageNumber, p);
                  freshlyRead = Array.from(mergedByNum.values()).sort(
                    (a, b) => a.pageNumber - b.pageNumber,
                  );
                  freshSource = "vision_ocr";
                  freshTotal = Math.max(freshTotal, ocrRecord.totalPages, freshlyRead.length);
                }
              }
            } else {
              // EPUB & HTML Web Snapshot extraction (FR-12.3): live reader DOM -> HTML snapshot file -> Zotero fulltext cache
              if (openReader) {
                const domPages = extractReaderDomDocumentPages(openReader);
                if (domPages.length > 0) {
                  freshlyRead = domPages;
                  freshSource = "reader_dom";
                  freshTotal = domPages.length;
                }
              }
              if (freshlyRead.length === 0 && docType === "snapshot" && !signal?.aborted) {
                const htmlPages = await readPagesFromHtmlSnapshotFile(attachment);
                if (htmlPages.length > 0) {
                  freshlyRead = htmlPages;
                  freshSource = "html_snapshot";
                  freshTotal = htmlPages.length;
                }
              }
            }
            if (freshlyRead.length === 0 && !signal?.aborted) {
              const cachePages = await readPagesFromZoteroFulltextCache(attachment);
              if (cachePages.length > 0) {
                freshlyRead = cachePages;
                freshSource = "fulltext_cache";
                freshTotal = cachePages.length;
              }
            }

            if (freshlyRead.length > 0) {
              pages = mergePagesIntoCache(
                attachment.key,
                freshlyRead,
                freshSource,
                Math.max(freshTotal, freshlyRead.length),
              );
              const updated = pageCache.get(attachment.key);
              totalPages = updated?.totalPages ?? Math.max(freshTotal, pages.length);
              extractionSource = updated?.source ?? freshSource;
            } else if (cacheValid && cached) {
              pages = Array.from(cached.pagesByNumber.values()).sort(
                (a, b) => a.pageNumber - b.pageNumber,
              );
              totalPages = cached.totalPages || pages.length;
              extractionSource = cached.source;
            } else if (!signal?.aborted) {
              // Cache negative (scanned/empty-text) result so switching back to a scanned PDF
              // does not re-parse the entire file from scratch (cleared on Vision OCR completion).
              pageCache.set(attachment.key, {
                cachedAt: Date.now(),
                source: "metadata",
                totalPages: freshTotal,
                pagesByNumber: new Map(),
              });
              totalPages = freshTotal;
              extractionSource = "metadata";
            }
          }
        } finally {
          releasePdfExtractionSlot();
        }
      }
    }

    // Always fall back to abstract / metadata on Page 1 if no PDF text exists yet
    if (pages.length === 0) {
      const safeField = (field: string): string => {
        try {
          return String(paper.getField?.(field) ?? "").trim();
        } catch {
          return "";
        }
      };
      const abs = safeField("abstractNote");
      const venue =
        safeField("publicationTitle") ||
        safeField("proceedingsTitle") ||
        safeField("conferenceName") ||
        safeField("repository") ||
        safeField("bookTitle");
      const fallbackText = [
        paperTitle,
        authorYear ? `Authors/Year: ${authorYear}` : "",
        venue ? `Venue: ${venue}` : "",
        abs ? `Abstract: ${abs}` : "",
      ]
        .filter(Boolean)
        .join("\n");
      if (fallbackText) {
        pages = [{ pageNumber: 1, pageIndex: 0, text: fallbackText }];
        totalPages = Math.max(totalPages, 1);
        extractionSource = "metadata";
      }
    }

    return {
      itemKey: paper.key,
      attachmentKey: attachment?.key,
      paperTitle,
      authorYear,
      totalPages: totalPages || pages.length,
      extractionSource,
      pages,
    };
  };

  if (!canDedup) {
    return run();
  }

  const promise = run().finally(() => {
    if (inFlightExtractions.get(dedupKey) === promise) {
      inFlightExtractions.delete(dedupKey);
    }
  });
  inFlightExtractions.set(dedupKey, promise);
  return promise;
}

function tokenizeQuery(query: string): string[] {
  const stopWords = new Set([
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "what",
    "how",
    "why",
    "does",
    "are",
    "can",
    "you",
    "about",
    "paper",
    "papers",
    "please",
    "compare",
    "explain",
    "summarize",
  ]);
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stopWords.has(w));
}

function scoreTextForQuery(text: string, queryTerms: string[]): number {
  if (queryTerms.length === 0) return 1;
  const lower = text.toLowerCase();
  let score = 0;
  let uniqueHits = 0;
  for (const term of queryTerms) {
    if (lower.includes(term)) {
      uniqueHits += 1;
      // Count capped term frequency
      let count = 0;
      let idx = 0;
      while (count < 5 && (idx = lower.indexOf(term, idx)) !== -1) {
        count += 1;
        idx += term.length;
      }
      score += 1 + Math.log1p(count);
    }
  }
  return score + uniqueHits * 1.5;
}

/**
 * Selects the top query-relevant pages from a paper bundle (always prioritizing `currentPage`
 * when specified, plus explicit page mentions like "page 5" or "p. 5").
 */
export function selectRelevantPagesFromBundle(
  bundle: ExtractedPaperBundle,
  userQuery: string,
  options?: { currentPage?: number | null; maxPages?: number },
): ExtractedPaperPage[] {
  const maxPages = options?.maxPages ?? 4;
  if (bundle.pages.length <= maxPages) {
    return bundle.pages;
  }

  const chosen = new Map<number, ExtractedPaperPage>();
  const addPage = (pageNum: number) => {
    const found = bundle.pages.find((p) => p.pageNumber === pageNum);
    if (found && !chosen.has(found.pageNumber)) {
      chosen.set(found.pageNumber, found);
    }
  };

  if (options?.currentPage) {
    addPage(options.currentPage);
    // Include adjacent continuation page so sections wrapping across page breaks (e.g. Introduction p.1->p.2) stay intact
    if (chosen.size < maxPages) {
      addPage(options.currentPage + 1);
    }
  }

  // Respect explicit page references in the user's question (`page 4`, `p. 4`, `第4页`)
  for (const m of userQuery.matchAll(/(?:page|p\.?)\s*(\d+)|第\s*(\d+)\s*页/gi)) {
    const p = Number(m[1] ?? m[2]);
    if (Number.isFinite(p) && p > 0) addPage(p);
  }

  // For single-paper reading with enough budget, ensure Pages 1–2 (Abstract + Introduction) are included
  if (maxPages >= 5) {
    if (chosen.size < maxPages) addPage(1);
    if (chosen.size < maxPages) addPage(2);
  }

  const queryTerms = tokenizeQuery(userQuery);
  const ranked = [...bundle.pages]
    .filter((p) => !chosen.has(p.pageNumber))
    .map((p) => ({
      page: p,
      score:
        scoreTextForQuery(p.text, queryTerms) +
        (p.pageNumber === 1 ? 0.6 : 0),
    }))
    .sort((a, b) => b.score - a.score || a.page.pageNumber - b.page.pageNumber);

  for (const entry of ranked) {
    if (chosen.size >= maxPages) break;
    chosen.set(entry.page.pageNumber, entry.page);
  }

  return Array.from(chosen.values()).sort((a, b) => a.pageNumber - b.pageNumber);
}

/**
 * Builds the turn's verifiable `EvidenceSource[]` catalog for both single-paper Q&A
 * and Cross-Paper Synthesis Mode (`FR-4.1` & `FR-4.4`).
 */
export async function buildTurnEvidenceCatalog(
  win: Window,
  options: {
    scope: ChatScope;
    includeActivePaper: boolean;
    /** When true, active paper is sent as a native raw PDF via provider Files API—skip local pre-processing for it */
    skipActivePaperPreprocess?: boolean;
    /** Effective model context window (tokens) used to include the entire paper whenever it fits */
    maxContextTokens?: number;
    context: ReadingContextSnapshot;
    attachedQuotes: Array<{ text: string; pageNumber?: number }>;
    attachedMentions?: AttachedMentionContext[];
    userQuery: string;
    /** Active provider base URL used to enforce Local-Only Privacy Guardrails on library/tag scans */
    providerBaseUrl?: string;
    /** When true (default for automatic text-fallback RAG), strips trailing References/Bibliography sections while keeping explicit `read_paper_pages` intact (FR-50.3). */
    excludeReferencesFromRag?: boolean;
  },
): Promise<{
  sources: EvidenceSource[];
  crossPaper: boolean;
  scopeLabel?: string;
  paperCount: number;
}> {
  if (typeof Zotero === "undefined") {
    return { sources: [], crossPaper: false, paperCount: 0 };
  }

  const libraryID = options.context.libraryID ?? Zotero.Libraries.userLibraryID;
  const targetItems = new Map<string, Zotero.Item>();
  const pinnedItemKeys = new Set<string>();
  const mentions = options.attachedMentions ?? [];

  const addItem = (item: Zotero.Item | false | null | undefined, pinned = false) => {
    if (!item || item.deleted || isPrismInternal(item)) return;
    const { paper } = resolvePrimaryAttachment(item);
    if (paper.deleted || isPrismInternal(paper)) return;
    if (
      options.providerBaseUrl &&
      isZoteroItemBlockedForCloudProvider(paper, options.providerBaseUrl)
    ) {
      return;
    }
    targetItems.set(paper.key, paper);
    if (pinned) {
      pinnedItemKeys.add(paper.key);
    }
  };

  // 1. Active paper (when in paper scope, included, and NOT already provided natively as a raw PDF)
  if (
    options.scope === "paper" &&
    options.includeActivePaper &&
    !options.skipActivePaperPreprocess &&
    options.context.itemKey
  ) {
    try {
      const active = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, options.context.itemKey);
      addItem(active, true);
    } catch {
      // Non-fatal
    }
  }

  const collectSubtreeRegularItems = (
    targetLibId: number,
    rootCollectionKey: string,
  ): { items: Zotero.Item[]; path?: string } => {
    const allCols = (Zotero.Collections.getByLibrary(targetLibId, true) ?? []).filter(
      (c) => Boolean(c && !c.deleted),
    );
    const rawCols = allCols.map((c) => {
      const p = c.parentID ? Zotero.Collections.get(c.parentID) : false;
      return {
        key: c.key,
        name: c.name,
        parentKey: p && typeof p === "object" ? p.key : undefined,
      };
    });
    const path = buildCollectionPaths(rawCols).find((c) => c.key === rootCollectionKey)?.path;
    const descendantKeys = getDescendantCollectionKeys(rootCollectionKey, rawCols);
    const colByKey = new Map(allCols.map((c) => [c.key, c]));
    const collected: Zotero.Item[] = [];
    for (const ck of descendantKeys) {
      const targetCol = colByKey.get(ck) ?? Zotero.Collections.getByLibraryAndKey(targetLibId, ck);
      if (!targetCol || typeof targetCol !== "object") continue;
      for (const it of targetCol.getChildItems?.(false) ?? []) {
        if (it?.isRegularItem?.()) collected.push(it);
      }
    }
    return { items: collected, path };
  };

  // 2. `@Mention` papers, PDFs, collections, and tags
  let scopeLabel: string | undefined;
  for (const m of mentions) {
    const mentionLibId = m.libraryID ?? libraryID;
    try {
      if (m.kind === "item" || m.kind === "pdf") {
        const it = await Zotero.Items.getByLibraryAndKeyAsync(mentionLibId, m.key);
        addItem(it, true);
      } else if (m.kind === "collection") {
        const { items: childItems, path } = collectSubtreeRegularItems(mentionLibId, m.key);
        scopeLabel = scopeLabel ?? `Collection: ${path || m.label}`;
        for (const it of childItems) {
          addItem(it);
        }
      } else if (m.kind === "tag") {
        scopeLabel = scopeLabel ?? `Tag: #${m.key}`;
        const search = new Zotero.Search({ libraryID: mentionLibId });
        search.addCondition("tag", "is", m.key);
        search.addCondition("deleted", "false");
        const ids = await search.search();
        for (const id of ids.slice(0, 20)) {
          addItem(Zotero.Items.get(id));
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // 3. Collection scope (`scope === "collection"`)
  if (options.scope === "collection") {
    try {
      const zWin = win as Window & {
        ZoteroPane?: {
          getSelectedCollections?: () => Zotero.Collection[];
          getSelectedCollection?: () => Zotero.Collection | false | null;
        };
      };
      const col =
        zWin.ZoteroPane?.getSelectedCollections?.()?.[0] ??
        zWin.ZoteroPane?.getSelectedCollection?.();
      if (col && typeof col === "object") {
        const colLibId = col.libraryID ?? libraryID;
        const { items: children, path } = collectSubtreeRegularItems(colLibId, col.key);
        scopeLabel = path || col.name || options.context.collectionName || "Current Collection";
        for (const it of children) {
          addItem(it);
        }
      }
    } catch (err) {
      logger.debug(`Collection synthesis load skipped: ${String(err)}`);
    }
  }

  // 4. Library scope (`scope === "library"`): rank top query-matching papers in the library
  //    ONLY when no explicit `@item`/`@pdf`/`@collection`/`@tag` mentions already narrow the turn
  //    (prevents unrelated library papers from polluting multi-paper Library Actions / Compare).
  const hasExplicitPaperOrScopeMentions = mentions.some(
    (m) => m.kind === "item" || m.kind === "pdf" || m.kind === "collection" || m.kind === "tag",
  );
  if (options.scope === "library" && targetItems.size === 0 && !hasExplicitPaperOrScopeMentions) {
    scopeLabel = scopeLabel ?? "Entire Zotero Library";
    try {
      const itemsApi = Zotero.Items as unknown as {
        getAll?: (
          libId: number,
          onlyTopLevel?: boolean,
          includeDeleted?: boolean,
          asIDs?: boolean,
        ) => Promise<Zotero.Item[]>;
      };
      const allTop =
        typeof itemsApi?.getAll === "function"
          ? await itemsApi.getAll(libraryID, true, false, false)
          : [];
      const queryTerms = tokenizeQuery(options.userQuery);
      const scored: Array<{ item: Zotero.Item; score: number }> = [];
      let scanned = 0;
      for (const it of allTop) {
        if (!it || it.deleted || !it.isRegularItem?.() || isPrismInternal(it)) continue;
        const hay = [
          String(it.getField?.("title") ?? ""),
          String(it.getField?.("abstractNote") ?? ""),
          formatAuthorYear(it) ?? "",
        ].join(" ");
        scored.push({ item: it, score: scoreTextForQuery(hay, queryTerms) });
        scanned += 1;
        if (scanned % 150 === 0) {
          await yieldFrame();
        }
      }
      scored.sort((a, b) => b.score - a.score);

      for (const entry of scored.slice(0, 8)) {
        if (queryTerms.length === 0 || entry.score > 0) {
          addItem(entry.item);
        }
      }
    } catch (err) {
      logger.debug(`Library synthesis scan skipped: ${String(err)}`);
    }
  }

  const allPapers = Array.from(targetItems.values());
  const crossPaper =
    options.scope !== "paper" ||
    allPapers.length > 1 ||
    mentions.some((m) => m.kind === "collection" || m.kind === "tag");

  // Cap papers cleanly for synthesis prompt budget: always keep explicitly attached/pinned papers first
  let selectedPapers = allPapers;
  if (allPapers.length > 8) {
    const queryTerms = tokenizeQuery(options.userQuery);
    selectedPapers = [...allPapers]
      .sort((a, b) => {
        const aPinned = pinnedItemKeys.has(a.key) ? 1 : 0;
        const bPinned = pinnedItemKeys.has(b.key) ? 1 : 0;
        if (aPinned !== bPinned) return bPinned - aPinned;
        const hayA = `${String(a.getField?.("title") ?? "")} ${String(a.getField?.("abstractNote") ?? "")}`;
        const hayB = `${String(b.getField?.("title") ?? "")} ${String(b.getField?.("abstractNote") ?? "")}`;
        return scoreTextForQuery(hayB, queryTerms) - scoreTextForQuery(hayA, queryTerms);
      })
      .slice(0, 8);
  }

  const sources: EvidenceSource[] = [];
  let seq = 1;

  // Include user's explicitly highlighted quotes first as highest-priority sources
  if (options.attachedQuotes.length > 0 && options.context.itemKey) {
    for (const q of options.attachedQuotes) {
      const pageNum = q.pageNumber ?? options.context.currentPage ?? 1;
      sources.push({
        sourceId: `S${seq++}`,
        itemKey: options.context.itemKey,
        attachmentKey: options.context.attachmentKey ?? undefined,
        paperTitle: options.context.title ?? "Active paper",
        authorYear:
          options.context.authorsSummary && options.context.year
            ? `${options.context.authorsSummary} ${options.context.year}`
            : (options.context.authorsSummary ?? undefined),
        pageNumber: pageNum,
        pageIndex: Math.max(0, pageNum - 1),
        excerpt: q.text,
      });
    }
  }

  // In single-paper mode, budget ~45% of the effective context window (up to 60 pages / 260k chars)
  // so normal models see the full paper while tight custom caps (e.g. 8k-14k) keep real chat headroom.
  const singlePaperCharBudget = computeSinglePaperCharBudget(options.maxContextTokens);
  const pagesPerPaper = crossPaper ? (selectedPapers.length > 4 ? 1 : 2) : 60;

  for (const paper of selectedPapers) {
    const isActivePaper = paper.key === options.context.itemKey;
    const bundle = await extractPaperBundle(
      win,
      paper,
      isActivePaper ? options.context.currentPage : null,
      undefined,
      crossPaper ? { skipPdf2Md: true, maxPages: 16 } : undefined,
    );

    let ragBundle: ExtractedPaperBundle = bundle;
    if (options.excludeReferencesFromRag && bundle.pages.length > 0) {
      const { pages: filteredPages, boundary } = filterReferencesFromPages(bundle.pages, {
        enabled: true,
      });
      if (boundary.detected && !queryExplicitlyTargetsReferences(options.userQuery, boundary)) {
        ragBundle = {
          ...bundle,
          pages: filteredPages,
        };
      }
    }

    let chosenPages: ExtractedPaperPage[];
    if (!crossPaper && ragBundle.pages.length > 0) {
      const totalChars = ragBundle.pages.reduce((sum, p) => sum + Math.min(p.text.length, 12000), 0);
      if (totalChars <= singlePaperCharBudget && ragBundle.pages.length <= pagesPerPaper) {
        // Entire paper fits cleanly in context — present EVERY page in order (Page 1..N)!
        chosenPages = [...ragBundle.pages];
      } else {
        // Very large book/thesis: pack as many priority pages as fit within the character budget
        const prioritized = selectRelevantPagesFromBundle(ragBundle, options.userQuery, {
          currentPage: isActivePaper ? options.context.currentPage : null,
          maxPages: Math.min(pagesPerPaper, ragBundle.pages.length),
        });
        const packed: ExtractedPaperPage[] = [];
        let usedChars = 0;
        for (const p of prioritized) {
          const len = Math.min(p.text.length, 12000);
          if (packed.length > 0 && usedChars + len > singlePaperCharBudget) continue;
          packed.push(p);
          usedChars += len;
        }
        chosenPages = packed.sort((a, b) => a.pageNumber - b.pageNumber);
      }
    } else {
      chosenPages = selectRelevantPagesFromBundle(ragBundle, options.userQuery, {
        currentPage: isActivePaper ? options.context.currentPage : null,
        maxPages: pagesPerPaper,
      });
    }

    // If active paper has a live viewport passage on currentPage and wasn't extracted yet, include it
    if (
      isActivePaper &&
      options.context.viewportPassage &&
      options.context.currentPage &&
      !chosenPages.some((p) => p.pageNumber === options.context.currentPage)
    ) {
      chosenPages.unshift({
        pageNumber: options.context.currentPage,
        pageIndex: Math.max(0, options.context.currentPage - 1),
        text: options.context.viewportPassage,
      });
    }

    for (const page of chosenPages) {
      sources.push({
        sourceId: `S${seq++}`,
        itemKey: bundle.itemKey,
        attachmentKey: bundle.attachmentKey,
        paperTitle: bundle.paperTitle,
        authorYear: bundle.authorYear,
        pageNumber: page.pageNumber,
        pageIndex: page.pageIndex,
        excerpt: page.text.slice(0, crossPaper ? 2600 : 12000),
      });
    }
  }

  return {
    sources,
    crossPaper,
    scopeLabel,
    paperCount: selectedPapers.length,
  };
}
