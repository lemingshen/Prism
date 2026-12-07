/**
 * Core Pure-TS Engine for Epic 39 — Verified Research Gap & Novelty Finder (`/research-gaps`)
 * (`FR-39.1`, `FR-39.2`, `FR-39.3`).
 *
 * Zero Zotero, DOM, or Node built-in dependencies so every algorithm is deterministically
 * unit-tested under Vitest:
 * - Chronological sorting (`oldest -> newest`) & year-span calculation
 * - Limitation/Future-Work-prioritized PDF page excerpting under a per-paper char budget
 * - 2-phase LLM prompt builder (Phase 1 verbatim limitation mining + Phase 2 temporal cross-check
 *   against newer papers in the selection AND newer local Tier 1 Semantic Index neighbors)
 * - Resilient JSON parsing + independent verbatim PDF anchor grounding (with page auto-correction)
 * - Sync-safe sanitizer for `PaperChatStore`, Markdown/Docx/Note exporter, Grant/Proposal motivation
 *   drafting prompt builder, and Research Canvas delta-gap seed builder.
 */

import type {
  CitationAnchor,
  ContradictionRadarMatrixHint,
  LlmChatMessage,
  ResearchCanvasSeedPayload,
  ResearchGapEvidenceAnchor,
  ResearchGapNoveltyLevel,
  ResearchGapPaperRef,
  ResearchGapResolutionClaim,
  ResearchGapStatus,
  ResearchGapTheme,
  ResearchGapsPayload,
  ResearchGapsProposalDraft,
} from "./types";

export const MIN_RESEARCH_GAPS_PAPERS = 2;
export const MAX_RESEARCH_GAPS_PAPERS = 30;
export const MAX_RESEARCH_GAPS_NEIGHBORS = 8;

export interface ResearchGapPageTextInput {
  pageNumber: number;
  text: string;
}

export interface ResearchGapPaperInput {
  ref: ResearchGapPaperRef;
  abstractText?: string;
  briefLimitations?: string;
  matrixHint?: ContradictionRadarMatrixHint;
  pages: ResearchGapPageTextInput[];
}

// ── Chronological Ordering & Year Span ──────────────────────────────────────

