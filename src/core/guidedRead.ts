/**
 * Pure TypeScript Core Engine for Epic 41 — Guided Paper Skim & Auto-Highlight Roadmap
 * (`/guide-read`, `FR-41.1`, `FR-41.2`, `FR-41.3`).
 *
 * - Extracts a deterministic PDF section outline with page spans and local reading-time estimates.
 * - Builds Research-Persona-aware LLM prompts classifying every section as `must_read`, `skim`,
 *   or `skip` and requesting 5 color-coded high-signal verbatim sentences.
 * - Strictly validates all 5 highlight quotes and section anchors against the PDF text index
 *   via Prism's 4-pass `matchQuoteToTextSpans` engine (auto-correcting off-by-one page numbers).
 * - Zero Zotero, DOM, or Node built-in dependencies — 100% unit-testable under Vitest.
 */

import { estimateReadingTimeFromPdfStats } from "./libraryHygiene";
import { matchQuoteToTextSpans, type TextLayerSpan } from "./pdfHighlightMatch";
import type {
  CitationAnchor,
  GuidedReadKeyPassage,
  GuidedReadPassageRole,
  GuidedReadPayload,
  GuidedReadPriority,
  GuidedReadSectionItem,
  LlmChatMessage,
} from "./types";

export interface GuidedReadPageInput {
  pageNumber: number;
  text: string;
}

export interface GuidedReadPaperMeta {
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  title: string;
  authorsYear?: string;
  venue?: string;
  abstractNote?: string;
  hasPdf: boolean;
}

export interface ExtractedSectionOutlineItem {
  heading: string;
  pageNumber: number;
  endPageNumber: number;
  wordCount: number;
  estimatedMinutes: number;
  openingSnippet?: string;
}

export interface GuidedReadRoleMeta {
  role: GuidedReadPassageRole;
  colorHex: string;
  colorName: string;
  defaultLabel: string;
  tagSlug: string;
}

/**
 * Canonical 5 color-coded highlight roles mapped directly to Zotero's built-in palette (FR-41.1).
 */
export const GUIDED_READ_ROLE_DEFS: readonly GuidedReadRoleMeta[] = [
  {
    role: "core_claim",
    colorHex: "#ffd400",
    colorName: "Yellow",
    defaultLabel: "Core Claim / Motivation",
    tagSlug: "prism-claim",
  },
  {
    role: "key_method",
    colorHex: "#2ea8e5",
    colorName: "Blue",
    defaultLabel: "Key Method / Contribution",
    tagSlug: "prism-method",
  },
  {
    role: "headline_result",
    colorHex: "#5fb236",
    colorName: "Green",
    defaultLabel: "Headline Quantitative Result",
    tagSlug: "prism-result",
  },
  {
    role: "main_limitation",
    colorHex: "#ff6666",
    colorName: "Red",
    defaultLabel: "Main Limitation / Caveat",
    tagSlug: "prism-limitation",
  },
  {
    role: "experimental_setup",
    colorHex: "#a28ae5",
    colorName: "Purple",
    defaultLabel: "Experimental Setup / Dataset",
    tagSlug: "prism-setup",
  },
];

const ROLE_META_BY_ID = new Map<GuidedReadPassageRole, GuidedReadRoleMeta>(
  GUIDED_READ_ROLE_DEFS.map((d) => [d.role, d]),
);

export function getGuidedReadRoleMeta(role: GuidedReadPassageRole): GuidedReadRoleMeta {
  return ROLE_META_BY_ID.get(role) ?? GUIDED_READ_ROLE_DEFS[0]!;
}

const MAX_SECTIONS = 14;
const MAX_PROMPT_TOTAL_CHARS = 52_000;
const MIN_PASSAGE_MATCH_CONFIDENCE = 0.72;
const STRONG_PASSAGE_MATCH_CONFIDENCE = 0.86;
const MIN_SECTION_ANCHOR_CONFIDENCE = 0.66;

// ── 1. Deterministic PDF Section Outline Extractor ───────────────────────────

const NUMBERED_HEADING_RE =
  /^(?:(?:\d{1,2}(?:\.\d{1,2}){0,2}|[IVX]{1,4}|[A-H](?:\.\d{1,2})?)[.)]?\s+|Appendix\s+[A-H0-9][.:]?\s+)([A-Z\u4e00-\u9fff][^\n]{2,82})$/;

const CANONICAL_UNNUMBERED_HEADINGS = new Set([
  "abstract",
  "introduction",
  "background",
  "background and motivation",
  "motivation",
  "preliminaries",
  "problem formulation",
  "problem statement",
  "related work",
  "related works",
  "prior work",
  "method",
  "methods",
  "methodology",
  "approach",
  "proposed method",
  "framework",
  "system design",
  "architecture",
  "algorithm",
  "implementation",
  "experimental setup",
  "experiments",
  "experimental results",
  "evaluation",
  "results",
  "empirical results",
  "ablation study",
  "ablation studies",
  "ablations",
  "analysis",
  "discussion",
  "limitations",
  "limitations and future work",
  "threats to validity",
  "broader impact",
  "ethics statement",
  "reproducibility statement",
  "conclusion",
  "conclusions",
  "conclusions and future work",
  "future work",
  "appendix",
  "supplementary material",
  "references",
  "acknowledgments",
  "acknowledgements",
]);

