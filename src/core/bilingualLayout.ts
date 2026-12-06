/**
 * Geometry-Aware Academic PDF Layout & Paragraph Segmentation Engine for Epic 37 (`/bilingual-read`).
 *
 * Uses PDF.js text-item coordinates `(x, y, width, height, fontName)` and optional PDF operator-list
 * graphics primitives (images + vector diagrams) to achieve publication-grade segmentation across
 * 1-column and 2-column academic papers (ACM, IEEE, NeurIPS, ICML, ICLR, Springer, Nature, arXiv):
 *
 * 1. **Running Chrome & Margin Noise Removal:** Strips top running headers (conference/venue/date/author
 *    strips), bottom footers, page numbers, ACM/IEEE copyright & DOI blocks, margin line numbers, and
 *    vertically rotated arXiv stamps / axis labels.
 * 2. **Figure & Table Diagram Label Exclusion:** Combines PDF operator-list graphic clusters with
 *    caption-anchored figure/table exclusion zones so internal diagram callouts (`Global Model`,
 *    `Mobile Applications`, `- Voice Assistant`, axis ticks, legends, and raw table cell scraps) are
 *    never emitted as stray translated paragraphs.
 * 3. **Strict Caption Isolation:** Multi-line `Figure N:` / `Table N:` captions are isolated using
 *    font-family, font-size, centering, and vertical-gap cues so captions never merge into adjacent
 *    body prose (e.g., `(TC) to transform...` directly below `Figure 1: ...`).
 * 4. **True Column Reading Order & Zero-Parskip Indentation Detection:** Reads full-width top →
 *    Left Column → Right Column → full-width bottom, detecting academic first-line indentation,
 *    short sentence-ending lines, vertical paragraph gaps, headings, bulleted lists, and equations.
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import type { BilingualParagraphKind } from "./types";
import {
  extractGraphicPrimitivesFromOperatorList,
  type GraphicPrimitive,
  type Matrix2D,
  type NormalizedBox,
  type PdfOperatorListLike,
} from "./pdfFigureDetector";

export interface PdfLayoutTextSpan {
  str: string;
  transform: ArrayLike<number>;
  width: number;
  height?: number;
  fontName?: string;
}

export interface SegmentedLayoutParagraph {
  id: string;
  index: number;
  kind: BilingualParagraphKind;
  text: string;
  anchorSnippet: string;
  hasMath: boolean;
  skipTranslation: boolean;
}

export interface GeometrySegmentationInput {
  spans: readonly PdfLayoutTextSpan[];
  pageWidth: number;
  pageHeight: number;
  viewBox?: readonly [number, number, number, number];
  rotate?: number;
  graphicPrimitives?: readonly GraphicPrimitive[];
  pageNumber: number;
  maxParagraphs?: number;
}

export interface GeometrySegmentationResult {
  paragraphs: SegmentedLayoutParagraph[];
  droppedGarbledLines: number;
}

function isCorruptControlOrPuaCode(code: number): boolean {
  return (
    code === 0xfffd ||
    (code >= 0xe000 && code <= 0xf8ff) ||
    (code >= 0x0000 && code <= 0x0008) ||
    (code >= 0x000e && code <= 0x001f) ||
    (code >= 0x007f && code <= 0x009f)
  );
}

function isNonLatinScriptCode(code: number): boolean {
  return (
    (code >= 0x3040 && code <= 0x30ff) || // Hiragana & Katakana
    (code >= 0x3400 && code <= 0x9fff) || // CJK Unified Ideographs
    (code >= 0xac00 && code <= 0xd7af) || // Hangul Syllables
    (code >= 0x0400 && code <= 0x04ff) || // Cyrillic
    (code >= 0x0370 && code <= 0x03ff) || // Greek
    (code >= 0x0600 && code <= 0x06ff) || // Arabic
    (code >= 0x0590 && code <= 0x05ff) || // Hebrew
    (code >= 0x0900 && code <= 0x097f) || // Devanagari
    (code >= 0x0e00 && code <= 0x0e7f) // Thai
  );
}

/**
 * Detects broken PDF `ToUnicode` CMap mojibake / garbled font encodings (e.g. embedded vector
 * diagrams exported from PowerPoint/Illustrator whose subset fonts decode as random Latin-Extended
 * / IPA / diacritic chaos like `ŧĞŠÓŚīĢÉĵĝaŁÓĞ`, `õŶɪðÁű ^ğajĝø ,ĠíĝaŽÖĢŶĞŽŻEúŚ?ɪɛ`).
 *
 * Strictly safe for legitimate multilingual academic text (English, CJK, Japanese, Korean,
 * Vietnamese, French, German, Spanish, Portuguese, Polish, Czech, Turkish, Hungarian, Russian,
 * Greek, Arabic, Hebrew, Thai, Devanagari) and LaTeX/Unicode math formulas.
 */
export function isGarbledPdfText(text: string): boolean {
  const trimmed = (text || "").trim();
  if (!trimmed) return true;

  // 1. Explicit CID / glyph-name garbage (`/g12 /g45` or `(cid:42)`)
  if (/\(cid:\d+\)/i.test(trimmed) || /(?:^|\s)\/g\d{2,4}(?:\s+\/g\d{2,4}){1,}/.test(trimmed)) {
    return true;
  }

  // 2. Replacement chars, Private Use Area glyphs, or C0/C1 control chars
  const nonWs = trimmed.replace(/\s+/g, "");
  if (nonWs.length === 0) return true;
  let corruptChars = 0;
  let nonLatinScriptChars = 0;
  let vietnameseChars = 0;
  let latinExtAB = 0;
  let ipaChars = 0;
  let latin1Ext = 0;
  let asciiLetters = 0;

  for (let i = 0; i < nonWs.length; i += 1) {
    const code = nonWs.charCodeAt(i);
    if (isCorruptControlOrPuaCode(code)) {
      corruptChars += 1;
    } else if (isNonLatinScriptCode(code)) {
      nonLatinScriptChars += 1;
    } else if (code >= 0x1e00 && code <= 0x1eff) {
      vietnameseChars += 1;
    } else if (code >= 0x0100 && code <= 0x024f) {
      latinExtAB += 1;
    } else if (code >= 0x0250 && code <= 0x02af) {
      ipaChars += 1;
    } else if (code >= 0x00c0 && code <= 0x00ff) {
      latin1Ext += 1;
    } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)) {
      asciiLetters += 1;
    }
  }

  if (corruptChars >= 2 && corruptChars / nonWs.length >= 0.12) {
    return true;
  }

  // Never falsely flag non-Latin scripts (CJK, Kana, Hangul, Cyrillic, Greek, Arabic, Hebrew,
  // Devanagari, Thai) or genuine LaTeX math lines
  if (nonLatinScriptChars >= 2 && nonLatinScriptChars / nonWs.length >= 0.25) {
    return false;
  }
  if (/\\(?:frac|sum|int|alpha|beta|theta|mathbb|mathcal|text|sqrt|begin|end)\b/.test(trimmed)) {
    return false;
  }
  // Never falsely flag Vietnamese (uses Latin Extended Additional \u1E00-\u1EFF)
  if (vietnameseChars >= 2 && vietnameseChars / nonWs.length >= 0.08) {
    return false;
  }

  // 3. Broken PDF CMap Latin-Extended / IPA Mojibake Signature
  const totalLetters = asciiLetters + latinExtAB + ipaChars + latin1Ext;
  const weirdGlue = (
    trimmed.match(
      /(?:[\^<>~`?¡¿¤¦¨ª«¬®¯°±´µ¶·¸¹º»¼½¾][^\s\d]|[^\s\d][\^<>~`?¡¿¤¦¨ª«¬®¯°±´µ¶·¸¹º»¼½¾][^\s\d])/g,
    ) ?? []
  ).length;

  // Catch short 2–3 letter garbled diagram tokens (e.g., `ĝ>Ž`, `ĐÁű`, `^Žđ`, `ɪɛ`)
  if (totalLetters >= 2 && totalLetters < 4) {
    if (ipaChars >= 1 && latinExtAB + latin1Ext + ipaChars >= 2) {
      return true;
    }
    if (latinExtAB >= 2 && weirdGlue >= 1) {
      return true;
    }
  }

  if (totalLetters >= 4) {
    const extRatio = (latinExtAB + ipaChars) / totalLetters;
    const allExtRatio = (latinExtAB + ipaChars + latin1Ext) / totalLetters;

    // Signature A: IPA phonetic characters mixed with Latin-Extended/Latin-1 diacritics
    if (ipaChars >= 1 && allExtRatio >= 0.28) {
      return true;
    }

    // Signature B: Dense Latin-Extended-A/B + IPA (>= 28% — exceeds every real European language!)
    if (extRatio >= 0.28) {
      return true;
    }

    let internalCaseFlips = 0;
    const tokens = trimmed.split(/\s+/).filter((tok) => tok.length >= 4);
    for (const tok of tokens) {
      let prevCase: 0 | 1 | 2 = 0; // 1 = lower, 2 = upper
      let flipsInTok = 0;
      for (let i = 1; i < tok.length; i += 1) {
        const ch = tok[i]!;
        const isUp = ch !== ch.toLowerCase() && ch === ch.toUpperCase();
        const isLo = ch !== ch.toUpperCase() && ch === ch.toLowerCase();
        const curCase: 0 | 1 | 2 = isUp ? 2 : isLo ? 1 : 0;
        if (curCase !== 0 && prevCase !== 0 && curCase !== prevCase) {
          flipsInTok += 1;
        }
        if (curCase !== 0) prevCase = curCase;
      }
      if (flipsInTok >= 2) internalCaseFlips += 1;
    }

    // Signature C: Heavy extended Latin + weird glued punctuation or erratic mid-word case flips
    if (allExtRatio >= 0.35 && (weirdGlue >= 1 || internalCaseFlips >= 1)) {
      return true;
    }

    // Signature D: Extreme Latin-1 + Latin-Ext saturation (>= 58% of all letters)
    if (allExtRatio >= 0.58 && totalLetters >= 6) {
      return true;
    }
  }

  return false;
}

interface PhysicalLine extends NormalizedBox {
  index: number;
  text: string;
  fontSize: number;
  dominantFontName: string;
  firstFontName: string;
  wordCount: number;
  charCount: number;
  spanCount: number;
}

type ColSlot = "left" | "right" | "full";

interface IsolatedCaption {
  isTable: boolean;
  isAlgorithm: boolean;
  text: string;
  box: NormalizedBox;
  column: ColSlot;
  lineIndices: number[];
}

// ── Shared Academic Noise & Classification Patterns ──────────────────────────