export function extractFourDigitYear(raw?: string): number | null {
  if (!raw) return null;
  const m = raw.match(/\b(19\d{2}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

/**
 * Sorts papers chronologically from oldest to newest so Phase 2 temporal cross-checking
 * cleanly distinguishes earlier limitations from newer solutions. Papers without a year
 * stay after dated papers in their original relative order.
 */
export function sortPapersChronologically<T extends { year?: string }>(papers: readonly T[]): T[] {
  return papers
    .map((p, idx) => ({ p, idx, yr: extractFourDigitYear(p.year) }))
    .sort((a, b) => {
      if (a.yr !== null && b.yr !== null) {
        if (a.yr !== b.yr) return a.yr - b.yr;
        return a.idx - b.idx;
      }
      if (a.yr !== null) return -1;
      if (b.yr !== null) return 1;
      return a.idx - b.idx;
    })
    .map((x) => x.p);
}

export function computeResearchGapsYearSpan(papers: readonly { year?: string }[]): string | undefined {
  const years = papers
    .map((p) => extractFourDigitYear(p.year))
    .filter((y): y is number => y !== null);
  if (years.length === 0) return undefined;
  const minY = Math.min(...years);
  const maxY = Math.max(...years);
  return minY === maxY ? `${minY}` : `${minY}–${maxY}`;
}

// ── Limitation-Prioritized Compact Paper Excerpting ────────────────────────

const LIMITATION_SIGNAL_PATTERNS: ReadonlyArray<{ re: RegExp; weight: number }> = [
  { re: /\b(?:limitations?|threats?\s+to\s+validity|broader\s+impact)\b/i, weight: 8 },
  { re: /\b(?:future\s+work|future\s+directions?|open\s+(?:problems?|questions?|challenges?))\b/i, weight: 7 },
  { re: /\b(?:discussion|conclusion|concluding\s+remarks?)\b/i, weight: 5 },
  { re: /\b(?:failure\s+(?:modes?|cases?)|caveats?|shortcomings?|drawbacks?|bottlenecks?)\b/i, weight: 5 },
  { re: /\b(?:remains?\s+(?:open|challenging|unsolved|unexplored)|left\s+for\s+future|does\s+not\s+(?:scale|generalize|handle))\b/i, weight: 5 },
  { re: /\b(?:outperforms?|solves?|addresses?|overcomes?|eliminates?|reduces?\s+overhead)\b/i, weight: 3 },
];

const NEIGHBOR_SOLUTION_PATTERNS: ReadonlyArray<{ re: RegExp; weight: number }> = [
  { re: /\b(?:abstract|introduction|contributions?|our\s+method|proposed\s+approach|architecture)\b/i, weight: 6 },
  { re: /\b(?:we\s+(?:propose|introduce|solve|overcome|eliminate|resolve|address)|outperforms?|state-of-the-art)\b/i, weight: 7 },
  { re: /\b(?:experiments?|evaluation|ablation|results?|theorem|convergence|guarantee)\b/i, weight: 4 },
];

function scorePageForGapAnalysis(
  page: ResearchGapPageTextInput,
  totalPages: number,
  isLibraryNeighbor = false,
): number {
  let score = 0;
  // First page (abstract + intro problem framing) and last 3 pages (discussion/limitations/future work)
  if (page.pageNumber === 1) score += isLibraryNeighbor ? 12 : 6;
  if (isLibraryNeighbor && page.pageNumber === 2) score += 7;
  if (totalPages > 2 && page.pageNumber >= totalPages - 2) score += isLibraryNeighbor ? 3 : 6;
  if (totalPages > 4 && page.pageNumber === totalPages - 3) score += isLibraryNeighbor ? 2 : 3;

  // Deprioritize pure bibliography/references pages unless they also contain limitations/discussion
  const trimmed = page.text.trim();
  const looksLikeRefsOnly =
    /^(?:references|bibliography)\b/im.test(trimmed.slice(0, 220)) &&
    !/\b(?:limitations?|future\s+work|conclusion|discussion)\b/i.test(trimmed.slice(0, 800));
  if (looksLikeRefsOnly) score -= 12;

  for (const sig of LIMITATION_SIGNAL_PATTERNS) {
    if (sig.re.test(trimmed)) score += sig.weight;
  }
  if (isLibraryNeighbor) {
    for (const sig of NEIGHBOR_SOLUTION_PATTERNS) {
      if (sig.re.test(trimmed)) score += sig.weight;
    }
  }
  return score;
}

/**
 * Formats a compact, budgeted per-paper evidence block prioritizing Limitations,
 * Discussion, Future Work, Conclusions, and Abstract/Intro while preserving `[p. N]` headers.
 */
export function buildLimitationFocusedPaperExcerpt(
  paper: ResearchGapPaperInput,
  paperCode: string,
  maxChars = 4200,
): string {
  const headerLines: string[] = [];
  const roleTag = paper.ref.isLibraryNeighbor ? " [LIBRARY NEIGHBOR - RESOLUTION CHECK]" : "";
  headerLines.push(
    `[${paperCode}] itemKey=${paper.ref.itemKey} | ${paper.ref.shortLabel}${paper.ref.year ? ` | Year: ${paper.ref.year}` : ""}${roleTag}`,
  );
  headerLines.push(`Title: ${paper.ref.title}`);
  if (paper.ref.venue) headerLines.push(`Venue: ${paper.ref.venue}`);
  if (paper.abstractText?.trim()) {
    headerLines.push(`Abstract: ${paper.abstractText.trim().slice(0, 720)}`);
  }
  if (paper.briefLimitations?.trim()) {
    headerLines.push(`Cached Prism Brief Limitations: ${paper.briefLimitations.trim().slice(0, 420)}`);
  }
  if (paper.matrixHint && paper.matrixHint.cells.length > 0) {
    const hints = paper.matrixHint.cells
      .slice(0, 6)
      .map((c) => `${c.columnName}: ${c.value}${c.pageNumber ? ` (p. ${c.pageNumber})` : ""}`)
      .join(" | ");
    headerLines.push(`Matrix Notes: ${hints.slice(0, 500)}`);
  }

  const headBlock = headerLines.join("\n");
  let budget = Math.max(900, maxChars - headBlock.length - 40);
  const pages = paper.pages ?? [];
  if (pages.length === 0) {
    return `${headBlock}\n[No PDF text extracted — rely strictly on metadata/abstract above.]`;
  }

  const totalPages = pages[pages.length - 1]?.pageNumber ?? pages.length;
  const isNeighbor = Boolean(paper.ref.isLibraryNeighbor);
  const scored = pages
    .map((page, idx) => ({
      page,
      idx,
      score: scorePageForGapAnalysis(page, totalPages, isNeighbor),
    }))
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  const selected: Array<{ pageNumber: number; text: string }> = [];
  for (const entry of scored) {
    if (budget <= 180) break;
    const cleaned = entry.page.text.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const sliceLen = Math.min(cleaned.length, Math.min(1800, budget));
    selected.push({
      pageNumber: entry.page.pageNumber,
      text: cleaned.slice(0, sliceLen),
    });
    budget -= sliceLen + 14;
  }

  selected.sort((a, b) => a.pageNumber - b.pageNumber);
  const pageBlocks = selected.map((s) => `[p. ${s.pageNumber}] ${s.text}`);
  return `${headBlock}\n${pageBlocks.join("\n")}`;
}

// ── Two-Phase Prompt Builders ───────────────────────────────────────────────

export function buildResearchGapsMessages(params: {
  scopeLabel: string;
  targetPapers: ResearchGapPaperInput[];
  neighborPapers?: ResearchGapPaperInput[];
  focusQuery?: string;
  responseLanguageInstruction?: string;
  totalCharBudget?: number;
}): LlmChatMessage[] {
  const orderedTarget = sortPapersChronologically(
    params.targetPapers.map((p) => ({ ...p, year: p.ref.year })),
  );
  const orderedNeighbors = sortPapersChronologically(
    (params.neighborPapers ?? []).map((p) => ({ ...p, year: p.ref.year })),
  );

  const totalBudget = params.totalCharBudget ?? 78_000;
  const targetCount = Math.max(1, orderedTarget.length);
  const neighborCount = orderedNeighbors.length;
  const perTargetChars = Math.max(
    1800,
    Math.min(5400, Math.floor((totalBudget * (neighborCount > 0 ? 0.78 : 0.96)) / targetCount)),
  );
  const perNeighborChars =
    neighborCount > 0
      ? Math.max(1200, Math.min(2800, Math.floor((totalBudget * 0.22) / neighborCount)))
      : 0;

  const targetBlocks = orderedTarget.map((p, idx) =>
    buildLimitationFocusedPaperExcerpt(p, `P${idx + 1}`, perTargetChars),
  );
  const neighborBlocks = orderedNeighbors.map((p, idx) =>
    buildLimitationFocusedPaperExcerpt(p, `N${idx + 1}`, perNeighborChars),
  );

  const langNote = params.responseLanguageInstruction
    ? `\n\nLANGUAGE REQUIREMENT:\n${params.responseLanguageInstruction}\nKeep JSON keys, enum values, itemKey values, and verbatim quotes (\`quote\`) in their original paper language/form, while writing \`title\`, \`summary\`, \`remainingSubGap\`, \`note\`, \`howAddressed\`, \`candidateHypotheses\`, and \`validationChecklist\` in the requested language.`
    : "";

  const systemPrompt = `You are Prism's Verified Research Gap & Novelty Finder Engine.
Perform a rigorous TWO-PHASE analysis over the chronologically ordered papers below:

PHASE 1 — VERBATIM LIMITATION MINING:
Mine concrete, technical limitations, failure modes, assumptions, bottlenecks, and explicitly stated future-work directions from the Target Collection Papers (P1..Pn). Every limitation MUST cite the exact \`itemKey\`, 1-based \`pageNumber\`, and a short VERBATIM \`quote\` (6–26 words copied directly from that paper's \`[p. N]\` text).

PHASE 2 — TEMPORAL RESOLUTION CROSS-CHECK:
Cluster semantically related limitations into 3–8 crisp, non-overlapping research gap themes. Then systematically check NEWER papers in the Target Collection AND any NEWER Library Neighbor papers (N1..Nk) to determine whether an earlier paper's limitation was already addressed:
- \`still_open\`: Cited as unsolved across one or more papers, and NO newer paper in the collection or library neighbors resolves it.
- \`partially_addressed\`: At least one newer paper addresses part of the limitation (cite exact \`itemKey\`, \`pageNumber\`, and verbatim \`quote\` showing what it solved), while a specific concrete sub-gap (\`remainingSubGap\`) remains open.
- \`already_solved\`: Newer paper(s) directly solve or supersede the earlier limitation (cite exact \`itemKey\`, \`pageNumber\`, verbatim \`quote\`, and explain \`howAddressed\`).

STRICT RULES:
1. Return ONLY a single valid JSON object (no markdown fences, no commentary outside JSON).
2. NEVER fabricate an \`itemKey\`, page number, or quote. Every \`quote\` must be copied verbatim from the matching paper's \`[p. N]\` text.
3. For \`still_open\` and \`partially_addressed\` themes, provide 2–3 concrete, falsifiable \`candidateHypotheses\` and 3–4 concrete \`validationChecklist\` items (minimal experiments, ablations, or baselines to prove novelty). For \`already_solved\` themes, \`candidateHypotheses\` and \`validationChecklist\` may be [].
4. Be ruthless about temporal novelty: if a 2024–2026 paper clearly solved a 2022–2023 limitation, classify it honestly as \`already_solved\` or \`partially_addressed\` — saving the researcher from reinventing solved work!

JSON SCHEMA:
{
  "title": "Short report title (e.g., Open Research Gaps in Heterogeneous Federated Learning)",
  "themes": [
    {
      "title": "Specific technical gap theme (not vague)",
      "status": "still_open" | "partially_addressed" | "already_solved",
      "novelty": "high" | "medium" | "low",
      "summary": "2 concise sentences synthesizing what is missing and why it matters.",
      "remainingSubGap": "Required when partially_addressed: exact sub-dimension still unresolved.",
      "limitationEvidence": [
        {
          "itemKey": "EXACT_ITEM_KEY",
          "pageNumber": 8,
          "quote": "verbatim 6-26 word quote copied directly from that paper's [p. N] text",
          "note": "Brief 1-line summary of the stated limitation"
        }
      ],
      "resolutions": [
        {
          "itemKey": "EXACT_NEWER_ITEM_KEY",
          "pageNumber": 4,
          "quote": "verbatim 6-26 word quote copied directly from the newer paper's [p. N] text",
          "howAddressed": "Concise explanation of how this newer paper solved or partially addressed the gap"
        }
      ],
      "candidateHypotheses": [
        "Concrete falsifiable research hypothesis 1",
        "Concrete falsifiable research hypothesis 2"
      ],
      "validationChecklist": [
        "Minimal experiment / dataset / baseline comparison step 1",
        "Ablation or failure-mode stress test step 2"
      ]
    }
  ]
}${langNote}`;

  const focusBlock = params.focusQuery?.trim()
    ? `\n\nRESEARCHER FOCUS ANGLE (prioritize gaps relevant to this angle):\n${params.focusQuery.trim()}`
    : "";

  const neighborSection =
    neighborBlocks.length > 0
      ? `\n\n==================================================\nNEWER LOCAL LIBRARY NEIGHBORS (USE FOR PHASE 2 RESOLUTION CROSS-CHECK)\n==================================================\n${neighborBlocks.join("\n\n---\n\n")}`
      : "";

  const userPrompt = `Analyze "${params.scopeLabel}" (${orderedTarget.length} target papers, chronologically ordered oldest → newest${orderedNeighbors.length > 0 ? `, plus ${orderedNeighbors.length} newer Zotero library neighbors` : ""}).${focusBlock}

==================================================
TARGET PAPERS (CHRONOLOGICALLY ORDERED: OLDEST -> NEWEST)
==================================================
${targetBlocks.join("\n\n---\n\n")}${neighborSection}`;

  return [
    { role: "system", parts: [{ type: "text", text: systemPrompt }] },
    { role: "user", parts: [{ type: "text", text: userPrompt }] },
  ];
}

/**
 * Builds citation-grounded prompts to draft a Grant / Introduction Proposal Motivation
 * paragraph directly from a verified `ResearchGapsPayload`.
 */
export function buildResearchGapsProposalDraftMessages(params: {
  payload: ResearchGapsPayload;
  responseLanguageInstruction?: string;
}): { messages: LlmChatMessage[]; citations: CitationAnchor[] } {
  const exported = exportResearchGapsToMarkdown(params.payload);
  const citations: CitationAnchor[] =
    exported.citations.length > 0
      ? exported.citations
      : params.payload.papers.slice(0, 12).map((p, idx) => ({
          id: `gap-paper-cit-${idx + 1}`,
          itemKey: p.itemKey,
          attachmentKey: p.attachmentKey,
          libraryID: p.libraryID,
          paperTitle: p.title,
          authorYear: p.authorsYear || p.shortLabel,
          pageNumber: 1,
          pageIndex: 0,
          quoteSnippet: p.title,
          label: `${p.shortLabel} · p. 1`,
        }));
  const catalogLines = citations.map(
    (c, idx) =>
      `[${idx + 1}] ${c.authorYear || c.paperTitle || c.itemKey} (p. ${c.pageNumber}): "${c.quoteSnippet}"`,
  );

  const openAndPartial = params.payload.themes.filter((t) => t.status !== "already_solved");
  const solved = params.payload.themes.filter((t) => t.status === "already_solved");

  const themeLines = [
    ...openAndPartial.map(
      (t, i) =>
        `Open/Partial Gap ${i + 1} [${t.status}]: ${t.title}\n  Summary: ${t.summary}${
          t.remainingSubGap ? `\n  Remaining sub-gap: ${t.remainingSubGap}` : ""
        }${
          t.candidateHypotheses.length > 0
            ? `\n  Candidate Hypotheses: ${t.candidateHypotheses.join(" ; ")}`
            : ""
        }`,
    ),
    ...solved.map(
      (t, i) => `Already Addressed Prior Gap ${i + 1}: ${t.title} — ${t.summary}`,
    ),
  ].join("\n\n");

  const langNote = params.responseLanguageInstruction
    ? `\n- ${params.responseLanguageInstruction}`
    : "";

  const systemPrompt = `You are an expert academic grant and top-venue paper writer.
Write a crisp, publication-grade **Research Motivation & Novelty Gap** section (2–3 cohesive paragraphs) suitable for a paper Introduction or Grant Specific Aims / Significance section.

STRICT RULES:
- Cite ONLY facts backed by the numbered VERIFIED CITATION CATALOG below using inline brackets like [1], [2], [1, 3].
- NEVER invent citations or reference numbers outside [1..${citations.length}].
- Clearly contrast what recent work has already solved (demonstrating deep up-to-date awareness) against the exact verified open gaps that motivate the proposed research hypotheses.
- End with a tight 2-sentence thesis/research objective tying together the strongest candidate hypothesis and validation criteria.
- Return clean Markdown prose only (no meta-commentary).${langNote}`;

  const userPrompt = `Scope: ${params.payload.scopeLabel}${params.payload.yearSpan ? ` (${params.payload.yearSpan})` : ""}

VERIFIED RESEARCH GAP FINDINGS:
${themeLines || params.payload.title}

VERIFIED CITATION CATALOG:
${catalogLines.join("\n")}`;

  return {
    messages: [
      { role: "system", parts: [{ type: "text", text: systemPrompt }] },
      { role: "user", parts: [{ type: "text", text: userPrompt }] },
    ],
    citations,
  };
}

// ── Resilient JSON Parsing ─────────────────────────────────────────────────

export function parseResilientResearchGapsJson(rawText: string): Record<string, unknown> | null {
  const trimmed = (rawText ?? "").trim();
  if (!trimmed) return null;

  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const val = JSON.parse(s);
      return val && typeof val === "object" && !Array.isArray(val)
        ? (val as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    const fenced = tryParse(fenceMatch[1].trim());
    if (fenced) return fenced;
  }

  const firstBrace = trimmed.indexOf("{");
  if (firstBrace >= 0) {
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = firstBrace; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inStr) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inStr = false;
        }
      } else {
        if (ch === '"') {
          inStr = true;
        } else if (ch === "{") {
          depth += 1;
        } else if (ch === "}") {
          depth -= 1;
          if (depth === 0) {
            const candidate = tryParse(trimmed.slice(firstBrace, i + 1));
            if (candidate) return candidate;
            break;
          }
        }
      }
    }
  }
  return null;
}