function looksLikeAcademicHeading(rawLine: string): boolean {
  const line = rawLine.replace(/\s+/g, " ").trim();
  if (line.length < 3 || line.length > 88) return false;
  if (/^(?:fig(?:ure)?\.?|table|tab\.?|algorithm|alg\.?|eq(?:uation)?\.?|listing)\s*\d/i.test(line)) {
    return false;
  }
  if (/[.,;!?]$/.test(line) && !/^[A-Z]\.$/.test(line)) return false;
  // Reject table/numeric rows where > 35% of tokens are numeric
  const tokens = line.split(/\s+/);
  const numTokens = tokens.filter((t) => /^[\d.%±+-]+$/.test(t)).length;
  if (tokens.length >= 3 && numTokens / tokens.length > 0.35) return false;
  if (tokens.length > 13) return false;

  const lower = line.toLowerCase().replace(/^[:\-\s]+|[:\-\s]+$/g, "");
  if (CANONICAL_UNNUMBERED_HEADINGS.has(lower)) return true;

  const numMatch = line.match(NUMBERED_HEADING_RE);
  if (!numMatch) return false;
  const titlePart = (numMatch[1] ?? "").trim();
  if (titlePart.length < 3) return false;
  // Avoid matching years like "2024 Proceedings of..." or citation lines "[1] Smith..."
  if (/^(?:19|20)\d{2}\b/.test(line)) return false;
  // Title part should contain letters and not look like a full sentence with many lowercase words
  if (!/[A-Za-z\u4e00-\u9fff]{3,}/.test(titlePart)) return false;
  return true;
}

function normalizeHeadingKey(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .trim();
}

function extractFirstGoodSentence(lines: string[], startIdx: number): string | undefined {
  const buf: string[] = [];
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 12); i++) {
    const clean = (lines[i] ?? "").replace(/\s+/g, " ").trim();
    if (!clean) {
      if (buf.length > 0) break;
      continue;
    }
    if (looksLikeAcademicHeading(clean)) break;
    buf.push(clean);
    if (buf.join(" ").length >= 180) break;
  }
  const joined = buf.join(" ").replace(/\s+/g, " ").trim();
  if (joined.length < 24) return undefined;
  const sentenceMatch = joined.match(/^(.{24,200}?[.!?])(?:\s|$)/);
  return (sentenceMatch?.[1] ?? joined.slice(0, 160)).trim();
}

/**
 * Extracts a clean, page-anchored academic section outline directly from extracted PDF pages.
 */
export function extractPdfSectionOutline(
  pages: readonly GuidedReadPageInput[],
): ExtractedSectionOutlineItem[] {
  if (!pages || pages.length === 0) return [];
  const sortedPages = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const rawHits: Array<{
    heading: string;
    pageNumber: number;
    lineIdx: number;
    openingSnippet?: string;
  }> = [];
  const seenKeys = new Set<string>();
  let inReferences = false;

  for (const page of sortedPages) {
    const lines = String(page.text ?? "").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = (lines[i] ?? "").replace(/\s+/g, " ").trim();
      if (!line) continue;

      // Support IEEE / ACM inline `Abstract—...` or `Abstract: ...` on page 1
      if (page.pageNumber === 1 && !seenKeys.has("abstract") && /^abstract\s*[—–:-]\s*\S+/i.test(line)) {
        seenKeys.add("abstract");
        const remainder = line.replace(/^abstract\s*[—–:-]\s*/i, "").trim();
        rawHits.push({
          heading: "Abstract",
          pageNumber: page.pageNumber,
          lineIdx: i,
          openingSnippet: remainder.length >= 24 ? remainder.slice(0, 180) : extractFirstGoodSentence(lines, i + 1),
        });
        continue;
      }

      if (!looksLikeAcademicHeading(line)) continue;
      const key = normalizeHeadingKey(line);
      if (!key || seenKeys.has(key)) continue;

      const isRefs = /^(?:\d+\s+)?references$/i.test(key);
      if (isRefs && rawHits.length >= 2) {
        inReferences = true;
        seenKeys.add(key);
        rawHits.push({ heading: "References", pageNumber: page.pageNumber, lineIdx: i });
        continue;
      }

      // Skip numbered bibliography entries inside References; resume only when an Appendix begins
      if (inReferences) {
        const isAppendixStart =
          /^(?:appendix|supplementary\s+material)\b/i.test(line) ||
          /^[A-H](?:\.\d{1,2})?[.)]?\s+(?:Additional|Proof|Hyperparameter|Implementation|Experimental|Detail|Ablation|Dataset|Algorithm|More|Supplementary)/i.test(
            line,
          );
        if (!isAppendixStart) continue;
        inReferences = false;
      }

      seenKeys.add(key);
      rawHits.push({
        heading: line.slice(0, 90),
        pageNumber: page.pageNumber,
        lineIdx: i,
        openingSnippet: extractFirstGoodSentence(lines, i + 1),
      });
    }
  }

  if (rawHits.length === 0) {
    // Fallback chunked outline when PDF has stripped newlines or non-standard layout
    const total = sortedPages.length;
    const first = sortedPages[0]!;
    const mid = sortedPages[Math.floor(total / 2)]!;
    const last = sortedPages[total - 1]!;
    const fallback: ExtractedSectionOutlineItem[] = [
      {
        heading: "Opening & Overview",
        pageNumber: first.pageNumber,
        endPageNumber: Math.max(first.pageNumber, Math.min(total, first.pageNumber + 1)),
        wordCount: first.text.split(/\s+/).filter(Boolean).length,
        estimatedMinutes: 2,
        openingSnippet: extractFirstGoodSentence(first.text.split(/\r?\n/), 0),
      },
    ];
    if (total >= 3) {
      fallback.push({
        heading: "Core Technical Sections",
        pageNumber: mid.pageNumber,
        endPageNumber: Math.max(mid.pageNumber, last.pageNumber - 1),
        wordCount: mid.text.split(/\s+/).filter(Boolean).length * Math.max(1, total - 2),
        estimatedMinutes: Math.max(3, Math.round((total - 2) * 1.4)),
        openingSnippet: extractFirstGoodSentence(mid.text.split(/\r?\n/), 0),
      });
    }
    if (total >= 2) {
      fallback.push({
        heading: "Results & Conclusion",
        pageNumber: last.pageNumber,
        endPageNumber: last.pageNumber,
        wordCount: last.text.split(/\s+/).filter(Boolean).length,
        estimatedMinutes: 2,
        openingSnippet: extractFirstGoodSentence(last.text.split(/\r?\n/), 0),
      });
    }
    return fallback;
  }

  const lastPageNum = sortedPages[sortedPages.length - 1]!.pageNumber;
  const pageWordCounts = new Map<number, number>();
  for (const p of sortedPages) {
    pageWordCounts.set(p.pageNumber, p.text.split(/\s+/).filter(Boolean).length);
  }

  const out: ExtractedSectionOutlineItem[] = [];
  for (let i = 0; i < rawHits.length && out.length < MAX_SECTIONS; i++) {
    const cur = rawHits[i]!;
    const next = rawHits[i + 1];
    const endPage = next ? Math.max(cur.pageNumber, next.pageNumber) : lastPageNum;
    let words = 0;
    for (let p = cur.pageNumber; p <= endPage; p++) {
      const pw = pageWordCounts.get(p) ?? 420;
      // Split credit when start & end share a page with adjacent sections
      const shareDiv = p === cur.pageNumber && next && next.pageNumber === cur.pageNumber ? 2 : 1;
      words += Math.round(pw / shareDiv);
    }
    const mins = Math.max(1, Math.min(25, Math.round(words / 240)));
    out.push({
      heading: cur.heading,
      pageNumber: cur.pageNumber,
      endPageNumber: endPage,
      wordCount: words,
      estimatedMinutes: mins,
      openingSnippet: cur.openingSnippet,
    });
  }
  return out;
}

