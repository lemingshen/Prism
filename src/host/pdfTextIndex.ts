/**
 * Page-indexed PDF/EPUB text extraction & query-aware evidence catalog builder (FR-4.1 & FR-4.4).
 * Reads exact page text from open PDF.js readers or Zotero's built-in `.zotero-ft-cache` fulltext
 * index without blocking the UI thread, enabling grounded single-paper & cross-paper citations.
 */

import type { EvidenceSource } from "../core/citations";
import type {
  AttachedMentionContext,
  ChatScope,
  ReadingContextSnapshot,
} from "../core/types";
import { PRISM_CHAT_STORE_TAG, PRISM_WORKSPACE_TAG } from "./chatStore";
import { logger } from "./logger";
import { getReaderPdfDocument, type ZoteroReaderCompat } from "./readerAccess";

export interface ExtractedPaperPage {
  pageNumber: number;
  pageIndex: number;
  text: string;
}

export interface ExtractedPaperBundle {
  itemKey: string;
  attachmentKey?: string;
  paperTitle: string;
  authorYear?: string;
  pages: ExtractedPaperPage[];
}

const MAX_CACHE_ENTRIES = 24;
const pageCache = new Map<
  string,
  { cachedAt: number; pagesByNumber: Map<number, ExtractedPaperPage> }
>();

/**
 * Releases cached extracted PDF page text during plugin shutdown (`NFR-2`).
 */