// ── Independent Verbatim Multi-PDF Grounding ───────────────────────────────

function normalizeForMatch(text: string): string {
  return (text ?? "")
    .toLowerCase()
    .replace(/[\u00ad\u200b-\u200d\ufeff]/g, "")
    .replace(/-\s*\n\s*/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeForOverlap(norm: string): string[] {
  return norm.split(" ").filter((t) => t.length >= 2);
}

function computeQuoteMatchScore(normQuote: string, normPage: string): number {
  if (!normQuote || !normPage) return 0;
  if (normPage.includes(normQuote)) return 1.0;

  const qTokens = tokenizeForOverlap(normQuote);
  if (qTokens.length < 2) return 0;

  const windowSize = Math.min(4, qTokens.length);
  let ngramHits = 0;
  const totalWindows = Math.max(1, qTokens.length - windowSize + 1);
  for (let i = 0; i <= qTokens.length - windowSize; i++) {
    const gram = qTokens.slice(i, i + windowSize).join(" ");
    if (normPage.includes(gram)) ngramHits += 1;
  }
  const ngramRatio = ngramHits / totalWindows;
  if (ngramRatio >= 0.4) return Math.min(0.95, 0.72 + ngramRatio * 0.23);

  const pageSet = new Set(tokenizeForOverlap(normPage));
  let matched = 0;
  for (const tok of qTokens) {
    if (pageSet.has(tok)) matched += 1;
  }
  return matched / qTokens.length;
}

interface IndexedPaperForGrounding {
  ref: ResearchGapPaperRef;
  code: string;
  normPages: Array<{ pageNumber: number; normText: string }>;
}

function groundPaperQuote(
  indexed: IndexedPaperForGrounding,
  rawPage: unknown,
  rawQuote: unknown,
): { pageNumber: number; quote: string; verified: boolean } | null {
  const quote = typeof rawQuote === "string" ? rawQuote.trim().replace(/\s+/g, " ") : "";
  const pageNumRaw =
    typeof rawPage === "number"
      ? Math.round(rawPage)
      : typeof rawPage === "string" && /^\d+$/.test(rawPage.trim())
        ? Number(rawPage.trim())
        : 0;
  if (!quote && pageNumRaw <= 0) return null;

  const maxPage =
    indexed.normPages.length > 0
      ? indexed.normPages[indexed.normPages.length - 1]!.pageNumber
      : 0;
  const clampedPage =
    pageNumRaw > 0 && maxPage > 0 ? Math.min(pageNumRaw, maxPage) : Math.max(1, pageNumRaw || 1);

  if (indexed.normPages.length === 0) {
    return { pageNumber: clampedPage, quote: quote.slice(0, 280), verified: false };
  }

  const normQuote = normalizeForMatch(quote);
  if (normQuote.length < 6) {
    return { pageNumber: clampedPage, quote: quote.slice(0, 280), verified: false };
  }

  let bestPage = clampedPage;
  let bestScore = 0;

  // Prefer claimed page if it passes verbatim threshold
  const claimedEntry = indexed.normPages.find((p) => p.pageNumber === clampedPage);
  if (claimedEntry) {
    const score = computeQuoteMatchScore(normQuote, claimedEntry.normText);
    if (score >= 0.74) {
      return { pageNumber: claimedEntry.pageNumber, quote: quote.slice(0, 280), verified: true };
    }
    bestScore = score;
  }

  // Scan all pages in this paper to auto-correct misstated page numbers
  for (const entry of indexed.normPages) {
    const score = computeQuoteMatchScore(normQuote, entry.normText);
    if (score > bestScore) {
      bestScore = score;
      bestPage = entry.pageNumber;
    }
  }

  return {
    pageNumber: bestScore >= 0.74 ? bestPage : clampedPage,
    quote: quote.slice(0, 280),
    verified: bestScore >= 0.74,
  };
}

function asCleanStr(val: unknown, fallback = "", maxLen = 400): string {
  if (typeof val !== "string") return fallback;
  const s = val.trim().replace(/\s+/g, " ");
  return s ? s.slice(0, maxLen) : fallback;
}

function asCleanStrArray(val: unknown, maxItems = 8, maxLen = 260): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of val) {
    if (out.length >= maxItems) break;
    const s = asCleanStr(item, "", maxLen);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

const VALID_STATUSES = new Set<ResearchGapStatus>([
  "still_open",
  "partially_addressed",
  "already_solved",
]);
const VALID_NOVELTY = new Set<ResearchGapNoveltyLevel>(["high", "medium", "low"]);

const STATUS_SORT_WEIGHT: Record<ResearchGapStatus, number> = {
  still_open: 0,
  partially_addressed: 1,
  already_solved: 2,
};

const NOVELTY_SORT_WEIGHT: Record<ResearchGapNoveltyLevel, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/**
 * Parses LLM output into a strictly validated, multi-PDF-grounded `ResearchGapsPayload`
 * and deduplicated `CitationAnchor[]` ready for Zotero Reader jumping.
 */
export function parseAndGroundResearchGapsResponse(params: {
  id: string;
  rawText: string;
  scopeLabel: string;
  libraryID?: number;
  focusQuery?: string;
  targetPapers: ResearchGapPaperInput[];
  neighborPapers?: ResearchGapPaperInput[];
  model?: string;
  privacyLocalOnly?: boolean;
  now?: number;
}): { payload: ResearchGapsPayload; citations: CitationAnchor[] } {
  const now = params.now ?? Date.now();
  const parsed = parseResilientResearchGapsJson(params.rawText) ?? {};

  const orderedTarget = sortPapersChronologically(
    params.targetPapers.map((p) => ({ ...p, year: p.ref.year })),
  );
  const orderedNeighbors = sortPapersChronologically(
    (params.neighborPapers ?? []).map((p) => ({ ...p, year: p.ref.year })),
  );

  const byItemKey = new Map<string, IndexedPaperForGrounding>();
  const byCode = new Map<string, IndexedPaperForGrounding>();
  const allIndexed: IndexedPaperForGrounding[] = [];

  const registerPaper = (paper: ResearchGapPaperInput, code: string) => {
    const entry: IndexedPaperForGrounding = {
      ref: { ...paper.ref },
      code,
      normPages: (paper.pages ?? []).map((pg) => ({
        pageNumber: pg.pageNumber,
        normText: normalizeForMatch(pg.text),
      })),
    };
    byItemKey.set(paper.ref.itemKey, entry);
    byCode.set(code.toUpperCase(), entry);
    allIndexed.push(entry);
  };

  orderedTarget.forEach((p, idx) => registerPaper(p, `P${idx + 1}`));
  orderedNeighbors.forEach((p, idx) => registerPaper(p, `N${idx + 1}`));

  const resolveIndexedPaper = (rawObj: Record<string, unknown>): IndexedPaperForGrounding | null => {
    const keyCandidate = asCleanStr(rawObj.itemKey ?? rawObj.paperKey ?? rawObj.key, "", 64);
    if (keyCandidate && byItemKey.has(keyCandidate)) {
      return byItemKey.get(keyCandidate)!;
    }
    const codeCandidate = asCleanStr(rawObj.paperCode ?? rawObj.code, "", 16).toUpperCase();
    if (codeCandidate && byCode.has(codeCandidate)) {
      return byCode.get(codeCandidate)!;
    }
    if (keyCandidate && byCode.has(keyCandidate.toUpperCase())) {
      return byCode.get(keyCandidate.toUpperCase())!;
    }
    const paperHint = asCleanStr(
      rawObj.paperShortLabel ?? rawObj.paperTitle ?? rawObj.paper,
      "",
      160,
    ).toLowerCase();
    if (paperHint) {
      const matched = allIndexed.find(
        (p) =>
          p.ref.shortLabel.toLowerCase().includes(paperHint) ||
          p.ref.title.toLowerCase().includes(paperHint) ||
          paperHint.includes(p.ref.shortLabel.toLowerCase()),
      );
      if (matched) return matched;
    }
    return null;
  };

  let totalAnchors = 0;
  let verifiedAnchors = 0;
  const citations: CitationAnchor[] = [];
  const seenCitKeys = new Set<string>();

  const registerCitation = (
    ref: ResearchGapPaperRef,
    pageNumber: number,
    quote: string,
  ): void => {
    const dedup = `${ref.itemKey}|${pageNumber}|${quote.slice(0, 48).toLowerCase()}`;
    if (seenCitKeys.has(dedup)) return;
    seenCitKeys.add(dedup);
    citations.push({
      id: `gap-cit-${citations.length + 1}`,
      itemKey: ref.itemKey,
      attachmentKey: ref.attachmentKey,
      libraryID: ref.libraryID,
      paperTitle: ref.title,
      authorYear: ref.authorsYear,
      pageNumber,
      pageIndex: Math.max(0, pageNumber - 1),
      quoteSnippet: quote || ref.title,
      label: `${ref.shortLabel} · p. ${pageNumber}`,
    });
  };

  const rawThemes = Array.isArray(parsed.themes) ? parsed.themes : [];
  const themes: ResearchGapTheme[] = [];

  for (let i = 0; i < rawThemes.length && themes.length < 12; i++) {
    const tRaw = rawThemes[i] as Record<string, unknown> | null;
    if (!tRaw || typeof tRaw !== "object") continue;

    const title = asCleanStr(tRaw.title, "", 180);
    const summary = asCleanStr(tRaw.summary, "", 600);
    if (!title && !summary) continue;

    const rawStatus = asCleanStr(tRaw.status, "still_open", 32).toLowerCase() as ResearchGapStatus;
    let status: ResearchGapStatus = VALID_STATUSES.has(rawStatus) ? rawStatus : "still_open";

    const rawNovelty = asCleanStr(tRaw.novelty, "medium", 16).toLowerCase() as ResearchGapNoveltyLevel;
    const novelty: ResearchGapNoveltyLevel = VALID_NOVELTY.has(rawNovelty) ? rawNovelty : "medium";

    // Ground limitation evidence
    const rawEvidence = Array.isArray(tRaw.limitationEvidence) ? tRaw.limitationEvidence : [];
    const limitationEvidence: ResearchGapEvidenceAnchor[] = [];
    const seenLimKeys = new Set<string>();
    for (const evRaw of rawEvidence) {
      if (limitationEvidence.length >= 10) break;
      if (!evRaw || typeof evRaw !== "object") continue;
      const ev = evRaw as Record<string, unknown>;
      const indexed = resolveIndexedPaper(ev);
      if (!indexed) continue;
      const grounded = groundPaperQuote(indexed, ev.pageNumber ?? ev.page, ev.quote);
      if (!grounded) continue;
      const dedup = `${indexed.ref.itemKey}|${grounded.pageNumber}|${grounded.quote.slice(0, 40).toLowerCase()}`;
      if (seenLimKeys.has(dedup)) continue;
      seenLimKeys.add(dedup);

      totalAnchors += 1;
      if (grounded.verified) verifiedAnchors += 1;
      registerCitation(indexed.ref, grounded.pageNumber, grounded.quote);

      limitationEvidence.push({
        itemKey: indexed.ref.itemKey,
        attachmentKey: indexed.ref.attachmentKey,
        libraryID: indexed.ref.libraryID,
        paperShortLabel: indexed.ref.shortLabel,
        year: indexed.ref.year,
        pageNumber: grounded.pageNumber,
        quote: grounded.quote,
        verified: grounded.verified,
        note: asCleanStr(ev.note, "", 240) || undefined,
      });
    }

    // Ground temporal resolutions (with chronological direction & self-resolution sanity checks)
    const rawResolutions = Array.isArray(tRaw.resolutions) ? tRaw.resolutions : [];
    const resolutions: ResearchGapResolutionClaim[] = [];
    const seenResKeys = new Set<string>();
    const evidenceYears = limitationEvidence
      .map((ev) => extractFourDigitYear(ev.year))
      .filter((y): y is number => y !== null);
    const earliestLimitationYear = evidenceYears.length > 0 ? Math.min(...evidenceYears) : null;
    const singleEvidenceItemKey =
      limitationEvidence.length === 1 ? limitationEvidence[0]!.itemKey : null;

    for (const resRaw of rawResolutions) {
      if (resolutions.length >= 6) break;
      if (!resRaw || typeof resRaw !== "object") continue;
      const r = resRaw as Record<string, unknown>;
      const indexed = resolveIndexedPaper(r);
      if (!indexed) continue;
      // Reject self-resolution tautology when only one paper stated the limitation
      if (singleEvidenceItemKey && indexed.ref.itemKey === singleEvidenceItemKey) continue;
      // Reject strictly older paper claiming to resolve a strictly newer limitation
      const resYear = extractFourDigitYear(indexed.ref.year);
      if (earliestLimitationYear !== null && resYear !== null && resYear < earliestLimitationYear) {
        continue;
      }
      const grounded = groundPaperQuote(indexed, r.pageNumber ?? r.page, r.quote);
      if (!grounded) continue;
      const dedup = `${indexed.ref.itemKey}|${grounded.pageNumber}|${grounded.quote.slice(0, 40).toLowerCase()}`;
      if (seenResKeys.has(dedup)) continue;
      seenResKeys.add(dedup);

      totalAnchors += 1;
      if (grounded.verified) verifiedAnchors += 1;
      registerCitation(indexed.ref, grounded.pageNumber, grounded.quote);

      resolutions.push({
        itemKey: indexed.ref.itemKey,
        attachmentKey: indexed.ref.attachmentKey,
        libraryID: indexed.ref.libraryID,
        paperShortLabel: indexed.ref.shortLabel,
        year: indexed.ref.year,
        pageNumber: grounded.pageNumber,
        quote: grounded.quote,
        verified: grounded.verified,
        howAddressed: asCleanStr(
          r.howAddressed ?? r.explanation,
          "Addresses this limitation.",
          360,
        ),
        isLibraryNeighbor: indexed.ref.isLibraryNeighbor,
      });
    }

    // Consistency guardrail: if model claimed already_solved/partially_addressed with zero valid resolutions, downgrade to still_open
    if ((status === "already_solved" || status === "partially_addressed") && resolutions.length === 0) {
      status = "still_open";
    }

    const remainingSubGap =
      status === "partially_addressed"
        ? asCleanStr(tRaw.remainingSubGap, "", 360) || undefined
        : undefined;

    themes.push({
      id: `gap-${i + 1}`,
      title: title || summary.slice(0, 90),
      status,
      novelty,
      summary: summary || title,
      remainingSubGap,
      limitationEvidence,
      resolutions,
      candidateHypotheses: asCleanStrArray(tRaw.candidateHypotheses, 5, 320),
      validationChecklist: asCleanStrArray(tRaw.validationChecklist, 6, 260),
    });
  }

  themes.sort(
    (a, b) =>
      STATUS_SORT_WEIGHT[a.status] - STATUS_SORT_WEIGHT[b.status] ||
      NOVELTY_SORT_WEIGHT[a.novelty] - NOVELTY_SORT_WEIGHT[b.novelty] ||
      b.limitationEvidence.length - a.limitationEvidence.length,
  );

  const stillOpenCount = themes.filter((t) => t.status === "still_open").length;
  const partiallyAddressedCount = themes.filter((t) => t.status === "partially_addressed").length;
  const alreadySolvedCount = themes.filter((t) => t.status === "already_solved").length;

  const allPaperRefs: ResearchGapPaperRef[] = [
    ...orderedTarget.map((p) => ({ ...p.ref })),
    ...orderedNeighbors.map((p) => ({ ...p.ref, isLibraryNeighbor: true })),
  ];

  const payload: ResearchGapsPayload = {
    id: params.id,
    title: asCleanStr(parsed.title, "", 160) || `Research Gaps — ${params.scopeLabel}`,
    scopeLabel: params.scopeLabel,
    ...(typeof params.libraryID === "number" ? { libraryID: params.libraryID } : {}),
    ...(params.focusQuery?.trim() ? { focusQuery: params.focusQuery.trim() } : {}),
    yearSpan: computeResearchGapsYearSpan(allPaperRefs),
    papers: allPaperRefs,
    libraryNeighborCount: orderedNeighbors.length,
    themes,
    stillOpenCount,
    partiallyAddressedCount,
    alreadySolvedCount,
    verifiedAnchorCount: verifiedAnchors,
    totalAnchorCount: totalAnchors,
    ...(params.privacyLocalOnly ? { privacyLocalOnly: true } : {}),
    ...(params.model ? { model: params.model } : {}),
    createdAt: now,
    updatedAt: now,
  };

  return { payload, citations };
}

// ── Persistence Sanitizer (PaperChatStore Sync Safe) ───────────────────────

function sanitizePaperRef(raw: unknown): ResearchGapPaperRef | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const itemKey = typeof o.itemKey === "string" ? o.itemKey.trim() : "";
  const title = typeof o.title === "string" ? o.title.trim() : "";
  if (!itemKey || !title) return null;
  return {
    itemKey,
    ...(typeof o.attachmentKey === "string" && o.attachmentKey
      ? { attachmentKey: o.attachmentKey }
      : {}),
    ...(typeof o.libraryID === "number" ? { libraryID: o.libraryID } : {}),
    title: title.slice(0, 320),
    authorsYear: typeof o.authorsYear === "string" ? o.authorsYear.slice(0, 140) : "",
    shortLabel:
      typeof o.shortLabel === "string" && o.shortLabel.trim()
        ? o.shortLabel.slice(0, 140)
        : title.slice(0, 80),
    ...(typeof o.year === "string" && o.year ? { year: o.year.slice(0, 16) } : {}),
    ...(typeof o.venue === "string" && o.venue ? { venue: o.venue.slice(0, 140) } : {}),
    ...(typeof o.pageCount === "number" && o.pageCount > 0
      ? { pageCount: Math.round(o.pageCount) }
      : {}),
    ...(o.isLibraryNeighbor ? { isLibraryNeighbor: true } : {}),
  };
}

function sanitizeEvidenceAnchor(raw: unknown): ResearchGapEvidenceAnchor | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const itemKey = typeof o.itemKey === "string" ? o.itemKey.trim() : "";
  const pageNumber =
    typeof o.pageNumber === "number" && o.pageNumber > 0 ? Math.round(o.pageNumber) : 1;
  if (!itemKey) return null;
  return {
    itemKey,
    ...(typeof o.attachmentKey === "string" && o.attachmentKey
      ? { attachmentKey: o.attachmentKey }
      : {}),
    ...(typeof o.libraryID === "number" ? { libraryID: o.libraryID } : {}),
    paperShortLabel: asCleanStr(o.paperShortLabel, itemKey, 140),
    ...(typeof o.year === "string" && o.year ? { year: o.year.slice(0, 16) } : {}),
    pageNumber,
    quote: asCleanStr(o.quote, "", 280),
    verified: Boolean(o.verified),
    ...(typeof o.note === "string" && o.note.trim() ? { note: o.note.trim().slice(0, 240) } : {}),
  };
}

