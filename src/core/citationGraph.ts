/**
 * Pure TypeScript Citation & Related-Work Graph Engine (Epic 18: FR-18.2).
 *
 * - Normalizes scholarly works from OpenAlex (primary), Semantic Scholar, and Crossref
 * - Cross-matches every graph node against the user's local Zotero library by normalized DOI,
 *   arXiv ID, PMID, exact title, and fuzzy title+year similarity
 * - Builds References + Citations, Co-Citation / Bibliographic Coupling / Related Works,
 *   and 100% Offline Local Library Only graphs (capped cleanly at 150 nodes / 600 edges)
 * - Provides deterministic 7-day TTL cache helpers and interactive filter helpers
 *
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import type {
  CitationGraphData,
  CitationGraphEdge,
  CitationGraphEdgeKind,
  CitationGraphMode,
  CitationGraphNode,
  CitationGraphRelationTag,
  CitationGraphSource,
  CitationGraphStats,
} from "./types";

export const CITATION_GRAPH_MAX_SEEDS = 10;
export const CITATION_GRAPH_DEFAULT_MAX_NODES = 120;
export const CITATION_GRAPH_HARD_MAX_NODES = 150;
export const CITATION_GRAPH_HARD_MAX_EDGES = 600;
export const CITATION_GRAPH_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const CITATION_GRAPH_CACHE_MAX_ENTRIES = 40;

export interface LocalLibraryPaperRecord {
  itemKey: string;
  libraryID?: number;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  pmid?: string;
  abstractText?: string;
  url?: string;
  tags?: string[];
  collectionKeys?: string[];
  collectionNames?: string[];
  /** Extracted DOIs / arXiv IDs / titles found in item `extra` or notes for local offline citation linking */
  citedDois?: string[];
  citedArxivIds?: string[];
  citedTitles?: string[];
}

export interface ExternalWorkRecord {
  openAlexId?: string;
  semanticScholarId?: string;
  doi?: string;
  arxivId?: string;
  pmid?: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  citationCount?: number;
  referenceCount?: number;
  abstractText?: string;
  url?: string;
  openAccessPdfUrl?: string;
  source: Exclude<CitationGraphSource, "zotero">;
  referencedOpenAlexIds?: string[];
  relatedOpenAlexIds?: string[];
  referencedDois?: string[];
}

export interface ExternalSeedNeighborhood {
  seedItemKey: string;
  seedWork?: ExternalWorkRecord | null;
  references: ExternalWorkRecord[];
  citations: ExternalWorkRecord[];
  related: ExternalWorkRecord[];
  /** Optional second-hop co-citation / coupling links: `{ fromKey, toKey, kind, weight }` */
  extraLinks?: Array<{
    source: ExternalWorkRecord;
    target: ExternalWorkRecord;
    kind: CitationGraphEdgeKind;
    weight: number;
  }>;
}

export interface CitationGraphCacheEntry {
  key: string;
  cachedAt: number;
  expiresAt: number;
  graph: CitationGraphData;
}

export interface CitationGraphCacheStore {
  schemaVersion: 1;
  entries: Record<string, CitationGraphCacheEntry>;
}

export interface CitationGraphFilterOptions {
  searchQuery?: string;
  libraryFilter?: "all" | "in_library" | "missing";
  directionFilter?: "all" | "references" | "citations" | "related";
  minYear?: number | null;
  maxYear?: number | null;
  minCitations?: number | null;
}

// ── Identifier & Title Normalization ────────────────────────────────────────────

export function normalizeGraphDoi(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  let cleaned = raw.trim();
  if (!cleaned) return undefined;
  cleaned = cleaned
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .replace(/[.,;)\]]+$/, "")
    .trim()
    .toLowerCase();
  return /^10\.\d{4,9}\/\S+$/i.test(cleaned) ? cleaned : undefined;
}

export function extractArxivId(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const text = raw.trim();
  if (!text) return undefined;
  // Modern arXiv ID: YYMM.NNNNN[vN] (including 10.48550/arXiv.YYMM.NNNNN or arxiv.org/abs/...)
  const modern = text.match(
    /(?:arxiv[:/\s.]+|10\.48550\/arxiv\.|arxiv\.org\/(?:abs|pdf|html)\/)(\d{4}\.\d{4,5})(?:v\d+)?/i,
  );
  if (modern?.[1]) return modern[1].toLowerCase();
  const bareModern = text.match(/^(\d{4}\.\d{4,5})(?:v\d+)?$/);
  if (bareModern?.[1]) return bareModern[1].toLowerCase();
  // Legacy arXiv ID: e.g. cs/0501001
  const legacy = text.match(
    /(?:arxiv[:/\s]+|arxiv\.org\/(?:abs|pdf)\/)([a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?/i,
  );
  if (legacy?.[1]) return legacy[1].toLowerCase();
  return undefined;
}

export function normalizePmid(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const text = raw.trim();
  if (!text) return undefined;
  const m = text.match(/(?:pmid[:\s]*|pubmed\.ncbi\.nlm\.nih\.gov\/)(\d{5,10})/i);
  if (m?.[1]) return m[1];
  if (/^\d{5,10}$/.test(text)) return text;
  return undefined;
}

export function normalizeOpenAlexId(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const m = raw.trim().match(/(W\d{4,})$/i);
  return m?.[1] ? m[1].toUpperCase() : undefined;
}

const STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "in",
  "on",
  "for",
  "to",
  "and",
  "or",
  "with",
  "by",
  "from",
  "via",
  "using",
  "based",
  "toward",
  "towards",
  "as",
  "at",
  "is",
  "are",
  "be",
  "that",
  "this",
  "into",
  "over",
  "under",
  "through",
  "about",
  "between",
  "study",
  "analysis",
  "paper",
  "approach",
  "method",
  "methods",
  "model",
  "models",
  "system",
  "systems",
]);

export function normalizeGraphTitle(raw?: string | null): string {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, " ")
    .replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeGraphText(raw: string, stripStopwords = true): string[] {
  const norm = normalizeGraphTitle(raw);
  if (!norm) return [];
  const rawTokens = norm.split(" ");
  const out: string[] = [];
  for (const tok of rawTokens) {
    if (!tok) continue;
    // Keep CJK characters or length >= 2 tokens
    if (tok.length < 2 && !/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(tok)) continue;
    if (stripStopwords && STOPWORDS.has(tok)) continue;
    out.push(tok);
  }
  return out;
}

