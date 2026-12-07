/**
 * Core Pure-TS Engine for Epic 40 — Preprint -> Published Venue Upgrade Detector
 * (`/upgrade-preprints`) & Smart Reading Queue (`/reading-queue`)
 * (`FR-40.1`, `FR-40.2`, `FR-40.3`).
 *
 * Zero Zotero, DOM, or Node built-in dependencies so every matching, privacy-eligibility,
 * duplicate detection, reading-time, and multi-signal ranking algorithm is deterministically
 * unit-tested under Vitest.
 */

import { cosineSimilarity, normalizeVector } from "./semanticIndex";
import type {
  PreprintDuplicateLibraryMatch,
  PreprintFieldDiff,
  PreprintServerKind,
  PreprintUpgradeItemResult,
  PreprintUpgradeMatchStatus,
  PreprintUpgradePayload,
  ReadingEffortTier,
  ReadingQueueItem,
  ReadingQueuePayload,
} from "./types";

export const MAX_PREPRINT_UPGRADE_ITEMS = 50;
export const MAX_READING_QUEUE_ITEMS = 60;
export const STRICT_TITLE_SIMILARITY_THRESHOLD = 0.9;

// ── Shared Text & Author Normalization ──────────────────────────────────────

const STOP_WORDS = new Set([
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
  "at",
  "as",
  "is",
  "are",
  "using",
  "based",
  "towards",
  "toward",
]);

function stripDiacritics(raw: string): string {
  return (raw ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

export function normalizeTitleForMatch(raw: string): string {
  return stripDiacritics(raw)
    .toLowerCase()
    .replace(/\$[^$]*\$/g, (m) => m.replace(/[${}\\_^]/g, " "))
    .replace(/&amp;|&/g, " and ")
    .replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function charTrigrams(str: string): Set<string> {
  const padded = `  ${str}  `;
  const grams = new Set<string>();
  for (let i = 0; i <= padded.length - 3; i++) {
    grams.add(padded.slice(i, i + 3));
  }
  return grams;
}

/**
 * Deterministic title similarity in [0, 1] combining character trigram Dice coefficient
 * and token Jaccard similarity so minor punctuation/colon/hyphen differences score >= 0.90
 * while loosely related titles stay well below 0.90.
 */
export function computeTitleSimilarity(titleA: string, titleB: string): number {
  const a = normalizeTitleForMatch(titleA);
  const b = normalizeTitleForMatch(titleB);
  if (!a || !b) return 0;
  if (a === b) return 1.0;

  const gramsA = charTrigrams(a);
  const gramsB = charTrigrams(b);
  let gramInter = 0;
  for (const g of gramsA) {
    if (gramsB.has(g)) gramInter += 1;
  }
  const dice = (2 * gramInter) / Math.max(1, gramsA.size + gramsB.size);

  const tokA = new Set(a.split(" ").filter(Boolean));
  const tokB = new Set(b.split(" ").filter(Boolean));
  let tokInter = 0;
  for (const t of tokA) {
    if (tokB.has(t)) tokInter += 1;
  }
  const unionSize = tokA.size + tokB.size - tokInter;
  const jaccard = unionSize > 0 ? tokInter / unionSize : 0;

  return Number((dice * 0.65 + jaccard * 0.35).toFixed(4));
}

export function extractSurnameFromAuthor(raw: string): string {
  const cleaned = stripDiacritics(raw)
    .replace(/\(.*?\)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  // Handle "Last, First" format
  if (cleaned.includes(",")) {
    const firstPart = cleaned.split(",")[0]!.trim();
    return firstPart.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff-]+/g, "");
  }
  const parts = cleaned.split(/\s+/).filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  return last.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff-]+/g, "");
}

