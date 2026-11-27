/**
 * Pure TypeScript local semantic vector index primitives, Tier 1/Tier 2 chunking,
 * Reciprocal Rank Fusion (RRF) hybrid retrieval, and structured library metadata filtering
 * (Epic 6: FR-6.1, FR-6.2, FR-6.3, FR-6.4).
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import type {
  LocalSemanticIndexData,
  SemanticChunk,
  SemanticIndexTier,
  SemanticSearchHit,
  StructuredLibraryHit,
  StructuredLibraryQuery,
} from "./types";

const STOP_WORDS = new Set([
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
  "was",
  "were",
  "been",
  "have",
  "has",
  "had",
  "can",
  "could",
  "would",
  "should",
  "into",
  "about",
  "paper",
  "papers",
  "study",
  "using",
  "based",
]);

export function createEmptySemanticIndex(
  embeddingProfileId: string | null = null,
  embeddingModel: string | null = null,
  dimensions = 0,
): LocalSemanticIndexData {
  return {
    schemaVersion: 1,
    embeddingProfileId,
    embeddingModel,
    dimensions,
    updatedAt: Date.now(),
    chunks: {},
    tier2IndexedItemKeys: [],
  };
}

/**
 * Deterministic 64-bit FNV-1a hex hash used for incremental sync-aware change detection (FR-6.3)
 * so unchanged papers are never redundantly re-embedded.
 */
export function hashTextContent(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * L2-normalizes a dense vector and quantizes floats to 5 decimals for compact local disk storage
 * and fast cosine similarity via dot product.
 */
export function normalizeVector(vec: number[]): number[] {
  if (!Array.isArray(vec) || vec.length === 0) {
    return [];
  }
  let normSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    const v = Number(vec[i]) || 0;
    normSq += v * v;
  }
  if (normSq <= 1e-12) {
    return vec.map(() => 0);
  }
  const invNorm = 1 / Math.sqrt(normSq);
  return vec.map((v) => Math.round((Number(v) || 0) * invNorm * 1e5) / 1e5);
}

/**
 * Computes cosine similarity between two dense embedding vectors.
 * Returns 0 safely if either vector is empty or dimensions differ.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 1e-12 || normB <= 1e-12) {
    return 0;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function tokenizeSearchQuery(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff\s-]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

/**
 * Builds the canonical Tier 1 semantic document combining title, creators, year, venue,
 * tags, abstract, child notes, and PDF annotations (`FR-6.2` Tier 1).
 */