export function computeTitleSimilarity(titleA: string, titleB: string): number {
  const normA = normalizeGraphTitle(titleA);
  const normB = normalizeGraphTitle(titleB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const toksA = tokenizeGraphText(normA, true);
  const toksB = tokenizeGraphText(normB, true);
  if (toksA.length < 2 || toksB.length < 2) {
    return normA === normB ? 1 : 0;
  }

  const setA = new Set(toksA);
  const setB = new Set(toksB);
  let intersect = 0;
  for (const t of setA) {
    if (setB.has(t)) intersect += 1;
  }
  const union = setA.size + setB.size - intersect;
  if (union === 0) return 0;
  const jaccard = intersect / union;

  // Subtitle containment boost (e.g. "FedConv" vs "FedConv: A Learning-on-Model Paradigm...")
  const minLen = Math.min(setA.size, setB.size);
  if (minLen >= 4 && intersect === minLen && (normA.includes(normB) || normB.includes(normA))) {
    return Math.max(jaccard, 0.9);
  }
  return jaccard;
}

// ── Zotero Library Cross-Matcher ────────────────────────────────────────────────

export interface LibraryMatcherIndex {
  byItemKey: Map<string, LocalLibraryPaperRecord>;
  byDoi: Map<string, LocalLibraryPaperRecord>;
  byArxiv: Map<string, LocalLibraryPaperRecord>;
  byPmid: Map<string, LocalLibraryPaperRecord>;
  byExactTitle: Map<string, LocalLibraryPaperRecord>;
  byFirstToken: Map<string, LocalLibraryPaperRecord[]>;
  all: LocalLibraryPaperRecord[];
}

export function createLibraryMatcher(items: LocalLibraryPaperRecord[]): LibraryMatcherIndex {
  const byItemKey = new Map<string, LocalLibraryPaperRecord>();
  const byDoi = new Map<string, LocalLibraryPaperRecord>();
  const byArxiv = new Map<string, LocalLibraryPaperRecord>();
  const byPmid = new Map<string, LocalLibraryPaperRecord>();
  const byExactTitle = new Map<string, LocalLibraryPaperRecord>();
  const byFirstToken = new Map<string, LocalLibraryPaperRecord[]>();

  for (const item of items) {
    if (!item.itemKey) continue;
    byItemKey.set(item.itemKey, item);

    const doi = normalizeGraphDoi(item.doi);
    if (doi && !byDoi.has(doi)) byDoi.set(doi, item);

    const arxiv =
      extractArxivId(item.arxivId) ?? extractArxivId(item.doi) ?? extractArxivId(item.url);
    if (arxiv && !byArxiv.has(arxiv)) byArxiv.set(arxiv, item);

    const pmid = normalizePmid(item.pmid) ?? normalizePmid(item.url);
    if (pmid && !byPmid.has(pmid)) byPmid.set(pmid, item);

    const normTitle = normalizeGraphTitle(item.title);
    if (normTitle && !byExactTitle.has(normTitle)) {
      byExactTitle.set(normTitle, item);
    }

    const tokens = tokenizeGraphText(normTitle, true);
    // Bucket by first 2 content tokens so fuzzy matching stays O(1) amortized even in 10k-paper libraries
    const keys = new Set<string>(tokens.slice(0, 2));
    for (const k of keys) {
      let bucket = byFirstToken.get(k);
      if (!bucket) {
        bucket = [];
        byFirstToken.set(k, bucket);
      }
      bucket.push(item);
    }
  }

  return {
    byItemKey,
    byDoi,
    byArxiv,
    byPmid,
    byExactTitle,
    byFirstToken,
    all: items,
  };
}

export function matchWorkToLibrary(
  candidate: {
    itemKey?: string;
    doi?: string;
    arxivId?: string;
    pmid?: string;
    title?: string;
    year?: number;
    url?: string;
  },
  matcher: LibraryMatcherIndex,
): LocalLibraryPaperRecord | null {
  if (candidate.itemKey) {
    const direct = matcher.byItemKey.get(candidate.itemKey);
    if (direct) return direct;
  }

  const doi = normalizeGraphDoi(candidate.doi);
  if (doi) {
    const hit = matcher.byDoi.get(doi);
    if (hit) return hit;
  }

  const arxiv =
    extractArxivId(candidate.arxivId) ??
    extractArxivId(candidate.doi) ??
    extractArxivId(candidate.url);
  if (arxiv) {
    const hit = matcher.byArxiv.get(arxiv);
    if (hit) return hit;
  }

  const pmid = normalizePmid(candidate.pmid) ?? normalizePmid(candidate.url);
  if (pmid) {
    const hit = matcher.byPmid.get(pmid);
    if (hit) return hit;
  }

  const normTitle = normalizeGraphTitle(candidate.title);
  if (!normTitle) return null;

  const exactHit = matcher.byExactTitle.get(normTitle);
  if (exactHit) {
    // If both years exist and differ by > 2 years (e.g. unrelated paper with same short title), skip
    if (
      candidate.year &&
      exactHit.year &&
      Math.abs(candidate.year - exactHit.year) > 2 &&
      normTitle.length < 24
    ) {
      // Fall through to fuzzy check
    } else {
      return exactHit;
    }
  }

  const tokens = tokenizeGraphText(normTitle, true);
  if (tokens.length < 3) return null;

  const candidatePool = new Set<LocalLibraryPaperRecord>();
  for (const k of tokens.slice(0, 3)) {
    const bucket = matcher.byFirstToken.get(k);
    if (!bucket) continue;
    for (const item of bucket) {
      candidatePool.add(item);
    }
  }

  let bestMatch: LocalLibraryPaperRecord | null = null;
  let bestScore = 0;
  for (const item of candidatePool) {
    if (candidate.year && item.year && Math.abs(candidate.year - item.year) > 1) {
      continue;
    }
    const sim = computeTitleSimilarity(normTitle, item.title);
    if (sim >= 0.84 && sim > bestScore) {
      bestScore = sim;
      bestMatch = item;
    }
  }
  return bestMatch;
}

// ── External API Parsers (OpenAlex, Semantic Scholar, Crossref) ────────────────

export function reconstructOpenAlexAbstract(invertedIndex: unknown): string | undefined {
  if (!invertedIndex || typeof invertedIndex !== "object" || Array.isArray(invertedIndex)) {
    return undefined;
  }
  const positions: Array<[number, string]> = [];
  for (const [word, idxs] of Object.entries(invertedIndex as Record<string, unknown>)) {
    if (!Array.isArray(idxs)) continue;
    for (const idx of idxs) {
      if (typeof idx === "number" && Number.isFinite(idx) && idx >= 0 && idx < 4000) {
        positions.push([idx, word]);
      }
    }
  }
  if (positions.length === 0) return undefined;
  positions.sort((a, b) => a[0] - b[0]);
  return positions
    .map((p) => p[1])
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeOpenAlexWork(raw: unknown): ExternalWorkRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const w = raw as Record<string, unknown>;
  const openAlexId = normalizeOpenAlexId(typeof w.id === "string" ? w.id : undefined);
  const title = String(w.display_name ?? w.title ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!title && !openAlexId) return null;

  const idsObj = (w.ids && typeof w.ids === "object" ? w.ids : {}) as Record<string, unknown>;
  const doi =
    normalizeGraphDoi(typeof w.doi === "string" ? w.doi : undefined) ??
    normalizeGraphDoi(typeof idsObj.doi === "string" ? idsObj.doi : undefined);
  const pmid = normalizePmid(typeof idsObj.pmid === "string" ? idsObj.pmid : undefined);

  const primaryLoc = (
    w.primary_location && typeof w.primary_location === "object" ? w.primary_location : {}
  ) as Record<string, unknown>;
  const bestOaLoc = (
    w.best_oa_location && typeof w.best_oa_location === "object" ? w.best_oa_location : {}
  ) as Record<string, unknown>;
  const openAccess = (
    w.open_access && typeof w.open_access === "object" ? w.open_access : {}
  ) as Record<string, unknown>;
  const sourceObj = (
    primaryLoc.source && typeof primaryLoc.source === "object" ? primaryLoc.source : {}
  ) as Record<string, unknown>;

  const landingUrl =
    (typeof primaryLoc.landing_page_url === "string" ? primaryLoc.landing_page_url.trim() : "") ||
    (typeof bestOaLoc.landing_page_url === "string" ? bestOaLoc.landing_page_url.trim() : "") ||
    (doi ? `https://doi.org/${doi}` : undefined) ||
    (openAlexId ? `https://openalex.org/${openAlexId}` : undefined);

  const pdfUrl =
    (typeof bestOaLoc.pdf_url === "string" ? bestOaLoc.pdf_url.trim() : "") ||
    (typeof primaryLoc.pdf_url === "string" ? primaryLoc.pdf_url.trim() : "") ||
    (typeof openAccess.oa_url === "string" && /\.pdf(?:$|\?)/i.test(openAccess.oa_url)
      ? openAccess.oa_url.trim()
      : "") ||
    undefined;

  const arxivId =
    extractArxivId(doi) ??
    extractArxivId(landingUrl) ??
    extractArxivId(pdfUrl) ??
    (Array.isArray(w.locations)
      ? (w.locations as Array<Record<string, unknown>>)
          .map((loc) =>
            extractArxivId(
              typeof loc?.landing_page_url === "string" ? loc.landing_page_url : undefined,
            ),
          )
          .find(Boolean)
      : undefined);

  const authorships = Array.isArray(w.authorships)
    ? (w.authorships as Array<Record<string, unknown>>)
    : [];
  const authors = authorships
    .map((a) => {
      const authorObj = (a?.author && typeof a.author === "object" ? a.author : {}) as Record<
        string,
        unknown
      >;
      return String(authorObj.display_name ?? a?.raw_author_name ?? "").trim();
    })
    .filter(Boolean)
    .slice(0, 12);

  const year =
    typeof w.publication_year === "number" &&
    Number.isFinite(w.publication_year) &&
    w.publication_year >= 1800 &&
    w.publication_year <= 2100
      ? Math.floor(w.publication_year)
      : undefined;

  const venue =
    typeof sourceObj.display_name === "string" && sourceObj.display_name.trim()
      ? sourceObj.display_name.trim()
      : undefined;

  const citationCount =
    typeof w.cited_by_count === "number" && Number.isFinite(w.cited_by_count)
      ? Math.max(0, Math.floor(w.cited_by_count))
      : undefined;

  const referencedOpenAlexIds = Array.isArray(w.referenced_works)
    ? (w.referenced_works as unknown[])
        .map((id) => normalizeOpenAlexId(typeof id === "string" ? id : undefined))
        .filter((id): id is string => Boolean(id))
    : undefined;

  const relatedOpenAlexIds = Array.isArray(w.related_works)
    ? (w.related_works as unknown[])
        .map((id) => normalizeOpenAlexId(typeof id === "string" ? id : undefined))
        .filter((id): id is string => Boolean(id))
    : undefined;

  const referenceCount =
    typeof w.referenced_works_count === "number" && Number.isFinite(w.referenced_works_count)
      ? Math.max(0, Math.floor(w.referenced_works_count))
      : referencedOpenAlexIds?.length;

  const abstractText = reconstructOpenAlexAbstract(w.abstract_inverted_index);

  return {
    openAlexId,
    doi,
    arxivId,
    pmid,
    title: title || openAlexId || "Untitled paper",
    authors,
    year,
    venue,
    citationCount,
    referenceCount,
    abstractText,
    url: landingUrl || undefined,
    openAccessPdfUrl: pdfUrl,
    source: "openalex",
    referencedOpenAlexIds,
    relatedOpenAlexIds,
  };
}

export function normalizeSemanticScholarPaper(raw: unknown): ExternalWorkRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const semanticScholarId =
    typeof p.paperId === "string" && p.paperId.trim() ? p.paperId.trim() : undefined;
  const title = String(p.title ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!title && !semanticScholarId) return null;

  const extIds = (
    p.externalIds && typeof p.externalIds === "object" ? p.externalIds : {}
  ) as Record<string, unknown>;
  const doi = normalizeGraphDoi(typeof extIds.DOI === "string" ? extIds.DOI : undefined);
  const arxivId =
    extractArxivId(typeof extIds.ArXiv === "string" ? extIds.ArXiv : undefined) ??
    extractArxivId(doi) ??
    extractArxivId(typeof p.url === "string" ? p.url : undefined);
  const pmid = normalizePmid(typeof extIds.PubMed === "string" ? extIds.PubMed : undefined);

  const authors = Array.isArray(p.authors)
    ? (p.authors as Array<Record<string, unknown>>)
        .map((a) => String(a?.name ?? "").trim())
        .filter(Boolean)
        .slice(0, 12)
    : [];

  const year =
    typeof p.year === "number" && Number.isFinite(p.year) && p.year >= 1800 && p.year <= 2100
      ? Math.floor(p.year)
      : undefined;

  const venue =
    typeof p.venue === "string" && p.venue.trim()
      ? p.venue.trim()
      : typeof (p.journal as Record<string, unknown> | undefined)?.name === "string"
        ? String((p.journal as Record<string, unknown>).name).trim() || undefined
        : undefined;

  const citationCount =
    typeof p.citationCount === "number" && Number.isFinite(p.citationCount)
      ? Math.max(0, Math.floor(p.citationCount))
      : undefined;
  const referenceCount =
    typeof p.referenceCount === "number" && Number.isFinite(p.referenceCount)
      ? Math.max(0, Math.floor(p.referenceCount))
      : undefined;

  const oaPdf = (
    p.openAccessPdf && typeof p.openAccessPdf === "object" ? p.openAccessPdf : {}
  ) as Record<string, unknown>;
  const openAccessPdfUrl =
    typeof oaPdf.url === "string" && oaPdf.url.trim() ? oaPdf.url.trim() : undefined;

  const url =
    (typeof p.url === "string" && p.url.trim() ? p.url.trim() : undefined) ??
    (doi ? `https://doi.org/${doi}` : undefined);

  const abstractText =
    typeof p.abstract === "string" && p.abstract.trim() ? p.abstract.trim() : undefined;

  return {
    semanticScholarId,
    doi,
    arxivId,
    pmid,
    title: title || semanticScholarId || "Untitled paper",
    authors,
    year,
    venue,
    citationCount,
    referenceCount,
    abstractText,
    url,
    openAccessPdfUrl,
    source: "semantic_scholar",
  };
}