function sanitizeResolutionClaim(raw: unknown): ResearchGapResolutionClaim | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const itemKey = typeof o.itemKey === "string" ? o.itemKey.trim() : "";
  const pageNumber =
    typeof o.pageNumber === "number" && o.pageNumber > 0 ? Math.round(o.pageNumber) : 1;
  if (!itemKey) return null;
  return {
    itemKey,
    ...(typeof o.attachmentKey === "string" && o.attachmentKey
      ? { attachmentKey: o.attachmentKey }
      : {}),
    ...(typeof o.libraryID === "number" ? { libraryID: o.libraryID } : {}),
    paperShortLabel: asCleanStr(o.paperShortLabel, itemKey, 140),
    ...(typeof o.year === "string" && o.year ? { year: o.year.slice(0, 16) } : {}),
    pageNumber,
    quote: asCleanStr(o.quote, "", 280),
    verified: Boolean(o.verified),
    howAddressed: asCleanStr(o.howAddressed, "Addresses this limitation.", 360),
    ...(o.isLibraryNeighbor ? { isLibraryNeighbor: true } : {}),
  };
}

function sanitizeProposalDraft(raw: unknown): ResearchGapsProposalDraft | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const markdown = typeof o.markdown === "string" ? o.markdown.trim() : "";
  if (!markdown) return undefined;
  const citations: CitationAnchor[] = Array.isArray(o.citations)
    ? o.citations
        .slice(0, 60)
        .filter((c): c is CitationAnchor => Boolean(c && typeof c === "object" && typeof (c as CitationAnchor).itemKey === "string"))
    : [];
  return {
    markdown: markdown.slice(0, 14_000),
    citations,
    generatedAt: typeof o.generatedAt === "number" ? o.generatedAt : Date.now(),
    ...(typeof o.model === "string" && o.model ? { model: o.model.slice(0, 120) } : {}),
  };
}

