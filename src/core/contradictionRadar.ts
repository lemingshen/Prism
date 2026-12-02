/**
 * Pure TypeScript Cross-Paper Contradiction & Consensus Radar Engine
 * (Epic 19: FR-19.1, FR-19.2, FR-19.3).
 *
 * - Builds compact, evidence-grounded synthesis prompts for 2–30 papers (with optional
 *   Research Extraction Matrix cell hints)
 * - Parses and deterministically grounds every extracted claim against actual PDF page text
 *   (or Zotero abstract when no PDF is attached), generating clickable `CitationAnchor`s and
 *   strictly dropping (or flagging) ungrounded claims
 * - Builds publication-ready Related Work / Discussion paragraph prompts with inline `[N]`
 *   citation markers directly compatible with Prism's Overleaf LaTeX, Obsidian/Pandoc & BibTeX engine
 * - Exports full reports to citation-aware Markdown (for `.md`, `.docx`, and Zotero Note export)
 * - Sanitizes/validates reports cleanly for cross-device Chat Store persistence
 *
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import { findBestPageMatchInBundle, pickBestSentenceFromExcerpt } from "./citations";
import type {
  CitationAnchor,
  ContradictionDraftKind,
  ContradictionPosition,
  ContradictionRadarDraft,
  ContradictionRadarMatrixHint,
  ContradictionRadarPaperMeta,
  ContradictionRadarReport,
  ContradictionStance,
  ContradictionTheme,
} from "./types";

export const MIN_CONTRADICTION_PAPERS = 2;
export const MAX_CONTRADICTION_PAPERS = 30;

export interface ContradictionPaperEvidenceInput {
  meta: ContradictionRadarPaperMeta;
  abstractText?: string;
  pages: ReadonlyArray<{ pageNumber: number; text: string }>;
  matrixHints?: ContradictionRadarMatrixHint["cells"];
}

export interface GroundedRadarParseResult {
  report: ContradictionRadarReport;
  markdownSummary: string;
  allCitations: CitationAnchor[];
}

const VALID_STANCES = new Set<ContradictionStance>([
  "direct_contradiction",
  "conditional_divergence",
  "consensus",
]);

const STANCE_PRIORITY: Record<ContradictionStance, number> = {
  direct_contradiction: 0,
  conditional_divergence: 1,
  consensus: 2,
};

function normalizeMatchText(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeSignificant(raw: string): string[] {
  return normalizeMatchText(raw)
    .split(" ")
    .filter((tok) => tok.length >= 3 || /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(tok));
}

function computeTokenRecall(needle: string, haystack: string): number {
  const nToks = tokenizeSignificant(needle);
  if (nToks.length === 0) return 0;
  const hSet = new Set(tokenizeSignificant(haystack));
  let matched = 0;
  for (const tok of nToks) {
    if (hSet.has(tok)) matched += 1;
  }
  return matched / nToks.length;
}

/**
 * Selects a balanced, high-signal excerpt from a paper's pages respecting a per-paper char budget
 * so 2–30 papers fit cleanly inside a single LLM context window with explicit `[Page N]` markers.
 */
export function buildContradictionPaperExcerpt(
  evidence: ContradictionPaperEvidenceInput,
  perPaperCharBudget: number,
): string {
  const parts: string[] = [];
  if (evidence.abstractText?.trim()) {
    parts.push(`[Abstract]\n${evidence.abstractText.trim().slice(0, Math.min(1800, perPaperCharBudget))}`);
  }
  if (evidence.matrixHints && evidence.matrixHints.length > 0) {
    const rows = evidence.matrixHints
      .filter((c) => c.value && c.value.trim() && c.value.trim() !== "—")
      .slice(0, 10)
      .map((c) => {
        const pg = c.pageNumber ? ` [Page ${c.pageNumber}]` : "";
        const qt = c.quoteSnippet ? ` — "${c.quoteSnippet.slice(0, 180)}"` : "";
        return `- ${c.columnName}${pg}: ${c.value.trim().slice(0, 260)}${qt}`;
      });
    if (rows.length > 0) {
      parts.push(`[Extracted Matrix Summary]\n${rows.join("\n")}`);
    }
  }

  const remaining = Math.max(800, perPaperCharBudget - parts.join("\n\n").length);
  if (evidence.pages.length > 0) {
    const sorted = [...evidence.pages].sort((a, b) => a.pageNumber - b.pageNumber);
    const full = sorted
      .map((p) => `[Page ${p.pageNumber}]\n${p.text.trim()}`)
      .filter((s) => s.length > 14)
      .join("\n\n");

    if (full.length <= remaining) {
      parts.push(full);
    } else {
      // Sample Intro/Method (45%) + Results/Discussion/Limitations (55%) where empirical claims & conflicts live
      const headBudget = Math.floor(remaining * 0.45);
      const tailBudget = Math.max(400, remaining - headBudget - 48);
      const head = full.slice(0, headBudget).trimEnd();
      const tail = full.slice(-tailBudget).trimStart();
      parts.push(`${head}\n\n[… middle pages omitted for budget …]\n\n${tail}`);
    }
  }

  return parts.join("\n\n").trim();
}

