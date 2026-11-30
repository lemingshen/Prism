/**
 * Pure TypeScript PDF Text Layer Quality Detector, Academic Vision OCR Prompt Builder,
 * Page Range Parser, Cost Estimator, and Local Cache Helpers (Epic 15: FR-15.1–FR-15.3).
 *
 * Zero Zotero/DOM dependencies — 100% unit-testable in Vitest with `< 5 ms` overhead
 * on normal high-quality PDFs.
 */

import { normalizeBbox1000 } from "./ocrLayoutAlign";
import { estimateUsageCostUsd } from "./providers/catalog";
import type {
  CachedOcrPage,
  ModelCapabilities,
  OcrLayoutBlock,
  OcrTextLine,
  PdfOcrCacheRecord,
  PdfOcrReason,
  PdfPageQualityEntry,
  PdfTextLayerQualityReport,
  ProviderProfile,
} from "./types";

export const OCR_CONFIRMATION_PAGE_THRESHOLD = 5;
export const OCR_RENDER_MAX_DIM = 1600;
export const OCR_CACHE_SCHEMA_VERSION = 1;

/** Approximate average token consumption per academic PDF page during Vision OCR. */
const EST_OCR_INPUT_TOKENS_PER_PAGE = 1_550;
const EST_OCR_OUTPUT_TOKENS_PER_PAGE = 900;

export interface PdfPageQualityInput {
  pageNumber: number;
  text: string;
  /** Optional count of embedded raster images on this page (helps distinguish full-page scans). */
  imageCount?: number;
}

