/**
 * Pure TypeScript Core Engine for Epic 36 — Hybrid Zotero + Web Autonomous Deep Research
 * (`/deep-research`: `FR-36.1`, `FR-36.2`, `FR-36.3`).
 *
 * Responsibilities (zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest):
 * 1. Research Plan decomposition (4–7 sub-questions + targeted library/web queries) tailored
 *    to `Technical Literature Survey`, `Method Comparison Report`, or `Grant Background Brief`.
 * 2. Strict step / paper / evidence / prompt-character Budget Guard (`DEFAULT_DEEP_RESEARCH_BUDGET`).
 * 3. Fail-Closed Privacy Guardrail resolution (`FR-36.3`): automatically locks protected scopes
 *    to `library_only` + local LLM (blocking ALL external web queries and cloud LLMs).
 * 4. Provenance-tagged Evidence Ledger merging (`zotero_pdf` vs. `web_paper`), gap-check
 *    detection for 1 targeted follow-up retrieval round, and deduplication of newly discovered
 *    external papers against owned Zotero library holdings.
 * 5. Prompt-cache-friendly long-form synthesis message builder, strict `[N]` Zotero PDF +
 *    `[↗](url "Title")` web citation grounding, partial-on-abort ledger preservation,
 *    deterministic checkpoint serialization, `PaperChatStore` sanitization, and Markdown export.
 */

import {
  extractStructuredCitations,
  findBestPageMatchInBundle,
  pickBestSentenceFromExcerpt,
  type EvidenceSource,
} from "./citations";
import { parseResilientJsonObject } from "./mathTableAudit";
import type {
  CitationAnchor,
  DeepResearchEvidenceItem,
  DeepResearchExternalPaperCandidate,
  DeepResearchOutputFormat,
  DeepResearchPlan,
  DeepResearchReport,
  DeepResearchScope,
  DeepResearchStage,
  DeepResearchSubQuestion,
  DeepResearchTraceStep,
  LlmChatMessage,
  ProviderWebSource,
  TokenUsage,
} from "./types";
import { createUuid } from "./uiHelpers";
import { injectInlineWebSourceMarkers } from "./webSourceMarkers";
import { canonicalizeWebSourceUrl } from "./webSourceUrl";

// ── 1. Budget Guard & Constants ──────────────────────────────────────────────

export interface DeepResearchBudgetConfig {
  minSubQuestions: number;
  maxSubQuestions: number;
  maxLocalPapers: number;
  maxDeepReadPdfs: number;
  maxWebPapers: number;
  maxEvidenceItems: number;
  maxFollowUpRounds: number;
  maxEvidencePromptChars: number;
}

export const DEFAULT_DEEP_RESEARCH_BUDGET: Readonly<DeepResearchBudgetConfig> = {
  minSubQuestions: 4,
  maxSubQuestions: 7,
  maxLocalPapers: 12,
  maxDeepReadPdfs: 8,
  maxWebPapers: 14,
  maxEvidenceItems: 40,
  maxFollowUpRounds: 1,
  maxEvidencePromptChars: 42_000,
};

export interface DeepResearchPrivacyPolicyResult {
  allowed: boolean;
  blockedCloudLlm: boolean;
  effectiveScope: DeepResearchScope;
  allowExternalWeb: boolean;
  privacyLockedToLocal: boolean;
  privacyReasons: string[];
}

export interface LibraryHoldingFingerprint {
  itemKey: string;
  title: string;
  doi?: string;
  arxivId?: string;
  year?: number;
}

export interface DeepResearchCheckpoint {
  schemaVersion: 1;
  savedAt: number;
  plan: DeepResearchPlan;
  stage: DeepResearchStage;
  subQuestions: DeepResearchSubQuestion[];
  evidenceLedger: DeepResearchEvidenceItem[];
  discoveredExternalPapers: DeepResearchExternalPaperCandidate[];
  trace: DeepResearchTraceStep[];
  zoteroPaperCount: number;
  webPaperCount: number;
  pdfsReadCount: number;
  followUpRoundRan: boolean;
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function cleanMultiline(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\r\n/g, "\n").trim().slice(0, maxLen);
}

function normalizeTitleFingerprint(title: string): string {
  return (title || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .trim();
}

function normalizeDoi(doi?: string): string {
  if (!doi) return "";
  return doi
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

function normalizeArxivId(raw?: string): string {
  if (!raw) return "";
  const m = raw.match(/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})/i);
  return m?.[1] ? m[1].toLowerCase() : "";
}