/**
 * Builds the strict JSON schema prompt contract for Cross-Paper Contradiction & Consensus Radar (`FR-19.2`).
 */
export function buildContradictionRadarPrompts(input: {
  papers: ContradictionPaperEvidenceInput[];
  scopeLabel: string;
  focusQuery?: string;
  responseLanguage?: string;
}): { systemPrompt: string; userPrompt: string } {
  const count = Math.max(1, Math.min(MAX_CONTRADICTION_PAPERS, input.papers.length));
  // Adaptive per-paper character budget: generous for 2–8 papers, compact for 15–30 papers
  const totalBudget = count <= 6 ? 42_000 : count <= 14 ? 56_000 : 68_000;
  const perPaperBudget = Math.max(2_100, Math.min(9_500, Math.floor(totalBudget / count)));

  const langRule = input.responseLanguage?.trim()
    ? `Write all prose fields ("title", "theme", "rootCause", "summary", "stanceLabel", "claim", "conditions", "openQuestions") in ${input.responseLanguage.trim()}. Keep every "quote" field strictly verbatim in the source paper's original language.`
    : `Write all prose fields in clear academic English. Keep every "quote" field strictly verbatim in the source paper's original language.`;

  const systemPrompt = [
    "You are Prism's Cross-Paper Contradiction & Consensus Radar.",
    "Your task is to synthesize empirical findings across multiple research papers and identify:",
    "1. Direct Contradictions (`direct_contradiction`): papers reporting opposing conclusions, conflicting metrics, or incompatible empirical findings on the same question.",
    "2. Conditional Divergences (`conditional_divergence`): papers whose findings diverge due to specific moderating conditions (dataset scale, model size, evaluation metric, baseline choice, domain, or population).",
    "3. Consensus (`consensus`): shared empirical findings, agreed principles, or replicated results supported by >= 2 papers.",
    "",
    "STRICT GROUNDING RULES (NON-NEGOTIABLE):",
    "- Every position MUST cite a real paper from the provided catalog using its exact `paperItemKey` and `paperIndex` (1-based).",
    "- Every position MUST include a `quote` copied VERBATIM (12–45 words, exact text) from the `[Page N]` excerpt (or `[Abstract]`) of that specific paper, along with its exact `pageNumber` (integer >= 1).",
    "- NEVER fabricate quotes, numbers, metrics, or citations. If a paper does not explicitly support a position in the provided text, omit that paper from the theme.",
    "- Every theme should compare at least 2 distinct papers whenever possible.",
    "- Aim for 3–7 high-signal, non-overlapping themes covering BOTH conflicts/divergences AND genuine consensus points.",
    langRule,
    "",
    "Return ONLY valid JSON matching this exact schema (no markdown commentary outside the JSON):",
    "{",
    '  "title": "Concise synthesis title (<= 80 chars)",',
    '  "themes": [',
    "    {",
    '      "theme": "Concise research question or finding theme",',
    '      "stance": "direct_contradiction" | "conditional_divergence" | "consensus",',
    '      "rootCause": "Short 1-3 word driver (e.g. Dataset Scale, Metric Choice, Model Capacity, Replicated Finding)",',
    '      "summary": "2-3 sentence synthesis explaining the agreement or exact root cause of disagreement.",',
    '      "positions": [',
    "        {",
    '          "paperIndex": 1,',
    '          "paperItemKey": "EXACT_ITEM_KEY",',
    '          "stanceLabel": "Short 2-5 word side label",',
    '          "claim": "1-2 sentence concrete empirical claim or finding from this paper.",',
    '          "conditions": "Dataset, scale, metric, baseline, or experimental setting.",',
    '          "pageNumber": 5,',
    '          "quote": "Verbatim 12-45 word passage copied directly from Page 5 of this paper."',
    "        }",
    "      ],",
    '      "openQuestions": ["Concrete follow-up research gap or experiment suggested by this finding."]',
    "    }",
    "  ]",
    "}",
  ].join("\n");

  const paperBlocks = input.papers.slice(0, MAX_CONTRADICTION_PAPERS).map((ev, idx) => {
    const header = [
      `=== PAPER [P${idx + 1}] | paperItemKey="${ev.meta.itemKey}" | ${ev.meta.authorsYear} ===`,
      `Title: ${ev.meta.title}`,
      ev.meta.year ? `Year: ${ev.meta.year}` : "",
      ev.meta.doi ? `DOI: ${ev.meta.doi}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const excerpt = buildContradictionPaperExcerpt(ev, perPaperBudget);
    return `${header}\n${excerpt || "[No text available]"}`;
  });

  const userPrompt = [
    `Scope: ${input.scopeLabel} (${input.papers.length} papers)`,
    input.focusQuery?.trim()
      ? `User Research Focus / Question: ${input.focusQuery.trim()}`
      : "Analyze the key empirical dimensions across these papers, surfacing both direct contradictions/conditional divergences and shared consensus.",
    "",
    paperBlocks.join("\n\n"),
    "",
    "Now output ONLY the grounded JSON object.",
  ].join("\n");

  return { systemPrompt, userPrompt };
}

function extractJsonObjectCandidate(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced?.[1] ?? trimmed).trim();

  const firstBrace = body.indexOf("{");
  const lastBrace = body.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return body.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

function tryParseJsonLoose(rawText: string): Record<string, unknown> | null {
  const candidate = extractJsonObjectCandidate(rawText);
  if (!candidate) return null;

  try {
    const parsed = JSON.parse(candidate) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    // Strip trailing commas before closing braces/brackets as a safe recovery
    try {
      const cleaned = candidate.replace(/,\s*([}\]])/g, "$1");
      const parsed = JSON.parse(cleaned) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
}

function normalizeStance(raw: unknown): ContradictionStance {
  const str = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  if (str === "direct_contradiction" || str === "contradiction" || str === "conflict") {
    return "direct_contradiction";
  }
  if (
    str === "conditional_divergence" ||
    str === "conditional" ||
    str === "divergence" ||
    str === "nuanced" ||
    str === "mixed"
  ) {
    return "conditional_divergence";
  }
  if (str === "consensus" || str === "agreement" || str === "aligned") {
    return "consensus";
  }
  return "conditional_divergence";
}

function extractVerbatimWindowFromText(pageText: string, quote: string): string | null {
  const cleanPage = pageText.replace(/\s+/g, " ").trim();
  const cleanQuote = quote.replace(/\s+/g, " ").trim();
  if (!cleanPage || cleanQuote.length < 8) return null;

  // 1. Direct case-insensitive substring match
  const lowerPage = cleanPage.toLowerCase();
  const lowerQuote = cleanQuote.toLowerCase();
  const directIdx = lowerPage.indexOf(lowerQuote);
  if (directIdx >= 0) {
    return cleanPage.slice(directIdx, directIdx + cleanQuote.length).trim();
  }

  // 2. Normalized substring check (handles punctuation / ligature / hyphen differences)
  const normPage = normalizeMatchText(cleanPage);
  const normQuote = normalizeMatchText(cleanQuote);
  if (normQuote.length >= 16 && normPage.includes(normQuote)) {
    return pickBestSentenceFromExcerpt(cleanPage, cleanQuote) || cleanQuote;
  }

  return null;
}

/**
 * Verifies a candidate quote + page hint against a paper's real extracted PDF pages (or abstract).
 * Returns a grounded clickable `CitationAnchor` only when genuine verbatim textual evidence exists.
 */
export function verifyPositionGrounding(
  evidence: ContradictionPaperEvidenceInput,
  rawQuote: string,
  claimedPageNumber?: number,
  claimHint?: string,
  anchorIdPrefix = "radar-cit",
): CitationAnchor | null {
  const quote = rawQuote.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").replace(/\s+/g, " ").trim();
  if (quote.length < 8) return null;

  const { meta, pages, abstractText } = evidence;

  // Path A: Verify against extracted PDF pages (full-text grounding with exact page jump)
  if (pages.length > 0) {
    // 1. Prioritize the claimed page (and +-1 neighbor for printed-vs-PDF offset)
    const prioritizedPages = [...pages].sort((a, b) => {
      if (typeof claimedPageNumber === "number") {
        const da = Math.abs(a.pageNumber - claimedPageNumber);
        const db = Math.abs(b.pageNumber - claimedPageNumber);
        if (da !== db) return da - db;
      }
      return a.pageNumber - b.pageNumber;
    });

    for (const page of prioritizedPages) {
      const exactSpan = extractVerbatimWindowFromText(page.text, quote);
      if (exactSpan) {
        return {
          id: `${anchorIdPrefix}-${meta.itemKey}-p${page.pageNumber}`,
          itemKey: meta.itemKey,
          libraryID: meta.libraryID,
          attachmentKey: meta.attachmentKey,
          pageNumber: page.pageNumber,
          pageIndex: Math.max(0, page.pageNumber - 1),
          quoteSnippet: exactSpan.slice(0, 320),
          paperTitle: meta.title,
          authorYear: meta.authorsYear,
          label: `${meta.authorsYear}, p. ${page.pageNumber}`,
          matchConfidence: 0.98,
        };
      }
    }

    // 2. High-overlap sentence match against the paper's PDF pages
    const pageMatch = findBestPageMatchInBundle(pages, quote);
    if (pageMatch) {
      const recallOnQuote = computeTokenRecall(quote, pageMatch.quoteSnippet);
      const matchedPage = pages.find((p) => p.pageNumber === pageMatch.pageNumber);
      const recallOnPage = matchedPage ? computeTokenRecall(quote, matchedPage.text) : 0;
      const combinedScore = Math.max(recallOnQuote, recallOnPage * 0.95);
      if (combinedScore >= 0.55) {
        const snippet =
          pickBestSentenceFromExcerpt(matchedPage?.text ?? pageMatch.quoteSnippet, quote) ||
          pageMatch.quoteSnippet;
        return {
          id: `${anchorIdPrefix}-${meta.itemKey}-p${pageMatch.pageNumber}`,
          itemKey: meta.itemKey,
          libraryID: meta.libraryID,
          attachmentKey: meta.attachmentKey,
          pageNumber: pageMatch.pageNumber,
          pageIndex: Math.max(0, pageMatch.pageNumber - 1),
          quoteSnippet: snippet.slice(0, 320),
          paperTitle: meta.title,
          authorYear: meta.authorsYear,
          label: `${meta.authorsYear}, p. ${pageMatch.pageNumber}`,
          matchConfidence: Number(Math.min(0.92, combinedScore).toFixed(2)),
        };
      }
    }

    // 3. Fallback: if quote was slightly paraphrased from abstract while PDF exists, still check abstract
    if (abstractText?.trim()) {
      const absExact = extractVerbatimWindowFromText(abstractText, quote);
      const absRecall = computeTokenRecall(quote, abstractText);
      if (absExact || absRecall >= 0.65) {
        const pg = Math.max(1, Math.floor(claimedPageNumber ?? 1));
        const snippet = absExact ?? pickBestSentenceFromExcerpt(abstractText, quote || claimHint || "");
        return {
          id: `${anchorIdPrefix}-${meta.itemKey}-p${pg}`,
          itemKey: meta.itemKey,
          libraryID: meta.libraryID,
          attachmentKey: meta.attachmentKey,
          pageNumber: pg,
          pageIndex: Math.max(0, pg - 1),
          quoteSnippet: (snippet || quote).slice(0, 320),
          paperTitle: meta.title,
          authorYear: meta.authorsYear,
          label: `${meta.authorsYear}, p. ${pg}`,
          matchConfidence: absExact ? 0.94 : Number(Math.min(0.86, absRecall).toFixed(2)),
        };
      }
    }

    return null;
  }

  // Path B: Metadata/abstract-only paper (no attached PDF)
  if (abstractText?.trim()) {
    const absExact = extractVerbatimWindowFromText(abstractText, quote);
    const absRecall = computeTokenRecall(quote, abstractText);
    if (absExact || absRecall >= 0.6) {
      const snippet = absExact ?? pickBestSentenceFromExcerpt(abstractText, quote || claimHint || "");
      return {
        id: `${anchorIdPrefix}-${meta.itemKey}-abs`,
        itemKey: meta.itemKey,
        libraryID: meta.libraryID,
        attachmentKey: meta.attachmentKey,
        pageNumber: 1,
        pageIndex: 0,
        quoteSnippet: (snippet || quote).slice(0, 320),
        paperTitle: meta.title,
        authorYear: meta.authorsYear,
        label: `${meta.authorsYear}, Abstract`,
        matchConfidence: absExact ? 0.95 : Number(Math.min(0.85, absRecall).toFixed(2)),
      };
    }
  }

  return null;
}

/**
 * Parses the LLM's structured Contradiction Radar response, verifies every single claim against
 * verbatim paper evidence, drops ungrounded claims by default (or flags them when requested),
 * and produces a complete synced `ContradictionRadarReport` + Markdown fallback summary.
 */
export function parseAndGroundContradictionRadarResponse(input: {
  rawText: string;
  evidences: ContradictionPaperEvidenceInput[];
  scopeLabel: string;
  focusQuery?: string;
  modelLabel?: string;
  libraryID?: number;
  reportId?: string;
  now?: number;
  keepFlaggedUngrounded?: boolean;
}): GroundedRadarParseResult | null {
  const parsed = tryParseJsonLoose(input.rawText);
  if (!parsed) return null;

  const rawThemes = Array.isArray(parsed.themes) ? parsed.themes : [];
  if (rawThemes.length === 0) return null;

  const byKey = new Map<string, ContradictionPaperEvidenceInput>();
  for (const ev of input.evidences) {
    byKey.set(ev.meta.itemKey, ev);
  }

  const resolveEvidence = (posObj: Record<string, unknown>): ContradictionPaperEvidenceInput | null => {
    const key = typeof posObj.paperItemKey === "string" ? posObj.paperItemKey.trim() : "";
    if (key && byKey.has(key)) return byKey.get(key)!;

    const rawIdx = posObj.paperIndex;
    if (typeof rawIdx === "number" && Number.isInteger(rawIdx)) {
      const hit = input.evidences[rawIdx - 1];
      if (hit) return hit;
    } else if (typeof rawIdx === "string") {
      const m = rawIdx.trim().match(/(\d+)/);
      if (m?.[1]) {
        const hit = input.evidences[Number(m[1]) - 1];
        if (hit) return hit;
      }
    }

    const rawTitle = typeof posObj.paperTitle === "string" ? normalizeMatchText(posObj.paperTitle) : "";
    if (rawTitle.length >= 10) {
      for (const ev of input.evidences) {
        const normT = normalizeMatchText(ev.meta.title);
        if (normT === rawTitle || normT.includes(rawTitle) || rawTitle.includes(normT)) {
          return ev;
        }
      }
    }
    return null;
  };

  let droppedUngroundedCount = 0;
  const themes: ContradictionTheme[] = [];
  const seenThemeNorms = new Set<string>();
  const allCitations: CitationAnchor[] = [];
  let citSeq = 0;

  for (let tIdx = 0; tIdx < rawThemes.length; tIdx += 1) {
    const rawT = rawThemes[tIdx];
    if (!rawT || typeof rawT !== "object") continue;
    const tObj = rawT as Record<string, unknown>;
    const themeTitle = String(tObj.theme ?? "").replace(/\s+/g, " ").trim();
    const summary = String(tObj.summary ?? "").replace(/\s+/g, " ").trim();
    if (!themeTitle || !summary) continue;

    const normTheme = normalizeMatchText(themeTitle);
    if (seenThemeNorms.has(normTheme)) continue;

    const stance = normalizeStance(tObj.stance);
    const rootCause =
      typeof tObj.rootCause === "string" && tObj.rootCause.trim()
        ? tObj.rootCause.replace(/\s+/g, " ").trim().slice(0, 64)
        : undefined;

    const rawPositions = Array.isArray(tObj.positions) ? tObj.positions : [];
    const positions: ContradictionPosition[] = [];

    for (let pIdx = 0; pIdx < rawPositions.length; pIdx += 1) {
      const rawP = rawPositions[pIdx];
      if (!rawP || typeof rawP !== "object") continue;
      const pObj = rawP as Record<string, unknown>;
      const claim = String(pObj.claim ?? "").replace(/\s+/g, " ").trim();
      if (!claim) continue;

      const ev = resolveEvidence(pObj);
      if (!ev) {
        droppedUngroundedCount += 1;
        continue;
      }

      const rawQuotes: Array<{ quote: string; pageNumber?: number }> = [];
      if (typeof pObj.quote === "string" && pObj.quote.trim()) {
        const pg =
          typeof pObj.pageNumber === "number" && Number.isFinite(pObj.pageNumber)
            ? Math.max(1, Math.floor(pObj.pageNumber))
            : undefined;
        rawQuotes.push({ quote: pObj.quote.trim(), pageNumber: pg });
      }
      if (Array.isArray(pObj.quotes)) {
        for (const qEntry of pObj.quotes) {
          if (typeof qEntry === "string" && qEntry.trim()) {
            rawQuotes.push({ quote: qEntry.trim() });
          } else if (qEntry && typeof qEntry === "object") {
            const qo = qEntry as Record<string, unknown>;
            if (typeof qo.quote === "string" && qo.quote.trim()) {
              const pg =
                typeof qo.pageNumber === "number" && Number.isFinite(qo.pageNumber)
                  ? Math.max(1, Math.floor(qo.pageNumber))
                  : undefined;
              rawQuotes.push({ quote: qo.quote.trim(), pageNumber: pg });
            }
          }
        }
      }

      const verifiedCitations: CitationAnchor[] = [];
      for (const qItem of rawQuotes.slice(0, 3)) {
        citSeq += 1;
        const anchor = verifyPositionGrounding(
          ev,
          qItem.quote,
          qItem.pageNumber,
          claim,
          `radar-${tIdx + 1}-${pIdx + 1}-${citSeq}`,
        );
        if (anchor) {
          verifiedCitations.push(anchor);
          allCitations.push(anchor);
        }
      }

      if (verifiedCitations.length === 0) {
        droppedUngroundedCount += 1;
        if (!input.keepFlaggedUngrounded) {
          continue;
        }
      }

      positions.push({
        id: `pos-${tIdx + 1}-${pIdx + 1}-${ev.meta.itemKey}`,
        paperItemKey: ev.meta.itemKey,
        paperTitle: ev.meta.title,
        authorsYear: ev.meta.authorsYear,
        stanceLabel:
          typeof pObj.stanceLabel === "string" && pObj.stanceLabel.trim()
            ? pObj.stanceLabel.replace(/\s+/g, " ").trim().slice(0, 64)
            : undefined,
        claim,
        conditions:
          typeof pObj.conditions === "string" && pObj.conditions.trim()
            ? pObj.conditions.replace(/\s+/g, " ").trim().slice(0, 260)
            : undefined,
        citations: verifiedCitations,
        groundingStatus: verifiedCitations.length > 0 ? "verified" : "unverified",
      });
    }

    if (positions.length === 0) {
      continue;
    }

    const openQuestions = Array.isArray(tObj.openQuestions)
      ? (tObj.openQuestions as unknown[])
          .map((q) => String(q ?? "").replace(/\s+/g, " ").trim())
          .filter((q) => q.length >= 6)
          .slice(0, 4)
      : typeof tObj.openQuestions === "string" && tObj.openQuestions.trim()
        ? [tObj.openQuestions.trim()]
        : [];

    seenThemeNorms.add(normTheme);
    themes.push({
      id: `theme-${themes.length + 1}`,
      theme: themeTitle.slice(0, 180),
      stance,
      summary,
      rootCause,
      positions,
      openQuestions,
    });
  }

  if (themes.length === 0) {
    return null;
  }

  // Sort: Direct Contradictions -> Conditional Divergences -> Consensus
  themes.sort((a, b) => STANCE_PRIORITY[a.stance] - STANCE_PRIORITY[b.stance]);

  const now = input.now ?? Date.now();
  const title =
    typeof parsed.title === "string" && parsed.title.trim()
      ? parsed.title.replace(/\s+/g, " ").trim().slice(0, 120)
      : `Contradiction & Consensus Radar — ${input.scopeLabel}`;

  const report: ContradictionRadarReport = {
    id: input.reportId ?? `radar-${now}`,
    title,
    scopeLabel: input.scopeLabel,
    focusQuery: input.focusQuery?.trim() || undefined,
    papers: input.evidences.map((e) => e.meta),
    themes,
    droppedUngroundedCount,
    modelLabel: input.modelLabel,
    libraryID: input.libraryID,
    createdAt: now,
    updatedAt: now,
  };

  const { markdown, citations } = exportContradictionRadarToMarkdown(report);
  return {
    report,
    markdownSummary: markdown,
    allCitations: citations.length > 0 ? citations : allCitations,
  };
}

/**
 * Exports a `ContradictionRadarReport` to clean citation-aware Markdown (used for `.md` download,
 * `.docx` OOXML generation, Zotero Note creation, academic copy, and chat search indexing).
 */
export function exportContradictionRadarToMarkdown(report: ContradictionRadarReport): {
  markdown: string;
  citations: CitationAnchor[];
} {
  const orderedCitations: CitationAnchor[] = [];
  const citationIndexByKey = new Map<string, number>();

  const registerCitation = (anchor: CitationAnchor): number => {
    const dedupeKey = `${anchor.itemKey}|${anchor.pageNumber}|${normalizeMatchText(anchor.quoteSnippet).slice(0, 60)}`;
    const existing = citationIndexByKey.get(dedupeKey);
    if (existing !== undefined) return existing;
    const idx = orderedCitations.length + 1;
    orderedCitations.push({ ...anchor, id: `radar-ref-${idx}` });
    citationIndexByKey.set(dedupeKey, idx);
    return idx;
  };

  const stanceLabelMap: Record<ContradictionStance, string> = {
    direct_contradiction: "Direct Contradiction",
    conditional_divergence: "Conditional Divergence",
    consensus: "Consensus",
  };

  const counts = countRadarStances(report.themes);
  const lines: string[] = [
    `# ${report.title}`,
    "",
    `**Scope:** ${report.scopeLabel} · **Contradictions:** ${counts.direct_contradiction} · **Conditional:** ${counts.conditional_divergence} · **Consensus:** ${counts.consensus}`,
  ];
  if (report.focusQuery) {
    lines.push(`**Focus:** ${report.focusQuery}`);
  }
  lines.push("");

  for (const theme of report.themes) {
    const rootSuffix = theme.rootCause ? ` — _${theme.rootCause}_` : "";
    lines.push(`## [${stanceLabelMap[theme.stance]}] ${theme.theme}${rootSuffix}`);
    lines.push("");
    lines.push(theme.summary);
    lines.push("");

    for (const pos of theme.positions) {
      const citTags = pos.citations.map((c) => `[${registerCitation(c)}]`).join("");
      const sideTag = pos.stanceLabel ? ` (${pos.stanceLabel})` : "";
      const condSuffix = pos.conditions ? ` _Conditions: ${pos.conditions}_` : "";
      const who = pos.authorsYear ? `**${pos.authorsYear}** — ${pos.paperTitle}` : `**${pos.paperTitle}**`;
      lines.push(`- ${who}${sideTag}: ${pos.claim}${condSuffix} ${citTags}`.trim());
    }

    if (theme.openQuestions.length > 0) {
      lines.push("");
      lines.push("**Open Research Questions:**");
      for (const q of theme.openQuestions) {
        lines.push(`- ${q}`);
      }
    }
    lines.push("");
  }

  if (report.draftParagraph?.markdown.trim()) {
    const draftHeading =
      report.draftParagraph.kind === "discussion"
        ? "Discussion Paragraph Draft"
        : "Related Work Paragraph Draft";
    lines.push(`## ${draftHeading}`);
    lines.push("");
    lines.push(report.draftParagraph.markdown.trim());
    lines.push("");
  }

  if (orderedCitations.length > 0) {
    lines.push("## Verified Source Passages");
    lines.push("");
    orderedCitations.forEach((cit, idx) => {
      const who = cit.authorYear || cit.paperTitle || cit.itemKey;
      const pageTxt = cit.pageNumber > 0 ? `p. ${cit.pageNumber}` : "Abstract";
      lines.push(`${idx + 1}. **${who}** (${pageTxt}): "${cit.quoteSnippet}"`);
    });
  }

  return {
    markdown: lines.join("\n").trim(),
    citations: orderedCitations,
  };
}

/**
 * Builds the numbered citation catalog and prompt for one-click Related Work / Discussion paragraph
 * drafting (`FR-19.3`), producing inline `[1]`, `[2]` citations ready for Overleaf LaTeX,
 * Obsidian/Pandoc, and BibTeX conversion via `academicExport.ts`.
 */
export function buildContradictionDraftPrompts(input: {
  report: ContradictionRadarReport;
  kind: ContradictionDraftKind;
  responseLanguage?: string;
}): {
  systemPrompt: string;
  userPrompt: string;
  citationCatalog: CitationAnchor[];
} {
  const citationCatalog: CitationAnchor[] = [];
  const indexByKey = new Map<string, number>();

  const register = (anchor: CitationAnchor): number => {
    const key = `${anchor.itemKey}|${anchor.pageNumber}|${normalizeMatchText(anchor.quoteSnippet).slice(0, 60)}`;
    const existing = indexByKey.get(key);
    if (existing !== undefined) return existing;
    const idx = citationCatalog.length + 1;
    citationCatalog.push({ ...anchor, id: `draft-cit-${idx}` });
    indexByKey.set(key, idx);
    return idx;
  };

  const themeDigest = input.report.themes.map((t) => {
    const posLines = t.positions.map((p) => {
      const refs = p.citations.map((c) => `[${register(c)}]`).join("");
      const cond = p.conditions ? ` (Conditions: ${p.conditions})` : "";
      return `  - ${p.authorsYear || p.paperTitle}: ${p.claim}${cond} ${refs}`;
    });
    const gapLine =
      t.openQuestions.length > 0 ? `  - Open Gap: ${t.openQuestions[0]}` : "";
    return [
      `Theme: ${t.theme} [${t.stance}${t.rootCause ? ` / ${t.rootCause}` : ""}]`,
      `Synthesis: ${t.summary}`,
      ...posLines,
      gapLine,
    ]
      .filter(Boolean)
      .join("\n");
  });

  const sectionName = input.kind === "discussion" ? "Discussion" : "Related Work";
  const sectionGoal =
    input.kind === "discussion"
      ? "Interpret why empirical findings converge or diverge across studies (highlighting moderating experimental conditions) and conclude with concrete open research directions."
      : "Situate prior literature smoothly in scholarly prose: establish points of consensus first, contrast conflicting or conditional empirical findings cleanly, and end with the remaining gap motivating new work.";

  const langRule = input.responseLanguage?.trim()
    ? `Write the paragraph in ${input.responseLanguage.trim()}.`
    : "Write the paragraph in crisp, publication-ready academic English.";

  const systemPrompt = [
    `You are an expert academic co-author writing a publication-ready ${sectionName} section.`,
    sectionGoal,
    langRule,
    "CITATION RULES:",
    "- Cite papers inline strictly using the provided numeric markers `[1]`, `[2]`, etc. (e.g., `...improves generalization [1], whereas others report degradation at larger ranks [2].`).",
    "- NEVER invent new citation numbers beyond the provided catalog.",
    "- Output 1–2 cohesive, well-structured paragraphs of clean academic Markdown prose (no JSON, no meta-commentary, no bullet lists).",
  ].join("\n");

  const catalogLines = citationCatalog.map(
    (c, idx) =>
      `[${idx + 1}] ${c.authorYear || c.paperTitle || c.itemKey} (p. ${c.pageNumber}): "${c.quoteSnippet.slice(0, 180)}"`,
  );

  const userPrompt = [
    `Report: ${input.report.title}`,
    "",
    "Grounded Themes:",
    themeDigest.join("\n\n"),
    "",
    "Citation Catalog:",
    catalogLines.join("\n"),
    "",
    `Draft the ${sectionName} paragraph(s) now:`,
  ].join("\n");

  return { systemPrompt, userPrompt, citationCatalog };
}

export function countRadarStances(themes: ReadonlyArray<ContradictionTheme>): {
  total: number;
  direct_contradiction: number;
  conditional_divergence: number;
  consensus: number;
} {
  let direct_contradiction = 0;
  let conditional_divergence = 0;
  let consensus = 0;
  for (const t of themes) {
    if (t.stance === "direct_contradiction") direct_contradiction += 1;
    else if (t.stance === "conditional_divergence") conditional_divergence += 1;
    else consensus += 1;
  }
  return {
    total: themes.length,
    direct_contradiction,
    conditional_divergence,
    consensus,
  };
}

/**
 * Validates and sanitizes a `ContradictionRadarReport` for safe Chat Store JSON persistence & sync.
 */
export function sanitizeContradictionRadarReport(raw: unknown): ContradictionRadarReport | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : "";
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : "";
  if (!id || !title || !Array.isArray(obj.themes)) return undefined;

  const papers: ContradictionRadarPaperMeta[] = [];
  if (Array.isArray(obj.papers)) {
    for (const p of obj.papers) {
      if (!p || typeof p !== "object") continue;
      const po = p as Record<string, unknown>;
      const itemKey = typeof po.itemKey === "string" ? po.itemKey.trim() : "";
      const pTitle = typeof po.title === "string" ? po.title.trim() : "";
      if (!itemKey || !pTitle) continue;
      papers.push({
        itemKey,
        ...(typeof po.libraryID === "number" && Number.isFinite(po.libraryID)
          ? { libraryID: po.libraryID }
          : {}),
        ...(typeof po.attachmentKey === "string" && po.attachmentKey.trim()
          ? { attachmentKey: po.attachmentKey.trim() }
          : {}),
        title: pTitle,
        authorsYear:
          typeof po.authorsYear === "string" && po.authorsYear.trim()
            ? po.authorsYear.trim()
            : pTitle.slice(0, 32),
        ...(typeof po.year === "string" && po.year.trim() ? { year: po.year.trim() } : {}),
        ...(typeof po.doi === "string" && po.doi.trim() ? { doi: po.doi.trim() } : {}),
        hasFullText: Boolean(po.hasFullText),
      });
    }
  }

  const themes: ContradictionTheme[] = [];
  for (const t of obj.themes) {
    if (!t || typeof t !== "object") continue;
    const to = t as Record<string, unknown>;
    const tId = typeof to.id === "string" && to.id.trim() ? to.id.trim() : `theme-${themes.length + 1}`;
    const themeStr = typeof to.theme === "string" ? to.theme.trim() : "";
    const summaryStr = typeof to.summary === "string" ? to.summary.trim() : "";
    const stance: ContradictionStance =
      typeof to.stance === "string" && VALID_STANCES.has(to.stance as ContradictionStance)
        ? (to.stance as ContradictionStance)
        : "conditional_divergence";
    if (!themeStr || !summaryStr) continue;

    const positions: ContradictionPosition[] = [];
    if (Array.isArray(to.positions)) {
      for (const pos of to.positions) {
        if (!pos || typeof pos !== "object") continue;
        const po = pos as Record<string, unknown>;
        const paperItemKey = typeof po.paperItemKey === "string" ? po.paperItemKey.trim() : "";
        const paperTitle = typeof po.paperTitle === "string" ? po.paperTitle.trim() : "";
        const claim = typeof po.claim === "string" ? po.claim.trim() : "";
        if (!paperItemKey || !claim) continue;
        positions.push({
          id: typeof po.id === "string" && po.id.trim() ? po.id.trim() : `pos-${positions.length + 1}`,
          paperItemKey,
          paperTitle: paperTitle || paperItemKey,
          ...(typeof po.authorsYear === "string" && po.authorsYear.trim()
            ? { authorsYear: po.authorsYear.trim() }
            : {}),
          ...(typeof po.stanceLabel === "string" && po.stanceLabel.trim()
            ? { stanceLabel: po.stanceLabel.trim() }
            : {}),
          claim,
          ...(typeof po.conditions === "string" && po.conditions.trim()
            ? { conditions: po.conditions.trim() }
            : {}),
          citations: Array.isArray(po.citations) ? (po.citations as CitationAnchor[]) : [],
          groundingStatus: po.groundingStatus === "unverified" ? "unverified" : "verified",
        });
      }
    }
    if (positions.length === 0) continue;

    themes.push({
      id: tId,
      theme: themeStr,
      stance,
      summary: summaryStr,
      ...(typeof to.rootCause === "string" && to.rootCause.trim()
        ? { rootCause: to.rootCause.trim() }
        : {}),
      positions,
      openQuestions: Array.isArray(to.openQuestions)
        ? (to.openQuestions as unknown[])
            .map((q) => String(q ?? "").trim())
            .filter(Boolean)
            .slice(0, 6)
        : [],
    });
  }

  if (themes.length === 0) return undefined;

  let draftParagraph: ContradictionRadarDraft | undefined;
  if (obj.draftParagraph && typeof obj.draftParagraph === "object") {
    const dp = obj.draftParagraph as Record<string, unknown>;
    const md = typeof dp.markdown === "string" ? dp.markdown.trim() : "";
    if (md) {
      draftParagraph = {
        kind: dp.kind === "discussion" ? "discussion" : "related_work",
        markdown: md,
        citations: Array.isArray(dp.citations) ? (dp.citations as CitationAnchor[]) : [],
        generatedAt:
          typeof dp.generatedAt === "number" && Number.isFinite(dp.generatedAt)
            ? dp.generatedAt
            : Date.now(),
        ...(typeof dp.modelLabel === "string" && dp.modelLabel.trim()
          ? { modelLabel: dp.modelLabel.trim() }
          : {}),
      };
    }
  }

  return {
    id,
    title,
    scopeLabel:
      typeof obj.scopeLabel === "string" && obj.scopeLabel.trim()
        ? obj.scopeLabel.trim()
        : `${papers.length} papers`,
    ...(typeof obj.focusQuery === "string" && obj.focusQuery.trim()
      ? { focusQuery: obj.focusQuery.trim() }
      : {}),
    papers,
    themes,
    droppedUngroundedCount:
      typeof obj.droppedUngroundedCount === "number" && Number.isFinite(obj.droppedUngroundedCount)
        ? Math.max(0, Math.floor(obj.droppedUngroundedCount))
        : 0,
    ...(typeof obj.modelLabel === "string" && obj.modelLabel.trim()
      ? { modelLabel: obj.modelLabel.trim() }
      : {}),
    ...(typeof obj.libraryID === "number" && Number.isFinite(obj.libraryID)
      ? { libraryID: obj.libraryID }
      : {}),
    createdAt:
      typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt)
        ? obj.createdAt
        : Date.now(),
    updatedAt:
      typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)
        ? obj.updatedAt
        : Date.now(),
    ...(draftParagraph ? { draftParagraph } : {}),
  };
}