const CID_TOKEN_RE = /\(cid:\d+\)/gi;
const CJK_IDEOGRAPH_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const NO_SPACE_SCRIPT_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const UNICODE_LETTER_OR_NUM_RE = /[\p{L}\p{N}\p{M}]/u;
const UNICODE_PUNCT_OR_CURRENCY_RE = /[\p{P}\p{Sc}]/u;
const UNICODE_WORD_RE = /^[\p{L}\p{N}\p{M}][\p{L}\p{N}\p{M}'’\-–]*$/u;
const SINGLE_VALID_TOKEN_RE = /^[\p{L}\p{N}()[\]{}.,;:+\-=/*%<>]$/u;

/**
 * Evaluates a single PDF page's extracted text layer for scanned/missing text or
 * garbled font/math encodings (`\uFFFD`, Private Use Area glyphs, `(cid:N)` streams,
 * control-character noise, or broken token fragmentation) across all Unicode scripts
 * (Latin, European, Cyrillic, Greek, Arabic, Hebrew, CJK, Hangul, Devanagari/Indic, Thai, Vietnamese).
 */
export function analyzeSinglePageQuality(page: PdfPageQualityInput): PdfPageQualityEntry {
  const raw = (page.text ?? "").normalize("NFC");
  const charCount = raw.length;
  let nonSpaceChars = 0;
  let fffdCount = 0;
  let puaCount = 0;
  let controlNoiseCount = 0;
  let cjkIdeographCount = 0;
  let noSpaceScriptCount = 0;
  let alnumCount = 0;
  let weirdSymbolCount = 0;

  for (const ch of raw) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      cp === 0x20 ||
      cp === 0x0a ||
      cp === 0x0d ||
      cp === 0x09 ||
      cp === 0x0c ||
      cp === 0x00a0 ||
      cp === 0x3000
    ) {
      continue;
    }
    nonSpaceChars += 1;
    if (cp === 0xfffd) {
      fffdCount += 1;
    } else if (
      (cp >= 0xe000 && cp <= 0xf8ff) ||
      (cp >= 0xf0000 && cp <= 0xffffd) ||
      (cp >= 0x100000 && cp <= 0x10fffd)
    ) {
      puaCount += 1;
    } else if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) {
      controlNoiseCount += 1;
    } else if (UNICODE_LETTER_OR_NUM_RE.test(ch)) {
      alnumCount += 1;
      if (CJK_IDEOGRAPH_RE.test(ch)) {
        cjkIdeographCount += 1;
        noSpaceScriptCount += 1;
      } else if (NO_SPACE_SCRIPT_RE.test(ch)) {
        noSpaceScriptCount += 1;
      }
    } else if (
      UNICODE_PUNCT_OR_CURRENCY_RE.test(ch) ||
      ".,;:!?()[]{}'\"-–—_/%+=*<>@#$&|~^\\`·•°±×÷≤≥≠≈∞∑∫√∂∇∈∉⊂⊆∪∩∀∃→←↔⇒⇔".includes(ch) ||
      (cp >= 0x2190 && cp <= 0x22ff) ||
      (cp >= 0x200b && cp <= 0x200f) ||
      (cp >= 0x202a && cp <= 0x202e)
    ) {
      // Standard punctuation, currency, BiDi controls, and math operators are valid across scripts
    } else {
      weirdSymbolCount += 1;
    }
  }

  const cidMatches = raw.match(CID_TOKEN_RE);
  const cidGlyphCount = cidMatches ? cidMatches.length : 0;
  const cidCharWeight = cidGlyphCount * 6;

  const denom = Math.max(1, nonSpaceChars);
  const replacementRatio = Math.min(1, (fffdCount + puaCount + cidCharWeight) / denom);
  const controlNoiseRatio = Math.min(1, controlNoiseCount / denom);

  // Script-aware token coherence (supports Latin, Cyrillic, Greek, Arabic, Hebrew, Korean, Hindi,
  // Vietnamese, and non-space-delimited scripts like Chinese, Japanese, Thai, Lao, Khmer, Myanmar)
  let avgTokenCoherence = 1;
  if (nonSpaceChars > 0) {
    if (noSpaceScriptCount >= nonSpaceChars * 0.25) {
      // Non-space-delimited scripts (CJK, Japanese, Thai, Lao, Khmer, Myanmar): high coherence unless garbled
      const badRatio = (fffdCount + puaCount + controlNoiseCount + cidCharWeight) / denom;
      avgTokenCoherence = Math.max(0, 1 - badRatio * 2.5);
    } else {
      const tokens = raw.trim().split(/\s+/).filter(Boolean);
      if (tokens.length > 0) {
        let coherentTokens = 0;
        let singleCharRuns = 0;
        let consecutiveSingle = 0;
        for (const tok of tokens) {
          const stripped = tok.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, "");
          if (!stripped) {
            coherentTokens += 0.5;
            consecutiveSingle = 0;
            continue;
          }
          const cpLen = Array.from(stripped).length;
          if (cpLen === 1) {
            consecutiveSingle += 1;
            if (consecutiveSingle >= 4) {
              singleCharRuns += 1;
            }
            if (SINGLE_VALID_TOKEN_RE.test(stripped)) {
              coherentTokens += 0.55;
            }
          } else {
            consecutiveSingle = 0;
            if (UNICODE_WORD_RE.test(stripped)) {
              coherentTokens += 1;
            } else if (/^[\p{L}\p{N}\p{M}.,%+\-/:=]+$/u.test(stripped)) {
              coherentTokens += 0.8;
            }
          }
        }
        const rawCoherence = coherentTokens / tokens.length;
        const fragmentationPenalty = Math.min(0.45, (singleCharRuns / Math.max(1, tokens.length)) * 1.2);
        avgTokenCoherence = Math.max(0, Math.min(1, rawCoherence - fragmentationPenalty));
      }
    }
  } else {
    avgTokenCoherence = 0;
  }

  // Classify page status (CJK ideographs carry ~2x semantic density per character)
  let status: PdfPageQualityEntry["status"] = "ok";
  const effectiveChars = nonSpaceChars + cjkIdeographCount;
  const hasImageIndicator = typeof page.imageCount === "number" && page.imageCount >= 1;
  const isScanned =
    effectiveChars < 35 ||
    (hasImageIndicator && effectiveChars < 95 && cjkIdeographCount < 20);

  if (isScanned) {
    status = "scanned";
  } else {
    const weirdSymbolRatio = weirdSymbolCount / denom;
    const alnumRatio = alnumCount / denom;
    const isGarbled =
      cidGlyphCount >= 3 ||
      replacementRatio >= 0.03 ||
      controlNoiseRatio >= 0.05 ||
      (nonSpaceChars >= 60 && weirdSymbolRatio >= 0.22 && avgTokenCoherence < 0.6) ||
      (nonSpaceChars >= 80 && alnumRatio < 0.45 && avgTokenCoherence < 0.5);
    if (isGarbled) {
      status = "garbled_math";
    }
  }

  return {
    pageNumber: page.pageNumber,
    charCount,
    nonSpaceChars,
    replacementRatio: Number(replacementRatio.toFixed(4)),
    cidGlyphCount,
    controlNoiseRatio: Number(controlNoiseRatio.toFixed(4)),
    avgTokenCoherence: Number(avgTokenCoherence.toFixed(3)),
    status,
  };
}

