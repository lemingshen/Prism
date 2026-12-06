/**
 * Pure TypeScript "Weekly Field Pulse" — Personalized New-Paper Radar engine (Epic 29:
 * FR-29.1, FR-29.2, FR-29.3).
 *
 * - Builds strictly privacy-filtered Local Research Fingerprints per watched Zotero collection
 *   (excluding Privacy-Guardrail-protected collections/items AND items lacking public identifiers
 *   so unpublished drafts never leave the machine).
 * - Implements multi-signal personalization:
 *   1. Collection TF-IDF unigrams/bigrams (recency-weighted + local-only highlight/note boost)
 *   2. Tier 1 local Semantic Index centroids with Rocchio online taste adaptation
 *      (`baseCentroid + alpha * positiveCentroid - beta * negativeCentroid`)
 *   3. Forward-citation matching against watched collection seed works
 *   4. Author & venue affinity (watched collections + explicit followed authors & preferred venues)
 *   5. Custom boost topics, muted topics (negative keywords), focus presets & custom weight sliders
 *   6. Online feedback memory from Likes, Bookmarks, Imports, and Reason-Weighted Dismissals
 *      ("Off-topic" / "Wrong subfield" repel similar topics; "Already know" hides without topic penalty)
 * - Zero Zotero/DOM/Node globals — 100% unit-testable in Vitest.
 */

import { expandProtectedCollectionKeys, isPrivacyGuardActive } from "./privacyGuard";
import { cosineSimilarity, normalizeVector } from "./semanticIndex";
import type {
  FieldPulseAutoCheckIntervalDays,
  FieldPulseBookmarkedPaper,
  FieldPulseCacheFile,
  FieldPulseCitedLibraryRef,
  FieldPulseCollectionFingerprint,
  FieldPulseConfig,
  FieldPulseDigestItem,
  FieldPulseDigestRun,
  FieldPulseDismissReason,
  FieldPulseFeedbackEntry,
  FieldPulseFocusPreset,
  FieldPulseLookbackDays,
  FieldPulsePersonalizationProfile,
  FieldPulseRankingWeights,
  FieldPulseScoreBreakdown,
  FieldPulseSeedWork,
  FieldPulseSourceId,
  FieldPulseTasteMemorySummary,
  PrivacyGuardConfig,
} from "./types";

export const MAX_WATCHED_COLLECTIONS = 5;
export const MAX_CUSTOM_TOPICS = 24;
export const MAX_FOLLOWED_AUTHORS = 20;
export const MAX_PREFERRED_VENUES = 20;
export const MAX_FEEDBACK_HISTORY = 400;
export const MAX_BOOKMARKS = 150;

export const ALL_FIELD_PULSE_SOURCES: FieldPulseSourceId[] = [
  "openalex",
  "arxiv",
  "semantic_scholar",
  "pubmed",
];

const VALID_SOURCES = new Set<FieldPulseSourceId>(ALL_FIELD_PULSE_SOURCES);
const VALID_LOOKBACKS = new Set<FieldPulseLookbackDays>([7, 14, 30]);
const VALID_INTERVALS = new Set<FieldPulseAutoCheckIntervalDays>([3, 7, 14]);
const VALID_PRESETS = new Set<FieldPulseFocusPreset>([
  "balanced",
  "citation_radar",
  "deep_niche",
  "broad_discovery",
  "custom",
]);
const VALID_DISMISS_REASONS = new Set<FieldPulseDismissReason>([
  "off_topic",
  "already_know",
  "too_broad",
  "wrong_subfield",
  "other",
]);

export const FOCUS_PRESET_WEIGHTS: Record<
  Exclude<FieldPulseFocusPreset, "custom">,
  FieldPulseRankingWeights
> = {
  balanced: {
    topicSemantic: 40,
    citationLink: 30,
    authorVenue: 15,
    recencyImpact: 15,
  },
  citation_radar: {
    topicSemantic: 25,
    citationLink: 50,
    authorVenue: 15,
    recencyImpact: 10,
  },
  deep_niche: {
    topicSemantic: 58,
    citationLink: 22,
    authorVenue: 12,
    recencyImpact: 8,
  },
  broad_discovery: {
    topicSemantic: 34,
    citationLink: 16,
    authorVenue: 20,
    recencyImpact: 30,
  },
};

export const DEFAULT_FIELD_PULSE_PERSONALIZATION: FieldPulsePersonalizationProfile = {
  focusPreset: "balanced",
  weights: { ...FOCUS_PRESET_WEIGHTS.balanced },
  boostTopics: [],
  mutedTopics: [],
  followedAuthors: [],
  preferredVenues: [],
  useResearchPersona: false,
  preferOpenAccess: false,
  useFastLlmSummaries: false,
  maxDigestItems: 24,
};

export const DEFAULT_FIELD_PULSE_CONFIG: FieldPulseConfig = {
  watchedCollectionKeys: [],
  lookbackDays: 14,
  enabledSources: [...ALL_FIELD_PULSE_SOURCES],
  /** Strictly OFF by default until the user selects collections and opts in (Epic 29) */
  autoCheckEnabled: false,
  autoCheckIntervalDays: 7,
  personalization: { ...DEFAULT_FIELD_PULSE_PERSONALIZATION },
};

const ACADEMIC_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "has",
  "have",
  "had",
  "in",
  "into",
  "is",
  "it",
  "its",
  "of",
  "on",
  "or",
  "that",
  "the",
  "their",
  "these",
  "this",
  "those",
  "to",
  "was",
  "we",
  "were",
  "with",
  "within",
  "without",
  "via",
  "can",
  "could",
  "may",
  "might",
  "will",
  "would",
  "should",
  "also",
  "such",
  "than",
  "then",
  "when",
  "where",
  "which",
  "while",
  "who",
  "whom",
  "whose",
  "our",
  "your",
  "they",
  "them",
  "between",
  "among",
  "across",
  "over",
  "under",
  "more",
  "most",
  "less",
  "very",
  "well",
  "both",
  "each",
  "many",
  "much",
  "some",
  "any",
  "all",
  "not",
  "only",
  "but",
  "about",
  "after",
  "before",
  "during",
  "through",
  "using",
  "used",
  "use",
  "based",
  "paper",
  "papers",
  "study",
  "studies",
  "work",
  "works",
  "method",
  "methods",
  "approach",
  "approaches",
  "model",
  "models",
  "system",
  "systems",
  "framework",
  "results",
  "result",
  "show",
  "shows",
  "shown",
  "demonstrate",
  "demonstrates",
  "propose",
  "proposed",
  "present",
  "presents",
  "introduce",
  "introduces",
  "novel",
  "new",
  "existing",
  "current",
  "recent",
  "problem",
  "problems",
  "task",
  "tasks",
  "data",
  "dataset",
  "datasets",
  "performance",
  "evaluation",
  "experimental",
  "experiments",
  "analysis",
  "achieve",
  "achieves",
  "improve",
  "improves",
  "improved",
  "significant",
  "significantly",
  "however",
  "furthermore",
  "moreover",
  "therefore",
  "finally",
  "first",
  "second",
  "two",
  "three",
  "one",
  "large",
  "high",
  "low",
  "different",
  "various",
  "multiple",
  "several",
  "often",
  "still",
  "well",
  "including",
  "provide",
  "provides",
  "enable",
  "enables",
  "allow",
  "allows",
  "better",
  "best",
  "state",
  "art",
  "towards",
  "toward",
]);

function sanitizeStringList(raw: unknown, maxItems: number, maxLen = 80): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const cleaned = item.replace(/\s+/g, " ").trim().slice(0, maxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

function clampWeight(raw: unknown, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function getEffectiveRankingWeights(
  personalization: FieldPulsePersonalizationProfile,
): FieldPulseRankingWeights {
  if (personalization.focusPreset !== "custom") {
    return { ...FOCUS_PRESET_WEIGHTS[personalization.focusPreset] };
  }
  const w = personalization.weights;
  const total = w.topicSemantic + w.citationLink + w.authorVenue + w.recencyImpact;
  if (total <= 0) {
    return { ...FOCUS_PRESET_WEIGHTS.balanced };
  }
  return {
    topicSemantic: w.topicSemantic,
    citationLink: w.citationLink,
    authorVenue: w.authorVenue,
    recencyImpact: w.recencyImpact,
  };
}

export function sanitizeFieldPulseConfig(raw: unknown): FieldPulseConfig {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_FIELD_PULSE_CONFIG,
      watchedCollectionKeys: [],
      enabledSources: [...ALL_FIELD_PULSE_SOURCES],
      personalization: {
        ...DEFAULT_FIELD_PULSE_PERSONALIZATION,
        weights: { ...FOCUS_PRESET_WEIGHTS.balanced },
        boostTopics: [],
        mutedTopics: [],
        followedAuthors: [],
        preferredVenues: [],
      },
    };
  }
  const obj = raw as Record<string, unknown>;
  const watchedCollectionKeys = sanitizeStringList(
    obj.watchedCollectionKeys,
    MAX_WATCHED_COLLECTIONS,
    64,
  );
  const rawLookback = Number(obj.lookbackDays) as FieldPulseLookbackDays;
  const lookbackDays: FieldPulseLookbackDays = VALID_LOOKBACKS.has(rawLookback)
    ? rawLookback
    : 14;
  const rawInterval = Number(obj.autoCheckIntervalDays) as FieldPulseAutoCheckIntervalDays;
  const autoCheckIntervalDays: FieldPulseAutoCheckIntervalDays = VALID_INTERVALS.has(rawInterval)
    ? rawInterval
    : 7;

  const enabledSources: FieldPulseSourceId[] = Array.isArray(obj.enabledSources)
    ? Array.from(
        new Set(
          obj.enabledSources.filter((s): s is FieldPulseSourceId =>
            VALID_SOURCES.has(s as FieldPulseSourceId),
          ),
        ),
      )
    : [...ALL_FIELD_PULSE_SOURCES];
  const safeSources: FieldPulseSourceId[] =
    enabledSources.length > 0 ? enabledSources : [...ALL_FIELD_PULSE_SOURCES];

  const rawPers =
    obj.personalization && typeof obj.personalization === "object"
      ? (obj.personalization as Record<string, unknown>)
      : {};
  const rawPreset = String(rawPers.focusPreset ?? "balanced") as FieldPulseFocusPreset;
  const focusPreset: FieldPulseFocusPreset = VALID_PRESETS.has(rawPreset)
    ? rawPreset
    : "balanced";
  const rawWeights =
    rawPers.weights && typeof rawPers.weights === "object"
      ? (rawPers.weights as Record<string, unknown>)
      : {};
  const baseWeights =
    focusPreset === "custom" ? FOCUS_PRESET_WEIGHTS.balanced : FOCUS_PRESET_WEIGHTS[focusPreset];
  const weights: FieldPulseRankingWeights =
    focusPreset === "custom"
      ? {
          topicSemantic: clampWeight(rawWeights.topicSemantic, baseWeights.topicSemantic),
          citationLink: clampWeight(rawWeights.citationLink, baseWeights.citationLink),
          authorVenue: clampWeight(rawWeights.authorVenue, baseWeights.authorVenue),
          recencyImpact: clampWeight(rawWeights.recencyImpact, baseWeights.recencyImpact),
        }
      : { ...baseWeights };

  const rawMaxItems = Number(rawPers.maxDigestItems);
  const maxDigestItems = Number.isFinite(rawMaxItems)
    ? Math.max(10, Math.min(50, Math.round(rawMaxItems)))
    : 24;

  const personalization: FieldPulsePersonalizationProfile = {
    focusPreset,
    weights,
    boostTopics: sanitizeStringList(rawPers.boostTopics, MAX_CUSTOM_TOPICS, 64),
    mutedTopics: sanitizeStringList(rawPers.mutedTopics, MAX_CUSTOM_TOPICS, 64),
    followedAuthors: sanitizeStringList(rawPers.followedAuthors, MAX_FOLLOWED_AUTHORS, 64),
    preferredVenues: sanitizeStringList(rawPers.preferredVenues, MAX_PREFERRED_VENUES, 64),
    useResearchPersona: Boolean(rawPers.useResearchPersona),
    preferOpenAccess: Boolean(rawPers.preferOpenAccess),
    useFastLlmSummaries: Boolean(rawPers.useFastLlmSummaries),
    maxDigestItems,
  };

  // Auto-check can only be meaningfully active if user explicitly turned it on
  const autoCheckEnabled = Boolean(obj.autoCheckEnabled);

  return {
    watchedCollectionKeys,
    lookbackDays,
    enabledSources: safeSources,
    autoCheckEnabled,
    autoCheckIntervalDays,
    personalization,
  };
}