function computeTitleTokenJaccard(a: string, b: string): number {
  const tokA = new Set(
    normalizeTitleFingerprint(a)
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
  const tokB = new Set(
    normalizeTitleFingerprint(b)
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
  if (tokA.size === 0 || tokB.size === 0) return 0;
  let intersect = 0;
  for (const t of tokA) {
    if (tokB.has(t)) intersect += 1;
  }
  const union = tokA.size + tokB.size - intersect;
  return union > 0 ? intersect / union : 0;
}

// ── 2. Fail-Closed Privacy Guardrail Resolution (FR-36.3) ────────────────────

/**
 * Strictly enforces Epic 36 Privacy Guardrails (`FR-36.3`):
 * - If ANY scoped collection or matched item triggers Local-Only Privacy Guardrails:
 *   - Cloud LLMs are BLOCKED (`allowed: false, blockedCloudLlm: true`).
 *   - Local LLMs are ALLOWED, but `effectiveScope` is forcibly locked to `"library_only"` and
 *     `allowExternalWeb` is `false` (blocking ALL OpenAlex / arXiv / Semantic Scholar / PubMed /
 *     Crossref / web fetch calls).
 * - Whenever `requestedScope === "library_only"`, `allowExternalWeb` is strictly `false`.
 */
export function resolveDeepResearchEffectivePrivacy(input: {
  requestedScope: DeepResearchScope;
  isLocalLlm: boolean;
  protectedMatches: ReadonlyArray<{ itemKey: string; title: string; reason?: string }>;
  privacyCheckFailed?: boolean;
}): DeepResearchPrivacyPolicyResult {
  const hasProtected = input.protectedMatches.length > 0 || Boolean(input.privacyCheckFailed);
  const reasons = Array.from(
    new Set(
      [
        ...(input.privacyCheckFailed
          ? ["Privacy metadata could not be verified (fail-closed)"]
          : []),
        ...input.protectedMatches.map((m) => m.reason || `Protected item: ${m.title || m.itemKey}`),
      ].filter(Boolean),
    ),
  );

  if (hasProtected) {
    if (!input.isLocalLlm) {
      return {
        allowed: false,
        blockedCloudLlm: true,
        effectiveScope: "library_only",
        allowExternalWeb: false,
        privacyLockedToLocal: true,
        privacyReasons: reasons,
      };
    }
    return {
      allowed: true,
      blockedCloudLlm: false,
      effectiveScope: "library_only",
      allowExternalWeb: false,
      privacyLockedToLocal: true,
      privacyReasons: reasons,
    };
  }

  const allowExternalWeb = input.requestedScope !== "library_only";
  return {
    allowed: true,
    blockedCloudLlm: false,
    effectiveScope: input.requestedScope,
    allowExternalWeb,
    privacyLockedToLocal: false,
    privacyReasons: [],
  };
}

// ── 3. Research Plan Decomposition (Stage 1) ─────────────────────────────────

export function getDeepResearchFormatLabel(format: DeepResearchOutputFormat): string {
  switch (format) {
    case "comparison":
      return "Method Comparison Report";
    case "grant_brief":
      return "Grant Background Brief";
    default:
      return "Technical Literature Survey";
  }
}

export function buildDeepResearchPlanMessages(input: {
  topic: string;
  scope: DeepResearchScope;
  format: DeepResearchOutputFormat;
  collectionNames?: string[];
  seedTitles?: string[];
  languageInstruction?: string;
}): LlmChatMessage[] {
  const formatGuidance: Record<DeepResearchOutputFormat, string> = {
    survey:
      "Cover problem formulation & taxonomy, foundational & SOTA methods, empirical benchmarks/datasets, key contradictions/trade-offs, and open research gaps.",
    comparison:
      "Cover competing method families, architectural/algorithmic differences, quantitative performance vs. efficiency trade-offs, experimental assumptions/limitations, and practical selection criteria.",
    grant_brief:
      "Cover scientific significance & urgency, current state of the art & consensus, critical unresolved bottlenecks/gaps, methodological opportunities, and high-impact validation directions.",
  };

  const scopeNote =
    input.scope === "library_only"
      ? "Search strictly inside the researcher's private Zotero library (no external web search)."
      : input.collectionNames && input.collectionNames.length > 0
        ? `Combine Zotero collections (${input.collectionNames.join(", ")}) with open academic databases (OpenAlex, arXiv, Semantic Scholar, PubMed, Crossref).`
        : "Combine the researcher's Zotero library with open academic databases (OpenAlex, arXiv, Semantic Scholar, PubMed, Crossref).";

  const systemPrompt = [
    "You are Prism Deep Research Planner, a senior scientific research strategist.",
    "Decompose the user's research topic into 5 concise, non-overlapping, evidence-seeking sub-questions (between 4 and 7 sub-questions).",
    `Output format goal (${getDeepResearchFormatLabel(input.format)}): ${formatGuidance[input.format]}`,
    `Search scope: ${scopeNote}`,
    input.languageInstruction || "",
    "",
    "Return ONLY a single valid JSON object (no markdown fences, no commentary) matching this exact schema:",
    "{",
    '  "subQuestions": [',
    "    {",
    '      "question": "Specific, answerable research sub-question",',
    '      "searchQueries": ["focused academic query 1 (3-8 English keywords)", "focused query 2"]',
    "    }",
    "  ]",
    "}",
    "Rules:",
    "- Keep `searchQueries` concise, high-recall scholarly keyword queries (English academic terminology works best for arXiv/OpenAlex/Semantic Scholar even if `question` is in another language).",
    "- Produce 4 to 6 sharp sub-questions with 1 to 2 distinct searchQueries each.",
  ]
    .filter(Boolean)
    .join("\n");

  const userLines = [`Research Topic: ${input.topic.trim()}`];
  if (input.collectionNames && input.collectionNames.length > 0) {
    userLines.push(`Scoped Zotero Collection(s): ${input.collectionNames.join(", ")}`);
  }
  if (input.seedTitles && input.seedTitles.length > 0) {
    userLines.push(
      `Seed Papers Already Selected:\n${input.seedTitles
        .slice(0, 8)
        .map((t, i) => `${i + 1}. ${t}`)
        .join("\n")}`,
    );
  }

  return [
    { role: "system", parts: [{ type: "text", text: systemPrompt }] },
    { role: "user", parts: [{ type: "text", text: userLines.join("\n\n") }] },
  ];
}

export function createFallbackDeepResearchSubQuestions(
  topic: string,
  format: DeepResearchOutputFormat,
): DeepResearchSubQuestion[] {
  const cleanTopic = cleanText(topic, 180) || "Research Topic";
  const keywords = cleanTopic
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);

  const templates: Record<DeepResearchOutputFormat, Array<{ q: string; q2: string }>> = {
    survey: [
      {
        q: `What are the core problem formulations, taxonomies, and foundational approaches for ${cleanTopic}?`,
        q2: `${keywords} survey taxonomy formulation`,
      },
      {
        q: `What are the leading state-of-the-art methods and architectural innovations in ${cleanTopic}?`,
        q2: `${keywords} state of the art methods`,
      },
      {
        q: `Which benchmarks, datasets, and evaluation metrics are standard in ${cleanTopic}, and what quantitative results are reported?`,
        q2: `${keywords} benchmark evaluation results`,
      },
      {
        q: `Where do existing studies disagree or exhibit trade-offs (accuracy, efficiency, scalability, generalization) in ${cleanTopic}?`,
        q2: `${keywords} trade-offs comparison limitations`,
      },
      {
        q: `What open challenges, unresolved failure modes, and future research directions remain in ${cleanTopic}?`,
        q2: `${keywords} open challenges limitations future work`,
      },
    ],
    comparison: [
      {
        q: `What are the distinct competing paradigms and algorithmic families addressing ${cleanTopic}?`,
        q2: `${keywords} method comparison paradigms`,
      },
      {
        q: `How do these methods compare quantitatively on shared benchmarks, compute cost, and latency?`,
        q2: `${keywords} quantitative benchmark latency efficiency`,
      },
      {
        q: `What key assumptions, hyperparameters, or data requirements differentiate the top approaches in ${cleanTopic}?`,
        q2: `${keywords} assumptions ablation implementation`,
      },
      {
        q: `Under which regimes or edge cases does each method succeed or fail in ${cleanTopic}?`,
        q2: `${keywords} failure modes robustness comparison`,
      },
    ],
    grant_brief: [
      {
        q: `Why is ${cleanTopic} a high-impact scientific or technical bottleneck right now?`,
        q2: `${keywords} motivation significance challenge`,
      },
      {
        q: `What is the established consensus and current state of the art in ${cleanTopic}?`,
        q2: `${keywords} state of the art recent advances`,
      },
      {
        q: `What fundamental limitations or contradictory findings remain unresolved across prior work on ${cleanTopic}?`,
        q2: `${keywords} limitations bottleneck gap`,
      },
      {
        q: `What concrete methodological avenues and validation milestones would decisively advance ${cleanTopic}?`,
        q2: `${keywords} future directions novel framework evaluation`,
      },
    ],
  };

  return templates[format].map((tpl, idx) => ({
    id: `sq-${idx + 1}`,
    question: tpl.q,
    searchQueries: [keywords, tpl.q2].filter(Boolean),
    status: "pending",
    evidenceCount: 0,
  }));
}

export function parseDeepResearchPlanResponse(
  rawText: string,
  topic: string,
  format: DeepResearchOutputFormat,
  budget: DeepResearchBudgetConfig = DEFAULT_DEEP_RESEARCH_BUDGET,
): DeepResearchSubQuestion[] {
  const parsed = parseResilientJsonObject(rawText);
  const rawList = Array.isArray(parsed?.subQuestions)
    ? parsed.subQuestions
    : Array.isArray(parsed?.sub_questions)
      ? parsed.sub_questions
      : [];

  const out: DeepResearchSubQuestion[] = [];
  const seenQuestions = new Set<string>();

  for (const item of rawList) {
    if (out.length >= budget.maxSubQuestions) break;
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const question = cleanText(obj.question ?? obj.title ?? obj.text, 260);
    if (!question || question.length < 10) continue;
    const normKey = question.toLowerCase();
    if (seenQuestions.has(normKey)) continue;
    seenQuestions.add(normKey);

    const rawQueries = Array.isArray(obj.searchQueries)
      ? obj.searchQueries
      : Array.isArray(obj.search_queries)
        ? obj.search_queries
        : Array.isArray(obj.queries)
          ? obj.queries
          : [];
    const searchQueries = Array.from(
      new Set(
        rawQueries
          .map((q) => cleanText(q, 140))
          .filter((q) => q.length >= 3)
          .slice(0, 2),
      ),
    );
    if (searchQueries.length === 0) {
      searchQueries.push(question.slice(0, 110));
    }

    out.push({
      id: `sq-${out.length + 1}`,
      question,
      searchQueries,
      status: "pending",
      evidenceCount: 0,
    });
  }

  if (out.length >= 3) {
    return out;
  }
  return createFallbackDeepResearchSubQuestions(topic, format);
}

export function sanitizeUserEditedSubQuestions(
  subQuestions: readonly DeepResearchSubQuestion[],
  topic: string,
  format: DeepResearchOutputFormat,
  budget: DeepResearchBudgetConfig = DEFAULT_DEEP_RESEARCH_BUDGET,
): DeepResearchSubQuestion[] {
  const cleaned: DeepResearchSubQuestion[] = [];
  for (const sq of subQuestions) {
    if (cleaned.length >= budget.maxSubQuestions) break;
    const q = cleanText(sq.question, 260);
    if (!q || q.length < 4) continue;
    const queries = Array.from(
      new Set(
        (sq.searchQueries ?? [])
          .map((s) => cleanText(s, 140))
          .filter((s) => s.length >= 3),
      ),
    ).slice(0, 2);
    cleaned.push({
      id: sq.id?.trim() || `sq-${cleaned.length + 1}`,
      question: q,
      searchQueries: queries.length > 0 ? queries : [q.slice(0, 110)],
      status: "pending",
      evidenceCount: 0,
    });
  }
  return cleaned.length > 0 ? cleaned : createFallbackDeepResearchSubQuestions(topic, format);
}

// ── 4. Evidence Ledger Merging, Deduplication & Gap Detection ────────────────

/**
 * Deduplicates newly discovered external academic papers against existing Zotero library
 * holdings (by normalized DOI, arXiv ID, and title token similarity >= 0.88) and against
 * duplicate entries within the external list itself.
 */
export function deduplicateExternalPapersAgainstLibrary(
  externalCandidates: readonly DeepResearchExternalPaperCandidate[],
  libraryHoldings: readonly LibraryHoldingFingerprint[],
): DeepResearchExternalPaperCandidate[] {
  const ownedDois = new Set<string>();
  const ownedArxivIds = new Set<string>();
  const ownedExactTitles = new Set<string>();
  for (const h of libraryHoldings) {
    const d = normalizeDoi(h.doi);
    if (d) ownedDois.add(d);
    const a = normalizeArxivId(h.arxivId);
    if (a) ownedArxivIds.add(a);
    const t = normalizeTitleFingerprint(h.title);
    if (t) ownedExactTitles.add(t);
  }

  const isOwnedInLibrary = (cand: DeepResearchExternalPaperCandidate): boolean => {
    const d = normalizeDoi(cand.doi);
    if (d && ownedDois.has(d)) return true;
    const a = normalizeArxivId(cand.arxivId || cand.url);
    if (a && ownedArxivIds.has(a)) return true;
    const normTitle = normalizeTitleFingerprint(cand.title);
    if (normTitle && ownedExactTitles.has(normTitle)) return true;
    for (const h of libraryHoldings) {
      if (computeTitleTokenJaccard(cand.title, h.title) >= 0.88) {
        return true;
      }
    }
    return false;
  };

  const out: DeepResearchExternalPaperCandidate[] = [];
  const seenKeys = new Set<string>();

  for (const raw of externalCandidates) {
    const title = cleanText(raw.title, 260);
    if (!title || title.length < 4) continue;
    const d = normalizeDoi(raw.doi);
    const a = normalizeArxivId(raw.arxivId || raw.url);
    const canonUrl = raw.url ? canonicalizeWebSourceUrl(raw.url) : "";
    const normTitle = normalizeTitleFingerprint(title);

    const dedupKey = d
      ? `doi:${d}`
      : a
        ? `arxiv:${a}`
        : normTitle
          ? `title:${normTitle}`
          : canonUrl
            ? `url:${canonUrl}`
            : "";
    if (!dedupKey || seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const alreadyInZotero = Boolean(raw.alreadyInZotero) || isOwnedInLibrary(raw);
    out.push({
      ...raw,
      id: raw.id || `ext-${out.length + 1}`,
      title,
      authors: (raw.authors ?? []).map((au) => cleanText(au, 80)).filter(Boolean).slice(0, 8),
      alreadyInZotero,
    });
  }

  return out;
}

/**
 * Merges incoming `zotero_pdf` and `web_paper` evidence entries into a bounded, deduplicated
 * Evidence Ledger, combining `subQuestionIds` when the same passage/paper supports multiple
 * sub-questions and keeping verified Zotero PDF evidence ahead of web abstracts.
 */
export function mergeDeepResearchEvidence(
  existing: readonly DeepResearchEvidenceItem[],
  incoming: readonly DeepResearchEvidenceItem[],
  maxItems = DEFAULT_DEEP_RESEARCH_BUDGET.maxEvidenceItems,
): DeepResearchEvidenceItem[] {
  const byKey = new Map<string, DeepResearchEvidenceItem>();

  const makeKey = (item: DeepResearchEvidenceItem): string => {
    if (item.origin === "zotero_pdf" && item.itemKey) {
      return `zotero:${item.itemKey}:p${item.pageNumber ?? 0}`;
    }
    const d = normalizeDoi(item.doi);
    if (d) return `web:doi:${d}`;
    const a = normalizeArxivId(item.arxivId || item.url);
    if (a) return `web:arxiv:${a}`;
    if (item.url) return `web:url:${canonicalizeWebSourceUrl(item.url)}`;
    return `web:title:${normalizeTitleFingerprint(item.title)}`;
  };

  const upsert = (item: DeepResearchEvidenceItem) => {
    const key = makeKey(item);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, {
        ...item,
        subQuestionIds: Array.from(new Set(item.subQuestionIds)),
      });
      return;
    }
    const mergedSq = Array.from(new Set([...prev.subQuestionIds, ...item.subQuestionIds]));
    const betterQuote =
      item.quoteSnippet.length > prev.quoteSnippet.length ? item.quoteSnippet : prev.quoteSnippet;
    const betterFinding =
      item.keyFinding.length > prev.keyFinding.length ? item.keyFinding : prev.keyFinding;
    byKey.set(key, {
      ...prev,
      subQuestionIds: mergedSq,
      quoteSnippet: betterQuote,
      keyFinding: betterFinding,
      verified: prev.verified || item.verified,
      citation: prev.citation ?? item.citation,
      openAccessPdfUrl: prev.openAccessPdfUrl ?? item.openAccessPdfUrl,
      alreadyInZotero: prev.alreadyInZotero || item.alreadyInZotero,
    });
  };

  for (const item of existing) upsert(item);
  for (const item of incoming) upsert(item);

  return Array.from(byKey.values())
    .sort((a, b) => {
      // Prioritize verified local Zotero PDF evidence, then multi-question evidence
      const origA = a.origin === "zotero_pdf" ? 2 : 1;
      const origB = b.origin === "zotero_pdf" ? 2 : 1;
      if (origA !== origB) return origB - origA;
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      return b.subQuestionIds.length - a.subQuestionIds.length;
    })
    .slice(0, maxItems);
}