/**
 * Pure-TypeScript heuristic inspecting per-page PDF text layer quality (`FR-15.1`).
 * Runs in `< 5 ms` on typical academic papers without delaying normal high-quality PDFs.
 */
export function analyzePdfTextLayerQuality(
  pages: ReadonlyArray<PdfPageQualityInput>,
  options?: { totalPages?: number },
): PdfTextLayerQualityReport {
  const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
  const declaredTotal = Math.max(
    options?.totalPages ?? 0,
    pages.reduce((max, p) => Math.max(max, p.pageNumber), 0),
    pages.length,
  );

  // If the PDF has pages on disk / in reader but yielded ZERO extracted text pages, it's fully scanned.
  if (pages.length === 0 && declaredTotal > 0) {
    const allPages = Array.from({ length: declaredTotal }, (_, idx) => idx + 1);
    const pageDetails: PdfPageQualityEntry[] = allPages.map((pageNumber) => ({
      pageNumber,
      charCount: 0,
      nonSpaceChars: 0,
      replacementRatio: 0,
      cidGlyphCount: 0,
      controlNoiseRatio: 0,
      avgTokenCoherence: 0,
      status: "scanned",
    }));
    const elapsedMs = Math.max(
      0,
      (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt,
    );
    return {
      needsOcr: true,
      reason: "scanned",
      totalPages: declaredTotal,
      inspectedPages: declaredTotal,
      flaggedPages: allPages,
      scannedPages: allPages,
      garbledPages: [],
      elapsedMs: Number(elapsedMs.toFixed(2)),
      pageDetails,
    };
  }

  const pageDetails = pages.map((p) => analyzeSinglePageQuality(p));
  const scannedPages: number[] = [];
  const garbledPages: number[] = [];

  for (const detail of pageDetails) {
    if (detail.status === "scanned") {
      scannedPages.push(detail.pageNumber);
    } else if (detail.status === "garbled_math") {
      garbledPages.push(detail.pageNumber);
    }
  }

  // Also flag missing gap pages if totalPages > pages.length and extraction skipped blank scanned pages
  if (declaredTotal > pages.length && declaredTotal <= 400 && pages.length > 0) {
    const presentSet = new Set(pages.map((p) => p.pageNumber));
    const missingCount = declaredTotal - presentSet.size;
    if (missingCount / declaredTotal >= 0.35) {
      for (let p = 1; p <= declaredTotal; p += 1) {
        if (!presentSet.has(p)) {
          scannedPages.push(p);
        }
      }
      scannedPages.sort((a, b) => a - b);
    }
  }

  const flaggedSet = new Set<number>([...scannedPages, ...garbledPages]);
  const flaggedPages = Array.from(flaggedSet).sort((a, b) => a - b);
  const denom = Math.max(1, Math.max(pageDetails.length, declaredTotal));

  const scannedRatio = scannedPages.length / denom;
  const garbledRatio = garbledPages.length / denom;

  // Check for consecutive scanned pages (e.g., 2+ scanned pages in a long document)
  let maxConsecutiveScanned = 0;
  let currentStreak = 0;
  let prevPage = -10;
  for (const p of scannedPages) {
    if (p === prevPage + 1) {
      currentStreak += 1;
    } else {
      currentStreak = 1;
    }
    if (currentStreak > maxConsecutiveScanned) {
      maxConsecutiveScanned = currentStreak;
    }
    prevPage = p;
  }

  // Avoid false-positive OCR prompt on a clean 10-page paper whose only sparse page is a title cover or full-page figure
  const needsScannedOcr =
    scannedPages.length > 0 &&
    (scannedRatio >= 0.25 ||
      (pageDetails.length === 1 && scannedPages.length === 1) ||
      maxConsecutiveScanned >= 3);
  const needsGarbledOcr =
    garbledPages.length > 0 && (garbledPages.length >= 2 || garbledRatio >= 0.2);

  const needsOcr = needsScannedOcr || needsGarbledOcr;
  let reason: PdfOcrReason | undefined;
  if (needsOcr) {
    if (needsScannedOcr && (!needsGarbledOcr || scannedPages.length >= garbledPages.length)) {
      reason = "scanned";
    } else {
      reason = "garbled_math";
    }
  }

  const elapsedMs = Math.max(
    0,
    (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt,
  );

  return {
    needsOcr,
    ...(reason ? { reason } : {}),
    totalPages: declaredTotal,
    inspectedPages: pageDetails.length,
    flaggedPages,
    scannedPages,
    garbledPages,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    pageDetails,
  };
}

/**
 * Specialized academic Vision OCR system prompt preserving headings, multi-column reading
 * order, Markdown tables, clean LaTeX math, and compact normalized `[0..1000]` block
 * coordinates so transcribed text can also be embedded as a selectable PDF text layer (`FR-15.2`).
 */
export function buildAcademicOcrSystemPrompt(): string {
  return [
    "You are an expert academic OCR and scientific document transcription engine.",
    "Transcribe EVERY visible word, heading, table, caption, footnote, and mathematical expression from the supplied PDF page image into clean, publication-grade Markdown.",
    "Strict rules:",
    "1. Reading order: Follow natural academic reading order (for horizontal multi-column pages, finish the left column top-to-bottom before the right column; for vertical East Asian / Japanese tategaki layouts, read columns right-to-left and top-to-bottom; for RTL Arabic/Hebrew/Persian pages, follow right-to-left column order; keep spanning titles, abstracts, headers, and full-width tables/figures in their logical positions).",
    "2. Headings & structure: Preserve section/subsection hierarchy using Markdown headings (`#`, `##`, `###`) and bullet/numbered lists.",
    "3. Mathematics & formulas: Transcribe ALL inline math with `$...$` and display/numbered equations with `$$...$$` using accurate standard LaTeX (fractions, subscripts/superscripts, Greek letters, matrices, integrals, sums, equation tags).",
    "4. Tables: Convert visible tables into clean GitHub-Flavored Markdown tables (`| col | ... |`) preserving all numerical values, units, and bold/best markers.",
    "5. Figures & diagrams: Transcribe figure titles, captions, axis labels, and legend text accurately (e.g., `*[Figure 2: ...]*`), without fabricating unprinted numbers.",
    "6. Multilingual fidelity: Transcribe EVERY language and script faithfully in its exact original orthography and Unicode (Simplified vs. Traditional Chinese without converting between them, Japanese Kanji/Kana, Korean Hangul with original word spacing, European accents & Vietnamese diacritics, Cyrillic, Greek, Devanagari/Indic, Thai, and Arabic/Persian/Urdu/Hebrew in natural logical Unicode order — NEVER translate, romanize, summarize, skip dense paragraphs, or add conversational commentary).",
    "7. Spatial anchors for selectable PDF text: Immediately before each visual block (title, heading, paragraph, equation block, table, caption, footnote), emit a single-line bounding box marker `[[bbox: x0=LEFT y0=TOP x1=RIGHT y1=BOTTOM]]` using integers from 0 to 1000 where (0, 0) is the top-left corner and (1000, 1000) is the bottom-right corner of the page image (for example, `[[bbox: x0=75 y0=160 x1=485 y1=390]]` for a left-column paragraph and `[[bbox: x0=515 y0=160 x1=925 y1=390]]` for a right-column paragraph). Output ONLY the coordinate markers and transcribed Markdown.",
  ].join("\n");
}

export function buildAcademicOcrPagePrompt(pageNumber: number, totalPages: number): string {
  return `Transcribe page ${pageNumber} of ${Math.max(pageNumber, totalPages)} into clean Markdown + LaTeX with \`[[bbox: x0=.. y0=.. x1=.. y1=..]]\` block markers following all rules. Output only the page transcription.`;
}

const BBOX_MARKER_LINE_RE =
  /^\s*\[\[\s*(?:bbox|box|rect)\s*:\s*(?:x0\s*=\s*(-?\d+(?:\.\d+)?)\s*[,;\s]+y0\s*=\s*(-?\d+(?:\.\d+)?)\s*[,;\s]+x1\s*=\s*(-?\d+(?:\.\d+)?)\s*[,;\s]+y1\s*=\s*(-?\d+(?:\.\d+)?)|(-?\d+(?:\.\d+)?)\s*[,;\s]+(-?\d+(?:\.\d+)?)\s*[,;\s]+(-?\d+(?:\.\d+)?)\s*[,;\s]+(-?\d+(?:\.\d+)?))\s*\]\]\s*(.*)$/i;

const INLINE_BBOX_TAG_RE = /\[\[\s*(?:bbox|box|rect)\s*:[^\]]*\]\]/gi;

function stripOuterFencesAndPreamble(raw: string): string {
  let text = raw.replace(/\r\n?/g, "\n").trim();
  // Strip outer ```markdown ... ``` wrapper if the vision model fenced the entire transcription
  const fenced = text.match(/^```(?:markdown|md|latex|text)?\s*\n([\s\S]*?)\n```$/i);
  if (fenced?.[1]) {
    text = fenced[1].trim();
  }
  // Strip common one-line assistant preamble
  text = text.replace(
    /^(?:here is the (?:markdown )?transcription(?: of page \d+)?|page \d+ transcription)\s*:\s*\n+/i,
    "",
  );
  return text.trim();
}

/**
 * Parses a Vision OCR response containing optional `[[bbox: x0=.. y0=.. x1=.. y1=..]]`
 * markers into clean Markdown (with all markers stripped) plus structured layout blocks.
 */
export function parseStructuredOcrPageOutput(raw: string): {
  markdown: string;
  blocks: OcrLayoutBlock[];
} {
  const cleaned = stripOuterFencesAndPreamble(raw);
  if (!cleaned) {
    return { markdown: "", blocks: [] };
  }

  const lines = cleaned.split("\n");
  const blocks: OcrLayoutBlock[] = [];
  const markdownLines: string[] = [];
  let currentBbox: [number, number, number, number] | null = null;
  let currentLines: string[] = [];

  const flushBlock = () => {
    if (!currentBbox) {
      currentLines = [];
      return;
    }
    const blockText = currentLines.join("\n").trim();
    if (blockText) {
      blocks.push({ bbox: currentBbox, text: blockText });
    }
    currentBbox = null;
    currentLines = [];
  };

  for (const line of lines) {
    const match = line.match(BBOX_MARKER_LINE_RE);
    if (match) {
      flushBlock();
      const coords: [number, number, number, number] =
        match[1] !== undefined
          ? [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])]
          : [Number(match[5]), Number(match[6]), Number(match[7]), Number(match[8])];
      const norm = normalizeBbox1000(coords);
      currentBbox = norm;
      const remainder = (match[9] ?? "").replace(INLINE_BBOX_TAG_RE, "").trim();
      if (remainder) {
        currentLines.push(remainder);
        markdownLines.push(remainder);
      }
      continue;
    }

    const strippedLine = line.replace(INLINE_BBOX_TAG_RE, "");
    markdownLines.push(strippedLine);
    if (currentBbox) {
      currentLines.push(strippedLine);
    }
  }
  flushBlock();

  const markdown = markdownLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { markdown, blocks };
}