export function parseFieldPulsePref(raw: string | undefined | null): FieldPulseConfig {
  if (!raw || !raw.trim()) {
    return sanitizeFieldPulseConfig(null);
  }
  try {
    return sanitizeFieldPulseConfig(JSON.parse(raw));
  } catch {
    return sanitizeFieldPulseConfig(null);
  }
}

export function createEmptyFieldPulseCache(): FieldPulseCacheFile {
  return {
    schemaVersion: 1,
    unreadCount: 0,
    dismissedPapers: [],
    positiveFeedback: [],
    bookmarkedPapers: [],
  };
}

function sanitizeFeedbackEntry(raw: unknown): FieldPulseFeedbackEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const paperId = typeof obj.paperId === "string" ? obj.paperId.trim() : "";
  const title = typeof obj.title === "string" ? obj.title.trim().slice(0, 300) : "";
  if (!paperId || !title) return null;
  const rawReason = typeof obj.reason === "string" ? (obj.reason as FieldPulseDismissReason) : undefined;
  const vector =
    Array.isArray(obj.vector) && obj.vector.length > 0 && obj.vector.every((n) => typeof n === "number")
      ? (obj.vector as number[])
      : undefined;
  return {
    paperId,
    title,
    doi: typeof obj.doi === "string" ? normalizeFieldPulseDoi(obj.doi) : undefined,
    arxivId: typeof obj.arxivId === "string" ? normalizeFieldPulseArxivId(obj.arxivId) : undefined,
    pmid: typeof obj.pmid === "string" ? normalizeFieldPulsePmid(obj.pmid) : undefined,
    normalizedTitle:
      typeof obj.normalizedTitle === "string" && obj.normalizedTitle.trim()
        ? obj.normalizedTitle.trim()
        : normalizePaperTitle(title),
    terms: sanitizeStringList(obj.terms, 32, 48),
    authors: sanitizeStringList(obj.authors, 12, 64),
    venue: typeof obj.venue === "string" ? obj.venue.trim().slice(0, 100) || undefined : undefined,
    reason: rawReason && VALID_DISMISS_REASONS.has(rawReason) ? rawReason : undefined,
    collectionKey:
      typeof obj.collectionKey === "string" ? obj.collectionKey.trim() || undefined : undefined,
    vector,
    timestamp:
      typeof obj.timestamp === "number" && Number.isFinite(obj.timestamp)
        ? obj.timestamp
        : Date.now(),
  };
}

export function sanitizeFieldPulseCache(raw: unknown): FieldPulseCacheFile {
  if (!raw || typeof raw !== "object") {
    return createEmptyFieldPulseCache();
  }
  const obj = raw as Record<string, unknown>;
  const dismissedPapers: FieldPulseFeedbackEntry[] = [];
  const seenDismissed = new Set<string>();
  if (Array.isArray(obj.dismissedPapers)) {
    for (const entry of obj.dismissedPapers) {
      const clean = sanitizeFeedbackEntry(entry);
      if (!clean || seenDismissed.has(clean.paperId)) continue;
      seenDismissed.add(clean.paperId);
      dismissedPapers.push(clean);
      if (dismissedPapers.length >= MAX_FEEDBACK_HISTORY) break;
    }
  }

  const positiveFeedback: FieldPulseFeedbackEntry[] = [];
  const seenPositive = new Set<string>();
  if (Array.isArray(obj.positiveFeedback)) {
    for (const entry of obj.positiveFeedback) {
      const clean = sanitizeFeedbackEntry(entry);
      if (!clean || seenPositive.has(clean.paperId)) continue;
      seenPositive.add(clean.paperId);
      positiveFeedback.push(clean);
      if (positiveFeedback.length >= MAX_FEEDBACK_HISTORY) break;
    }
  }

  const bookmarkedPapers: FieldPulseBookmarkedPaper[] = [];
  const seenBookmarks = new Set<string>();
  if (Array.isArray(obj.bookmarkedPapers)) {
    for (const entry of obj.bookmarkedPapers) {
      if (!entry || typeof entry !== "object") continue;
      const bObj = entry as Record<string, unknown>;
      const item = bObj.item as FieldPulseDigestItem | undefined;
      if (!item || typeof item !== "object" || typeof item.id !== "string" || !item.title) continue;
      if (seenBookmarks.has(item.id)) continue;
      seenBookmarks.add(item.id);
      bookmarkedPapers.push({
        item,
        savedAt:
          typeof bObj.savedAt === "number" && Number.isFinite(bObj.savedAt)
            ? bObj.savedAt
            : Date.now(),
      });
      if (bookmarkedPapers.length >= MAX_BOOKMARKS) break;
    }
  }

  const lastDigest =
    obj.lastDigest &&
    typeof obj.lastDigest === "object" &&
    Array.isArray((obj.lastDigest as FieldPulseDigestRun).items)
      ? (obj.lastDigest as FieldPulseDigestRun)
      : undefined;

  return {
    schemaVersion: 1,
    lastCheckedAt:
      typeof obj.lastCheckedAt === "number" && Number.isFinite(obj.lastCheckedAt)
        ? obj.lastCheckedAt
        : undefined,
    lastViewedAt:
      typeof obj.lastViewedAt === "number" && Number.isFinite(obj.lastViewedAt)
        ? obj.lastViewedAt
        : undefined,
    unreadCount:
      typeof obj.unreadCount === "number" && Number.isFinite(obj.unreadCount)
        ? Math.max(0, Math.round(obj.unreadCount))
        : 0,
    lastDigest,
    dismissedPapers,
    positiveFeedback,
    bookmarkedPapers,
  };
}

// ── Identifier & Text Normalization ────────────────────────────────────────────

export function normalizeFieldPulseDoi(raw: string | undefined | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .replace(/[.,;)\]]+$/, "")
    .trim()
    .toLowerCase();
  return /^10\.\d{4,9}\/\S+/.test(cleaned) ? cleaned : undefined;
}

export function normalizeFieldPulseArxivId(raw: string | undefined | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  const doiArxiv = trimmed.match(/10\.48550\/arxiv\.(\d{4}\.\d{4,5})(?:v\d+)?/i);
  if (doiArxiv?.[1]) return doiArxiv[1].toLowerCase();
  const urlArxiv = trimmed.match(/arxiv\.org\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5}|[a-z-]+\/\d{7})(?:v\d+)?/i);
  if (urlArxiv?.[1]) return urlArxiv[1].toLowerCase();
  const bareArxiv = trimmed.match(/^(?:arxiv:\s*)?(\d{4}\.\d{4,5}|[a-z-]+\/\d{7})(?:v\d+)?$/i);
  if (bareArxiv?.[1]) return bareArxiv[1].toLowerCase();
  return undefined;
}

export function normalizeFieldPulsePmid(raw: string | undefined | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const m = raw.trim().match(/^(?:pmid:\s*)?(\d{5,10})$/i);
  if (m?.[1]) return m[1];
  const urlM = raw.trim().match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d{5,10})/i);
  return urlM?.[1];
}

export function normalizePaperTitle(raw: string | undefined | null): string {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .toLowerCase()
    .replace(/[\u2010-\u2015-]/g, " ")
    .replace(/[^a-z0-9\u4e00-\u9fff\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeAuthorName(raw: string | undefined | null): string {
  if (!raw || typeof raw !== "string") return "";
  const cleaned = raw
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  // Handle "Last, First" -> "first last"
  if (cleaned.includes(",")) {
    const [last, first] = cleaned.split(",", 2).map((s) => s.trim());
    if (last && first) {
      return `${first} ${last}`.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff\s]/g, "").trim();
    }
  }
  return cleaned.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff\s]/g, "").trim();
}

export function extractAuthorLastName(raw: string): string {
  const norm = normalizeAuthorName(raw);
  const parts = norm.split(/\s+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1]! : "";
}

/**
 * Matches a candidate author name against a followed author target:
 * - Exact normalized match ("yann lecun" === "yann lecun")
 * - Single-token surname follow ("hinton" matches "Geoffrey Hinton")
 * - Same surname + matching first initial ("yann lecun" matches "Y. LeCun" or "Yann A. LeCun",
 *   while avoiding false positives across distinct first names like "Wei Zhang" vs "Ming Zhang").
 */