/**
 * Identifies sub-questions with insufficient evidence (`< minEvidencePerQuestion`) for 1 targeted
 * Gap Check follow-up retrieval round (`FR-36.1`).
 */
export function identifyGapSubQuestions(
  subQuestions: readonly DeepResearchSubQuestion[],
  evidenceLedger: readonly DeepResearchEvidenceItem[],
  minEvidencePerQuestion = 2,
): DeepResearchSubQuestion[] {
  const counts = new Map<string, number>();
  for (const ev of evidenceLedger) {
    for (const sqId of ev.subQuestionIds) {
      counts.set(sqId, (counts.get(sqId) ?? 0) + 1);
    }
  }
  return subQuestions.filter((sq) => (counts.get(sq.id) ?? 0) < minEvidencePerQuestion);
}

export function refreshSubQuestionEvidenceCounts(
  subQuestions: readonly DeepResearchSubQuestion[],
  evidenceLedger: readonly DeepResearchEvidenceItem[],
  filledGapIds?: ReadonlySet<string>,
): DeepResearchSubQuestion[] {
  const counts = new Map<string, number>();
  for (const ev of evidenceLedger) {
    for (const sqId of ev.subQuestionIds) {
      counts.set(sqId, (counts.get(sqId) ?? 0) + 1);
    }
  }
  return subQuestions.map((sq) => {
    const count = counts.get(sq.id) ?? 0;
    const status: DeepResearchSubQuestion["status"] =
      count === 0
        ? "partial"
        : filledGapIds?.has(sq.id)
          ? "gap_filled"
          : count >= 2
            ? "answered"
            : "partial";
    return {
      ...sq,
      evidenceCount: count,
      status,
    };
  });
}

