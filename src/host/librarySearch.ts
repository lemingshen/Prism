/**
 * Structured metadata & Zotero built-in full-text PDF search host module (FR-6.1).
 * Wraps `Zotero.Search` (title, creators, year, venue, DOI, tags, collections, and
 * `fulltextContent` via `Zotero.Fulltext`) and extracts page-numbered matching snippets.
 */

import {
  filterAndRankStructuredItems,
  tokenizeSearchQuery,
  type StructuredItemRecord,
} from "../core/semanticIndex";
import type { StructuredLibraryHit, StructuredLibraryQuery } from "../core/types";
import { PRISM_CHAT_STORE_TAG, PRISM_WORKSPACE_TAG } from "./chatStore";
import { logger } from "./logger";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";

function isInternalItem(item: Zotero.Item): boolean {
  try {
    return Boolean(
      item.hasTag?.(PRISM_CHAT_STORE_TAG) || item.hasTag?.(PRISM_WORKSPACE_TAG),
    );
  } catch {
    return false;
  }
}

function summarizeAuthors(item: Zotero.Item): string {
  try {
    return (item.getCreators?.() ?? [])
      .map((c) => [c.firstName, c.lastName].filter(Boolean).join(" ").trim())
      .filter(Boolean)
      .join(", ");
  } catch {
    return "";
  }
}

function extractYear(item: Zotero.Item): string | undefined {
  const raw = String(item.getField?.("date") ?? "");
  return raw.match(/\b(19|20)\d{2}\b/)?.[0];
}

function extractVenue(item: Zotero.Item): string | undefined {
  const fields = ["publicationTitle", "proceedingsTitle", "conferenceName", "bookTitle", "publisher"];
  for (const field of fields) {
    try {
      const val = String(item.getField?.(field) ?? "").trim();
      if (val) return val;
    } catch {
      // Field may not apply to this Zotero itemType
    }
  }
  return undefined;
}

function getCollectionKeys(item: Zotero.Item): string[] {
  try {
    const ids = item.getCollections?.() ?? [];
    const keys: string[] = [];
    for (const id of ids) {
      const col = Zotero.Collections.get(id);
      if (col && !col.deleted) keys.push(col.key);
    }
    return keys;
  } catch {
    return [];
  }
}