export function clearPaperTextCache(): void {
  pageCache.clear();
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function mergePagesIntoCache(key: string, pages: ExtractedPaperPage[]): ExtractedPaperPage[] {
  let entry = pageCache.get(key);
  if (!entry) {
    if (pageCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = pageCache.keys().next().value;
      if (oldestKey) pageCache.delete(oldestKey);
    }
    entry = { cachedAt: Date.now(), pagesByNumber: new Map() };
    pageCache.set(key, entry);
  }
  entry.cachedAt = Date.now();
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
    if (item.hasTag?.(PRISM_CHAT_STORE_TAG) || item.hasTag?.(PRISM_WORKSPACE_TAG)) {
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
  for (const id of attIds) {
    const att = Zotero.Items.get(id);
    if (!att || att.deleted || isPrismInternal(att)) continue;
    const mime = String(att.attachmentContentType ?? "").toLowerCase();
    if (att.isPDFAttachment?.() || mime === "application/pdf") {
      return { paper: item, attachment: att };
    }
    if (!epubCandidate && mime.includes("epub")) {
      epubCandidate = att;
    }
  }
  return { paper: item, attachment: epubCandidate };
}

function findOpenReaderForAttachment(
  win: Window,
  attachmentId: number,
): ZoteroReaderCompat | null {
  try {
    const readerApi = Zotero.Reader as unknown as {
      _readers?: ZoteroReaderCompat[];
      getByTabID?: (tabId: string) => ZoteroReaderCompat | undefined;
    };
    const readers = readerApi?._readers ?? [];
    for (const r of readers) {
      if (r?.itemID === attachmentId) {
        return r;
      }
    }
    const zWin = win as Window & { Zotero_Tabs?: { selectedID?: string } };
    if (zWin.Zotero_Tabs?.selectedID) {
      const active = readerApi?.getByTabID?.(zWin.Zotero_Tabs.selectedID);
      if (active?.itemID === attachmentId) {
        return active;
      }
    }
  } catch {
    // Non-fatal
  }
  return null;
}

async function readPagesFromOpenPdfJs(
  reader: ZoteroReaderCompat,
  focusPage?: number | null,
  maxPages = 28,
): Promise<ExtractedPaperPage[]> {
  const pdfDoc = getReaderPdfDocument(reader);
  if (!pdfDoc || typeof pdfDoc.getPage !== "function") {
    return [];
  }
  const numPages = Math.max(0, Number(pdfDoc.numPages ?? 0));
  if (numPages === 0) return [];

  // Select pages smartly: all pages up to `maxPages`, or prioritizing early + focus + late pages
  const pageNums = new Set<number>();
  if (numPages <= maxPages) {
    for (let p = 1; p <= numPages; p += 1) pageNums.add(p);
  } else {
    for (let p = 1; p <= Math.min(10, numPages); p += 1) pageNums.add(p);
    if (focusPage && focusPage >= 1 && focusPage <= numPages) {
      for (let p = Math.max(1, focusPage - 3); p <= Math.min(numPages, focusPage + 4); p += 1) {
        pageNums.add(p);
      }
    }
    for (let p = Math.max(1, numPages - 4); p <= numPages; p += 1) pageNums.add(p);
    let step = 11;
    while (pageNums.size < maxPages && step < numPages) {
      pageNums.add(step);
      step += Math.max(1, Math.floor((numPages - 10) / 10));
    }
  }

  const ordered = Array.from(pageNums).sort((a, b) => a - b);
  const pages: ExtractedPaperPage[] = [];

  let extractedCount = 0;
  for (const pageNum of ordered) {
    try {
      const pageObj = await pdfDoc.getPage(pageNum);
      const tc = await pageObj.getTextContent();
      const rawText = (tc.items ?? [])
        .map((it) => `${it.str ?? ""}${it.hasEOL ? "\n" : " "}`)
        .join("")
        .replace(/[ \t]+/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      if (rawText) {
        pages.push({ pageNumber: pageNum, pageIndex: pageNum - 1, text: rawText });
      }
    } catch {
      // Skip individual unreadable page
    }
    extractedCount += 1;
    // Yield periodically to keep Zotero PDF scrolling smooth (`NFR-1`)
    if (extractedCount % 3 === 0) {
      await yieldFrame();
    }
  }

  return pages;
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
    if (!raw.trim()) return [];

    // Zotero's `pdftotext` inserts form-feed `\f` page separators
    if (raw.includes("\f")) {
      const rawPages = raw.split("\f");
      const pages: ExtractedPaperPage[] = [];
      rawPages.forEach((txt, idx) => {
        const cleaned = txt.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
        if (cleaned) {
          pages.push({ pageNumber: idx + 1, pageIndex: idx, text: cleaned });
        }
      });
      if (pages.length > 0) return pages;
    }

    // Fallback: slice into ~2,400-char page-sized chunks when `\f` markers aren't present
    const chunkSize = 2400;
    const pages: ExtractedPaperPage[] = [];
    const normalized = raw.replace(/[ \t]+/g, " ").trim();
    for (let i = 0; i < normalized.length && pages.length < 40; i += chunkSize) {
      const slice = normalized.slice(i, i + chunkSize).trim();
      if (slice) {
        const idx = pages.length;
        pages.push({ pageNumber: idx + 1, pageIndex: idx, text: slice });
      }
    }
    return pages;
  } catch {
    return [];
  }
}

/**
 * Extracts page-numbered text for a Zotero paper item (using live PDF.js when open,
 * Zotero fulltext cache when unopened, and abstract metadata fallback).
 */
export async function extractPaperBundle(
  win: Window,
  item: Zotero.Item,
  focusPage?: number | null,
): Promise<ExtractedPaperBundle> {
  const { paper, attachment } = resolvePrimaryAttachment(item);
  const paperTitle = String(paper.getField?.("title") ?? "Untitled paper").trim();
  const authorYear = formatAuthorYear(paper);

  let pages: ExtractedPaperPage[] = [];
  if (attachment) {
    const cached = pageCache.get(attachment.key);
    const cacheValid = Boolean(cached && Date.now() - cached.cachedAt < 5 * 60_000);
    const focusCovered =
      !focusPage || focusPage < 1 || Boolean(cached?.pagesByNumber.has(focusPage));

    if (cacheValid && cached && focusCovered) {
      pages = Array.from(cached.pagesByNumber.values()).sort((a, b) => a.pageNumber - b.pageNumber);
    } else {
      const openReader = findOpenReaderForAttachment(win, attachment.id);
      let freshlyRead: ExtractedPaperPage[] = [];
      if (openReader) {
        freshlyRead = await readPagesFromOpenPdfJs(openReader, focusPage);
      }
      if (freshlyRead.length === 0) {
        freshlyRead = await readPagesFromZoteroFulltextCache(attachment);
      }
      if (freshlyRead.length > 0) {
        pages = mergePagesIntoCache(attachment.key, freshlyRead);
      } else if (cacheValid && cached) {
        pages = Array.from(cached.pagesByNumber.values()).sort(
          (a, b) => a.pageNumber - b.pageNumber,
        );
      }
    }
  }

  // Always fall back to abstract / metadata on Page 1 if no PDF text exists yet
  if (pages.length === 0) {
    const abs = String(paper.getField?.("abstractNote") ?? "").trim();
    const venue = String(paper.getField?.("publicationTitle") ?? "").trim();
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
    }
  }

  return {
    itemKey: paper.key,
    attachmentKey: attachment?.key,
    paperTitle,
    authorYear,
    pages,
  };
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
  }

  // Respect explicit page references in the user's question (`page 4`, `p. 4`, `第4页`)
  for (const m of userQuery.matchAll(/(?:page|p\.?)\s*(\d+)|第\s*(\d+)\s*页/gi)) {
    const p = Number(m[1] ?? m[2]);
    if (Number.isFinite(p) && p > 0) addPage(p);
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
    context: ReadingContextSnapshot;
    attachedQuotes: Array<{ text: string; pageNumber?: number }>;
    attachedMentions?: AttachedMentionContext[];
    userQuery: string;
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
  const mentions = options.attachedMentions ?? [];

  const addItem = (item: Zotero.Item | false | null | undefined) => {
    if (!item || item.deleted || isPrismInternal(item)) return;
    const { paper } = resolvePrimaryAttachment(item);
    if (!paper.deleted && !isPrismInternal(paper)) {
      targetItems.set(paper.key, paper);
    }
  };

  // 1. Active paper (when in paper scope and included)
  if (options.scope === "paper" && options.includeActivePaper && options.context.itemKey) {
    try {
      const active = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, options.context.itemKey);
      addItem(active);
    } catch {
      // Non-fatal
    }
  }

  // 2. `@Mention` papers, PDFs, collections, and tags
  let scopeLabel: string | undefined;
  for (const m of mentions) {
    const mentionLibId = m.libraryID ?? libraryID;
    try {
      if (m.kind === "item" || m.kind === "pdf") {
        const it = await Zotero.Items.getByLibraryAndKeyAsync(mentionLibId, m.key);
        addItem(it);
      } else if (m.kind === "collection") {
        scopeLabel = scopeLabel ?? `Collection: ${m.label}`;
        const rawCol = Zotero.Collections.getByLibraryAndKey(mentionLibId, m.key);
        const childItems: Zotero.Item[] =
          rawCol && typeof rawCol === "object" ? (rawCol.getChildItems?.(false) ?? []) : [];
        for (const it of childItems) {
          if (it.isRegularItem?.()) addItem(it);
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
        scopeLabel = col.name || options.context.collectionName || "Current Collection";
        const children = col.getChildItems?.(false) ?? [];
        for (const it of children) {
          if (it.isRegularItem?.()) addItem(it);
        }
      }
    } catch (err) {
      logger.debug(`Collection synthesis load skipped: ${String(err)}`);
    }
  }

  // 4. Library scope (`scope === "library"`): rank top query-matching papers in the library
  if (options.scope === "library" && targetItems.size < 8) {
    scopeLabel = scopeLabel ?? "Entire Zotero Library";
    try {
      const itemsApi = Zotero.Items as unknown as {
        getAll?: (
          libId: number,
          onlyTopLevel?: boolean,
          includeDeleted?: boolean,
          excludeAnnotations?: boolean,
        ) => Promise<Zotero.Item[]>;
      };
      const allTop =
        typeof itemsApi?.getAll === "function"
          ? await itemsApi.getAll(libraryID, true, false, true)
          : [];
      const queryTerms = tokenizeQuery(options.userQuery);
      const scored = allTop
        .filter((it) => it && !it.deleted && it.isRegularItem?.() && !isPrismInternal(it))
        .map((it) => {
          const hay = [
            String(it.getField?.("title") ?? ""),
            String(it.getField?.("abstractNote") ?? ""),
            formatAuthorYear(it) ?? "",
          ].join(" ");
          return { item: it, score: scoreTextForQuery(hay, queryTerms) };
        })
        .sort((a, b) => b.score - a.score);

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

  // Cap papers cleanly for synthesis prompt budget (rank by title/abstract match when > 8 papers)
  let selectedPapers = allPapers;
  if (allPapers.length > 8) {
    const queryTerms = tokenizeQuery(options.userQuery);
    selectedPapers = [...allPapers]
      .sort((a, b) => {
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

  const pagesPerPaper = crossPaper ? (selectedPapers.length > 4 ? 1 : 2) : 5;

  for (const paper of selectedPapers) {
    const isActivePaper = paper.key === options.context.itemKey;
    const bundle = await extractPaperBundle(
      win,
      paper,
      isActivePaper ? options.context.currentPage : null,
    );

    const chosenPages = selectRelevantPagesFromBundle(bundle, options.userQuery, {
      currentPage: isActivePaper ? options.context.currentPage : null,
      maxPages: pagesPerPaper,
    });

    // If active paper has a live viewport passage on currentPage and wasn't extracted by PDF.js getPage, include it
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
        excerpt: page.text.slice(0, crossPaper ? 1100 : 1600),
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
