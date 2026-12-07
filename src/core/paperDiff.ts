/**
 * Pure TypeScript Engine for Epic 38 — Visual Paper-to-Paper "Diff" & Delta Reader (`/diff`)
 * (`FR-38.1`, `FR-38.2`, `FR-38.3`).
 *
 * Isolates the exact technical delta between a Base Paper (A) and a Target Paper (B):
 * - Chronological base/target ordering helper
 * - Anti-fluff structured diff prompt builder (with explicit response-language support)
 * - Resilient JSON extractor & normalizer
 * - Independent dual-PDF verbatim anchor grounding against BOTH Paper A and Paper B
 * - Publication-ready Markdown & Overleaf LaTeX exporters
 * - Research Canvas Delta-Edge seed builder (Paper A + Paper B + semantic edge + Delta Note)
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import type {
  CitationAnchor,
  LlmChatMessage,
  PaperDiffAnchor,
  PaperDiffCaveat,
  PaperDiffEquationDelta,
  PaperDiffExperimentOverlap,
  PaperDiffFairRerunVerdict,
  PaperDiffMethodChange,
  PaperDiffMethodChangeKind,
  PaperDiffPaperRef,
  PaperDiffPayload,
  PaperDiffQuantDelta,
  PaperDiffRelationship,
  ResearchCanvasEdgeRelation,
  ResearchCanvasSeedPayload,
} from "./types";

export interface PaperDiffPageTextInput {
  pageNumber: number;
  text: string;
}

export interface PaperDiffPaperInput {
  ref: PaperDiffPaperRef;
  abstractText?: string;
  pages: PaperDiffPageTextInput[];
}

export interface PaperDiffOrderCandidate {
  itemKey: string;
  libraryID?: number;
  title?: string;
  year?: string;
  dateAdded?: string;
}

/**
 * Orders two selected papers chronologically so the earlier baseline defaults to Base Paper (A)
 * and the newer paper defaults to Target Paper (B). Preserves selection order on ties or missing years.
 */
export function resolvePaperDiffOrder<T extends PaperDiffOrderCandidate>(
  first: T,
  second: T,
): { base: T; target: T; swappedByYear: boolean } {
  const parseYr = (raw?: string): number | null => {
    const m = (raw ?? "").match(/\b(19\d{2}|20\d{2})\b/);
    return m ? Number(m[1]) : null;
  };
  const y1 = parseYr(first.year);
  const y2 = parseYr(second.year);
  if (y1 !== null && y2 !== null && y1 > y2) {
    return { base: second, target: first, swappedByYear: true };
  }
  return { base: first, target: second, swappedByYear: false };
}

/**
 * Formats a compact paper context block with explicit `[p. N]` headers under a character budget,
 * prioritizing title/abstract, introduction/method, equations, and quantitative tables/results.
 */
export function buildCompactPaperDiffContext(
  paper: PaperDiffPaperInput,
  maxChars = 24000,
): string {
  const lines: string[] = [];
  lines.push(`Title: ${paper.ref.title}`);
  if (paper.ref.authorsYear) lines.push(`Authors/Year: ${paper.ref.authorsYear}`);
  if (paper.ref.venue) lines.push(`Venue: ${paper.ref.venue}`);
  if (paper.abstractText && paper.abstractText.trim()) {
    lines.push(`Abstract: ${paper.abstractText.trim().slice(0, 1800)}`);
  }
  lines.push("");

  let budget = Math.max(4000, maxChars - lines.join("\n").length);
  const pages = paper.pages ?? [];
  if (pages.length === 0) {
    lines.push("[No PDF full text extracted — rely strictly on metadata/abstract above.]");
    return lines.join("\n");
  }

  // Score pages to make sure Method, Equations, Experiments, Tables, and Limitations fit inside budget
  const scored = pages.map((p, idx) => {
    const t = p.text ?? "";
    let score = 1;
    if (idx < 3) score += 4; // Intro + motivation + problem formulation
    if (/\b(?:method|approach|architecture|framework|algorithm|formulation|objective|loss)\b/i.test(t)) {
      score += 5;
    }
    if (/\b(?:experiment|evaluation|result|table\s+\d+|ablation|baseline|benchmark|comparison)\b/i.test(t)) {
      score += 5;
    }
    if (/\b(?:limitation|complexity|overhead|runtime|memory|assumption|caveat)\b/i.test(t)) {
      score += 3;
    }
    if (/^\s*(?:references|bibliography)\b/im.test(t) && idx > pages.length * 0.65) {
      score -= 6;
    }
    return { page: p, score };
  });

  const selected = new Set<number>();
  const byPriority = [...scored].sort(
    (a, b) => b.score - a.score || a.page.pageNumber - b.page.pageNumber,
  );
  let estChars = 0;
  for (const item of byPriority) {
    const snippetLen = Math.min((item.page.text ?? "").length, 3800) + 24;
    if (selected.size >= 2 && estChars + snippetLen > budget) continue;
    selected.add(item.page.pageNumber);
    estChars += snippetLen;
    if (estChars >= budget) break;
  }

  for (const p of pages) {
    if (!selected.has(p.pageNumber)) continue;
    const cleaned = (p.text ?? "").replace(/\s+\n/g, "\n").trim();
    if (!cleaned) continue;
    const chunk = cleaned.slice(0, Math.min(3800, Math.max(600, budget)));
    lines.push(`[p. ${p.pageNumber}]\n${chunk}`);
    budget -= chunk.length + 14;
    if (budget <= 0) break;
  }
  return lines.join("\n\n");
}