export function doesAuthorMatchTarget(candAuthor: string, targetRaw: string): boolean {
  const candNorm = normalizeAuthorName(candAuthor);
  const targetNorm = normalizeAuthorName(targetRaw);
  if (!candNorm || !targetNorm) return false;
  if (candNorm === targetNorm) return true;

  const candParts = candNorm.split(/\s+/).filter(Boolean);
  const targetParts = targetNorm.split(/\s+/).filter(Boolean);
  if (candParts.length === 0 || targetParts.length === 0) return false;

  const candLast = candParts[candParts.length - 1]!;
  const targetLast = targetParts[targetParts.length - 1]!;
  if (candLast !== targetLast) return false;

  // User explicitly followed just a surname (length >= 3)
  if (targetParts.length === 1) {
    return targetLast.length >= 3;
  }
  if (candParts.length === 1) {
    return false;
  }

  const candFirst = candParts[0]!;
  const targetFirst = targetParts[0]!;
  if (candFirst === targetFirst) return true;
  // Allow initial matching when either side uses a 1-letter initial (e.g., "Y. LeCun" vs "Yann LeCun")
  if (
    (candFirst.length === 1 || targetFirst.length === 1) &&
    candFirst[0] === targetFirst[0]
  ) {
    return true;
  }
  return false;
}

export function canonicalizePaperId(input: {
  doi?: string;
  arxivId?: string;
  pmid?: string;
  title: string;
}): string {
  const doi = normalizeFieldPulseDoi(input.doi);
  if (doi) return `doi:${doi}`;
  const arxiv = normalizeFieldPulseArxivId(input.arxivId ?? input.doi);
  if (arxiv) return `arxiv:${arxiv}`;
  const pmid = normalizeFieldPulsePmid(input.pmid);
  if (pmid) return `pmid:${pmid}`;
  return `title:${normalizePaperTitle(input.title).slice(0, 120)}`;
}

/**
 * Checks whether a Zotero item has a verifiable public scholarly identifier (FR-29.1).
 * Unpublished local drafts without DOI, arXiv ID, PMID, or public URL return `false`
 * so their private titles/keywords are NEVER emitted in outward queries.
 */
export function hasPublicPaperIdentifier(item: {
  doi?: string;
  arxivId?: string;
  pmid?: string;
  url?: string;
  extra?: string;
}): boolean {
  if (normalizeFieldPulseDoi(item.doi)) return true;
  if (normalizeFieldPulseArxivId(item.arxivId ?? item.url ?? item.extra)) return true;
  if (normalizeFieldPulsePmid(item.pmid ?? item.url ?? item.extra)) return true;
  if (item.extra) {
    const doiInExtra = item.extra.match(/\bDOI:\s*(10\.\d{4,9}\/\S+)/i);
    if (doiInExtra?.[1] && normalizeFieldPulseDoi(doiInExtra[1])) return true;
    const arxivInExtra = item.extra.match(/\barXiv:\s*(\d{4}\.\d{4,5})/i);
    if (arxivInExtra?.[1]) return true;
    const pmidInExtra = item.extra.match(/\bPMID:\s*(\d{5,10})/i);
    if (pmidInExtra?.[1]) return true;
  }
  if (item.url && /^https?:\/\/[^/\s]+\.[^/\s]+/i.test(item.url.trim())) {
    const lowerUrl = item.url.trim().toLowerCase();
    // Exclude localhost / private intranet / file URLs
    if (
      !lowerUrl.includes("://localhost") &&
      !lowerUrl.includes("://127.") &&
      !lowerUrl.includes("://192.168.") &&
      !lowerUrl.includes("://10.")
    ) {
      return true;
    }
  }
  return false;
}

export function extractKeyTermsFromText(text: string): {
  unigrams: string[];
  bigrams: string[];
} {
  const cleaned = text
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/[^a-z0-9\u4e00-\u9fff\s-]/g, " ");
  const rawTokens = cleaned
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length >= 3 && !/^\d+$/.test(t));

  const unigrams: string[] = [];
  const bigrams: string[] = [];
  let prevGood: string | null = null;

  for (const tok of rawTokens) {
    if (ACADEMIC_STOP_WORDS.has(tok)) {
      prevGood = null;
      continue;
    }
    unigrams.push(tok);
    if (prevGood && prevGood !== tok) {
      bigrams.push(`${prevGood} ${tok}`);
    }
    prevGood = tok;
  }
  return { unigrams, bigrams };
}

export function computeL2NormalizedCentroid(vectors: number[][]): number[] | undefined {
  const valid = vectors.filter((v) => Array.isArray(v) && v.length > 0);
  if (valid.length === 0) return undefined;
  const dim = valid[0]!.length;
  const sum = new Array<number>(dim).fill(0);
  let count = 0;
  for (const vec of valid) {
    if (vec.length !== dim) continue;
    for (let i = 0; i < dim; i += 1) {
      sum[i] = (sum[i] ?? 0) + (vec[i] ?? 0);
    }
    count += 1;
  }
  if (count === 0) return undefined;
  for (let i = 0; i < dim; i += 1) {
    sum[i] = (sum[i] ?? 0) / count;
  }
  return normalizeVector(sum);
}

/**
 * Computes a Rocchio-adapted dense personalization centroid combining the watched collection's
 * Tier 1 embedding centroid with positive (liked/imported) and negative (dismissed) taste vectors.
 */
export function computeRocchioCentroid(
  baseCentroid: number[] | undefined,
  positiveCentroid: number[] | undefined,
  negativeCentroid: number[] | undefined,
  alpha = 0.3,
  beta = 0.25,
): number[] | undefined {
  if (!baseCentroid || baseCentroid.length === 0) return undefined;
  const dim = baseCentroid.length;
  const adapted = baseCentroid.slice();
  if (positiveCentroid && positiveCentroid.length === dim) {
    for (let i = 0; i < dim; i += 1) {
      adapted[i] = (adapted[i] ?? 0) + alpha * (positiveCentroid[i] ?? 0);
    }
  }
  if (negativeCentroid && negativeCentroid.length === dim) {
    for (let i = 0; i < dim; i += 1) {
      adapted[i] = (adapted[i] ?? 0) - beta * (negativeCentroid[i] ?? 0);
    }
  }
  return normalizeVector(adapted);
}

// ── Privacy-Strict Local Research Fingerprint Builder (FR-29.1) ───────────────

export interface FieldPulseLibraryPaperInput {
  itemKey: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  abstractText?: string;
  tags: string[];
  /** Non-private collection keys this item belongs to */
  collectionKeys: string[];
  doi?: string;
  arxivId?: string;
  pmid?: string;
  url?: string;
  extra?: string;
  /** Local-only user highlight/annotation snippets (NEVER sent in outward queries!) */
  localHighlightsText?: string;
  /** Number of user PDF annotations/highlights on this paper (engagement signal) */
  annotationCount?: number;
  /** Timestamp when item was added to Zotero (recency engagement signal) */
  dateAddedMs?: number;
  /** Optional Tier 1 local Semantic Index vector */
  tier1Vector?: number[];
  /** Fail-closed flag when item metadata could not be cleanly inspected */
  metadataAmbiguous?: boolean;
}

export interface BuildFingerprintsInput {
  watchedCollections: Array<{ key: string; name: string; path: string }>;
  allCollections: Array<{ key: string; name?: string; parentKey?: string | null }>;
  itemsByCollection: Record<string, FieldPulseLibraryPaperInput[]>;
  privacyConfig: PrivacyGuardConfig;
  boostTopics?: string[];
  nowMs?: number;
}

export interface InternalCollectionProfile {
  fingerprint: FieldPulseCollectionFingerprint;
  /** Full lexical TF-IDF weight table (includes local-only highlight boosts for local re-ranking) */
  localTermWeights: Map<string, number>;
  /** L2-normalized Tier 1 semantic embedding centroid for this collection */
  embeddingCentroid?: number[];
}

export interface BuildFingerprintsResult {
  profiles: InternalCollectionProfile[];
  excludedProtectedCollections: number;
  excludedProtectedItems: number;
  excludedUnpublishedItems: number;
}