export function extractAuthorSurnames(authors: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of authors) {
    const s = extractSurnameFromAuthor(a);
    if (!s || s.length < 2 || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

/**
 * Computes author surname overlap ratio against the smaller author list and checks whether
 * the first author matches. Prevents false-positive venue matches by different authors.
 */
export function computeAuthorOverlap(
  localAuthors: readonly string[],
  candidateAuthors: readonly string[],
): { ratio: number; matchedCount: number; firstAuthorMatch: boolean; valid: boolean } {
  const a = extractAuthorSurnames(localAuthors);
  const b = extractAuthorSurnames(candidateAuthors);
  if (a.length === 0 || b.length === 0) {
    return { ratio: 0, matchedCount: 0, firstAuthorMatch: false, valid: false };
  }
  const setB = new Set(b);
  let matched = 0;
  for (const surname of a) {
    if (setB.has(surname)) matched += 1;
  }
  const denom = Math.min(a.length, b.length);
  const ratio = Number((matched / Math.max(1, denom)).toFixed(4));
  const firstAuthorMatch = a[0] === b[0] || setB.has(a[0]!);
  const valid =
    matched >= 1 &&
    (denom === 1 ? matched === 1 : firstAuthorMatch || ratio >= 0.5);
  return { ratio, matchedCount: matched, firstAuthorMatch, valid };
}

export function extractFourDigitYearHygiene(raw?: string): number | null {
  if (!raw) return null;
  const m = String(raw).match(/\b(19\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

export function normalizeDoi(raw?: string): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .trim()
    .toLowerCase();
}

export function extractArxivId(input: {
  doi?: string;
  url?: string;
  extra?: string;
  archiveLocation?: string;
  publicationTitle?: string;
}): string | undefined {
  const sources = [
    input.doi ?? "",
    input.url ?? "",
    input.extra ?? "",
    input.archiveLocation ?? "",
    input.publicationTitle ?? "",
  ].join("\n");

  const newStyle =
    sources.match(/arxiv(?:\.org\/(?:abs|pdf)\/|\s*:\s*|\/)(\d{4}\.\d{4,5})(?:v\d+)?/i) ??
    sources.match(/10\.48550\/arxiv\.(\d{4}\.\d{4,5})(?:v\d+)?/i);
  if (newStyle?.[1]) return newStyle[1];

  const oldStyle = sources.match(
    /arxiv(?:\.org\/(?:abs|pdf)\/|\s*:\s*|\/)([a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?/i,
  );
  if (oldStyle?.[1]) return oldStyle[1];

  return undefined;
}

// ── FR-40.1: Preprint Detection & Eligibility Gate (incl. FR-40.3 Privacy) ──

export interface HygieneItemSnapshot {
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  itemType: string;
  title: string;
  authors: string[];
  authorsYear: string;
  year?: string;
  doi?: string;
  url?: string;
  venue?: string;
  archive?: string;
  archiveLocation?: string;
  extra?: string;
  pages?: string;
  volume?: string;
  issue?: string;
  publisher?: string;
  abstractNote?: string;
  tags?: string[];
  isPrivacyProtected?: boolean;
  attachmentCount?: number;
  annotationCount?: number;
}

export interface DetectedPreprintInfo {
  isPreprint: boolean;
  server?: PreprintServerKind;
  badge?: string;
  arxivId?: string;
  hasPublicIdentifier: boolean;
}

const PREPRINT_VENUE_PATTERNS: ReadonlyArray<{
  re: RegExp;
  server: PreprintServerKind;
  label: string;
}> = [
  { re: /\b(?:arxiv|corr)\b/i, server: "arxiv", label: "arXiv" },
  { re: /\bbiorxiv\b/i, server: "biorxiv", label: "bioRxiv" },
  { re: /\bmedrxiv\b/i, server: "medrxiv", label: "medRxiv" },
  { re: /\bssrn\b/i, server: "ssrn", label: "SSRN" },
  { re: /\bchemrxiv\b/i, server: "chemrxiv", label: "ChemRxiv" },
  { re: /\bresearch\s*square\b/i, server: "research_square", label: "Research Square" },
  { re: /\bosf\s*preprints?\b/i, server: "osf", label: "OSF Preprints" },
  { re: /\bopenreview\b/i, server: "openreview", label: "OpenReview" },
  { re: /\b(?:preprint|working\s+paper|techrxiv|psyarxiv|socarxiv|eartharxiv|engrxiv)\b/i, server: "generic_preprint", label: "Preprint" },
];

export function isPreprintDoi(doi?: string): boolean {
  const cleanDoi = normalizeDoi(doi);
  if (!cleanDoi) return false;
  return (
    cleanDoi.startsWith("10.48550/arxiv.") ||
    cleanDoi.startsWith("10.1101/") ||
    cleanDoi.startsWith("10.2139/ssrn.") ||
    cleanDoi.startsWith("10.26434/chemrxiv") ||
    cleanDoi.startsWith("10.21203/rs.3.rs-")
  );
}

export function isPreprintVenueName(venue?: string): boolean {
  const trimmed = (venue ?? "").trim();
  if (!trimmed) return false;
  return PREPRINT_VENUE_PATTERNS.some((p) => p.re.test(trimmed));
}

export function isPreprintArchiveUrl(url?: string): boolean {
  const lower = (url ?? "").trim().toLowerCase();
  if (!lower) return false;
  return /\b(?:arxiv\.org|biorxiv\.org|medrxiv\.org|ssrn\.com|chemrxiv\.org|researchsquare\.com|osf\.io\/preprints|psyarxiv\.com|techrxiv\.org|eartharxiv\.org|socarxiv\.org|engrxiv\.org)\b/.test(
    lower,
  );
}

const SMALL_VENUE_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to", "via", "with"]);

/**
 * Normalizes all-lowercase venue strings returned by some registries (e.g. OpenAlex's
 * `"neural information processing systems"`) into clean publication-ready Title Case.
 */
export function normalizePublishedVenueName(raw: string): string {
  const trimmed = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  // Only title-case when the entire string has lowercase letters and zero uppercase letters
  if (/[a-z]/.test(trimmed) && !/[A-Z]/.test(trimmed)) {
    return trimmed
      .split(" ")
      .map((w, idx) =>
        idx > 0 && SMALL_VENUE_WORDS.has(w)
          ? w
          : w.charAt(0).toUpperCase() + w.slice(1),
      )
      .join(" ");
  }
  return trimmed;
}

export function isVenuePreprintServer(venue?: string, doi?: string, url?: string): boolean {
  if (isPreprintDoi(doi)) {
    return true;
  }
  const combined = `${venue ?? ""} ${url ?? ""}`;
  return PREPRINT_VENUE_PATTERNS.some((p) => p.re.test(combined));
}

export function detectPreprintInfo(item: HygieneItemSnapshot): DetectedPreprintInfo {
  const arxivId = extractArxivId({
    doi: item.doi,
    url: item.url,
    extra: item.extra,
    archiveLocation: item.archiveLocation,
    publicationTitle: item.venue,
  });
  const cleanDoi = normalizeDoi(item.doi);
  const urlLower = (item.url ?? "").toLowerCase();
  const venueAndArchive = `${item.venue ?? ""} ${item.archive ?? ""} ${item.archiveLocation ?? ""} ${item.extra ?? ""}`;
  const itemTypeLower = (item.itemType ?? "").toLowerCase();

  const hasPublicIdentifier = Boolean(
    arxivId ||
      cleanDoi ||
      /^https?:\/\/[^\s]+/i.test((item.url ?? "").trim()) ||
      Boolean(item.archive?.trim() && item.archiveLocation?.trim()),
  );

  // If item ALREADY has a real non-preprint published venue on a non-preprint itemType
  // (including DOI-less ML conferences like ICLR / NeurIPS / ICML that preserve `arXiv:` in `extra`),
  // treat as already published.
  const hasRealPublishedVenue =
    Boolean(item.venue?.trim()) &&
    !isPreprintVenueName(item.venue) &&
    itemTypeLower !== "preprint" &&
    itemTypeLower !== "manuscript";
  if (hasRealPublishedVenue) {
    return { isPreprint: false, arxivId, hasPublicIdentifier };
  }

  if (arxivId || cleanDoi.startsWith("10.48550/arxiv.") || urlLower.includes("arxiv.org")) {
    return {
      isPreprint: true,
      server: "arxiv",
      badge: arxivId ? `arXiv:${arxivId}` : "arXiv",
      arxivId,
      hasPublicIdentifier: true,
    };
  }
  if (cleanDoi.startsWith("10.1101/") || urlLower.includes("biorxiv.org") || /\bbiorxiv\b/i.test(venueAndArchive)) {
    const isMed = urlLower.includes("medrxiv.org") || /\bmedrxiv\b/i.test(venueAndArchive);
    return {
      isPreprint: true,
      server: isMed ? "medrxiv" : "biorxiv",
      badge: isMed ? "medRxiv" : "bioRxiv",
      hasPublicIdentifier: true,
    };
  }
  if (cleanDoi.startsWith("10.2139/ssrn.") || urlLower.includes("ssrn.com") || /\bssrn\b/i.test(venueAndArchive)) {
    return {
      isPreprint: true,
      server: "ssrn",
      badge: "SSRN",
      hasPublicIdentifier,
    };
  }
  if (cleanDoi.startsWith("10.26434/chemrxiv") || /\bchemrxiv\b/i.test(venueAndArchive)) {
    return {
      isPreprint: true,
      server: "chemrxiv",
      badge: "ChemRxiv",
      hasPublicIdentifier: true,
    };
  }
  if (cleanDoi.startsWith("10.21203/rs.3.rs-") || /\bresearch\s*square\b/i.test(venueAndArchive)) {
    return {
      isPreprint: true,
      server: "research_square",
      badge: "Research Square",
      hasPublicIdentifier: true,
    };
  }

  for (const pat of PREPRINT_VENUE_PATTERNS) {
    if (pat.re.test(venueAndArchive) || pat.re.test(urlLower)) {
      return {
        isPreprint: true,
        server: pat.server,
        badge: pat.label,
        hasPublicIdentifier,
      };
    }
  }

  if (itemTypeLower === "preprint") {
    return {
      isPreprint: true,
      server: "generic_preprint",
      badge: item.archive?.trim() || "Preprint",
      hasPublicIdentifier,
    };
  }

  // Manuscripts or items with no venue & no DOI
  if (itemTypeLower === "manuscript" || (!item.venue?.trim() && !cleanDoi)) {
    return {
      isPreprint: false,
      hasPublicIdentifier,
    };
  }

  return { isPreprint: false, hasPublicIdentifier };
}

export type PreprintLookupEligibility =
  | { eligible: true; info: DetectedPreprintInfo }
  | {
      eligible: false;
      status: "excluded_protected" | "excluded_unpublished_draft" | "already_published";
      reason: string;
      info: DetectedPreprintInfo;
    };

/**
 * FR-40.3 Fail-Closed Eligibility Gate:
 * 1. Strictly excludes Privacy-Guardrail-protected items BEFORE any external API call.
 * 2. Strictly excludes unpublished drafts / manuscripts without public identifiers (no DOI,
 *    no arXiv ID, no public preprint URL/repository) so private work-in-progress titles never
 *    leak to Crossref, OpenAlex, or Semantic Scholar.
 */
export function classifyPreprintLookupEligibility(
  item: HygieneItemSnapshot,
): PreprintLookupEligibility {
  const info = detectPreprintInfo(item);
  if (item.isPrivacyProtected) {
    return {
      eligible: false,
      status: "excluded_protected",
      reason: "Protected by Local-Only Privacy Guardrail (skipped before external lookup).",
      info,
    };
  }

  const itemTypeLower = (item.itemType ?? "").toLowerCase();
  const hasDraftTag = (item.tags ?? []).some((t) =>
    /^(?:draft|unpublished|manuscript|wip|confidential|private|internal)$/i.test(t.trim()),
  );

  if (hasDraftTag && !info.hasPublicIdentifier) {
    return {
      eligible: false,
      status: "excluded_unpublished_draft",
      reason: "Unpublished draft without public identifier (never transmitted externally).",
      info,
    };
  }

  if (!info.hasPublicIdentifier) {
    if (
      itemTypeLower === "preprint" ||
      itemTypeLower === "manuscript" ||
      (!item.venue?.trim() && !item.doi?.trim())
    ) {
      return {
        eligible: false,
        status: "excluded_unpublished_draft",
        reason: "No public preprint ID, DOI, or URL — treated as private/unpublished draft.",
        info,
      };
    }
  }

  if (!info.isPreprint) {
    return {
      eligible: false,
      status: "already_published",
      reason: item.venue?.trim()
        ? `Already carries published venue (${item.venue.trim()}).`
        : "Not identified as a preprint.",
      info,
    };
  }

  return { eligible: true, info };
}

// ── Strict Published Venue Matching & Non-Destructive Diffs ─────────────────

export interface PublishedVenueCandidate {
  source: "crossref" | "openalex" | "semantic_scholar" | "arxiv";
  title: string;
  authors: string[];
  venue: string;
  itemType: "conferencePaper" | "journalArticle";
  year?: string;
  doi?: string;
  pages?: string;
  volume?: string;
  issue?: string;
  publisher?: string;
  url?: string;
  oaPdfUrl?: string;
  /** True when the registry explicitly linked this published DOI via is-preprint-of / arXiv ID */
  explicitPreprintLink?: boolean;
}

export interface VerifiedVenueMatch {
  candidate: PublishedVenueCandidate;
  titleSimilarity: number;
  authorOverlap: number;
  score: number;
}

export function verifyPublishedVenueCandidate(
  local: HygieneItemSnapshot,
  candidate: PublishedVenueCandidate,
  currentYear = new Date().getFullYear(),
): VerifiedVenueMatch | null {
  const venueClean = normalizePublishedVenueName(candidate.venue ?? "");
  if (!venueClean || venueClean.length < 2) return null;

  // Never "upgrade" a preprint to another preprint server (e.g. CoRR, arXiv, bioRxiv, OpenReview, SSRN).
  if (isPreprintVenueName(venueClean)) {
    return null;
  }

  // Published ML conferences (ICLR, NeurIPS, ICML, CoRL, COLM) often do not mint Crossref DOIs,
  // so OpenAlex & Semantic Scholar retain the work's arXiv DOI (10.48550/arxiv.*) alongside a real
  // published conference location. Strip preprint DOIs & preprint archive URLs rather than rejecting
  // the valid peer-reviewed venue match.
  const rawCandDoi = normalizeDoi(candidate.doi);
  const publishedDoi = rawCandDoi && !isPreprintDoi(rawCandDoi) ? rawCandDoi : undefined;
  const rawUrl = (candidate.url ?? "").trim();
  const publishedUrl = rawUrl && !isPreprintArchiveUrl(rawUrl) ? rawUrl : undefined;
  const rawOaPdf = (candidate.oaPdfUrl ?? "").trim();
  const publishedOaPdf = rawOaPdf && !isPreprintArchiveUrl(rawOaPdf) ? rawOaPdf : undefined;

  // 1. Strict Title Similarity >= 0.90 (FR-40.1)
  const titleSimilarity = computeTitleSimilarity(local.title, candidate.title);
  if (titleSimilarity < STRICT_TITLE_SIMILARITY_THRESHOLD) {
    return null;
  }

  // 2. Strict Author Surname Overlap (FR-40.1)
  // Allow an empty local author list ONLY when the registry matched via explicit preprint ID link + near-exact title (>= 0.96)
  const authorCheck = computeAuthorOverlap(local.authors, candidate.authors);
  const allowMissingLocalAuthors =
    local.authors.length === 0 && Boolean(candidate.explicitPreprintLink) && titleSimilarity >= 0.96;
  if (!authorCheck.valid && !allowMissingLocalAuthors) {
    return null;
  }

  // 3. Year Sanity Check (published venue cannot predate preprint by > 1 year or be far future)
  const localYr = extractFourDigitYearHygiene(local.year);
  const candYr = extractFourDigitYearHygiene(candidate.year);
  if (candYr !== null) {
    if (candYr > currentYear + 1 || candYr < 1950) return null;
    if (localYr !== null && candYr < localYr - 1) return null;
  }

  let score = titleSimilarity * 55 + authorCheck.ratio * 25;
  if (publishedDoi) score += 12;
  if (candidate.explicitPreprintLink) score += 8;
  if (publishedOaPdf) score += 3;
  if (candidate.pages) score += 2;
  if (candidate.source === "crossref") score += 2;
  if (candidate.source === "arxiv") score -= 2; // Prefer full registry records over bare journal_ref when both exist

  return {
    candidate: {
      ...candidate,
      venue: venueClean,
      doi: publishedDoi,
      url: publishedUrl,
      oaPdfUrl: publishedOaPdf,
    },
    titleSimilarity,
    authorOverlap: authorCheck.ratio,
    score: Number(score.toFixed(2)),
  };
}

export function pickBestPublishedCandidate(
  local: HygieneItemSnapshot,
  candidates: readonly PublishedVenueCandidate[],
  currentYear = new Date().getFullYear(),
): VerifiedVenueMatch | null {
  let best: VerifiedVenueMatch | null = null;
  for (const cand of candidates) {
    const verified = verifyPublishedVenueCandidate(local, cand, currentYear);
    if (!verified) continue;
    if (!best || verified.score > best.score) {
      best = verified;
    }
  }
  return best;
}

/**
 * Builds non-destructive Zotero metadata diffs for upgrading a preprint item in place.
 * Preserves existing arXiv ID provenance inside `extra` so Better BibTeX & history stay intact.
 */
export function buildPreprintUpgradeDiff(
  local: HygieneItemSnapshot,
  match: VerifiedVenueMatch,
  arxivId?: string,
): {
  itemType: "conferencePaper" | "journalArticle";
  proposedFields: Record<string, string>;
  fieldDiffs: PreprintFieldDiff[];
} {
  const c = match.candidate;
  const targetType = c.itemType;
  const proposedFields: Record<string, string> = {};
  const fieldDiffs: PreprintFieldDiff[] = [];

  if (local.itemType.toLowerCase() !== targetType.toLowerCase()) {
    fieldDiffs.push({
      field: "itemType",
      label: "Item Type",
      before: local.itemType || "preprint",
      after: targetType,
    });
  }

  const venueField = targetType === "conferencePaper" ? "proceedingsTitle" : "publicationTitle";
  const venueLabel = targetType === "conferencePaper" ? "Proceedings" : "Journal / Venue";
  const curVenue = (local.venue ?? "").trim();
  if (c.venue && curVenue.toLowerCase() !== c.venue.toLowerCase()) {
    proposedFields[venueField] = c.venue;
    fieldDiffs.push({
      field: venueField,
      label: venueLabel,
      before: curVenue || "—",
      after: c.venue,
    });
  }

  if (c.doi) {
    const curDoi = (local.doi ?? "").trim();
    if (normalizeDoi(curDoi) !== normalizeDoi(c.doi)) {
      proposedFields.DOI = c.doi;
      fieldDiffs.push({
        field: "DOI",
        label: "DOI",
        before: curDoi || "—",
        after: c.doi,
      });
    }
  }

  if (c.year) {
    const curYear = (local.year ?? "").trim();
    const curYrNum = extractFourDigitYearHygiene(curYear);
    const nextYrNum = extractFourDigitYearHygiene(c.year);
    if (nextYrNum !== null && curYrNum !== nextYrNum) {
      proposedFields.date = c.year;
      fieldDiffs.push({
        field: "date",
        label: "Date",
        before: curYear || "—",
        after: c.year,
      });
    }
  }

  if (c.pages && !(local.pages ?? "").trim()) {
    proposedFields.pages = c.pages;
    fieldDiffs.push({ field: "pages", label: "Pages", before: "—", after: c.pages });
  }
  if (targetType === "journalArticle" && c.volume && !(local.volume ?? "").trim()) {
    proposedFields.volume = c.volume;
    fieldDiffs.push({ field: "volume", label: "Volume", before: "—", after: c.volume });
  }
  if (targetType === "journalArticle" && c.issue && !(local.issue ?? "").trim()) {
    proposedFields.issue = c.issue;
    fieldDiffs.push({ field: "issue", label: "Issue", before: "—", after: c.issue });
  }
  if (c.publisher && !(local.publisher ?? "").trim()) {
    proposedFields.publisher = c.publisher;
    fieldDiffs.push({ field: "publisher", label: "Publisher", before: "—", after: c.publisher });
  }

  // Upgrade URL when the published venue provides a canonical proceedings/journal URL
  // and the local item currently has no URL or points to a preprint archive (e.g. arxiv.org)
  if (c.url && !isPreprintArchiveUrl(c.url)) {
    const curUrl = (local.url ?? "").trim();
    if ((!curUrl || isPreprintArchiveUrl(curUrl)) && curUrl !== c.url) {
      proposedFields.url = c.url;
      fieldDiffs.push({
        field: "url",
        label: "URL",
        before: curUrl || "—",
        after: c.url,
      });
    }
  }

  // Preserve arXiv provenance in `extra` if not already present (never drops existing extra lines!)
  if (arxivId) {
    const curExtra = (local.extra ?? "").trim();
    if (!new RegExp(`arxiv\\s*:\\s*${arxivId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(curExtra)) {
      const nextExtra = curExtra ? `${curExtra}\narXiv: ${arxivId}` : `arXiv: ${arxivId}`;
      proposedFields.extra = nextExtra;
      fieldDiffs.push({
        field: "extra",
        label: "Extra (arXiv Provenance)",
        before: curExtra ? "(preserved)" : "—",
        after: `arXiv: ${arxivId}`,
      });
    }
  }

  return { itemType: targetType, proposedFields, fieldDiffs };
}

/**
 * Flags when the matched published version ALREADY exists as a separate item in the same
 * Zotero library so the researcher avoids creating duplicate metadata or losing PDF highlights.
 */
export function findDuplicatePublishedLibraryItem(
  preprintItemKey: string,
  match: VerifiedVenueMatch,
  libraryItems: readonly HygieneItemSnapshot[],
): PreprintDuplicateLibraryMatch | undefined {
  const targetDoi = normalizeDoi(match.candidate.doi);
  for (const other of libraryItems) {
    if (!other.itemKey || other.itemKey === preprintItemKey) continue;
    const otherDoi = normalizeDoi(other.doi);
    const otherIsPreprint = detectPreprintInfo(other).isPreprint;
    if (otherIsPreprint) continue;

    const doiHit = Boolean(targetDoi && otherDoi && targetDoi === otherDoi);
    const titleHit =
      !doiHit &&
      Boolean(other.venue?.trim()) &&
      !isVenuePreprintServer(other.venue, other.doi, other.url) &&
      computeTitleSimilarity(other.title, match.candidate.title) >= 0.92;

    if (doiHit || titleHit) {
      return {
        itemKey: other.itemKey,
        libraryID: other.libraryID,
        title: other.title,
        venue: other.venue,
        year: other.year,
        attachmentCount: other.attachmentCount ?? 0,
        annotationCount: other.annotationCount ?? 0,
      };
    }
  }
  return undefined;
}

// ── FR-40.2: Smart Reading Queue ("What Should I Read Next?") ───────────────

export interface ReadingQueueCandidateInput {
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  title: string;
  authors: string[];
  authorsYear: string;
  year?: string;
  venue?: string;
  abstractNote?: string;
  tags?: string[];
  annotationCount: number;
  hasPdf: boolean;
  pageCount?: number;
  extractedWordCount?: number;
  tier1Vector?: number[];
  citationCount?: number;
  hasBrief: boolean;
  briefOneLiner?: string;
  isPrivacyProtected?: boolean;
  /** Number of other papers in the same collection that share references/citations or high keyword overlap */
  inCollectionCitationLinks?: number;
}

const READ_STATUS_TAGS = new Set([
  "read",
  "done",
  "finished",
  "reviewed",
  "completed",
  "已读",
  "已讀",
  "読了",
  "읽음",
]);

/**
 * Estimates skim & deep-read durations from local PDF page and word counts (zero LLM).
 * Academic skim speed ~700 wpm (abstract + figures + intro/conclusion ~45% of text);
 * deep analytical reading ~220 wpm.
 */
export function estimateReadingTimeFromPdfStats(input: {
  pageCount?: number;
  extractedWordCount?: number;
}): {
  pageCount?: number;
  estimatedWords: number;
  skimMinutes: number;
  deepReadMinutes: number;
  effortTier: ReadingEffortTier;
} {
  const pages =
    typeof input.pageCount === "number" && input.pageCount > 0
      ? Math.round(input.pageCount)
      : undefined;
  const words =
    typeof input.extractedWordCount === "number" && input.extractedWordCount > 200
      ? Math.round(input.extractedWordCount)
      : pages
        ? Math.round(pages * 560)
        : 4500;

  const skimMinutes = Math.max(3, Math.min(35, Math.round((words * 0.42) / 520)));
  const deepReadMinutes = Math.max(
    skimMinutes + 4,
    Math.min(180, Math.round(words / 215)),
  );
  const effortTier: ReadingEffortTier =
    skimMinutes <= 8 && deepReadMinutes <= 24
      ? "quick"
      : deepReadMinutes <= 48
        ? "moderate"
        : "deep";

  return {
    pageCount: pages,
    estimatedWords: words,
    skimMinutes,
    deepReadMinutes,
    effortTier,
  };
}

function tokenizeLexical(raw: string): string[] {
  return normalizeTitleForMatch(raw)
    .split(" ")
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function computeLexicalTfVector(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const tok of tokenizeLexical(text)) {
    counts.set(tok, (counts.get(tok) ?? 0) + 1);
  }
  return counts;
}

function computeLexicalCosine(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of a) {
    normA += v * v;
    const bv = b.get(k);
    if (bv) dot += v * bv;
  }
  for (const v of b.values()) normB += v * v;
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Computes an L2-normalized semantic centroid from Tier 1 vectors, weighting already-read /
 * annotated papers slightly higher (1.5x) so unread items aligned with your active reading
 * focus float to the top.
 */
export function computeWeightedSemanticCentroid(
  entries: ReadonlyArray<{ vector: number[]; weight: number }>,
): number[] | null {
  if (entries.length === 0) return null;
  const dim = entries[0]!.vector.length;
  if (dim === 0) return null;
  const acc = new Array<number>(dim).fill(0);
  let validCount = 0;
  for (const entry of entries) {
    if (entry.vector.length !== dim) continue;
    validCount += 1;
    for (let i = 0; i < dim; i++) {
      acc[i] = acc[i]! + entry.vector[i]! * entry.weight;
    }
  }
  if (validCount === 0) return null;
  return normalizeVector(acc);
}

/**
 * Transparent Local Multi-Signal Reading Queue Ranker (`FR-40.2`):
 * - Semantic Centroid Relevance (0–38 pts): Tier 1 Semantic Centroid (or local TF-IDF fallback)
 * - Unread / Un-Annotated Priority (0–22 pts): prioritizes unread 0-annotation items cleanly
 * - Citation Centrality & Velocity (0–24 pts): local collection centrality + OpenAlex velocity
 * - Recency & Readability Fit (0–16 pts): fresh papers & accessible skim time
 */
export function rankSmartReadingQueue(params: {
  id: string;
  scopeLabel: string;
  libraryID?: number;
  candidates: readonly ReadingQueueCandidateInput[];
  now?: number;
  currentYear?: number;
}): ReadingQueuePayload {
  const now = params.now ?? Date.now();
  const currentYear = params.currentYear ?? new Date(now).getFullYear();
  const items = params.candidates.slice(0, MAX_READING_QUEUE_ITEMS);

  const isItemUnread = (c: ReadingQueueCandidateInput): boolean => {
    const hasReadTag = (c.tags ?? []).some((t) => READ_STATUS_TAGS.has(t.trim().toLowerCase()));
    return c.annotationCount === 0 && !hasReadTag;
  };

  // 1. Build Tier 1 Semantic Centroid if >= 2 vectors exist; else lexical centroid fallback
  const vecEntries = items
    .filter((c) => Array.isArray(c.tier1Vector) && c.tier1Vector.length > 0)
    .map((c) => ({
      vector: c.tier1Vector!,
      weight: isItemUnread(c) ? 1.0 : 1.5,
    }));
  const tier1Centroid = vecEntries.length >= 2 ? computeWeightedSemanticCentroid(vecEntries) : null;
  const usedTier1Centroid = Boolean(tier1Centroid);

  // Build lexical centroid fallback (always available 100% locally)
  const docLexVectors = new Map<string, Map<string, number>>();
  const lexicalCentroid = new Map<string, number>();
  for (const c of items) {
    const text = `${c.title} ${c.title} ${c.abstractNote ?? ""} ${(c.tags ?? []).join(" ")}`;
    const vec = computeLexicalTfVector(text);
    docLexVectors.set(c.itemKey, vec);
    const w = isItemUnread(c) ? 1.0 : 1.5;
    for (const [tok, freq] of vec) {
      lexicalCentroid.set(tok, (lexicalCentroid.get(tok) ?? 0) + freq * w);
    }
  }

  // Compute local lexical centrality (average pairwise similarity to rest of collection)
  const usedCitationVelocity = items.some(
    (c) => typeof c.citationCount === "number" && c.citationCount > 0,
  );

  const scored: ReadingQueueItem[] = items.map((c) => {
    const unread = isItemUnread(c);
    const timeEst = estimateReadingTimeFromPdfStats({
      pageCount: c.pageCount,
      extractedWordCount: c.extractedWordCount,
    });

    // Signal 1: Semantic / Lexical Centroid Fit (0–38)
    let rawSim: number;
    let semanticPts: number;
    if (tier1Centroid && c.tier1Vector && c.tier1Vector.length === tier1Centroid.length) {
      rawSim = Math.max(0, cosineSimilarity(c.tier1Vector, tier1Centroid));
      // Academic embeddings typically cluster around 0.25–0.85
      const scaled = Math.min(1, Math.max(0, (rawSim - 0.18) / 0.65));
      rawSim = Number(rawSim.toFixed(3));
      semanticPts = Math.round(scaled * 38);
    } else {
      const lexVec = docLexVectors.get(c.itemKey) ?? new Map<string, number>();
      rawSim = Number(computeLexicalCosine(lexVec, lexicalCentroid).toFixed(3));
      const scaled = Math.min(1, Math.max(0, rawSim / 0.55));
      semanticPts = Math.round(scaled * 34);
    }

    // Signal 2: Unread & Un-Annotated Priority (0–22)
    const unreadPts = unread ? 22 : c.annotationCount <= 2 ? 10 : 2;

    // Signal 3: Citation Centrality & OpenAlex Citation Velocity (0–24)
    const yr = extractFourDigitYearHygiene(c.year);
    const ageYears = yr !== null ? Math.max(0.5, currentYear - yr + 0.5) : 2;
    const citationsPerYear =
      typeof c.citationCount === "number" && c.citationCount >= 0
        ? Number((c.citationCount / ageYears).toFixed(1))
        : undefined;
    const velocityPts =
      citationsPerYear !== undefined && citationsPerYear > 0
        ? Math.min(16, Math.round(Math.log10(citationsPerYear + 1) * 8.2))
        : 0;
    const localLinks = c.inCollectionCitationLinks ?? 0;
    const centralityPts = Math.min(
      8,
      localLinks > 0 ? Math.round(Math.min(8, localLinks * 2.5)) : Math.round(rawSim * 6),
    );
    const citationPts = Math.min(24, velocityPts + centralityPts);

    // Signal 4: Recency & Quick-Win Readability (0–16)
    let recencyPts = 4;
    if (yr !== null) {
      const age = currentYear - yr;
      if (age <= 0) recencyPts = 12;
      else if (age === 1) recencyPts = 10;
      else if (age === 2) recencyPts = 8;
      else if (age <= 4) recencyPts = 6;
      else recencyPts = 3;
    }
    const quickBonus = timeEst.effortTier === "quick" ? 4 : timeEst.effortTier === "moderate" ? 2 : 0;
    const recencyTotal = Math.min(16, recencyPts + quickBonus);

    const totalScore = Math.max(1, Math.min(100, semanticPts + unreadPts + citationPts + recencyTotal));

    // Explainable Reason Chips
    const reasons: string[] = [];
    if (unread) {
      reasons.push("Unread · 0 highlights");
    } else if (c.annotationCount > 0) {
      reasons.push(`${c.annotationCount} annotations`);
    }
    if (usedTier1Centroid && rawSim >= 0.45) {
      reasons.push(`Strong semantic centroid fit (${rawSim.toFixed(2)})`);
    } else if (!usedTier1Centroid && semanticPts >= 22) {
      reasons.push("Core collection topic match");
    }
    if (localLinks >= 1) {
      reasons.push(
        localLinks === 1
          ? "1 citation link in collection"
          : `${localLinks} citation links in collection`,
      );
    }
    if (citationsPerYear !== undefined && citationsPerYear >= 10) {
      reasons.push(`${Math.round(citationsPerYear)} cites/yr`);
    } else if (typeof c.citationCount === "number" && c.citationCount >= 20) {
      reasons.push(`${c.citationCount} citations`);
    }
    if (yr !== null && currentYear - yr <= 1) {
      reasons.push(`Recent (${yr})`);
    }
    if (timeEst.effortTier === "quick") {
      reasons.push(`Quick skim (~${timeEst.skimMinutes}m)`);
    }

    return {
      itemKey: c.itemKey,
      attachmentKey: c.attachmentKey,
      libraryID: c.libraryID,
      title: c.title,
      authorsYear: c.authorsYear,
      year: c.year,
      venue: c.venue,
      rank: 0,
      score: totalScore,
      signals: {
        semantic: semanticPts,
        unread: unreadPts,
        citation: citationPts,
        recency: recencyTotal,
      },
      semanticSimilarity: rawSim > 0 ? rawSim : undefined,
      isUnread: unread,
      annotationCount: c.annotationCount,
      hasPdf: c.hasPdf,
      pageCount: timeEst.pageCount,
      estimatedWords: timeEst.estimatedWords,
      skimMinutes: timeEst.skimMinutes,
      deepReadMinutes: timeEst.deepReadMinutes,
      effortTier: timeEst.effortTier,
      citationCount: c.citationCount,
      citationsPerYear,
      inCollectionCentrality: localLinks > 0 ? localLinks : undefined,
      hasBrief: c.hasBrief,
      briefOneLiner: c.briefOneLiner,
      ...(c.isPrivacyProtected ? { isPrivacyProtected: true } : {}),
      reasons: reasons.slice(0, 4),
    };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Number(b.isUnread) - Number(a.isUnread) ||
      a.skimMinutes - b.skimMinutes,
  );
  scored.forEach((it, idx) => {
    it.rank = idx + 1;
  });

  const unreadCount = scored.filter((i) => i.isUnread).length;
  const quickSkimCount = scored.filter((i) => i.effortTier === "quick").length;
  const protectedLocalOnlyCount = scored.filter((i) => i.isPrivacyProtected).length;

  return {
    id: params.id,
    title: `Smart Reading Queue — ${params.scopeLabel}`,
    scopeLabel: params.scopeLabel,
    ...(typeof params.libraryID === "number" ? { libraryID: params.libraryID } : {}),
    totalPapers: scored.length,
    unreadCount,
    quickSkimCount,
    usedTier1Centroid,
    usedCitationVelocity,
    protectedLocalOnlyCount,
    items: scored,
    createdAt: now,
    updatedAt: now,
  };
}

// ── Persistence Sanitizers (PaperChatStore Sync Safe) ───────────────────────

const VALID_UPGRADE_STATUSES = new Set<PreprintUpgradeMatchStatus>([
  "upgrade_found",
  "duplicate_published",
  "still_preprint",
  "already_published",
  "excluded_protected",
  "excluded_unpublished_draft",
]);

function cleanStr(v: unknown, max = 320): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export function sanitizePreprintUpgradePayload(raw: unknown): PreprintUpgradePayload | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = cleanStr(o.id, 80);
  const scopeLabel = cleanStr(o.scopeLabel, 180);
  if (!id || !scopeLabel) return null;

  const items: PreprintUpgradeItemResult[] = Array.isArray(o.items)
    ? o.items
        .slice(0, MAX_PREPRINT_UPGRADE_ITEMS)
        .map((it): PreprintUpgradeItemResult | null => {
          if (!it || typeof it !== "object") return null;
          const r = it as Record<string, unknown>;
          const itemKey = cleanStr(r.itemKey, 40);
          const title = cleanStr(r.title, 320);
          if (!itemKey || !title) return null;
          const rawStatus = cleanStr(r.status, 40) as PreprintUpgradeMatchStatus;
          const status: PreprintUpgradeMatchStatus = VALID_UPGRADE_STATUSES.has(rawStatus)
            ? rawStatus
            : "still_preprint";
          const fieldDiffs: PreprintFieldDiff[] = Array.isArray(r.fieldDiffs)
            ? r.fieldDiffs
                .slice(0, 12)
                .map((d): PreprintFieldDiff | null => {
                  if (!d || typeof d !== "object") return null;
                  const dd = d as Record<string, unknown>;
                  const field = cleanStr(dd.field, 40);
                  if (!field) return null;
                  return {
                    field,
                    label: cleanStr(dd.label, 60) || field,
                    before: cleanStr(dd.before, 220),
                    after: cleanStr(dd.after, 220),
                  };
                })
                .filter((x): x is PreprintFieldDiff => Boolean(x))
            : [];
          const proposedFields =
            r.proposedFields && typeof r.proposedFields === "object"
              ? Object.fromEntries(
                  Object.entries(r.proposedFields as Record<string, unknown>)
                    .filter(([, v]) => typeof v === "string" && v.trim())
                    .slice(0, 14)
                    .map(([k, v]) => [k, String(v).slice(0, 500)]),
                )
              : undefined;
          const dupRaw =
            r.duplicatePublishedItem && typeof r.duplicatePublishedItem === "object"
              ? (r.duplicatePublishedItem as Record<string, unknown>)
              : null;
          const duplicatePublishedItem: PreprintDuplicateLibraryMatch | undefined =
            dupRaw && typeof dupRaw.itemKey === "string" && dupRaw.itemKey
              ? {
                  itemKey: cleanStr(dupRaw.itemKey, 40),
                  ...(typeof dupRaw.libraryID === "number" ? { libraryID: dupRaw.libraryID } : {}),
                  title: cleanStr(dupRaw.title, 300),
                  ...(cleanStr(dupRaw.venue, 140) ? { venue: cleanStr(dupRaw.venue, 140) } : {}),
                  ...(cleanStr(dupRaw.year, 16) ? { year: cleanStr(dupRaw.year, 16) } : {}),
                  attachmentCount:
                    typeof dupRaw.attachmentCount === "number" ? Math.max(0, Math.round(dupRaw.attachmentCount)) : 0,
                  annotationCount:
                    typeof dupRaw.annotationCount === "number" ? Math.max(0, Math.round(dupRaw.annotationCount)) : 0,
                }
              : undefined;

          return {
            itemKey,
            ...(cleanStr(r.attachmentKey, 40) ? { attachmentKey: cleanStr(r.attachmentKey, 40) } : {}),
            ...(typeof r.libraryID === "number" ? { libraryID: r.libraryID } : {}),
            title,
            authorsYear: cleanStr(r.authorsYear, 140),
            currentItemType: cleanStr(r.currentItemType, 40) || "preprint",
            ...(cleanStr(r.preprintServer, 32)
              ? { preprintServer: cleanStr(r.preprintServer, 32) as PreprintServerKind }
              : {}),
            ...(cleanStr(r.preprintBadge, 64) ? { preprintBadge: cleanStr(r.preprintBadge, 64) } : {}),
            ...(cleanStr(r.preprintYear, 16) ? { preprintYear: cleanStr(r.preprintYear, 16) } : {}),
            ...(cleanStr(r.arxivId, 32) ? { arxivId: cleanStr(r.arxivId, 32) } : {}),
            ...(cleanStr(r.currentDoi, 120) ? { currentDoi: cleanStr(r.currentDoi, 120) } : {}),
            status,
            ...(cleanStr(r.matchedTitle, 320) ? { matchedTitle: cleanStr(r.matchedTitle, 320) } : {}),
            ...(cleanStr(r.matchedVenue, 160) ? { matchedVenue: cleanStr(r.matchedVenue, 160) } : {}),
            ...(r.matchedItemType === "conferencePaper" || r.matchedItemType === "journalArticle"
              ? { matchedItemType: r.matchedItemType }
              : {}),
            ...(cleanStr(r.matchedYear, 16) ? { matchedYear: cleanStr(r.matchedYear, 16) } : {}),
            ...(cleanStr(r.matchedDoi, 120) ? { matchedDoi: cleanStr(r.matchedDoi, 120) } : {}),
            ...(cleanStr(r.matchedPages, 40) ? { matchedPages: cleanStr(r.matchedPages, 40) } : {}),
            ...(cleanStr(r.matchedVolume, 24) ? { matchedVolume: cleanStr(r.matchedVolume, 24) } : {}),
            ...(cleanStr(r.matchedIssue, 24) ? { matchedIssue: cleanStr(r.matchedIssue, 24) } : {}),
            ...(cleanStr(r.matchedPublisher, 120)
              ? { matchedPublisher: cleanStr(r.matchedPublisher, 120) }
              : {}),
            ...(cleanStr(r.matchedUrl, 300) ? { matchedUrl: cleanStr(r.matchedUrl, 300) } : {}),
            ...(cleanStr(r.oaPdfUrl, 300) ? { oaPdfUrl: cleanStr(r.oaPdfUrl, 300) } : {}),
            ...(r.matchSource === "crossref" ||
            r.matchSource === "openalex" ||
            r.matchSource === "semantic_scholar" ||
            r.matchSource === "arxiv"
              ? { matchSource: r.matchSource }
              : {}),
            ...(typeof r.titleSimilarity === "number" ? { titleSimilarity: r.titleSimilarity } : {}),
            ...(typeof r.authorOverlap === "number" ? { authorOverlap: r.authorOverlap } : {}),
            fieldDiffs,
            ...(proposedFields && Object.keys(proposedFields).length > 0 ? { proposedFields } : {}),
            ...(duplicatePublishedItem ? { duplicatePublishedItem } : {}),
            ...(cleanStr(r.exclusionReason, 220)
              ? { exclusionReason: cleanStr(r.exclusionReason, 220) }
              : {}),
          };
        })
        .filter((x): x is PreprintUpgradeItemResult => Boolean(x))
    : [];

  return {
    id,
    title: cleanStr(o.title, 180) || `Preprint Venue Upgrades — ${scopeLabel}`,
    scopeLabel,
    ...(typeof o.libraryID === "number" ? { libraryID: o.libraryID } : {}),
    scannedCount: typeof o.scannedCount === "number" ? Math.max(0, Math.round(o.scannedCount)) : items.length,
    preprintCount:
      typeof o.preprintCount === "number"
        ? Math.max(0, Math.round(o.preprintCount))
        : items.filter((i) => i.status === "upgrade_found" || i.status === "duplicate_published" || i.status === "still_preprint").length,
    upgradeFoundCount: items.filter((i) => i.status === "upgrade_found").length,
    duplicateCount: items.filter((i) => i.status === "duplicate_published").length,
    stillPreprintCount: items.filter((i) => i.status === "still_preprint").length,
    alreadyPublishedCount: items.filter((i) => i.status === "already_published").length,
    excludedProtectedCount: items.filter((i) => i.status === "excluded_protected").length,
    excludedDraftCount: items.filter((i) => i.status === "excluded_unpublished_draft").length,
    items,
    createdAt: typeof o.createdAt === "number" ? o.createdAt : Date.now(),
    updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
  };
}

export function sanitizeReadingQueuePayload(raw: unknown): ReadingQueuePayload | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = cleanStr(o.id, 80);
  const scopeLabel = cleanStr(o.scopeLabel, 180);
  if (!id || !scopeLabel) return null;

  const items: ReadingQueueItem[] = Array.isArray(o.items)
    ? o.items
        .slice(0, MAX_READING_QUEUE_ITEMS)
        .map((it, idx): ReadingQueueItem | null => {
          if (!it || typeof it !== "object") return null;
          const r = it as Record<string, unknown>;
          const itemKey = cleanStr(r.itemKey, 40);
          const title = cleanStr(r.title, 320);
          if (!itemKey || !title) return null;
          const sig =
            r.signals && typeof r.signals === "object"
              ? (r.signals as Record<string, unknown>)
              : {};
          const effortRaw = cleanStr(r.effortTier, 16) as ReadingEffortTier;
          const effortTier: ReadingEffortTier =
            effortRaw === "quick" || effortRaw === "moderate" || effortRaw === "deep"
              ? effortRaw
              : "moderate";
          return {
            itemKey,
            ...(cleanStr(r.attachmentKey, 40) ? { attachmentKey: cleanStr(r.attachmentKey, 40) } : {}),
            ...(typeof r.libraryID === "number" ? { libraryID: r.libraryID } : {}),
            title,
            authorsYear: cleanStr(r.authorsYear, 140),
            ...(cleanStr(r.year, 16) ? { year: cleanStr(r.year, 16) } : {}),
            ...(cleanStr(r.venue, 140) ? { venue: cleanStr(r.venue, 140) } : {}),
            rank: typeof r.rank === "number" && r.rank > 0 ? Math.round(r.rank) : idx + 1,
            score: typeof r.score === "number" ? Math.max(0, Math.min(100, Math.round(r.score))) : 50,
            signals: {
              semantic: typeof sig.semantic === "number" ? Math.round(sig.semantic) : 0,
              unread: typeof sig.unread === "number" ? Math.round(sig.unread) : 0,
              citation: typeof sig.citation === "number" ? Math.round(sig.citation) : 0,
              recency: typeof sig.recency === "number" ? Math.round(sig.recency) : 0,
            },
            ...(typeof r.semanticSimilarity === "number"
              ? { semanticSimilarity: r.semanticSimilarity }
              : {}),
            isUnread: Boolean(r.isUnread),
            annotationCount:
              typeof r.annotationCount === "number" ? Math.max(0, Math.round(r.annotationCount)) : 0,
            hasPdf: Boolean(r.hasPdf),
            ...(typeof r.pageCount === "number" && r.pageCount > 0
              ? { pageCount: Math.round(r.pageCount) }
              : {}),
            ...(typeof r.estimatedWords === "number" && r.estimatedWords > 0
              ? { estimatedWords: Math.round(r.estimatedWords) }
              : {}),
            skimMinutes: typeof r.skimMinutes === "number" ? Math.max(1, Math.round(r.skimMinutes)) : 6,
            deepReadMinutes:
              typeof r.deepReadMinutes === "number" ? Math.max(5, Math.round(r.deepReadMinutes)) : 24,
            effortTier,
            ...(typeof r.citationCount === "number" ? { citationCount: Math.round(r.citationCount) } : {}),
            ...(typeof r.citationsPerYear === "number" ? { citationsPerYear: r.citationsPerYear } : {}),
            ...(typeof r.inCollectionCentrality === "number"
              ? { inCollectionCentrality: r.inCollectionCentrality }
              : {}),
            hasBrief: Boolean(r.hasBrief),
            ...(cleanStr(r.briefOneLiner, 320) ? { briefOneLiner: cleanStr(r.briefOneLiner, 320) } : {}),
            ...(r.isPrivacyProtected ? { isPrivacyProtected: true } : {}),
            reasons: Array.isArray(r.reasons)
              ? r.reasons
                  .slice(0, 6)
                  .map((x) => cleanStr(x, 80))
                  .filter(Boolean)
              : [],
          };
        })
        .filter((x): x is ReadingQueueItem => Boolean(x))
    : [];

  return {
    id,
    title: cleanStr(o.title, 180) || `Smart Reading Queue — ${scopeLabel}`,
    scopeLabel,
    ...(typeof o.libraryID === "number" ? { libraryID: o.libraryID } : {}),
    totalPapers: items.length,
    unreadCount: items.filter((i) => i.isUnread).length,
    quickSkimCount: items.filter((i) => i.effortTier === "quick").length,
    usedTier1Centroid: Boolean(o.usedTier1Centroid),
    usedCitationVelocity: Boolean(o.usedCitationVelocity),
    protectedLocalOnlyCount: items.filter((i) => i.isPrivacyProtected).length,
    items,
    createdAt: typeof o.createdAt === "number" ? o.createdAt : Date.now(),
    updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
  };
}

// ── Markdown Exporters (Chat History / LLM Context / Clipboard) ─────────────

export function exportPreprintUpgradesToMarkdown(payload: PreprintUpgradePayload): string {
  const lines: string[] = [];
  lines.push(`## ${payload.title}`);
  lines.push("");
  lines.push(
    `- **Scope:** ${payload.scopeLabel} (${payload.scannedCount} scanned · ${payload.upgradeFoundCount} published upgrades · ${payload.duplicateCount} duplicates flagged · ${payload.stillPreprintCount} still preprints)`,
  );
  if (payload.excludedProtectedCount > 0 || payload.excludedDraftCount > 0) {
    lines.push(
      `- **Privacy & Draft Exclusions:** ${payload.excludedProtectedCount} Privacy-Guardrail-protected · ${payload.excludedDraftCount} unpublished drafts skipped before external lookup`,
    );
  }
  lines.push("");

  const upgrades = payload.items.filter(
    (i) => i.status === "upgrade_found" || i.status === "duplicate_published",
  );
  for (const it of upgrades) {
    const dupTag = it.status === "duplicate_published" ? " *(Duplicate Published Item in Library)*" : "";
    lines.push(`### ${it.title}${dupTag}`);
    lines.push(
      `- **Upgrade:** ${it.preprintBadge || it.currentItemType}${it.preprintYear ? ` (${it.preprintYear})` : ""} → **${it.matchedVenue ?? "Published"}**${it.matchedYear ? ` (${it.matchedYear})` : ""}${it.matchedDoi ? ` · DOI \`${it.matchedDoi}\`` : ""}`,
    );
    if (it.oaPdfUrl) lines.push(`- **OA Camera-Ready PDF:** ${it.oaPdfUrl}`);
    if (it.duplicatePublishedItem) {
      lines.push(
        `- **Existing Library Duplicate:** ${it.duplicatePublishedItem.title} (${it.duplicatePublishedItem.venue ?? "Published"}, ${it.duplicatePublishedItem.attachmentCount} attachments, ${it.duplicatePublishedItem.annotationCount} annotations)`,
      );
    }
    lines.push("");
  }
  return lines.join("\n").trim();
}

export function exportReadingQueueToMarkdown(payload: ReadingQueuePayload): string {
  const lines: string[] = [];
  lines.push(`## ${payload.title}`);
  lines.push("");
  lines.push(
    `- **Scope:** ${payload.scopeLabel} (${payload.totalPapers} papers · ${payload.unreadCount} unread · ${payload.quickSkimCount} quick skims)`,
  );
  lines.push("");
  for (const it of payload.items.slice(0, 20)) {
    const timeStr = `~${it.skimMinutes}m skim / ~${it.deepReadMinutes}m deep${it.pageCount ? ` · ${it.pageCount} pp` : ""}`;
    lines.push(
      `${it.rank}. **${it.title}** (${it.authorsYear || it.year || "n.d."}) — **Score ${it.score}/100** · ${timeStr}${it.reasons.length > 0 ? ` · _${it.reasons.join(", ")}_` : ""}`,
    );
  }
  return lines.join("\n").trim();
}