export const HEADER_FOOTER_CHROME_PATTERNS: readonly RegExp[] = [
  /^\d{1,4}$/,
  /^[-–—]\s*\d{1,4}\s*[-–—]$/,
  /^page\s+\d+(?:\s*(?:of|\/)\s*\d+)?$/i,
  /^[ivxlcdm]{1,6}$/i,
  /^arXiv:\d{4}\.\d{4,5}(?:v\d+)?(?:\s+\[[^\]]+\])?(?:\s+\d{1,2}\s+[A-Za-z]+\s+\d{4})?$/i,
  /^(?:preprint|under review|published as a conference paper|accepted at|to appear in|camera[- ]ready)\b/i,
  /(?:©|\(c\)|copyright\s+(?:held|©|\d{4})|all rights reserved)/i,
  /(?:permission to make digital|publication rights licensed|authorized licensed use|manuscript submitted to|request permissions from|acm reference format\s*:)/i,
  /\b(?:ACM\s+ISBN|ISBN\s+97[89]|ISSN\s+\d{4}|IEEE\s+(?:Catalog|Transactions|Conference|Access)|Springer(?:\s+Nature)?|Elsevier\s+B\.V\.)\b/i,
  /^https?:\/\/(?:dx\.)?doi\.org\/\S+$/i,
  /\bhttps?:\/\/(?:dx\.)?doi\.org\/10\.\d{4,9}\/\S+/i,
  /\$\d+\.\d{2}\s*$/,
  /\bCC\s+BY(?:-[A-Z]{2})?(?:\s+\d\.\d)?\b/i,
  /\b(?:MOBISYS|SIGCOMM|SIGMOD|SIGKDD|SIGIR|SIGGRAPH|SIGPLAN|OSDI|SOSP|NSDI|USENIX|INFOCOM|SENSYS|UBICOMP|IMWUT|MobiCom|CHI|CSCW|UIST|WWW|CCS|NDSS|CVPR|ICCV|ECCV|NeurIPS|NIPS|ICML|ICLR|AAAI|IJCAI|ACL|EMNLP|NAACL|KDD|VLDB|ICSE|FSE|ASE|ISCA|MICRO|HPCA|ASPLOS|EUROGRAPHICS|MICCAI)\s*(?:['’]?\d{2,4}|\b20\d{2}\b)/i,
  /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:\s*[-–—]\s*\d{1,2})?,\s*(?:19|20)\d{2}\b/i,
  /^(?:Proceedings of|In Proceedings of|Transactions on|Journal of|IEEE\/CVF|ACM Trans\.)\b/i,
  /^(?:\*+\s*)?corresponding\s+author\.?$/i,
  /^extended\s+author\s+information\s+available\b/i,
];

const COPYRIGHT_BLOCK_TRIGGER_RE =
  /(?:©|\(c\)|copyright\s+(?:held|©|\d{4})|permission to make digital|publication rights licensed|authorized licensed use|request permissions from|acm reference format\s*:|acm\s+isbn|isbn\s+97[89]|https?:\/\/(?:dx\.)?doi\.org\/10\.)/i;

const PURE_EMAIL_LINE_RE =
  /^(?:(?:\{[a-zA-Z0-9._,-]+\}|[a-zA-Z0-9._%+-]+)@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}[\s,;]*)+$/;

const CAPTION_START_RE =
  /^\s*(?:(Figure|Fig\.?|Table|Tab\.?|Algorithm|Listing)\s*([A-Z]?\d+(?:\.\d+)?[a-z]?)|(图|圖|表|図|그림|표|算法)\s*([A-Z]?\d+(?:\.\d+)?[a-z]?))(?:\s*[:.\-–—]\s*(.*)|\s+([A-Z\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af].{3,})|$)/i;

const CAPTION_EXPLICIT_DELIM_RE =
  /^\s*(?:Figure|Fig\.?|Table|Tab\.?|Algorithm|Listing|图|圖|表|図|그림|표|算法)\s*[A-Z]?\d+(?:\.\d+)?[a-z]?\s*[:.\-–—]/i;

const HEADING_EXACT_RE =
  /^(?:abstract|ccs\s+concepts|keywords|introduction|background|related\s+work|preliminaries|problem\s+(?:statement|formulation|definition)|motivation|methodology|methods?|approach|system\s+design|design|architecture|implementation|experiments?|experimental\s+(?:setup|results|evaluation)|evaluation|results?(?:\s+and\s+discussion)?|discussion|ablation(?:\s+study)?|limitations?|conclusion(?:s)?(?:\s+and\s+future\s+work)?|future\s+work|acknowledg(?:e)?ments?|references|appendix|ethical\s+considerations?|broader\s+impact|摘要|引言|相关工作|研究背景|方法|实验|实验结果|讨论|结论|致谢|参考文献|附录)$/i;

const NUMBERED_HEADING_RE =
  /^(?:(?:\d{1,2}(?:\.\d{1,2}){0,3}|[IVX]{1,4}|[A-Z])\.?\s+)([A-Z\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af][^\n]{1,92})$/;

const STRONG_BULLET_GLYPH_RE = /^[•◦▪▫●○■□▸▹]\s+/;
const DASH_BULLET_GLYPH_RE = /^(?:[–—]\s+|-\s+(?=[A-Z\u4e00-\u9fff]))/;
const NUMERIC_LIST_START_RE = /^(?:\(\d{1,2}\)\s+|\d{1,2}\)\s+)/;
const LIST_ITEM_RE = /^(?:[•◦▪▫–—●○■□▸▹]\s+|-\s+(?=[A-Z\u4e00-\u9fff])|\(\d{1,2}\)\s+|\d{1,2}\)\s+)/;

const RUN_IN_THEOREM_RE =
  /^(?:Assumption|Theorem|Lemma|Proposition|Corollary|Definition|Remark|Proof|Claim|Example|Property)\s*(?:\d+(?:\.\d+)?)?\s*(?:\([^)]+\))?\s*[.:]/i;

const EQUATION_TAG_ONLY_RE = /^\(\d+(?:\.\d+)?[a-z]?\)$/;

const DISPLAY_EQUATION_MARKERS_RE =
  /(?:\$\$[\s\S]+\$\$|\\\[[\s\S]+\\\]|\\begin\{(?:equation|align|gather|multline)\*?\}[\s\S]+\\end\{(?:equation|align|gather|multline)\*?\})/;

const MATH_SIGNAL_RE =
  /(?:\$[^$\n]+\$|\\\([^)\n]+\\\)|\\(?:frac|sum|prod|int|mathbb|mathcal|mathbf|mathrm|text|operatorname|sqrt|alpha|beta|gamma|delta|epsilon|varepsilon|theta|lambda|mu|sigma|omega|phi|psi|pi|tau|rho|nabla|partial|infty|cdot|times|leq|geq|neq|approx|equiv|subset|subseteq|in|notin|forall|exists|arg\s*max|arg\s*min|log|exp|sin|cos)\b|:=|[∑∏∫√∞≈≠≤≥∈∉∀∃∇∂×±→⇒↔↦∥∼⟨⟩∗·λθασβγδεμωφψρξℝℕℤ𝔼]|\p{Script=Common}?[\u{1D400}-\u{1D7FF}])/u;

// ── Geometry & Transform Helpers ─────────────────────────────────────────────

export function buildPdfPageNormalizeTransform(
  pageWidth: number,
  pageHeight: number,
  viewBox?: readonly [number, number, number, number],
  rotate = 0,
): { transform: Matrix2D; vpWidth: number; vpHeight: number } {
  const vx0 = viewBox ? viewBox[0] : 0;
  const vy0 = viewBox ? viewBox[1] : 0;
  const vx1 = viewBox ? viewBox[2] : pageWidth;
  const vy1 = viewBox ? viewBox[3] : pageHeight;
  const w = Math.max(1, vx1 - vx0);
  const h = Math.max(1, vy1 - vy0);
  const rot = ((Math.round(rotate / 90) * 90) % 360 + 360) % 360;

  if (rot === 90) {
    return { transform: [0, 1, 1, 0, -vy0, -vx0], vpWidth: h, vpHeight: w };
  }
  if (rot === 180) {
    return { transform: [-1, 0, 0, 1, vx1, -vy0], vpWidth: w, vpHeight: h };
  }
  if (rot === 270) {
    return { transform: [0, -1, -1, 0, vy1, vx1], vpWidth: h, vpHeight: w };
  }
  // Standard upright PDF page (0°): flip Y so origin is top-left
  return { transform: [1, 0, 0, -1, -vx0, vy1], vpWidth: w, vpHeight: h };
}

export function extractGraphicsForBilingualPage(
  opList: PdfOperatorListLike | null | undefined,
  pageWidth: number,
  pageHeight: number,
  viewBox?: readonly [number, number, number, number],
  rotate = 0,
): GraphicPrimitive[] {
  if (!opList) return [];
  const { transform, vpWidth, vpHeight } = buildPdfPageNormalizeTransform(
    pageWidth,
    pageHeight,
    viewBox,
    rotate,
  );
  return extractGraphicPrimitivesFromOperatorList(opList, transform, vpWidth, vpHeight);
}

function applyTransform(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function boxW(b: NormalizedBox): number {
  return Math.max(0, b.x1 - b.x0);
}

function boxH(b: NormalizedBox): number {
  return Math.max(0, b.y1 - b.y0);
}

function unionBox(a: NormalizedBox, b: NormalizedBox): NormalizedBox {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

function overlapArea(a: NormalizedBox, b: NormalizedBox): number {
  const ox = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const oy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  return ox * oy;
}

function boxesTouchOrOverlap(a: NormalizedBox, b: NormalizedBox, padX: number, padY: number): boolean {
  return (
    a.x0 <= b.x1 + padX &&
    a.x1 >= b.x0 - padX &&
    a.y0 <= b.y1 + padY &&
    a.y1 >= b.y0 - padY
  );
}

function median(values: readonly number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function percentile(values: readonly number[], p: number, fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[idx]!;
}

/**
 * Detects an author-list running header in the top margin (e.g.
 * `Leming Shen, Qiang Yang, Kaiyan Cui, Yuanqing Zheng, Xiao-Yong Wei, Jianwei Liu, Jinsong Han`).
 */
export function looksLikeAuthorRunningHeader(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 180) return false;
  if (/[.!?。！？:]$/.test(trimmed)) return false;
  // Matches `First Last, First Last, ...` or `Author et al.`
  if (/^[A-Z][A-Za-z'-]+(?:\s+[A-Z]\.?)?\s+[A-Z][A-Za-z'-]+\s+et\s+al\.?$/i.test(trimmed)) {
    return true;
  }
  const parts = trimmed
    .split(/\s*,\s*|\s+and\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 3) return false;
  const nameLike = parts.filter((p) =>
    /^[A-Z][A-Za-z.'’-]+(?:\s+[A-Z][A-Za-z.'’-]+){1,3}$/.test(p),
  );
  return nameLike.length >= Math.max(3, Math.ceil(parts.length * 0.75));
}

function isPureEquationText(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (EQUATION_TAG_ONLY_RE.test(trimmed)) return true;
  if (
    (trimmed.startsWith("$$") && trimmed.endsWith("$$")) ||
    (trimmed.startsWith("\\[") && trimmed.endsWith("\\]")) ||
    /^\\begin\{(?:equation|align|gather|multline)\*?\}/.test(trimmed)
  ) {
    return true;
  }
  const hasMathSignal =
    MATH_SIGNAL_RE.test(trimmed) ||
    /(?:[=<>≤≥≈]|:=)/.test(trimmed) && /[(){}[\]∥·∗−+\-*/^_]/.test(trimmed);
  if (!hasMathSignal) return false;
  // Never misclassify bullets or regular prose sentences containing an arrow (`• Computing → AI`)
  if (STRONG_BULLET_GLYPH_RE.test(trimmed)) return false;
  const stripped = trimmed
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/\(\d+(?:\.\d+)?[a-z]?\)\s*$/, "")
    .replace(/[\u{1D400}-\u{1D7FF}]/gu, " ")
    .replace(/[^a-zA-Z\s]/g, " ")
    .trim();
  const proseWords = stripped
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^(?:min|max|arg|exp|log|sin|cos|tan|lim|sup|inf|mod|det|dim|var|cov|std|abs|sgn|loss|sar|ce|kl|mse|mae|iid)$/i.test(w));
  return proseWords.length <= 2 && trimmed.length <= 260;
}