export function sanitizeResearchGapsPayload(raw: unknown): ResearchGapsPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" && o.id.trim() ? o.id.trim() : "";
  const scopeLabel = typeof o.scopeLabel === "string" && o.scopeLabel.trim() ? o.scopeLabel.trim() : "";
  if (!id || !scopeLabel) return null;

  const papers: ResearchGapPaperRef[] = Array.isArray(o.papers)
    ? o.papers
        .slice(0, MAX_RESEARCH_GAPS_PAPERS + MAX_RESEARCH_GAPS_NEIGHBORS)
        .map(sanitizePaperRef)
        .filter((p): p is ResearchGapPaperRef => Boolean(p))
    : [];

  const themes: ResearchGapTheme[] = Array.isArray(o.themes)
    ? o.themes
        .slice(0, 12)
        .map((t, idx): ResearchGapTheme | null => {
          if (!t || typeof t !== "object") return null;
          const to = t as Record<string, unknown>;
          const statusRaw = typeof to.status === "string" ? to.status : "still_open";
          const status: ResearchGapStatus = VALID_STATUSES.has(statusRaw as ResearchGapStatus)
            ? (statusRaw as ResearchGapStatus)
            : "still_open";
          const noveltyRaw = typeof to.novelty === "string" ? to.novelty : "medium";
          const novelty: ResearchGapNoveltyLevel = VALID_NOVELTY.has(
            noveltyRaw as ResearchGapNoveltyLevel,
          )
            ? (noveltyRaw as ResearchGapNoveltyLevel)
            : "medium";
          const title = asCleanStr(to.title, `Gap ${idx + 1}`, 180);
          return {
            id: typeof to.id === "string" && to.id ? to.id : `gap-${idx + 1}`,
            title,
            status,
            novelty,
            summary: asCleanStr(to.summary, title, 600),
            ...(typeof to.remainingSubGap === "string" && to.remainingSubGap.trim()
              ? { remainingSubGap: to.remainingSubGap.trim().slice(0, 360) }
              : {}),
            limitationEvidence: Array.isArray(to.limitationEvidence)
              ? to.limitationEvidence
                  .slice(0, 10)
                  .map(sanitizeEvidenceAnchor)
                  .filter((e): e is ResearchGapEvidenceAnchor => Boolean(e))
              : [],
            resolutions: Array.isArray(to.resolutions)
              ? to.resolutions
                  .slice(0, 6)
                  .map(sanitizeResolutionClaim)
                  .filter((r): r is ResearchGapResolutionClaim => Boolean(r))
              : [],
            candidateHypotheses: asCleanStrArray(to.candidateHypotheses, 5, 320),
            validationChecklist: asCleanStrArray(to.validationChecklist, 6, 260),
          };
        })
        .filter((x): x is ResearchGapTheme => Boolean(x))
    : [];

  const stillOpenCount = themes.filter((t) => t.status === "still_open").length;
  const partiallyAddressedCount = themes.filter((t) => t.status === "partially_addressed").length;
  const alreadySolvedCount = themes.filter((t) => t.status === "already_solved").length;

  return {
    id,
    title: asCleanStr(o.title, `Research Gaps — ${scopeLabel}`, 160),
    scopeLabel: scopeLabel.slice(0, 180),
    ...(typeof o.libraryID === "number" ? { libraryID: o.libraryID } : {}),
    ...(typeof o.focusQuery === "string" && o.focusQuery.trim()
      ? { focusQuery: o.focusQuery.trim().slice(0, 300) }
      : {}),
    ...(typeof o.yearSpan === "string" && o.yearSpan.trim()
      ? { yearSpan: o.yearSpan.trim().slice(0, 24) }
      : {}),
    papers,
    libraryNeighborCount:
      typeof o.libraryNeighborCount === "number" && o.libraryNeighborCount >= 0
        ? Math.round(o.libraryNeighborCount)
        : papers.filter((p) => p.isLibraryNeighbor).length,
    themes,
    stillOpenCount,
    partiallyAddressedCount,
    alreadySolvedCount,
    verifiedAnchorCount:
      typeof o.verifiedAnchorCount === "number" && o.verifiedAnchorCount >= 0
        ? Math.round(o.verifiedAnchorCount)
        : 0,
    totalAnchorCount:
      typeof o.totalAnchorCount === "number" && o.totalAnchorCount >= 0
        ? Math.round(o.totalAnchorCount)
        : 0,
    proposalDraft: sanitizeProposalDraft(o.proposalDraft),
    ...(o.privacyLocalOnly ? { privacyLocalOnly: true } : {}),
    ...(typeof o.model === "string" && o.model ? { model: o.model.slice(0, 120) } : {}),
    createdAt: typeof o.createdAt === "number" ? o.createdAt : Date.now(),
    updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
  };
}