/**
 * Strips accidental outer Markdown code fences, preambles, and internal `[[bbox: ...]]`
 * coordinate markers from raw OCR output, returning pure Markdown + LaTeX.
 */
export function normalizeOcrPageOutput(raw: string): string {
  return parseStructuredOcrPageOutput(raw).markdown;
}

/**
 * Parses a human-entered page range specification like `"1-5, 8, 12-14"` into sorted 1-based page numbers.
 */
export function parseOcrPageRange(spec: string, totalPages: number): number[] {
  const maxPage = Math.max(1, Math.round(totalPages));
  const cleaned = spec.trim();
  if (!cleaned || /^all$/i.test(cleaned)) {
    return Array.from({ length: maxPage }, (_, i) => i + 1);
  }
  const pages = new Set<number>();
  for (const segment of cleaned.split(/[,;]+/)) {
    const part = segment.trim();
    if (!part) continue;
    const rangeMatch = part.match(/^(\d+)\s*[-–—]\s*(\d+)$/);
    if (rangeMatch?.[1] && rangeMatch[2]) {
      const start = Math.max(1, Math.min(maxPage, Number.parseInt(rangeMatch[1], 10)));
      const end = Math.max(1, Math.min(maxPage, Number.parseInt(rangeMatch[2], 10)));
      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      for (let p = lo; p <= hi; p += 1) {
        pages.add(p);
      }
      continue;
    }
    const single = Number.parseInt(part, 10);
    if (Number.isFinite(single) && single >= 1 && single <= maxPage) {
      pages.add(single);
    }
  }
  return Array.from(pages).sort((a, b) => a - b);
}

