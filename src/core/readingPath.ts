/**
 * Pure TypeScript Prerequisite Reading Path Builder engine
 * (Epic 42: `/reading-path`, `FR-42.1`, `FR-42.2`, `FR-42.3`).
 *
 * - Deterministically extracts Background / Preliminaries / Related Work passages and
 *   structured References entries from extracted PDF pages.
 * - Cross-matches prerequisite paper candidates against local Zotero library items
 *   (DOI -> arXiv ID -> PMID -> normalized title similarity) and optional OpenAlex
 *   referenced works.
 * - Builds an acyclic prerequisite dependency DAG and topologically sorts steps from
 *   Level 1 (Core Foundations) -> Level 2 (Direct Precursors) -> Level 3 (Current Paper)
 *   using Kahn's algorithm with chronological tie-breaking.
 * - Zero Zotero/DOM dependencies — 100% unit-testable in Vitest.
 */

import {
  computeTitleSimilarity,
  createLibraryMatcher,
  extractArxivId,
  matchWorkToLibrary,
  normalizeGraphDoi,
  normalizeGraphTitle,
  tokenizeGraphText,
  type ExternalWorkRecord,
  type LibraryMatcherIndex,
  type LocalLibraryPaperRecord,
} from "./citationGraph";
import type {
  ApprovalProposal,
  LlmChatMessage,
  ReadingPathLevel,
  ReadingPathOwnershipStatus,
  ReadingPathPayload,
  ReadingPathRelation,
  ReadingPathStep,
} from "./types";

// ── Public Input / Helper Interfaces ────────────────────────────────────────

export interface ReadingPathPageInput {
  pageNumber: number;
  text: string;
}

export interface ReadingPathTargetPaperMeta {
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  title: string;
  authors?: string[];
  authorsYear?: string;
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  abstractText?: string;
}

export interface ReadingPathLocalLibraryItem extends LocalLibraryPaperRecord {
  attachmentKey?: string;
  hasPdf?: boolean;
  hasBrief?: boolean;
  briefOneLiner?: string;
  briefCoreQuestion?: string;
  briefKeyMethod?: string;
  briefMainFindings?: string[];
}

export interface ParsedPdfReferenceEntry {
  refIndex?: number;
  rawText: string;
  title?: string;
  authors?: string[];
  year?: number;
  doi?: string;
  arxivId?: string;
}

export interface ExtractedBackgroundAndRefs {
  backgroundPages: Array<{ pageNumber: number; heading?: string; excerpt: string }>;
  references: ParsedPdfReferenceEntry[];
  referencesStartPage?: number;
}

export interface RawPrerequisiteCandidate {
  id?: string;
  level?: number;
  conceptTitle?: string;
  paperTitle?: string;
  authors?: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  url?: string;
  openAccessPdfUrl?: string;
  refIndex?: number;
  localItemKey?: string;
  whatToLearn?: string;
  whyNeeded?: string;
  citedOnPage?: number;
  citedQuote?: string;
  prerequisiteIds?: string[];
  relationToNext?: string;
  estimatedMinutes?: number;
  isConceptOnly?: boolean;
  isTargetPaper?: boolean;
}

// ── Constants ───────────────────────────────────────────────────────────────

export const READING_PATH_MAX_PREREQUISITES = 8;
const MAX_PARSED_REFERENCES = 80;
const MAX_BACKGROUND_EXCERPT_CHARS = 18_000;

const REFERENCES_HEADING_RE =
  /^\s*(?:(?:\d{1,2}|[IVX]{1,4})\.?\s+)?(?:references|r\s+e\s+f\s+e\s+r\s+e\s+n\s+c\s+e\s+s|bibliography|works\s+cited|literature\s+cited|参考文献|參考文獻)\s*$/i;

const BACKGROUND_HEADING_RE =
  /^\s*(?:(?:\d{1,2}(?:\.\d{1,2})?|[IVX]{1,4})\.?\s+)?(?:introduction|background|preliminaries|preliminary|related\s+work|prior\s+work|motivation|overview|problem\s+(?:formulation|statement|setup)|notation|foundations?|theoretical\s+background|引言|背景|相关工作|预备知识)\b/i;

const APPENDIX_HEADING_RE =
  /^\s*(?:appendix(?:\s+[A-Z0-9])?|supplementary\s+material|acknowledg(?:e)?ments?|ethics\s+statement|broader\s+impact|reproducibility\s+statement)\b/i;

// ── Formatting Helpers ──────────────────────────────────────────────────────

export function formatAuthorsYearCompact(authors?: string[], year?: number): string | undefined {
  const clean = (authors ?? []).map((a) => a.trim()).filter(Boolean);
  const lastName = (full: string): string => {
    if (full.includes(",")) {
      return full.split(",")[0]!.trim() || full;
    }
    const parts = full.split(/\s+/).filter(Boolean);
    return parts[parts.length - 1] || full;
  };
  let authStr = "";
  if (clean.length === 1) {
    authStr = lastName(clean[0]!);
  } else if (clean.length === 2) {
    authStr = `${lastName(clean[0]!)} & ${lastName(clean[1]!)}`;
  } else if (clean.length >= 3) {
    authStr = `${lastName(clean[0]!)} et al.`;
  }
  const yrStr = typeof year === "number" && Number.isFinite(year) ? String(year) : "";
  const joined = [authStr, yrStr].filter(Boolean).join(" · ");
  return joined || undefined;
}