export function buildPaperDiffMessages(params: {
  basePaper: PaperDiffPaperInput;
  targetPaper: PaperDiffPaperInput;
  focusHint?: string;
  responseLanguageInstruction?: string;
  maxCharsPerPaper?: number;
}): LlmChatMessage[] {
  const maxCharsPerPaper = params.maxCharsPerPaper ?? 24000;
  const baseBlock = buildCompactPaperDiffContext(params.basePaper, maxCharsPerPaper);
  const targetBlock = buildCompactPaperDiffContext(params.targetPaper, maxCharsPerPaper);
  const langNote = params.responseLanguageInstruction
    ? `\n\nLANGUAGE REQUIREMENT:\n${params.responseLanguageInstruction}\nKeep JSON keys, enum values, exact dataset/metric names, verbatim quotes (baseQuote/targetQuote), and LaTeX equations in their original language/notation, while writing coreDelta, unchangedFoundation, aspect, baseApproach, targetApproach, whyItMatters, changedPart, explanation, fairRerunDetail, tradeoffOrCaveat, summary, and detail in the requested language.`
    : "";

  const systemPrompt = `You are Prism's Visual Paper-to-Paper Diff & Delta Engine.
Your job is NOT to summarize Paper A and Paper B from scratch.
Your job is to isolate ONLY the exact technical delta between what the reader already knows in Base Paper A and what is genuinely new, replaced, removed, or improved in Target Paper B.

STRICT RULES:
1. Return ONLY a single valid JSON object (no markdown fences, no commentary outside JSON).
2. Ground EVERY claim with exact 1-based page numbers and short VERBATIM quotes (6–24 words copied directly from the corresponding paper's [p. N] text) whenever present in the provided text:
   - \`basePage\` + \`baseQuote\` MUST come verbatim from Paper A.
   - \`targetPage\` + \`targetQuote\` MUST come verbatim from Paper B.
   - Never fabricate a quote or page number. Omit the quote/page fields if a claim is absent from one of the papers (e.g., a newly introduced component in B that does not exist in A).
3. For \`equationDeltas\`, write clean raw LaTeX (without outer $ or $$ delimiters) for \`baseLatex\` and \`targetLatex\`, and clearly name the exact term/operator that changed in \`changedPart\`. Include 1–4 core equation/objective deltas when both papers have mathematical formulations; return [] if neither paper is equation-driven.
4. For \`experimentOverlap.fairRerunVerdict\`, inspect carefully whether Paper B actually re-ran Paper A under identical data/hardware/hyperparameters (\`identical_rerun\`), only copied numbers from Paper A's table (\`reported_numbers\`), partially re-ran on a subset (\`partial_rerun\`), used a different setup/split/backbone (\`different_setup\`), or did not clarify (\`unclear\`).
5. For \`quantitativeDeltas\`, include concrete numeric comparisons (4–8 key rows max) with exact reported numbers and any compute/memory/hyperparameter caveat.
6. Be crisp, dense, and technical — zero filler prose.

JSON SCHEMA:
{
  "coreDelta": "One crisp sentence stating what exact limitation of Base Paper A Target Paper B solves and how.",
  "unchangedFoundation": "One brief sentence stating what shared paradigm/problem setup stays unchanged between A and B.",
  "relationship": "extends" | "outperforms" | "refutes" | "replaces" | "complements",
  "methodChanges": [
    {
      "aspect": "Short component name (e.g., Model Aggregation, Attention Complexity, Loss Objective)",
      "kind": "replaced" | "added" | "removed" | "refined",
      "baseApproach": "What Paper A does (or 'Not present in Base Paper A' if added)",
      "targetApproach": "What Paper B introduces or changes (or 'Removed in Target Paper B' if removed)",
      "whyItMatters": "Concrete technical consequence (1 sentence)",
      "basePage": 3,
      "baseQuote": "verbatim substring from Paper A",
      "targetPage": 4,
      "targetQuote": "verbatim substring from Paper B"
    }
  ],
  "equationDeltas": [
    {
      "label": "Short name (e.g., Training Objective, Aggregation Rule, Eq. (3) -> Eq. (5))",
      "baseLatex": "raw LaTeX from Paper A",
      "targetLatex": "raw LaTeX from Paper B",
      "changedPart": "Exact term/operator added or replaced (e.g., weighted average -> dilated residual projection)",
      "explanation": "Concise mathematical significance",
      "basePage": 3,
      "baseQuote": "verbatim substring from Paper A",
      "targetPage": 4,
      "targetQuote": "verbatim substring from Paper B"
    }
  ],
  "experimentOverlap": {
    "sharedDatasets": ["Dataset 1"],
    "newDatasetsInTarget": ["Dataset 2"],
    "droppedDatasetsFromBase": ["Dataset 0"],
    "metricChanges": ["Added wall-clock latency & peak VRAM alongside Top-1 accuracy"],
    "fairRerunVerdict": "identical_rerun" | "reported_numbers" | "partial_rerun" | "different_setup" | "unclear",
    "fairRerunDetail": "1-2 concise sentences explaining whether B re-ran A identically or changed protocol.",
    "basePage": 6,
    "baseQuote": "verbatim substring from Paper A",
    "targetPage": 7,
    "targetQuote": "verbatim substring from Paper B"
  },
  "quantitativeDeltas": [
    {
      "metric": "Top-1 Accuracy",
      "benchmark": "CIFAR-10 (non-IID)",
      "baseValue": "74.2%",
      "targetValue": "81.6%",
      "deltaText": "+7.4 pp",
      "direction": "improved" | "regressed" | "mixed" | "neutral",
      "tradeoffOrCaveat": "Requires small public server dataset",
      "basePage": 7,
      "baseQuote": "verbatim substring from Paper A",
      "targetPage": 8,
      "targetQuote": "verbatim substring from Paper B"
    }
  ],
  "caveats": [
    {
      "kind": "compute" | "memory" | "assumption" | "data" | "scope" | "other",
      "summary": "Short caveat title",
      "detail": "Concrete trade-off, assumption, or limitation introduced or left unresolved by Paper B.",
      "basePage": 7,
      "baseQuote": "optional verbatim substring from Paper A",
      "targetPage": 9,
      "targetQuote": "verbatim substring from Paper B"
    }
  ]
}${langNote}`;

  const focusSection = params.focusHint?.trim()
    ? `\n\nUSER FOCUS HINT (prioritize this angle in the diff):\n${params.focusHint.trim()}`
    : "";

  const userPrompt = `Compute the precise technical Paper-to-Paper Diff from Base Paper (A) to Target Paper (B).${focusSection}

==================================================
BASE PAPER (A): ${params.basePaper.ref.shortLabel}
==================================================
${baseBlock}

==================================================
TARGET PAPER (B): ${params.targetPaper.ref.shortLabel}
==================================================
${targetBlock}`;

  return [
    { role: "system", parts: [{ type: "text", text: systemPrompt }] },
    { role: "user", parts: [{ type: "text", text: userPrompt }] },
  ];
}