// ── 2. 4-Pass PDF Highlight Quote Verifier (FR-41.1) ────────────────────────

function pageTextToSpans(text: string): TextLayerSpan[] {
  const lines = String(text ?? "").split(/\r?\n/);
  const spans: TextLayerSpan[] = [];
  let idx = 0;
  for (const rawLine of lines) {
    const clean = rawLine.trim();
    if (!clean) continue;
    // Emit word-level spans so sub-sentence and cross-line quotes align precisely
    const words = clean.split(/\s+/).filter(Boolean);
    for (const w of words) {
      spans.push({ index: idx++, text: w });
    }
  }
  return spans;
}

/**
 * Rejoins hyphenated PDF line wraps (e.g. `"com- press"` -> `"compress"`) while preserving
 * compound modifiers and hyphenated proper nouns.
 */
export function dehyphenateMatchedText(raw: string): string {
  return String(raw ?? "")
    .replace(/([a-zA-Z])[\u2010-\u2015-]\s+([a-z])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

export interface PdfQuoteVerificationResult {
  pageNumber: number;
  verified: boolean;
  confidence: number;
  matchedText: string;
  pageCorrected: boolean;
}

/**
 * Verifies a verbatim quote against extracted PDF pages using Prism's 4-pass
 * `matchQuoteToTextSpans` matcher. Checks the claimed page first, then searches adjacent
 * and remaining pages to auto-correct misstated page numbers.
 */
export function verifyQuoteAgainstPdfPages(
  quote: string,
  claimedPage: number,
  pages: readonly GuidedReadPageInput[],
  spansByPage?: Map<number, TextLayerSpan[]>,
  minConfidence = MIN_PASSAGE_MATCH_CONFIDENCE,
): PdfQuoteVerificationResult {
  const trimmed = String(quote ?? "").replace(/\s+/g, " ").trim();
  const validPages = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const safeFallbackPage =
    validPages.find((p) => p.pageNumber === claimedPage)?.pageNumber ??
    validPages[0]?.pageNumber ??
    Math.max(1, Math.round(claimedPage) || 1);

  if (!trimmed || trimmed.length < 10 || validPages.length === 0) {
    return {
      pageNumber: safeFallbackPage,
      verified: false,
      confidence: 0,
      matchedText: trimmed,
      pageCorrected: false,
    };
  }

  const getSpans = (p: GuidedReadPageInput): TextLayerSpan[] => {
    if (spansByPage?.has(p.pageNumber)) return spansByPage.get(p.pageNumber)!;
    const built = pageTextToSpans(p.text);
    spansByPage?.set(p.pageNumber, built);
    return built;
  };

  // Probe order: claimed page -> ±1 -> ±2 -> all remaining pages
  const orderedPages = [...validPages].sort((a, b) => {
    const da = Math.abs(a.pageNumber - safeFallbackPage);
    const db = Math.abs(b.pageNumber - safeFallbackPage);
    return da !== db ? da - db : a.pageNumber - b.pageNumber;
  });

  let bestPage = safeFallbackPage;
  let bestConfidence = 0;
  let bestMatchedText = trimmed;

  for (const page of orderedPages) {
    const spans = getSpans(page);
    if (spans.length === 0) continue;
    const match = matchQuoteToTextSpans(trimmed, spans);
    if (match && match.confidence > bestConfidence) {
      bestConfidence = match.confidence;
      bestPage = page.pageNumber;
      bestMatchedText = match.matchedText || trimmed;
      if (bestPage === safeFallbackPage && bestConfidence >= STRONG_PASSAGE_MATCH_CONFIDENCE) {
        break;
      }
      if (bestConfidence >= 0.96) {
        break;
      }
    }
  }

  const verified = bestConfidence >= minConfidence;
  const cleanedMatched = dehyphenateMatchedText(bestMatchedText);
  return {
    pageNumber: verified ? bestPage : safeFallbackPage,
    verified,
    confidence: Number(bestConfidence.toFixed(3)),
    matchedText: verified && cleanedMatched.length >= 12 ? cleanedMatched : trimmed,
    pageCorrected: verified && bestPage !== safeFallbackPage,
  };
}

// ── 3. Persona-Aware Prompt Builder ─────────────────────────────────────────

function isLikelyPureReferencesPage(text: string): boolean {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 6) return false;
  const refLineHits = lines.filter(
    (l) =>
      /^\[\d{1,3}\]\s+/.test(l) ||
      /\b(?:Proceedings of|In\s+(?:NeurIPS|ICML|ICLR|CVPR|ACL|EMNLP|AAAI|IEEE|ACM)|arXiv preprint|doi:\s*10\.|et al\.,?\s*\(?(?:19|20)\d{2}\)?)/i.test(
        l,
      ),
  ).length;
  return refLineHits / lines.length >= 0.42 && !/^(?:appendix|supplementary)\b/im.test(text);
}

function buildBoundedPaperContext(
  pages: readonly GuidedReadPageInput[],
  outline: readonly ExtractedSectionOutlineItem[],
): string {
  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const refsSection = outline.find((s) => /^(?:\d+\s+)?references$/i.test(normalizeHeadingKey(s.heading)));
  const appendixAfterRefs = refsSection
    ? outline.find((s) => s.pageNumber > refsSection.pageNumber && /appendix|supplementary/i.test(s.heading))
    : undefined;

  const isRefsPage = (p: GuidedReadPageInput): boolean => {
    if (refsSection && p.pageNumber > refsSection.pageNumber) {
      if (!appendixAfterRefs || p.pageNumber < appendixAfterRefs.pageNumber) {
        return true;
      }
    }
    return isLikelyPureReferencesPage(p.text);
  };

  // Pre-trim pure References pages so the paper's true technical body, experiments, and limitations
  // receive nearly 100% of the prompt token budget even on 25-35 page papers.
  const prepared = sorted.map((p) => {
    const raw = p.text.trim();
    if (isRefsPage(p) && raw.length > 360) {
      return {
        pageNumber: p.pageNumber,
        text: `${raw.slice(0, 260).replace(/\s+/g, " ").trim()} … [References bibliography omitted]`,
        isRefs: true,
      };
    }
    return { pageNumber: p.pageNumber, text: raw, isRefs: false };
  });

  const fullJoined = prepared
    .map((p) => `[PAGE ${p.pageNumber}]\n${p.text}`)
    .join("\n\n");
  if (fullJoined.length <= MAX_PROMPT_TOTAL_CHARS) {
    return fullJoined;
  }

  const bodyCount = Math.max(1, prepared.filter((p) => !p.isRefs).length);
  const perPageCap = Math.max(1200, Math.floor(MAX_PROMPT_TOTAL_CHARS / bodyCount));
  const parts: string[] = [];
  let remaining = MAX_PROMPT_TOTAL_CHARS;
  for (let i = 0; i < prepared.length && remaining > 400; i++) {
    const p = prepared[i]!;
    if (p.isRefs) {
      const chunk = `[PAGE ${p.pageNumber}]\n${p.text}`;
      parts.push(chunk);
      remaining -= chunk.length + 2;
      continue;
    }
    const isPriorityBody =
      i < 3 ||
      /\b(?:limitation|conclusion|ablation|main result|experimental setup|evaluation)\b/i.test(
        p.text.slice(0, 1200),
      );
    const budget = Math.min(remaining - 40, isPriorityBody ? Math.round(perPageCap * 1.4) : perPageCap);
    const cleaned = p.text.replace(/\s+/g, " ").trim();
    const slice =
      cleaned.length <= budget
        ? cleaned
        : `${cleaned.slice(0, Math.round(budget * 0.72)).trim()} … ${cleaned.slice(-Math.round(budget * 0.24)).trim()}`;
    const chunk = `[PAGE ${p.pageNumber}]\n${slice}`;
    parts.push(chunk);
    remaining -= chunk.length + 2;
  }
  return parts.join("\n\n");
}

export function buildGuidedReadMessages(input: {
  paper: GuidedReadPaperMeta;
  pages: readonly GuidedReadPageInput[];
  outline: readonly ExtractedSectionOutlineItem[];
  personaText?: string;
  focusAngle?: string;
  targetLanguageName?: string | null;
}): LlmChatMessage[] {
  const { paper, pages, outline, personaText, focusAngle, targetLanguageName } = input;
  const languageDirective = targetLanguageName
    ? `Write "tldr", section "takeaway", "whyPriority", and passage "comment" in ${targetLanguageName}. CRITICAL: Keep every "quote" and "anchorQuote" 100% VERBATIM in the original PDF language (never translate quotes!).`
    : `Write explanations in the user's prompt language (or English by default), while keeping every "quote" and "anchorQuote" 100% VERBATIM from the PDF text.`;

  const personaBlock = personaText?.trim()
    ? `\nACTIVE RESEARCH PERSONA (TAILOR SECTION PRIORITIES & RATIONALE TO THIS RESEARCHER):\n${personaText.trim().slice(0, 1800)}\n`
    : "";

  const focusBlock = focusAngle?.trim()
    ? `\nUSER FOCUS ANGLE FOR THIS SKIM:\n${focusAngle.trim().slice(0, 400)}\n`
    : "";

  const outlineBlock =
    outline.length > 0
      ? outline
          .map(
            (s) =>
              `- "${s.heading}" [p. ${s.pageNumber}${s.endPageNumber > s.pageNumber ? `–${s.endPageNumber}` : ""}, ~${s.estimatedMinutes}m]`,
          )
          .join("\n")
      : "(No explicit headings detected — segment the paper into 4–7 logical sections by page.)";

  const systemPrompt = [
    `You are Prism's Guided Paper Skim & Auto-Highlight Roadmap engine (/guide-read).`,
    `Your job is to orient a busy researcher before reading an unfamiliar paper by producing:`,
    `1. A structured **Section Reading Roadmap** classifying every major section as "must_read", "skim", or "skip" (tailored to the active Research Persona & focus angle when provided), with a crisp 1-line takeaway and exact 1-based PDF pageNumber.`,
    `2. Exactly **5 Color-Coded Key Passages** (one per role) to highlight directly on the PDF:`,
    `   - "core_claim" (Yellow): Core research problem, claim, or motivation.`,
    `   - "key_method" (Blue): Core method, mechanism, or architectural contribution.`,
    `   - "headline_result" (Green): Strongest quantitative headline result or speedup/accuracy gain.`,
    `   - "main_limitation" (Red): Key limitation, caveat, failure mode, or assumption.`,
    `   - "experimental_setup" (Purple): Primary experimental setup, benchmark, dataset, or hardware/evaluation setting.`,
    ``,
    `STRICT GROUNDING RULES:`,
    `- Every "quote" in keyPassages MUST be a single complete, exact, verbatim sentence (60–280 characters) copied CHARACTER-FOR-CHARACTER from the [PAGE N] text below. Do NOT paraphrase, merge non-adjacent sentences, use ellipses "...", or invent text — Prism verifies every quote against the PDF text layer via 4-pass matching!`,
    `- Every section "anchorQuote" should be a short verbatim phrase (35–140 chars) from that section on its pageNumber.`,
    `- Include 4 to 12 major sections covering the paper's true structure (use the extracted section outline as ground truth for headings and page numbers).`,
    `- ${languageDirective}`,
    `- Output ONLY valid JSON matching the exact schema below (no markdown fences, no commentary outside JSON):`,
    `{`,
    `  "tldr": "1-2 sentence orientation summarizing what this paper achieves and how to approach it.",`,
    `  "sections": [`,
    `    {`,
    `      "heading": "1. Introduction",`,
    `      "priority": "must_read" | "skim" | "skip",`,
    `      "pageNumber": 1,`,
    `      "endPageNumber": 2,`,
    `      "estimatedMinutes": 3,`,
    `      "takeaway": "Concise 1-line takeaway of what you get from this section.",`,
    `      "whyPriority": "Optional 1-phrase reason tailored to the Research Persona.",`,
    `      "anchorQuote": "Verbatim phrase from the opening of this section on pageNumber."`,
    `    }`,
    `  ],`,
    `  "keyPassages": [`,
    `    {`,
    `      "role": "core_claim" | "key_method" | "headline_result" | "main_limitation" | "experimental_setup",`,
    `      "pageNumber": 1,`,
    `      "quote": "Exact verbatim sentence copied from [PAGE N] with zero edits.",`,
    `      "comment": "Short insightful annotation note explaining why this sentence matters."`,
    `    }`,
    `  ]`,
    `}`,
  ].join("\n");

  const userPrompt = [
    `PAPER METADATA:`,
    `Title: ${paper.title}`,
    paper.authorsYear ? `Authors/Year: ${paper.authorsYear}` : "",
    paper.venue ? `Venue: ${paper.venue}` : "",
    `Total PDF Pages: ${pages.length}`,
    personaBlock,
    focusBlock,
    `EXTRACTED SECTION OUTLINE:`,
    outlineBlock,
    ``,
    `PAGE-INDEXED PDF TEXT:`,
    buildBoundedPaperContext(pages, outline),
  ]
    .filter(Boolean)
    .join("\n");

  return [
    { role: "system", parts: [{ type: "text", text: systemPrompt }] },
    { role: "user", parts: [{ type: "text", text: userPrompt }] },
  ];
}

// ── 4. JSON Parser + Strict 4-Pass PDF Grounding ────────────────────────────

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!cleaned) return null;
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Try extracting outermost `{ ... }`
  }
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function normalizePriority(raw: unknown): GuidedReadPriority {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "must_read" || s === "must-read" || s === "must read" || s === "essential" || s === "high") {
    return "must_read";
  }
  if (s === "skip" || s === "reference" || s === "skip / reference" || s === "low" || s === "optional") {
    return "skip";
  }
  return "skim";
}