function cleanWhitespace(text: string): string {
  return text
    .replace(/([A-Za-z]{2,})-\s*\n\s*([a-z]{2,})/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

function extractYearFromText(text: string): number | undefined {
  const matches = text.match(/\b(19[5-9]\d|20[0-2]\d)\b/g);
  if (!matches || matches.length === 0) return undefined;
  const parsed = Number.parseInt(matches[matches.length - 1]!, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseSingleReferenceEntry(raw: string, refIndex?: number): ParsedPdfReferenceEntry | null {
  const normalized = cleanWhitespace(raw);
  if (normalized.length < 18) return null;

  const doiMatch = normalized.match(/\b(10\.\d{4,9}\/[^\s<>"',;)\]]+)/i);
  const doi = doiMatch?.[1] ? normalizeGraphDoi(doiMatch[1]) : undefined;
  const arxivId = extractArxivId(normalized);
  const year = extractYearFromText(normalized);

  // Strip leading "[12]" or "12." marker
  const body = normalized.replace(/^(?:\[\d{1,3}\]|\d{1,3}[.)])\s*/, "").trim();

  // Heuristic title extraction:
  // 1) Quoted title: “...” or "..."
  let title: string | undefined;
  const quoted = body.match(/["“]([^"”]{10,220})["”]/);
  if (quoted?.[1]) {
    title = quoted[1].replace(/[.,;:]+$/, "").trim();
  }

  // 2) Author(s) (YYYY). Title. Venue...
  if (!title) {
    const parenYear = body.match(/\((?:19|20)\d{2}[a-z]?\)\.?\s+([^.?!]{10,220}?)(?:\.\s|\?\s|!\s|$)/);
    if (parenYear?.[1]) {
      title = parenYear[1].trim();
    }
  }

  // 3) Author(s). Title. In Proceedings / Journal / arXiv, YYYY.
  // Preserve single-letter author initials (e.g. "A. Vaswani, E. J. Hu.") when splitting sentences.
  if (!title) {
    const masked = body.replace(/\b([A-Z])\.(?=\s+[A-Z])/g, "$1__PRISM_DOT__");
    const segments = masked
      .split(/\.\s+(?=[A-Z0-9"“])/)
      .map((s) => s.replace(/__PRISM_DOT__/g, ".").trim())
      .filter(Boolean);
    if (segments.length >= 2) {
      // Skip author segment (index 0), pick first plausible title segment (>= 3 words, not venue/arXiv prefix)
      for (let i = 1; i < Math.min(segments.length, 5); i += 1) {
        const seg = segments[i]!;
        if (
          seg.length >= 12 &&
          seg.length <= 220 &&
          !/^(?:In\s+|Proceedings\s+of|IEEE|ACM|arXiv|CoRR|Vol\.|pp\.|pages?\s)/i.test(seg) &&
          seg.split(/\s+/).length >= 3
        ) {
          title = seg.replace(/[.,;:]+$/, "").trim();
          break;
        }
      }
    }
  }

  // Extract rough author prefix (before title or year)
  let authors: string[] | undefined;
  const authorPrefixEnd = title ? body.indexOf(title) : body.search(/\b(19|20)\d{2}\b/);
  if (authorPrefixEnd > 2) {
    const rawAuth = body
      .slice(0, Math.min(authorPrefixEnd, 140))
      .replace(/[("“.,;:\s]+$/, "")
      .replace(/\s+and\s+/gi, ", ")
      .replace(/\s*&\s*/g, ", ");
    const splitAuth = rawAuth
      .split(/,\s*(?=[A-Z])/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && s.length <= 48 && !/^\d{4}$/.test(s))
      .slice(0, 6);
    if (splitAuth.length > 0) {
      authors = splitAuth;
    }
  }

  return {
    refIndex,
    rawText: normalized.slice(0, 420),
    title,
    authors,
    year,
    doi,
    arxivId,
  };
}

/**
 * Extracts Background / Preliminaries / Related Work pages and structured References
 * from an array of PDF pages (`FR-42.1`, `FR-42.2`).
 */
export function extractBackgroundAndReferencesFromPages(
  pages: readonly ReadingPathPageInput[],
): ExtractedBackgroundAndRefs {
  if (!pages || pages.length === 0) {
    return { backgroundPages: [], references: [] };
  }

  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const totalPages = sorted.length;

  // 1. Locate References section start page (prefer second half of paper)
  let referencesStartIdx = -1;
  let referencesStartLineOffset = 0;

  for (let i = Math.floor(totalPages * 0.35); i < totalPages; i += 1) {
    const lines = sorted[i]!.text.split(/\r?\n/);
    for (let li = 0; li < lines.length; li += 1) {
      if (REFERENCES_HEADING_RE.test(lines[li]!.trim())) {
        referencesStartIdx = i;
        referencesStartLineOffset = li + 1;
        break;
      }
    }
    if (referencesStartIdx !== -1) break;
  }

  // Fallback scan from page 1 for very short papers (<= 4 pages)
  if (referencesStartIdx === -1 && totalPages <= 5) {
    for (let i = 0; i < totalPages; i += 1) {
      const lines = sorted[i]!.text.split(/\r?\n/);
      for (let li = 0; li < lines.length; li += 1) {
        if (REFERENCES_HEADING_RE.test(lines[li]!.trim())) {
          referencesStartIdx = i;
          referencesStartLineOffset = li + 1;
          break;
        }
      }
      if (referencesStartIdx !== -1) break;
    }
  }

  // 2. Parse References entries
  const references: ParsedPdfReferenceEntry[] = [];
  if (referencesStartIdx !== -1) {
    const refLines: string[] = [];
    for (let i = referencesStartIdx; i < totalPages; i += 1) {
      const lines = sorted[i]!.text.split(/\r?\n/);
      const startLine = i === referencesStartIdx ? referencesStartLineOffset : 0;
      let hitAppendix = false;
      for (let li = startLine; li < lines.length; li += 1) {
        const trimmed = lines[li]!.trim();
        if (!trimmed) {
          refLines.push("");
          continue;
        }
        // Stop at Appendix once we have collected at least one reference line
        if (refLines.length >= 1 && APPENDIX_HEADING_RE.test(trimmed)) {
          hitAppendix = true;
          break;
        }
        // Skip lone page numbers
        if (/^\d{1,3}$/.test(trimmed)) continue;
        refLines.push(trimmed);
      }
      if (hitAppendix) break;
    }

    const joinedRefs = refLines.join("\n");
    // Try bracket-numbered format first: [1] ..., [2] ...
    const bracketMatches = Array.from(joinedRefs.matchAll(/(?:^|\n)\[(\d{1,3})\]\s+/g));
    if (bracketMatches.length >= 3) {
      for (let m = 0; m < bracketMatches.length && references.length < MAX_PARSED_REFERENCES; m += 1) {
        const cur = bracketMatches[m]!;
        const next = bracketMatches[m + 1];
        const start = cur.index ?? 0;
        const end = next?.index ?? joinedRefs.length;
        const chunk = joinedRefs.slice(start, end).trim();
        const refIdx = Number.parseInt(cur[1]!, 10);
        const parsed = parseSingleReferenceEntry(chunk, Number.isFinite(refIdx) ? refIdx : undefined);
        if (parsed) references.push(parsed);
      }
    } else {
      // Try dot-numbered format: 1. ..., 2. ...
      const dotMatches = Array.from(joinedRefs.matchAll(/(?:^|\n)(\d{1,3})\.\s+(?=[A-Z])/g));
      if (dotMatches.length >= 3) {
        for (let m = 0; m < dotMatches.length && references.length < MAX_PARSED_REFERENCES; m += 1) {
          const cur = dotMatches[m]!;
          const next = dotMatches[m + 1];
          const start = cur.index ?? 0;
          const end = next?.index ?? joinedRefs.length;
          const chunk = joinedRefs.slice(start, end).trim();
          const refIdx = Number.parseInt(cur[1]!, 10);
          const parsed = parseSingleReferenceEntry(chunk, Number.isFinite(refIdx) ? refIdx : undefined);
          if (parsed) references.push(parsed);
        }
      } else {
        // Fallback: author-year paragraph blocks separated by blank lines or "LastName, F." starts
        const blocks = joinedRefs
          .split(/\n{2,}|(?=\n[A-Z][a-zA-Z'-]+,\s+[A-Z]\.)/)
          .map((b) => b.trim())
          .filter((b) => b.length >= 25);
        for (const block of blocks) {
          if (references.length >= MAX_PARSED_REFERENCES) break;
          const parsed = parseSingleReferenceEntry(block);
          if (parsed) references.push(parsed);
        }
      }
    }
  }

  // 3. Collect Background / Introduction / Preliminaries / Related Work pages
  const bodyEndIdx = referencesStartIdx !== -1 ? referencesStartIdx : totalPages;
  const selectedPageIndices = new Set<number>();
  const headingByPageIndex = new Map<number, string>();

  // Always include pages 1–2 (Title, Abstract, Introduction)
  for (let i = 0; i < Math.min(2, bodyEndIdx); i += 1) {
    selectedPageIndices.add(i);
  }

  // Scan body pages for Background / Preliminaries / Related Work headings
  for (let i = 0; i < bodyEndIdx; i += 1) {
    const lines = sorted[i]!.text.split(/\r?\n/);
    for (const line of lines) {
      const t = line.trim();
      if (t.length >= 4 && t.length <= 90 && BACKGROUND_HEADING_RE.test(t)) {
        selectedPageIndices.add(i);
        if (i + 1 < bodyEndIdx) selectedPageIndices.add(i + 1);
        if (!headingByPageIndex.has(i)) headingByPageIndex.set(i, t);
      }
    }
  }

  // If no explicit Related Work / Background found, include pages 3–4 and the page right before References
  if (selectedPageIndices.size <= 2 && bodyEndIdx > 2) {
    for (let i = 2; i < Math.min(4, bodyEndIdx); i += 1) {
      selectedPageIndices.add(i);
    }
    if (bodyEndIdx - 1 >= 4) {
      selectedPageIndices.add(bodyEndIdx - 1);
    }
  }

  const orderedIndices = Array.from(selectedPageIndices).sort((a, b) => a - b);
  const backgroundPages: Array<{ pageNumber: number; heading?: string; excerpt: string }> = [];
  let charBudget = MAX_BACKGROUND_EXCERPT_CHARS;

  for (const idx of orderedIndices) {
    if (charBudget <= 300) break;
    const page = sorted[idx]!;
    const cleaned = cleanWhitespace(page.text);
    if (!cleaned) continue;
    const take = Math.min(cleaned.length, Math.min(3_200, charBudget));
    backgroundPages.push({
      pageNumber: page.pageNumber,
      heading: headingByPageIndex.get(idx),
      excerpt: cleaned.slice(0, take),
    });
    charBudget -= take;
  }

  return {
    backgroundPages,
    references,
    referencesStartPage:
      referencesStartIdx !== -1 ? sorted[referencesStartIdx]!.pageNumber : undefined,
  };
}

// ── Reference, OpenAlex & Zotero Library Cross-Matching ─────────────────────

function isSameAsTargetPaper(
  candidate: {
    itemKey?: string;
    doi?: string;
    arxivId?: string;
    title?: string;
  },
  target: ReadingPathTargetPaperMeta,
): boolean {
  if (candidate.itemKey && target.itemKey && candidate.itemKey === target.itemKey) return true;
  const cDoi = normalizeGraphDoi(candidate.doi);
  const tDoi = normalizeGraphDoi(target.doi);
  if (cDoi && tDoi && cDoi === tDoi) return true;
  const cArx = extractArxivId(candidate.arxivId) ?? extractArxivId(candidate.doi);
  const tArx = extractArxivId(target.arxivId) ?? extractArxivId(target.doi);
  if (cArx && tArx && cArx === tArx) return true;
  if (candidate.title && target.title) {
    const sim = computeTitleSimilarity(candidate.title, target.title);
    if (sim >= 0.88) return true;
  }
  return false;
}

function matchCandidateToPdfRef(
  candidate: RawPrerequisiteCandidate,
  pdfRefs: readonly ParsedPdfReferenceEntry[],
): ParsedPdfReferenceEntry | null {
  if (pdfRefs.length === 0) return null;

  if (typeof candidate.refIndex === "number" && Number.isFinite(candidate.refIndex)) {
    const byIdx = pdfRefs.find((r) => r.refIndex === candidate.refIndex);
    if (byIdx) return byIdx;
  }

  const cDoi = normalizeGraphDoi(candidate.doi);
  if (cDoi) {
    const byDoi = pdfRefs.find((r) => r.doi && normalizeGraphDoi(r.doi) === cDoi);
    if (byDoi) return byDoi;
  }

  const cArx = extractArxivId(candidate.arxivId) ?? extractArxivId(candidate.url);
  if (cArx) {
    const byArx = pdfRefs.find((r) => r.arxivId && r.arxivId === cArx);
    if (byArx) return byArx;
  }

  const title = candidate.paperTitle?.trim();
  if (title && title.length >= 8) {
    let best: ParsedPdfReferenceEntry | null = null;
    let bestScore = 0;
    for (const ref of pdfRefs) {
      const refTitle = ref.title || ref.rawText;
      const sim = computeTitleSimilarity(title, refTitle);
      if (sim > bestScore) {
        bestScore = sim;
        best = ref;
      } else if (ref.rawText.toLowerCase().includes(title.toLowerCase()) && bestScore < 0.85) {
        bestScore = 0.86;
        best = ref;
      }
    }
    if (best && bestScore >= 0.72) return best;
  }

  return null;
}

function matchCandidateToExternalWork(
  candidate: {
    doi?: string;
    arxivId?: string;
    url?: string;
    title?: string;
    year?: number;
  },
  externalWorks: readonly ExternalWorkRecord[],
): ExternalWorkRecord | null {
  if (externalWorks.length === 0) return null;

  const cDoi = normalizeGraphDoi(candidate.doi);
  if (cDoi) {
    const byDoi = externalWorks.find((w) => w.doi && normalizeGraphDoi(w.doi) === cDoi);
    if (byDoi) return byDoi;
  }

  const cArx =
    extractArxivId(candidate.arxivId) ??
    extractArxivId(candidate.doi) ??
    extractArxivId(candidate.url);
  if (cArx) {
    const byArx = externalWorks.find(
      (w) =>
        (w.arxivId && w.arxivId === cArx) ||
        extractArxivId(w.doi) === cArx ||
        extractArxivId(w.url) === cArx,
    );
    if (byArx) return byArx;
  }

  const title = candidate.title?.trim();
  if (!title || title.length < 6) return null;

  let best: ExternalWorkRecord | null = null;
  let bestScore = 0;
  for (const w of externalWorks) {
    if (!w.title) continue;
    const sim = computeTitleSimilarity(title, w.title);
    if (sim > bestScore) {
      if (
        candidate.year &&
        w.year &&
        Math.abs(candidate.year - w.year) > 3 &&
        sim < 0.92
      ) {
        continue;
      }
      bestScore = sim;
      best = w;
    }
  }
  return best && bestScore >= 0.76 ? best : null;
}

/**
 * Verifies whether a candidate's `citedOnPage` / `citedQuote` actually matches the target paper's
 * extracted PDF pages (falling back to searching nearby pages if the LLM gave an adjacent page).
 */
function verifyTargetPaperCitation(
  citedOnPage: number | undefined,
  citedQuote: string | undefined,
  paperTitle: string,
  authors: string[] | undefined,
  refIndex: number | undefined,
  pages: readonly ReadingPathPageInput[],
): { pageNumber?: number; quote?: string; verified: boolean } {
  if (pages.length === 0) {
    return { pageNumber: citedOnPage, quote: citedQuote, verified: false };
  }

  const byPage = new Map<number, string>();
  for (const p of pages) {
    byPage.set(p.pageNumber, cleanWhitespace(p.text));
  }

  const quoteNorm = citedQuote ? cleanWhitespace(citedQuote) : "";
  const firstAuthorLast = authors?.[0]
    ? (authors[0].includes(",")
        ? authors[0].split(",")[0]
        : authors[0].split(/\s+/).pop()
      )?.trim()
    : undefined;

  const pageMatchesHint = (pageText: string): boolean => {
    const lower = pageText.toLowerCase();
    if (quoteNorm.length >= 16) {
      const probe = quoteNorm.slice(0, Math.min(48, quoteNorm.length)).toLowerCase();
      if (lower.includes(probe)) return true;
      // Token overlap >= 0.65
      const qTokens = quoteNorm
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 4);
      if (qTokens.length >= 3) {
        let hits = 0;
        for (const tok of qTokens) {
          if (lower.includes(tok)) hits += 1;
        }
        if (hits / qTokens.length >= 0.65) return true;
      }
    }
    if (typeof refIndex === "number" && refIndex > 0) {
      const bracketRe = new RegExp(`\\[[^\\]]*\\b${refIndex}\\b[^\\]]*\\]`);
      if (bracketRe.test(pageText)) return true;
    }
    if (firstAuthorLast && firstAuthorLast.length >= 3) {
      const authRe = new RegExp(`\\b${firstAuthorLast.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      if (authRe.test(pageText)) return true;
    }
    const shortTitle = normalizeGraphTitle(paperTitle).split(" ").slice(0, 4).join(" ");
    if (shortTitle.length >= 12 && lower.includes(shortTitle)) {
      return true;
    }
    return false;
  };

  if (typeof citedOnPage === "number" && byPage.has(citedOnPage)) {
    const txt = byPage.get(citedOnPage)!;
    if (pageMatchesHint(txt)) {
      return { pageNumber: citedOnPage, quote: quoteNorm || undefined, verified: true };
    }
  }

  // Search non-reference body pages (prefer earlier pages where citations appear)
  const ordered = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  for (const p of ordered) {
    const txt = byPage.get(p.pageNumber) ?? "";
    if (pageMatchesHint(txt)) {
      return { pageNumber: p.pageNumber, quote: quoteNorm || undefined, verified: true };
    }
  }

  // If page is within range even without exact quote confirmation, keep unverified hint
  if (typeof citedOnPage === "number" && byPage.has(citedOnPage)) {
    return { pageNumber: citedOnPage, quote: quoteNorm || undefined, verified: false };
  }
  return { pageNumber: undefined, quote: quoteNorm || undefined, verified: false };
}

// ── Dependency Graph & Topological Ordering (FR-42.1) ───────────────────────

/**
 * Normalizes levels and dependency edges, ensures acyclicity, and topologically orders steps
 * from Level 1 (Core Foundations) -> Level 2 (Direct Precursors) -> Level 3 (Current Paper)
 * via Kahn's algorithm with chronological tie-breaking (`FR-42.1`).
 */
export function topologicallyOrderReadingPathSteps(
  prerequisiteSteps: readonly Omit<ReadingPathStep, "stepNumber">[],
  targetPaperStep: Omit<ReadingPathStep, "stepNumber">,
): ReadingPathStep[] {
  // Deduplicate prerequisite steps by ID and normalized title/DOI
  const deduped: Array<Omit<ReadingPathStep, "stepNumber">> = [];
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();

  for (const step of prerequisiteSteps) {
    if (step.isTargetPaper) continue;
    const id = step.id.trim() || `step-${deduped.length + 1}`;
    if (seenIds.has(id)) continue;
    const dedupKey =
      (step.doi ? `doi:${normalizeGraphDoi(step.doi)}` : "") ||
      (step.arxivId ? `arxiv:${extractArxivId(step.arxivId)}` : "") ||
      `title:${normalizeGraphTitle(step.paperTitle || step.conceptTitle)}`;
    if (dedupKey !== "title:" && seenKeys.has(dedupKey)) continue;
    seenIds.add(id);
    if (dedupKey !== "title:") seenKeys.add(dedupKey);
    const level: ReadingPathLevel = step.level === 1 ? 1 : 2;
    deduped.push({
      ...step,
      id,
      level,
      relationToNext: step.relationToNext === "extends" ? "extends" : level === 2 ? "extends" : "inspired_by",
    });
    if (deduped.length >= READING_PATH_MAX_PREREQUISITES) break;
  }

  const targetId = targetPaperStep.id.trim() || "target-paper";
  const allNodes: Array<Omit<ReadingPathStep, "stepNumber">> = [
    ...deduped,
    {
      ...targetPaperStep,
      id: targetId,
      level: 3,
      isTargetPaper: true,
      relationToNext: "extends",
    },
  ];

  const byId = new Map<string, Omit<ReadingPathStep, "stepNumber">>();
  const origIdx = new Map<string, number>();
  allNodes.forEach((n, idx) => {
    byId.set(n.id, n);
    origIdx.set(n.id, idx);
  });

  // Sanitize dependency edges:
  // - Only allow edges to existing nodes, no self-loops
  // - Never allow a higher-level node to be a prerequisite of a lower-level node (strict level monotonicity)
  const sanitizedDeps = new Map<string, Set<string>>();
  for (const node of allNodes) {
    sanitizedDeps.set(node.id, new Set<string>());
  }

  for (const node of deduped) {
    const deps = sanitizedDeps.get(node.id)!;
    for (const rawDepId of node.prerequisiteIds) {
      const dep = byId.get(rawDepId);
      if (!dep || dep.id === node.id || dep.isTargetPaper) continue;
      if (dep.level > node.level) continue;
      deps.add(dep.id);
    }
  }

  // Ensure Level 2 steps without any incoming Level 1 dependency still link logically when Level 1 exists,
  // and ensure the Level 3 Target Paper links from all terminal prerequisite nodes (nodes with out-degree 0).
  const hasOutgoing = new Set<string>();
  for (const node of deduped) {
    for (const depId of sanitizedDeps.get(node.id) ?? []) {
      hasOutgoing.add(depId);
    }
  }

  const level1Nodes = deduped.filter((n) => n.level === 1);
  const level2Nodes = deduped.filter((n) => n.level === 2);

  // If we have both Level 1 and Level 2 nodes, link any orphan Level 1 node (no outgoing edge) to
  // the first Level 2 node (unless the Level 2 node already depends on all Level 1s) so the ladder flows cleanly.
  if (level1Nodes.length > 0 && level2Nodes.length > 0) {
    for (let i = 0; i < level1Nodes.length; i += 1) {
      const l1 = level1Nodes[i]!;
      if (!hasOutgoing.has(l1.id)) {
        const targetL2 = level2Nodes[i % level2Nodes.length]!;
        sanitizedDeps.get(targetL2.id)!.add(l1.id);
        hasOutgoing.add(l1.id);
      }
    }
  }

  // Wire Level 3 Target Paper to all Level 2 precursors (and any Level 1 roots if no Level 2 nodes exist)
  const targetDeps = sanitizedDeps.get(targetId)!;
  if (level2Nodes.length > 0) {
    for (const l2 of level2Nodes) {
      targetDeps.add(l2.id);
      hasOutgoing.add(l2.id);
    }
  } else {
    for (const l1 of level1Nodes) {
      targetDeps.add(l1.id);
      hasOutgoing.add(l1.id);
    }
  }

  // Kahn's topological sort with deterministic tie-breaking:
  // (level asc, year asc with undated last, original index asc)
  const compareNodes = (aId: string, bId: string): number => {
    const a = byId.get(aId)!;
    const b = byId.get(bId)!;
    if (a.level !== b.level) return a.level - b.level;
    const aYr = typeof a.year === "number" ? a.year : 9999;
    const bYr = typeof b.year === "number" ? b.year : 9999;
    if (aYr !== bYr) return aYr - bYr;
    return (origIdx.get(aId) ?? 0) - (origIdx.get(bId) ?? 0);
  };

  // Build adjacency & in-degrees
  const dependents = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();
  for (const n of allNodes) {
    dependents.set(n.id, new Set<string>());
    inDegree.set(n.id, 0);
  }
  for (const [nodeId, depSet] of sanitizedDeps.entries()) {
    for (const depId of depSet) {
      dependents.get(depId)!.add(nodeId);
      inDegree.set(nodeId, (inDegree.get(nodeId) ?? 0) + 1);
    }
  }

  const orderedIds: string[] = [];
  const placed = new Set<string>();

  while (orderedIds.length < allNodes.length) {
    const ready: string[] = [];
    for (const n of allNodes) {
      if (!placed.has(n.id) && (inDegree.get(n.id) ?? 0) === 0) {
        ready.push(n.id);
      }
    }

    let nextId: string;
    if (ready.length > 0) {
      ready.sort(compareNodes);
      nextId = ready[0]!;
    } else {
      // Cycle breaker among same-level remaining nodes: pick earliest by (level, year, origIdx)
      const remaining = allNodes
        .filter((n) => !placed.has(n.id))
        .map((n) => n.id)
        .sort(compareNodes);
      nextId = remaining[0]!;
      // Remove unplaced incoming back-edges into `nextId` so the final emitted graph is strictly acyclic
      for (const depId of Array.from(sanitizedDeps.get(nextId) ?? [])) {
        if (!placed.has(depId)) {
          sanitizedDeps.get(nextId)!.delete(depId);
          dependents.get(depId)?.delete(nextId);
        }
      }
      inDegree.set(nextId, 0);
    }

    placed.add(nextId);
    orderedIds.push(nextId);

    for (const childId of dependents.get(nextId) ?? []) {
      if (!placed.has(childId)) {
        inDegree.set(childId, Math.max(0, (inDegree.get(childId) ?? 1) - 1));
      }
    }
  }

  const rankById = new Map<string, number>();
  orderedIds.forEach((id, idx) => rankById.set(id, idx));

  return orderedIds.map((id, idx) => {
    const node = byId.get(id)!;
    // Keep only strictly earlier prerequisiteIds sorted by final topological rank
    const cleanPrereqs = Array.from(sanitizedDeps.get(id) ?? [])
      .filter((depId) => (rankById.get(depId) ?? Infinity) < idx)
      .sort((a, b) => (rankById.get(a) ?? 0) - (rankById.get(b) ?? 0));
    return {
      ...node,
      stepNumber: idx + 1,
      prerequisiteIds: cleanPrereqs,
    };
  });
}

// ── Prompt Builder ──────────────────────────────────────────────────────────

export function buildReadingPathMessages(input: {
  target: ReadingPathTargetPaperMeta;
  extracted: ExtractedBackgroundAndRefs;
  externalReferences: readonly ExternalWorkRecord[];
  localLibraryMatches: readonly ReadingPathLocalLibraryItem[];
  focusHint?: string;
  personaContext?: string;
  responseLanguage?: string;
  offlineMode: boolean;
}): LlmChatMessage[] {
  const {
    target,
    extracted,
    externalReferences,
    localLibraryMatches,
    focusHint,
    personaContext,
    responseLanguage,
    offlineMode,
  } = input;

  const langRule =
    responseLanguage && responseLanguage.toLowerCase() !== "auto"
      ? `Write the overview, conceptTitle, whatToLearn, and whyNeeded fields in ${responseLanguage} (keep paper titles and author names in their original canonical publication language).`
      : "Write the overview, conceptTitle, whatToLearn, and whyNeeded fields in the same language as the user's focus hint (or English if no focus hint was given), keeping paper titles in their canonical publication language.";

  const systemPrompt = [
    "You are Prism's Prerequisite Reading Path Builder (/reading-path).",
    "Your goal is to help a researcher entering an unfamiliar paper build a crisp, ordered foundational learning ladder — from Level 1 (Core Foundations) to Level 2 (Direct Precursors) leading up to Level 3 (the Current Target Paper).",
    "",
    "Strict rules:",
    "1. Return ONLY a single valid JSON object matching the exact schema below (no markdown prose outside JSON).",
    "2. Identify 4 to 6 prerequisite steps total: typically 2–3 Level 1 (Core Foundations) and 2–3 Level 2 (Direct Precursors). Do NOT include the target paper itself in `steps` (we attach it automatically as Level 3) — instead provide `targetReadyNote` explaining what becomes clear once the reader finishes Levels 1–2.",
    "3. Prefer REAL foundational papers cited in the PDF's References, OpenAlex referenced works, or the user's Zotero library. NEVER fabricate DOIs, arXiv IDs, or fake citations. If a foundational step is a broad mathematical/domain concept without one clear cited paper in the references, set `isConceptOnly: true`.",
    "4. Use `prerequisiteIds` (referencing earlier step `id` values such as `\"s1\"`, `\"s2\"`) to encode the true conceptual dependency graph so Level 1 foundations feed into Level 2 direct precursors.",
    "5. Make `whatToLearn` genuinely pedagogical and concrete (2–3 crisp sentences telling the reader *exactly* what mechanism, equation, notation, or theorem to grasp from that step before returning to the current paper).",
    "6. Whenever a prerequisite is cited or assumed on a specific page of the target paper's Background / Introduction / Related Work, include `citedOnPage` (1-based integer) and a short verbatim `citedQuote` (8–22 words) from that page.",
    `7. ${langRule}`,
    "",
    "Output JSON schema:",
    "{",
    '  "overview": "2-sentence roadmap summary of the conceptual progression into this paper",',
    '  "targetReadyNote": "2 sentences summarizing what you will now be equipped to understand when reading the target paper",',
    '  "steps": [',
    "    {",
    '      "id": "s1",',
    '      "level": 1,',
    '      "conceptTitle": "Short concept name (e.g. Attention Mechanism & Transformers)",',
    '      "paperTitle": "Exact canonical title of the foundational paper",',
    '      "authors": ["Ashish Vaswani", "Noam Shazeer"],',
    '      "year": 2017,',
    '      "venue": "NeurIPS",',
    '      "doi": "optional exact DOI only if provided in references/metadata",',
    '      "arxivId": "optional arXiv ID only if provided",',
    '      "refIndex": 12,',
    '      "localItemKey": "optional Zotero itemKey if present in LOCAL LIBRARY HOLDINGS list",',
    '      "whatToLearn": "2-3 concise, concrete sentences on what to grasp before moving to the next step.",',
    '      "whyNeeded": "Short phrase explaining how the target paper depends on this step",',
    '      "citedOnPage": 2,',
    '      "citedQuote": "short verbatim phrase from that page if available",',
    '      "prerequisiteIds": [],',
    '      "relationToNext": "inspired_by",',
    '      "estimatedMinutes": 20,',
    '      "isConceptOnly": false',
    "    }",
    "  ]",
    "}",
  ].join("\n");

  const sections: string[] = [];

  sections.push(
    [
      "## Target Paper (Level 3 — Do not duplicate in `steps`)",
      `Title: ${target.title}`,
      target.authorsYear ? `Authors/Year: ${target.authorsYear}` : "",
      target.venue ? `Venue: ${target.venue}` : "",
      target.doi ? `DOI: ${target.doi}` : "",
      target.abstractText ? `Abstract: ${target.abstractText.slice(0, 1400)}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  );

  if (focusHint?.trim()) {
    sections.push(`## Researcher's Specific Focus Angle\n${focusHint.trim()}`);
  }

  if (personaContext?.trim()) {
    sections.push(`## Researcher Persona & Background\n${personaContext.trim().slice(0, 1400)}`);
  }

  if (localLibraryMatches.length > 0) {
    const libLines = localLibraryMatches.slice(0, 30).map((it) => {
      const meta = [
        it.year ? String(it.year) : "",
        it.doi ? `DOI:${it.doi}` : "",
        it.arxivId ? `arXiv:${it.arxivId}` : "",
      ]
        .filter(Boolean)
        .join(", ");
      return `- [IN LIBRARY itemKey=${it.itemKey}] "${it.title}"${meta ? ` (${meta})` : ""}`;
    });
    sections.push(
      `## Relevant Papers Already in the User's Zotero Library\n${libLines.join("\n")}`,
    );
  }

  if (!offlineMode && externalReferences.length > 0) {
    const extLines = externalReferences.slice(0, 35).map((w, idx) => {
      const auth = formatAuthorsYearCompact(w.authors, w.year) ?? "";
      const cites = typeof w.citationCount === "number" ? `${w.citationCount} cites` : "";
      const oa = w.openAccessPdfUrl ? "OA PDF" : "";
      const meta = [auth, w.venue, cites, oa, w.doi ? `DOI:${w.doi}` : ""]
        .filter(Boolean)
        .join(" | ");
      return `${idx + 1}. "${w.title}" (${meta})`;
    });
    sections.push(
      `## Referenced & Precursor Works from OpenAlex (Ranked by Foundational Impact)\n${extLines.join("\n")}`,
    );
  }

  if (extracted.backgroundPages.length > 0) {
    const bgLines = extracted.backgroundPages.map(
      (bp) =>
        `### [Page ${bp.pageNumber}${bp.heading ? ` — ${bp.heading}` : ""}]\n${bp.excerpt}`,
    );
    sections.push(`## Target Paper Background / Introduction / Related Work\n${bgLines.join("\n\n")}`);
  }

  if (extracted.references.length > 0) {
    const refLines = extracted.references.slice(0, 50).map((r) => {
      const prefix = typeof r.refIndex === "number" ? `[${r.refIndex}] ` : "- ";
      return `${prefix}${r.rawText.slice(0, 260)}`;
    });
    sections.push(`## Target Paper Extracted References\n${refLines.join("\n")}`);
  }

  return [
    { role: "system", parts: [{ type: "text", text: systemPrompt }] },
    { role: "user", parts: [{ type: "text", text: sections.join("\n\n") }] },
  ];
}

// ── Response Parsing, Library Matching & Fallback Assembly ──────────────────

function extractJsonObjectText(raw: string): string | null {
  const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() || cleaned;

  const firstBrace = candidate.indexOf("{");
  if (firstBrace === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = firstBrace; i < candidate.length; i += 1) {
    const ch = candidate[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return candidate.slice(firstBrace, i + 1);
      }
    }
  }
  return null;
}

function buildDeterministicFallbackCandidates(input: {
  target: ReadingPathTargetPaperMeta;
  extracted: ExtractedBackgroundAndRefs;
  externalReferences: readonly ExternalWorkRecord[];
  localLibraryItems: readonly ReadingPathLocalLibraryItem[];
}): RawPrerequisiteCandidate[] {
  const out: RawPrerequisiteCandidate[] = [];
  const seenTitles = new Set<string>();

  const pushCandidate = (c: RawPrerequisiteCandidate) => {
    const norm = normalizeGraphTitle(c.paperTitle || c.conceptTitle);
    if (!norm || seenTitles.has(norm)) return;
    if (isSameAsTargetPaper({ doi: c.doi, arxivId: c.arxivId, title: c.paperTitle }, input.target)) {
      return;
    }
    seenTitles.add(norm);
    out.push(c);
  };

  // Prefer external referenced works sorted chronologically (older foundational -> newer direct precursor)
  if (input.externalReferences.length > 0) {
    const ranked = [...input.externalReferences]
      .filter((w) => w.title && !isSameAsTargetPaper(w, input.target))
      .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
      .slice(0, 6)
      .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));

    const splitIdx = Math.max(1, Math.floor(ranked.length / 2));
    ranked.forEach((w, idx) => {
      const level = idx < splitIdx ? 1 : 2;
      pushCandidate({
        id: `s${idx + 1}`,
        level,
        conceptTitle: w.title.split(":")[0]!.slice(0, 64),
        paperTitle: w.title,
        authors: w.authors,
        year: w.year,
        venue: w.venue,
        doi: w.doi,
        arxivId: w.arxivId,
        url: w.url,
        openAccessPdfUrl: w.openAccessPdfUrl,
        whatToLearn:
          level === 1
            ? `Review the core formulation and terminology introduced by "${w.title}" before tackling newer extensions in this line of work.`
            : `Study the direct design choices and baselines established in "${w.title}" that "${input.target.title}" builds directly upon.`,
        whyNeeded: level === 1 ? "Foundational reference cited by this paper" : "Direct precursor cited by this paper",
        prerequisiteIds: level === 2 && idx >= splitIdx ? [`s${(idx % splitIdx) + 1}`] : [],
        relationToNext: level === 1 ? "inspired_by" : "extends",
        estimatedMinutes: 20,
      });
    });
  }

  // Fallback to parsed PDF references when OpenAlex was offline / unavailable
  if (out.length < 3 && input.extracted.references.length > 0) {
    const dated = input.extracted.references
      .filter((r) => Boolean(r.title && r.title.length >= 12))
      .sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
    for (const ref of dated) {
      if (out.length >= 5) break;
      const idx = out.length;
      const level = idx < 2 ? 1 : 2;
      pushCandidate({
        id: `s${idx + 1}`,
        level,
        conceptTitle: (ref.title ?? ref.rawText).split(":")[0]!.slice(0, 64),
        paperTitle: ref.title ?? ref.rawText.slice(0, 120),
        authors: ref.authors,
        year: ref.year,
        doi: ref.doi,
        arxivId: ref.arxivId,
        refIndex: ref.refIndex,
        whatToLearn:
          level === 1
            ? `Review the foundational definitions and baseline framework from this cited reference before diving into the target paper.`
            : `Inspect the prior methodology and empirical setup in this cited precursor to understand the target paper's design delta.`,
        whyNeeded: "Referenced in the target paper's bibliography",
        prerequisiteIds: level === 2 && out.length >= 1 ? [out[0]!.id!] : [],
        relationToNext: level === 1 ? "inspired_by" : "extends",
        estimatedMinutes: 20,
      });
    }
  }

  // Fallback 3: lexical overlap against older local Zotero library items (abstract-only offline papers)
  if (out.length < 2 && input.localLibraryItems.length > 0) {
    const targetTokens = new Set(
      tokenizeGraphText(`${input.target.title} ${input.target.abstractText ?? ""}`, true),
    );
    const localScored = input.localLibraryItems
      .filter((it) => !isSameAsTargetPaper(it, input.target))
      .map((it) => {
        const toks = tokenizeGraphText(it.title, true);
        let hits = 0;
        for (const tok of toks) {
          if (targetTokens.has(tok)) hits += 1;
        }
        const olderBonus =
          it.year && input.target.year && it.year < input.target.year ? 2 : 0;
        return { it, score: hits * 4 + olderBonus };
      })
      .filter((x) => x.score >= 4)
      .sort((a, b) => b.score - a.score || (a.it.year ?? 9999) - (b.it.year ?? 9999))
      .slice(0, 4);

    localScored.forEach(({ it }, idx) => {
      if (out.length >= 4) return;
      const level = idx < 2 ? 1 : 2;
      pushCandidate({
        id: `s${out.length + 1}`,
        level,
        conceptTitle: it.title.split(":")[0]!.slice(0, 64),
        paperTitle: it.title,
        authors: it.authors,
        year: it.year,
        venue: it.venue,
        doi: it.doi,
        arxivId: it.arxivId,
        localItemKey: it.itemKey,
        whatToLearn:
          level === 1
            ? `Review the core terminology and foundational approach in "${it.title}" (already in your Zotero library).`
            : `Compare the method and baselines in "${it.title}" against the target paper's extensions.`,
        whyNeeded: "Related prior work in your local Zotero library",
        prerequisiteIds: level === 2 && out.length >= 1 ? [out[0]!.id!] : [],
        relationToNext: level === 1 ? "inspired_by" : "extends",
        estimatedMinutes: 20,
      });
    });
  }

  return out;
}

/**
 * Parses the LLM's JSON response (or builds a deterministic fallback), cross-matches every step
 * against PDF references, optional OpenAlex works, and local Zotero library holdings, verifies
 * `[p. N]` citation anchors, and topologically orders the complete learning ladder (`FR-42.1`).
 */
export function parseAndVerifyReadingPathResponse(
  rawLlmText: string,
  input: {
    id: string;
    target: ReadingPathTargetPaperMeta;
    pages: readonly ReadingPathPageInput[];
    extracted: ExtractedBackgroundAndRefs;
    localLibraryItems: readonly ReadingPathLocalLibraryItem[];
    externalReferences?: readonly ExternalWorkRecord[];
    focusHint?: string;
    offlineMode: boolean;
    privacyProtected: boolean;
    now?: number;
  },
): ReadingPathPayload {
  const now = input.now ?? Date.now();
  const externalReferences = input.externalReferences ?? [];
  const matcher: LibraryMatcherIndex = createLibraryMatcher(
    input.localLibraryItems as LocalLibraryPaperRecord[],
  );
  const localByKey = new Map<string, ReadingPathLocalLibraryItem>();
  for (const item of input.localLibraryItems) {
    if (item.itemKey) localByKey.set(item.itemKey, item);
  }

  let overview = "";
  let targetReadyNote = "";
  let rawSteps: RawPrerequisiteCandidate[] = [];

  const jsonStr = extractJsonObjectText(rawLlmText);
  if (jsonStr) {
    try {
      const parsed = JSON.parse(jsonStr) as {
        overview?: unknown;
        targetReadyNote?: unknown;
        steps?: unknown;
      };
      if (typeof parsed.overview === "string") overview = parsed.overview.trim();
      if (typeof parsed.targetReadyNote === "string") targetReadyNote = parsed.targetReadyNote.trim();
      if (Array.isArray(parsed.steps)) {
        rawSteps = parsed.steps.filter(
          (s): s is RawPrerequisiteCandidate => Boolean(s && typeof s === "object"),
        );
      }
    } catch {
      // Fall through to deterministic fallback
    }
  }

  // Extract target paper summary if the LLM mistakenly included a Level 3 target step
  const filteredRawSteps: RawPrerequisiteCandidate[] = [];
  for (const s of rawSteps) {
    const looksLikeTarget =
      s.isTargetPaper === true ||
      s.level === 3 ||
      isSameAsTargetPaper(
        {
          itemKey: s.localItemKey,
          doi: s.doi,
          arxivId: s.arxivId,
          title: s.paperTitle || s.conceptTitle,
        },
        input.target,
      );
    if (looksLikeTarget) {
      if (!targetReadyNote && typeof s.whatToLearn === "string" && s.whatToLearn.trim()) {
        targetReadyNote = s.whatToLearn.trim();
      }
      continue;
    }
    filteredRawSteps.push(s);
  }

  if (filteredRawSteps.length === 0) {
    filteredRawSteps.push(
      ...buildDeterministicFallbackCandidates({
        target: input.target,
        extracted: input.extracted,
        externalReferences,
        localLibraryItems: input.localLibraryItems,
      }),
    );
  }

  const enrichedPrereqs: Array<Omit<ReadingPathStep, "stepNumber">> = [];

  filteredRawSteps.slice(0, READING_PATH_MAX_PREREQUISITES).forEach((cand, idx) => {
    const id =
      typeof cand.id === "string" && cand.id.trim()
        ? cand.id.trim().slice(0, 32)
        : `s${idx + 1}`;
    const level: ReadingPathLevel = cand.level === 1 ? 1 : 2;
    const conceptTitle =
      (typeof cand.conceptTitle === "string" && cand.conceptTitle.trim()) ||
      (typeof cand.paperTitle === "string" && cand.paperTitle.trim()) ||
      `Prerequisite ${idx + 1}`;
    let paperTitle =
      (typeof cand.paperTitle === "string" && cand.paperTitle.trim()) || conceptTitle;
    let authors = Array.isArray(cand.authors)
      ? cand.authors.map((a) => String(a).trim()).filter(Boolean).slice(0, 8)
      : undefined;
    let year =
      typeof cand.year === "number" && Number.isFinite(cand.year) && cand.year >= 1900 && cand.year <= 2100
        ? Math.floor(cand.year)
        : undefined;
    let venue = typeof cand.venue === "string" && cand.venue.trim() ? cand.venue.trim() : undefined;
    let doi = normalizeGraphDoi(cand.doi);
    let arxivId = extractArxivId(cand.arxivId) ?? extractArxivId(cand.doi) ?? extractArxivId(cand.url);
    let url = typeof cand.url === "string" && cand.url.trim() ? cand.url.trim() : undefined;
    let openAccessPdfUrl =
      typeof cand.openAccessPdfUrl === "string" && cand.openAccessPdfUrl.trim()
        ? cand.openAccessPdfUrl.trim()
        : undefined;
    let citationCount: number | undefined;
    const refIndex =
      typeof cand.refIndex === "number" && Number.isFinite(cand.refIndex) ? cand.refIndex : undefined;

    // 1. Cross-check against target PDF's extracted references
    const matchedRef = matchCandidateToPdfRef(cand, input.extracted.references);
    if (matchedRef) {
      if (matchedRef.title && matchedRef.title.length > paperTitle.length * 0.65 && paperTitle === conceptTitle) {
        paperTitle = matchedRef.title;
      }
      if (!doi && matchedRef.doi) doi = matchedRef.doi;
      if (!arxivId && matchedRef.arxivId) arxivId = matchedRef.arxivId;
      if (!year && matchedRef.year) year = matchedRef.year;
      if ((!authors || authors.length === 0) && matchedRef.authors) authors = matchedRef.authors;
    }

    // 2. Cross-check against OpenAlex external works (only populated when not offlineMode)
    const matchedExt = matchCandidateToExternalWork(
      { doi, arxivId, url, title: paperTitle, year },
      externalReferences,
    );
    if (matchedExt) {
      if (matchedExt.title && !cand.isConceptOnly) paperTitle = matchedExt.title;
      if (!doi && matchedExt.doi) doi = normalizeGraphDoi(matchedExt.doi);
      if (!arxivId && matchedExt.arxivId) arxivId = extractArxivId(matchedExt.arxivId);
      if (!year && matchedExt.year) year = matchedExt.year;
      if (!venue && matchedExt.venue) venue = matchedExt.venue;
      if ((!authors || authors.length === 0) && matchedExt.authors.length > 0) {
        authors = matchedExt.authors.slice(0, 8);
      }
      if (!url && matchedExt.url) url = matchedExt.url;
      if (!openAccessPdfUrl && matchedExt.openAccessPdfUrl) {
        openAccessPdfUrl = matchedExt.openAccessPdfUrl;
      }
      if (typeof matchedExt.citationCount === "number") {
        citationCount = matchedExt.citationCount;
      }
    }

    // Auto-derive direct arXiv OA PDF URL if arXiv ID is present and OA URL is missing
    if (!openAccessPdfUrl && arxivId) {
      openAccessPdfUrl = `https://arxiv.org/pdf/${arxivId}.pdf`;
      if (!url) url = `https://arxiv.org/abs/${arxivId}`;
    } else if (!url && doi) {
      url = `https://doi.org/${doi}`;
    }

    // 3. Cross-check against user's local Zotero library (`FR-42.1`)
    const localHitRaw = matchWorkToLibrary(
      {
        itemKey: cand.localItemKey,
        doi,
        arxivId,
        title: paperTitle,
        year,
        url,
      },
      matcher,
    );
    const localHit =
      localHitRaw && localHitRaw.itemKey !== input.target.itemKey
        ? localByKey.get(localHitRaw.itemKey)
        : undefined;

    let ownership: ReadingPathOwnershipStatus;
    if (localHit) {
      ownership = "in_library";
      paperTitle = localHit.title || paperTitle;
      if ((!authors || authors.length === 0) && localHit.authors.length > 0) {
        authors = localHit.authors.slice(0, 8);
      }
      if (!year && localHit.year) year = localHit.year;
      if (!venue && localHit.venue) venue = localHit.venue;
      if (!doi && localHit.doi) doi = normalizeGraphDoi(localHit.doi);
      if (!arxivId && localHit.arxivId) arxivId = extractArxivId(localHit.arxivId);
    } else if (
      cand.isConceptOnly === true &&
      !doi &&
      !arxivId &&
      !matchedRef &&
      !matchedExt &&
      (!authors || authors.length === 0)
    ) {
      ownership = "concept_only";
    } else {
      ownership = "missing";
    }

    // 4. Verify `[p. N]` target-paper citation anchor
    const citeCheck = verifyTargetPaperCitation(
      typeof cand.citedOnPage === "number" && Number.isFinite(cand.citedOnPage)
        ? Math.floor(cand.citedOnPage)
        : undefined,
      typeof cand.citedQuote === "string" ? cand.citedQuote.trim() : undefined,
      paperTitle,
      authors,
      matchedRef?.refIndex ?? refIndex,
      input.pages,
    );

    const whatToLearn =
      (typeof cand.whatToLearn === "string" && cand.whatToLearn.trim()) ||
      `Understand the core idea behind ${conceptTitle} before reading how "${input.target.title}" builds upon it.`;
    const whyNeeded =
      typeof cand.whyNeeded === "string" && cand.whyNeeded.trim()
        ? cand.whyNeeded.trim()
        : undefined;
    const relationToNext: ReadingPathRelation =
      cand.relationToNext === "extends"
        ? "extends"
        : cand.relationToNext === "inspired_by"
          ? "inspired_by"
          : level === 2
            ? "extends"
            : "inspired_by";
    const estimatedMinutes =
      typeof cand.estimatedMinutes === "number" &&
      Number.isFinite(cand.estimatedMinutes) &&
      cand.estimatedMinutes >= 5 &&
      cand.estimatedMinutes <= 180
        ? Math.round(cand.estimatedMinutes)
        : ownership === "concept_only"
          ? 15
          : 25;

    enrichedPrereqs.push({
      id,
      level,
      conceptTitle,
      paperTitle,
      authors,
      authorsYear: formatAuthorsYearCompact(authors, year),
      year,
      venue,
      citationCount,
      doi,
      arxivId,
      url,
      openAccessPdfUrl,
      whatToLearn,
      whyNeeded,
      citedOnPage: citeCheck.pageNumber,
      citedQuote: citeCheck.quote,
      citedPageVerified: citeCheck.verified,
      prerequisiteIds: Array.isArray(cand.prerequisiteIds)
        ? cand.prerequisiteIds.map(String).filter(Boolean)
        : [],
      relationToNext,
      isTargetPaper: false,
      ownership,
      itemKey: localHit?.itemKey,
      libraryID: localHit?.libraryID,
      attachmentKey: localHit?.attachmentKey,
      hasPdf: localHit?.hasPdf,
      hasBrief: localHit?.hasBrief,
      briefOneLiner: localHit?.briefOneLiner,
      briefCoreQuestion: localHit?.briefCoreQuestion,
      briefKeyMethod: localHit?.briefKeyMethod,
      briefMainFindings: localHit?.briefMainFindings,
      estimatedMinutes,
    });
  });

  // Target paper step (Level 3)
  const targetLocal = localByKey.get(input.target.itemKey);
  const targetStep: Omit<ReadingPathStep, "stepNumber"> = {
    id: "target-paper",
    level: 3,
    conceptTitle: input.target.title,
    paperTitle: input.target.title,
    authors: input.target.authors,
    authorsYear:
      input.target.authorsYear || formatAuthorsYearCompact(input.target.authors, input.target.year),
    year: input.target.year,
    venue: input.target.venue,
    doi: normalizeGraphDoi(input.target.doi),
    arxivId: extractArxivId(input.target.arxivId) ?? extractArxivId(input.target.doi),
    whatToLearn:
      targetReadyNote ||
      `With these foundational concepts and direct precursors mastered, you are ready to read "${input.target.title}" focusing on its novel contribution and experimental deltas.`,
    whyNeeded: "Current target paper",
    prerequisiteIds: [],
    relationToNext: "extends",
    isTargetPaper: true,
    ownership: "in_library",
    itemKey: input.target.itemKey,
    libraryID: input.target.libraryID,
    attachmentKey: input.target.attachmentKey ?? targetLocal?.attachmentKey,
    hasPdf: Boolean(input.target.attachmentKey || targetLocal?.hasPdf),
    hasBrief: targetLocal?.hasBrief,
    briefOneLiner: targetLocal?.briefOneLiner,
    briefCoreQuestion: targetLocal?.briefCoreQuestion,
    briefKeyMethod: targetLocal?.briefKeyMethod,
    briefMainFindings: targetLocal?.briefMainFindings,
    estimatedMinutes: 30,
  };

  const orderedSteps = topologicallyOrderReadingPathSteps(enrichedPrereqs, targetStep);

  const prereqOnly = orderedSteps.filter((s) => !s.isTargetPaper);
  const inLibraryCount = prereqOnly.filter((s) => s.ownership === "in_library").length;
  const missingSteps = prereqOnly.filter((s) => s.ownership === "missing");
  const missingCount = missingSteps.length;
  const missingOaCount = missingSteps.filter((s) => Boolean(s.openAccessPdfUrl)).length;
  const conceptOnlyCount = prereqOnly.filter((s) => s.ownership === "concept_only").length;
  const totalEstimatedMinutes = prereqOnly.reduce((sum, s) => sum + (s.estimatedMinutes ?? 20), 0);

  return {
    id: input.id,
    targetItemKey: input.target.itemKey,
    targetAttachmentKey: input.target.attachmentKey,
    targetLibraryID: input.target.libraryID,
    targetTitle: input.target.title,
    targetAuthorsYear: targetStep.authorsYear,
    targetVenue: input.target.venue,
    focusAngle: input.focusHint?.trim() || undefined,
    overview:
      overview ||
      `An ordered ${prereqOnly.length}-step learning ladder progressing from core foundations to direct precursors before tackling "${input.target.title}".`,
    steps: orderedSteps,
    inLibraryCount,
    missingCount,
    missingOaCount,
    conceptOnlyCount,
    totalEstimatedMinutes,
    offlineMode: input.offlineMode,
    privacyProtected: input.privacyProtected,
    openAlexEnrichedCount: input.offlineMode ? 0 : externalReferences.length,
    pdfReferencesCount: input.extracted.references.length,
    createdAt: now,
    updatedAt: now,
  };
}

// ── Sanitization & Markdown Export ──────────────────────────────────────────

export function sanitizeReadingPathPayload(raw: unknown): ReadingPathPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || !obj.id.trim()) return null;
  if (typeof obj.targetTitle !== "string" || !obj.targetTitle.trim()) return null;
  if (!Array.isArray(obj.steps)) return null;

  const cleanSteps: ReadingPathStep[] = [];
  for (const s of obj.steps) {
    if (!s || typeof s !== "object") continue;
    const so = s as Record<string, unknown>;
    if (typeof so.id !== "string" || !so.id.trim()) continue;
    const level: ReadingPathLevel = so.level === 1 ? 1 : so.level === 3 ? 3 : 2;
    const ownership: ReadingPathOwnershipStatus =
      so.ownership === "in_library"
        ? "in_library"
        : so.ownership === "concept_only"
          ? "concept_only"
          : "missing";
    const relationToNext: ReadingPathRelation =
      so.relationToNext === "extends" ? "extends" : "inspired_by";

    cleanSteps.push({
      id: so.id.trim(),
      stepNumber:
        typeof so.stepNumber === "number" && Number.isFinite(so.stepNumber)
          ? Math.max(1, Math.floor(so.stepNumber))
          : cleanSteps.length + 1,
      level,
      conceptTitle:
        typeof so.conceptTitle === "string" && so.conceptTitle.trim()
          ? so.conceptTitle.trim()
          : typeof so.paperTitle === "string"
            ? so.paperTitle.trim()
            : "Prerequisite",
      paperTitle:
        typeof so.paperTitle === "string" && so.paperTitle.trim()
          ? so.paperTitle.trim()
          : typeof so.conceptTitle === "string"
            ? so.conceptTitle.trim()
            : "Prerequisite",
      authors: Array.isArray(so.authors)
        ? so.authors.filter((a): a is string => typeof a === "string" && Boolean(a.trim()))
        : undefined,
      authorsYear: typeof so.authorsYear === "string" ? so.authorsYear : undefined,
      year: typeof so.year === "number" && Number.isFinite(so.year) ? so.year : undefined,
      venue: typeof so.venue === "string" ? so.venue : undefined,
      citationCount:
        typeof so.citationCount === "number" && Number.isFinite(so.citationCount)
          ? so.citationCount
          : undefined,
      doi: typeof so.doi === "string" ? so.doi : undefined,
      arxivId: typeof so.arxivId === "string" ? so.arxivId : undefined,
      url: typeof so.url === "string" ? so.url : undefined,
      openAccessPdfUrl: typeof so.openAccessPdfUrl === "string" ? so.openAccessPdfUrl : undefined,
      whatToLearn: typeof so.whatToLearn === "string" ? so.whatToLearn : "",
      whyNeeded: typeof so.whyNeeded === "string" ? so.whyNeeded : undefined,
      citedOnPage:
        typeof so.citedOnPage === "number" && Number.isFinite(so.citedOnPage)
          ? so.citedOnPage
          : undefined,
      citedQuote: typeof so.citedQuote === "string" ? so.citedQuote : undefined,
      citedPageVerified: Boolean(so.citedPageVerified),
      prerequisiteIds: Array.isArray(so.prerequisiteIds)
        ? so.prerequisiteIds.filter((p): p is string => typeof p === "string")
        : [],
      relationToNext,
      isTargetPaper: Boolean(so.isTargetPaper),
      ownership,
      itemKey: typeof so.itemKey === "string" ? so.itemKey : undefined,
      libraryID:
        typeof so.libraryID === "number" && Number.isFinite(so.libraryID)
          ? so.libraryID
          : undefined,
      attachmentKey: typeof so.attachmentKey === "string" ? so.attachmentKey : undefined,
      hasPdf: Boolean(so.hasPdf),
      hasBrief: Boolean(so.hasBrief),
      briefOneLiner: typeof so.briefOneLiner === "string" ? so.briefOneLiner : undefined,
      briefCoreQuestion: typeof so.briefCoreQuestion === "string" ? so.briefCoreQuestion : undefined,
      briefKeyMethod: typeof so.briefKeyMethod === "string" ? so.briefKeyMethod : undefined,
      briefMainFindings: Array.isArray(so.briefMainFindings)
        ? so.briefMainFindings.filter((f): f is string => typeof f === "string")
        : undefined,
      estimatedMinutes:
        typeof so.estimatedMinutes === "number" && Number.isFinite(so.estimatedMinutes)
          ? so.estimatedMinutes
          : undefined,
    });
  }

  if (cleanSteps.length === 0) return null;

  const prereqs = cleanSteps.filter((s) => !s.isTargetPaper);
  const inLibraryCount = prereqs.filter((s) => s.ownership === "in_library").length;
  const missingSteps = prereqs.filter((s) => s.ownership === "missing");
  const missingCount = missingSteps.length;
  const missingOaCount = missingSteps.filter((s) => Boolean(s.openAccessPdfUrl)).length;
  const conceptOnlyCount = prereqs.filter((s) => s.ownership === "concept_only").length;

  return {
    id: obj.id.trim(),
    targetItemKey: typeof obj.targetItemKey === "string" ? obj.targetItemKey : "",
    targetAttachmentKey:
      typeof obj.targetAttachmentKey === "string" ? obj.targetAttachmentKey : undefined,
    targetLibraryID:
      typeof obj.targetLibraryID === "number" && Number.isFinite(obj.targetLibraryID)
        ? obj.targetLibraryID
        : undefined,
    targetTitle: obj.targetTitle.trim(),
    targetAuthorsYear:
      typeof obj.targetAuthorsYear === "string" ? obj.targetAuthorsYear : undefined,
    targetVenue: typeof obj.targetVenue === "string" ? obj.targetVenue : undefined,
    focusAngle: typeof obj.focusAngle === "string" ? obj.focusAngle : undefined,
    overview: typeof obj.overview === "string" ? obj.overview : "",
    steps: cleanSteps,
    inLibraryCount,
    missingCount,
    missingOaCount,
    conceptOnlyCount,
    totalEstimatedMinutes:
      typeof obj.totalEstimatedMinutes === "number" && Number.isFinite(obj.totalEstimatedMinutes)
        ? obj.totalEstimatedMinutes
        : prereqs.reduce((acc, s) => acc + (s.estimatedMinutes ?? 20), 0),
    offlineMode: Boolean(obj.offlineMode),
    privacyProtected: Boolean(obj.privacyProtected),
    openAlexEnrichedCount:
      typeof obj.openAlexEnrichedCount === "number" ? obj.openAlexEnrichedCount : 0,
    pdfReferencesCount:
      typeof obj.pdfReferencesCount === "number" ? obj.pdfReferencesCount : 0,
    createdAt: typeof obj.createdAt === "number" ? obj.createdAt : Date.now(),
    updatedAt: typeof obj.updatedAt === "number" ? obj.updatedAt : Date.now(),
  };
}

export function exportReadingPathToMarkdown(payload: ReadingPathPayload): string {
  const lines: string[] = [];
  lines.push(`# Prerequisite Reading Path: ${payload.targetTitle}`);
  const metaBits = [
    payload.targetAuthorsYear,
    payload.targetVenue,
    `~${payload.totalEstimatedMinutes}m prerequisite prep`,
    `${payload.inLibraryCount} in library`,
    `${payload.missingCount} missing`,
    payload.offlineMode ? "Offline / Local-Only" : "",
  ].filter(Boolean);
  if (metaBits.length > 0) {
    lines.push(`*${metaBits.join(" · ")}*`);
  }
  lines.push("");
  if (payload.overview) {
    lines.push(`> ${payload.overview}`, "");
  }

  const levelTitles: Record<ReadingPathLevel, string> = {
    1: "## Level 1 — Core Foundations",
    2: "## Level 2 — Direct Precursors",
    3: "## Level 3 — Target Paper",
  };

  for (const level of [1, 2, 3] as const) {
    const group = payload.steps.filter((s) => s.level === level);
    if (group.length === 0) continue;
    lines.push(levelTitles[level], "");
    for (const step of group) {
      const statusTag = step.isTargetPaper
        ? "[Target Paper]"
        : step.ownership === "in_library"
          ? "[In Zotero Library]"
          : step.ownership === "concept_only"
            ? "[Concept Study]"
            : step.openAccessPdfUrl
              ? "[Missing · OA PDF]"
              : "[Missing]";
      const heading =
        step.conceptTitle &&
        normalizeGraphTitle(step.conceptTitle) !== normalizeGraphTitle(step.paperTitle)
          ? `**Step ${step.stepNumber}. ${step.conceptTitle}** — *${step.paperTitle}* ${statusTag}`
          : `**Step ${step.stepNumber}. ${step.paperTitle}** ${statusTag}`;
      lines.push(heading);
      const subMeta = [
        step.authorsYear,
        step.venue,
        step.estimatedMinutes ? `~${step.estimatedMinutes} min` : "",
        step.citedOnPage ? `Cited on p. ${step.citedOnPage}` : "",
        step.doi ? `DOI: ${step.doi}` : "",
        step.openAccessPdfUrl ? `[OA PDF](${step.openAccessPdfUrl})` : "",
      ].filter(Boolean);
      if (subMeta.length > 0) {
        lines.push(`  - *${subMeta.join(" · ")}*`);
      }
      if (step.whatToLearn) {
        lines.push(`  - **What to learn:** ${step.whatToLearn}`);
      }
      if (step.whyNeeded && !step.isTargetPaper) {
        lines.push(`  - **Why it matters:** ${step.whyNeeded}`);
      }
      lines.push("");
    }
  }

  return lines.join("\n").trim();
}

// ── Post-Enrichment Library Re-Matching & Live Approval Proposal Sync ───────

/**
 * Re-matches newly enriched missing steps (e.g., after OpenAlex resolves canonical DOI/arXiv/title)
 * against the user's local Zotero library so papers already owned are promoted to `in_library`
 * and never proposed for duplicate import (`FR-42.1`).
 */
export function reconcileReadingPathWithLocalLibrary(
  payload: ReadingPathPayload,
  localLibraryItems: readonly ReadingPathLocalLibraryItem[],
): void {
  if (localLibraryItems.length === 0) return;
  const matcher = createLibraryMatcher(localLibraryItems as LocalLibraryPaperRecord[]);
  const localByKey = new Map<string, ReadingPathLocalLibraryItem>();
  for (const item of localLibraryItems) {
    if (item.itemKey) localByKey.set(item.itemKey, item);
  }

  for (const step of payload.steps) {
    if (step.isTargetPaper) continue;
    // Always keep compact authorsYear fresh after metadata enrichment
    if (!step.authorsYear && (step.authors?.length || step.year)) {
      step.authorsYear = formatAuthorsYearCompact(step.authors, step.year);
    }
    if (step.ownership !== "missing") continue;

    const hitRaw = matchWorkToLibrary(
      {
        doi: step.doi,
        arxivId: step.arxivId,
        title: step.paperTitle,
        year: step.year,
        url: step.url,
      },
      matcher,
    );
    const localHit =
      hitRaw && hitRaw.itemKey !== payload.targetItemKey
        ? localByKey.get(hitRaw.itemKey)
        : undefined;
    if (!localHit) continue;

    step.ownership = "in_library";
    step.itemKey = localHit.itemKey;
    step.libraryID = localHit.libraryID;
    step.attachmentKey = localHit.attachmentKey;
    step.hasPdf = localHit.hasPdf;
    step.hasBrief = localHit.hasBrief;
    step.briefOneLiner = localHit.briefOneLiner;
    step.briefCoreQuestion = localHit.briefCoreQuestion;
    step.briefKeyMethod = localHit.briefKeyMethod;
    step.briefMainFindings = localHit.briefMainFindings;
    if (localHit.title) step.paperTitle = localHit.title;
    if ((!step.authors || step.authors.length === 0) && localHit.authors.length > 0) {
      step.authors = localHit.authors.slice(0, 8);
    }
    if (!step.year && localHit.year) step.year = localHit.year;
    if (!step.venue && localHit.venue) step.venue = localHit.venue;
    step.authorsYear = formatAuthorsYearCompact(step.authors, step.year) ?? step.authorsYear;
  }

  const prereqs = payload.steps.filter((s) => !s.isTargetPaper);
  const missing = prereqs.filter((s) => s.ownership === "missing");
  payload.inLibraryCount = prereqs.filter((s) => s.ownership === "in_library").length;
  payload.missingCount = missing.length;
  payload.missingOaCount = missing.filter((s) => Boolean(s.openAccessPdfUrl)).length;
  payload.conceptOnlyCount = prereqs.filter((s) => s.ownership === "concept_only").length;
}

export interface ReadingPathLiveProposalState {
  livePayload: ReadingPathPayload;
  pendingStepIds: Set<string>;
  newlyImportedStepIds: Set<string>;
}

/**
 * Reconciles a Reading Path payload with live `import_paper` Approval Proposals attached to
 * the same chat turn:
 * - Marks missing steps currently staged in a `pending` / `applying` proposal so duplicate
 *   imports are prevented.
 * - Immediately upgrades missing steps from a `committed` proposal into `in_library` with
 *   their newly created `importedItemKey` & `importedAttachmentKey`, unlocking `Open PDF`,
 *   `Open Prism Brief`, live KPI counts, and live Paper Cards on Research Canvas.
 */
export function resolveReadingPathLiveProposals(
  payload: ReadingPathPayload,
  proposals?: readonly ApprovalProposal[],
): ReadingPathLiveProposalState {
  const pendingStepIds = new Set<string>();
  const newlyImportedStepIds = new Set<string>();

  if (!proposals || proposals.length === 0) {
    return { livePayload: payload, pendingStepIds, newlyImportedStepIds };
  }

  const importProposals = proposals.filter(
    (p) =>
      p.kind === "import_paper" &&
      Array.isArray(p.paperImports) &&
      p.paperImports.length > 0 &&
      (p.status === "pending" || p.status === "applying" || p.status === "committed"),
  );
  if (importProposals.length === 0) {
    return { livePayload: payload, pendingStepIds, newlyImportedStepIds };
  }

  const matchesImportSpec = (
    step: ReadingPathStep,
    spec: NonNullable<ApprovalProposal["paperImports"]>[number],
  ): boolean => {
    const sDoi = normalizeGraphDoi(step.doi);
    const pDoi = normalizeGraphDoi(spec.doi);
    if (sDoi && pDoi && sDoi === pDoi) return true;
    const sArx = extractArxivId(step.arxivId) ?? extractArxivId(step.url);
    const pArx = extractArxivId(spec.doi) ?? extractArxivId(spec.url) ?? extractArxivId(spec.openAccessPdfUrl);
    if (sArx && pArx && sArx === pArx) return true;
    if (step.paperTitle && spec.title) {
      if (normalizeGraphTitle(step.paperTitle) === normalizeGraphTitle(spec.title)) return true;
      if (computeTitleSimilarity(step.paperTitle, spec.title) >= 0.85) return true;
    }
    return false;
  };

  let mutated = false;
  const nextSteps = payload.steps.map((step) => {
    if (step.isTargetPaper || step.ownership !== "missing") return step;

    // Prefer committed matches over pending matches
    for (const prop of importProposals) {
      if (prop.status !== "committed") continue;
      for (const spec of prop.paperImports ?? []) {
        if (!spec.importedItemKey) continue;
        if (matchesImportSpec(step, spec)) {
          newlyImportedStepIds.add(step.id);
          mutated = true;
          return {
            ...step,
            ownership: "in_library" as const,
            itemKey: spec.importedItemKey,
            libraryID: prop.libraryID ?? payload.targetLibraryID,
            attachmentKey: spec.importedAttachmentKey,
            hasPdf: Boolean(spec.importedAttachmentKey || spec.pdfImportStatus === "attached"),
          };
        }
      }
    }

    for (const prop of importProposals) {
      if (prop.status !== "pending" && prop.status !== "applying") continue;
      for (const spec of prop.paperImports ?? []) {
        if (matchesImportSpec(step, spec)) {
          pendingStepIds.add(step.id);
          break;
        }
      }
    }

    return step;
  });

  if (!mutated) {
    return { livePayload: payload, pendingStepIds, newlyImportedStepIds };
  }

  const prereqs = nextSteps.filter((s) => !s.isTargetPaper);
  const missing = prereqs.filter((s) => s.ownership === "missing");
  return {
    livePayload: {
      ...payload,
      steps: nextSteps,
      inLibraryCount: prereqs.filter((s) => s.ownership === "in_library").length,
      missingCount: missing.length,
      missingOaCount: missing.filter((s) => Boolean(s.openAccessPdfUrl)).length,
      conceptOnlyCount: prereqs.filter((s) => s.ownership === "concept_only").length,
    },
    pendingStepIds,
    newlyImportedStepIds,
  };
}