export function buildTier1DocumentText(input: {
  title: string;
  authorsSummary?: string;
  year?: string;
  venue?: string;
  tags?: string[];
  abstractText?: string;
  notes?: string[];
  annotations?: Array<{ text?: string; comment?: string; pageNumber?: number }>;
}): string {
  const parts: string[] = [];
  if (input.title.trim()) {
    parts.push(`Title: ${input.title.trim()}`);
  }
  const metaLine = [
    input.authorsSummary?.trim() ? `Authors: ${input.authorsSummary.trim()}` : "",
    input.year?.trim() ? `Year: ${input.year.trim()}` : "",
    input.venue?.trim() ? `Venue: ${input.venue.trim()}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
  if (metaLine) parts.push(metaLine);

  if (input.tags && input.tags.length > 0) {
    parts.push(`Tags: ${input.tags.slice(0, 16).join(", ")}`);
  }
  if (input.abstractText?.trim()) {
    parts.push(`Abstract: ${input.abstractText.trim().slice(0, 1400)}`);
  }
  if (input.notes && input.notes.length > 0) {
    const joinedNotes = input.notes
      .map((n) => n.trim())
      .filter(Boolean)
      .slice(0, 6)
      .join(" ; ")
      .slice(0, 900);
    if (joinedNotes) parts.push(`Notes: ${joinedNotes}`);
  }
  if (input.annotations && input.annotations.length > 0) {
    const joinedAnns = input.annotations
      .slice(0, 14)
      .map((a) => {
        const pg = a.pageNumber ? `[p.${a.pageNumber}] ` : "";
        const body = [a.text?.trim(), a.comment?.trim()].filter(Boolean).join(" — ");
        return body ? `${pg}${body}` : "";
      })
      .filter(Boolean)
      .join(" | ")
      .slice(0, 900);
    if (joinedAnns) parts.push(`Annotations: ${joinedAnns}`);
  }

  return parts.join("\n").slice(0, 3200);
}

export interface Tier2PdfChunkCandidate {
  pageNumber: number;
  chunkIndex: number;
  text: string;
  contentHash: string;
}

/**
 * Splits page-numbered PDF text into overlapping passage chunks suitable for Tier 2
 * full-text semantic embedding (`FR-6.2` Tier 2), preserving exact `pageNumber` anchors.
 */
export function chunkPdfPagesForTier2(
  pages: Array<{ pageNumber: number; text: string }>,
  options?: {
    targetChunkChars?: number;
    overlapChars?: number;
    maxChunksPerPaper?: number;
  },
): Tier2PdfChunkCandidate[] {
  const targetChars = Math.max(300, options?.targetChunkChars ?? 1000);
  const overlapChars = Math.max(0, Math.min(Math.floor(targetChars / 3), options?.overlapChars ?? 160));
  const maxChunks = Math.max(1, options?.maxChunksPerPaper ?? 80);

  const out: Tier2PdfChunkCandidate[] = [];

  for (const page of pages) {
    if (out.length >= maxChunks) break;
    const normalized = page.text
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (normalized.length < 30) continue;

    if (normalized.length <= targetChars) {
      out.push({
        pageNumber: page.pageNumber,
        chunkIndex: 0,
        text: normalized,
        contentHash: hashTextContent(`p${page.pageNumber}:${normalized}`),
      });
      continue;
    }

    let start = 0;
    let chunkIndex = 0;
    while (start < normalized.length && out.length < maxChunks) {
      let end = Math.min(normalized.length, start + targetChars);
      if (end < normalized.length) {
        // Snap end cleanly to nearest paragraph or sentence boundary within last 25% of window
        const minSnap = start + Math.floor(targetChars * 0.65);
        const paraBreak = normalized.lastIndexOf("\n\n", end);
        if (paraBreak >= minSnap) {
          end = paraBreak;
        } else {
          const sentenceBreak = Math.max(
            normalized.lastIndexOf(". ", end),
            normalized.lastIndexOf("? ", end),
            normalized.lastIndexOf("! ", end),
            normalized.lastIndexOf("。", end),
          );
          if (sentenceBreak >= minSnap) {
            end = sentenceBreak + 1;
          } else {
            const spaceBreak = normalized.lastIndexOf(" ", end);
            if (spaceBreak >= minSnap) {
              end = spaceBreak;
            }
          }
        }
      }

      const slice = normalized.slice(start, end).trim();
      if (slice.length >= 25) {
        out.push({
          pageNumber: page.pageNumber,
          chunkIndex,
          text: slice,
          contentHash: hashTextContent(`p${page.pageNumber}:${slice}`),
        });
        chunkIndex += 1;
      }

      if (end >= normalized.length) break;
      const nextStart = Math.max(start + 1, end - overlapChars);
      start = nextStart;
    }
  }

  return out;
}

/**
 * Computes a normalized BM25-inspired lexical relevance score in `[0, 1]` for hybrid retrieval.
 */
export function lexicalRelevanceScore(
  text: string,
  title: string,
  queryTerms: string[],
  rawQuery?: string,
): number {
  if (queryTerms.length === 0) return 0;
  const bodyLower = text.toLowerCase();
  const titleLower = title.toLowerCase();
  let score = 0;
  let matchedTerms = 0;

  for (const term of queryTerms) {
    let termScore = 0;
    if (titleLower.includes(term)) {
      termScore += 2.2;
    }
    let tf = 0;
    let idx = 0;
    while (tf < 6 && (idx = bodyLower.indexOf(term, idx)) !== -1) {
      tf += 1;
      idx += term.length;
    }
    if (tf > 0) {
      termScore += 1 + Math.log1p(tf);
    }
    if (termScore > 0) {
      matchedTerms += 1;
      score += termScore;
    }
  }

  if (matchedTerms === 0) return 0;
  const coverage = matchedTerms / queryTerms.length;
  const phraseBonus =
    rawQuery && rawQuery.trim().length >= 4 && bodyLower.includes(rawQuery.trim().toLowerCase())
      ? 1.5
      : 0;
  const raw = (score + phraseBonus) * (0.5 + 0.5 * coverage);
  // Smooth saturation to [0, 1]
  return Number((raw / (raw + 4)).toFixed(4));
}

/**
 * Standard Reciprocal Rank Fusion (RRF) combining dense semantic ranks and lexical ranks (`FR-6.4`).
 */
export function reciprocalRankFusion(
  vectorRankedIds: string[],
  lexicalRankedIds: string[],
  k = 60,
): Map<string, number> {
  const fused = new Map<string, number>();
  vectorRankedIds.forEach((id, rank) => {
    fused.set(id, (fused.get(id) ?? 0) + 1 / (k + rank + 1));
  });
  lexicalRankedIds.forEach((id, rank) => {
    fused.set(id, (fused.get(id) ?? 0) + 1 / (k + rank + 1));
  });
  return fused;
}

export interface SemanticSearchOptions {
  collectionKey?: string;
  /** Optional expanded collection + descendant subcollection keys for hierarchical filtering */
  collectionKeys?: string[];
  tag?: string;
  yearFrom?: number;
  yearTo?: number;
  tier?: "all" | SemanticIndexTier;
  itemKey?: string;
  limit?: number;
}

/**
 * Executes hybrid dense-vector + lexical RRF retrieval over `LocalSemanticIndexData` (`FR-6.2` & `FR-6.4`).
 */
export function searchSemanticIndex(
  index: LocalSemanticIndexData,
  query: string,
  queryVector: number[] | null,
  options?: SemanticSearchOptions,
): SemanticSearchHit[] {
  const limit = Math.min(40, Math.max(1, options?.limit ?? 10));
  const collectionFilter = options?.collectionKey?.trim() || "";
  const collectionFilterSet =
    options?.collectionKeys && options.collectionKeys.length > 0
      ? new Set(options.collectionKeys.map((k) => k.trim()).filter(Boolean))
      : collectionFilter
        ? new Set([collectionFilter])
        : null;
  const tagFilter = options?.tag?.trim().toLowerCase().replace(/^#/, "") || "";
  const tierFilter = options?.tier && options.tier !== "all" ? options.tier : null;
  const itemFilter = options?.itemKey?.trim() || "";
  const yearFrom = typeof options?.yearFrom === "number" ? options.yearFrom : undefined;
  const yearTo = typeof options?.yearTo === "number" ? options.yearTo : undefined;

  const queryTerms = tokenizeSearchQuery(query);
  const normalizedQueryVec = queryVector && queryVector.length > 0 ? normalizeVector(queryVector) : null;

  const candidates: Array<{
    chunk: SemanticChunk;
    vectorScore: number;
    lexicalScore: number;
  }> = [];

  for (const chunk of Object.values(index.chunks)) {
    if (itemFilter && chunk.itemKey !== itemFilter) continue;
    if (tierFilter && chunk.tier !== tierFilter) continue;
    if (collectionFilterSet && !chunk.collectionKeys.some((ck) => collectionFilterSet.has(ck))) {
      continue;
    }
    if (tagFilter && !chunk.tags.some((t) => t.toLowerCase().includes(tagFilter))) continue;

    if (yearFrom !== undefined || yearTo !== undefined) {
      const y = Number.parseInt(chunk.year ?? "", 10);
      if (!Number.isFinite(y)) continue;
      if (yearFrom !== undefined && y < yearFrom) continue;
      if (yearTo !== undefined && y > yearTo) continue;
    }

    const vectorScore =
      normalizedQueryVec && chunk.vector.length === normalizedQueryVec.length
        ? Math.max(0, cosineSimilarity(normalizedQueryVec, chunk.vector))
        : 0;
    const lexicalScore = lexicalRelevanceScore(
      `${chunk.text} ${chunk.authorsSummary} ${chunk.tags.join(" ")}`,
      chunk.paperTitle,
      queryTerms,
      query,
    );

    if (vectorScore <= 0.01 && lexicalScore <= 0.01 && queryTerms.length > 0) {
      continue;
    }

    candidates.push({ chunk, vectorScore, lexicalScore });
  }

  if (candidates.length === 0) {
    return [];
  }

  const vectorRanked = [...candidates]
    .filter((c) => c.vectorScore > 0.01)
    .sort((a, b) => b.vectorScore - a.vectorScore)
    .map((c) => c.chunk.id);

  const lexicalRanked = [...candidates]
    .filter((c) => c.lexicalScore > 0.01)
    .sort((a, b) => b.lexicalScore - a.lexicalScore)
    .map((c) => c.chunk.id);

  const rrfScores = reciprocalRankFusion(vectorRanked, lexicalRanked, 40);

  const scored = candidates
    .map((c) => {
      const rrf = rrfScores.get(c.chunk.id) ?? 0;
      const linear = normalizedQueryVec
        ? 0.72 * c.vectorScore + 0.28 * c.lexicalScore
        : c.lexicalScore;
      const hybridScore = Number((linear * 0.7 + rrf * 12).toFixed(4));
      return { ...c, hybridScore };
    })
    .sort((a, b) => b.hybridScore - a.hybridScore);

  // Deduplicate keeping at most 2 chunks per paper so cross-paper recall stays diverse
  const perItemCount = new Map<string, number>();
  const hits: SemanticSearchHit[] = [];

  for (const entry of scored) {
    const count = perItemCount.get(entry.chunk.itemKey) ?? 0;
    if (!itemFilter && count >= 2) continue;
    perItemCount.set(entry.chunk.itemKey, count + 1);
    hits.push({
      chunkId: entry.chunk.id,
      itemKey: entry.chunk.itemKey,
      attachmentKey: entry.chunk.attachmentKey,
      tier: entry.chunk.tier,
      pageNumber: entry.chunk.pageNumber,
      paperTitle: entry.chunk.paperTitle,
      authorsSummary: entry.chunk.authorsSummary,
      year: entry.chunk.year,
      venue: entry.chunk.venue,
      tags: entry.chunk.tags,
      collectionKeys: entry.chunk.collectionKeys,
      snippet: entry.chunk.text.slice(0, 650),
      vectorScore: Number(entry.vectorScore.toFixed(4)),
      lexicalScore: Number(entry.lexicalScore.toFixed(4)),
      hybridScore: entry.hybridScore,
    });
    if (hits.length >= limit) break;
  }

  return hits;
}

export interface StructuredItemRecord {
  itemKey: string;
  attachmentKey?: string;
  title: string;
  authorsSummary: string;
  authorYear?: string;
  year?: string;
  venue?: string;
  doi?: string;
  tags: string[];
  collectionKeys: string[];
  abstractText: string;
  fulltextSnippets?: Array<{ pageNumber: number; snippet: string }>;
}

/**
 * Pure structured metadata + fulltext filter and relevance ranker (`FR-6.1`).
 */
export function filterAndRankStructuredItems(
  records: StructuredItemRecord[],
  query: StructuredLibraryQuery,
): StructuredLibraryHit[] {
  const titleFilter = (query.title ?? "").trim().toLowerCase();
  const creatorFilter = (query.creator ?? "").trim().toLowerCase();
  const venueFilter = (query.venue ?? "").trim().toLowerCase();
  const doiFilter = (query.doi ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "");
  const tagFilter = (query.tag ?? "").trim().toLowerCase().replace(/^#/, "");
  const colFilter = (query.collectionKey ?? "").trim();
  const colFilterSet =
    query.collectionKeys && query.collectionKeys.length > 0
      ? new Set(query.collectionKeys.map((k) => k.trim()).filter(Boolean))
      : colFilter
        ? new Set([colFilter])
        : null;
  const yearFrom = typeof query.yearFrom === "number" ? query.yearFrom : undefined;
  const yearTo = typeof query.yearTo === "number" ? query.yearTo : undefined;
  const generalTerms = tokenizeSearchQuery(query.query ?? "");
  const ftTerms = tokenizeSearchQuery(query.fulltextQuery ?? "");
  const limit = Math.min(30, Math.max(1, query.limit ?? 12));

  const hits: StructuredLibraryHit[] = [];

  for (const rec of records) {
    const reasons: string[] = [];
    let score = 1;

    if (colFilterSet && !rec.collectionKeys.some((ck) => colFilterSet.has(ck))) continue;

    if (doiFilter) {
      const recDoi = (rec.doi ?? "").toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, "");
      if (!recDoi.includes(doiFilter)) continue;
      score += 6;
      reasons.push("DOI match");
    }

    if (titleFilter) {
      if (!rec.title.toLowerCase().includes(titleFilter)) continue;
      score += 4;
      reasons.push("Title match");
    }

    if (creatorFilter) {
      if (!rec.authorsSummary.toLowerCase().includes(creatorFilter)) continue;
      score += 3;
      reasons.push("Creator match");
    }

    if (venueFilter) {
      if (!(rec.venue ?? "").toLowerCase().includes(venueFilter)) continue;
      score += 2.5;
      reasons.push("Venue match");
    }

    if (tagFilter) {
      if (!rec.tags.some((t) => t.toLowerCase().includes(tagFilter))) continue;
      score += 2;
      reasons.push("Tag match");
    }

    if (yearFrom !== undefined || yearTo !== undefined) {
      const y = Number.parseInt(rec.year ?? "", 10);
      if (!Number.isFinite(y)) continue;
      if (yearFrom !== undefined && y < yearFrom) continue;
      if (yearTo !== undefined && y > yearTo) continue;
      reasons.push(`Year ${y}`);
    }

    if (ftTerms.length > 0) {
      const snippetsJoined = (rec.fulltextSnippets ?? []).map((s) => s.snippet).join(" ");
      if (!snippetsJoined) continue;
      const ftScore = lexicalRelevanceScore(snippetsJoined, "", ftTerms, query.fulltextQuery);
      if (ftScore <= 0) continue;
      score += 3 + ftScore * 5;
      reasons.push("PDF full-text match");
    }

    if (generalTerms.length > 0) {
      const combined = `${rec.abstractText} ${rec.authorsSummary} ${rec.venue ?? ""} ${rec.tags.join(" ")}`;
      const lex = lexicalRelevanceScore(combined, rec.title, generalTerms, query.query);
      if (lex <= 0 && !rec.fulltextSnippets?.length) continue;
      score += lex * 6;
      if (lex > 0) reasons.push("Keyword match");
    }

    hits.push({
      itemKey: rec.itemKey,
      attachmentKey: rec.attachmentKey,
      title: rec.title,
      authorsSummary: rec.authorsSummary,
      authorYear: rec.authorYear,
      year: rec.year,
      venue: rec.venue,
      doi: rec.doi,
      tags: rec.tags,
      collectionKeys: rec.collectionKeys,
      abstractSnippet: rec.abstractText.slice(0, 420),
      fulltextSnippets: rec.fulltextSnippets,
      score: Number(score.toFixed(3)),
      matchReasons: reasons.length > 0 ? reasons : ["Metadata filter"],
    });
  }

  hits.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (Number.parseInt(b.year ?? "0", 10) || 0) - (Number.parseInt(a.year ?? "0", 10) || 0);
  });

  return hits.slice(0, limit);
}

/**
 * Defensively parses a profile-local `semantic-index.v1.json` payload.
 */
export function parseLocalSemanticIndex(raw: unknown): LocalSemanticIndexData {
  if (!raw || typeof raw !== "object") {
    return createEmptySemanticIndex();
  }
  const obj = raw as Partial<LocalSemanticIndexData>;
  if (obj.schemaVersion !== 1 || !obj.chunks || typeof obj.chunks !== "object") {
    return createEmptySemanticIndex();
  }

  const cleanChunks: Record<string, SemanticChunk> = {};
  for (const [id, entry] of Object.entries(obj.chunks)) {
    if (
      entry &&
      typeof entry === "object" &&
      typeof entry.itemKey === "string" &&
      typeof entry.text === "string" &&
      Array.isArray(entry.vector)
    ) {
      cleanChunks[id] = {
        id: entry.id || id,
        itemKey: entry.itemKey,
        attachmentKey: typeof entry.attachmentKey === "string" ? entry.attachmentKey : undefined,
        tier: entry.tier === "tier2" ? "tier2" : "tier1",
        pageNumber: typeof entry.pageNumber === "number" ? entry.pageNumber : undefined,
        paperTitle: String(entry.paperTitle ?? "Untitled"),
        authorsSummary: String(entry.authorsSummary ?? ""),
        year: typeof entry.year === "string" ? entry.year : undefined,
        venue: typeof entry.venue === "string" ? entry.venue : undefined,
        doi: typeof entry.doi === "string" ? entry.doi : undefined,
        tags: Array.isArray(entry.tags) ? entry.tags.map(String) : [],
        collectionKeys: Array.isArray(entry.collectionKeys) ? entry.collectionKeys.map(String) : [],
        text: entry.text,
        contentHash: String(entry.contentHash ?? ""),
        vector: entry.vector.map((n) => Number(n) || 0),
        updatedAt: Number(entry.updatedAt) || Date.now(),
      };
    }
  }

  const derivedTier2Keys = Object.values(cleanChunks)
    .filter((c) => c.tier === "tier2")
    .map((c) => c.itemKey);
  const storedTier2Keys = Array.isArray(obj.tier2IndexedItemKeys)
    ? obj.tier2IndexedItemKeys.map(String)
    : [];
  const tier2Keys = Array.from(new Set([...storedTier2Keys, ...derivedTier2Keys]));

  return {
    schemaVersion: 1,
    embeddingProfileId: typeof obj.embeddingProfileId === "string" ? obj.embeddingProfileId : null,
    embeddingModel: typeof obj.embeddingModel === "string" ? obj.embeddingModel : null,
    dimensions: Number(obj.dimensions) || 0,
    updatedAt: Number(obj.updatedAt) || Date.now(),
    chunks: cleanChunks,
    tier2IndexedItemKeys: tier2Keys,
  };
}