function getPrimaryPdfAttachmentKey(item: Zotero.Item): string | undefined {
  try {
    const attIds = item.getAttachments?.() ?? [];
    for (const id of attIds) {
      const att = Zotero.Items.get(id);
      if (
        att &&
        !att.deleted &&
        !isInternalItem(att) &&
        (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")
      ) {
        return att.key;
      }
    }
  } catch {
    // Non-fatal
  }
  return undefined;
}

function resolveRegularParent(item: Zotero.Item | false | null | undefined): Zotero.Item | null {
  if (!item || item.deleted || isInternalItem(item)) return null;
  if (item.isRegularItem?.()) return item;
  if (item.parentItem && !item.parentItem.deleted && item.parentItem.isRegularItem?.() && !isInternalItem(item.parentItem)) {
    return item.parentItem;
  }
  return null;
}

function extractMatchingPageSnippets(
  pages: Array<{ pageNumber: number; text: string }>,
  fulltextQuery: string,
  maxSnippets = 3,
): Array<{ pageNumber: number; snippet: string }> {
  const terms = tokenizeSearchQuery(fulltextQuery);
  const phraseLower = fulltextQuery.trim().toLowerCase();
  if (terms.length === 0 && !phraseLower) return [];

  const scoredPages: Array<{ pageNumber: number; snippet: string; score: number }> = [];
  for (const page of pages) {
    const lower = page.text.toLowerCase();
    let bestPos = phraseLower.length >= 3 ? lower.indexOf(phraseLower) : -1;
    let score = bestPos !== -1 ? 10 : 0;

    for (const term of terms) {
      const pos = lower.indexOf(term);
      if (pos !== -1) {
        score += 2;
        if (bestPos === -1) bestPos = pos;
      }
    }

    if (score > 0 && bestPos !== -1) {
      const start = Math.max(0, bestPos - 110);
      const end = Math.min(page.text.length, bestPos + 310);
      const prefix = start > 0 ? "…" : "";
      const suffix = end < page.text.length ? "…" : "";
      const snippet = `${prefix}${page.text.slice(start, end).replace(/\s+/g, " ").trim()}${suffix}`;
      scoredPages.push({ pageNumber: page.pageNumber, snippet, score });
    }
  }

  return scoredPages
    .sort((a, b) => b.score - a.score || a.pageNumber - b.pageNumber)
    .slice(0, maxSnippets)
    .map(({ pageNumber, snippet }) => ({ pageNumber, snippet }));
}

async function queryZoteroCandidateItems(
  query: StructuredLibraryQuery,
): Promise<{ items: Zotero.Item[]; usedFulltextSearch: boolean }> {
  const libraryID = Zotero.Libraries.userLibraryID;
  const itemsByKey = new Map<string, Zotero.Item>();

  const hasNativeCondition = Boolean(
    query.title?.trim() ||
      query.creator?.trim() ||
      query.venue?.trim() ||
      query.doi?.trim() ||
      query.tag?.trim() ||
      query.collectionKey?.trim() ||
      query.fulltextQuery?.trim(),
  );

  let usedSearch = false;
  let usedFulltextSearch = false;
  if (hasNativeCondition) {
    try {
      const search = new Zotero.Search({ libraryID });
      search.addCondition("deleted", "false");
      if (query.collectionKey?.trim()) {
        search.addCondition("collection", "is", query.collectionKey.trim());
      }
      if (query.tag?.trim()) {
        search.addCondition("tag", "contains", query.tag.trim().replace(/^#/, ""));
      }
      if (query.title?.trim()) {
        search.addCondition("title", "contains", query.title.trim());
      }
      if (query.creator?.trim()) {
        search.addCondition("creator", "contains", query.creator.trim());
      }
      if (query.venue?.trim()) {
        search.addCondition("publicationTitle", "contains", query.venue.trim());
      }
      if (query.doi?.trim()) {
        const cleanDoi = query.doi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
        search.addCondition("DOI", "contains", cleanDoi);
      }
      if (query.fulltextQuery?.trim()) {
        // Zotero's built-in `Zotero.Fulltext` PDF index condition
        search.addCondition("fulltextContent", "contains", query.fulltextQuery.trim());
        search.addCondition("includeParentsAndChildren", "true");
        usedFulltextSearch = true;
      }

      const ids = await search.search();
      for (const id of ids) {
        const regular = resolveRegularParent(Zotero.Items.get(id));
        if (regular) {
          itemsByKey.set(regular.key, regular);
        }
      }
      usedSearch = true;
    } catch (err) {
      usedFulltextSearch = false;
      logger.debug(`Structured Zotero.Search fallback triggered: ${String(err)}`);
    }
  }

  // Fallback to library/collection scan if `Zotero.Search` threw, or for pure year/keyword queries
  // (or if `venue` matched proceedingsTitle/conferenceName rather than publicationTitle).
  if (!usedSearch || (query.venue?.trim() && itemsByKey.size === 0)) {
    try {
      let pool: Zotero.Item[] = [];
      if (query.collectionKey?.trim()) {
        const rawCol = Zotero.Collections.getByLibraryAndKey(libraryID, query.collectionKey.trim());
        pool = rawCol && typeof rawCol === "object" ? (rawCol.getChildItems?.(false) ?? []) : [];
      } else {
        const itemsApi = Zotero.Items as unknown as {
          getAll?: (
            libId: number,
            onlyTopLevel?: boolean,
            includeDeleted?: boolean,
            excludeAnnotations?: boolean,
          ) => Promise<Zotero.Item[]>;
        };
        pool =
          typeof itemsApi.getAll === "function"
            ? await itemsApi.getAll(libraryID, true, false, true)
            : [];
      }
      for (const it of pool) {
        const regular = resolveRegularParent(it);
        if (regular) itemsByKey.set(regular.key, regular);
      }
    } catch (err) {
      logger.error(err, "Fallback structured library scan failed");
    }
  }

  return { items: Array.from(itemsByKey.values()), usedFulltextSearch };
}

/**
 * Structured metadata & full-text search across the user's Zotero library (`FR-6.1`).
 */
export async function searchStructuredLibrary(
  win: Window,
  query: StructuredLibraryQuery,
): Promise<StructuredLibraryHit[]> {
  if (typeof Zotero === "undefined") {
    return [];
  }

  const { items: candidates, usedFulltextSearch } = await queryZoteroCandidateItems(query);
  const fulltextQuery = query.fulltextQuery?.trim() ?? "";
  const records: StructuredItemRecord[] = [];

  for (const item of candidates) {
    const title = String(item.getField?.("title") ?? "").trim() || "Untitled";
    const tags = (item.getTags?.() ?? [])
      .map((t) => t.tag)
      .filter((t) => Boolean(t) && !t.startsWith("_ai_"));
    const record: StructuredItemRecord = {
      itemKey: item.key,
      attachmentKey: getPrimaryPdfAttachmentKey(item),
      title,
      authorsSummary: summarizeAuthors(item),
      authorYear: formatAuthorYear(item),
      year: extractYear(item),
      venue: extractVenue(item),
      doi: String(item.getField?.("DOI") ?? "").trim() || undefined,
      tags,
      collectionKeys: getCollectionKeys(item),
      abstractText: String(item.getField?.("abstractNote") ?? "").trim(),
    };
    records.push(record);
  }

  // If fulltextQuery is requested, extract exact page-numbered matching snippets from top candidates
  if (fulltextQuery) {
    // First pre-filter by non-fulltext metadata constraints to avoid unnecessary disk reads
    const preFiltered = filterAndRankStructuredItems(records, {
      ...query,
      fulltextQuery: undefined,
      limit: usedFulltextSearch ? 60 : 24,
    });
    const itemByKey = new Map(candidates.map((it) => [it.key, it]));
    const enriched: StructuredItemRecord[] = [];

    for (const hit of preFiltered) {
      const item = itemByKey.get(hit.itemKey);
      const baseRec = records.find((r) => r.itemKey === hit.itemKey);
      if (!item || !baseRec) continue;
      try {
        const bundle = await extractPaperBundle(win, item);
        const snippets = extractMatchingPageSnippets(bundle.pages, fulltextQuery, 3);
        if (snippets.length > 0) {
          enriched.push({ ...baseRec, fulltextSnippets: snippets });
        }
      } catch {
        // Skip unreadable PDF cache
      }
    }

    return filterAndRankStructuredItems(enriched, query);
  }

  return filterAndRankStructuredItems(records, query);
}