// ── Markdown Export & Research Canvas Handoff ──────────────────────────────

function statusDisplayLabel(status: ResearchGapStatus): string {
  switch (status) {
    case "still_open":
      return "Verified Still Open";
    case "partially_addressed":
      return "Partially Addressed";
    case "already_solved":
      return "Already Solved";
  }
}

export function exportResearchGapsToMarkdown(payload: ResearchGapsPayload): {
  markdown: string;
  citations: CitationAnchor[];
} {
  const lines: string[] = [];
  const citations: CitationAnchor[] = [];
  const citIdxByKey = new Map<string, number>();

  const refByKey = new Map<string, ResearchGapPaperRef>();
  for (const p of payload.papers) refByKey.set(p.itemKey, p);

  const registerCit = (
    itemKey: string,
    attachmentKey: string | undefined,
    libraryID: number | undefined,
    paperShortLabel: string,
    pageNumber: number,
    quote: string,
  ): number => {
    const key = `${itemKey}|${pageNumber}|${quote.slice(0, 48).toLowerCase()}`;
    const existing = citIdxByKey.get(key);
    if (existing !== undefined) return existing;
    const ref = refByKey.get(itemKey);
    const num = citations.length + 1;
    citIdxByKey.set(key, num);
    citations.push({
      id: `gap-exp-${num}`,
      itemKey,
      attachmentKey: attachmentKey ?? ref?.attachmentKey,
      libraryID: libraryID ?? ref?.libraryID,
      paperTitle: ref?.title ?? paperShortLabel,
      authorYear: ref?.authorsYear ?? paperShortLabel,
      pageNumber,
      pageIndex: Math.max(0, pageNumber - 1),
      quoteSnippet: quote || ref?.title || paperShortLabel,
      label: `${paperShortLabel} · p. ${pageNumber}`,
    });
    return num;
  };

  lines.push(`## ${payload.title}`);
  lines.push("");
  lines.push(
    `- **Scope:** ${payload.scopeLabel} (${payload.papers.length} papers${payload.yearSpan ? ` · ${payload.yearSpan}` : ""})`,
  );
  lines.push(
    `- **Summary:** ${payload.stillOpenCount} Verified Still Open · ${payload.partiallyAddressedCount} Partially Addressed · ${payload.alreadySolvedCount} Already Solved`,
  );
  if (payload.totalAnchorCount > 0) {
    lines.push(
      `- **PDF Grounding:** ${payload.verifiedAnchorCount}/${payload.totalAnchorCount} quotes verified verbatim`,
    );
  }
  lines.push("");

  for (const theme of payload.themes) {
    lines.push(`### [${statusDisplayLabel(theme.status)}] ${theme.title}`);
    lines.push("");
    lines.push(theme.summary);
    if (theme.remainingSubGap) {
      lines.push(`- **Remaining Open Sub-Gap:** ${theme.remainingSubGap}`);
    }

    if (theme.limitationEvidence.length > 0) {
      lines.push("");
      lines.push("**Stated Limitations:**");
      for (const ev of theme.limitationEvidence) {
        const cNum = registerCit(
          ev.itemKey,
          ev.attachmentKey,
          ev.libraryID,
          ev.paperShortLabel,
          ev.pageNumber,
          ev.quote,
        );
        lines.push(
          `- **${ev.paperShortLabel}** (p. ${ev.pageNumber}) [${cNum}]: "${ev.quote}"${
            ev.note ? ` — ${ev.note}` : ""
          }`,
        );
      }
    }

    if (theme.resolutions.length > 0) {
      lines.push("");
      lines.push("**Temporal Cross-Check (Newer Work Addressing This):**");
      for (const res of theme.resolutions) {
        const cNum = registerCit(
          res.itemKey,
          res.attachmentKey,
          res.libraryID,
          res.paperShortLabel,
          res.pageNumber,
          res.quote,
        );
        const nbTag = res.isLibraryNeighbor ? " *(Library Neighbor)*" : "";
        lines.push(
          `- **${res.paperShortLabel}**${nbTag} (p. ${res.pageNumber}) [${cNum}]: ${res.howAddressed} — "${res.quote}"`,
        );
      }
    }

    if (theme.candidateHypotheses.length > 0) {
      lines.push("");
      lines.push("**Candidate Research Hypotheses:**");
      theme.candidateHypotheses.forEach((h, i) => lines.push(`${i + 1}. ${h}`));
    }

    if (theme.validationChecklist.length > 0) {
      lines.push("");
      lines.push("**Minimal Validation & Ablation Checklist:**");
      theme.validationChecklist.forEach((v) => lines.push(`- [ ] ${v}`));
    }

    lines.push("");
  }

  if (payload.proposalDraft?.markdown) {
    lines.push("### Draft Grant / Proposal Motivation");
    lines.push("");
    lines.push(payload.proposalDraft.markdown);
    lines.push("");
  }

  return { markdown: lines.join("\n").trim(), citations };
}