function buildAnchorSnippet(text: string): string {
  const clean = text
    .replace(/\$\$?([^$]+)\$\$?/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= 130) return clean;
  const cut = clean.slice(0, 130);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 55 ? cut.slice(0, lastSpace) : cut).trim();
}

const COMPOUND_HYPHEN_PREFIXES = new Set([
  "non",
  "multi",
  "cross",
  "fine",
  "self",
  "real",
  "client",
  "server",
  "model",
  "layer",
  "channel",
  "filter",
  "resource",
  "user",
  "well",
  "high",
  "low",
  "large",
  "small",
  "one",
  "two",
  "three",
  "end",
  "zero",
  "few",
  "heterogeneity",
  "task",
  "data",
  "device",
  "edge",
  "cloud",
  "time",
  "state",
  "open",
  "full",
  "half",
  "mini",
  "meta",
  "hyper",
  "anti",
]);

const COMPOUND_HYPHEN_SUFFIXES = new Set([
  "level",
  "based",
  "aware",
  "free",
  "driven",
  "wise",
  "scale",
  "side",
  "time",
  "world",
  "end",
  "friendly",
  "constrained",
  "specific",
  "trained",
  "pruned",
  "only",
  "like",
  "oriented",
  "assisted",
  "guided",
  "powered",
  "enabled",
  "centric",
  "efficient",
  "preserving",
  "adaptive",
  "optimal",
  "sharing",
  "models",
  "model",
  "tasks",
  "task",
  "learning",
  "tune",
  "tuning",
  "tuned",
  "iid",
]);

function appendLineWithSmartHyphen(out: string, raw: string): string {
  if (!out) return raw;
  const hyphenMatch = out.match(/([a-zA-Z]{2,})-$/);
  if (hyphenMatch && /^[a-zA-Z]/.test(raw)) {
    const prefix = hyphenMatch[1]!.toLowerCase();
    const firstNextWord = (raw.match(/^([a-zA-Z]+)/)?.[1] ?? "").toLowerCase();
    const nextStartsWithHyphenatedCompound = /^[a-z]+-[a-z]/i.test(raw);
    const keepHyphen =
      nextStartsWithHyphenatedCompound ||
      COMPOUND_HYPHEN_PREFIXES.has(prefix) ||
      COMPOUND_HYPHEN_SUFFIXES.has(firstNextWord);
    if (keepHyphen) {
      return `${out}${raw}`;
    }
    // Rejoin standard soft line-wrap hyphens (`heteroge-` + `neous`, `Fed-` + `Conv`)
    if (/^[a-z]/.test(raw) || (/[a-z]-$/.test(out) && /^[A-Z][a-z]{1,}/.test(raw))) {
      return `${out.slice(0, -1)}${raw}`;
    }
    return `${out}${raw}`;
  }
  if (
    /[\u4e00-\u9fff\u3040-\u30ff]$/.test(out) &&
    /^[\u4e00-\u9fff\u3040-\u30ff]/.test(raw)
  ) {
    return `${out}${raw}`;
  }
  return `${out} ${raw}`;
}

function joinWrappedLines(lines: readonly string[]): string {
  let out = "";
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]!.trim();
    if (!raw) continue;
    out = appendLineWithSmartHyphen(out, raw);
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Safety valve ONLY for truly malformed walls of text (> 3200 chars without any paragraph cues).
 * Real academic paragraphs (typically 200–2000 chars) are NEVER arbitrarily split!
 */