/**
 * Computes which pages in `targetPages` still need OCR given an existing partial/cached record,
 * enabling seamless resume from page `k+1` after mid-run pause or cancel (`FR-15.2`).
 */
export function computeRemainingOcrPages(
  targetPages: ReadonlyArray<number>,
  existingPages?: Record<string, CachedOcrPage>,
  forceRerun = false,
): number[] {
  const unique = Array.from(
    new Set(targetPages.map((n) => Math.round(n)).filter((n) => Number.isFinite(n) && n >= 1)),
  ).sort((a, b) => a - b);
  if (forceRerun || !existingPages) {
    return unique;
  }
  return unique.filter((p) => {
    const entry = existingPages[String(p)];
    return !entry || !entry.text.trim();
  });
}

/**
 * Estimates total Vision OCR cost (USD) for `pageCount` pages on the selected vision model.
 */
export function estimateOcrRunCostUsd(
  pageCount: number,
  caps: ModelCapabilities,
  profile: Pick<ProviderProfile, "category" | "apiStyle" | "model">,
): number {
  const safeCount = Math.max(0, Math.round(pageCount));
  if (safeCount === 0) return 0;
  const est = estimateUsageCostUsd(
    caps,
    safeCount * EST_OCR_INPUT_TOKENS_PER_PAGE,
    safeCount * EST_OCR_OUTPUT_TOKENS_PER_PAGE,
    {
      category: profile.category,
      apiStyle: profile.apiStyle,
      model: profile.model,
    },
  );
  return typeof est === "number" && Number.isFinite(est) ? est : 0;
}