export function normalizeCrossrefWork(raw: unknown): {
  work: ExternalWorkRecord | null;
  references: ExternalWorkRecord[];
} {
  if (!raw || typeof raw !== "object") return { work: null, references: [] };
  const root = raw as Record<string, unknown>;
  const msg = (
    root.message && typeof root.message === "object" ? root.message : root
  ) as Record<string, unknown>;

  const doi = normalizeGraphDoi(typeof msg.DOI === "string" ? msg.DOI : undefined);
  const titleArr = Array.isArray(msg.title) ? (msg.title as unknown[]) : [];
  const title = String(titleArr[0] ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!title && !doi) return { work: null, references: [] };

  const authors = Array.isArray(msg.author)
    ? (msg.author as Array<Record<string, unknown>>)
        .map((a) => {
          const given = typeof a?.given === "string" ? a.given.trim() : "";
          const family = typeof a?.family === "string" ? a.family.trim() : "";
          const name = typeof a?.name === "string" ? a.name.trim() : "";
          return [given, family].filter(Boolean).join(" ") || name;
        })
        .filter(Boolean)
        .slice(0, 12)
    : [];

  const extractDateYear = (field: unknown): number | undefined => {
    if (!field || typeof field !== "object") return undefined;
    const parts = (field as { "date-parts"?: unknown[][] })["date-parts"];
    const yr = Array.isArray(parts) && Array.isArray(parts[0]) ? Number(parts[0][0]) : NaN;
    return Number.isFinite(yr) && yr >= 1800 && yr <= 2100 ? Math.floor(yr) : undefined;
  };
  const year =
    extractDateYear(msg.published) ??
    extractDateYear(msg["published-print"]) ??
    extractDateYear(msg["published-online"]) ??
    extractDateYear(msg.issued) ??
    extractDateYear(msg.created);

  const containerTitles = Array.isArray(msg["container-title"])
    ? (msg["container-title"] as unknown[])
    : [];
  const venue =
    typeof containerTitles[0] === "string" && containerTitles[0].trim()
      ? containerTitles[0].trim()
      : undefined;

  const citationCount =
    typeof msg["is-referenced-by-count"] === "number" &&
    Number.isFinite(msg["is-referenced-by-count"])
      ? Math.max(0, Math.floor(msg["is-referenced-by-count"]))
      : undefined;
  const referenceCount =
    typeof msg["references-count"] === "number" && Number.isFinite(msg["references-count"])
      ? Math.max(0, Math.floor(msg["references-count"]))
      : undefined;

  const abstractText =
    typeof msg.abstract === "string"
      ? msg.abstract
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim() || undefined
      : undefined;

  const rawRefs = Array.isArray(msg.reference)
    ? (msg.reference as Array<Record<string, unknown>>)
    : [];
  const references: ExternalWorkRecord[] = [];
  const referencedDois: string[] = [];

  for (const ref of rawRefs.slice(0, 60)) {
    const refDoi = normalizeGraphDoi(typeof ref.DOI === "string" ? ref.DOI : undefined);
    const refTitle = String(
      ref["article-title"] ?? ref["volume-title"] ?? ref.unstructured ?? "",
    )
      .replace(/\s+/g, " ")
      .trim();
    if (!refDoi && refTitle.length < 8) continue;
    if (refDoi) referencedDois.push(refDoi);

    const refYearMatch = String(ref.year ?? ref.unstructured ?? "").match(/\b(19|20)\d{2}\b/);
    const refYear = refYearMatch?.[0] ? Number(refYearMatch[0]) : undefined;
    const refAuthor = typeof ref.author === "string" && ref.author.trim() ? [ref.author.trim()] : [];
    const refVenue =
      typeof ref["journal-title"] === "string" && ref["journal-title"].trim()
        ? ref["journal-title"].trim()
        : undefined;

    references.push({
      doi: refDoi,
      arxivId: extractArxivId(refDoi) ?? extractArxivId(refTitle),
      title: refTitle.slice(0, 220) || (refDoi ? `DOI ${refDoi}` : "Referenced work"),
      authors: refAuthor,
      year: refYear,
      venue: refVenue,
      url: refDoi ? `https://doi.org/${refDoi}` : undefined,
      source: "crossref",
    });
  }

  const work: ExternalWorkRecord = {
    doi,
    arxivId: extractArxivId(doi),
    title: title || (doi ? `DOI ${doi}` : "Untitled paper"),
    authors,
    year,
    venue,
    citationCount,
    referenceCount,
    abstractText,
    url:
      (typeof msg.URL === "string" && msg.URL.trim() ? msg.URL.trim() : undefined) ??
      (doi ? `https://doi.org/${doi}` : undefined),
    source: "crossref",
    referencedDois: referencedDois.length > 0 ? referencedDois : undefined,
  };

  return { work, references };
}