// ── Resilient JSON Parsing ─────────────────────────────────────────────────

export function parseResilientPaperDiffJson(rawText: string): Record<string, unknown> | null {
  const trimmed = (rawText ?? "").trim();
  if (!trimmed) return null;

  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(s);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    const inside = tryParse(fenceMatch[1].trim());
    if (inside) return inside;
  }

  // Balanced top-level brace extraction
  const firstBrace = trimmed.indexOf("{");
  if (firstBrace >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = firstBrace; i < trimmed.length; i++) {
      const ch = trimmed[i]!;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
      } else {
        if (ch === '"') inString = true;
        else if (ch === "{") depth += 1;
        else if (ch === "}") {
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

// ── Independent Dual-PDF Verbatim Anchor Grounding ─────────────────────────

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

  // Check contiguous 4-gram / 3-gram anchor windows first
  const windowSize = Math.min(4, qTokens.length);
  let ngramHits = 0;
  const totalWindows = Math.max(1, qTokens.length - windowSize + 1);
  for (let i = 0; i <= qTokens.length - windowSize; i++) {
    const gram = qTokens.slice(i, i + windowSize).join(" ");
    if (normPage.includes(gram)) ngramHits += 1;
  }
  const ngramRatio = ngramHits / totalWindows;
  if (ngramRatio >= 0.4) return Math.min(0.95, 0.72 + ngramRatio * 0.23);

  // Fallback token set overlap (tolerates minor PDF ligature / line-wrap splits)
  const pageSet = new Set(tokenizeForOverlap(normPage));
  let matched = 0;
  for (const tok of qTokens) {
    if (pageSet.has(tok)) matched += 1;
  }
  return matched / qTokens.length;
}

interface NormalizedPageEntry {
  pageNumber: number;
  normText: string;
}

function groundSingleAnchor(
  paper: "A" | "B",
  ref: PaperDiffPaperRef,
  rawPage: unknown,
  rawQuote: unknown,
  normPages: NormalizedPageEntry[],
): PaperDiffAnchor | undefined {
  const quote = typeof rawQuote === "string" ? rawQuote.trim().replace(/\s+/g, " ") : "";
  const pageNumRaw =
    typeof rawPage === "number"
      ? Math.round(rawPage)
      : typeof rawPage === "string" && /^\d+$/.test(rawPage.trim())
        ? Number(rawPage.trim())
        : 0;
  if (!quote && pageNumRaw <= 0) return undefined;

  const maxPage = normPages.length > 0 ? normPages[normPages.length - 1]!.pageNumber : 0;
  const clampedClaimedPage =
    pageNumRaw > 0 && maxPage > 0 ? Math.min(pageNumRaw, maxPage) : Math.max(0, pageNumRaw);

  if (normPages.length === 0) {
    if (clampedClaimedPage <= 0) return undefined;
    return {
      paper,
      itemKey: ref.itemKey,
      attachmentKey: ref.attachmentKey,
      libraryID: ref.libraryID,
      pageNumber: clampedClaimedPage,
      quote: quote.slice(0, 260),
      verified: false,
    };
  }

  const normQuote = normalizeForMatch(quote);
  if (normQuote.length < 6) {
    if (clampedClaimedPage <= 0) return undefined;
    return {
      paper,
      itemKey: ref.itemKey,
      attachmentKey: ref.attachmentKey,
      libraryID: ref.libraryID,
      pageNumber: clampedClaimedPage,
      quote: quote.slice(0, 260),
      verified: false,
    };
  }

  // Prefer the claimed page if it passes threshold, otherwise scan all pages for the true match
  let bestPage = clampedClaimedPage || normPages[0]!.pageNumber;
  let bestScore = 0;

  if (clampedClaimedPage > 0) {
    const claimedEntry = normPages.find((p) => p.pageNumber === clampedClaimedPage);
    if (claimedEntry) {
      const s = computeQuoteMatchScore(normQuote, claimedEntry.normText);
      if (s >= 0.68) {
        return {
          paper,
          itemKey: ref.itemKey,
          attachmentKey: ref.attachmentKey,
          libraryID: ref.libraryID,
          pageNumber: clampedClaimedPage,
          quote: quote.slice(0, 260),
          verified: true,
        };
      }
      bestScore = s;
    }
  }

  for (const entry of normPages) {
    const s = computeQuoteMatchScore(normQuote, entry.normText);
    if (s > bestScore) {
      bestScore = s;
      bestPage = entry.pageNumber;
    }
  }

  const verified = bestScore >= 0.68;
  return {
    paper,
    itemKey: ref.itemKey,
    attachmentKey: ref.attachmentKey,
    libraryID: ref.libraryID,
    pageNumber: verified ? bestPage : clampedClaimedPage || bestPage,
    quote: quote.slice(0, 260),
    verified,
  };
}

function asCleanStr(val: unknown, fallback = "", maxLen = 600): string {
  if (typeof val !== "string") return fallback;
  return val.trim().slice(0, maxLen) || fallback;
}

function asCleanStrList(val: unknown, maxItems = 12, maxLen = 140): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of val) {
    if (typeof item !== "string") continue;
    const clean = item.trim().slice(0, maxLen);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function stripOuterMathDelimiters(latex: string): string {
  const s = latex.trim();
  if (s.startsWith("$$") && s.endsWith("$$") && s.length > 4) return s.slice(2, -2).trim();
  if (s.startsWith("\\[") && s.endsWith("\\]") && s.length > 4) return s.slice(2, -2).trim();
  if (s.startsWith("$") && s.endsWith("$") && s.length > 2) return s.slice(1, -1).trim();
  return s;
}

const VALID_RELATIONSHIPS = new Set<PaperDiffRelationship>([
  "extends",
  "outperforms",
  "refutes",
  "replaces",
  "complements",
]);
const VALID_METHOD_KINDS = new Set<PaperDiffMethodChangeKind>([
  "replaced",
  "added",
  "removed",
  "refined",
]);
const VALID_FAIR_RERUN = new Set<PaperDiffFairRerunVerdict>([
  "identical_rerun",
  "reported_numbers",
  "partial_rerun",
  "different_setup",
  "unclear",
]);
const VALID_DIRECTIONS = new Set(["improved", "regressed", "mixed", "neutral"] as const);
const VALID_CAVEAT_KINDS = new Set([
  "compute",
  "memory",
  "assumption",
  "data",
  "scope",
  "other",
] as const);

/**
 * Parses LLM output into a strictly validated, dual-PDF-grounded `PaperDiffPayload`,
 * returning both the payload and deduplicated `CitationAnchor[]` ready for Zotero Reader jumping.
 */
export function parseAndGroundPaperDiffResponse(params: {
  id: string;
  rawText: string;
  basePaper: PaperDiffPaperInput;
  targetPaper: PaperDiffPaperInput;
  focusHint?: string;
  model?: string;
  privacyLocalOnly?: boolean;
  now?: number;
}): { payload: PaperDiffPayload; citations: CitationAnchor[] } {
  const now = params.now ?? Date.now();
  const parsed = parseResilientPaperDiffJson(params.rawText) ?? {};

  const normBasePages: NormalizedPageEntry[] = (params.basePaper.pages ?? []).map((p) => ({
    pageNumber: p.pageNumber,
    normText: normalizeForMatch(p.text),
  }));
  const normTargetPages: NormalizedPageEntry[] = (params.targetPaper.pages ?? []).map((p) => ({
    pageNumber: p.pageNumber,
    normText: normalizeForMatch(p.text),
  }));

  let totalAnchors = 0;
  let verifiedAnchors = 0;
  const citations: CitationAnchor[] = [];
  const seenCitKeys = new Set<string>();

  const registerAnchor = (
    paper: "A" | "B",
    rawPage: unknown,
    rawQuote: unknown,
  ): PaperDiffAnchor | undefined => {
    const ref = paper === "A" ? params.basePaper.ref : params.targetPaper.ref;
    const pages = paper === "A" ? normBasePages : normTargetPages;
    const anchor = groundSingleAnchor(paper, ref, rawPage, rawQuote, pages);
    if (!anchor) return undefined;
    totalAnchors += 1;
    if (anchor.verified) verifiedAnchors += 1;

    const dedupKey = `${anchor.itemKey}|${anchor.pageNumber}|${anchor.quote.slice(0, 48).toLowerCase()}`;
    if (!seenCitKeys.has(dedupKey)) {
      seenCitKeys.add(dedupKey);
      citations.push({
        id: `diff-cit-${citations.length + 1}`,
        itemKey: anchor.itemKey,
        attachmentKey: anchor.attachmentKey,
        libraryID: anchor.libraryID,
        paperTitle: ref.title,
        authorYear: ref.authorsYear,
        pageNumber: anchor.pageNumber,
        pageIndex: Math.max(0, anchor.pageNumber - 1),
        quoteSnippet: anchor.quote || ref.title,
        label: `${anchor.paper} · p. ${anchor.pageNumber}`,
      });
    }
    return anchor;
  };

  const rawRel = asCleanStr(parsed.relationship, "extends", 32).toLowerCase() as PaperDiffRelationship;
  const relationship: PaperDiffRelationship = VALID_RELATIONSHIPS.has(rawRel) ? rawRel : "extends";

  const rawMethods = Array.isArray(parsed.methodChanges) ? parsed.methodChanges : [];
  const methodChanges: PaperDiffMethodChange[] = [];
  for (let i = 0; i < rawMethods.length && methodChanges.length < 10; i++) {
    const m = rawMethods[i] as Record<string, unknown> | null;
    if (!m || typeof m !== "object") continue;
    const aspect = asCleanStr(m.aspect, "", 140);
    const baseApproach = asCleanStr(m.baseApproach, "", 500);
    const targetApproach = asCleanStr(m.targetApproach, "", 500);
    if (!aspect && !baseApproach && !targetApproach) continue;
    const kindRaw = asCleanStr(m.kind, "replaced", 24).toLowerCase() as PaperDiffMethodChangeKind;
    methodChanges.push({
      id: `mc-${i + 1}`,
      aspect: aspect || `Change ${i + 1}`,
      kind: VALID_METHOD_KINDS.has(kindRaw) ? kindRaw : "replaced",
      baseApproach: baseApproach || "—",
      targetApproach: targetApproach || "—",
      whyItMatters: asCleanStr(m.whyItMatters, "", 420),
      baseAnchor: registerAnchor("A", m.basePage, m.baseQuote),
      targetAnchor: registerAnchor("B", m.targetPage, m.targetQuote),
    });
  }

  const rawEqs = Array.isArray(parsed.equationDeltas) ? parsed.equationDeltas : [];
  const equationDeltas: PaperDiffEquationDelta[] = [];
  for (let i = 0; i < rawEqs.length && equationDeltas.length < 6; i++) {
    const eq = rawEqs[i] as Record<string, unknown> | null;
    if (!eq || typeof eq !== "object") continue;
    const baseLatex = stripOuterMathDelimiters(asCleanStr(eq.baseLatex, "", 800));
    const targetLatex = stripOuterMathDelimiters(asCleanStr(eq.targetLatex, "", 800));
    if (!baseLatex && !targetLatex) continue;
    equationDeltas.push({
      id: `eq-${i + 1}`,
      label: asCleanStr(eq.label, `Equation Delta ${i + 1}`, 120),
      baseLatex,
      targetLatex,
      changedPart: asCleanStr(eq.changedPart, "", 320),
      explanation: asCleanStr(eq.explanation, "", 480),
      baseAnchor: registerAnchor("A", eq.basePage, eq.baseQuote),
      targetAnchor: registerAnchor("B", eq.targetPage, eq.targetQuote),
    });
  }

  const rawExp =
    parsed.experimentOverlap && typeof parsed.experimentOverlap === "object"
      ? (parsed.experimentOverlap as Record<string, unknown>)
      : {};
  const rawVerdict = asCleanStr(rawExp.fairRerunVerdict, "unclear", 32).toLowerCase() as PaperDiffFairRerunVerdict;
  const experimentOverlap: PaperDiffExperimentOverlap = {
    sharedDatasets: asCleanStrList(rawExp.sharedDatasets, 12, 100),
    newDatasetsInTarget: asCleanStrList(rawExp.newDatasetsInTarget, 12, 100),
    droppedDatasetsFromBase: asCleanStrList(rawExp.droppedDatasetsFromBase, 12, 100),
    metricChanges: asCleanStrList(rawExp.metricChanges, 8, 220),
    fairRerunVerdict: VALID_FAIR_RERUN.has(rawVerdict) ? rawVerdict : "unclear",
    fairRerunDetail: asCleanStr(rawExp.fairRerunDetail, "", 520),
    baseAnchor: registerAnchor("A", rawExp.basePage, rawExp.baseQuote),
    targetAnchor: registerAnchor("B", rawExp.targetPage, rawExp.targetQuote),
  };

  const rawQuants = Array.isArray(parsed.quantitativeDeltas) ? parsed.quantitativeDeltas : [];
  const quantitativeDeltas: PaperDiffQuantDelta[] = [];
  for (let i = 0; i < rawQuants.length && quantitativeDeltas.length < 10; i++) {
    const q = rawQuants[i] as Record<string, unknown> | null;
    if (!q || typeof q !== "object") continue;
    const metric = asCleanStr(q.metric, "", 100);
    const benchmark = asCleanStr(q.benchmark, "", 120);
    const baseValue = asCleanStr(q.baseValue, "—", 64);
    const targetValue = asCleanStr(q.targetValue, "—", 64);
    if (!metric && !benchmark) continue;
    const dirRaw = asCleanStr(q.direction, "neutral", 24).toLowerCase();
    const direction = (
      VALID_DIRECTIONS.has(dirRaw as PaperDiffQuantDelta["direction"]) ? dirRaw : "neutral"
    ) as PaperDiffQuantDelta["direction"];
    quantitativeDeltas.push({
      id: `qd-${i + 1}`,
      metric: metric || "Metric",
      benchmark: benchmark || "Main Benchmark",
      baseValue,
      targetValue,
      deltaText: asCleanStr(q.deltaText, "", 64),
      direction,
      tradeoffOrCaveat: asCleanStr(q.tradeoffOrCaveat, "", 280) || undefined,
      baseAnchor: registerAnchor("A", q.basePage, q.baseQuote),
      targetAnchor: registerAnchor("B", q.targetPage, q.targetQuote),
    });
  }

  const rawCaveats = Array.isArray(parsed.caveats) ? parsed.caveats : [];
  const caveats: PaperDiffCaveat[] = [];
  for (let i = 0; i < rawCaveats.length && caveats.length < 8; i++) {
    const c = rawCaveats[i] as Record<string, unknown> | null;
    if (!c || typeof c !== "object") continue;
    const summary = asCleanStr(c.summary, "", 160);
    const detail = asCleanStr(c.detail, "", 480);
    if (!summary && !detail) continue;
    const kindRaw = asCleanStr(c.kind, "other", 24).toLowerCase();
    const kind = (
      VALID_CAVEAT_KINDS.has(kindRaw as PaperDiffCaveat["kind"]) ? kindRaw : "other"
    ) as PaperDiffCaveat["kind"];
    caveats.push({
      id: `cav-${i + 1}`,
      kind,
      summary: summary || detail.slice(0, 80),
      detail: detail || summary,
      baseAnchor: registerAnchor("A", c.basePage, c.baseQuote),
      targetAnchor: registerAnchor("B", c.targetPage, c.targetQuote),
    });
  }

  const fallbackCoreDelta =
    asCleanStr(parsed.coreDelta, "", 520) ||
    `${params.targetPaper.ref.shortLabel} introduces targeted modifications over ${params.basePaper.ref.shortLabel}.`;

  const payload: PaperDiffPayload = {
    id: params.id,
    basePaper: { ...params.basePaper.ref },
    targetPaper: { ...params.targetPaper.ref },
    ...(params.focusHint?.trim() ? { focusHint: params.focusHint.trim() } : {}),
    coreDelta: fallbackCoreDelta,
    ...(asCleanStr(parsed.unchangedFoundation, "", 420)
      ? { unchangedFoundation: asCleanStr(parsed.unchangedFoundation, "", 420) }
      : {}),
    relationship,
    methodChanges,
    equationDeltas,
    experimentOverlap,
    quantitativeDeltas,
    caveats,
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

function sanitizeAnchor(raw: unknown): PaperDiffAnchor | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const paper = o.paper === "A" || o.paper === "B" ? o.paper : null;
  const itemKey = typeof o.itemKey === "string" ? o.itemKey.trim() : "";
  const pageNumber = typeof o.pageNumber === "number" && o.pageNumber > 0 ? Math.round(o.pageNumber) : 0;
  if (!paper || !itemKey || pageNumber <= 0) return undefined;
  return {
    paper,
    itemKey,
    ...(typeof o.attachmentKey === "string" && o.attachmentKey ? { attachmentKey: o.attachmentKey } : {}),
    ...(typeof o.libraryID === "number" ? { libraryID: o.libraryID } : {}),
    pageNumber,
    quote: typeof o.quote === "string" ? o.quote.slice(0, 260) : "",
    verified: Boolean(o.verified),
  };
}

function sanitizePaperRef(raw: unknown): PaperDiffPaperRef | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const itemKey = typeof o.itemKey === "string" ? o.itemKey.trim() : "";
  const title = typeof o.title === "string" ? o.title.trim() : "";
  if (!itemKey || !title) return null;
  return {
    itemKey,
    ...(typeof o.attachmentKey === "string" && o.attachmentKey ? { attachmentKey: o.attachmentKey } : {}),
    ...(typeof o.libraryID === "number" ? { libraryID: o.libraryID } : {}),
    title: title.slice(0, 320),
    authorsYear: typeof o.authorsYear === "string" ? o.authorsYear.slice(0, 140) : "",
    shortLabel: typeof o.shortLabel === "string" && o.shortLabel.trim() ? o.shortLabel.slice(0, 140) : title.slice(0, 80),
    ...(typeof o.year === "string" && o.year ? { year: o.year.slice(0, 16) } : {}),
    ...(typeof o.venue === "string" && o.venue ? { venue: o.venue.slice(0, 140) } : {}),
    ...(typeof o.pageCount === "number" && o.pageCount > 0 ? { pageCount: Math.round(o.pageCount) } : {}),
  };
}

export function sanitizePaperDiffPayload(raw: unknown): PaperDiffPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" && o.id.trim() ? o.id.trim() : "";
  const basePaper = sanitizePaperRef(o.basePaper);
  const targetPaper = sanitizePaperRef(o.targetPaper);
  if (!id || !basePaper || !targetPaper) return null;

  const relRaw = typeof o.relationship === "string" ? o.relationship : "extends";
  const relationship: PaperDiffRelationship = VALID_RELATIONSHIPS.has(relRaw as PaperDiffRelationship)
    ? (relRaw as PaperDiffRelationship)
    : "extends";

  const methodChanges: PaperDiffMethodChange[] = Array.isArray(o.methodChanges)
    ? o.methodChanges
        .slice(0, 12)
        .map((m, idx): PaperDiffMethodChange | null => {
          if (!m || typeof m !== "object") return null;
          const mo = m as Record<string, unknown>;
          const kindRaw = typeof mo.kind === "string" ? mo.kind : "replaced";
          return {
            id: typeof mo.id === "string" && mo.id ? mo.id : `mc-${idx + 1}`,
            aspect: asCleanStr(mo.aspect, `Change ${idx + 1}`, 140),
            kind: VALID_METHOD_KINDS.has(kindRaw as PaperDiffMethodChangeKind)
              ? (kindRaw as PaperDiffMethodChangeKind)
              : "replaced",
            baseApproach: asCleanStr(mo.baseApproach, "—", 500),
            targetApproach: asCleanStr(mo.targetApproach, "—", 500),
            whyItMatters: asCleanStr(mo.whyItMatters, "", 420),
            baseAnchor: sanitizeAnchor(mo.baseAnchor),
            targetAnchor: sanitizeAnchor(mo.targetAnchor),
          };
        })
        .filter((x): x is PaperDiffMethodChange => Boolean(x))
    : [];

  const equationDeltas: PaperDiffEquationDelta[] = Array.isArray(o.equationDeltas)
    ? o.equationDeltas
        .slice(0, 8)
        .map((e, idx): PaperDiffEquationDelta | null => {
          if (!e || typeof e !== "object") return null;
          const eo = e as Record<string, unknown>;
          return {
            id: typeof eo.id === "string" && eo.id ? eo.id : `eq-${idx + 1}`,
            label: asCleanStr(eo.label, `Equation ${idx + 1}`, 120),
            baseLatex: asCleanStr(eo.baseLatex, "", 800),
            targetLatex: asCleanStr(eo.targetLatex, "", 800),
            changedPart: asCleanStr(eo.changedPart, "", 320),
            explanation: asCleanStr(eo.explanation, "", 480),
            baseAnchor: sanitizeAnchor(eo.baseAnchor),
            targetAnchor: sanitizeAnchor(eo.targetAnchor),
          };
        })
        .filter((x): x is PaperDiffEquationDelta => Boolean(x))
    : [];

  const eo =
    o.experimentOverlap && typeof o.experimentOverlap === "object"
      ? (o.experimentOverlap as Record<string, unknown>)
      : {};
  const vRaw = typeof eo.fairRerunVerdict === "string" ? eo.fairRerunVerdict : "unclear";
  const experimentOverlap: PaperDiffExperimentOverlap = {
    sharedDatasets: asCleanStrList(eo.sharedDatasets, 12, 100),
    newDatasetsInTarget: asCleanStrList(eo.newDatasetsInTarget, 12, 100),
    droppedDatasetsFromBase: asCleanStrList(eo.droppedDatasetsFromBase, 12, 100),
    metricChanges: asCleanStrList(eo.metricChanges, 8, 220),
    fairRerunVerdict: VALID_FAIR_RERUN.has(vRaw as PaperDiffFairRerunVerdict)
      ? (vRaw as PaperDiffFairRerunVerdict)
      : "unclear",
    fairRerunDetail: asCleanStr(eo.fairRerunDetail, "", 520),
    baseAnchor: sanitizeAnchor(eo.baseAnchor),
    targetAnchor: sanitizeAnchor(eo.targetAnchor),
  };

  const quantitativeDeltas: PaperDiffQuantDelta[] = Array.isArray(o.quantitativeDeltas)
    ? o.quantitativeDeltas
        .slice(0, 12)
        .map((q, idx): PaperDiffQuantDelta | null => {
          if (!q || typeof q !== "object") return null;
          const qo = q as Record<string, unknown>;
          const dRaw = typeof qo.direction === "string" ? qo.direction : "neutral";
          return {
            id: typeof qo.id === "string" && qo.id ? qo.id : `qd-${idx + 1}`,
            metric: asCleanStr(qo.metric, "Metric", 100),
            benchmark: asCleanStr(qo.benchmark, "Benchmark", 120),
            baseValue: asCleanStr(qo.baseValue, "—", 64),
            targetValue: asCleanStr(qo.targetValue, "—", 64),
            deltaText: asCleanStr(qo.deltaText, "", 64),
            direction: VALID_DIRECTIONS.has(dRaw as PaperDiffQuantDelta["direction"])
              ? (dRaw as PaperDiffQuantDelta["direction"])
              : "neutral",
            ...(typeof qo.tradeoffOrCaveat === "string" && qo.tradeoffOrCaveat.trim()
              ? { tradeoffOrCaveat: qo.tradeoffOrCaveat.trim().slice(0, 280) }
              : {}),
            baseAnchor: sanitizeAnchor(qo.baseAnchor),
            targetAnchor: sanitizeAnchor(qo.targetAnchor),
          };
        })
        .filter((x): x is PaperDiffQuantDelta => Boolean(x))
    : [];

  const caveats: PaperDiffCaveat[] = Array.isArray(o.caveats)
    ? o.caveats
        .slice(0, 10)
        .map((c, idx): PaperDiffCaveat | null => {
          if (!c || typeof c !== "object") return null;
          const co = c as Record<string, unknown>;
          const kRaw = typeof co.kind === "string" ? co.kind : "other";
          return {
            id: typeof co.id === "string" && co.id ? co.id : `cav-${idx + 1}`,
            kind: VALID_CAVEAT_KINDS.has(kRaw as PaperDiffCaveat["kind"])
              ? (kRaw as PaperDiffCaveat["kind"])
              : "other",
            summary: asCleanStr(co.summary, "Caveat", 160),
            detail: asCleanStr(co.detail, "", 480),
            baseAnchor: sanitizeAnchor(co.baseAnchor),
            targetAnchor: sanitizeAnchor(co.targetAnchor),
          };
        })
        .filter((x): x is PaperDiffCaveat => Boolean(x))
    : [];

  return {
    id,
    basePaper,
    targetPaper,
    ...(typeof o.focusHint === "string" && o.focusHint.trim()
      ? { focusHint: o.focusHint.trim().slice(0, 240) }
      : {}),
    coreDelta: asCleanStr(o.coreDelta, "", 520),
    ...(typeof o.unchangedFoundation === "string" && o.unchangedFoundation.trim()
      ? { unchangedFoundation: o.unchangedFoundation.trim().slice(0, 420) }
      : {}),
    relationship,
    methodChanges,
    equationDeltas,
    experimentOverlap,
    quantitativeDeltas,
    caveats,
    verifiedAnchorCount:
      typeof o.verifiedAnchorCount === "number" ? Math.max(0, Math.round(o.verifiedAnchorCount)) : 0,
    totalAnchorCount:
      typeof o.totalAnchorCount === "number" ? Math.max(0, Math.round(o.totalAnchorCount)) : 0,
    ...(o.privacyLocalOnly ? { privacyLocalOnly: true } : {}),
    ...(typeof o.model === "string" && o.model ? { model: o.model.slice(0, 120) } : {}),
    createdAt: typeof o.createdAt === "number" ? o.createdAt : Date.now(),
    updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
  };
}