export function buildCollectionFingerprints(
  input: BuildFingerprintsInput,
): BuildFingerprintsResult {
  const nowMs = input.nowMs ?? Date.now();
  const guardActive = isPrivacyGuardActive(input.privacyConfig);
  const protectedColKeys = guardActive
    ? expandProtectedCollectionKeys(input.privacyConfig.protectedCollectionKeys, input.allCollections)
    : new Set<string>();
  const protectedTagsLower = new Set(
    guardActive ? input.privacyConfig.protectedTags.map((t) => t.trim().toLowerCase()) : [],
  );

  let excludedProtectedCollections = 0;
  let excludedProtectedItems = 0;
  let excludedUnpublishedItems = 0;
  const profiles: InternalCollectionProfile[] = [];

  for (const col of input.watchedCollections.slice(0, MAX_WATCHED_COLLECTIONS)) {
    if (guardActive && protectedColKeys.has(col.key)) {
      excludedProtectedCollections += 1;
      continue;
    }

    const rawItems = input.itemsByCollection[col.key] ?? [];
    const publicItems: FieldPulseLibraryPaperInput[] = [];
    let colProtected = 0;
    let colUnpublished = 0;

    for (const item of rawItems) {
      if (guardActive) {
        if (item.metadataAmbiguous) {
          colProtected += 1;
          continue;
        }
        const hasProtectedTag = item.tags.some((t) =>
          protectedTagsLower.has(t.trim().toLowerCase()),
        );
        const inProtectedCol = item.collectionKeys.some((ck) => protectedColKeys.has(ck));
        if (hasProtectedTag || inProtectedCol) {
          colProtected += 1;
          continue;
        }
      }

      if (!hasPublicPaperIdentifier(item)) {
        colUnpublished += 1;
        continue;
      }
      publicItems.push(item);
    }

    excludedProtectedItems += colProtected;
    excludedUnpublishedItems += colUnpublished;

    // Public-only term scores (for outward queries) vs local term scores (includes local highlight weight)
    const publicTermDocFreq = new Map<string, number>();
    const publicTermRawWeight = new Map<string, number>();
    const localTermRawWeight = new Map<string, number>();
    const authorCounts = new Map<string, { display: string; count: number }>();
    const venueCounts = new Map<string, { display: string; count: number }>();
    const vectors: number[][] = [];
    const seedCandidates: FieldPulseSeedWork[] = [];

    for (const item of publicItems) {
      const ageDays = item.dateAddedMs
        ? Math.max(0, (nowMs - item.dateAddedMs) / (86_400_000))
        : 365;
      const recencyMult = ageDays <= 90 ? 1.35 : ageDays <= 180 ? 1.15 : 1.0;
      const engageMult =
        item.annotationCount && item.annotationCount > 0
          ? 1 + Math.min(0.45, item.annotationCount * 0.08)
          : 1.0;
      const docWeight = recencyMult * engageMult;

      // Public text only: title (2.4x), non-internal tags (2.0x), abstract (1.0x)
      const titleTerms = extractKeyTermsFromText(item.title);
      const abstractTerms = extractKeyTermsFromText((item.abstractText ?? "").slice(0, 1400));
      const seenInDoc = new Set<string>();

      const addTerm = (
        map: Map<string, number>,
        term: string,
        weight: number,
        trackDocFreq: boolean,
      ) => {
        map.set(term, (map.get(term) ?? 0) + weight);
        if (trackDocFreq && !seenInDoc.has(term)) {
          seenInDoc.add(term);
          publicTermDocFreq.set(term, (publicTermDocFreq.get(term) ?? 0) + 1);
        }
      };

      for (const u of titleTerms.unigrams) {
        addTerm(publicTermRawWeight, u, 2.2 * docWeight, true);
        addTerm(localTermRawWeight, u, 2.2 * docWeight, false);
      }
      for (const b of titleTerms.bigrams) {
        addTerm(publicTermRawWeight, b, 3.1 * docWeight, true);
        addTerm(localTermRawWeight, b, 3.1 * docWeight, false);
      }
      for (const u of abstractTerms.unigrams) {
        addTerm(publicTermRawWeight, u, 0.9 * docWeight, true);
        addTerm(localTermRawWeight, u, 0.9 * docWeight, false);
      }
      for (const b of abstractTerms.bigrams) {
        addTerm(publicTermRawWeight, b, 1.5 * docWeight, true);
        addTerm(localTermRawWeight, b, 1.5 * docWeight, false);
      }
      for (const tag of item.tags) {
        const cleanTag = tag.trim().toLowerCase();
        if (!cleanTag || cleanTag.startsWith("_") || cleanTag.length < 2) continue;
        if (protectedTagsLower.has(cleanTag)) continue;
        // Skip internal/workflow tags
        if (/^(prism|to-?read|read|unread|starred|important|inbox)$/i.test(cleanTag)) continue;
        addTerm(publicTermRawWeight, cleanTag, 2.0 * docWeight, true);
        addTerm(localTermRawWeight, cleanTag, 2.0 * docWeight, false);
      }

      // Local-only highlight boost (NEVER enters `publicTermRawWeight` or outward queries!)
      if (item.localHighlightsText && item.localHighlightsText.trim()) {
        const hlTerms = extractKeyTermsFromText(item.localHighlightsText.slice(0, 1500));
        for (const u of hlTerms.unigrams) {
          addTerm(localTermRawWeight, u, 1.2 * docWeight, false);
        }
        for (const b of hlTerms.bigrams) {
          addTerm(localTermRawWeight, b, 1.9 * docWeight, false);
        }
      }

      for (const author of item.authors.slice(0, 8)) {
        const norm = normalizeAuthorName(author);
        if (!norm || norm.length < 3) continue;
        const prev = authorCounts.get(norm);
        if (prev) prev.count += 1;
        else authorCounts.set(norm, { display: author.trim(), count: 1 });
      }

      if (item.venue && item.venue.trim().length >= 2) {
        const vNorm = item.venue.trim().toLowerCase();
        const prev = venueCounts.get(vNorm);
        if (prev) prev.count += 1;
        else venueCounts.set(vNorm, { display: item.venue.trim(), count: 1 });
      }

      if (item.tier1Vector && item.tier1Vector.length > 0) {
        vectors.push(item.tier1Vector);
      }

      const doi = normalizeFieldPulseDoi(item.doi);
      const arxivId = normalizeFieldPulseArxivId(item.arxivId ?? item.url ?? item.extra);
      const pmid = normalizeFieldPulsePmid(item.pmid ?? item.url ?? item.extra);
      if (doi || arxivId || pmid) {
        seedCandidates.push({
          itemKey: item.itemKey,
          collectionKey: col.key,
          collectionName: col.name,
          title: item.title,
          year: item.year,
          doi,
          arxivId,
          pmid,
          weight: Math.round(docWeight * 100) / 100,
        });
      }
    }

    // Score terms with smoothed IDF-like preference for terms appearing across multiple items
    // in the collection (consensus topic terms > single-paper artifacts)
    const docCount = Math.max(1, publicItems.length);
    const scoredPublicTerms = Array.from(publicTermRawWeight.entries())
      .map(([term, weight]) => {
        const df = publicTermDocFreq.get(term) ?? 1;
        const consensusBoost = docCount >= 3 ? 1 + Math.log1p(df) * 0.55 : 1;
        const phraseBoost = term.includes(" ") ? 1.25 : 1.0;
        return {
          term,
          score: Math.round(weight * consensusBoost * phraseBoost * 100) / 100,
        };
      })
      .sort((a, b) => b.score - a.score);

    // Filter redundant unigrams already covered by a higher-ranked bigram in top keywords display
    const topKeywords: Array<{ term: string; score: number }> = [];
    const coveredWords = new Set<string>();
    for (const entry of scoredPublicTerms) {
      if (topKeywords.length >= 14) break;
      if (!entry.term.includes(" ") && coveredWords.has(entry.term) && topKeywords.length >= 4) {
        continue;
      }
      topKeywords.push(entry);
      if (entry.term.includes(" ")) {
        for (const w of entry.term.split(" ")) coveredWords.add(w);
      }
    }

    const topAuthors = Array.from(authorCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
      .map((a) => ({ name: a.display, count: a.count }));

    const topVenues = Array.from(venueCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 6)
      .map((v) => ({ name: v.display, count: v.count }));

    const seedWorks = seedCandidates
      .sort((a, b) => b.weight - a.weight || (b.year ?? 0) - (a.year ?? 0))
      .slice(0, 8);

    // Build 2-3 compact public academic search queries per collection
    const publicQueries = buildPublicQueriesForCollection(topKeywords, input.boostTopics ?? []);
    const embeddingCentroid = computeL2NormalizedCentroid(vectors);

    // Normalize local term weights onto a clean 0..10 scale for fast BM25-style scoring
    const maxLocalWeight = Math.max(1, ...Array.from(localTermRawWeight.values()));
    const normalizedLocalTerms = new Map<string, number>();
    for (const [term, w] of localTermRawWeight.entries()) {
      normalizedLocalTerms.set(term, (w / maxLocalWeight) * 10);
    }

    profiles.push({
      fingerprint: {
        collectionKey: col.key,
        collectionName: col.name,
        collectionPath: col.path,
        totalItems: rawItems.length,
        publicItemsUsed: publicItems.length,
        excludedProtectedItems: colProtected,
        excludedUnpublishedItems: colUnpublished,
        topKeywords,
        topAuthors,
        topVenues,
        seedWorks,
        publicQueries,
        hasEmbeddingCentroid: Boolean(embeddingCentroid),
        embeddingItemCount: vectors.length,
      },
      localTermWeights: normalizedLocalTerms,
      embeddingCentroid,
    });
  }

  return {
    profiles,
    excludedProtectedCollections,
    excludedProtectedItems,
    excludedUnpublishedItems,
  };
}

function buildPublicQueriesForCollection(
  topKeywords: Array<{ term: string; score: number }>,
  boostTopics: string[],
): string[] {
  const queries: string[] = [];
  const phrases = topKeywords.filter((k) => k.term.includes(" ")).map((k) => k.term);
  const singles = topKeywords.filter((k) => !k.term.includes(" ")).map((k) => k.term);

  // Query 1: Core topic synthesis (top 2-3 phrases/terms)
  const q1Parts: string[] = [];
  for (const p of phrases.slice(0, 2)) q1Parts.push(p);
  if (q1Parts.length < 2) {
    for (const s of singles) {
      if (q1Parts.length >= 4) break;
      if (!q1Parts.some((p) => p.includes(s))) q1Parts.push(s);
    }
  }
  if (q1Parts.length > 0) {
    queries.push(q1Parts.join(" ").slice(0, 110));
  }

  // Query 2: Secondary distinct facet
  const q2Parts: string[] = [];
  for (const p of phrases.slice(2, 4)) q2Parts.push(p);
  if (q2Parts.length < 2) {
    for (const s of singles.slice(2, 6)) {
      if (q2Parts.length >= 3) break;
      if (!q1Parts.some((p) => p.includes(s)) && !q2Parts.some((p) => p.includes(s))) {
        q2Parts.push(s);
      }
    }
  }
  if (q2Parts.length > 0) {
    const q2 = q2Parts.join(" ").slice(0, 110);
    if (q2.toLowerCase() !== queries[0]?.toLowerCase()) {
      queries.push(q2);
    }
  }

  // If user added explicit custom boost topics and collection was sparse, seed query from boost topics
  if (queries.length === 0 && boostTopics.length > 0) {
    queries.push(boostTopics.slice(0, 3).join(" ").slice(0, 110));
  }

  return queries;
}

// ── Adaptive Taste Memory & Online Learning ────────────────────────────────────

export interface CompiledTasteModel {
  positiveTerms: Map<string, number>;
  negativeTerms: Map<string, number>;
  positiveAuthors: Set<string>;
  positiveVenues: Set<string>;
  positiveCentroid?: number[];
  negativeCentroid?: number[];
  likedPaperIds: Set<string>;
  bookmarkedPaperIds: Set<string>;
}

const DISMISS_REASON_WEIGHT: Record<FieldPulseDismissReason, number> = {
  off_topic: 1.0,
  wrong_subfield: 0.9,
  too_broad: 0.6,
  other: 0.55,
  /** "Already know" hides the paper without penalizing the user's interest in that topic! */
  already_know: 0.1,
};

export function compileTasteModel(
  positiveFeedback: FieldPulseFeedbackEntry[],
  dismissedPapers: FieldPulseFeedbackEntry[],
  bookmarkedPapers: FieldPulseBookmarkedPaper[],
  nowMs = Date.now(),
): CompiledTasteModel {
  const positiveTerms = new Map<string, number>();
  const negativeTerms = new Map<string, number>();
  const positiveAuthors = new Set<string>();
  const positiveVenues = new Set<string>();
  const positiveVectors: number[][] = [];
  const negativeVectors: number[][] = [];
  const likedPaperIds = new Set<string>();
  const bookmarkedPaperIds = new Set<string>();

  const timeDecay = (ts: number): number => {
    const ageDays = Math.max(0, (nowMs - ts) / 86_400_000);
    return 1 / (1 + ageDays / 180);
  };

  for (const entry of positiveFeedback) {
    likedPaperIds.add(entry.paperId);
    const w = timeDecay(entry.timestamp);
    for (const term of entry.terms) {
      const k = term.toLowerCase();
      positiveTerms.set(k, (positiveTerms.get(k) ?? 0) + w);
    }
    for (const author of entry.authors.slice(0, 5)) {
      const norm = normalizeAuthorName(author);
      if (norm) positiveAuthors.add(norm);
    }
    if (entry.venue) {
      positiveVenues.add(entry.venue.toLowerCase());
    }
    if (entry.vector && entry.vector.length > 0) {
      positiveVectors.push(entry.vector);
    }
  }

  for (const bm of bookmarkedPapers) {
    bookmarkedPaperIds.add(bm.item.id);
    if (likedPaperIds.has(bm.item.id)) continue;
    const w = 0.75 * timeDecay(bm.savedAt);
    const { unigrams, bigrams } = extractKeyTermsFromText(
      `${bm.item.title} ${(bm.item.abstractText ?? "").slice(0, 600)}`,
    );
    for (const term of [...bigrams.slice(0, 8), ...unigrams.slice(0, 10)]) {
      positiveTerms.set(term, (positiveTerms.get(term) ?? 0) + w);
    }
    for (const author of bm.item.authors.slice(0, 3)) {
      const norm = normalizeAuthorName(author);
      if (norm) positiveAuthors.add(norm);
    }
  }

  for (const entry of dismissedPapers) {
    const reasonMult = DISMISS_REASON_WEIGHT[entry.reason ?? "off_topic"];
    if (reasonMult <= 0.15) continue;
    const w = reasonMult * timeDecay(entry.timestamp);
    for (const term of entry.terms) {
      const k = term.toLowerCase();
      negativeTerms.set(k, (negativeTerms.get(k) ?? 0) + w);
    }
    if (entry.vector && entry.vector.length > 0 && reasonMult >= 0.5) {
      negativeVectors.push(entry.vector);
    }
  }

  return {
    positiveTerms,
    negativeTerms,
    positiveAuthors,
    positiveVenues,
    positiveCentroid: computeL2NormalizedCentroid(positiveVectors),
    negativeCentroid: computeL2NormalizedCentroid(negativeVectors),
    likedPaperIds,
    bookmarkedPaperIds,
  };
}

export function summarizeTasteMemory(
  positiveFeedback: FieldPulseFeedbackEntry[],
  dismissedPapers: FieldPulseFeedbackEntry[],
  bookmarkedPapers: FieldPulseBookmarkedPaper[],
): FieldPulseTasteMemorySummary {
  const compiled = compileTasteModel(positiveFeedback, dismissedPapers, bookmarkedPapers);

  // Net positive terms (subtract negative overlap so contradictory signals cancel cleanly)
  const learnedPositiveTerms = Array.from(compiled.positiveTerms.entries())
    .map(([term, posW]) => ({
      term,
      weight: Math.round((posW - (compiled.negativeTerms.get(term) ?? 0) * 0.7) * 100) / 100,
    }))
    .filter((t) => t.weight > 0.25)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 12);

  const learnedNegativeTerms = Array.from(compiled.negativeTerms.entries())
    .map(([term, negW]) => ({
      term,
      weight: Math.round((negW - (compiled.positiveTerms.get(term) ?? 0) * 0.7) * 100) / 100,
    }))
    .filter((t) => t.weight > 0.25)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 12);

  const authorDisplayMap = new Map<string, string>();
  for (const e of positiveFeedback) {
    for (const a of e.authors.slice(0, 3)) {
      const norm = normalizeAuthorName(a);
      if (norm && !authorDisplayMap.has(norm)) authorDisplayMap.set(norm, a.trim());
    }
  }
  for (const bm of bookmarkedPapers) {
    for (const a of bm.item.authors.slice(0, 3)) {
      const norm = normalizeAuthorName(a);
      if (norm && !authorDisplayMap.has(norm)) authorDisplayMap.set(norm, a.trim());
    }
  }

  return {
    likedCount: positiveFeedback.length,
    dismissedCount: dismissedPapers.length,
    bookmarkedCount: bookmarkedPapers.length,
    learnedPositiveTerms,
    learnedNegativeTerms,
    learnedPositiveAuthors: Array.from(authorDisplayMap.values()).slice(0, 8),
    hasSemanticTasteAdaptation: Boolean(compiled.positiveCentroid || compiled.negativeCentroid),
  };
}