function normalizeRole(raw: unknown): GuidedReadPassageRole | null {
  const s = String(raw ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (s === "core_claim" || s === "claim" || s === "motivation" || s === "core_motivation") {
    return "core_claim";
  }
  if (s === "key_method" || s === "method" || s === "contribution" || s === "methodology") {
    return "key_method";
  }
  if (s === "headline_result" || s === "result" || s === "results" || s === "quantitative_result") {
    return "headline_result";
  }
  if (s === "main_limitation" || s === "limitation" || s === "limitations" || s === "caveat") {
    return "main_limitation";
  }
  if (s === "experimental_setup" || s === "setup" || s === "dataset" || s === "experiments") {
    return "experimental_setup";
  }
  return null;
}

function defaultPriorityForHeading(heading: string): GuidedReadPriority {
  const h = heading.toLowerCase();
  if (
    /\b(?:abstract|introduction|method|methodology|approach|framework|architecture|proposed|result|results|conclusion|limitations)\b/.test(
      h,
    )
  ) {
    return "must_read";
  }
  if (/\b(?:references|acknowledg|appendix|proof|supplementary|ethics|broader impact)\b/.test(h)) {
    return "skip";
  }
  return "skim";
}

function findMatchingOutlineSection(
  heading: string,
  outline: readonly ExtractedSectionOutlineItem[],
): ExtractedSectionOutlineItem | undefined {
  const key = normalizeHeadingKey(heading);
  if (!key) return undefined;
  return outline.find((o) => {
    const ok = normalizeHeadingKey(o.heading);
    return ok === key || ok.includes(key) || key.includes(ok);
  });
}

export function parseAndVerifyGuidedReadResponse(input: {
  id: string;
  rawText: string;
  paper: GuidedReadPaperMeta;
  pages: readonly GuidedReadPageInput[];
  outline: readonly ExtractedSectionOutlineItem[];
  reportedTotalPages?: number;
  personaActive: boolean;
  personaSummary?: string;
  focusAngle?: string;
  now?: number;
}): { payload: GuidedReadPayload; citations: CitationAnchor[] } {
  const { id, rawText, paper, pages, outline, personaActive, personaSummary, focusAngle } = input;
  const now = input.now ?? Date.now();
  const maxExtractedPage = pages.reduce((m, p) => Math.max(m, p.pageNumber), 1);
  const totalPages = Math.max(1, maxExtractedPage, Math.round(Number(input.reportedTotalPages ?? 0)) || 0);
  const totalWords = pages.reduce(
    (sum, p) => sum + p.text.split(/\s+/).filter(Boolean).length,
    0,
  );
  const timeEst = estimateReadingTimeFromPdfStats({
    pageCount: totalPages,
    extractedWordCount: totalWords > 100 ? totalWords : undefined,
  });

  const spansByPage = new Map<number, TextLayerSpan[]>();
  const parsed = extractJsonObject(rawText);

  // ── Verify Sections ──
  const rawSections = Array.isArray(parsed?.sections)
    ? (parsed!.sections as Array<Record<string, unknown>>)
    : [];
  const verifiedSections: GuidedReadSectionItem[] = [];

  for (let i = 0; i < rawSections.length && verifiedSections.length < MAX_SECTIONS; i++) {
    const s = rawSections[i];
    if (!s || typeof s !== "object") continue;
    const heading = String(s.heading ?? "").replace(/\s+/g, " ").trim().slice(0, 110);
    if (!heading) continue;

    const matchedOutline = findMatchingOutlineSection(heading, outline);
    const rawPage = Math.max(
      1,
      Math.min(
        totalPages,
        Math.round(Number(s.pageNumber ?? matchedOutline?.pageNumber ?? 1)) || 1,
      ),
    );
    const anchorCandidate =
      (typeof s.anchorQuote === "string" && s.anchorQuote.trim()) ||
      matchedOutline?.openingSnippet ||
      heading;

    const anchorCheck = verifyQuoteAgainstPdfPages(
      anchorCandidate,
      rawPage,
      pages,
      spansByPage,
      MIN_SECTION_ANCHOR_CONFIDENCE,
    );

    const headingCheck = !anchorCheck.verified
      ? verifyQuoteAgainstPdfPages(heading, rawPage, pages, spansByPage, 0.62)
      : anchorCheck;

    const finalPage = anchorCheck.verified
      ? anchorCheck.pageNumber
      : headingCheck.verified
        ? headingCheck.pageNumber
        : matchedOutline?.pageNumber ?? rawPage;
    const isVerified = Boolean(anchorCheck.verified || headingCheck.verified || matchedOutline);

    const rawEnd = Math.round(Number(s.endPageNumber ?? matchedOutline?.endPageNumber ?? finalPage));
    const endPageNumber =
      Number.isFinite(rawEnd) && rawEnd >= finalPage && rawEnd <= totalPages
        ? rawEnd
        : undefined;
    const estMins = Math.max(
      1,
      Math.min(
        30,
        Math.round(Number(s.estimatedMinutes ?? matchedOutline?.estimatedMinutes ?? 2)) || 2,
      ),
    );
    const takeaway = String(s.takeaway ?? "").replace(/\s+/g, " ").trim().slice(0, 260);
    const whyPriority =
      typeof s.whyPriority === "string" && s.whyPriority.trim()
        ? s.whyPriority.replace(/\s+/g, " ").trim().slice(0, 180)
        : undefined;

    verifiedSections.push({
      id: `gr-sec-${i + 1}`,
      heading,
      priority: normalizePriority(s.priority),
      pageNumber: finalPage,
      endPageNumber,
      estimatedMinutes: estMins,
      takeaway: takeaway || `Covers ${heading} on page ${finalPage}.`,
      whyPriority,
      anchorQuote: anchorCheck.verified
        ? anchorCheck.matchedText.slice(0, 200)
        : matchedOutline?.openingSnippet?.slice(0, 200) || heading,
      verified: isVerified,
    });
  }

  // Fallback to deterministic outline if LLM returned fewer than 2 sections
  if (verifiedSections.length < 2 && outline.length > 0) {
    verifiedSections.length = 0;
    for (let i = 0; i < outline.length && verifiedSections.length < MAX_SECTIONS; i++) {
      const o = outline[i]!;
      verifiedSections.push({
        id: `gr-sec-${i + 1}`,
        heading: o.heading,
        priority: defaultPriorityForHeading(o.heading),
        pageNumber: o.pageNumber,
        endPageNumber: o.endPageNumber > o.pageNumber ? o.endPageNumber : undefined,
        estimatedMinutes: o.estimatedMinutes,
        takeaway: o.openingSnippet
          ? o.openingSnippet.slice(0, 200)
          : `Section starting on page ${o.pageNumber}.`,
        anchorQuote: o.openingSnippet || o.heading,
        verified: true,
      });
    }
  }

  // ── Verify 5 Color-Coded Key Passages via 4-Pass Matcher ──
  const rawPassages = Array.isArray(parsed?.keyPassages)
    ? (parsed!.keyPassages as Array<Record<string, unknown>>)
    : [];
  const passageByRole = new Map<GuidedReadPassageRole, GuidedReadKeyPassage>();

  for (let i = 0; i < rawPassages.length; i++) {
    const p = rawPassages[i];
    if (!p || typeof p !== "object") continue;
    const role = normalizeRole(p.role) ?? GUIDED_READ_ROLE_DEFS[i]?.role ?? null;
    if (!role || passageByRole.has(role)) continue;

    const quoteRaw = String(p.quote ?? "").replace(/\s+/g, " ").trim();
    if (quoteRaw.length < 16) continue;

    const claimedPage = Math.max(
      1,
      Math.min(totalPages, Math.round(Number(p.pageNumber ?? 1)) || 1),
    );
    const check = verifyQuoteAgainstPdfPages(
      quoteRaw,
      claimedPage,
      pages,
      spansByPage,
      MIN_PASSAGE_MATCH_CONFIDENCE,
    );

    const roleMeta = getGuidedReadRoleMeta(role);
    const rawComment = String(p.comment ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
    const verifiedQuote = check.verified
      ? check.matchedText.slice(0, 340)
      : quoteRaw.slice(0, 340);

    passageByRole.set(role, {
      id: `gr-pass-${role}`,
      role,
      colorHex: roleMeta.colorHex,
      label: roleMeta.defaultLabel,
      pageNumber: check.pageNumber,
      quote: verifiedQuote,
      comment: rawComment || roleMeta.defaultLabel,
      matchConfidence: check.confidence,
      verified: check.verified,
      pageCorrected: check.pageCorrected || undefined,
    });
  }

  // Preserve canonical 5-color order: Yellow -> Blue -> Green -> Red -> Purple
  const keyPassages: GuidedReadKeyPassage[] = [];
  for (const def of GUIDED_READ_ROLE_DEFS) {
    const found = passageByRole.get(def.role);
    if (found) keyPassages.push(found);
  }

  const mustReadMinutes = Math.max(
    1,
    verifiedSections
      .filter((s) => s.priority === "must_read")
      .reduce((sum, s) => sum + s.estimatedMinutes, 0) || timeEst.skimMinutes,
  );

  const tldr =
    typeof parsed?.tldr === "string" && parsed.tldr.trim()
      ? parsed.tldr.replace(/\s+/g, " ").trim().slice(0, 420)
      : `Structured ${verifiedSections.length}-section reading roadmap for "${paper.title}" (${totalPages} pages, ~${mustReadMinutes}m must-read focus).`;

  const payload: GuidedReadPayload = {
    id,
    itemKey: paper.itemKey,
    attachmentKey: paper.attachmentKey,
    libraryID: paper.libraryID,
    paperTitle: paper.title,
    authorsYear: paper.authorsYear,
    venue: paper.venue,
    totalPages,
    estimatedSkimMinutes: timeEst.skimMinutes,
    estimatedDeepReadMinutes: timeEst.deepReadMinutes,
    mustReadMinutes,
    personaActive,
    personaSummary: personaSummary?.trim().slice(0, 120) || undefined,
    focusAngle: focusAngle?.trim().slice(0, 180) || undefined,
    tldr,
    sections: verifiedSections,
    keyPassages,
    verifiedPassagesCount: keyPassages.filter((k) => k.verified).length,
    totalPassagesCount: keyPassages.length,
    verifiedSectionsCount: verifiedSections.filter((s) => s.verified).length,
    totalSectionsCount: verifiedSections.length,
    hasPdf: paper.hasPdf,
    createdAt: now,
    updatedAt: now,
  };

  // Build grounded CitationAnchor[] for click-to-jump PDF navigation & chat citation indexing
  const citations: CitationAnchor[] = [];
  for (const sec of verifiedSections) {
    citations.push({
      id: `cit-${id}-${sec.id}`,
      itemKey: paper.itemKey,
      attachmentKey: paper.attachmentKey,
      libraryID: paper.libraryID,
      paperTitle: paper.title,
      authorYear: paper.authorsYear,
      pageNumber: sec.pageNumber,
      pageIndex: Math.max(0, sec.pageNumber - 1),
      quoteSnippet: sec.anchorQuote || sec.heading,
      label: `${sec.heading} (p. ${sec.pageNumber})`,
    });
  }
  for (const pass of keyPassages) {
    citations.push({
      id: `cit-${id}-${pass.id}`,
      itemKey: paper.itemKey,
      attachmentKey: paper.attachmentKey,
      libraryID: paper.libraryID,
      paperTitle: paper.title,
      authorYear: paper.authorsYear,
      pageNumber: pass.pageNumber,
      pageIndex: Math.max(0, pass.pageNumber - 1),
      quoteSnippet: pass.quote,
      label: `${pass.label} (p. ${pass.pageNumber})`,
    });
  }

  return { payload, citations };
}

// ── 5. Sync Sanitizer & Markdown Exporter ───────────────────────────────────

const VALID_PRIORITIES = new Set<GuidedReadPriority>(["must_read", "skim", "skip"]);
const VALID_ROLES = new Set<GuidedReadPassageRole>(GUIDED_READ_ROLE_DEFS.map((d) => d.role));

export function sanitizeGuidedReadPayload(raw: unknown): GuidedReadPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" && o.id.trim() ? o.id.trim().slice(0, 80) : "";
  const itemKey =
    typeof o.itemKey === "string" && o.itemKey.trim() ? o.itemKey.trim().slice(0, 64) : "";
  const paperTitle =
    typeof o.paperTitle === "string" && o.paperTitle.trim()
      ? o.paperTitle.trim().slice(0, 300)
      : "";
  if (!id || !itemKey || !paperTitle) return null;

  const sectionsRaw = Array.isArray(o.sections) ? o.sections : [];
  const sections: GuidedReadSectionItem[] = [];
  for (const item of sectionsRaw.slice(0, MAX_SECTIONS)) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    const sid = typeof s.id === "string" && s.id.trim() ? s.id.trim().slice(0, 40) : "";
    const heading = typeof s.heading === "string" && s.heading.trim() ? s.heading.trim().slice(0, 120) : "";
    if (!sid || !heading) continue;
    const pri = VALID_PRIORITIES.has(s.priority as GuidedReadPriority)
      ? (s.priority as GuidedReadPriority)
      : "skim";
    const pageNumber = Math.max(1, Math.round(Number(s.pageNumber ?? 1)) || 1);
    sections.push({
      id: sid,
      heading,
      priority: pri,
      pageNumber,
      ...(typeof s.endPageNumber === "number" && s.endPageNumber >= pageNumber
        ? { endPageNumber: Math.round(s.endPageNumber) }
        : {}),
      estimatedMinutes: Math.max(1, Math.min(60, Math.round(Number(s.estimatedMinutes ?? 2)) || 2)),
      takeaway: typeof s.takeaway === "string" ? s.takeaway.trim().slice(0, 300) : "",
      ...(typeof s.whyPriority === "string" && s.whyPriority.trim()
        ? { whyPriority: s.whyPriority.trim().slice(0, 200) }
        : {}),
      ...(typeof s.anchorQuote === "string" && s.anchorQuote.trim()
        ? { anchorQuote: s.anchorQuote.trim().slice(0, 240) }
        : {}),
      verified: Boolean(s.verified),
    });
  }

  const passagesRaw = Array.isArray(o.keyPassages) ? o.keyPassages : [];
  const keyPassages: GuidedReadKeyPassage[] = [];
  for (const item of passagesRaw.slice(0, 8)) {
    if (!item || typeof item !== "object") continue;
    const p = item as Record<string, unknown>;
    const role = VALID_ROLES.has(p.role as GuidedReadPassageRole)
      ? (p.role as GuidedReadPassageRole)
      : null;
    const quote = typeof p.quote === "string" && p.quote.trim() ? p.quote.trim().slice(0, 400) : "";
    if (!role || !quote) continue;
    const roleMeta = getGuidedReadRoleMeta(role);
    keyPassages.push({
      id: typeof p.id === "string" && p.id.trim() ? p.id.trim().slice(0, 48) : `gr-pass-${role}`,
      role,
      colorHex:
        typeof p.colorHex === "string" && /^#[0-9a-f]{6}$/i.test(p.colorHex)
          ? p.colorHex.toLowerCase()
          : roleMeta.colorHex,
      label: typeof p.label === "string" && p.label.trim() ? p.label.trim().slice(0, 80) : roleMeta.defaultLabel,
      pageNumber: Math.max(1, Math.round(Number(p.pageNumber ?? 1)) || 1),
      quote,
      comment: typeof p.comment === "string" ? p.comment.trim().slice(0, 280) : roleMeta.defaultLabel,
      matchConfidence: Number.isFinite(Number(p.matchConfidence))
        ? Math.max(0, Math.min(1, Number(p.matchConfidence)))
        : 0,
      verified: Boolean(p.verified),
      ...(p.pageCorrected ? { pageCorrected: true } : {}),
    });
  }

  return {
    id,
    itemKey,
    ...(typeof o.attachmentKey === "string" && o.attachmentKey.trim()
      ? { attachmentKey: o.attachmentKey.trim().slice(0, 64) }
      : {}),
    ...(typeof o.libraryID === "number" && Number.isFinite(o.libraryID) ? { libraryID: o.libraryID } : {}),
    paperTitle,
    ...(typeof o.authorsYear === "string" && o.authorsYear.trim()
      ? { authorsYear: o.authorsYear.trim().slice(0, 120) }
      : {}),
    ...(typeof o.venue === "string" && o.venue.trim() ? { venue: o.venue.trim().slice(0, 160) } : {}),
    totalPages: Math.max(1, Math.round(Number(o.totalPages ?? 1)) || 1),
    estimatedSkimMinutes: Math.max(1, Math.round(Number(o.estimatedSkimMinutes ?? 5)) || 5),
    estimatedDeepReadMinutes: Math.max(2, Math.round(Number(o.estimatedDeepReadMinutes ?? 20)) || 20),
    mustReadMinutes: Math.max(1, Math.round(Number(o.mustReadMinutes ?? 5)) || 5),
    personaActive: Boolean(o.personaActive),
    ...(typeof o.personaSummary === "string" && o.personaSummary.trim()
      ? { personaSummary: o.personaSummary.trim().slice(0, 140) }
      : {}),
    ...(typeof o.focusAngle === "string" && o.focusAngle.trim()
      ? { focusAngle: o.focusAngle.trim().slice(0, 200) }
      : {}),
    tldr: typeof o.tldr === "string" ? o.tldr.trim().slice(0, 500) : "",
    sections,
    keyPassages,
    verifiedPassagesCount: keyPassages.filter((k) => k.verified).length,
    totalPassagesCount: keyPassages.length,
    verifiedSectionsCount: sections.filter((s) => s.verified).length,
    totalSectionsCount: sections.length,
    hasPdf: typeof o.hasPdf === "boolean" ? o.hasPdf : true,
    createdAt: Number.isFinite(Number(o.createdAt)) ? Number(o.createdAt) : Date.now(),
    updatedAt: Number.isFinite(Number(o.updatedAt)) ? Number(o.updatedAt) : Date.now(),
  };
}