// ── 5. Long-Form Synthesis Prompt & Citation Grounding ───────────────────────

/**
 * Builds the final synthesis prompt with a stable, deterministic system prompt prefix
 * (maximizing Anthropic/OpenAI/Gemini prompt-cache reuse across passes) and strictly bounded
 * provenance-tagged evidence entries (`[1]`, `[2]`, ... for Zotero PDFs; `[↗](url "Title")`
 * for web papers).
 */
export function buildDeepResearchSynthesisMessages(input: {
  topic: string;
  format: DeepResearchOutputFormat;
  effectiveScope: DeepResearchScope;
  collectionNames?: string[];
  subQuestions: readonly DeepResearchSubQuestion[];
  evidenceLedger: readonly DeepResearchEvidenceItem[];
  languageInstruction?: string;
  budget?: DeepResearchBudgetConfig;
}): {
  messages: LlmChatMessage[];
  zoteroEvidenceSources: EvidenceSource[];
  zoteroEvidenceByNumber: Map<number, DeepResearchEvidenceItem>;
  webEvidenceSources: ProviderWebSource[];
} {
  const budget = input.budget ?? DEFAULT_DEEP_RESEARCH_BUDGET;
  const zoteroItems = input.evidenceLedger.filter((e) => e.origin === "zotero_pdf");
  const webItems = input.evidenceLedger.filter((e) => e.origin === "web_paper");

  // Assign deterministic 1-based citation numbers `[1]..[M]` to local Zotero PDF evidence
  const zoteroEvidenceByNumber = new Map<number, DeepResearchEvidenceItem>();
  const zoteroEvidenceSources: EvidenceSource[] = [];
  const zoteroCatalogLines: string[] = [];

  let usedChars = 0;
  zoteroItems.forEach((ev, idx) => {
    const num = idx + 1;
    zoteroEvidenceByNumber.set(num, ev);
    if (ev.itemKey) {
      const pageNum = Math.max(1, ev.pageNumber ?? 1);
      zoteroEvidenceSources.push({
        sourceId: `S${num}`,
        itemKey: ev.itemKey,
        attachmentKey: ev.attachmentKey,
        paperTitle: ev.title,
        authorYear: ev.authorsYear,
        pageNumber: pageNum,
        pageIndex: pageNum - 1,
        excerpt: ev.quoteSnippet || ev.keyFinding,
      });
    }
    const line = `[${num}] ${ev.authorsYear ? `${ev.authorsYear} — ` : ""}${ev.title}${
      ev.pageNumber ? ` (p. ${ev.pageNumber})` : ""
    }\n    Sub-questions: ${ev.subQuestionIds.join(", ") || "general"}\n    Quote: "${ev.quoteSnippet.slice(0, 420)}"\n    Finding: ${ev.keyFinding.slice(0, 420)}`;
    if (usedChars + line.length <= budget.maxEvidencePromptChars * 0.65) {
      zoteroCatalogLines.push(line);
      usedChars += line.length;
    }
  });

  const webEvidenceSources: ProviderWebSource[] = [];
  const webCatalogLines: string[] = [];
  webItems.forEach((ev, idx) => {
    const safeTitle = ev.title.replace(/\s*\|\s*/g, " · ").replace(/["\r\n]/g, "").trim();
    if (ev.url) {
      webEvidenceSources.push({
        title: safeTitle,
        url: ev.url,
        cited: true,
      });
    }
    const line = `[W${idx + 1}] ${ev.authorsYear ? `${ev.authorsYear} — ` : ""}${safeTitle}${
      ev.venue ? ` (${ev.venue})` : ""
    }${ev.url ? `\n    URL: ${ev.url}` : ""}\n    Sub-questions: ${ev.subQuestionIds.join(", ") || "general"}\n    Finding: ${ev.keyFinding.slice(0, 420)}`;
    if (usedChars + line.length <= budget.maxEvidencePromptChars) {
      webCatalogLines.push(line);
      usedChars += line.length;
    }
  });

  const formatOutline: Record<DeepResearchOutputFormat, string> = {
    survey: [
      "1. **Executive Summary** (3–5 sentences synthesizing the headline landscape)",
      "2. **Taxonomy & Methodological Landscape** (structured subsections answering the research sub-questions + an optional compact `mermaid` taxonomy or workflow diagram if helpful)",
      "3. **Comparative Synthesis Table** (Markdown GFM table comparing key methods, datasets/benchmarks, strengths, and limitations — never put unescaped `|` inside link titles)",
      "4. **Key Consensus, Contradictions & Trade-Offs**",
      "5. **Open Research Gaps & Actionable Directions**",
    ].join("\n"),
    comparison: [
      "1. **Executive Verdict & Selection Matrix** (concise takeaway + GFM comparison table across competing methods, metrics, compute/complexity, and assumptions)",
      "2. **Head-to-Head Architectural & Algorithmic Comparison** (mapped directly to the sub-questions)",
      "3. **Empirical Performance vs. Efficiency Trade-Offs**",
      "4. **Failure Modes, Caveats & Practical Recommendations**",
    ].join("\n"),
    grant_brief: [
      "1. **Executive Background & Scientific Significance** (concise, persuasive framing for reviewers)",
      "2. **State of the Art & Established Consensus**",
      "3. **Critical Unresolved Bottlenecks & Evidence Gaps** (including a compact GFM gap/capability matrix)",
      "4. **Strategic Opportunities & High-Impact Validation Milestones**",
    ].join("\n"),
  };

  const systemPrompt = [
    "You are Prism Autonomous Deep Research Synthesizer — an expert academic researcher producing an exhaustive, rigorously grounded, publication-grade synthesis report.",
    "",
    "STRICT CITATION & PROVENANCE RULES:",
    "1. For EVERY claim grounded in a local Zotero library PDF from `ZOTERO LIBRARY EVIDENCE`, cite it inline using its exact numeric badge `[1]`, `[2]`, etc. (e.g., `FedConv reduces communication cost by 40% [1].`). NEVER invent citation numbers that are not in the Zotero evidence list.",
    '2. For EVERY claim grounded in an external web paper from `EXTERNAL ACADEMIC WEB EVIDENCE`, cite it inline at the end of the sentence using `[↗](exact_url "Short Paper Title")` (avoid `|` pipe characters in the title string). NEVER fabricate URLs or DOIs.',
    "3. Distinguish clearly between evidence already verified in the user's Zotero PDFs versus newly discovered external literature. If a sub-question has sparse evidence, explicitly acknowledge the gap instead of speculating.",
    "4. Do NOT emit a raw JSON `<!-- prism-citations -->` block — Prism automatically grounds your `[1]`, `[2]` citations against the verified Zotero PDF Evidence Ledger.",
    "5. Include at least one crisp GFM Markdown comparison table. Keep prose dense, analytical, and free of filler.",
    input.languageInstruction || "",
  ]
    .filter(Boolean)
    .join("\n");

  const userParts: string[] = [
    `# Deep Research Assignment`,
    `- **Topic:** ${input.topic}`,
    `- **Output Format:** ${getDeepResearchFormatLabel(input.format)}`,
    `- **Effective Scope:** ${
      input.effectiveScope === "library_only"
        ? "Zotero Library Only (100% Private)"
        : input.collectionNames && input.collectionNames.length > 0
          ? `Collections (${input.collectionNames.join(", ")}) + Open Academic Web`
          : "Entire Zotero Library + Open Academic Web"
    }`,
    "",
    "## Planned Sub-Questions to Address",
    ...input.subQuestions.map((sq, i) => `${i + 1}. (${sq.id}) ${sq.question}`),
    "",
    "## Required Report Structure",
    formatOutline[input.format],
    "",
    `## ZOTERO LIBRARY EVIDENCE (${zoteroCatalogLines.length} verified passages — cite inline as [1], [2], ...)`,
    zoteroCatalogLines.length > 0
      ? zoteroCatalogLines.join("\n\n")
      : "(No local Zotero library PDF passages matched this topic.)",
  ];

  if (webCatalogLines.length > 0) {
    userParts.push(
      "",
      `## EXTERNAL ACADEMIC WEB EVIDENCE (${webCatalogLines.length} papers — cite inline as [↗](exact_url "Short Title"))`,
      webCatalogLines.join("\n\n"),
    );
  }

  return {
    messages: [
      { role: "system", parts: [{ type: "text", text: systemPrompt }] },
      { role: "user", parts: [{ type: "text", text: userParts.join("\n") }] },
    ],
    zoteroEvidenceSources,
    zoteroEvidenceByNumber,
    webEvidenceSources,
  };
}

/**
 * Extracts a concise 2–3 sentence executive summary from the synthesized Markdown report.
 */
function extractExecutiveSummaryFromMarkdown(markdown: string, fallbackTopic: string): string {
  const withoutHeadings = markdown
    .replace(/```[\s\S]*?```/g, "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 40 && !p.startsWith("#") && !p.startsWith("|") && !p.startsWith("---"));
  const first = withoutHeadings[0] ?? `Deep research synthesis for "${fallbackTopic}".`;
  return cleanText(first.replace(/\[↗\]\([^)]+\)/g, "").replace(/\[\d+\]/g, ""), 420);
}

/**
 * Grounds the synthesized Deep Research report:
 *  - Maps every `[1]`, `[2]` reference in the prose to verified `CitationAnchor`s from the Zotero
 *    PDF Evidence Ledger (clickable green badges with flashing Zotero PDF Reader jumps!).
 *  - Aligns any unlinked external web papers via `injectInlineWebSourceMarkers` and preserves a
 *    clean bottom `**Sources:**` list for external web papers so inline circular link-chain icon
 *    chips sync-highlight with the footer.
 */
export function finalizeDeepResearchReport(input: {
  id?: string;
  plan: DeepResearchPlan;
  rawReportMarkdown: string;
  subQuestions: readonly DeepResearchSubQuestion[];
  evidenceLedger: readonly DeepResearchEvidenceItem[];
  zoteroEvidenceByNumber: Map<number, DeepResearchEvidenceItem>;
  zoteroEvidenceSources: EvidenceSource[];
  webEvidenceSources: ProviderWebSource[];
  discoveredExternalPapers: readonly DeepResearchExternalPaperCandidate[];
  trace: readonly DeepResearchTraceStep[];
  zoteroPaperCount: number;
  webPaperCount: number;
  pdfsReadCount: number;
  followUpRoundRan: boolean;
  libraryID?: number;
  model?: string;
  usage?: TokenUsage;
  durationMs?: number;
}): {
  report: DeepResearchReport;
  citations: CitationAnchor[];
} {
  // 1. Strip any accidental structured citations block & extract/verify Zotero `[N]` citations
  const extracted = extractStructuredCitations(
    input.rawReportMarkdown,
    input.zoteroEvidenceSources,
  );
  let cleanMarkdown = extracted.cleanMarkdown.trim();

  // Build deterministic CitationAnchors for every `[N]` or `[1, 2, 3]` referenced in `cleanMarkdown`
  const citedNumbers = new Set<number>();
  const numRe = /\[(\d{1,3}(?:\s*[,;]\s*\d{1,3})*)\](?!\()/g;
  let m: RegExpExecArray | null;
  while ((m = numRe.exec(cleanMarkdown)) !== null) {
    const parts = (m[1] ?? "").split(/[,;]/);
    for (const part of parts) {
      const n = Number(part.trim());
      if (Number.isInteger(n) && input.zoteroEvidenceByNumber.has(n)) {
        citedNumbers.add(n);
      }
    }
  }

  const citations: CitationAnchor[] = [];
  const seenLabels = new Set<string>();
  const sortedCited = Array.from(citedNumbers).sort((a, b) => a - b);

  for (const num of sortedCited) {
    const ev = input.zoteroEvidenceByNumber.get(num);
    if (!ev || !ev.itemKey) continue;
    const label = String(num);
    if (seenLabels.has(label)) continue;
    seenLabels.add(label);

    if (ev.citation) {
      citations.push({
        ...ev.citation,
        id: `dr-cit-${num}`,
        label,
      });
    } else {
      const pageNum = Math.max(1, ev.pageNumber ?? 1);
      citations.push({
        id: `dr-cit-${num}`,
        label,
        itemKey: ev.itemKey,
        attachmentKey: ev.attachmentKey,
        libraryID: ev.libraryID ?? input.libraryID,
        paperTitle: ev.title,
        authorYear: ev.authorsYear,
        pageNumber: pageNum,
        pageIndex: Math.max(0, pageNum - 1),
        quoteSnippet: ev.quoteSnippet || ev.keyFinding || `Passage on page ${pageNum}.`,
      });
    }
  }

  // Also include any verified anchors extracted from `[p. N]` or `[Author, YYYY, p. N]`
  for (const extraCit of extracted.citations) {
    const extraLabel = extraCit.label?.trim();
    if (extraLabel && !seenLabels.has(extraLabel)) {
      seenLabels.add(extraLabel);
      citations.push(extraCit);
    }
  }

  // 2. Align external web papers inline with `[↗](url "Title")` and append clean `**Sources:**` footer
  if (input.webEvidenceSources.length > 0) {
    const injected = injectInlineWebSourceMarkers(cleanMarkdown, input.webEvidenceSources);
    cleanMarkdown = injected.markdown;

    const hasSourcesSection =
      /(?:^|\n)(?:#{1,6}\s+|\*\*)?(?:web\s+sources?|sources?|references?|参考来源|參考來源|来源|來源|出典|출처)(?:\*\*)?\s*[:：]?(?:\*\*)?(?:\s*$|\s*\[)/im.test(
        cleanMarkdown,
      );
    if (!hasSourcesSection) {
      const sourceLines = input.webEvidenceSources.slice(0, 20).map((src) => {
        const safeTitle = src.title
          .replace(/\s*\|\s*/g, " · ")
          .replace(/[[\]()]/g, "")
          .trim();
        return `- [${safeTitle || src.url}](${src.url})`;
      });
      if (sourceLines.length > 0) {
        cleanMarkdown = `${cleanMarkdown.trimEnd()}\n\n---\n**Sources:**\n${sourceLines.join("\n")}`;
      }
    }
  }

  // Map each Zotero evidence item ID -> its exact 1-based `[N]` citation number from the report
  const numberByEvidenceId = new Map<string, number>();
  for (const [num, evItem] of input.zoteroEvidenceByNumber.entries()) {
    numberByEvidenceId.set(evItem.id, num);
  }

  // Attach verified CitationAnchor back onto zotero_pdf ledger items for click-to-jump inside the Ledger tab
  const enrichedLedger = input.evidenceLedger.map((ev, idx) => {
    if (ev.origin !== "zotero_pdf" || !ev.itemKey) return ev;
    const matchedNum = numberByEvidenceId.get(ev.id);
    const labelStr = matchedNum ? String(matchedNum) : String(idx + 1);
    if (ev.citation) {
      return {
        ...ev,
        citation: {
          ...ev.citation,
          label: labelStr,
        },
      };
    }
    const pageNum = Math.max(1, ev.pageNumber ?? 1);
    return {
      ...ev,
      citation: {
        id: matchedNum ? `dr-cit-${matchedNum}` : `dr-ledger-${idx + 1}`,
        label: labelStr,
        itemKey: ev.itemKey,
        attachmentKey: ev.attachmentKey,
        libraryID: ev.libraryID ?? input.libraryID,
        paperTitle: ev.title,
        authorYear: ev.authorsYear,
        pageNumber: pageNum,
        pageIndex: Math.max(0, pageNum - 1),
        quoteSnippet: ev.quoteSnippet || ev.keyFinding,
      },
    };
  });

  const now = Date.now();
  const titleMatch = cleanMarkdown.match(/^#\s+(.+)$/m);
  const title = cleanText(titleMatch?.[1], 180) || `${getDeepResearchFormatLabel(input.plan.format)}: ${input.plan.topic}`;

  const report: DeepResearchReport = {
    id: input.id || `dr-${createUuid()}`,
    topic: input.plan.topic,
    title,
    scope: input.plan.scope,
    effectiveScope: input.plan.effectiveScope,
    format: input.plan.format,
    collectionKeys: [...input.plan.collectionKeys],
    collectionNames: [...input.plan.collectionNames],
    libraryID: input.libraryID,
    status: "completed",
    executiveSummary: extractExecutiveSummaryFromMarkdown(cleanMarkdown, input.plan.topic),
    reportMarkdown: cleanMarkdown,
    subQuestions: [...input.subQuestions],
    evidenceLedger: enrichedLedger,
    zoteroPaperCount: input.zoteroPaperCount,
    webPaperCount: input.webPaperCount,
    pdfsReadCount: input.pdfsReadCount,
    followUpRoundRan: input.followUpRoundRan,
    discoveredExternalPapers: [...input.discoveredExternalPapers],
    trace: [...input.trace],
    privacyLockedToLocal: input.plan.privacyLockedToLocal,
    privacyReasons: input.plan.privacyReasons,
    model: input.model,
    usage: input.usage,
    durationMs: input.durationMs,
    createdAt: now,
    updatedAt: now,
  };

  return { report, citations };
}

/**
 * Preserves collected Evidence Ledger, discovered external papers, and trace cleanly when a user
 * cancels a Deep Research run mid-execution (`FR-36.2`).
 */
export function buildPartialCancelledDeepResearchReport(input: {
  id?: string;
  plan: DeepResearchPlan;
  subQuestions: readonly DeepResearchSubQuestion[];
  evidenceLedger: readonly DeepResearchEvidenceItem[];
  discoveredExternalPapers: readonly DeepResearchExternalPaperCandidate[];
  trace: readonly DeepResearchTraceStep[];
  zoteroPaperCount: number;
  webPaperCount: number;
  pdfsReadCount: number;
  followUpRoundRan: boolean;
  libraryID?: number;
  model?: string;
  durationMs?: number;
}): {
  report: DeepResearchReport;
  citations: CitationAnchor[];
} {
  const citations: CitationAnchor[] = [];
  const lines: string[] = [
    `# Partial Deep Research Ledger: ${input.plan.topic}`,
    "",
    "> **Run stopped early.** All evidence gathered prior to cancellation has been preserved below and in the **Evidence Ledger** and **Discovered Papers** tabs.",
    "",
  ];

  const zoteroItems = input.evidenceLedger.filter((e) => e.origin === "zotero_pdf");
  const webItems = input.evidenceLedger.filter((e) => e.origin === "web_paper");

  if (zoteroItems.length > 0) {
    lines.push("## Collected Zotero PDF Evidence", "");
    zoteroItems.forEach((ev, idx) => {
      const num = idx + 1;
      const pageNum = Math.max(1, ev.pageNumber ?? 1);
      if (ev.itemKey) {
        citations.push({
          id: `dr-partial-cit-${num}`,
          label: String(num),
          itemKey: ev.itemKey,
          attachmentKey: ev.attachmentKey,
          libraryID: ev.libraryID ?? input.libraryID,
          paperTitle: ev.title,
          authorYear: ev.authorsYear,
          pageNumber: pageNum,
          pageIndex: Math.max(0, pageNum - 1),
          quoteSnippet: ev.quoteSnippet || ev.keyFinding,
        });
      }
      lines.push(
        `- **${ev.title}**${ev.authorsYear ? ` (${ev.authorsYear})` : ""} [${num}]: ${ev.keyFinding}`,
      );
    });
    lines.push("");
  }

  if (webItems.length > 0) {
    lines.push("## Collected External Academic Literature", "");
    for (const ev of webItems) {
      const safeTitle = ev.title.replace(/\s*\|\s*/g, " · ").replace(/["\r\n]/g, "").trim();
      const linkTok = ev.url ? ` [↗](${ev.url} "${safeTitle}")` : "";
      lines.push(
        `- **${safeTitle}**${ev.authorsYear ? ` (${ev.authorsYear})` : ""}: ${ev.keyFinding}${linkTok}`,
      );
    }
    lines.push("");
  }

  const now = Date.now();
  const report: DeepResearchReport = {
    id: input.id || `dr-${createUuid()}`,
    topic: input.plan.topic,
    title: `Partial Deep Research: ${input.plan.topic}`,
    scope: input.plan.scope,
    effectiveScope: input.plan.effectiveScope,
    format: input.plan.format,
    collectionKeys: [...input.plan.collectionKeys],
    collectionNames: [...input.plan.collectionNames],
    libraryID: input.libraryID,
    status: "partial_cancelled",
    executiveSummary: `Stopped early with ${input.evidenceLedger.length} collected evidence items across ${input.zoteroPaperCount} Zotero papers and ${input.webPaperCount} web papers.`,
    reportMarkdown: lines.join("\n").trim(),
    subQuestions: [...input.subQuestions],
    evidenceLedger: [...input.evidenceLedger],
    zoteroPaperCount: input.zoteroPaperCount,
    webPaperCount: input.webPaperCount,
    pdfsReadCount: input.pdfsReadCount,
    followUpRoundRan: input.followUpRoundRan,
    discoveredExternalPapers: [...input.discoveredExternalPapers],
    trace: [...input.trace],
    privacyLockedToLocal: input.plan.privacyLockedToLocal,
    privacyReasons: input.plan.privacyReasons,
    model: input.model,
    durationMs: input.durationMs,
    createdAt: now,
    updatedAt: now,
  };

  return { report, citations };
}

// ── 6. Page Excerpt Extraction Helper for Deep Reading ───────────────────────

/**
 * Extracts the best matching page passage and verbatim quote from an extracted PDF page bundle
 * for a given sub-question / query. Pure TS, reusable in both host and unit tests.
 */
export function selectBestPdfExcerptForSubQuestion(
  pages: ReadonlyArray<{ pageNumber: number; text: string }>,
  query: string,
): { pageNumber: number; quoteSnippet: string; keyFinding: string; verified: boolean } | null {
  if (pages.length === 0) return null;
  const match = findBestPageMatchInBundle(pages, query);
  if (match && match.pageNumber >= 1) {
    const pageObj = pages.find((p) => p.pageNumber === match.pageNumber) ?? pages[0]!;
    const bestSentence =
      pickBestSentenceFromExcerpt(pageObj.text, query) ||
      match.quoteSnippet ||
      pageObj.text.slice(0, 320);
    return {
      pageNumber: match.pageNumber,
      quoteSnippet: cleanText(bestSentence, 380),
      keyFinding: cleanText(match.quoteSnippet || bestSentence, 420),
      verified: true,
    };
  }
  const firstPage = pages[0]!;
  const fallbackSentence = pickBestSentenceFromExcerpt(firstPage.text, query) || firstPage.text.slice(0, 320);
  return {
    pageNumber: Math.max(1, firstPage.pageNumber),
    quoteSnippet: cleanText(fallbackSentence, 380),
    keyFinding: cleanText(fallbackSentence, 420),
    verified: Boolean(fallbackSentence.trim().length >= 20),
  };
}

// ── 7. Deterministic Checkpoint Serialization & Chat Store Sanitization ──────

/**
 * Deterministically serializes an in-flight Deep Research checkpoint (`FR-36.1`) with stable
 * key/array ordering so long runs can pause/resume or inspect intermediate state reliably.
 */
export function serializeDeepResearchCheckpoint(checkpoint: DeepResearchCheckpoint): string {
  const normalized: DeepResearchCheckpoint = {
    schemaVersion: 1,
    savedAt: checkpoint.savedAt,
    plan: {
      ...checkpoint.plan,
      collectionKeys: [...checkpoint.plan.collectionKeys].sort((a, b) => a.localeCompare(b)),
      collectionNames: [...checkpoint.plan.collectionNames],
      subQuestions: checkpoint.plan.subQuestions.map((sq) => ({
        ...sq,
        searchQueries: [...sq.searchQueries],
      })),
    },
    stage: checkpoint.stage,
    subQuestions: checkpoint.subQuestions.map((sq) => ({
      ...sq,
      searchQueries: [...sq.searchQueries],
    })),
    evidenceLedger: [...checkpoint.evidenceLedger].sort((a, b) => a.id.localeCompare(b.id)),
    discoveredExternalPapers: [...checkpoint.discoveredExternalPapers].sort((a, b) =>
      a.id.localeCompare(b.id),
    ),
    trace: [...checkpoint.trace],
    zoteroPaperCount: checkpoint.zoteroPaperCount,
    webPaperCount: checkpoint.webPaperCount,
    pdfsReadCount: checkpoint.pdfsReadCount,
    followUpRoundRan: checkpoint.followUpRoundRan,
  };
  return JSON.stringify(normalized);
}

export function parseDeepResearchCheckpoint(rawJson: string): DeepResearchCheckpoint | null {
  try {
    const parsed = JSON.parse(rawJson) as DeepResearchCheckpoint;
    if (
      !parsed ||
      parsed.schemaVersion !== 1 ||
      !parsed.plan ||
      typeof parsed.plan.topic !== "string" ||
      !Array.isArray(parsed.subQuestions) ||
      !Array.isArray(parsed.evidenceLedger)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const VALID_SCOPES = new Set<DeepResearchScope>([
  "library_only",
  "collections_plus_web",
  "library_plus_web",
]);
const VALID_FORMATS = new Set<DeepResearchOutputFormat>(["survey", "comparison", "grant_brief"]);
const VALID_STAGES = new Set<DeepResearchStage>([
  "resolving",
  "planning",
  "retrieving_library",
  "retrieving_web",
  "reading_pdfs",
  "gap_check",
  "synthesizing",
  "grounding",
]);

/**
 * Sanitizes a persisted `DeepResearchReport` for safe cross-device `PaperChatStore` sync.
 */
export function sanitizeDeepResearchReport(raw: unknown): DeepResearchReport | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const id = cleanText(o.id, 64);
  const topic = cleanText(o.topic, 320);
  if (!id || !topic) return undefined;

  const scope = VALID_SCOPES.has(o.scope as DeepResearchScope)
    ? (o.scope as DeepResearchScope)
    : "library_plus_web";
  const effectiveScope = VALID_SCOPES.has(o.effectiveScope as DeepResearchScope)
    ? (o.effectiveScope as DeepResearchScope)
    : scope;
  const format = VALID_FORMATS.has(o.format as DeepResearchOutputFormat)
    ? (o.format as DeepResearchOutputFormat)
    : "survey";

  const rawSq = Array.isArray(o.subQuestions) ? o.subQuestions : [];
  const subQuestions: DeepResearchSubQuestion[] = [];
  for (const item of rawSq.slice(0, 10)) {
    if (!item || typeof item !== "object") continue;
    const sq = item as Record<string, unknown>;
    const q = cleanText(sq.question, 280);
    if (!q) continue;
    const status =
      sq.status === "active" ||
      sq.status === "answered" ||
      sq.status === "gap_filled" ||
      sq.status === "partial"
        ? sq.status
        : "pending";
    subQuestions.push({
      id: cleanText(sq.id, 32) || `sq-${subQuestions.length + 1}`,
      question: q,
      searchQueries: Array.isArray(sq.searchQueries)
        ? sq.searchQueries.map((s) => cleanText(s, 140)).filter(Boolean).slice(0, 3)
        : [],
      status,
      evidenceCount:
        typeof sq.evidenceCount === "number" && Number.isFinite(sq.evidenceCount)
          ? Math.max(0, Math.floor(sq.evidenceCount))
          : 0,
      findingsSummary: cleanText(sq.findingsSummary, 300) || undefined,
    });
  }

  const rawEv = Array.isArray(o.evidenceLedger) ? o.evidenceLedger : [];
  const evidenceLedger: DeepResearchEvidenceItem[] = [];
  for (const item of rawEv.slice(0, DEFAULT_DEEP_RESEARCH_BUDGET.maxEvidenceItems)) {
    if (!item || typeof item !== "object") continue;
    const ev = item as Record<string, unknown>;
    const evTitle = cleanText(ev.title, 260);
    if (!evTitle) continue;
    evidenceLedger.push({
      id: cleanText(ev.id, 48) || `ev-${evidenceLedger.length + 1}`,
      origin: ev.origin === "web_paper" ? "web_paper" : "zotero_pdf",
      subQuestionIds: Array.isArray(ev.subQuestionIds)
        ? ev.subQuestionIds.map((s) => cleanText(s, 32)).filter(Boolean).slice(0, 8)
        : [],
      title: evTitle,
      authorsYear: cleanText(ev.authorsYear, 120) || undefined,
      authors: Array.isArray(ev.authors)
        ? ev.authors.map((a) => cleanText(a, 80)).filter(Boolean).slice(0, 8)
        : undefined,
      year:
        typeof ev.year === "number" && Number.isFinite(ev.year)
          ? Math.floor(ev.year)
          : undefined,
      venue: cleanText(ev.venue, 120) || undefined,
      doi: cleanText(ev.doi, 120) || undefined,
      arxivId: cleanText(ev.arxivId, 48) || undefined,
      url: cleanText(ev.url, 400) || undefined,
      openAccessPdfUrl: cleanText(ev.openAccessPdfUrl, 400) || undefined,
      sourceEngine: cleanText(ev.sourceEngine, 40) || undefined,
      itemKey: cleanText(ev.itemKey, 48) || undefined,
      attachmentKey: cleanText(ev.attachmentKey, 48) || undefined,
      libraryID:
        typeof ev.libraryID === "number" && Number.isFinite(ev.libraryID)
          ? ev.libraryID
          : undefined,
      pageNumber:
        typeof ev.pageNumber === "number" && Number.isFinite(ev.pageNumber) && ev.pageNumber >= 1
          ? Math.floor(ev.pageNumber)
          : undefined,
      quoteSnippet: cleanText(ev.quoteSnippet, 420),
      keyFinding: cleanText(ev.keyFinding, 460),
      verified: Boolean(ev.verified),
      citation:
        ev.citation && typeof ev.citation === "object"
          ? (ev.citation as CitationAnchor)
          : undefined,
      alreadyInZotero: Boolean(ev.alreadyInZotero),
    });
  }

  const rawExt = Array.isArray(o.discoveredExternalPapers) ? o.discoveredExternalPapers : [];
  const discoveredExternalPapers: DeepResearchExternalPaperCandidate[] = [];
  for (const item of rawExt.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    const ep = item as Record<string, unknown>;
    const epTitle = cleanText(ep.title, 260);
    if (!epTitle) continue;
    discoveredExternalPapers.push({
      id: cleanText(ep.id, 48) || `ext-${discoveredExternalPapers.length + 1}`,
      title: epTitle,
      authors: Array.isArray(ep.authors)
        ? ep.authors.map((a) => cleanText(a, 80)).filter(Boolean).slice(0, 8)
        : [],
      year:
        typeof ep.year === "number" && Number.isFinite(ep.year)
          ? Math.floor(ep.year)
          : undefined,
      venue: cleanText(ep.venue, 120) || undefined,
      doi: cleanText(ep.doi, 120) || undefined,
      arxivId: cleanText(ep.arxivId, 48) || undefined,
      url: cleanText(ep.url, 400) || undefined,
      openAccessPdfUrl: cleanText(ep.openAccessPdfUrl, 400) || undefined,
      abstractText: cleanText(ep.abstractText, 900) || undefined,
      sourceEngine: cleanText(ep.sourceEngine, 40) || undefined,
      reason: cleanText(ep.reason, 220) || undefined,
      alreadyInZotero: Boolean(ep.alreadyInZotero),
    });
  }

  const rawTrace = Array.isArray(o.trace) ? o.trace : [];
  const trace: DeepResearchTraceStep[] = [];
  for (const item of rawTrace.slice(0, 24)) {
    if (!item || typeof item !== "object") continue;
    const tr = item as Record<string, unknown>;
    const label = cleanText(tr.label, 140);
    if (!label) continue;
    trace.push({
      id: cleanText(tr.id, 48) || `tr-${trace.length + 1}`,
      stage: VALID_STAGES.has(tr.stage as DeepResearchStage)
        ? (tr.stage as DeepResearchStage)
        : "planning",
      label,
      detail: cleanText(tr.detail, 240) || undefined,
      status: tr.status === "running" || tr.status === "skipped" ? tr.status : "done",
      count:
        typeof tr.count === "number" && Number.isFinite(tr.count)
          ? Math.max(0, Math.floor(tr.count))
          : undefined,
      timestamp:
        typeof tr.timestamp === "number" && Number.isFinite(tr.timestamp)
          ? tr.timestamp
          : Date.now(),
    });
  }

  const now = Date.now();
  return {
    id,
    topic,
    title: cleanText(o.title, 200) || `Deep Research: ${topic}`,
    scope,
    effectiveScope,
    format,
    collectionKeys: Array.isArray(o.collectionKeys)
      ? o.collectionKeys.map((k) => cleanText(k, 48)).filter(Boolean).slice(0, 12)
      : [],
    collectionNames: Array.isArray(o.collectionNames)
      ? o.collectionNames.map((k) => cleanText(k, 120)).filter(Boolean).slice(0, 12)
      : [],
    libraryID:
      typeof o.libraryID === "number" && Number.isFinite(o.libraryID) ? o.libraryID : undefined,
    status: o.status === "partial_cancelled" ? "partial_cancelled" : "completed",
    executiveSummary: cleanText(o.executiveSummary, 500),
    reportMarkdown: cleanMultiline(o.reportMarkdown, 48_000),
    subQuestions,
    evidenceLedger,
    zoteroPaperCount:
      typeof o.zoteroPaperCount === "number" && Number.isFinite(o.zoteroPaperCount)
        ? Math.max(0, Math.floor(o.zoteroPaperCount))
        : 0,
    webPaperCount:
      typeof o.webPaperCount === "number" && Number.isFinite(o.webPaperCount)
        ? Math.max(0, Math.floor(o.webPaperCount))
        : 0,
    pdfsReadCount:
      typeof o.pdfsReadCount === "number" && Number.isFinite(o.pdfsReadCount)
        ? Math.max(0, Math.floor(o.pdfsReadCount))
        : 0,
    followUpRoundRan: Boolean(o.followUpRoundRan),
    discoveredExternalPapers,
    trace,
    privacyLockedToLocal: Boolean(o.privacyLockedToLocal),
    privacyReasons: Array.isArray(o.privacyReasons)
      ? o.privacyReasons.map((r) => cleanText(r, 180)).filter(Boolean).slice(0, 6)
      : undefined,
    model: cleanText(o.model, 120) || undefined,
    usage: o.usage && typeof o.usage === "object" ? (o.usage as TokenUsage) : undefined,
    durationMs:
      typeof o.durationMs === "number" && Number.isFinite(o.durationMs)
        ? Math.max(0, Math.floor(o.durationMs))
        : undefined,
    createdAt: typeof o.createdAt === "number" && Number.isFinite(o.createdAt) ? o.createdAt : now,
    updatedAt: typeof o.updatedAt === "number" && Number.isFinite(o.updatedAt) ? o.updatedAt : now,
  };
}

export function exportDeepResearchToMarkdown(report: DeepResearchReport): string {
  const headerLines = [
    `# ${report.title}`,
    "",
    `- **Topic:** ${report.topic}`,
    `- **Format:** ${getDeepResearchFormatLabel(report.format)}`,
    `- **Scope:** ${
      report.effectiveScope === "library_only"
        ? "Zotero Library Only (100% Private)"
        : report.collectionNames.length > 0
          ? `${report.collectionNames.join(", ")} + Open Academic Web`
          : "Entire Zotero Library + Open Academic Web"
    }`,
    `- **Coverage:** ${report.zoteroPaperCount} Zotero papers (${report.pdfsReadCount} PDFs read) · ${report.webPaperCount} Web papers · ${report.evidenceLedger.length} evidence entries`,
    "",
    "---",
    "",
    report.reportMarkdown,
  ];

  const externalNew = report.discoveredExternalPapers.filter((p) => !p.alreadyInZotero);
  if (externalNew.length > 0) {
    headerLines.push("", "---", "", "## Newly Discovered External Papers", "");
    for (const p of externalNew) {
      const meta = [p.authors.slice(0, 3).join(", "), p.year, p.venue].filter(Boolean).join(" · ");
      const link = p.url ? ` — [Link](${p.url})` : "";
      const pdf = p.openAccessPdfUrl ? ` · [OA PDF](${p.openAccessPdfUrl})` : "";
      headerLines.push(`- **${p.title}**${meta ? ` (${meta})` : ""}${link}${pdf}`);
    }
  }

  return headerLines.join("\n").trim();
}