export function buildFeedbackEntryFromDigestItem(
  item: FieldPulseDigestItem,
  options?: { reason?: FieldPulseDismissReason; vector?: number[]; timestamp?: number },
): FieldPulseFeedbackEntry {
  const { unigrams, bigrams } = extractKeyTermsFromText(
    `${item.title} ${(item.abstractText ?? "").slice(0, 700)}`,
  );
  const terms = Array.from(
    new Set([
      ...item.matchedKeywords.map((k) => k.toLowerCase()),
      ...bigrams.slice(0, 10),
      ...unigrams.slice(0, 14),
    ]),
  ).slice(0, 24);
  return {
    paperId: item.id,
    title: item.title,
    doi: item.doi,
    arxivId: item.arxivId,
    pmid: item.pmid,
    normalizedTitle: normalizePaperTitle(item.title),
    terms,
    authors: item.authors.slice(0, 8),
    venue: item.venue,
    reason: options?.reason,
    collectionKey: item.matchedCollectionKey || undefined,
    vector: options?.vector,
    timestamp: options?.timestamp ?? Date.now(),
  };
}

// ── Candidate Merging, Deduplication & Lookback Filtering ──────────────────────

export interface RawFieldPulseCandidate {
  title: string;
  authors: string[];
  publishedDate?: string;
  year?: number;
  venue?: string;
  abstractText?: string;
  url: string;
  openAccessPdfUrl?: string;
  doi?: string;
  arxivId?: string;
  pmid?: string;
  citationCount?: number;
  source: FieldPulseSourceId;
  citesLibraryPapers?: FieldPulseCitedLibraryRef[];
  candidateVector?: number[];
}

export interface LibraryDeduplicationIndex {
  dois: Set<string>;
  arxivIds: Set<string>;
  pmids: Set<string>;
  normalizedTitles: Set<string>;
}

export function buildLibraryDeduplicationIndex(
  items: Array<{
    title?: string;
    doi?: string;
    arxivId?: string;
    pmid?: string;
    url?: string;
    extra?: string;
  }>,
): LibraryDeduplicationIndex {
  const dois = new Set<string>();
  const arxivIds = new Set<string>();
  const pmids = new Set<string>();
  const normalizedTitles = new Set<string>();

  for (const it of items) {
    const doi = normalizeFieldPulseDoi(it.doi);
    if (doi) dois.add(doi);
    const arxiv = normalizeFieldPulseArxivId(it.arxivId ?? it.doi ?? it.url ?? it.extra);
    if (arxiv) arxivIds.add(arxiv);
    const pmid = normalizeFieldPulsePmid(it.pmid ?? it.url ?? it.extra);
    if (pmid) pmids.add(pmid);
    if (it.extra) {
      const m = it.extra.match(/\bDOI:\s*(10\.\d{4,9}\/\S+)/i);
      const extraDoi = normalizeFieldPulseDoi(m?.[1]);
      if (extraDoi) dois.add(extraDoi);
    }
    const normTitle = normalizePaperTitle(it.title);
    if (normTitle.length >= 12) normalizedTitles.add(normTitle);
  }

  return { dois, arxivIds, pmids, normalizedTitles };
}

export function isCandidateInLibrary(
  cand: { doi?: string; arxivId?: string; pmid?: string; title: string },
  index: LibraryDeduplicationIndex,
): boolean {
  const doi = normalizeFieldPulseDoi(cand.doi);
  if (doi && index.dois.has(doi)) return true;
  const arxiv = normalizeFieldPulseArxivId(cand.arxivId ?? cand.doi);
  if (arxiv && index.arxivIds.has(arxiv)) return true;
  const pmid = normalizeFieldPulsePmid(cand.pmid);
  if (pmid && index.pmids.has(pmid)) return true;
  const normTitle = normalizePaperTitle(cand.title);
  if (normTitle.length >= 12 && index.normalizedTitles.has(normTitle)) return true;
  return false;
}

export function isCandidateDismissed(
  cand: { id?: string; doi?: string; arxivId?: string; pmid?: string; title: string },
  dismissed: FieldPulseFeedbackEntry[],
): boolean {
  if (dismissed.length === 0) return false;
  const id = cand.id ?? canonicalizePaperId(cand);
  const doi = normalizeFieldPulseDoi(cand.doi);
  const arxiv = normalizeFieldPulseArxivId(cand.arxivId ?? cand.doi);
  const pmid = normalizeFieldPulsePmid(cand.pmid);
  const normTitle = normalizePaperTitle(cand.title);

  for (const d of dismissed) {
    if (d.paperId === id) return true;
    if (doi && d.doi && d.doi === doi) return true;
    if (arxiv && d.arxivId && d.arxivId === arxiv) return true;
    if (pmid && d.pmid && d.pmid === pmid) return true;
    if (normTitle.length >= 12 && d.normalizedTitle && d.normalizedTitle === normTitle) return true;
  }
  return false;
}