/**
 * Validates and parses a local Vision OCR cache JSON file against the PDF's current
 * `(attachmentKey, fileMtime, fileSize)` fingerprint (and optional `model` match for resume).
 */
export function parseOcrCacheRecord(
  rawJson: string,
  expected: {
    attachmentKey: string;
    fileMtime?: number;
    fileSize?: number;
    requireModel?: string;
  },
): PdfOcrCacheRecord | null {
  try {
    const parsed = JSON.parse(rawJson) as Partial<PdfOcrCacheRecord> | null;
    if (!parsed || typeof parsed !== "object" || parsed.version !== OCR_CACHE_SCHEMA_VERSION) {
      return null;
    }
    if (parsed.attachmentKey !== expected.attachmentKey) {
      return null;
    }
    if (
      typeof expected.fileMtime === "number" &&
      expected.fileMtime > 0 &&
      typeof parsed.fileMtime === "number" &&
      parsed.fileMtime > 0 &&
      Math.abs(parsed.fileMtime - expected.fileMtime) > 2_000
    ) {
      return null;
    }
    if (
      typeof expected.fileSize === "number" &&
      expected.fileSize > 0 &&
      typeof parsed.fileSize === "number" &&
      parsed.fileSize > 0 &&
      parsed.fileSize !== expected.fileSize
    ) {
      return null;
    }
    if (expected.requireModel && parsed.model !== expected.requireModel) {
      return null;
    }
    const rawPages = parsed.pages && typeof parsed.pages === "object" ? parsed.pages : {};
    const cleanPages: Record<string, CachedOcrPage> = {};
    for (const [k, v] of Object.entries(rawPages)) {
      if (!v || typeof v !== "object") continue;
      const pageNum = Number(v.pageNumber ?? k);
      if (!Number.isInteger(pageNum) || pageNum < 1) continue;
      const text = typeof v.text === "string" ? v.text : "";
      if (!text.trim()) continue;
      const rawLines = Array.isArray(v.lines) ? v.lines : undefined;
      let cleanLines: OcrTextLine[] | undefined;
      if (rawLines && rawLines.length > 0) {
        const parsedLines: OcrTextLine[] = [];
        for (const entry of rawLines) {
          if (!entry || typeof entry !== "object") continue;
          const lineText = typeof entry.text === "string" ? entry.text.trim() : "";
          const rawBox = Array.isArray(entry.bbox) && entry.bbox.length === 4 ? entry.bbox : null;
          if (!lineText || !rawBox) continue;
          const norm = normalizeBbox1000([
            Number(rawBox[0]),
            Number(rawBox[1]),
            Number(rawBox[2]),
            Number(rawBox[3]),
          ]);
          if (norm) parsedLines.push({ text: lineText, bbox: norm });
        }
        if (parsedLines.length > 0) cleanLines = parsedLines;
      }

      const rawBlocks = Array.isArray(v.blocks) ? v.blocks : undefined;
      let cleanBlocks: OcrLayoutBlock[] | undefined;
      if (rawBlocks && rawBlocks.length > 0) {
        const parsedBlocks: OcrLayoutBlock[] = [];
        for (const entry of rawBlocks) {
          if (!entry || typeof entry !== "object") continue;
          const blockText = typeof entry.text === "string" ? entry.text.trim() : "";
          const rawBox = Array.isArray(entry.bbox) && entry.bbox.length === 4 ? entry.bbox : null;
          if (!blockText || !rawBox) continue;
          const norm = normalizeBbox1000([
            Number(rawBox[0]),
            Number(rawBox[1]),
            Number(rawBox[2]),
            Number(rawBox[3]),
          ]);
          if (norm) parsedBlocks.push({ text: blockText, bbox: norm });
        }
        if (parsedBlocks.length > 0) cleanBlocks = parsedBlocks;
      }

      cleanPages[String(pageNum)] = {
        pageNumber: pageNum,
        text,
        ...(cleanLines ? { lines: cleanLines } : {}),
        ...(cleanBlocks ? { blocks: cleanBlocks } : {}),
        updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : Date.now(),
      };
    }
    if (Object.keys(cleanPages).length === 0) {
      return null;
    }
    const embeddedPages = Array.isArray(parsed.embeddedPages)
      ? Array.from(
          new Set(
            parsed.embeddedPages
              .map((n) => Number(n))
              .filter((n) => Number.isInteger(n) && n >= 1),
          ),
        ).sort((a, b) => a - b)
      : undefined;
    return {
      version: 1,
      attachmentKey: parsed.attachmentKey,
      ...(typeof parsed.itemKey === "string" ? { itemKey: parsed.itemKey } : {}),
      fileMtime: typeof parsed.fileMtime === "number" ? parsed.fileMtime : 0,
      fileSize: typeof parsed.fileSize === "number" ? parsed.fileSize : 0,
      model: typeof parsed.model === "string" ? parsed.model : "vision-ocr",
      ...(typeof parsed.providerId === "string" ? { providerId: parsed.providerId } : {}),
      ...(typeof parsed.providerName === "string" ? { providerName: parsed.providerName } : {}),
      totalPages: Math.max(
        typeof parsed.totalPages === "number" ? parsed.totalPages : 0,
        Object.keys(cleanPages).length,
      ),
      pages: cleanPages,
      ...(embeddedPages && embeddedPages.length > 0 ? { embeddedPages } : {}),
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

/**
 * Formats cached Vision OCR pages into a clean Markdown document suitable for exporting
 * as a synced Zotero child note (`FR-15.3`).
 */
export function buildOcrExportNoteMarkdown(input: {
  paperTitle: string;
  model: string;
  providerName?: string;
  pages: ReadonlyArray<{ pageNumber: number; text: string }>;
}): string {
  const sorted = [...input.pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const modelLabel = input.providerName
    ? `${input.providerName} · ${input.model}`
    : input.model;
  const lines: string[] = [
    `# Vision OCR Transcription — ${input.paperTitle || "Paper"}`,
    "",
    `> *Transcribed via Prism Vision OCR (${modelLabel}) · ${sorted.length} ${sorted.length === 1 ? "page" : "pages"}*`,
    "",
  ];
  for (const p of sorted) {
    lines.push(`## Page ${p.pageNumber}`, "", p.text.trim(), "");
  }
  return lines.join("\n").trim();
}