/**
 * Builds a Research Canvas seed payload exporting open & partially-addressed gaps
 * along with cited paper cards, colored Hypothesis Note cards, and semantic edges.
 */
export function buildResearchGapsCanvasSeed(
  payload: ResearchGapsPayload,
): ResearchCanvasSeedPayload {
  const openThemes = payload.themes.filter((t) => t.status !== "already_solved");
  const targetThemes = openThemes.length > 0 ? openThemes.slice(0, 6) : payload.themes.slice(0, 4);

  const citedItemKeys: string[] = [];
  const seenKeys = new Set<string>();
  const pushKey = (k: string) => {
    if (!k || seenKeys.has(k) || citedItemKeys.length >= 16) return;
    seenKeys.add(k);
    citedItemKeys.push(k);
  };

  const researchGapNotes = targetThemes.map((t) => {
    const linkedItemKeys: string[] = [];
    const resolutionItemKeys: string[] = [];
    for (const ev of t.limitationEvidence) {
      pushKey(ev.itemKey);
      if (!linkedItemKeys.includes(ev.itemKey)) linkedItemKeys.push(ev.itemKey);
    }
    for (const r of t.resolutions) {
      pushKey(r.itemKey);
      if (!resolutionItemKeys.includes(r.itemKey)) resolutionItemKeys.push(r.itemKey);
    }
    const mdLines: string[] = [
      `**Status:** ${statusDisplayLabel(t.status)}`,
      "",
      t.summary,
    ];
    if (t.remainingSubGap) {
      mdLines.push("", `**Remaining Sub-Gap:** ${t.remainingSubGap}`);
    }
    if (t.candidateHypotheses.length > 0) {
      mdLines.push("", "**Candidate Hypotheses:**");
      t.candidateHypotheses.slice(0, 3).forEach((h, i) => mdLines.push(`${i + 1}. ${h}`));
    }
    if (t.validationChecklist.length > 0) {
      mdLines.push("", "**Validation Checklist:**");
      t.validationChecklist.slice(0, 4).forEach((v) => mdLines.push(`- [ ] ${v}`));
    }
    return {
      id: t.id,
      title: `Gap: ${t.title}`,
      markdown: mdLines.join("\n"),
      color: (t.status === "still_open"
        ? "green"
        : t.status === "partially_addressed"
          ? "amber"
          : "purple") as "green" | "amber" | "purple",
      linkedItemKeys,
      ...(resolutionItemKeys.length > 0 ? { resolutionItemKeys } : {}),
    };
  });

  if (citedItemKeys.length === 0) {
    for (const p of payload.papers.slice(0, 8)) pushKey(p.itemKey);
  }

  return {
    source: "research_gaps",
    boardTitle: `Open Gaps: ${payload.scopeLabel}`.slice(0, 80),
    itemKeys: citedItemKeys,
    libraryID: payload.libraryID,
    researchGapNotes,
  };
}
