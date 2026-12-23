import {
  extractPrimaryCodeRepoFromMetadata,
  hasQuickCodeRepoHint,
  type CodeBridgePdfLinkInput,
} from "../core/codeBridge";
import type { DetectedCodeRepo, ReadingContextSnapshot } from "../core/types";
import {
  PRISM_BRIEF_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { logger } from "./logger";
import {
  extractReaderVisibleNonPdfPassage,
  getReaderLocationInfo,
  getReaderPdfViewerWindow,
  getReaderSelectedAnnotations,
  type ZoteroReaderCompat,
} from "./readerAccess";

const DETECTED_REPO_CACHE_TTL_MS = 10 * 60 * 1000;
const detectedCodeRepoCache = new Map<
  string,
  { repo: DetectedCodeRepo | null; checkedAt: number }
>();

export function hasCachedDetectedCodeRepo(itemKey: string | null | undefined): boolean {
  if (!itemKey) return false;
  const entry = detectedCodeRepoCache.get(itemKey);
  if (!entry) return false;
  if (Date.now() - entry.checkedAt > DETECTED_REPO_CACHE_TTL_MS) {
    detectedCodeRepoCache.delete(itemKey);
    return false;
  }
  return true;
}

export function getCachedDetectedCodeRepo(itemKey: string | null | undefined): DetectedCodeRepo | null {
  if (!itemKey) return null;
  const entry = detectedCodeRepoCache.get(itemKey);
  if (!entry) return null;
  if (Date.now() - entry.checkedAt > DETECTED_REPO_CACHE_TTL_MS) {
    detectedCodeRepoCache.delete(itemKey);
    return null;
  }
  return entry.repo;
}

export function setCachedDetectedCodeRepo(
  itemKey: string | null | undefined,
  repo: DetectedCodeRepo | null,
): void {
  if (!itemKey) return;
  if (detectedCodeRepoCache.size > 160) {
    const oldestKey = detectedCodeRepoCache.keys().next().value;
    if (oldestKey) detectedCodeRepoCache.delete(oldestKey);
  }
  detectedCodeRepoCache.set(itemKey, { repo, checkedAt: Date.now() });
}

interface ZoteroTabLike {
  id: string;
  type: string;
  title?: string;
}

interface ZoteroWindowLike extends Window {
  Zotero_Tabs?: {
    selectedID?: string;
    selectedType?: string;
    _tabs?: ZoteroTabLike[];
  };
  ZoteroPane?: {
    getSelectedItems?: () => Zotero.Item[];
    getSelectedCollections?: () => Zotero.Collection[];
    getSelectedCollection?: () => Zotero.Collection | false | null;
  };
}

function summarizeAuthors(item: Zotero.Item): string | null {
  try {
    const creators = item.getCreators?.() ?? [];
    if (creators.length === 0) {
      return null;
    }
    const first = creators[0];
    const firstName = first?.lastName || first?.firstName || "";
    if (!firstName) {
      return null;
    }
    if (creators.length === 1) {
      return firstName;
    }
    if (creators.length === 2) {
      const second = creators[1];
      const secondName = second?.lastName || second?.firstName || "";
      return secondName ? `${firstName} & ${secondName}` : `${firstName} et al.`;
    }
    return `${firstName} et al.`;
  } catch {
    return null;
  }
}

function extractYear(item: Zotero.Item): string | null {
  try {
    const raw = String(item.getField?.("date") ?? "");
    const match = raw.match(/\b(19|20)\d{2}\b/);
    return match ? match[0] : null;
  } catch {
    return null;
  }
}

function resolvePaperAndAttachment(item: Zotero.Item): {
  paper: Zotero.Item;
  attachment: Zotero.Item | null;
} {
  try {
    if (item.isAttachment?.()) {
      const parent = item.parentItem;
      if (parent && parent.isRegularItem?.()) {
        return { paper: parent, attachment: item };
      }
      return { paper: item, attachment: item };
    }
    if (item.isNote?.() && item.parentItem) {
      return resolvePaperAndAttachment(item.parentItem);
    }
    if (item.isRegularItem?.()) {
      const attachmentIds = item.getAttachments?.() ?? [];
      let epubCandidate: Zotero.Item | null = null;
      let htmlCandidate: Zotero.Item | null = null;
      for (const attId of attachmentIds) {
        const att = Zotero.Items.get(attId);
        if (!att || att.deleted) continue;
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
      if (epubCandidate) return { paper: item, attachment: epubCandidate };
      if (htmlCandidate) return { paper: item, attachment: htmlCandidate };
      const firstAtt = attachmentIds[0] ? Zotero.Items.get(attachmentIds[0]) : false;
      return { paper: item, attachment: firstAtt || null };
    }
  } catch {
    // Fallback below
  }
  return { paper: item, attachment: null };
}

function estimatePaperTokensFromPages(totalPages: number | null): number {
  if (totalPages && totalPages > 0) {
    return totalPages * 650;
  }
  return 0;
}

function getItemCollectionKeys(paper: Zotero.Item): string[] {
  try {
    const colIds = paper.getCollections?.() ?? [];
    const keys = new Set<string>();
    for (const cid of colIds) {
      const col = Zotero.Collections.get(cid);
      if (col && typeof col === "object" && !col.deleted && col.key) {
        keys.add(col.key);
      }
    }
    return Array.from(keys).sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

/**
 * Reads already-rendered clickable hyperlink elements (`.annotationLayer a[href]`) in an open
 * PDF.js reader DOM without triggering any layout reflow. Catches `\href{https://github.com/...}{Code}`
 * links synchronously even when the URL never appears in visible PDF text.
 */
function extractReaderDomRepoLinks(iframeWin: Window | null | undefined): CodeBridgePdfLinkInput[] {
  if (!iframeWin?.document) return [];
  const out: CodeBridgePdfLinkInput[] = [];
  try {
    const anchors = iframeWin.document.querySelectorAll<HTMLAnchorElement>(
      ".annotationLayer a[href], .linkAnnotation a[href]",
    );
    const seen = new Set<string>();
    const cap = Math.min(anchors.length, 160);
    for (let i = 0; i < cap; i += 1) {
      const a = anchors[i]!;
      const href = (a.getAttribute("href") || a.href || "").trim();
      if (!href || !hasQuickCodeRepoHint(href) || seen.has(href)) continue;
      seen.add(href);
      const pageHost = a.closest<HTMLElement>("[data-page-number]");
      const pageNumRaw = pageHost?.getAttribute("data-page-number");
      const pageNumber = pageNumRaw && /^\d+$/.test(pageNumRaw) ? Number(pageNumRaw) : undefined;
      const anchorText = (a.textContent || a.getAttribute("title") || "").trim().slice(0, 80);
      out.push({ url: href, anchorText: anchorText || undefined, pageNumber });
    }
  } catch {
    // Non-fatal DOM link scan
  }
  return out;
}

/**
 * Synchronously collects quick repository URL hints from child linked-URL attachments and
 * user child notes (skipping Prism's internal storage/brief notes).
 */
function collectQuickChildNoteAndLinkHints(paper: Zotero.Item): string {
  const parts: string[] = [];
  try {
    const attIds = paper.getAttachments?.() ?? [];
    for (const aid of attIds.slice(0, 12)) {
      const att = Zotero.Items.get(aid);
      if (!att || att.deleted) continue;
      const attUrl = String(att.getField?.("url") ?? "").trim();
      if (attUrl && hasQuickCodeRepoHint(attUrl)) {
        const attTitle = String(att.getField?.("title") ?? "").trim();
        parts.push(attTitle ? `${attTitle} ${attUrl}` : attUrl);
      }
    }
  } catch {
    // Ignore child attachment errors
  }
  try {
    const noteIds = paper.getNotes?.() ?? [];
    for (const nid of noteIds.slice(0, 8)) {
      const note = Zotero.Items.get(nid);
      if (!note || note.deleted) continue;
      const tags = (note.getTags?.() ?? []).map((t) => String(t.tag ?? ""));
      if (
        tags.includes(PRISM_CHAT_STORE_TAG) ||
        tags.includes(PRISM_CHAT_MEDIA_TAG) ||
        tags.includes(PRISM_WORKSPACE_TAG) ||
        tags.includes(PRISM_BRIEF_TAG)
      ) {
        continue;
      }
      const rawHtml = String(note.getNote?.() ?? "");
      if (!rawHtml || !hasQuickCodeRepoHint(rawHtml)) continue;
      const hrefs: string[] = [];
      const hrefRe = /href\s*=\s*["'](https?:\/\/[^"']+)["']/gi;
      let m: RegExpExecArray | null;
      while ((m = hrefRe.exec(rawHtml)) !== null) {
        if (m[1]) hrefs.push(m[1]);
      }
      const plain = rawHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1200);
      parts.push([plain, ...hrefs].filter(Boolean).join(" "));
    }
  } catch {
    // Ignore child note errors
  }
  return parts.join("\n");
}

function detectCodeRepoFromItem(
  paper: Zotero.Item,
  viewportPassage?: string | null,
  readerDomLinks?: readonly CodeBridgePdfLinkInput[],
): DetectedCodeRepo | null {
  try {
    // 1. Instant hit from async background PDF / hyperlink / project-page / registry discovery cache
    const cached = getCachedDetectedCodeRepo(paper.key);
    if (cached) return cached;

    const url = String(paper.getField?.("url") ?? "");
    const extra = String(paper.getField?.("extra") ?? "");
    const abstractNote = String(paper.getField?.("abstractNote") ?? "");
    const visibleText = viewportPassage ?? "";
    const notesText = collectQuickChildNoteAndLinkHints(paper);
    const pdfLinks = readerDomLinks ?? [];

    if (
      !hasQuickCodeRepoHint(url) &&
      !hasQuickCodeRepoHint(extra) &&
      !hasQuickCodeRepoHint(abstractNote) &&
      !hasQuickCodeRepoHint(visibleText) &&
      !notesText &&
      pdfLinks.length === 0
    ) {
      return null;
    }
    const title = String(paper.getField?.("title") ?? "");
    const authors = (paper.getCreators?.() ?? [])
      .map((c) => String(c.lastName || c.firstName || "").trim())
      .filter(Boolean);
    return extractPrimaryCodeRepoFromMetadata({
      url,
      extra,
      abstractNote: [abstractNote, visibleText].filter(Boolean).join("\n"),
      notesText: notesText || undefined,
      pdfLinks: pdfLinks.length > 0 ? pdfLinks : undefined,
      title,
      authors,
    });
  } catch {
    return null;
  }
}

/**
 * Extracts visible text from the active PDF.js reader page textLayer (`FR-3.2`).
 * Fast, synchronous DOM read with zero blocking and a safe character cap.
 */
function extractVisibleViewportPassage(
  iframeWin: Window | undefined,
  currentPage: number | null,
): string | null {
  if (!iframeWin?.document || !currentPage) {
    return null;
  }
  try {
    const doc = iframeWin.document;
    const pageEl =
      doc.querySelector<HTMLElement>(`.page[data-page-number="${currentPage}"]`) ??
      doc.querySelector<HTMLElement>(`[data-page-number="${currentPage}"]`);
    if (!pageEl) return null;

    const textLayer = pageEl.querySelector<HTMLElement>(".textLayer") ?? pageEl;
    const spans = textLayer.querySelectorAll("span, div");
    const viewHeight = iframeWin.innerHeight || 900;

    const visibleParts: string[] = [];
    const fallbackParts: string[] = [];
    let visibleChars = 0;
    let fallbackChars = 0;

    for (let i = 0; i < spans.length; i += 1) {
      const span = spans[i] as HTMLElement;
      if (span.children.length > 0) continue;
      const txt = (span.textContent ?? "").trim();
      if (!txt) continue;

      if (fallbackChars < 6500) {
        fallbackParts.push(txt);
        fallbackChars += txt.length + 1;
      }

      const rect = span.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom >= 0 && rect.top <= viewHeight) {
        visibleParts.push(txt);
        visibleChars += txt.length + 1;
        if (visibleChars >= 6500) break;
      }
    }

    const chosen = visibleParts.length >= 6 ? visibleParts : fallbackParts;
    const joined = chosen.join(" ").replace(/\s+/g, " ").trim();
    return joined.length >= 20 ? joined.slice(0, 6500) : null;
  } catch {
    return null;
  }
}

export function detectReadingContext(
  win: Window,
  options?: { includeViewportPassage?: boolean },
): ReadingContextSnapshot {
  const includeViewportPassage = options?.includeViewportPassage !== false;
  const zWin = win as ZoteroWindowLike;
  const empty: ReadingContextSnapshot = {
    source: "empty",
    itemKey: null,
    attachmentKey: null,
    title: null,
    authorsSummary: null,
    year: null,
    collectionName: null,
    collectionKey: null,
    itemCollectionKeys: [],
    currentPage: null,
    totalPages: null,
    readerType: null,
    sectionLabel: null,
    locationCfi: null,
    estimatedPaperTokens: 0,
    selectedText: null,
    viewportPassage: null,
    detectedCodeRepo: null,
    selectedAnnotations: [],
  };

  try {
    const selectedCollections =
      typeof zWin.ZoteroPane?.getSelectedCollections === "function"
        ? zWin.ZoteroPane.getSelectedCollections()
        : [];
    const selectedCollection =
      selectedCollections[0] ??
      (typeof zWin.ZoteroPane?.getSelectedCollections !== "function"
        ? zWin.ZoteroPane?.getSelectedCollection?.()
        : null);
    const collectionName =
      selectedCollection && typeof selectedCollection === "object"
        ? (selectedCollection.name ?? null)
        : null;
    const collectionKey =
      selectedCollection && typeof selectedCollection === "object"
        ? (selectedCollection.key ?? null)
        : null;

    const selectedTabId = zWin.Zotero_Tabs?.selectedID;
    const activeTab = zWin.Zotero_Tabs?._tabs?.find((tab) => tab.id === selectedTabId);

    if (selectedTabId && (activeTab?.type === "reader" || zWin.Zotero_Tabs?.selectedType === "reader")) {
      const reader = Zotero.Reader.getByTabID(selectedTabId) as ZoteroReaderCompat | undefined;

      if (reader?.itemID) {
        const rawItem = Zotero.Items.get(reader.itemID);
        if (rawItem) {
          const { paper, attachment } = resolvePaperAndAttachment(rawItem);
          const loc = getReaderLocationInfo(reader, attachment ?? rawItem);
          const viewerWin = getReaderPdfViewerWindow(reader);
          const viewportPassage = includeViewportPassage
            ? loc.readerType === "pdf"
              ? extractVisibleViewportPassage(viewerWin ?? undefined, loc.currentPage)
              : extractReaderVisibleNonPdfPassage(reader)
            : null;
          const readerDomLinks =
            loc.readerType === "pdf" ? extractReaderDomRepoLinks(viewerWin) : [];
          const selectedAnnotations =
            loc.readerType === "pdf"
              ? getReaderSelectedAnnotations(win, reader, attachment ?? rawItem)
              : [];

          return {
            source: "reader",
            itemKey: paper.key,
            attachmentKey: attachment?.key ?? rawItem.key,
            libraryID: paper.libraryID,
            title: String(paper.getField?.("title") ?? activeTab?.title ?? "Untitled paper"),
            authorsSummary: summarizeAuthors(paper),
            year: extractYear(paper),
            collectionName,
            collectionKey,
            itemCollectionKeys: getItemCollectionKeys(paper),
            currentPage: loc.currentPage,
            totalPages: loc.totalPages,
            readerType: loc.readerType,
            sectionLabel: loc.sectionLabel,
            locationCfi: loc.locationCfi,
            estimatedPaperTokens:
              estimatePaperTokensFromPages(loc.totalPages) ||
              (viewportPassage ? Math.ceil(viewportPassage.length / 4) : 0),
            selectedText: null,
            viewportPassage,
            detectedCodeRepo: detectCodeRepoFromItem(paper, viewportPassage, readerDomLinks),
            selectedAnnotations,
          };
        }
      }
    }

    const selectedItems = zWin.ZoteroPane?.getSelectedItems?.() ?? [];
    const primary = selectedItems[0];
    if (primary) {
      const { paper, attachment } = resolvePaperAndAttachment(primary);
      return {
        source: "library",
        itemKey: paper.key,
        attachmentKey: attachment?.key ?? null,
        libraryID: paper.libraryID,
        title: String(paper.getField?.("title") ?? "Untitled item"),
        authorsSummary: summarizeAuthors(paper),
        year: extractYear(paper),
        collectionName,
        collectionKey,
        itemCollectionKeys: getItemCollectionKeys(paper),
        currentPage: null,
        totalPages: null,
        estimatedPaperTokens: 0,
        selectedText: null,
        detectedCodeRepo: detectCodeRepoFromItem(paper),
      };
    }

    return { ...empty, collectionName, collectionKey };
  } catch (err) {
    logger.error(err, "Failed to detect active reading context");
    return empty;
  }
}