// ── Canonical Graph Assembly & Deduplication ───────────────────────────────────

function computeStats(nodes: CitationGraphNode[], edges: CitationGraphEdge[]): CitationGraphStats {
  let inLibraryCount = 0;
  let missingCount = 0;
  let referencesCount = 0;
  let citationsCount = 0;
  let relatedCount = 0;
  let minYear: number | undefined;
  let maxYear: number | undefined;
  let maxCitations = 0;

  for (const n of nodes) {
    if (n.inLibrary) inLibraryCount += 1;
    else missingCount += 1;
    if (!n.isSeed) {
      if (n.relations.includes("reference")) referencesCount += 1;
      if (n.relations.includes("citation")) citationsCount += 1;
      if (
        (n.relations.includes("related") || n.relations.includes("local")) &&
        !n.relations.includes("reference") &&
        !n.relations.includes("citation")
      ) {
        relatedCount += 1;
      }
    }
    if (typeof n.year === "number" && Number.isFinite(n.year)) {
      if (minYear === undefined || n.year < minYear) minYear = n.year;
      if (maxYear === undefined || n.year > maxYear) maxYear = n.year;
    }
    if (typeof n.citationCount === "number" && n.citationCount > maxCitations) {
      maxCitations = n.citationCount;
    }
  }

  return {
    totalNodes: nodes.length,
    totalEdges: edges.length,
    inLibraryCount,
    missingCount,
    referencesCount,
    citationsCount,
    relatedCount,
    minYear,
    maxYear,
    maxCitations,
  };
}

function makeStableNodeId(input: {
  openAlexId?: string;
  doi?: string;
  arxivId?: string;
  pmid?: string;
  semanticScholarId?: string;
  itemKey?: string;
  title?: string;
  year?: number;
}): string {
  if (input.doi) return `doi:${input.doi}`;
  if (input.arxivId) return `arxiv:${input.arxivId}`;
  if (input.pmid) return `pmid:${input.pmid}`;
  if (input.openAlexId) return `oa:${input.openAlexId}`;
  if (input.semanticScholarId) return `s2:${input.semanticScholarId}`;
  if (input.itemKey) return `zotero:${input.itemKey}`;
  const slug = normalizeGraphTitle(input.title).slice(0, 64) || "untitled";
  return `title:${slug}:${input.year ?? "na"}`;
}