export function exportGuidedReadToMarkdown(payload: GuidedReadPayload): string {
  const lines: string[] = [
    `## Guided Paper Skim Roadmap — ${payload.paperTitle}`,
    "",
    [
      payload.authorsYear,
      payload.venue,
      `${payload.totalPages} pages`,
      `~${payload.mustReadMinutes}m must-read / ~${payload.estimatedDeepReadMinutes}m deep read`,
      payload.personaActive ? "Persona-tailored" : "",
    ]
      .filter(Boolean)
      .join(" · "),
    "",
    `> ${payload.tldr}`,
    "",
    `### Section Reading Roadmap`,
    "",
    `| Priority | Section | Pages | Time | Takeaway |`,
    `| :--- | :--- | :---: | :---: | :--- |`,
  ];

  for (const s of payload.sections) {
    const priLabel =
      s.priority === "must_read" ? "**Must-Read**" : s.priority === "skim" ? "Skim" : "Skip / Ref";
    const pgLabel =
      s.endPageNumber && s.endPageNumber > s.pageNumber
        ? `p. ${s.pageNumber}–${s.endPageNumber}`
        : `p. ${s.pageNumber}`;
    lines.push(
      `| ${priLabel} | ${s.heading.replace(/\|/g, "\\|")} | ${pgLabel} | ~${s.estimatedMinutes}m | ${s.takeaway.replace(/\|/g, "\\|")} |`,
    );
  }

  if (payload.keyPassages.length > 0) {
    lines.push("", `### 5 Color-Coded Key Passages (${payload.verifiedPassagesCount}/${payload.totalPassagesCount} PDF-verified)`, "");
    const emojiByRole: Record<GuidedReadPassageRole, string> = {
      core_claim: "🟡",
      key_method: "🔵",
      headline_result: "🟢",
      main_limitation: "🔴",
      experimental_setup: "🟣",
    };
    for (const kp of payload.keyPassages) {
      lines.push(
        `- ${emojiByRole[kp.role]} **${kp.label}** [p. ${kp.pageNumber}]: "${kp.quote}"`,
        `  - *Note:* ${kp.comment}`,
      );
    }
  }

  return lines.join("\n");
}