// ── Markdown, LaTeX & Research Canvas Exporters ────────────────────────────

function formatAnchorRefs(a?: PaperDiffAnchor, b?: PaperDiffAnchor): string {
  const parts: string[] = [];
  if (a) parts.push(`[A · p. ${a.pageNumber}]`);
  if (b) parts.push(`[B · p. ${b.pageNumber}]`);
  return parts.length > 0 ? ` ${parts.join(" ")}` : "";
}

export function exportPaperDiffToMarkdown(payload: PaperDiffPayload): string {
  const lines: string[] = [];
  lines.push(
    `## Paper Diff: ${payload.basePaper.shortLabel} → ${payload.targetPaper.shortLabel}`,
  );
  lines.push("");
  lines.push(`- **Base (A):** ${payload.basePaper.title} (${payload.basePaper.authorsYear})`);
  lines.push(`- **Target (B):** ${payload.targetPaper.title} (${payload.targetPaper.authorsYear})`);
  lines.push(`- **Relationship:** \`${payload.relationship}\``);
  lines.push("");
  lines.push(`> **Core Delta:** ${payload.coreDelta}`);
  if (payload.unchangedFoundation) {
    lines.push(`> *Unchanged Foundation:* ${payload.unchangedFoundation}`);
  }
  lines.push("");

  if (payload.methodChanges.length > 0) {
    lines.push("### Method & Architecture Diff");
    for (const mc of payload.methodChanges) {
      lines.push(
        `- **${mc.aspect}** (\`${mc.kind}\`)${formatAnchorRefs(mc.baseAnchor, mc.targetAnchor)}`,
      );
      lines.push(`  - **Base (A):** ${mc.baseApproach}`);
      lines.push(`  - **Target (B):** ${mc.targetApproach}`);
      if (mc.whyItMatters) lines.push(`  - *Impact:* ${mc.whyItMatters}`);
    }
    lines.push("");
  }

  if (payload.equationDeltas.length > 0) {
    lines.push("### Equation / Objective Delta");
    for (const eq of payload.equationDeltas) {
      lines.push(`- **${eq.label}**${formatAnchorRefs(eq.baseAnchor, eq.targetAnchor)}`);
      if (eq.baseLatex) lines.push(`  - Base (A): $$${eq.baseLatex}$$`);
      if (eq.targetLatex) lines.push(`  - Target (B): $$${eq.targetLatex}$$`);
      if (eq.changedPart) lines.push(`  - *Changed:* ${eq.changedPart}`);
      if (eq.explanation) lines.push(`  - ${eq.explanation}`);
    }
    lines.push("");
  }

  const exp = payload.experimentOverlap;
  if (
    exp.sharedDatasets.length > 0 ||
    exp.newDatasetsInTarget.length > 0 ||
    exp.droppedDatasetsFromBase.length > 0 ||
    exp.fairRerunDetail
  ) {
    lines.push("### Experimental & Baseline Delta");
    lines.push(
      `- **Re-run Verdict:** \`${exp.fairRerunVerdict}\` — ${exp.fairRerunDetail}${formatAnchorRefs(exp.baseAnchor, exp.targetAnchor)}`,
    );
    if (exp.sharedDatasets.length > 0) {
      lines.push(`- **Shared Datasets:** ${exp.sharedDatasets.join(", ")}`);
    }
    if (exp.newDatasetsInTarget.length > 0) {
      lines.push(`- **New in B:** ${exp.newDatasetsInTarget.join(", ")}`);
    }
    if (exp.droppedDatasetsFromBase.length > 0) {
      lines.push(`- **Dropped from A:** ${exp.droppedDatasetsFromBase.join(", ")}`);
    }
    if (exp.metricChanges.length > 0) {
      lines.push(`- **Metric / Protocol Changes:** ${exp.metricChanges.join("; ")}`);
    }
    lines.push("");
  }

  if (payload.quantitativeDeltas.length > 0) {
    lines.push("### Quantitative Gains vs. Trade-Offs");
    lines.push("| Metric | Benchmark | Base (A) | Target (B) | Delta | Caveat |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const q of payload.quantitativeDeltas) {
      const esc = (s: string) => s.replace(/\|/g, "\\|");
      lines.push(
        `| ${esc(q.metric)} | ${esc(q.benchmark)} | ${esc(q.baseValue)} | ${esc(q.targetValue)} | ${esc(q.deltaText || "—")} | ${esc(q.tradeoffOrCaveat || "—")} |`,
      );
    }
    lines.push("");
  }

  if (payload.caveats.length > 0) {
    lines.push("### Caveats & Trade-Offs");
    for (const c of payload.caveats) {
      lines.push(
        `- **[${c.kind}] ${c.summary}:** ${c.detail}${formatAnchorRefs(c.baseAnchor, c.targetAnchor)}`,
      );
    }
  }

  return lines.join("\n").trim();
}