export function buildGraphFromExternalNeighborhood(input: {
  seeds: LocalLibraryPaperRecord[];
  neighborhoods: ExternalSeedNeighborhood[];
  libraryItems: LocalLibraryPaperRecord[];
  mode: Exclude<CitationGraphMode, "local_only">;
  maxNodes?: number;
  maxEdges?: number;
  warnings?: string[];
  now?: number;
}): CitationGraphData {
  const maxNodes = Math.min(
    CITATION_GRAPH_HARD_MAX_NODES,
    Math.max(12, Math.floor(input.maxNodes ?? CITATION_GRAPH_DEFAULT_MAX_NODES)),
  );
  const maxEdges = Math.min(
    CITATION_GRAPH_HARD_MAX_EDGES,
    Math.max(20, Math.floor(input.maxEdges ?? CITATION_GRAPH_HARD_MAX_EDGES)),
  );
  const matcher = createLibraryMatcher(input.libraryItems);

  const nodesById = new Map<string, CitationGraphNode>();
  const idByDoi = new Map<string, string>();
  const idByArxiv = new Map<string, string>();
  const idByPmid = new Map<string, string>();
  const idByOa = new Map<string, string>();
  const idByS2 = new Map<string, string>();
  const idByItemKey = new Map<string, string>();
  const idByTitleYear = new Map<string, string>();
  const refsByNodeId = new Map<string, Set<string>>();
  const sourcesUsed = new Set<CitationGraphSource>(["zotero"]);

  const registerAliases = (node: CitationGraphNode) => {
    if (node.doi) idByDoi.set(node.doi, node.id);
    if (node.arxivId) idByArxiv.set(node.arxivId, node.id);
    if (node.pmid) idByPmid.set(node.pmid, node.id);
    if (node.openAlexId) idByOa.set(node.openAlexId, node.id);
    if (node.semanticScholarId) idByS2.set(node.semanticScholarId, node.id);
    if (node.itemKey) idByItemKey.set(node.itemKey, node.id);
    const normTitle = normalizeGraphTitle(node.title);
    if (normTitle) {
      idByTitleYear.set(`${normTitle}::${node.year ?? ""}`, node.id);
      if (normTitle.length >= 20) {
        idByTitleYear.set(normTitle, node.id);
      }
    }
  };

  const findExistingNodeId = (cand: {
    doi?: string;
    arxivId?: string;
    pmid?: string;
    openAlexId?: string;
    semanticScholarId?: string;
    itemKey?: string;
    title?: string;
    year?: number;
  }): string | undefined => {
    if (cand.itemKey && idByItemKey.has(cand.itemKey)) return idByItemKey.get(cand.itemKey);
    if (cand.doi && idByDoi.has(cand.doi)) return idByDoi.get(cand.doi);
    if (cand.arxivId && idByArxiv.has(cand.arxivId)) return idByArxiv.get(cand.arxivId);
    if (cand.pmid && idByPmid.has(cand.pmid)) return idByPmid.get(cand.pmid);
    if (cand.openAlexId && idByOa.has(cand.openAlexId)) return idByOa.get(cand.openAlexId);
    if (cand.semanticScholarId && idByS2.has(cand.semanticScholarId)) {
      return idByS2.get(cand.semanticScholarId);
    }
    const normTitle = normalizeGraphTitle(cand.title);
    if (normTitle) {
      const exactTy = idByTitleYear.get(`${normTitle}::${cand.year ?? ""}`);
      if (exactTy) return exactTy;
      if (normTitle.length >= 20) {
        const exactT = idByTitleYear.get(normTitle);
        if (exactT) return exactT;
      }
    }
    return undefined;
  };

  const upsertWorkNode = (
    work: ExternalWorkRecord | LocalLibraryPaperRecord,
    opts: {
      isSeed?: boolean;
      relation: CitationGraphRelationTag;
      source: CitationGraphSource;
    },
  ): CitationGraphNode => {
    sourcesUsed.add(opts.source);
    const isLocalRec = "itemKey" in work;
    const doi = normalizeGraphDoi(work.doi);
    const arxivId =
      extractArxivId(work.arxivId) ?? extractArxivId(doi) ?? extractArxivId(work.url);
    const pmid = normalizePmid(work.pmid) ?? normalizePmid(work.url);
    const openAlexId = !isLocalRec ? normalizeOpenAlexId(work.openAlexId) : undefined;
    const semanticScholarId = !isLocalRec ? work.semanticScholarId : undefined;
    const libMatch = isLocalRec
      ? work
      : matchWorkToLibrary(
          { doi, arxivId, pmid, title: work.title, year: work.year, url: work.url },
          matcher,
        );

    const existingId = findExistingNodeId({
      itemKey: libMatch?.itemKey,
      doi,
      arxivId,
      pmid,
      openAlexId,
      semanticScholarId,
      title: work.title,
      year: work.year,
    });

    if (existingId) {
      const existing = nodesById.get(existingId)!;
      if (opts.isSeed) existing.isSeed = true;
      if (!existing.relations.includes(opts.relation)) {
        existing.relations.push(opts.relation);
      }
      if (!existing.sources.includes(opts.source)) {
        existing.sources.push(opts.source);
      }
      if (!existing.doi && doi) existing.doi = doi;
      if (!existing.arxivId && arxivId) existing.arxivId = arxivId;
      if (!existing.pmid && pmid) existing.pmid = pmid;
      if (!existing.openAlexId && openAlexId) existing.openAlexId = openAlexId;
      if (!existing.semanticScholarId && semanticScholarId) {
        existing.semanticScholarId = semanticScholarId;
      }
      if ((!existing.title || existing.title.startsWith("DOI ")) && work.title) {
        existing.title = work.title;
      }
      if (existing.authors.length === 0 && work.authors.length > 0) {
        existing.authors = work.authors;
      }
      if (!existing.year && work.year) existing.year = work.year;
      if (!existing.venue && work.venue) existing.venue = work.venue;
      if (!existing.abstractText && work.abstractText) existing.abstractText = work.abstractText;
      if (!existing.url && work.url) existing.url = work.url;
      if (!isLocalRec) {
        if (
          typeof work.citationCount === "number" &&
          (existing.citationCount === undefined || work.citationCount > existing.citationCount)
        ) {
          existing.citationCount = work.citationCount;
        }
        if (
          typeof work.referenceCount === "number" &&
          (existing.referenceCount === undefined || work.referenceCount > existing.referenceCount)
        ) {
          existing.referenceCount = work.referenceCount;
        }
        if (!existing.openAccessPdfUrl && work.openAccessPdfUrl) {
          existing.openAccessPdfUrl = work.openAccessPdfUrl;
        }
        if (work.referencedOpenAlexIds?.length) {
          let refSet = refsByNodeId.get(existing.id);
          if (!refSet) {
            refSet = new Set<string>();
            refsByNodeId.set(existing.id, refSet);
          }
          for (const rid of work.referencedOpenAlexIds) refSet.add(rid);
        }
      }
      if (libMatch && !existing.inLibrary) {
        existing.inLibrary = true;
        existing.itemKey = libMatch.itemKey;
        existing.libraryID = libMatch.libraryID;
        existing.collectionKeys = libMatch.collectionKeys;
        existing.collectionNames = libMatch.collectionNames;
      }
      registerAliases(existing);
      return existing;
    }

    const id = makeStableNodeId({
      doi,
      arxivId,
      pmid,
      openAlexId,
      semanticScholarId,
      itemKey: libMatch?.itemKey,
      title: work.title,
      year: work.year,
    });
    const node: CitationGraphNode = {
      id,
      title: work.title || libMatch?.title || "Untitled paper",
      authors: work.authors.length > 0 ? work.authors : (libMatch?.authors ?? []),
      year: work.year ?? libMatch?.year,
      venue: work.venue ?? libMatch?.venue,
      doi: doi ?? normalizeGraphDoi(libMatch?.doi),
      arxivId: arxivId ?? extractArxivId(libMatch?.arxivId),
      pmid: pmid ?? normalizePmid(libMatch?.pmid),
      openAlexId,
      semanticScholarId,
      citationCount: !isLocalRec ? work.citationCount : undefined,
      referenceCount: !isLocalRec ? work.referenceCount : undefined,
      abstractText: work.abstractText ?? libMatch?.abstractText,
      url: work.url ?? libMatch?.url ?? (doi ? `https://doi.org/${doi}` : undefined),
      openAccessPdfUrl: !isLocalRec ? work.openAccessPdfUrl : undefined,
      isSeed: Boolean(opts.isSeed),
      inLibrary: Boolean(libMatch),
      itemKey: libMatch?.itemKey,
      libraryID: libMatch?.libraryID,
      collectionKeys: libMatch?.collectionKeys,
      collectionNames: libMatch?.collectionNames,
      relations: [opts.relation],
      sources: [opts.source],
    };
    nodesById.set(id, node);
    registerAliases(node);

    if (!isLocalRec && work.referencedOpenAlexIds?.length) {
      refsByNodeId.set(id, new Set(work.referencedOpenAlexIds));
    }

    return node;
  };

  // 1. Insert all local seed items first so seeds are ALWAYS present
  const seedNodeIds: string[] = [];
  const seedIdByItemKey = new Map<string, string>();
  for (const seed of input.seeds.slice(0, CITATION_GRAPH_MAX_SEEDS)) {
    const node = upsertWorkNode(seed, { isSeed: true, relation: "seed", source: "zotero" });
    if (!seedNodeIds.includes(node.id)) seedNodeIds.push(node.id);
    seedIdByItemKey.set(seed.itemKey, node.id);
  }

  const edgesByKey = new Map<string, CitationGraphEdge>();
  const addEdge = (source: string, target: string, kind: CitationGraphEdgeKind, weight = 1) => {
    if (!source || !target || source === target) return;
    const undirected =
      kind === "co_citation" ||
      kind === "bibliographic_coupling" ||
      kind === "related" ||
      kind === "local_similarity";
    const [a, b] = undirected && source > target ? [target, source] : [source, target];
    // Prevent duplicate parallel direct citation edges (`cites` + `cited_by`) for the exact same (citing -> cited) pair
    if (kind === "cites") {
      const existingCitedBy = edgesByKey.get(`${a}|${b}|cited_by`);
      if (existingCitedBy) {
        existingCitedBy.weight = Math.min(10, existingCitedBy.weight + weight);
        return;
      }
    } else if (kind === "cited_by") {
      const existingCitesKey = `${a}|${b}|cites`;
      const existingCites = edgesByKey.get(existingCitesKey);
      if (existingCites) {
        edgesByKey.delete(existingCitesKey);
        existingCites.kind = "cited_by";
        existingCites.weight = Math.min(10, existingCites.weight + weight);
        edgesByKey.set(`${a}|${b}|cited_by`, existingCites);
        return;
      }
    }
    const key = `${a}|${b}|${kind}`;
    const existing = edgesByKey.get(key);
    if (existing) {
      existing.weight = Math.min(10, existing.weight + weight);
      return;
    }
    edgesByKey.set(key, {
      id: `e:${edgesByKey.size + 1}:${a}->${b}:${kind}`,
      source: a,
      target: b,
      kind,
      weight,
    });
  };

  // 2. Merge neighborhoods from OpenAlex / Semantic Scholar / Crossref
  for (const nb of input.neighborhoods) {
    let seedNodeId = seedIdByItemKey.get(nb.seedItemKey);
    if (nb.seedWork) {
      const mergedSeed = upsertWorkNode(nb.seedWork, {
        isSeed: true,
        relation: "seed",
        source: nb.seedWork.source,
      });
      seedNodeId = mergedSeed.id;
      seedIdByItemKey.set(nb.seedItemKey, seedNodeId);
      if (!seedNodeIds.includes(seedNodeId)) seedNodeIds.push(seedNodeId);
    }
    if (!seedNodeId) continue;

    for (const ref of nb.references) {
      const refNode = upsertWorkNode(ref, { relation: "reference", source: ref.source });
      addEdge(seedNodeId, refNode.id, "cites", 1);
    }

    for (const cit of nb.citations) {
      const citNode = upsertWorkNode(cit, { relation: "citation", source: cit.source });
      addEdge(citNode.id, seedNodeId, "cited_by", 1);
    }

    for (const rel of nb.related) {
      const relNode = upsertWorkNode(rel, { relation: "related", source: rel.source });
      addEdge(seedNodeId, relNode.id, "related", 1);
    }

    for (const extra of nb.extraLinks ?? []) {
      const sNode = upsertWorkNode(extra.source, {
        relation: "related",
        source: extra.source.source,
      });
      const tNode = upsertWorkNode(extra.target, {
        relation: "related",
        source: extra.target.source,
      });
      addEdge(sNode.id, tNode.id, extra.kind, extra.weight);
    }
  }

  // 3. Enrich inter-node citation edges and bibliographic coupling / co-citation structure
  for (const [fromId, refOaIds] of refsByNodeId.entries()) {
    for (const targetOa of refOaIds) {
      const targetId = idByOa.get(targetOa);
      if (targetId && targetId !== fromId) {
        addEdge(fromId, targetId, "cites", 1);
      }
    }
  }

  if (input.mode === "co_citation_related") {
    // Compute bibliographic coupling between pairs of nodes sharing >= 2 OpenAlex references
    const nodeIdsWithRefs = Array.from(refsByNodeId.keys());
    const refToNodes = new Map<string, string[]>();
    for (const nid of nodeIdsWithRefs) {
      const rset = refsByNodeId.get(nid)!;
      for (const r of rset) {
        let arr = refToNodes.get(r);
        if (!arr) {
          arr = [];
          refToNodes.set(r, arr);
        }
        arr.push(nid);
      }
    }
    const pairCounts = new Map<string, number>();
    for (const group of refToNodes.values()) {
      if (group.length < 2 || group.length > 40) continue;
      for (let i = 0; i < group.length; i += 1) {
        for (let j = i + 1; j < group.length; j += 1) {
          const a = group[i]!;
          const b = group[j]!;
          const key = a < b ? `${a}\0${b}` : `${b}\0${a}`;
          pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
        }
      }
    }
    for (const [pairKey, sharedCount] of pairCounts.entries()) {
      if (sharedCount < 2) continue;
      const [a, b] = pairKey.split("\0") as [string, string];
      addEdge(a, b, "bibliographic_coupling", Math.min(6, sharedCount));
    }

    // Co-citation: pairs of referenced works cited together by >= 2 nodes in the neighborhood
    const citedByNodes = new Map<string, string[]>();
    for (const edge of edgesByKey.values()) {
      if (edge.kind === "cites") {
        let list = citedByNodes.get(edge.source);
        if (!list) {
          list = [];
          citedByNodes.set(edge.source, list);
        }
        list.push(edge.target);
      }
    }
    const coCitCounts = new Map<string, number>();
    for (const refs of citedByNodes.values()) {
      if (refs.length < 2 || refs.length > 35) continue;
      for (let i = 0; i < refs.length; i += 1) {
        for (let j = i + 1; j < refs.length; j += 1) {
          const a = refs[i]!;
          const b = refs[j]!;
          if (a === b) continue;
          const key = a < b ? `${a}\0${b}` : `${b}\0${a}`;
          coCitCounts.set(key, (coCitCounts.get(key) ?? 0) + 1);
        }
      }
    }
    for (const [pairKey, count] of coCitCounts.entries()) {
      if (count < 2) continue;
      const [a, b] = pairKey.split("\0") as [string, string];
      addEdge(a, b, "co_citation", Math.min(6, count));
    }
  }

  // 4. Score & prune nodes cleanly to stay <= maxNodes (prioritizing seeds, in-library, bridge degree, citations)
  const degreeById = new Map<string, number>();
  for (const e of edgesByKey.values()) {
    degreeById.set(e.source, (degreeById.get(e.source) ?? 0) + e.weight);
    degreeById.set(e.target, (degreeById.get(e.target) ?? 0) + e.weight);
  }

  const allNodes = Array.from(nodesById.values());
  for (const n of allNodes) {
    const deg = degreeById.get(n.id) ?? 0;
    const citScore = Math.log10(1 + (n.citationCount ?? 0)) * 2.5;
    n.score =
      (n.isSeed ? 10_000 : 0) +
      (n.inLibrary ? 12 : 0) +
      deg * 3.5 +
      citScore +
      (n.relations.length > 1 ? 4 : 0);
  }

  let keptNodes = allNodes;
  if (allNodes.length > maxNodes) {
    // Direction-balanced pruning: always keep all seeds, and reserve balanced slots for BOTH
    // References ("what the paper cites") and Citations ("what papers cite this paper") so
    // high-citation classics never starve out newer forward-citing papers.
    const byScoreDesc = (a: CitationGraphNode, b: CitationGraphNode) =>
      (b.score ?? 0) - (a.score ?? 0) || a.title.localeCompare(b.title);

    const chosen: CitationGraphNode[] = [];
    const chosenIds = new Set<string>();
    const addNode = (n: CitationGraphNode) => {
      if (chosenIds.has(n.id) || chosen.length >= maxNodes) return;
      chosenIds.add(n.id);
      chosen.push(n);
    };

    const seedList = allNodes.filter((n) => n.isSeed).sort(byScoreDesc);
    for (const s of seedList) addNode(s);

    const nonSeedBudget = Math.max(0, maxNodes - chosen.length);
    const refQuota = Math.floor(nonSeedBudget * 0.42);
    const citQuota = Math.floor(nonSeedBudget * 0.42);

    const refCandidates = allNodes
      .filter((n) => !n.isSeed && n.relations.includes("reference"))
      .sort(byScoreDesc);
    const citCandidates = allNodes
      .filter((n) => !n.isSeed && n.relations.includes("citation"))
      .sort(byScoreDesc);

    for (const r of refCandidates.slice(0, refQuota)) addNode(r);
    for (const c of citCandidates.slice(0, citQuota)) addNode(c);

    // Fill any remaining slots across all remaining candidates by overall score
    if (chosen.length < maxNodes) {
      const remaining = allNodes.filter((n) => !chosenIds.has(n.id)).sort(byScoreDesc);
      for (const n of remaining) {
        if (chosen.length >= maxNodes) break;
        addNode(n);
      }
    }
    keptNodes = chosen;
  }
  const keptIdSet = new Set(keptNodes.map((n) => n.id));

  let keptEdges = Array.from(edgesByKey.values()).filter(
    (e) => keptIdSet.has(e.source) && keptIdSet.has(e.target),
  );
  if (keptEdges.length > maxEdges) {
    const seedSet = new Set(seedNodeIds);
    keptEdges = keptEdges
      .sort((a, b) => {
        const aSeed = seedSet.has(a.source) || seedSet.has(a.target) ? 1 : 0;
        const bSeed = seedSet.has(b.source) || seedSet.has(b.target) ? 1 : 0;
        if (bSeed !== aSeed) return bSeed - aSeed;
        return b.weight - a.weight;
      })
      .slice(0, maxEdges);
  }

  return {
    seedNodeIds: seedNodeIds.filter((id) => keptIdSet.has(id)),
    seedItemKeys: input.seeds.slice(0, CITATION_GRAPH_MAX_SEEDS).map((s) => s.itemKey),
    mode: input.mode,
    nodes: keptNodes,
    edges: keptEdges,
    sourcesUsed: Array.from(sourcesUsed),
    fromCache: false,
    builtAt: input.now ?? Date.now(),
    warnings: input.warnings && input.warnings.length > 0 ? input.warnings : undefined,
    stats: computeStats(keptNodes, keptEdges),
  };
}