function splitOversizedParagraph(text: string, maxChars = 3200): string[] {
  if (text.length <= maxChars) return [text];
  const sentences = text.split(/(?<=[.!?。！？])\s+(?=[A-Z0-9“"(\u4e00-\u9fff])/);
  if (sentences.length <= 1) return [text];
  const chunks: string[] = [];
  let current = "";
  for (const sent of sentences) {
    const candidate = current ? `${current} ${sent}` : sent;
    if (current && candidate.length > maxChars) {
      chunks.push(current.trim());
      current = sent;
    } else {
      current = candidate;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.length > 0 ? chunks : [text];
}

/**
 * Unambiguous structural section heading (numbered heading like `3 FRAMEWORK OVERVIEW`,
 * canonical section name like `Abstract` / `Motivation`, or large paper title).
 * Used as a hard barrier for figure/table exclusion zones so bold in-diagram titles like
 * `Mobile Applications` or `Convolutional Compression` are NEVER mistaken for section headers!
 */
function isStrongSectionHeading(
  ln: PhysicalLine,
  bodyFontSize: number,
  colLeft?: number,
): boolean {
  const t = ln.text.trim();
  if (!t || t.length > 110) return false;
  if (CAPTION_START_RE.test(t) && CAPTION_EXPLICIT_DELIM_RE.test(t)) return false;
  if (ln.fontSize < bodyFontSize * 0.94) return false;
  if (HEADING_EXACT_RE.test(t)) {
    return colLeft === undefined || ln.x0 <= colLeft + 0.045;
  }
  const endsWithSentencePeriod = /[.!?。！？]$/.test(t) && !/^\d+(?:\.\d+)*\.$/.test(t);
  if (NUMBERED_HEADING_RE.test(t) && !endsWithSentencePeriod) {
    if (/^\d+\)\s/.test(t)) return false;
    return colLeft === undefined || ln.x0 <= colLeft + 0.045;
  }
  if (
    ln.fontSize >= bodyFontSize * 1.28 &&
    !endsWithSentencePeriod &&
    ln.wordCount <= 16 &&
    !isPureEquationText(t)
  ) {
    return true;
  }
  return false;
}

function isHeadingLine(
  ln: PhysicalLine,
  bodyFontSize: number,
  bodyFontName: string,
  colWidth: number,
  colLeft?: number,
): boolean {
  const t = ln.text.trim();
  if (!t || t.length > 110) return false;
  if (CAPTION_START_RE.test(t) && CAPTION_EXPLICIT_DELIM_RE.test(t)) return false;
  // Section headings are never smaller than ~94% of body prose font size
  // (prevents 8pt table column headers like "Method" / "Results" from mimicking section headings)
  if (ln.fontSize < bodyFontSize * 0.94) return false;
  if (isStrongSectionHeading(ln, bodyFontSize, colLeft)) return true;

  const endsWithSentencePeriod = /[.!?。！？]$/.test(t) && !/^\d+(?:\.\d+)*\.$/.test(t);

  // Distinctly larger standalone heading/title font (e.g. Paper Title or unnumbered section title)
  if (
    ln.fontSize >= bodyFontSize * 1.16 &&
    !endsWithSentencePeriod &&
    ln.wordCount <= 16 &&
    !isPureEquationText(t)
  ) {
    return true;
  }

  // Bold/distinct font standalone short heading flush with column left margin
  if (
    t.length >= 4 &&
    bodyFontName &&
    ln.dominantFontName &&
    ln.dominantFontName !== bodyFontName &&
    ln.fontSize >= bodyFontSize * 0.96 &&
    (colLeft === undefined || ln.x0 <= colLeft + 0.035) &&
    !endsWithSentencePeriod &&
    ln.wordCount >= 1 &&
    ln.wordCount <= 10 &&
    boxW(ln) <= colWidth * 0.92 &&
    /^(?:\d+(?:\.\d+)*\s+)?[A-Z\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(t) &&
    !LIST_ITEM_RE.test(t) &&
    !isPureEquationText(t)
  ) {
    return true;
  }

  return false;
}

// ── Main Geometry-Aware Academic Page Segmenter ──────────────────────────────

export function segmentPdfPageFromGeometry(
  input: GeometrySegmentationInput,
): SegmentedLayoutParagraph[] {
  return analyzePdfPageFromGeometry(input).paragraphs;
}

export function analyzePdfPageFromGeometry(
  input: GeometrySegmentationInput,
): GeometrySegmentationResult {
  const {
    spans,
    pageWidth,
    pageHeight,
    viewBox,
    rotate = 0,
    graphicPrimitives = [],
    pageNumber,
    maxParagraphs = 60,
  } = input;

  if (!spans.length || pageWidth <= 0 || pageHeight <= 0) {
    return { paragraphs: [], droppedGarbledLines: 0 };
  }

  const { transform, vpWidth, vpHeight } = buildPdfPageNormalizeTransform(
    pageWidth,
    pageHeight,
    viewBox,
    rotate,
  );
  // Aspect ratio factor to convert normalized font height (y-units) into normalized 1em width (x-units)
  const aspectHOverW = Math.max(0.5, Math.min(2.5, vpHeight / Math.max(1, vpWidth)));

  // 1. Normalize spans to top-left [0..1] space and skip rotated/vertical axis & arXiv margin stamps
  interface NormSpan extends NormalizedBox {
    text: string;
    fontSize: number;
    fontName: string;
  }
  const normSpans: NormSpan[] = [];

  for (const sp of spans) {
    const raw = String(sp.str ?? "").replace(/\u00ad/g, "").replace(/\u00a0/g, " ");
    if (!raw.trim()) continue;
    const t = sp.transform;
    if (!t || typeof t.length !== "number" || t.length < 6) continue;
    const a = Number(t[0]);
    const b = Number(t[1]);
    const c = Number(t[2]);
    const d = Number(t[3]);
    const tx = Number(t[4]);
    const ty = Number(t[5]);
    if (![a, b, c, d, tx, ty].every(Number.isFinite)) continue;

    // Skip vertically rotated spans (Y-axis labels, vertical arXiv stamps in left margin)
    if (Math.abs(b) > Math.abs(a) * 0.85 && Math.abs(b) > 0.5) continue;

    const userFontH =
      typeof sp.height === "number" && Number.isFinite(sp.height) && sp.height > 0.5
        ? sp.height
        : Math.max(Math.hypot(a, b), Math.hypot(c, d), 6);
    const userW =
      typeof sp.width === "number" && Number.isFinite(sp.width) && sp.width > 0
        ? sp.width
        : Math.max(userFontH * 0.48 * raw.length, 2);

    const [px0, py0] = applyTransform(transform, tx, ty - userFontH * 0.16);
    const [px1, py1] = applyTransform(transform, tx + userW, ty + userFontH * 0.92);

    const x0 = Math.max(0, Math.min(1, Math.min(px0, px1) / vpWidth));
    const x1 = Math.max(0, Math.min(1, Math.max(px0, px1) / vpWidth));
    const y0 = Math.max(0, Math.min(1, Math.min(py0, py1) / vpHeight));
    const y1 = Math.max(0, Math.min(1, Math.max(py0, py1) / vpHeight));
    if (x1 - x0 <= 0.0002 || y1 - y0 <= 0.0002) continue;

    normSpans.push({
      x0,
      y0,
      x1,
      y1,
      text: raw,
      fontSize: Math.max(0.004, y1 - y0),
      fontName: sp.fontName ?? "",
    });
  }

  if (normSpans.length === 0) return { paragraphs: [], droppedGarbledLines: 0 };

  // 1b. Pre-detect 2-column vertical whitespace gutter (XY-cut projection) BEFORE merging spans
  // into physical lines, so Left-Col body lines NEVER merge across the gutter into Right-Col headings!
  const NUM_BINS = 200;
  const xBins = new Float64Array(NUM_BINS);
  const leftSpanYs: number[] = [];
  const rightSpanYs: number[] = [];
  for (const sp of normSpans) {
    if (sp.y0 <= 0.10 || sp.y1 >= 0.90) continue;
    const sw = sp.x1 - sp.x0;
    if (sw <= 0.002 || sw >= 0.46) continue;
    const b0 = Math.max(0, Math.min(NUM_BINS - 1, Math.floor(sp.x0 * NUM_BINS)));
    const b1 = Math.max(0, Math.min(NUM_BINS - 1, Math.floor(sp.x1 * NUM_BINS)));
    for (let b = b0; b <= b1; b += 1) {
      xBins[b] = (xBins[b] ?? 0) + 1;
    }
    const midY = (sp.y0 + sp.y1) * 0.5;
    if (sp.x1 <= 0.505) leftSpanYs.push(midY);
    else if (sp.x0 >= 0.495) rightSpanYs.push(midY);
  }
  let leftPeak = 0;
  for (let b = 12; b < 86; b += 1) {
    if ((xBins[b] ?? 0) > leftPeak) leftPeak = xBins[b]!;
  }
  let rightPeak = 0;
  for (let b = 114; b < 188; b += 1) {
    if ((xBins[b] ?? 0) > rightPeak) rightPeak = xBins[b]!;
  }
  let preGutter: { x: number; left: number; right: number } | null = null;
  const minSidePeak = Math.min(leftPeak, rightPeak);
  if (minSidePeak >= 3) {
    const valleyThreshold = Math.max(1, minSidePeak * 0.14);
    let bestStart = -1;
    let bestEnd = -1;
    let curStart = -1;
    for (let b = 84; b <= 116; b += 1) {
      if ((xBins[b] ?? 0) <= valleyThreshold) {
        if (curStart < 0) curStart = b;
      } else if (curStart >= 0) {
        if (b - curStart > bestEnd - bestStart) {
          bestStart = curStart;
          bestEnd = b;
        }
        curStart = -1;
      }
    }
    if (curStart >= 0 && 117 - curStart > bestEnd - bestStart) {
      bestStart = curStart;
      bestEnd = 117;
    }
    // Require a clear vertical gutter valley (>= 1.5% of page width, ~9pt) with overlapping Y rows
    if (bestStart >= 0 && bestEnd - bestStart >= 3) {
      let overlapRows = 0;
      const quantLeft = new Set(leftSpanYs.map((y) => Math.round(y * 70)));
      const quantRight = new Set(rightSpanYs.map((y) => Math.round(y * 70)));
      for (const q of quantLeft) {
        if (quantRight.has(q)) overlapRows += 1;
      }
      if (overlapRows >= 3) {
        const gL = bestStart / NUM_BINS;
        const gR = bestEnd / NUM_BINS;
        preGutter = { x: (gL + gR) * 0.5, left: gL, right: gR };
      }
    }
  }

  // Sort top-to-bottom (quantized slightly by baseline) then left-to-right
  normSpans.sort((s1, s2) => {
    const mid1 = (s1.y0 + s1.y1) * 0.5;
    const mid2 = (s2.y0 + s2.y1) * 0.5;
    if (Math.abs(mid1 - mid2) > 0.0045) return mid1 - mid2;
    return s1.x0 - s2.x0;
  });

  // 2. Group spans into physical lines WITHOUT EVER crossing column gutters
  interface LineBuilder extends NormalizedBox {
    parts: Array<{ text: string; x0: number; x1: number; fontSize: number; fontName: string }>;
    fontSize: number;
  }
  const builders: LineBuilder[] = [];

  for (const sp of normSpans) {
    let bestIdx = -1;
    let bestGap = Number.POSITIVE_INFINITY;

    for (let i = builders.length - 1; i >= Math.max(0, builders.length - 20); i -= 1) {
      const ln = builders[i]!;
      const lnTextLen = ln.parts.reduce((sum, p) => sum + p.text.trim().length, 0);
      const spIsTinyScript =
        sp.text.trim().length <= 4 && sp.fontSize <= ln.fontSize * 0.85;
      const lnIsTinyScript =
        ln.parts.length === 1 && lnTextLen <= 4 && ln.fontSize <= sp.fontSize * 0.85;
      const isTinySuperOrSub = spIsTinyScript || lnIsTinyScript;
      const vertTol = isTinySuperOrSub
        ? Math.max(0.009, Math.max(ln.fontSize, sp.fontSize) * 0.78)
        : Math.max(0.0055, Math.min(ln.fontSize, sp.fontSize) * 0.65);
      const midA = (ln.y0 + ln.y1) * 0.5;
      const midB = (sp.y0 + sp.y1) * 0.5;
      const ovY = Math.min(ln.y1, sp.y1) - Math.max(ln.y0, sp.y0);
      const minH = Math.min(boxH(ln), boxH(sp));
      if (Math.abs(midA - midB) > vertTol && ovY < minH * (isTinySuperOrSub ? 0.05 : 0.35)) {
        continue;
      }

      // Guard against merging vertically stacked spans that share the same X range
      const ovX = Math.min(ln.x1, sp.x1) - Math.max(ln.x0, sp.x0);
      const minW = Math.min(boxW(ln), boxW(sp));
      if (ovX > minW * 0.45 && Math.abs(midA - midB) > Math.min(ln.fontSize, sp.fontSize) * 0.45) {
        continue;
      }

      // Allow symmetric horizontal attachment when a superscript sorted slightly before its base word
      const gap = isTinySuperOrSub
        ? Math.max(0, sp.x0 - ln.x1, ln.x0 - sp.x1)
        : sp.x0 - ln.x1;

      const minFontEmX = Math.min(ln.fontSize, sp.fontSize) * aspectHOverW;
      const fontSizeDiff = Math.abs(ln.fontSize - sp.fontSize) / Math.max(0.001, Math.min(ln.fontSize, sp.fontSize));

      // STRICT GUTTER BARRIER: never bridge left-column text into right-column text/headings!
      if (preGutter) {
        const crossesGutter =
          (ln.x1 <= preGutter.x + 0.008 && sp.x0 >= preGutter.x - 0.008) ||
          (sp.x1 <= preGutter.x + 0.008 && ln.x0 >= preGutter.x - 0.008);
        if (crossesGutter) {
          // Top-of-page title/author rows (y0 <= 0.24) allow slightly wider superscript comma spacing;
          // body-region rows strictly allow only normal single-space word gaps (<= 0.90em).
          const isTopTitleAuthorBand = ln.y0 <= 0.24 && sp.y0 <= 0.24;
          const allowedGutterGap = isTopTitleAuthorBand
            ? Math.max(0.014, minFontEmX * 1.35)
            : Math.max(0.008, minFontEmX * 0.90);
          if (gap > allowedGutterGap || (!isTinySuperOrSub && fontSizeDiff > 0.14)) {
            continue;
          }
        }
      }

      // Never merge two spans of noticeably different font sizes across a wide horizontal jump
      if (!isTinySuperOrSub && fontSizeDiff > 0.18 && gap > Math.max(0.012, minFontEmX * 1.0)) {
        continue;
      }

      const maxHorizontalGap = Math.min(0.022, Math.max(0.013, minFontEmX * 1.48));
      if (gap >= -0.015 && gap <= maxHorizontalGap && gap < bestGap) {
        bestGap = gap;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      const ln = builders[bestIdx]!;
      ln.parts.push({
        text: sp.text,
        x0: sp.x0,
        x1: sp.x1,
        fontSize: sp.fontSize,
        fontName: sp.fontName,
      });
      ln.x0 = Math.min(ln.x0, sp.x0);
      ln.y0 = Math.min(ln.y0, sp.y0);
      ln.x1 = Math.max(ln.x1, sp.x1);
      ln.y1 = Math.max(ln.y1, sp.y1);
      ln.fontSize = Math.max(ln.fontSize, sp.fontSize);
    } else {
      builders.push({
        x0: sp.x0,
        y0: sp.y0,
        x1: sp.x1,
        y1: sp.y1,
        fontSize: sp.fontSize,
        parts: [
          {
            text: sp.text,
            x0: sp.x0,
            x1: sp.x1,
            fontSize: sp.fontSize,
            fontName: sp.fontName,
          },
        ],
      });
    }
  }

  const rawLines: PhysicalLine[] = builders
    .map((b, idx): PhysicalLine => {
      b.parts.sort((p1, p2) => p1.x0 - p2.x0);
      let text = "";
      const fontVotes = new Map<string, number>();
      const sizeVotes: number[] = [];
      let firstFontName = "";

      for (let i = 0; i < b.parts.length; i += 1) {
        const cur = b.parts[i]!;
        const trimmedPart = cur.text.trim();
        if (trimmedPart) {
          if (!firstFontName && cur.fontName) firstFontName = cur.fontName;
          if (cur.fontName) {
            fontVotes.set(cur.fontName, (fontVotes.get(cur.fontName) ?? 0) + trimmedPart.length);
          }
          sizeVotes.push(cur.fontSize);
        }
        if (i === 0) {
          text = cur.text;
        } else {
          const prev = b.parts[i - 1]!;
          const gap = cur.x0 - prev.x1;
          const needsSpace =
            gap > Math.min(prev.fontSize, cur.fontSize) * 0.16 &&
            !text.endsWith(" ") &&
            !cur.text.startsWith(" ");
          text = `${text}${needsSpace ? " " : ""}${cur.text}`;
        }
      }

      let dominantFontName = firstFontName;
      let maxVotes = -1;
      for (const [fn, count] of fontVotes.entries()) {
        if (count > maxVotes) {
          maxVotes = count;
          dominantFontName = fn;
        }
      }

      const cleaned = text.replace(/\s+/g, " ").trim();
      const words = cleaned.split(/\s+/).filter(Boolean);
      return {
        index: idx,
        x0: b.x0,
        y0: b.y0,
        x1: b.x1,
        y1: b.y1,
        text: cleaned,
        fontSize: median(sizeVotes, b.fontSize),
        dominantFontName,
        firstFontName,
        wordCount: words.length,
        charCount: cleaned.length,
        spanCount: b.parts.length,
      };
    })
    .filter((ln) => ln.text.length > 0);

  // Immediately filter out broken PDF ToUnicode CMap gibberish lines (e.g. garbled diagram fonts)
  // before computing typography/column statistics so they never distort layout or leak into output.
  let droppedGarbledLines = 0;
  const lines: PhysicalLine[] = [];
  for (const ln of rawLines) {
    if (isGarbledPdfText(ln.text)) {
      droppedGarbledLines += 1;
      continue;
    }
    lines.push(ln);
  }

  if (lines.length === 0) return { paragraphs: [], droppedGarbledLines };

  // Re-index cleanly after filtering empty lines
  lines.forEach((ln, i) => {
    ln.index = i;
  });

  // 3. Page Typography & Column Geometry Model
  const middleSubstantial = lines.filter(
    (l) => l.charCount >= 26 && l.y0 > 0.085 && l.y1 < 0.90,
  );
  const bodyFontSize = median(
    middleSubstantial.map((l) => l.fontSize),
    0.0125,
  );

  // Compute dominant body fontName (mode weighted by character count)
  const bodyFontCounts = new Map<string, number>();
  for (const l of middleSubstantial) {
    if (l.dominantFontName && Math.abs(l.fontSize - bodyFontSize) <= bodyFontSize * 0.15) {
      bodyFontCounts.set(
        l.dominantFontName,
        (bodyFontCounts.get(l.dominantFontName) ?? 0) + l.charCount,
      );
    }
  }
  let bodyFontName = "";
  let bestBodyFontVotes = 0;
  for (const [fn, cnt] of bodyFontCounts.entries()) {
    if (cnt > bestBodyFontVotes) {
      bestBodyFontVotes = cnt;
      bodyFontName = fn;
    }
  }

  // Detect 1-column vs 2-column layout (resilient even when a giant full-width top figure leaves
  // only a few lines in each bottom column!)
  const allBodySizedCandidates = lines.filter(
    (l) =>
      l.charCount >= 18 &&
      l.y0 > 0.08 &&
      l.y1 < 0.91 &&
      l.fontSize >= bodyFontSize * 0.84 &&
      l.fontSize <= bodyFontSize * 1.25,
  );
  const bodyCandidateLines =
    allBodySizedCandidates.length >= 6
      ? allBodySizedCandidates
      : lines.filter((l) => l.charCount >= 18 && l.y0 > 0.08 && l.y1 < 0.91);
  const leftCand = bodyCandidateLines.filter((l) => l.x1 <= 0.515);
  const rightCand = bodyCandidateLines.filter((l) => l.x0 >= 0.485);
  const crossCand = bodyCandidateLines.filter((l) => l.x0 < 0.45 && l.x1 > 0.55);

  let sideBySideRows = 0;
  for (const lLine of leftCand) {
    const lMid = (lLine.y0 + lLine.y1) * 0.5;
    if (rightCand.some((rLine) => Math.abs((rLine.y0 + rLine.y1) * 0.5 - lMid) <= bodyFontSize * 1.15)) {
      sideBySideRows += 1;
    }
  }

  const isTwoColumn =
    (leftCand.length >= 4 &&
      rightCand.length >= 4 &&
      crossCand.length < (leftCand.length + rightCand.length) * 0.36) ||
    (leftCand.length >= 3 &&
      rightCand.length >= 3 &&
      sideBySideRows >= 3 &&
      crossCand.filter((c) => boxW(c) >= 0.62).length <= 2);

  let gutterX = 0.5;
  if (isTwoColumn) {
    const maxLeft = percentile(leftCand.map((l) => l.x1), 0.92, 0.485);
    const minRight = percentile(rightCand.map((l) => l.x0), 0.08, 0.515);
    if (minRight > maxLeft - 0.01) {
      gutterX = Math.max(0.45, Math.min(0.55, (maxLeft + minRight) * 0.5));
    }
  }

  const contentLeft = percentile(bodyCandidateLines.map((l) => l.x0), 0.08, 0.06);
  const contentRight = percentile(bodyCandidateLines.map((l) => l.x1), 0.92, 0.94);

  const classifyColumn = (box: NormalizedBox): ColSlot => {
    if (!isTwoColumn) return "full";
    if (box.x1 <= gutterX + 0.015) return "left";
    if (box.x0 >= gutterX - 0.015) return "right";
    return "full";
  };

  // Compute exact column margins (flush-left & flush-right) for first-line indentation & short-line breaks
  const colMargins: Record<ColSlot, { left: number; right: number; width: number }> = {
    left: {
      left: percentile(leftCand.map((l) => l.x0), 0.15, contentLeft),
      right: percentile(leftCand.map((l) => l.x1), 0.88, gutterX - 0.015),
      width: Math.max(0.25, gutterX - contentLeft),
    },
    right: {
      left: percentile(rightCand.map((l) => l.x0), 0.15, gutterX + 0.015),
      right: percentile(rightCand.map((l) => l.x1), 0.88, contentRight),
      width: Math.max(0.25, contentRight - gutterX),
    },
    full: {
      left: percentile(bodyCandidateLines.map((l) => l.x0), 0.12, contentLeft),
      right: percentile(bodyCandidateLines.map((l) => l.x1), 0.88, contentRight),
      width: Math.max(0.45, contentRight - contentLeft),
    },
  };
  colMargins.left.width = Math.max(0.25, colMargins.left.right - colMargins.left.left);
  colMargins.right.width = Math.max(0.25, colMargins.right.right - colMargins.right.left);
  colMargins.full.width = Math.max(0.45, colMargins.full.right - colMargins.full.left);

  // Compute typical vertical line gap between consecutive body lines in the same column
  const lineGaps: number[] = [];
  for (const col of (isTwoColumn ? (["left", "right"] as const) : (["full"] as const))) {
    const colLines = middleSubstantial
      .filter((l) => classifyColumn(l) === col)
      .sort((a, b) => a.y0 - b.y0);
    for (let i = 1; i < colLines.length; i += 1) {
      const gap = colLines[i]!.y0 - colLines[i - 1]!.y1;
      if (gap > -0.002 && gap < bodyFontSize * 1.4) {
        lineGaps.push(Math.max(0, gap));
      }
    }
  }
  const typicalLineGap = Math.max(0.0022, median(lineGaps, bodyFontSize * 0.34));

  // 4. Filter Running Headers, Footers, Page Numbers, Copyright/ACM Reference Blocks, Emails & Margin Line Numbers
  const excludedLines = new Set<number>();
  const copyrightExcludedLines = new Set<number>();

  // Pre-compute next non-edge Y below each line in top margin for header-gap detection
  const sortedByY = [...lines].sort((a, b) => a.y0 - b.y0);

  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i]!;
    const t = ln.text;

    // 4a. Review-draft margin line numbers (e.g. 001..540 outside content box)
    if (
      /^\d{1,4}$/.test(t) &&
      (ln.x1 < contentLeft - 0.01 || ln.x0 > contentRight + 0.01)
    ) {
      excludedLines.add(i);
      continue;
    }

    // 4a-ii. Pure author email address lines (e.g. `{a,b}@polyu.edu.hk`) — never translate emails
    if (PURE_EMAIL_LINE_RE.test(t)) {
      excludedLines.add(i);
      continue;
    }

    // 4b. Top running header band
    const isLargeTitle = ln.fontSize >= bodyFontSize * 1.32 && ln.wordCount >= 2;
    if (ln.y1 <= 0.062 && !isLargeTitle) {
      excludedLines.add(i);
      continue;
    }
    if (ln.y1 <= 0.112 && !isLargeTitle) {
      const matchesHeaderPattern =
        HEADER_FOOTER_CHROME_PATTERNS.some((re) => re.test(t)) ||
        looksLikeAuthorRunningHeader(t);
      const isSmallerFont = ln.fontSize <= bodyFontSize * 0.96;
      const nextBelow = sortedByY.find((cand) => cand.y0 > ln.y1 + 0.003);
      const gapBelow = nextBelow ? nextBelow.y0 - ln.y1 : 0;
      const hasHeaderSeparationGap = gapBelow >= Math.max(typicalLineGap * 2.1, bodyFontSize * 1.25);
      const hasLargeHeaderGap = gapBelow >= Math.max(typicalLineGap * 2.8, bodyFontSize * 1.7);
      const isDistinctRunningTitle =
        ln.y1 <= 0.095 &&
        hasLargeHeaderGap &&
        Boolean(bodyFontName) &&
        Boolean(ln.dominantFontName) &&
        ln.dominantFontName !== bodyFontName &&
        !/[.!?。！？]$/.test(t) &&
        !isStrongSectionHeading(ln, bodyFontSize);

      if (matchesHeaderPattern || (isSmallerFont && hasHeaderSeparationGap) || isDistinctRunningTitle) {
        excludedLines.add(i);
        continue;
      }
    }

    // 4c. Bottom footer, page number & Page 1 ACM/IEEE/Springer copyright/permission/Reference Format band
    if (ln.y0 >= 0.915) {
      if (
        HEADER_FOOTER_CHROME_PATTERNS.some((re) => re.test(t)) ||
        ln.fontSize <= bodyFontSize * 0.94 ||
        ln.wordCount <= 8
      ) {
        excludedLines.add(i);
        if (COPYRIGHT_BLOCK_TRIGGER_RE.test(t)) copyrightExcludedLines.add(i);
        continue;
      }
    }
    // Small-font publisher chrome (ACM Reference Format, Permission block, DOI/ISBN) at any Y
    // (ACM Reference Format frequently wraps to the top of the right column on Page 1!)
    if (
      (ln.y0 >= 0.56 || ln.fontSize <= bodyFontSize * 0.92) &&
      COPYRIGHT_BLOCK_TRIGGER_RE.test(t)
    ) {
      excludedLines.add(i);
      copyrightExcludedLines.add(i);
      continue;
    }
    if (ln.y0 >= 0.80 && HEADER_FOOTER_CHROME_PATTERNS.some((re) => re.test(t))) {
      excludedLines.add(i);
      continue;
    }
  }

  // Expand copyright/permission/ACM Reference Format exclusion BOTH upward & downward to adjacent
  // small-font lines in the same column (`fontSize <= bodyFontSize * 0.92`)
  let expandedCopyright = true;
  while (expandedCopyright) {
    expandedCopyright = false;
    for (let i = 0; i < lines.length; i += 1) {
      if (excludedLines.has(i)) continue;
      const ln = lines[i]!;
      if (ln.fontSize > bodyFontSize * 0.92) continue;
      const col = classifyColumn(ln);
      const touchesCopyright = lines.some((other, j) => {
        if (!copyrightExcludedLines.has(j)) return false;
        const otherCol = classifyColumn(other);
        const sameCol = otherCol === col || col === "full" || otherCol === "full";
        if (!sameCol) return false;
        const vDist = Math.max(0, other.y0 - ln.y1, ln.y0 - other.y1);
        return vDist <= bodyFontSize * 2.1;
      });
      if (touchesCopyright) {
        excludedLines.add(i);
        copyrightExcludedLines.add(i);
        expandedCopyright = true;
      }
    }
  }

  // 4d. Detach bottom-of-column footnotes (`y0 >= 0.76`, small font <= 0.88x body, separated by gap or rule)
  // so footnotes never sever a cross-column paragraph flowing from Left Column bottom to Right Column top!
  const footnoteLineSet = new Set<number>();
  const footnoteRules = graphicPrimitives.filter(
    (p) => p.kind === "rule" && p.y0 >= 0.72 && p.y1 <= 0.94 && boxW(p) >= 0.08 && boxW(p) <= 0.45,
  );
  for (const col of (isTwoColumn ? (["left", "right"] as const) : (["full"] as const))) {
    const colBodyAndBottom = lines
      .filter((ln) => !excludedLines.has(ln.index) && classifyColumn(ln) === col)
      .sort((a, b) => a.y0 - b.y0);
    if (colBodyAndBottom.length < 3) continue;
    // Scan from the bottom of the column upward for contiguous small-font footnote lines
    let fnStartIdx = -1;
    for (let k = colBodyAndBottom.length - 1; k >= 1; k -= 1) {
      const ln = colBodyAndBottom[k]!;
      if (ln.y0 < 0.76 || ln.fontSize > bodyFontSize * 0.88) break;
      if (isStrongSectionHeading(ln, bodyFontSize, colMargins[col].left)) break;
      const prev = colBodyAndBottom[k - 1]!;
      const gapAbove = ln.y0 - prev.y1;
      const hasRuleAbove = footnoteRules.some(
        (r) =>
          classifyColumn(r) === col &&
          r.y0 >= prev.y1 - 0.005 &&
          r.y1 <= ln.y0 + 0.006,
      );
      const startsWithFootnoteMarker = /^(?:[1-9]\s*[A-Z]|[*†‡§]\s*[A-Z])/.test(ln.text);
      if (
        hasRuleAbove ||
        (gapAbove >= Math.max(typicalLineGap * 1.9, bodyFontSize * 0.9) &&
          (startsWithFootnoteMarker || prev.fontSize >= bodyFontSize * 0.93))
      ) {
        fnStartIdx = k;
        break;
      }
      if (prev.fontSize > bodyFontSize * 0.88) {
        if (startsWithFootnoteMarker && gapAbove >= typicalLineGap * 1.2) {
          fnStartIdx = k;
        }
        break;
      }
    }
    if (fnStartIdx >= 0) {
      for (let k = fnStartIdx; k < colBodyAndBottom.length; k += 1) {
        footnoteLineSet.add(colBodyAndBottom[k]!.index);
      }
    }
  }

  // 5. Identify Genuine Body-Prose Lines (used as barriers for figure/table exclusion zones)
  const isGenuineBodyProseLine = (ln: PhysicalLine): boolean => {
    if (excludedLines.has(ln.index)) return false;
    const col = classifyColumn(ln);
    const colW = colMargins[col].width;
    const w = boxW(ln);
    const cjkChars = (ln.text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) ?? []).length;
    const hasProseDensity = ln.wordCount >= 6 || cjkChars >= 16;
    const nearBodySize =
      ln.fontSize >= bodyFontSize * 0.88 && ln.fontSize <= bodyFontSize * 1.25;
    const matchesBodyFont = !bodyFontName || !ln.dominantFontName || ln.dominantFontName === bodyFontName;
    // Require substantial column coverage (>= 58% of column width) so short figure labels never qualify
    return w >= colW * 0.58 && hasProseDensity && nearBodySize && matchesBodyFont;
  };

  // 6. Isolate Captions STRICTLY (never allow a caption to swallow body prose beneath it!)
  const captions: IsolatedCaption[] = [];
  const captionLineSet = new Set<number>();

  for (let i = 0; i < lines.length; i += 1) {
    if (excludedLines.has(i) || captionLineSet.has(i)) continue;
    const ln = lines[i]!;
    const match = ln.text.match(CAPTION_START_RE);
    if (!match) continue;

    const rawKind = (match[1] ?? match[3] ?? "Figure").trim();
    const rest = (match[5] ?? match[6] ?? "").trim();
    const hasExplicitDelim = CAPTION_EXPLICIT_DELIM_RE.test(ln.text);
    // Reject in-sentence references like "Figure 1 shows that..."
    if (!hasExplicitDelim && /^[a-z]/.test(rest)) continue;

    const isTable = /^(?:table|tab\.?|表|표)$/i.test(rawKind);
    const isAlgorithm = /^(?:algorithm|alg\.?|listing|算法)$/i.test(rawKind);
    let box: NormalizedBox = { x0: ln.x0, y0: ln.y0, x1: ln.x1, y1: ln.y1 };
    const startCol = classifyColumn(box);
    const capColMargin = colMargins[startCol];
    const capFontSize = ln.fontSize;
    const capDominantFont = ln.dominantFontName;
    const capLines: string[] = [ln.text];
    const lineIndices: number[] = [i];
    captionLineSet.add(i);

    const isSingleLineCentered =
      ln.x0 - capColMargin.left >= 0.012 && capColMargin.right - ln.x1 >= 0.012;

    // Collect tightly coupled continuation lines in the same column
    for (let j = i + 1; j < lines.length && lineIndices.length < 7; j += 1) {
      if (excludedLines.has(j) || captionLineSet.has(j)) continue;
      const cand = lines[j]!;
      const candCol = classifyColumn(cand);
      if (startCol !== "full" && candCol !== startCol) continue;
      if (startCol === "full" && cand.x1 < box.x0 - 0.04) continue;

      const dy = cand.y0 - box.y1;
      if (dy < -0.004) continue;
      if (dy > Math.max(typicalLineGap * 1.65, capFontSize * 0.85)) {
        if (cand.y0 - box.y1 > 0.045) break;
        continue;
      }

      if (CAPTION_START_RE.test(cand.text) && CAPTION_EXPLICIT_DELIM_RE.test(cand.text)) break;
      if (isHeadingLine(cand, bodyFontSize, bodyFontName, capColMargin.width)) break;

      const prevText = capLines[capLines.length - 1] ?? "";
      const prevEndedCleanly = /[.!?。！？"”)]$/.test(prevText);

      // STOP Signal 1: Font size shifts noticeably (e.g. 9pt caption -> 10pt body prose)
      if (Math.abs(cand.fontSize - capFontSize) > bodyFontSize * 0.10) break;

      // STOP Signal 2: Bold/distinct caption font switches back to regular body font
      if (
        capDominantFont &&
        bodyFontName &&
        capDominantFont !== bodyFontName &&
        cand.dominantFontName === bodyFontName &&
        (prevEndedCleanly ||
          isSingleLineCentered ||
          dy > Math.max(typicalLineGap * 1.25, capFontSize * 0.42) ||
          (lineIndices.length === 1 && boxW(ln) < capColMargin.width * 0.85))
      ) {
        break;
      }

      // STOP Signal 3: Centered 1-line period-terminated caption followed by flush-left body prose
      if (
        lineIndices.length === 1 &&
        prevEndedCleanly &&
        isSingleLineCentered &&
        cand.x0 <= capColMargin.left + 0.01
      ) {
        break;
      }

      // STOP Signal 4: Clear vertical gap after a period-terminated caption line
      if (prevEndedCleanly && dy > Math.max(typicalLineGap * 1.32, capFontSize * 0.48)) {
        break;
      }

      // STOP Signal 5: Indented new body paragraph OR parenthesized acronym continuation like `(TC) to transform...`
      if (
        prevEndedCleanly &&
        (cand.x0 - capColMargin.left >= Math.max(bodyFontSize * 0.72, 0.009) ||
          /^\([A-Z]{2,6}\)\s+[a-z]/.test(cand.text))
      ) {
        break;
      }

      // Horizontal alignment check
      const aligned =
        Math.abs(cand.x0 - box.x0) <= 0.14 ||
        (cand.x0 >= capColMargin.left - 0.015 && cand.x1 <= capColMargin.right + 0.02);
      if (!aligned) continue;

      box = unionBox(box, cand);
      capLines.push(cand.text);
      lineIndices.push(j);
      captionLineSet.add(j);
    }

    captions.push({
      isTable,
      isAlgorithm,
      text: joinWrappedLines(capLines),
      box,
      column: classifyColumn(box),
      lineIndices,
    });
  }

  // 7. Figure Diagram & Table Cell Exclusion Zones (ELIMINATES DIAGRAM CALLOUTS!)
  // 7a. Cluster PDF operator-list graphics (raster images + vector diagrams, excluding lone thin rules)
  const visualPrimitives = graphicPrimitives.filter(
    (p) => p.kind === "raster" || p.kind === "vector",
  );
  const graphicClusters: NormalizedBox[] = [];
  for (const prim of visualPrimitives) {
    let merged = false;
    for (let c = 0; c < graphicClusters.length; c += 1) {
      if (boxesTouchOrOverlap(graphicClusters[c]!, prim, 0.022, 0.022)) {
        graphicClusters[c] = unionBox(graphicClusters[c]!, prim);
        merged = true;
        break;
      }
    }
    if (!merged) {
      graphicClusters.push({ x0: prim.x0, y0: prim.y0, x1: prim.x1, y1: prim.y1 });
    }
  }
  const substantialGraphics = graphicClusters.filter((g) => boxW(g) * boxH(g) >= 0.008);

  // Exclude non-prose diagram labels falling inside raster/vector graphic clusters
  for (let i = 0; i < lines.length; i += 1) {
    if (excludedLines.has(i) || captionLineSet.has(i)) continue;
    const ln = lines[i]!;
    if (isGenuineBodyProseLine(ln)) continue;
    if (isStrongSectionHeading(ln, bodyFontSize, colMargins[classifyColumn(ln)].left)) {
      continue;
    }

    const cx = (ln.x0 + ln.x1) * 0.5;
    const cy = (ln.y0 + ln.y1) * 0.5;
    const lineArea = Math.max(1e-6, boxW(ln) * boxH(ln));
    const insideGraphic = substantialGraphics.some((g) => {
      const padded: NormalizedBox = {
        x0: g.x0 - 0.01,
        y0: g.y0 - 0.008,
        x1: g.x1 + 0.01,
        y1: g.y1 + 0.008,
      };
      const centerIn = cx >= padded.x0 && cx <= padded.x1 && cy >= padded.y0 && cy <= padded.y1;
      if (centerIn) return true;
      return overlapArea(ln, padded) / lineArea >= 0.4;
    });
    if (insideGraphic) {
      excludedLines.add(i);
    }
  }

  // 7b. Caption-Anchored Figure Region Exclusion (works even when operator-list is unavailable!)
  // For every Figure caption (`!isTable`), scan UPWARD in its column to the nearest hard prose barrier;
  // all non-prose diagram text inside `[barrierY, caption.y0]` is diagram noise and MUST NOT be translated.
  const firstBodyProseYByCol: Record<"left" | "right", number> = { left: 1, right: 1 };
  for (const ln of lines) {
    if (excludedLines.has(ln.index) || captionLineSet.has(ln.index)) continue;
    const c = classifyColumn(ln);
    if (
      (c === "left" || c === "right") &&
      (isGenuineBodyProseLine(ln) || isStrongSectionHeading(ln, bodyFontSize, colMargins[c].left))
    ) {
      if (ln.y0 < firstBodyProseYByCol[c]) firstBodyProseYByCol[c] = ln.y0;
    }
  }

  for (const cap of captions) {
    if (!cap.isTable && !cap.isAlgorithm) {
      // If a Figure caption sits strictly ABOVE BOTH columns' first body prose line, treat the
      // top figure region as full-width (handles left-aligned captions under full-width top figures!)
      const isTopFullWidthFigure =
        cap.column === "full" ||
        (isTwoColumn &&
          cap.box.y1 < firstBodyProseYByCol.left - 0.004 &&
          cap.box.y1 < firstBodyProseYByCol.right - 0.004);

      let barrierY = 0;
      for (let i = 0; i < lines.length; i += 1) {
        if (excludedLines.has(i)) continue;
        const ln = lines[i]!;
        if (ln.y1 >= cap.box.y0 - 0.002) continue;
        const lnCol = classifyColumn(ln);
        const sameRegion = isTopFullWidthFigure || lnCol === cap.column || lnCol === "full";
        if (!sameRegion) continue;

        const isBarrier =
          captionLineSet.has(i) ||
          isGenuineBodyProseLine(ln) ||
          isStrongSectionHeading(ln, bodyFontSize, colMargins[lnCol].left);
        if (isBarrier && ln.y1 > barrierY) {
          barrierY = ln.y1;
        }
      }

      // Drop all non-prose, non-strong-heading, non-caption lines trapped inside the figure region
      for (let i = 0; i < lines.length; i += 1) {
        if (excludedLines.has(i) || captionLineSet.has(i)) continue;
        const ln = lines[i]!;
        const lnCol = classifyColumn(ln);
        const sameRegion = isTopFullWidthFigure || lnCol === cap.column || lnCol === "full";
        if (!sameRegion) continue;
        if (ln.y0 >= barrierY - 0.003 && ln.y1 <= cap.box.y0 + 0.004) {
          if (
            !isGenuineBodyProseLine(ln) &&
            !isStrongSectionHeading(ln, bodyFontSize, colMargins[lnCol].left)
          ) {
            excludedLines.add(i);
          }
        }
      }
    } else if (cap.isAlgorithm) {
      // Algorithm / Listing caption (`Algorithm N:`): exclude raw pseudocode lines immediately
      // beneath the caption until genuine body prose or a strong section heading resumes.
      const colLinesBelow = lines
        .filter((ln) => {
          if (excludedLines.has(ln.index) || captionLineSet.has(ln.index)) return false;
          if (ln.y0 < cap.box.y1 - 0.002) return false;
          const lnCol = classifyColumn(ln);
          return cap.column === "full" || lnCol === cap.column || lnCol === "full";
        })
        .sort((a, b) => a.y0 - b.y0);

      let prevBottomY = cap.box.y1;
      for (const ln of colLinesBelow) {
        const lnCol = classifyColumn(ln);
        if (isStrongSectionHeading(ln, bodyFontSize, colMargins[lnCol].left)) break;
        if (ln.y0 - prevBottomY > 0.065) break;
        const looksLikePseudocode =
          /^(?:input|output|require|ensure|return|procedure|function)\s*[:(]/i.test(ln.text) ||
          /^\d{1,2}\s+(?:\/\*|if\b|else\b|elif\b|for\b|while\b|repeat\b|until\b|return\b|end\b|do\b|parallel\b)/i.test(
            ln.text,
          ) ||
          /[←→∈∀∃]|\b(?:if|then|else|for|while|do|return)\b.*(?:←|==|:=|;|\bdo\b|\bthen\b)/i.test(
            ln.text,
          ) ||
          /\/\*[\s\S]*\*\//.test(ln.text) ||
          /;\s*$/.test(ln.text) ||
          ln.fontSize <= bodyFontSize * 0.94 ||
          !isGenuineBodyProseLine(ln);
        if (looksLikePseudocode) {
          excludedLines.add(ln.index);
          prevBottomY = Math.max(prevBottomY, ln.y1);
        } else {
          break;
        }
      }
    } else {
      // Table caption (`Table N:`): exclude raw tabular cell scraps immediately beneath caption
      // until genuine body prose or a section heading resumes.
      const colLinesBelow = lines
        .filter((ln) => {
          if (excludedLines.has(ln.index) || captionLineSet.has(ln.index)) return false;
          if (ln.y0 < cap.box.y1 - 0.002) return false;
          const lnCol = classifyColumn(ln);
          return cap.column === "full" || lnCol === cap.column || lnCol === "full";
        })
        .sort((a, b) => a.y0 - b.y0);

      let prevBottomY = cap.box.y1;
      for (const ln of colLinesBelow) {
        const lnCol = classifyColumn(ln);
        // Check if sibling table-column cells share the same horizontal baseline
        const hasSiblingCellsOnRow = colLinesBelow.some(
          (other) =>
            other.index !== ln.index &&
            Math.abs((other.y0 + other.y1) * 0.5 - (ln.y0 + ln.y1) * 0.5) <=
              Math.max(0.006, ln.fontSize * 0.65),
        );
        if (
          !hasSiblingCellsOnRow &&
          (isGenuineBodyProseLine(ln) ||
            isStrongSectionHeading(ln, bodyFontSize, colMargins[lnCol].left))
        ) {
          break;
        }
        // Stop if there's a huge vertical jump well past the table
        if (ln.y0 - prevBottomY > 0.08) break;
        const digitRatio =
          (ln.text.match(/[\d.%±×-]/g)?.length ?? 0) / Math.max(1, ln.text.length);
        const looksTabular =
          hasSiblingCellsOnRow ||
          ln.fontSize <= bodyFontSize * 0.94 ||
          digitRatio >= 0.22 ||
          boxW(ln) < colMargins[lnCol].width * 0.55 ||
          ln.wordCount <= 6;
        if (looksTabular) {
          excludedLines.add(ln.index);
          prevBottomY = Math.max(prevBottomY, ln.y1);
        } else {
          break;
        }
      }
    }
  }

  // 7c. Orphan Diagram / Axis / Watermark Fragment Filter (even when no caption is on this page)
  const survivingForOrphanCheck = lines
    .filter((ln) => !excludedLines.has(ln.index) && !captionLineSet.has(ln.index))
    .sort((a, b) => a.y0 - b.y0);

  for (let k = 0; k < survivingForOrphanCheck.length; k += 1) {
    const ln = survivingForOrphanCheck[k]!;
    const col = classifyColumn(ln);
    const colW = colMargins[col].width;
    if (isHeadingLine(ln, bodyFontSize, bodyFontName, colW, colMargins[col].left)) continue;
    if (isPureEquationText(ln.text)) continue;
    if (LIST_ITEM_RE.test(ln.text) && ln.wordCount >= 5) continue;

    const isTinyShortLabel =
      ln.wordCount <= 4 &&
      boxW(ln) < colW * 0.42 &&
      !/[.!?。！？]$/.test(ln.text);
    if (!isTinyShortLabel) continue;

    const isNonBodyStyle =
      ln.fontSize < bodyFontSize * 0.90 ||
      (Boolean(bodyFontName) && Boolean(ln.dominantFontName) && ln.dominantFontName !== bodyFontName);

    // Check vertical isolation from neighbors in same column
    let gapAbove = 1;
    for (let p = k - 1; p >= 0; p -= 1) {
      const prev = survivingForOrphanCheck[p]!;
      if (classifyColumn(prev) === col) {
        gapAbove = Math.max(0, ln.y0 - prev.y1);
        break;
      }
    }
    let gapBelow = 1;
    for (let n = k + 1; n < survivingForOrphanCheck.length; n += 1) {
      const next = survivingForOrphanCheck[n]!;
      if (classifyColumn(next) === col) {
        gapBelow = Math.max(0, next.y0 - ln.y1);
        break;
      }
    }
    const verticallyIsolated =
      gapAbove > Math.max(typicalLineGap * 2.0, bodyFontSize * 1.1) &&
      gapBelow > Math.max(typicalLineGap * 2.0, bodyFontSize * 1.1);

    if (isNonBodyStyle || verticallyIsolated) {
      excludedLines.add(ln.index);
    }
  }

  // 8. Build True Reading-Order Streams (Top Full → Left Col → Mid Full → Right Col → Bottom Full → Footnotes)
  type StreamItem =
    | { kind: "line"; line: PhysicalLine; y0: number; y1: number; col: ColSlot }
    | { kind: "caption"; caption: IsolatedCaption; y0: number; y1: number; col: ColSlot };

  const allItems: StreamItem[] = [];
  const footnoteItems: StreamItem[] = [];
  for (const ln of lines) {
    if (excludedLines.has(ln.index) || captionLineSet.has(ln.index)) continue;
    const item: StreamItem = { kind: "line", line: ln, y0: ln.y0, y1: ln.y1, col: classifyColumn(ln) };
    if (footnoteLineSet.has(ln.index)) {
      footnoteItems.push(item);
    } else {
      allItems.push(item);
    }
  }
  for (const cap of captions) {
    allItems.push({ kind: "caption", caption: cap, y0: cap.box.y0, y1: cap.box.y1, col: cap.column });
  }

  type StreamSlot = "top_full" | "left" | "mid_full" | "right" | "bottom_full" | "footnote";
  const orderedStreams: Array<{ col: ColSlot; slot: StreamSlot; items: StreamItem[] }> = [];
  if (!isTwoColumn) {
    allItems.sort((a, b) => a.y0 - b.y0);
    orderedStreams.push({ col: "full", slot: "top_full", items: allItems });
  } else {
    const colItems = allItems.filter((it) => it.col === "left" || it.col === "right");
    const firstTwoColY = colItems.length > 0 ? Math.min(...colItems.map((it) => it.y0)) : 0;
    const lastTwoColY = colItems.length > 0 ? Math.max(...colItems.map((it) => it.y1)) : 1;

    const topFull = allItems
      .filter((it) => it.col === "full" && it.y1 <= firstTwoColY + 0.015)
      .sort((a, b) => a.y0 - b.y0);
    const bottomFull = allItems
      .filter((it) => it.col === "full" && it.y0 >= lastTwoColY - 0.015)
      .sort((a, b) => a.y0 - b.y0);
    const midFull = allItems
      .filter(
        (it) =>
          it.col === "full" &&
          it.y1 > firstTwoColY + 0.015 &&
          it.y0 < lastTwoColY - 0.015,
      )
      .sort((a, b) => a.y0 - b.y0);
    const leftItems = allItems.filter((it) => it.col === "left").sort((a, b) => a.y0 - b.y0);
    const rightItems = allItems.filter((it) => it.col === "right").sort((a, b) => a.y0 - b.y0);

    if (topFull.length > 0) orderedStreams.push({ col: "full", slot: "top_full", items: topFull });
    if (leftItems.length > 0) orderedStreams.push({ col: "left", slot: "left", items: leftItems });
    if (midFull.length > 0) orderedStreams.push({ col: "full", slot: "mid_full", items: midFull });
    if (rightItems.length > 0) orderedStreams.push({ col: "right", slot: "right", items: rightItems });
    if (bottomFull.length > 0) orderedStreams.push({ col: "full", slot: "bottom_full", items: bottomFull });
  }
  if (footnoteItems.length > 0) {
    footnoteItems.sort((a, b) => {
      const colRank = (c: ColSlot) => (c === "left" ? 0 : c === "right" ? 1 : 2);
      return colRank(a.col) - colRank(b.col) || a.y0 - b.y0;
    });
    orderedStreams.push({ col: "full", slot: "footnote", items: footnoteItems });
  }

  // 9. Precision Typographic Paragraph Grouping within Each Column Stream
  interface DraftBlock {
    slot: StreamSlot;
    kind: BilingualParagraphKind;
    text: string;
    firstLineIndented: boolean;
  }
  const draftBlocks: DraftBlock[] = [];
  const bodyEmX = bodyFontSize * aspectHOverW;

  const pushDraftBlock = (
    slot: StreamSlot,
    kind: BilingualParagraphKind,
    text: string,
    firstLineIndented: boolean,
  ) => {
    const cleaned = text.replace(/\s+/g, " ").trim();
    if (!cleaned || cleaned.length < 2) return;
    // Drop lone orphan equation number tags like `(7)` if they weren't attached to an equation
    if (EQUATION_TAG_ONLY_RE.test(cleaned)) {
      const prevBlock = draftBlocks[draftBlocks.length - 1];
      if (prevBlock && prevBlock.kind === "equation") {
        prevBlock.text = `${prevBlock.text} ${cleaned}`;
      }
      return;
    }
    // Attach tiny 1-5 char math fragments (like `∥2.` or `t).`) to adjacent display equation
    if (
      cleaned.length <= 6 &&
      /^[∥|)\]}^_.,\d\s]+$|^[a-zA-Z]\)[.,]?$/.test(cleaned) &&
      draftBlocks.length > 0 &&
      draftBlocks[draftBlocks.length - 1]!.kind === "equation"
    ) {
      draftBlocks[draftBlocks.length - 1]!.text = `${draftBlocks[draftBlocks.length - 1]!.text} ${cleaned}`;
      return;
    }
    draftBlocks.push({ slot, kind, text: cleaned, firstLineIndented });
  };

  for (const stream of orderedStreams) {
    const margin = colMargins[stream.col];

    let curKind: BilingualParagraphKind | null = null;
    let curLines: PhysicalLine[] = [];
    let curFirstLineIndented = false;

    const flushCurrent = () => {
      if (curLines.length === 0 || !curKind) return;
      const joined = joinWrappedLines(curLines.map((l) => l.text));
      const finalKind: BilingualParagraphKind =
        curKind === "paragraph" && isPureEquationText(joined) ? "equation" : curKind;
      pushDraftBlock(stream.slot, finalKind, joined, curFirstLineIndented);
      curLines = [];
      curKind = null;
      curFirstLineIndented = false;
    };

    for (const item of stream.items) {
      // Captions ALWAYS emit as isolated standalone blocks — NEVER merged with prose!
      if (item.kind === "caption") {
        flushCurrent();
        pushDraftBlock(stream.slot, "caption", item.caption.text, false);
        continue;
      }

      const ln = item.line;
      const prevLine = curLines.length > 0 ? curLines[curLines.length - 1]! : null;
      const lineIsHeading =
        stream.slot !== "footnote" &&
        isHeadingLine(ln, bodyFontSize, bodyFontName, margin.width, margin.left);
      const lineIsEquation = !lineIsHeading && isPureEquationText(ln.text);
      const prevEndedCleanlyForList =
        !prevLine || /[:.!?。！？;]$/.test(prevLine.text.trim());
      const lineIsDashList =
        DASH_BULLET_GLYPH_RE.test(ln.text) &&
        (prevEndedCleanlyForList || ln.x0 > margin.left + 0.005);
      const lineIsListStart =
        !lineIsHeading &&
        !lineIsEquation &&
        (STRONG_BULLET_GLYPH_RE.test(ln.text) ||
          lineIsDashList ||
          (NUMERIC_LIST_START_RE.test(ln.text) && prevEndedCleanlyForList));
      const lineKind: BilingualParagraphKind = lineIsHeading
        ? "heading"
        : lineIsEquation
          ? "equation"
          : lineIsListStart
            ? "list_item"
            : "paragraph";
      const lineIsIndented =
        ln.x0 - margin.left >= Math.max(bodyEmX * 0.55, 0.008);

      if (curLines.length === 0 || !curKind) {
        curKind = lineKind;
        curLines = [ln];
        curFirstLineIndented = lineIsIndented;
        continue;
      }

      const prev = curLines[curLines.length - 1]!;
      const dy = ln.y0 - prev.y1;

      // Decide whether `ln` starts a new paragraph block
      let startNew: boolean;

      if (curKind === "equation") {
        // Coalesce consecutive display-equation lines & same-baseline equation tags `(7)` into ONE equation block!
        const sameEqGroup =
          (lineIsEquation || EQUATION_TAG_ONLY_RE.test(ln.text) || (ln.charCount <= 6 && /[∥|)\]}^_\d]/.test(ln.text))) &&
          dy <= Math.max(typicalLineGap * 2.2, bodyFontSize * 1.45);
        startNew = !sameEqGroup;
      } else if (lineIsEquation) {
        // If `ln` is ONLY a right-aligned equation tag `(7)` on the same Y as a short formula line, attach!
        if (
          EQUATION_TAG_ONLY_RE.test(ln.text) &&
          Math.abs((ln.y0 + ln.y1) * 0.5 - (prev.y0 + prev.y1) * 0.5) <= bodyFontSize * 1.1 &&
          prev.wordCount <= 10
        ) {
          curKind = "equation";
          startNew = false;
        } else {
          startNew = true;
        }
      } else if (curKind === "heading") {
        // Merge wrapped 2-line heading ONLY if identical heading style & tight gap
        const sameHeadingStyle =
          lineIsHeading &&
          !NUMBERED_HEADING_RE.test(ln.text) &&
          Math.abs(ln.fontSize - prev.fontSize) <= bodyFontSize * 0.10 &&
          dy <= Math.max(typicalLineGap * 1.5, prev.fontSize * 0.65);
        startNew = !sameHeadingStyle;
      } else if (lineIsHeading || lineIsListStart) {
        startNew = true;
      } else {
        // Both `prev` and `ln` are body/list continuation lines: check EXACT typographic paragraph cues!
        const verticalGapBreak = dy > Math.max(typicalLineGap * 1.58, bodyFontSize * 0.62);
        const fontSizeBreak = Math.abs(ln.fontSize - prev.fontSize) > bodyFontSize * 0.16;

        // 1. Aspect-ratio-exact first-line indentation (`\parindent` in ACM/IEEE/NeurIPS/Springer!)
        // In a bullet list (`curKind === "list_item"`), wrapped lines are hanging-indented cleanly
        // relative to the bullet glyph — do NOT break hanging-indented bullet continuations!
        const firstLineIndentBreak =
          curKind === "paragraph" &&
          lineIsIndented &&
          ln.x0 - prev.x0 >= Math.max(bodyEmX * 0.38, 0.0055);

        // 2. Exact typographic trailing-space proof:
        //    If `prev` ends with sentence punctuation AND the trailing empty space on `prev` is
        //    strictly wider than the estimated width of `ln`'s first word + safety margin,
        //    TeX/Word mathematically forced a hard paragraph break rather than wrapping a long word!
        const prevEndedSentence = /[.!?。！？"”’)\]]$/.test(prev.text);
        const firstNextWord = ln.text.split(/\s+/)[0] ?? "";
        const estFirstWordW = Math.min(margin.width * 0.45, (firstNextWord.length + 1.5) * bodyEmX * 0.52);
        const trailingSpace = margin.right - prev.x1;
        const shortLineBreak =
          prevEndedSentence &&
          !/^[a-z]/.test(ln.text) &&
          trailingSpace >= Math.max(0.06, margin.width * 0.16) &&
          trailingSpace > estFirstWordW + Math.max(0.026, bodyEmX * 2.0);

        // 3. Bold/distinct run-in paragraph lead-in (e.g. `Convolution configurations.`,
        //    `Imbalance problem in parameter sharing.`, `Assumption 1 (L-smoothness).`)
        const startsWithBoldRunIn =
          curKind === "paragraph" &&
          prevEndedSentence &&
          (RUN_IN_THEOREM_RE.test(ln.text) ||
            (Boolean(bodyFontName) &&
              Boolean(ln.firstFontName) &&
              ln.firstFontName !== bodyFontName &&
              ln.dominantFontName === bodyFontName &&
              /^[A-Z]/.test(ln.text) &&
              ln.x0 <= margin.left + 0.025));

        // 4. Leaving a hanging-indented bullet back to flush-left non-bullet prose
        const exitedBulletList =
          curKind === "list_item" &&
          prevEndedSentence &&
          ln.x0 <= margin.left + 0.008 &&
          curLines[0]!.x0 + 0.006 < prev.x0 &&
          dy > typicalLineGap * 1.15;

        // 5. Footnote item boundary (`1...`, `2...`, `3...` at page bottom)
        const footnoteBoundary =
          stream.slot === "footnote" &&
          prevEndedSentence &&
          /^(?:[1-9]\s*[A-Z]|[*†‡§]\s*[A-Z])/.test(ln.text);

        startNew =
          verticalGapBreak ||
          fontSizeBreak ||
          firstLineIndentBreak ||
          shortLineBreak ||
          startsWithBoldRunIn ||
          exitedBulletList ||
          footnoteBoundary;
      }

      if (startNew) {
        flushCurrent();
        curKind = lineKind;
        curLines = [ln];
        curFirstLineIndented = lineIsIndented;
      } else {
        curLines.push(ln);
      }
    }

    flushCurrent();
  }

  // 9b. Cross-Column Incomplete-Sentence Paragraph Stitching:
  // When the last block of `left` ends mid-sentence (e.g. `...but also`, `...propose a novel`,
  // `...Specifically,`, `...deploy-`) and the first block of `right` continues without indent
  // (e.g. `preserve its crucial information...`, `convolutional compression...`, `ment on...`),
  // stitch them seamlessly into ONE complete paragraph!
  if (isTwoColumn) {
    let lastLeftIdx = -1;
    let firstRightIdx = -1;
    for (let i = 0; i < draftBlocks.length; i += 1) {
      if (draftBlocks[i]!.slot === "left") lastLeftIdx = i;
      if (draftBlocks[i]!.slot === "right" && firstRightIdx < 0) firstRightIdx = i;
    }
    if (lastLeftIdx >= 0 && firstRightIdx > lastLeftIdx) {
      // Only stitch if no mid-full caption/body intervenes between left and right
      const hasInterveningMid = draftBlocks
        .slice(lastLeftIdx + 1, firstRightIdx)
        .some((b) => b.slot === "mid_full");
      const leftBlk = draftBlocks[lastLeftIdx]!;
      const rightBlk = draftBlocks[firstRightIdx]!;
      const leftEndsIncomplete =
        !/[.!?。！？:…]$/.test(leftBlk.text) || /[-,]$/.test(leftBlk.text);
      const rightStartsLowercase = /^[a-z]/.test(rightBlk.text);
      const rightContinues =
        rightBlk.kind === "paragraph" &&
        (rightStartsLowercase ||
          (!rightBlk.firstLineIndented && /[-,]$/.test(leftBlk.text)));
      if (
        !hasInterveningMid &&
        (leftBlk.kind === "paragraph" || leftBlk.kind === "list_item") &&
        leftEndsIncomplete &&
        rightContinues
      ) {
        leftBlk.text = appendLineWithSmartHyphen(leftBlk.text, rightBlk.text)
          .replace(/\s+/g, " ")
          .trim();
        draftBlocks.splice(firstRightIdx, 1);
      }
    }
  }

  // 10. Emit Final Aligned Paragraph Blocks
  const results: SegmentedLayoutParagraph[] = [];
  for (const blk of draftBlocks) {
    if (results.length >= maxParagraphs) break;
    const pieces = blk.kind === "paragraph" ? splitOversizedParagraph(blk.text) : [blk.text];
    for (const piece of pieces) {
      if (results.length >= maxParagraphs) break;
      const idx = results.length;
      const hasMath = MATH_SIGNAL_RE.test(piece) || DISPLAY_EQUATION_MARKERS_RE.test(piece);
      results.push({
        id: `p${pageNumber}-b${idx}`,
        index: idx,
        kind: blk.kind,
        text: piece,
        anchorSnippet: buildAnchorSnippet(piece),
        hasMath,
        skipTranslation: blk.kind === "equation",
      });
    }
  }

  return { paragraphs: results, droppedGarbledLines };
}