function escapeLatexText(text: string): string {
  return (text ?? "")
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([%&#_{}$])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

export function exportPaperDiffToLatex(payload: PaperDiffPayload): string {
  const lines: string[] = [];
  lines.push(
    `\\subsection*{Technical Delta: ${escapeLatexText(payload.basePaper.shortLabel)} $\\rightarrow$ ${escapeLatexText(payload.targetPaper.shortLabel)}}`,
  );
  lines.push("");
  lines.push(`\\textbf{Core Delta:} ${escapeLatexText(payload.coreDelta)}`);
  if (payload.unchangedFoundation) {
    lines.push(`\\emph{Unchanged Foundation:} ${escapeLatexText(payload.unchangedFoundation)}`);
  }
  lines.push("");

  if (payload.methodChanges.length > 0) {
    lines.push("\\paragraph{Method \\& Architecture Changes}");
    lines.push("\\begin{itemize}");
    for (const mc of payload.methodChanges) {
      lines.push(
        `  \\item \\textbf{${escapeLatexText(mc.aspect)}} (\\texttt{${escapeLatexText(mc.kind)}}): ${escapeLatexText(mc.baseApproach)} $\\rightarrow$ ${escapeLatexText(mc.targetApproach)}. ${escapeLatexText(mc.whyItMatters)}`,
      );
    }
    lines.push("\\end{itemize}");
    lines.push("");
  }

  if (payload.equationDeltas.length > 0) {
    lines.push("\\paragraph{Objective \\& Equation Delta}");
    for (const eq of payload.equationDeltas) {
      lines.push(`\\noindent\\textbf{${escapeLatexText(eq.label)}} (${escapeLatexText(eq.changedPart)}):`);
      if (eq.baseLatex) {
        lines.push("\\begin{equation*}");
        lines.push(`  \\text{Base (A): } ${eq.baseLatex}`);
        lines.push("\\end{equation*}");
      }
      if (eq.targetLatex) {
        lines.push("\\begin{equation*}");
        lines.push(`  \\text{Target (B): } ${eq.targetLatex}`);
        lines.push("\\end{equation*}");
      }
    }
    lines.push("");
  }

  if (payload.quantitativeDeltas.length > 0) {
    lines.push("\\paragraph{Quantitative Comparison}");
    lines.push("\\begin{tabular}{lllll}");
    lines.push("\\hline");
    lines.push("Metric & Benchmark & Base (A) & Target (B) & Delta \\\\");
    lines.push("\\hline");
    for (const q of payload.quantitativeDeltas) {
      lines.push(
        `${escapeLatexText(q.metric)} & ${escapeLatexText(q.benchmark)} & ${escapeLatexText(q.baseValue)} & ${escapeLatexText(q.targetValue)} & ${escapeLatexText(q.deltaText || "--")} \\\\`,
      );
    }
    lines.push("\\hline");
    lines.push("\\end{tabular}");
    lines.push("");
  }

  if (payload.caveats.length > 0) {
    lines.push("\\paragraph{Caveats \\& Trade-Offs}");
    lines.push("\\begin{itemize}");
    for (const c of payload.caveats) {
      lines.push(
        `  \\item \\textbf{${escapeLatexText(c.summary)}}: ${escapeLatexText(c.detail)}`,
      );
    }
    lines.push("\\end{itemize}");
  }

  return lines.join("\n").trim();
}

export function mapDiffRelationshipToCanvasEdge(
  rel: PaperDiffRelationship,
): ResearchCanvasEdgeRelation {
  switch (rel) {
    case "outperforms":
      return "outperforms";
    case "refutes":
      return "refutes";
    case "replaces":
    case "extends":
      return "extends";
    case "complements":
    default:
      return "inspired_by";
  }
}

/**
 * Builds a Research Canvas seed payload creating BOTH Paper A and Paper B cards linked by
 * an `extends` / `outperforms` / `refutes` semantic arrow plus a concise Delta Summary Note card.
 */
export function buildPaperDiffCanvasSeed(payload: PaperDiffPayload): ResearchCanvasSeedPayload {
  const relation = mapDiffRelationshipToCanvasEdge(payload.relationship);
  const noteLines: string[] = [];
  noteLines.push(`**Core Delta:** ${payload.coreDelta}`);
  if (payload.methodChanges.length > 0) {
    noteLines.push("");
    noteLines.push("**Key Changes:**");
    for (const mc of payload.methodChanges.slice(0, 4)) {
      noteLines.push(`- **${mc.aspect}**: ${mc.targetApproach}`);
    }
  }
  if (payload.quantitativeDeltas.length > 0) {
    noteLines.push("");
    noteLines.push("**Key Gains:**");
    for (const q of payload.quantitativeDeltas.slice(0, 3)) {
      noteLines.push(
        `- ${q.metric} (${q.benchmark}): ${q.baseValue} → ${q.targetValue}${q.deltaText ? ` (${q.deltaText})` : ""}`,
      );
    }
  }

  return {
    source: "paper_diff",
    boardTitle: `Diff: ${payload.basePaper.shortLabel} → ${payload.targetPaper.shortLabel}`,
    itemKeys: [payload.basePaper.itemKey, payload.targetPaper.itemKey],
    libraryID: payload.targetPaper.libraryID ?? payload.basePaper.libraryID,
    graphEdges: [
      {
        fromItemKey: payload.targetPaper.itemKey,
        toItemKey: payload.basePaper.itemKey,
        relation,
        label: payload.relationship,
      },
    ],
    paperDiffNote: {
      title: `Delta: ${payload.basePaper.shortLabel} → ${payload.targetPaper.shortLabel}`,
      markdown: noteLines.join("\n"),
    },
  };
}