// ── 100% Offline Local Library Graph Builder ───────────────────────────────────

function normalizeAuthorLastName(author: string): string {
  const cleaned = author.trim().toLowerCase();
  if (!cleaned) return "";
  if (cleaned.includes(",")) {
    return cleaned.split(",")[0]!.trim();
  }
  const parts = cleaned.split(/\s+/);
  return parts[parts.length - 1] ?? "";
}

/**
 * Builds a 100% offline citation & similarity graph strictly from items already in the user's
 * local Zotero library (explicit local reference DOI/arXiv/title links + shared authors, tags,
 * collections, and title/abstract lexical similarity). Zero network requests.
 */
export function buildLocalLibraryCitationGraph(input: {
  seeds: LocalLibraryPaperRecord[];
  libraryItems: LocalLibraryPaperRecord[];
  maxNodes?: number;
  maxEdges?: number;
  privacyForcedLocal?: boolean;
  privacyReason?: string;
  warnings?: string[];
  now?: number;
}): CitationGraphData {
  const maxNodes = Math.min(
    CITATION_GRAPH_HARD_MAX_NODES,
    Math.max(12, Math.floor(input.maxNodes ?? CITATION_GRAPH_DEFAULT_MAX_NODES)),
  );
  const maxEdges = Math.min(
    CITATION_GRAPH_HARD_MAX_EDGES,
    Math.max(20, Math.floor(input.maxEdges ?? CITATION_GRAPH_HARD_MAX_EDGES)),
  );

  const seeds = input.seeds.slice(0, CITATION_GRAPH_MAX_SEEDS);
  const seedKeySet = new Set(seeds.map((s) => s.itemKey));
  const matcher = createLibraryMatcher(input.libraryItems);

  // Precompute lightweight token sets, author sets, tag sets, and collection sets
  const docFreq = new Map<string, number>();
  const tokensByKey = new Map<string, Set<string>>();
  const authorsByKey = new Map<string, Set<string>>();
  const tagsByKey = new Map<string, Set<string>>();
  const colsByKey = new Map<string, Set<string>>();

  const allUniqueItems = Array.from(matcher.byItemKey.values());
  for (const item of allUniqueItems) {
    const text = `${item.title} ${(item.abstractText ?? "").slice(0, 1200)}`;
    const tokSet = new Set(tokenizeGraphText(text, true));
    tokensByKey.set(item.itemKey, tokSet);
    for (const tok of tokSet) {
      docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
    }
    authorsByKey.set(
      item.itemKey,
      new Set(item.authors.map(normalizeAuthorLastName).filter((a) => a.length >= 2)),
    );
    tagsByKey.set(
      item.itemKey,
      new Set(
        (item.tags ?? [])
          .map((t) => t.trim().toLowerCase())
          .filter((t) => t && !t.startsWith("_ai_")),
      ),
    );
    colsByKey.set(item.itemKey, new Set(item.collectionKeys ?? []));
  }

  const totalDocs = Math.max(1, allUniqueItems.length);
  const computeLocalPairScore = (
    a: LocalLibraryPaperRecord,
    b: LocalLibraryPaperRecord,
  ): { score: number; explicitCite: "a->b" | "b->a" | null } => {
    let explicitCite: "a->b" | "b->a" | null = null;

    const bDoi = normalizeGraphDoi(b.doi);
    const bArxiv = extractArxivId(b.arxivId) ?? extractArxivId(b.doi) ?? extractArxivId(b.url);
    const bTitleNorm = normalizeGraphTitle(b.title);
    if (
      (bDoi && a.citedDois?.some((d) => normalizeGraphDoi(d) === bDoi)) ||
      (bArxiv && a.citedArxivIds?.some((ax) => extractArxivId(ax) === bArxiv)) ||
      (bTitleNorm.length >= 16 &&
        a.citedTitles?.some((t) => computeTitleSimilarity(t, bTitleNorm) >= 0.85))
    ) {
      explicitCite = "a->b";
    } else {
      const aDoi = normalizeGraphDoi(a.doi);
      const aArxiv = extractArxivId(a.arxivId) ?? extractArxivId(a.doi) ?? extractArxivId(a.url);
      const aTitleNorm = normalizeGraphTitle(a.title);
      if (
        (aDoi && b.citedDois?.some((d) => normalizeGraphDoi(d) === aDoi)) ||
        (aArxiv && b.citedArxivIds?.some((ax) => extractArxivId(ax) === aArxiv)) ||
        (aTitleNorm.length >= 16 &&
          b.citedTitles?.some((t) => computeTitleSimilarity(t, aTitleNorm) >= 0.85))
      ) {
        explicitCite = "b->a";
      }
    }

    const toksA = tokensByKey.get(a.itemKey) ?? new Set<string>();
    const toksB = tokensByKey.get(b.itemKey) ?? new Set<string>();
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (const t of toksA) {
      const idf = Math.log(1 + totalDocs / ((docFreq.get(t) ?? 1) + 1));
      normA += idf * idf;
      if (toksB.has(t)) dot += idf * idf;
    }
    for (const t of toksB) {
      const idf = Math.log(1 + totalDocs / ((docFreq.get(t) ?? 1) + 1));
      normB += idf * idf;
    }
    const textSim = normA > 0 && normB > 0 ? dot / (Math.sqrt(normA) * Math.sqrt(normB)) : 0;

    const authA = authorsByKey.get(a.itemKey) ?? new Set<string>();
    const authB = authorsByKey.get(b.itemKey) ?? new Set<string>();
    let sharedAuthors = 0;
    for (const au of authA) {
      if (authB.has(au)) sharedAuthors += 1;
    }

    const tagA = tagsByKey.get(a.itemKey) ?? new Set<string>();
    const tagB = tagsByKey.get(b.itemKey) ?? new Set<string>();
    let sharedTags = 0;
    for (const tg of tagA) {
      if (tagB.has(tg)) sharedTags += 1;
    }

    const colA = colsByKey.get(a.itemKey) ?? new Set<string>();
    const colB = colsByKey.get(b.itemKey) ?? new Set<string>();
    let sharedCols = 0;
    for (const cl of colA) {
      if (colB.has(cl)) sharedCols += 1;
    }

    const score =
      (explicitCite ? 3.0 : 0) +
      textSim * 2.8 +
      Math.min(2, sharedAuthors) * 0.55 +
      Math.min(3, sharedTags) * 0.25 +
      Math.min(2, sharedCols) * 0.2;

    return { score, explicitCite };
  };

  // Rank all local items by strongest connection to any seed paper
  const bestSeedEdgeByKey = new Map<
    string,
    {
      seedKey: string;
      score: number;
      explicitCite: "a->b" | "b->a" | null;
      item: LocalLibraryPaperRecord;
    }
  >();

  for (const candidate of allUniqueItems) {
    if (seedKeySet.has(candidate.itemKey)) continue;
    let bestScore = 0;
    let bestSeedKey = "";
    let bestExplicit: "a->b" | "b->a" | null = null;
    for (const seed of seeds) {
      const { score, explicitCite } = computeLocalPairScore(seed, candidate);
      if (score > bestScore) {
        bestScore = score;
        bestSeedKey = seed.itemKey;
        bestExplicit = explicitCite;
      }
    }
    if (bestScore >= 0.32 || bestExplicit) {
      bestSeedEdgeByKey.set(candidate.itemKey, {
        seedKey: bestSeedKey,
        score: bestScore,
        explicitCite: bestExplicit,
        item: candidate,
      });
    }
  }

  const topNeighbors = Array.from(bestSeedEdgeByKey.values())
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
    .slice(0, Math.max(0, maxNodes - seeds.length));

  const selectedItems: LocalLibraryPaperRecord[] = [
    ...seeds,
    ...topNeighbors.map((n) => n.item),
  ];
  const nodeIdByItemKey = new Map<string, string>();
  const nodes: CitationGraphNode[] = [];

  for (const item of selectedItems) {
    const isSeed = seedKeySet.has(item.itemKey);
    const id = `zotero:${item.itemKey}`;
    nodeIdByItemKey.set(item.itemKey, id);
    const neighborMeta = bestSeedEdgeByKey.get(item.itemKey);
    const relations: CitationGraphRelationTag[] = isSeed ? ["seed"] : ["local"];
    if (neighborMeta?.explicitCite === "a->b") relations.push("reference");
    else if (neighborMeta?.explicitCite === "b->a") relations.push("citation");
    else if (!isSeed) relations.push("related");

    nodes.push({
      id,
      title: item.title || "Untitled paper",
      authors: item.authors,
      year: item.year,
      venue: item.venue,
      doi: normalizeGraphDoi(item.doi),
      arxivId: extractArxivId(item.arxivId) ?? extractArxivId(item.doi),
      pmid: normalizePmid(item.pmid),
      abstractText: item.abstractText,
      url: item.url ?? (item.doi ? `https://doi.org/${normalizeGraphDoi(item.doi)}` : undefined),
      isSeed,
      inLibrary: true,
      itemKey: item.itemKey,
      libraryID: item.libraryID,
      collectionKeys: item.collectionKeys,
      collectionNames: item.collectionNames,
      relations,
      score: isSeed ? 10_000 : (neighborMeta?.score ?? 0),
      sources: ["zotero"],
    });
  }

  const edgesByKey = new Map<string, CitationGraphEdge>();
  const addLocalEdge = (source: string, target: string, kind: CitationGraphEdgeKind, weight: number) => {
    if (!source || !target || source === target) return;
    const undirected = kind === "local_similarity" || kind === "related";
    const [a, b] = undirected && source > target ? [target, source] : [source, target];
    const key = `${a}|${b}|${kind}`;
    if (edgesByKey.has(key)) return;
    edgesByKey.set(key, {
      id: `e:${edgesByKey.size + 1}:${a}->${b}:${kind}`,
      source: a,
      target: b,
      kind,
      weight: Math.max(0.5, Math.min(5, Number(weight.toFixed(2)))),
    });
  };

  // Seed-to-neighbor and inter-seed edges
  for (let i = 0; i < selectedItems.length; i += 1) {
    const a = selectedItems[i]!;
    const aId = nodeIdByItemKey.get(a.itemKey)!;
    const aIsSeed = seedKeySet.has(a.itemKey);
    for (let j = i + 1; j < selectedItems.length; j += 1) {
      const b = selectedItems[j]!;
      const bId = nodeIdByItemKey.get(b.itemKey)!;
      const bIsSeed = seedKeySet.has(b.itemKey);
      const { score, explicitCite } = computeLocalPairScore(a, b);
      if (explicitCite === "a->b") {
        addLocalEdge(aId, bId, "cites", 2.5);
      } else if (explicitCite === "b->a") {
        addLocalEdge(bId, aId, "cites", 2.5);
      } else if ((aIsSeed || bIsSeed) && score >= 0.32) {
        addLocalEdge(aId, bId, "local_similarity", score);
      } else if (!aIsSeed && !bIsSeed && score >= 0.68) {
        addLocalEdge(aId, bId, "local_similarity", score);
      }
    }
  }

  let edges = Array.from(edgesByKey.values());
  if (edges.length > maxEdges) {
    edges = edges.sort((a, b) => b.weight - a.weight).slice(0, maxEdges);
  }

  return {
    seedNodeIds: seeds.map((s) => `zotero:${s.itemKey}`),
    seedItemKeys: seeds.map((s) => s.itemKey),
    mode: "local_only",
    nodes,
    edges,
    sourcesUsed: ["zotero"],
    fromCache: false,
    builtAt: input.now ?? Date.now(),
    privacyForcedLocal: input.privacyForcedLocal,
    privacyReason: input.privacyReason,
    warnings: input.warnings && input.warnings.length > 0 ? input.warnings : undefined,
    stats: computeStats(nodes, edges),
  };
}