export function parseIsoDateMs(raw: string | undefined | null): number | null {
  if (!raw || typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number.isFinite(ms) ? ms : null;
  }
  const parsed = Date.parse(raw.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

export function isWithinLookbackWindow(
  cand: { publishedDate?: string; year?: number; citesLibraryPapers?: FieldPulseCitedLibraryRef[] },
  lookbackDays: FieldPulseLookbackDays,
  nowMs = Date.now(),
): boolean {
  const cutoffMs = nowMs - (lookbackDays + 2) * 86_400_000; // +2d timezone/indexing grace
  const dateMs = parseIsoDateMs(cand.publishedDate);
  if (dateMs !== null) {
    // Reject obvious future-dated errors beyond 45 days ahead, or strictly older than cutoff
    return dateMs >= cutoffMs && dateMs <= nowMs + 45 * 86_400_000;
  }
  // When only year is known (common in Semantic Scholar search), accept current year (or prior year in Jan)
  if (typeof cand.year === "number" && Number.isFinite(cand.year)) {
    const cutoffYear = new Date(cutoffMs).getUTCFullYear();
    const nowYear = new Date(nowMs).getUTCFullYear();
    return cand.year >= cutoffYear && cand.year <= nowYear + 1;
  }
  return Boolean(cand.citesLibraryPapers && cand.citesLibraryPapers.length > 0);
}

export interface MergedFieldPulseCandidate {
  id: string;
  title: string;
  authors: string[];
  publishedDate?: string;
  year?: number;
  venue?: string;
  abstractText?: string;
  url: string;
  openAccessPdfUrl?: string;
  doi?: string;
  arxivId?: string;
  pmid?: string;
  citationCount?: number;
  sources: FieldPulseSourceId[];
  citesLibraryPapers: FieldPulseCitedLibraryRef[];
  candidateVector?: number[];
}

export function mergeRawCandidates(rawList: RawFieldPulseCandidate[]): MergedFieldPulseCandidate[] {
  const byId = new Map<string, MergedFieldPulseCandidate>();
  const idByDoi = new Map<string, string>();
  const idByArxiv = new Map<string, string>();
  const idByTitle = new Map<string, string>();

  for (const raw of rawList) {
    const title = raw.title.replace(/\s+/g, " ").trim();
    if (!title || title.length < 6) continue;
    const doi = normalizeFieldPulseDoi(raw.doi);
    const arxivId = normalizeFieldPulseArxivId(raw.arxivId ?? raw.doi ?? raw.url);
    const pmid = normalizeFieldPulsePmid(raw.pmid ?? raw.url);
    const normTitle = normalizePaperTitle(title);

    const existingId =
      (doi ? idByDoi.get(doi) : undefined) ??
      (arxivId ? idByArxiv.get(arxivId) : undefined) ??
      (normTitle.length >= 14 ? idByTitle.get(normTitle) : undefined);

    const id = existingId ?? canonicalizePaperId({ doi, arxivId, pmid, title });
    const prev = byId.get(id);

    const resolvedOaPdf =
      raw.openAccessPdfUrl?.trim() ||
      (arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : undefined);

    if (!prev) {
      const merged: MergedFieldPulseCandidate = {
        id,
        title,
        authors: raw.authors.map((a) => a.trim()).filter(Boolean).slice(0, 12),
        publishedDate: raw.publishedDate?.slice(0, 10),
        year: raw.year,
        venue: raw.venue?.trim() || undefined,
        abstractText: raw.abstractText?.trim() || undefined,
        url: raw.url.trim(),
        openAccessPdfUrl: resolvedOaPdf,
        doi,
        arxivId,
        pmid,
        citationCount: raw.citationCount,
        sources: [raw.source],
        citesLibraryPapers: [...(raw.citesLibraryPapers ?? [])],
        candidateVector: raw.candidateVector,
      };
      byId.set(id, merged);
      if (doi) idByDoi.set(doi, id);
      if (arxivId) idByArxiv.set(arxivId, id);
      if (normTitle.length >= 14) idByTitle.set(normTitle, id);
    } else {
      if (!prev.sources.includes(raw.source)) prev.sources.push(raw.source);
      if (!prev.doi && doi) {
        prev.doi = doi;
        idByDoi.set(doi, id);
      }
      if (!prev.arxivId && arxivId) {
        prev.arxivId = arxivId;
        idByArxiv.set(arxivId, id);
      }
      if (!prev.pmid && pmid) prev.pmid = pmid;
      if (!prev.openAccessPdfUrl && resolvedOaPdf) prev.openAccessPdfUrl = resolvedOaPdf;
      if ((!prev.abstractText || prev.abstractText.length < (raw.abstractText?.length ?? 0)) && raw.abstractText) {
        prev.abstractText = raw.abstractText.trim();
      }
      if (!prev.venue && raw.venue) prev.venue = raw.venue.trim();
      if (!prev.publishedDate && raw.publishedDate) prev.publishedDate = raw.publishedDate.slice(0, 10);
      if (!prev.year && raw.year) prev.year = raw.year;
      if (prev.authors.length === 0 && raw.authors.length > 0) {
        prev.authors = raw.authors.map((a) => a.trim()).filter(Boolean).slice(0, 12);
      }
      if (typeof raw.citationCount === "number") {
        prev.citationCount = Math.max(prev.citationCount ?? 0, raw.citationCount);
      }
      if (!prev.candidateVector && raw.candidateVector) {
        prev.candidateVector = raw.candidateVector;
      }
      if (raw.citesLibraryPapers && raw.citesLibraryPapers.length > 0) {
        const seenSeed = new Set(prev.citesLibraryPapers.map((c) => c.itemKey));
        for (const ref of raw.citesLibraryPapers) {
          if (!seenSeed.has(ref.itemKey)) {
            seenSeed.add(ref.itemKey);
            prev.citesLibraryPapers.push(ref);
          }
        }
      }
    }
  }

  return Array.from(byId.values());
}

// ── Personalized Multi-Signal Re-Ranking Engine (FR-29.2) ─────────────────────

export interface RankFieldPulseInput {
  candidates: RawFieldPulseCandidate[];
  collectionProfiles: InternalCollectionProfile[];
  config: FieldPulseConfig;
  libraryIndex: LibraryDeduplicationIndex;
  dismissedPapers: FieldPulseFeedbackEntry[];
  positiveFeedback: FieldPulseFeedbackEntry[];
  bookmarkedPapers: FieldPulseBookmarkedPaper[];
  /** Optional non-sensitive topic keywords extracted locally from Research Persona */
  personaKeywords?: string[];
  /** Optional pre-computed dense vectors keyed by canonical merged candidate ID */
  candidateVectorsById?: Map<string, number[]>;
  nowMs?: number;
}

export interface RankFieldPulseResult {
  items: FieldPulseDigestItem[];
  rankingMode: "semantic_hybrid" | "lexical_bm25";
  deduplicatedInLibrary: number;
  filteredDismissed: number;
  filteredOutsideWindow: number;
}

function matchCustomPhrases(textLower: string, phrases: string[]): string[] {
  const matched: string[] = [];
  for (const phrase of phrases) {
    const clean = phrase.trim().toLowerCase();
    if (!clean) continue;
    if (textLower.includes(clean)) {
      matched.push(phrase.trim());
    }
  }
  return matched;
}

function scoreLexicalCollectionFit(
  candTextLower: string,
  candTermsSet: Set<string>,
  localTermWeights: Map<string, number>,
): { score: number; matchedKeywords: string[] } {
  let weightedHits = 0;
  const hitEntries: Array<{ term: string; w: number }> = [];

  for (const [term, weight] of localTermWeights.entries()) {
    if (term.includes(" ")) {
      if (candTextLower.includes(term)) {
        weightedHits += weight * 1.45;
        hitEntries.push({ term, w: weight * 1.45 });
      }
    } else if (candTermsSet.has(term)) {
      weightedHits += weight;
      hitEntries.push({ term, w: weight });
    }
  }

  // Smooth saturation curve (BM25-inspired): ~28 weighted points => ~78%, 55+ => ~95%
  const rawScore = (weightedHits / (weightedHits + 18)) * 100;
  const matchedKeywords = hitEntries
    .sort((a, b) => b.w - a.w)
    .slice(0, 6)
    .map((e) => e.term);

  return {
    score: Math.min(100, Math.round(rawScore)),
    matchedKeywords,
  };
}

export function buildLexicalWhyItMatters(item: {
  matchedCollectionName: string;
  citesLibraryPapers: FieldPulseCitedLibraryRef[];
  matchedKeywords: string[];
  matchedBoostTopics: string[];
  matchedAuthors: string[];
  matchedVenue?: string;
  usedSemanticVector: boolean;
}): string {
  const clauses: string[] = [];

  if (item.citesLibraryPapers.length === 1) {
    const ref = item.citesLibraryPapers[0]!;
    const shortTitle = ref.title.length > 48 ? `${ref.title.slice(0, 45).trimEnd()}…` : ref.title;
    clauses.push(`Cites your paper "${shortTitle}"${ref.year ? ` (${ref.year})` : ""}`);
  } else if (item.citesLibraryPapers.length > 1) {
    const first = item.citesLibraryPapers[0]!;
    const shortTitle = first.title.length > 36 ? `${first.title.slice(0, 33).trimEnd()}…` : first.title;
    clauses.push(
      `Cites ${item.citesLibraryPapers.length} papers in ${item.matchedCollectionName} (incl. "${shortTitle}")`,
    );
  }

  const topics = Array.from(new Set([...item.matchedBoostTopics, ...item.matchedKeywords])).slice(
    0,
    3,
  );
  if (topics.length > 0) {
    clauses.push(`Matches ${topics.map((t) => `"${t}"`).join(", ")} in ${item.matchedCollectionName}`);
  } else if (item.usedSemanticVector) {
    clauses.push(`High semantic similarity to your ${item.matchedCollectionName} centroid`);
  }

  if (item.matchedAuthors.length > 0) {
    clauses.push(`Tracked author: ${item.matchedAuthors.slice(0, 2).join(", ")}`);
  } else if (item.matchedVenue) {
    clauses.push(`Published in ${item.matchedVenue}`);
  }

  if (clauses.length === 0) {
    return `Relevant recent paper for your ${item.matchedCollectionName} collection.`;
  }
  return `${clauses.slice(0, 2).join(" · ")}.`;
}

export function rankFieldPulseCandidates(input: RankFieldPulseInput): RankFieldPulseResult {
  const nowMs = input.nowMs ?? Date.now();
  const merged = mergeRawCandidates(input.candidates);
  const taste = compileTasteModel(
    input.positiveFeedback,
    input.dismissedPapers,
    input.bookmarkedPapers,
    nowMs,
  );

  const weights = getEffectiveRankingWeights(input.config.personalization);
  const totalWeight = Math.max(
    1,
    weights.topicSemantic + weights.citationLink + weights.authorVenue + weights.recencyImpact,
  );

  const boostTopics = input.config.personalization.boostTopics;
  const mutedTopics = input.config.personalization.mutedTopics;
  const followedAuthorsList = input.config.personalization.followedAuthors
    .map((a) => a.trim())
    .filter(Boolean);
  const preferredVenuesLower = input.config.personalization.preferredVenues
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  const personaKeywordsLower = input.config.personalization.useResearchPersona
    ? (input.personaKeywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean)
    : [];

  // Precompute collection-level authors & venues once outside the candidate loop
  const collectionAuthorsNorm = new Set<string>();
  const collectionVenuesLower = new Set<string>();
  for (const prof of input.collectionProfiles) {
    for (const a of prof.fingerprint.topAuthors) {
      const n = normalizeAuthorName(a.name);
      if (n) collectionAuthorsNorm.add(n);
    }
    for (const v of prof.fingerprint.topVenues) {
      collectionVenuesLower.add(v.name.toLowerCase());
    }
  }

  // Precompute Rocchio-adapted semantic centroids per watched collection
  const adaptedCentroids = new Map<string, number[]>();
  for (const prof of input.collectionProfiles) {
    const adapted = computeRocchioCentroid(
      prof.embeddingCentroid,
      taste.positiveCentroid,
      taste.negativeCentroid,
    );
    if (adapted) {
      adaptedCentroids.set(prof.fingerprint.collectionKey, adapted);
    }
  }

  let deduplicatedInLibrary = 0;
  let filteredDismissed = 0;
  let filteredOutsideWindow = 0;
  let anyUsedSemanticVector = false;

  const ranked: FieldPulseDigestItem[] = [];

  for (const cand of merged) {
    if (isCandidateInLibrary(cand, input.libraryIndex)) {
      deduplicatedInLibrary += 1;
      continue;
    }
    if (isCandidateDismissed(cand, input.dismissedPapers)) {
      filteredDismissed += 1;
      continue;
    }
    if (!isWithinLookbackWindow(cand, input.config.lookbackDays, nowMs)) {
      filteredOutsideWindow += 1;
      continue;
    }

    const candVector = cand.candidateVector ?? input.candidateVectorsById?.get(cand.id);
    const combinedText = `${cand.title} ${cand.abstractText ?? ""} ${cand.venue ?? ""}`;
    const combinedLower = combinedText.toLowerCase();
    const { unigrams, bigrams } = extractKeyTermsFromText(combinedText);
    const candTermsSet = new Set<string>([...unigrams, ...bigrams]);

    // Evaluate against every watched collection and pick the strongest match
    let bestColKey = input.collectionProfiles[0]?.fingerprint.collectionKey ?? "custom";
    let bestColName = input.collectionProfiles[0]?.fingerprint.collectionName ?? "Research Pulse";
    let bestTopicScore = 0;
    let bestEffectiveFit = -1;
    let bestMatchedKeywords: string[] = [];
    let bestUsedSemantic = false;
    const matchedCollectionKeys: string[] = [];

    for (const prof of input.collectionProfiles) {
      const colKey = prof.fingerprint.collectionKey;
      const lex = scoreLexicalCollectionFit(combinedLower, candTermsSet, prof.localTermWeights);

      let colTopicScore = lex.score;
      let usedSemantic = false;
      const centroid = adaptedCentroids.get(colKey);
      if (centroid && candVector && candVector.length === centroid.length) {
        const sim = cosineSimilarity(candVector, centroid);
        // Typical academic embedding cosine similarity sits in [0.22, 0.85]; map cleanly to [0, 100]
        const semScore = Math.max(0, Math.min(100, Math.round(((sim - 0.18) / 0.64) * 100)));
        colTopicScore = Math.round(0.62 * semScore + 0.38 * lex.score);
        usedSemantic = true;
      }

      // Bonus if this candidate directly cites a seed work in this collection
      const citesThisCol = cand.citesLibraryPapers.some((c) => c.collectionKey === colKey);
      const effectiveColFit = colTopicScore + (citesThisCol ? 18 : 0);

      if (effectiveColFit >= 28 || citesThisCol) {
        matchedCollectionKeys.push(colKey);
      }

      if (effectiveColFit > bestEffectiveFit) {
        bestEffectiveFit = effectiveColFit;
        bestColKey = colKey;
        bestColName = prof.fingerprint.collectionName;
        bestTopicScore = colTopicScore;
        bestMatchedKeywords = lex.matchedKeywords;
        bestUsedSemantic = usedSemantic;
      }
    }

    if (matchedCollectionKeys.length === 0 && bestColKey) {
      matchedCollectionKeys.push(bestColKey);
    }
    if (bestUsedSemantic) anyUsedSemanticVector = true;

    // Apply user custom Boost Topics, opt-in Persona keywords, and Muted Topics penalty
    const matchedBoostTopics = matchCustomPhrases(combinedLower, boostTopics);
    const matchedMutedTopics = matchCustomPhrases(combinedLower, mutedTopics);
    const matchedPersonaTerms = matchCustomPhrases(combinedLower, personaKeywordsLower);

    let adjustedTopicScore = bestTopicScore;
    if (matchedBoostTopics.length > 0) {
      adjustedTopicScore = Math.min(100, adjustedTopicScore + Math.min(28, matchedBoostTopics.length * 14));
    }
    if (matchedPersonaTerms.length > 0) {
      adjustedTopicScore = Math.min(100, adjustedTopicScore + Math.min(12, matchedPersonaTerms.length * 5));
    }
    if (matchedMutedTopics.length > 0) {
      adjustedTopicScore = Math.max(0, adjustedTopicScore - Math.min(55, matchedMutedTopics.length * 28));
    }

    // Citation link score (0..100)
    const citesCount = cand.citesLibraryPapers.length;
    const citationLinkScore =
      citesCount === 0 ? 0 : citesCount === 1 ? 70 : citesCount === 2 ? 88 : 100;

    // Author & Venue affinity score (0..100) — track collection-only baseline separately for reversible reranking
    const matchedAuthors: string[] = [];
    const collectionMatchedAuthors: string[] = [];
    let baseAuthorVenueScore = 0;
    let extraAuthorVenueScore = 0;

    for (const author of cand.authors) {
      const norm = normalizeAuthorName(author);
      const isFollowed = followedAuthorsList.some((target) => doesAuthorMatchTarget(author, target));
      const inCollection = collectionAuthorsNorm.has(norm);
      if (inCollection) {
        baseAuthorVenueScore += 36;
        collectionMatchedAuthors.push(author);
      }
      if (isFollowed) {
        // Add delta over collection match (65 total if both, 65 if followed only)
        extraAuthorVenueScore += inCollection ? 29 : 65;
        matchedAuthors.push(author);
      } else if (inCollection) {
        matchedAuthors.push(author);
      } else if (taste.positiveAuthors.has(norm)) {
        extraAuthorVenueScore += 24;
        matchedAuthors.push(author);
      }
    }

    let matchedVenue: string | undefined;
    let collectionMatchedVenue: string | undefined;
    const venueLower = (cand.venue ?? "").toLowerCase();
    if (venueLower) {
      const isPreferred = preferredVenuesLower.some(
        (pv) => venueLower.includes(pv) || pv.includes(venueLower),
      );
      const inColVenue = Array.from(collectionVenuesLower).some(
        (cv) => venueLower.includes(cv) || cv.includes(venueLower),
      );
      if (inColVenue) {
        baseAuthorVenueScore += 22;
        collectionMatchedVenue = cand.venue;
      }
      if (isPreferred) {
        extraAuthorVenueScore += inColVenue ? 20 : 42;
        matchedVenue = cand.venue;
      } else if (inColVenue) {
        matchedVenue = cand.venue;
      } else if (taste.positiveVenues.has(venueLower)) {
        extraAuthorVenueScore += 15;
        matchedVenue = cand.venue;
      }
    }
    baseAuthorVenueScore = Math.min(100, baseAuthorVenueScore);
    const authorVenueScore = Math.min(100, baseAuthorVenueScore + extraAuthorVenueScore);

    // Recency & Impact score (0..100) — keep OA bonus separate from immutable baseline
    const pubMs = parseIsoDateMs(cand.publishedDate);
    let recencyScore = 58;
    if (pubMs !== null) {
      const ageDays = Math.max(0, (nowMs - pubMs) / 86_400_000);
      const ratio = Math.min(1, ageDays / Math.max(1, input.config.lookbackDays));
      recencyScore = Math.round(92 - ratio * 54);
    }
    const citBonus =
      typeof cand.citationCount === "number" && cand.citationCount > 0
        ? Math.min(16, Math.round(Math.log1p(cand.citationCount) * 4.5))
        : 0;
    const baseRecencyImpactScore = Math.min(100, recencyScore + citBonus);
    const oaBonus =
      input.config.personalization.preferOpenAccess && cand.openAccessPdfUrl ? 10 : 0;
    const recencyImpactScore = Math.min(100, baseRecencyImpactScore + oaBonus);

    // Learned online Taste Adjustment (-30..+25)
    let posTasteSum = 0;
    let negTasteSum = 0;
    for (const term of candTermsSet) {
      const p = taste.positiveTerms.get(term);
      if (p) posTasteSum += p;
      const n = taste.negativeTerms.get(term);
      if (n) negTasteSum += n;
    }
    let tasteAdjustment = Math.round(
      Math.min(20, posTasteSum * 3.2) - Math.min(24, negTasteSum * 4.0),
    );
    if (matchedMutedTopics.length > 0) {
      tasteAdjustment -= Math.min(14, matchedMutedTopics.length * 7);
    }
    tasteAdjustment = Math.max(-30, Math.min(25, tasteAdjustment));

    // Weighted overall match score
    const weightedBase =
      (adjustedTopicScore * weights.topicSemantic +
        citationLinkScore * weights.citationLink +
        authorVenueScore * weights.authorVenue +
        recencyImpactScore * weights.recencyImpact) /
      totalWeight;

    // Lift pure-citation discoveries so papers directly citing the user's library never score artificially low
    const citationFloor = citesCount > 0 ? Math.max(weightedBase, 68 + Math.min(16, citesCount * 6)) : weightedBase;
    const relevanceScore = Math.max(1, Math.min(99, Math.round(citationFloor + tasteAdjustment)));

    const breakdown: FieldPulseScoreBreakdown = {
      topicSemantic: adjustedTopicScore,
      citationLink: citationLinkScore,
      authorVenue: authorVenueScore,
      recencyImpact: recencyImpactScore,
      tasteAdjustment,
      usedSemanticVector: bestUsedSemantic,
      baseTopicSemantic: bestTopicScore,
      baseAuthorVenue: baseAuthorVenueScore,
      baseRecencyImpact: baseRecencyImpactScore,
    };

    const whyItMatters = buildLexicalWhyItMatters({
      matchedCollectionName: bestColName,
      citesLibraryPapers: cand.citesLibraryPapers,
      matchedKeywords: bestMatchedKeywords,
      matchedBoostTopics,
      matchedAuthors,
      matchedVenue,
      usedSemanticVector: bestUsedSemantic,
    });

    ranked.push({
      id: cand.id,
      title: cand.title,
      authors: cand.authors,
      publishedDate: cand.publishedDate,
      year: cand.year,
      venue: cand.venue,
      abstractText: cand.abstractText,
      url: cand.url,
      openAccessPdfUrl: cand.openAccessPdfUrl,
      doi: cand.doi,
      arxivId: cand.arxivId,
      pmid: cand.pmid,
      citationCount: cand.citationCount,
      sources: cand.sources,
      relevanceScore,
      scoreBreakdown: breakdown,
      matchedCollectionKey: bestColKey,
      matchedCollectionName: bestColName,
      matchedCollectionKeys,
      matchedKeywords: bestMatchedKeywords,
      matchedBoostTopics,
      matchedAuthors: Array.from(new Set(matchedAuthors)),
      matchedVenue,
      collectionMatchedAuthors: Array.from(new Set(collectionMatchedAuthors)),
      collectionMatchedVenue,
      citesLibraryPapers: cand.citesLibraryPapers,
      whyItMatters,
      whyItMattersSource: "lexical",
      liked: taste.likedPaperIds.has(cand.id),
      bookmarked: taste.bookmarkedPaperIds.has(cand.id),
      discoveredAt: nowMs,
    });
  }

  ranked.sort(
    (a, b) =>
      b.relevanceScore - a.relevanceScore ||
      b.citesLibraryPapers.length - a.citesLibraryPapers.length ||
      (parseIsoDateMs(b.publishedDate) ?? 0) - (parseIsoDateMs(a.publishedDate) ?? 0),
  );

  return {
    items: ranked.slice(0, input.config.personalization.maxDigestItems),
    rankingMode: anyUsedSemanticVector ? "semantic_hybrid" : "lexical_bm25",
    deduplicatedInLibrary,
    filteredDismissed,
    filteredOutsideWindow,
  };
}

/**
 * Re-ranks an already-fetched digest purely offline when the user tweaks personalization
 * presets, weights, boost/muted topics, followed authors, preferred venues, OA toggle,
 * Research Persona toggle, or likes/dismissals.
 *
 * Recomputes every signal deterministically from immutable `base*` scores so repeated tweaks
 * NEVER drift and removing any modifier immediately restores the exact baseline score!
 */
export function rerankDigestOffline(
  digest: FieldPulseDigestRun,
  config: FieldPulseConfig,
  dismissedPapers: FieldPulseFeedbackEntry[],
  positiveFeedback: FieldPulseFeedbackEntry[],
  bookmarkedPapers: FieldPulseBookmarkedPaper[],
  personaKeywords?: string[],
): FieldPulseDigestRun {
  const taste = compileTasteModel(positiveFeedback, dismissedPapers, bookmarkedPapers);
  const weights = getEffectiveRankingWeights(config.personalization);
  const totalWeight = Math.max(
    1,
    weights.topicSemantic + weights.citationLink + weights.authorVenue + weights.recencyImpact,
  );
  const boostTopics = config.personalization.boostTopics;
  const mutedTopics = config.personalization.mutedTopics;
  const followedAuthorsList = config.personalization.followedAuthors
    .map((a) => a.trim())
    .filter(Boolean);
  const preferredVenuesLower = config.personalization.preferredVenues
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  const personaKeywordsLower = config.personalization.useResearchPersona
    ? (personaKeywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean)
    : [];

  const nextItems: FieldPulseDigestItem[] = [];
  for (const item of digest.items) {
    if (isCandidateDismissed(item, dismissedPapers)) continue;
    const textLower = `${item.title} ${item.abstractText ?? ""} ${item.venue ?? ""}`.toLowerCase();
    const { unigrams, bigrams } = extractKeyTermsFromText(textLower);
    const termSet = new Set([...unigrams, ...bigrams]);

    const matchedBoostTopics = matchCustomPhrases(textLower, boostTopics);
    const matchedMutedTopics = matchCustomPhrases(textLower, mutedTopics);
    const matchedPersona = matchCustomPhrases(textLower, personaKeywordsLower);

    // Deterministic, zero-drift topic score from immutable baseline
    const baseTopic = item.scoreBreakdown.baseTopicSemantic ?? item.scoreBreakdown.topicSemantic;
    let topicScore = baseTopic;
    if (matchedBoostTopics.length > 0) {
      topicScore = Math.min(100, topicScore + Math.min(28, matchedBoostTopics.length * 14));
    }
    if (matchedPersona.length > 0) {
      topicScore = Math.min(100, topicScore + Math.min(12, matchedPersona.length * 5));
    }
    if (matchedMutedTopics.length > 0) {
      topicScore = Math.max(0, topicScore - Math.min(55, matchedMutedTopics.length * 28));
    }

    // Deterministic, zero-drift author & venue affinity from immutable collection-only baseline
    const colAuthors = item.collectionMatchedAuthors ?? [];
    const colAuthorsNorm = new Set(colAuthors.map(normalizeAuthorName).filter(Boolean));
    const baseAuthorVenue =
      item.scoreBreakdown.baseAuthorVenue ??
      (colAuthors.length > 0 || item.collectionMatchedVenue ? item.scoreBreakdown.authorVenue : 0);
    let extraAuthorVenue = 0;
    const matchedAuthorsSet = new Set<string>(colAuthors);

    for (const a of item.authors) {
      const norm = normalizeAuthorName(a);
      const isFollowed = followedAuthorsList.some((target) => doesAuthorMatchTarget(a, target));
      const inCol = colAuthorsNorm.has(norm);
      if (isFollowed) {
        extraAuthorVenue += inCol ? 29 : 65;
        matchedAuthorsSet.add(a);
      } else if (!inCol && taste.positiveAuthors.has(norm)) {
        extraAuthorVenue += 24;
        matchedAuthorsSet.add(a);
      }
    }

    const vLower = (item.venue ?? "").toLowerCase();
    let matchedVenue: string | undefined = item.collectionMatchedVenue;
    if (vLower) {
      const isPreferred = preferredVenuesLower.some(
        (pv) => vLower.includes(pv) || pv.includes(vLower),
      );
      if (isPreferred) {
        extraAuthorVenue += item.collectionMatchedVenue ? 20 : 42;
        matchedVenue = item.venue;
      } else if (!item.collectionMatchedVenue && taste.positiveVenues.has(vLower)) {
        extraAuthorVenue += 15;
        matchedVenue = item.venue;
      }
    }
    const authorVenue = Math.min(100, baseAuthorVenue + extraAuthorVenue);
    const matchedAuthors = Array.from(matchedAuthorsSet);

    let posSum = 0;
    let negSum = 0;
    for (const t of termSet) {
      posSum += taste.positiveTerms.get(t) ?? 0;
      negSum += taste.negativeTerms.get(t) ?? 0;
    }
    let tasteAdj = Math.round(Math.min(20, posSum * 3.2) - Math.min(24, negSum * 4.0));
    if (matchedMutedTopics.length > 0) tasteAdj -= Math.min(14, matchedMutedTopics.length * 7);
    tasteAdj = Math.max(-30, Math.min(25, tasteAdj));

    // Deterministic, zero-drift recency/impact score from immutable baseline
    const baseRecency = item.scoreBreakdown.baseRecencyImpact ?? item.scoreBreakdown.recencyImpact;
    const recencyImpact = Math.min(
      100,
      baseRecency + (config.personalization.preferOpenAccess && item.openAccessPdfUrl ? 10 : 0),
    );

    const weightedBase =
      (topicScore * weights.topicSemantic +
        item.scoreBreakdown.citationLink * weights.citationLink +
        authorVenue * weights.authorVenue +
        recencyImpact * weights.recencyImpact) /
      totalWeight;
    const citesCount = item.citesLibraryPapers.length;
    const floor =
      citesCount > 0 ? Math.max(weightedBase, 68 + Math.min(16, citesCount * 6)) : weightedBase;
    const relevanceScore = Math.max(1, Math.min(99, Math.round(floor + tasteAdj)));

    const whyItMatters =
      item.whyItMattersSource === "fast_llm"
        ? item.whyItMatters
        : buildLexicalWhyItMatters({
            matchedCollectionName: item.matchedCollectionName,
            citesLibraryPapers: item.citesLibraryPapers,
            matchedKeywords: item.matchedKeywords,
            matchedBoostTopics,
            matchedAuthors,
            matchedVenue,
            usedSemanticVector: item.scoreBreakdown.usedSemanticVector,
          });

    nextItems.push({
      ...item,
      relevanceScore,
      matchedBoostTopics,
      matchedAuthors,
      matchedVenue,
      whyItMatters,
      liked: taste.likedPaperIds.has(item.id),
      bookmarked: taste.bookmarkedPaperIds.has(item.id),
      scoreBreakdown: {
        ...item.scoreBreakdown,
        topicSemantic: topicScore,
        authorVenue,
        recencyImpact,
        tasteAdjustment: tasteAdj,
        baseTopicSemantic: baseTopic,
        baseAuthorVenue,
        baseRecencyImpact: baseRecency,
      },
    });
  }

  nextItems.sort(
    (a, b) =>
      b.relevanceScore - a.relevanceScore ||
      b.citesLibraryPapers.length - a.citesLibraryPapers.length ||
      (parseIsoDateMs(b.publishedDate) ?? 0) - (parseIsoDateMs(a.publishedDate) ?? 0),
  );

  return {
    ...digest,
    items: nextItems,
  };
}

// ── Optional Fast LLM 1-Line Relevance Summary Helpers ────────────────────────

export function buildFastLlmWhyItMattersPrompt(params: {
  items: FieldPulseDigestItem[];
  responseLanguageInstruction?: string | null;
}): { system: string; user: string } {
  const langLine = params.responseLanguageInstruction
    ? `Write every summary in ${params.responseLanguageInstruction}.`
    : "Write every summary in concise English.";
  const system = [
    "You are an expert research radar editor.",
    "For each candidate paper below, write ONE crisp, specific sentence (max 22 words) explaining why it matters to the researcher's matched Zotero collection, referencing concrete methods, findings, or cited library papers.",
    langLine,
    'Return ONLY a strict JSON object mapping each paper `"id"` to its 1-line summary string, with no markdown fences or extra text.',
  ].join(" ");

  const payload = params.items.slice(0, 12).map((item) => ({
    id: item.id,
    title: item.title,
    collection: item.matchedCollectionName,
    citesLibrary: item.citesLibraryPapers.map((c) => c.title).slice(0, 2),
    matchedTopics: [...item.matchedBoostTopics, ...item.matchedKeywords].slice(0, 4),
    abstractSnippet: (item.abstractText ?? "").slice(0, 320),
  }));

  return {
    system,
    user: JSON.stringify(payload),
  };
}

export function parseFastLlmWhyItMattersResponse(rawText: string): Record<string, string> {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return {};
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim().length >= 8) {
        out[k] = v.replace(/\s+/g, " ").trim().slice(0, 220);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function isWeeklyAutoCheckDue(
  config: FieldPulseConfig,
  lastCheckedAt: number | undefined,
  nowMs = Date.now(),
): boolean {
  if (!config.autoCheckEnabled) return false;
  if (config.watchedCollectionKeys.length === 0) return false;
  if (!lastCheckedAt) return true;
  const intervalMs = config.autoCheckIntervalDays * 86_400_000;
  return nowMs - lastCheckedAt >= intervalMs;
}