// ── 7-Day TTL Cache Helpers ─────────────────────────────────────────────────────

export function buildGraphCacheKey(
  seeds: Array<{ itemKey: string; doi?: string; title?: string }>,
  mode: CitationGraphMode,
): string {
  const parts = seeds
    .slice(0, CITATION_GRAPH_MAX_SEEDS)
    .map((s) => {
      const doi = normalizeGraphDoi(s.doi);
      const title = normalizeGraphTitle(s.title).slice(0, 48);
      return `${s.itemKey}:${doi ?? title}`;
    })
    .sort();
  return `v2:${mode}:${parts.join("|")}`;
}

export function createEmptyGraphCacheStore(): CitationGraphCacheStore {
  return { schemaVersion: 1, entries: {} };
}

export function parseGraphCacheStore(raw: unknown): CitationGraphCacheStore {
  if (!raw || typeof raw !== "object") return createEmptyGraphCacheStore();
  const obj = raw as { schemaVersion?: unknown; entries?: unknown };
  if (obj.schemaVersion !== 1 || !obj.entries || typeof obj.entries !== "object") {
    return createEmptyGraphCacheStore();
  }
  const entries: Record<string, CitationGraphCacheEntry> = {};
  for (const [k, v] of Object.entries(obj.entries as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const entry = v as Partial<CitationGraphCacheEntry>;
    if (
      typeof entry.key === "string" &&
      typeof entry.cachedAt === "number" &&
      typeof entry.expiresAt === "number" &&
      entry.graph &&
      Array.isArray(entry.graph.nodes) &&
      Array.isArray(entry.graph.edges)
    ) {
      entries[k] = entry as CitationGraphCacheEntry;
    }
  }
  return { schemaVersion: 1, entries };
}

export function pruneExpiredGraphCacheEntries(
  store: CitationGraphCacheStore,
  now = Date.now(),
  maxEntries = CITATION_GRAPH_CACHE_MAX_ENTRIES,
): CitationGraphCacheStore {
  const freshEntries = Object.values(store.entries).filter((e) => e.expiresAt > now);
  freshEntries.sort((a, b) => b.cachedAt - a.cachedAt);
  const kept = freshEntries.slice(0, maxEntries);
  const next: Record<string, CitationGraphCacheEntry> = {};
  for (const e of kept) {
    next[e.key] = e;
  }
  return { schemaVersion: 1, entries: next };
}

export function getFreshGraphCacheEntry(
  store: CitationGraphCacheStore,
  key: string,
  now = Date.now(),
): CitationGraphData | null {
  const entry = store.entries[key];
  if (!entry) return null;
  if (entry.expiresAt <= now) return null;
  return { ...entry.graph, fromCache: true };
}

export function putGraphCacheEntry(
  store: CitationGraphCacheStore,
  key: string,
  graph: CitationGraphData,
  now = Date.now(),
  ttlMs = CITATION_GRAPH_CACHE_TTL_MS,
  maxEntries = CITATION_GRAPH_CACHE_MAX_ENTRIES,
): CitationGraphCacheStore {
  const nextEntry: CitationGraphCacheEntry = {
    key,
    cachedAt: now,
    expiresAt: now + ttlMs,
    graph: { ...graph, fromCache: false },
  };
  const merged: CitationGraphCacheStore = {
    schemaVersion: 1,
    entries: {
      ...store.entries,
      [key]: nextEntry,
    },
  };
  return pruneExpiredGraphCacheEntries(merged, now, maxEntries);
}

/**
 * Re-matches a cached graph's nodes against the current live Zotero library (e.g. if the user
 * imported or deleted papers since the graph was cached).
 */
export function refreshGraphLibraryMembership(
  graph: CitationGraphData,
  libraryItems: LocalLibraryPaperRecord[],
): CitationGraphData {
  const matcher = createLibraryMatcher(libraryItems);
  const nodes = graph.nodes.map((node) => {
    const match = matchWorkToLibrary(
      {
        itemKey: node.itemKey,
        doi: node.doi,
        arxivId: node.arxivId,
        pmid: node.pmid,
        title: node.title,
        year: node.year,
        url: node.url,
      },
      matcher,
    );
    if (match) {
      return {
        ...node,
        inLibrary: true,
        itemKey: match.itemKey,
        libraryID: match.libraryID,
        collectionKeys: match.collectionKeys,
        collectionNames: match.collectionNames,
      };
    }
    return {
      ...node,
      inLibrary: false,
      itemKey: undefined,
      libraryID: undefined,
      collectionKeys: undefined,
      collectionNames: undefined,
    };
  });
  return {
    ...graph,
    nodes,
    stats: computeStats(nodes, graph.edges),
  };
}

// ── Interactive Graph Filtering ─────────────────────────────────────────────────

export function filterCitationGraph(
  graph: CitationGraphData,
  filters: CitationGraphFilterOptions,
): { nodes: CitationGraphNode[]; edges: CitationGraphEdge[] } {
  const query = (filters.searchQuery ?? "").trim().toLowerCase();
  const libraryFilter = filters.libraryFilter ?? "all";
  const directionFilter = filters.directionFilter ?? "all";
  const minYear = typeof filters.minYear === "number" ? filters.minYear : null;
  const maxYear = typeof filters.maxYear === "number" ? filters.maxYear : null;
  const minCitations =
    typeof filters.minCitations === "number" && filters.minCitations > 0
      ? filters.minCitations
      : null;

  const keptNodes: CitationGraphNode[] = [];
  const keptIds = new Set<string>();

  for (const node of graph.nodes) {
    if (libraryFilter === "in_library" && !node.inLibrary) continue;
    if (libraryFilter === "missing" && node.inLibrary) continue;

    if (directionFilter !== "all" && !node.isSeed) {
      if (directionFilter === "references" && !node.relations.includes("reference")) continue;
      if (directionFilter === "citations" && !node.relations.includes("citation")) continue;
      if (
        directionFilter === "related" &&
        !node.relations.includes("related") &&
        !node.relations.includes("local")
      ) {
        continue;
      }
    }

    if (minYear !== null && typeof node.year === "number" && node.year < minYear && !node.isSeed) {
      continue;
    }
    if (maxYear !== null && typeof node.year === "number" && node.year > maxYear && !node.isSeed) {
      continue;
    }
    if (
      minCitations !== null &&
      !node.isSeed &&
      (node.citationCount ?? 0) < minCitations
    ) {
      continue;
    }

    if (query) {
      const hay = [
        node.title,
        node.authors.join(" "),
        node.venue ?? "",
        node.doi ?? "",
        node.arxivId ?? "",
        node.year ? String(node.year) : "",
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(query)) continue;
    }

    keptNodes.push(node);
    keptIds.add(node.id);
  }

  const keptEdges = graph.edges.filter((e) => keptIds.has(e.source) && keptIds.has(e.target));
  return { nodes: keptNodes, edges: keptEdges };
}
