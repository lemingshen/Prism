/**
 * Pure TypeScript Core Engine for Epic 37 — Page-Synced Bilingual PDF Reading Companion
 * (`/bilingual-read`: `FR-37.1`, `FR-37.2`, `FR-37.3`).
 *
 * Designed specifically for **dedicated non-AI Translation APIs** (Google Translate, Microsoft
 * Bing Translator, MyMemory, DeepL, Azure Translator, Google Cloud Translate, and local/self-hosted
 * LibreTranslate — with optional local loopback LLM fallback ONLY on privacy-protected PDFs):
 *
 * 1. Academic PDF paragraph segmentation (`segmentPdfPageIntoParagraphs`): strips running headers,
 *    page numbers, and arXiv margin stamps, rejoins soft line-wraps & hyphenations, classifies
 *    headings / captions / list items / display equations / paragraphs, and preserves exact
 *    `anchorSnippet` excerpts for Zotero Reader click-to-jump highlighting.
 * 2. Math, LaTeX, code & citation shielding (`protectMathAndCodeTokens` / `restoreMathAndCodeTokens`):
 *    shields inline/display formulas, bare LaTeX commands, code spans, URLs, and citation markers
 *    with resilient `ZXM<n>XZ` sentinels before sending prose to Google/Bing/DeepL/LibreTranslate,
 *    then restores exact KaTeX-ready math after translation.
 * 3. Engine-specific language mapping & batched payload packing/splitting across Google GTX,
 *    Bing/Microsoft v3, DeepL v2, MyMemory, Google Cloud v2, and LibreTranslate.
 * 4. Deterministic FNV-1a text hashing, cache key generation & JSON cache serialization
 *    (`<ZoteroProfile>/prism-cache/translations/<attachmentKey>.json`).
 * 5. Fail-closed Privacy Guardrail policy (`resolveBilingualPrivacyPolicy`, `FR-37.3`): blocks
 *    all cloud translation APIs on protected PDFs and routes strictly to local loopback
 *    LibreTranslate or a configured local LLM.
 * 6. 100% offline Bilingual Side-by-Side Markdown & Standalone HTML exporters.
 */

import {
  HEADER_FOOTER_CHROME_PATTERNS,
  isGarbledPdfText,
  looksLikeAuthorRunningHeader,
} from "./bilingualLayout";
import { isLocalEndpointUrl } from "./privacyGuard";
import type {
  BilingualConfiguredEngineId,
  BilingualPageTranslation,
  BilingualParagraphKind,
  BilingualParagraphPair,
  BilingualReaderConfig,
  BilingualTranslationEngineId,
  ResearchPersonaConfig,
} from "./types";

// ── 1. Defaults & Engine Metadata ────────────────────────────────────────────

export const DEFAULT_BILINGUAL_READER_CONFIG: Readonly<BilingualReaderConfig> = {
  engine: "google",
  autoTranslate: true,
  prefetchNextPage: true,
  viewMode: "bilingual",
  libreTranslateUrl: "http://localhost:5000",
  azureRegion: "",
  selectionPopupAutoTranslate: true,
  annotationPopupAutoTranslate: false,
};

const VALID_CONFIGURED_ENGINES = new Set<BilingualConfiguredEngineId>([
  "google",
  "bing",
  "mymemory",
  "deepl",
  "microsoft_byok",
  "google_byok",
  "libretranslate",
]);

export interface BilingualEngineMeta {
  id: BilingualTranslationEngineId;
  label: string;
  shortLabel: string;
  requiresKey: boolean;
  isFreeZeroKey: boolean;
  supportsArrayBatch: boolean;
  maxBatchChars: number;
}

export const BILINGUAL_ENGINE_CATALOG: ReadonlyArray<BilingualEngineMeta> = [
  {
    id: "google",
    label: "Google Translate (Free)",
    shortLabel: "Google",
    requiresKey: false,
    isFreeZeroKey: true,
    supportsArrayBatch: false,
    maxBatchChars: 3400,
  },
  {
    id: "bing",
    label: "Bing Translator (Free)",
    shortLabel: "Bing",
    requiresKey: false,
    isFreeZeroKey: true,
    supportsArrayBatch: false,
    maxBatchChars: 920,
  },
  {
    id: "mymemory",
    label: "MyMemory Translate (Free)",
    shortLabel: "MyMemory",
    requiresKey: false,
    isFreeZeroKey: true,
    supportsArrayBatch: false,
    maxBatchChars: 450,
  },
  {
    id: "deepl",
    label: "DeepL API (BYOK)",
    shortLabel: "DeepL",
    requiresKey: true,
    isFreeZeroKey: false,
    supportsArrayBatch: true,
    maxBatchChars: 6000,
  },
  {
    id: "microsoft_byok",
    label: "Azure / Bing API (BYOK)",
    shortLabel: "Azure",
    requiresKey: true,
    isFreeZeroKey: false,
    supportsArrayBatch: true,
    maxBatchChars: 5000,
  },
  {
    id: "google_byok",
    label: "Google Cloud Translate (BYOK)",
    shortLabel: "Google API",
    requiresKey: true,
    isFreeZeroKey: false,
    supportsArrayBatch: true,
    maxBatchChars: 5000,
  },
  {
    id: "libretranslate",
    label: "LibreTranslate (Local / Self-Hosted)",
    shortLabel: "LibreTranslate",
    requiresKey: false,
    isFreeZeroKey: false,
    supportsArrayBatch: false,
    maxBatchChars: 3000,
  },
];

export function getBilingualEngineMeta(id: BilingualTranslationEngineId): BilingualEngineMeta {
  if (id === "local_llm") {
    return {
      id: "local_llm",
      label: "Local LLM (Private)",
      shortLabel: "Local LLM",
      requiresKey: false,
      isFreeZeroKey: false,
      supportsArrayBatch: false,
      maxBatchChars: 3200,
    };
  }
  return (
    BILINGUAL_ENGINE_CATALOG.find((e) => e.id === id) ?? BILINGUAL_ENGINE_CATALOG[0]!
  );
}

export function sanitizeBilingualReaderConfig(raw: unknown): BilingualReaderConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_BILINGUAL_READER_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const engine = VALID_CONFIGURED_ENGINES.has(obj.engine as BilingualConfiguredEngineId)
    ? (obj.engine as BilingualConfiguredEngineId)
    : DEFAULT_BILINGUAL_READER_CONFIG.engine;
  const viewMode =
    obj.viewMode === "translation_only" || obj.viewMode === "bilingual"
      ? obj.viewMode
      : DEFAULT_BILINGUAL_READER_CONFIG.viewMode;
  const libreTranslateUrl =
    typeof obj.libreTranslateUrl === "string" && obj.libreTranslateUrl.trim()
      ? obj.libreTranslateUrl.trim().replace(/\/+$/, "").slice(0, 240)
      : DEFAULT_BILINGUAL_READER_CONFIG.libreTranslateUrl;
  const azureRegion =
    typeof obj.azureRegion === "string"
      ? obj.azureRegion.trim().replace(/[^a-zA-Z0-9-]/g, "").slice(0, 48)
      : "";
  const targetLang =
    typeof obj.targetLang === "string" && /^[a-zA-Z]{2,3}(?:-[a-zA-Z]{2,4})?$/.test(obj.targetLang.trim())
      ? obj.targetLang.trim()
      : "";
  return {
    engine,
    autoTranslate: obj.autoTranslate !== false,
    prefetchNextPage: obj.prefetchNextPage !== false,
    viewMode,
    libreTranslateUrl,
    azureRegion,
    selectionPopupAutoTranslate: obj.selectionPopupAutoTranslate !== false,
    annotationPopupAutoTranslate: Boolean(obj.annotationPopupAutoTranslate),
    ...(targetLang ? { targetLang } : {}),
  };
}

export function parseBilingualReaderConfigPref(raw: string | undefined): BilingualReaderConfig {
  if (!raw || !raw.trim()) return { ...DEFAULT_BILINGUAL_READER_CONFIG };
  try {
    return sanitizeBilingualReaderConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_BILINGUAL_READER_CONFIG };
  }
}

// ── 2. Target Language Resolution Across All Translation Engines ─────────────

export interface BilingualTargetLanguageOption {
  code: string;
  label: string;
  shortLabel: string;
  google: string;
  bing: string;
  deepl: string;
  mymemory: string;
  libretranslate: string;
}

export const BILINGUAL_TARGET_LANGUAGES: ReadonlyArray<BilingualTargetLanguageOption> = [
  {
    code: "zh-CN",
    label: "简体中文 (Simplified Chinese)",
    shortLabel: "简体中文",
    google: "zh-CN",
    bing: "zh-Hans",
    deepl: "ZH-HANS",
    mymemory: "zh-CN",
    libretranslate: "zh",
  },
  {
    code: "zh-TW",
    label: "繁體中文 (Traditional Chinese)",
    shortLabel: "繁體中文",
    google: "zh-TW",
    bing: "zh-Hant",
    deepl: "ZH-HANT",
    mymemory: "zh-TW",
    libretranslate: "zt",
  },
  {
    code: "ja",
    label: "日本語 (Japanese)",
    shortLabel: "日本語",
    google: "ja",
    bing: "ja",
    deepl: "JA",
    mymemory: "ja-JP",
    libretranslate: "ja",
  },
  {
    code: "ko",
    label: "한국어 (Korean)",
    shortLabel: "한국어",
    google: "ko",
    bing: "ko",
    deepl: "KO",
    mymemory: "ko-KR",
    libretranslate: "ko",
  },
  {
    code: "en",
    label: "English",
    shortLabel: "English",
    google: "en",
    bing: "en",
    deepl: "EN-US",
    mymemory: "en-US",
    libretranslate: "en",
  },
  {
    code: "de",
    label: "Deutsch (German)",
    shortLabel: "Deutsch",
    google: "de",
    bing: "de",
    deepl: "DE",
    mymemory: "de-DE",
    libretranslate: "de",
  },
  {
    code: "fr",
    label: "Français (French)",
    shortLabel: "Français",
    google: "fr",
    bing: "fr",
    deepl: "FR",
    mymemory: "fr-FR",
    libretranslate: "fr",
  },
  {
    code: "es",
    label: "Español (Spanish)",
    shortLabel: "Español",
    google: "es",
    bing: "es",
    deepl: "ES",
    mymemory: "es-ES",
    libretranslate: "es",
  },
  {
    code: "pt",
    label: "Português (Portuguese)",
    shortLabel: "Português",
    google: "pt",
    bing: "pt",
    deepl: "PT-BR",
    mymemory: "pt-BR",
    libretranslate: "pt",
  },
  {
    code: "it",
    label: "Italiano (Italian)",
    shortLabel: "Italiano",
    google: "it",
    bing: "it",
    deepl: "IT",
    mymemory: "it-IT",
    libretranslate: "it",
  },
  {
    code: "ru",
    label: "Русский (Russian)",
    shortLabel: "Русский",
    google: "ru",
    bing: "ru",
    deepl: "RU",
    mymemory: "ru-RU",
    libretranslate: "ru",
  },
  {
    code: "ar",
    label: "العربية (Arabic)",
    shortLabel: "العربية",
    google: "ar",
    bing: "ar",
    deepl: "AR",
    mymemory: "ar-SA",
    libretranslate: "ar",
  },
];

const FREEFORM_LANGUAGE_ALIASES: Record<string, string> = {
  "zh-cn": "zh-CN",
  "zh-hans": "zh-CN",
  "zh_cn": "zh-CN",
  chinese: "zh-CN",
  "simplified chinese": "zh-CN",
  简体中文: "zh-CN",
  中文: "zh-CN",
  "zh-tw": "zh-TW",
  "zh-hk": "zh-TW",
  "zh-hant": "zh-TW",
  "traditional chinese": "zh-TW",
  繁體中文: "zh-TW",
  繁体中文: "zh-TW",
  ja: "ja",
  "ja-jp": "ja",
  japanese: "ja",
  日本語: "ja",
  日语: "ja",
  ko: "ko",
  "ko-kr": "ko",
  korean: "ko",
  한국어: "ko",
  韩语: "ko",
  en: "en",
  "en-us": "en",
  "en-gb": "en",
  english: "en",
  de: "de",
  "de-de": "de",
  german: "de",
  deutsch: "de",
  fr: "fr",
  "fr-fr": "fr",
  french: "fr",
  français: "fr",
  es: "es",
  "es-es": "es",
  spanish: "es",
  español: "es",
  pt: "pt",
  "pt-br": "pt",
  portuguese: "pt",
  it: "it",
  italian: "it",
  ru: "ru",
  russian: "ru",
  ar: "ar",
  arabic: "ar",
};

/**
 * Resolves the canonical Bilingual target language strictly respecting:
 * 1. Explicit toolbar/command override (`explicitTargetLang`)
 * 2. Independent `persona.translationLanguage` / `customTranslationLanguage` (never coupled to chat `responseLanguage`)
 * 3. Active UI locale (`uiLocale`)
 * 4. Default Simplified Chinese fallback
 */
export function resolveBilingualTargetLanguage(input: {
  explicitTargetLang?: string | null;
  persona?: Pick<
    ResearchPersonaConfig,
    "translationLanguage" | "customTranslationLanguage"
  > | null;
  uiLocale?: string | null;
}): BilingualTargetLanguageOption {
  const tryMatch = (raw: string | null | undefined): BilingualTargetLanguageOption | null => {
    const clean = (raw ?? "").trim();
    if (!clean || clean.toLowerCase() === "auto") return null;
    const lower = clean.toLowerCase();
    const mapped = FREEFORM_LANGUAGE_ALIASES[lower];
    if (mapped) {
      const exact = BILINGUAL_TARGET_LANGUAGES.find((l) => l.code === mapped);
      if (exact) return exact;
    }
    const direct = BILINGUAL_TARGET_LANGUAGES.find(
      (l) => l.code.toLowerCase() === lower || l.label.toLowerCase().includes(lower),
    );
    if (direct) return direct;
    // Allow custom BCP-47 language codes like "nl", "vi", "pl", "tr", "uk"
    if (/^[a-z]{2,3}(?:-[a-zA-Z]{2,4})?$/.test(clean)) {
      return {
        code: clean,
        label: clean.toUpperCase(),
        shortLabel: clean.toUpperCase(),
        google: clean,
        bing: clean,
        deepl: clean.toUpperCase().split("-")[0]!,
        mymemory: clean,
        libretranslate: clean.toLowerCase().split("-")[0]!,
      };
    }
    return null;
  };

  if (input.explicitTargetLang) {
    const m = tryMatch(input.explicitTargetLang);
    if (m) return m;
  }

  if (input.persona) {
    const tLang = input.persona.translationLanguage;
    if (tLang === "custom") {
      const m = tryMatch(input.persona.customTranslationLanguage);
      if (m) return m;
    } else if (tLang && tLang !== "auto") {
      const m = tryMatch(tLang);
      if (m) return m;
    }
  }

  if (input.uiLocale) {
    const m = tryMatch(input.uiLocale);
    if (m) return m;
  }

  return BILINGUAL_TARGET_LANGUAGES[0]!; // Default Simplified Chinese if nothing set
}

export function getEngineLangCode(
  lang: BilingualTargetLanguageOption,
  engine: BilingualTranslationEngineId,
): string {
  switch (engine) {
    case "bing":
    case "microsoft_byok":
      return lang.bing;
    case "deepl":
      return lang.deepl;
    case "mymemory":
      return lang.mymemory;
    case "libretranslate":
      return lang.libretranslate;
    default:
      return lang.google;
  }
}

// ── 3. Academic PDF Paragraph Segmentation (FR-37.1) ─────────────────────────

export interface SegmentedPdfParagraph {
  id: string;
  index: number;
  kind: BilingualParagraphKind;
  text: string;
  anchorSnippet: string;
  hasMath: boolean;
  skipTranslation: boolean;
}

const RUNNING_NOISE_PATTERNS: RegExp[] = [
  ...HEADER_FOOTER_CHROME_PATTERNS,
  /^\s*\d{1,4}\s*\/\s*\d{1,4}\s*$/,
  /^\s*(?:page|p\.?|pp\.?)\s*\d{1,4}(?:\s*(?:\/|of)\s*\d{1,4})?\s*$/i,
  /^received\s+\d|accepted\s+\d/i,
];

const HEADING_EXACT_RE =
  /^(?:abstract|introduction|background|preliminaries|related\s+work|methodology|methods?|approach|experiments?|experimental\s+setup|results?|evaluation|discussion|ablation(?:\s+study)?|limitations?|broader\s+impact|conclusion(?:s)?|acknowledg(?:e)?ments?|references|appendix(?:\s+[A-Z0-9]+)?|ethics\s+statement|reproducibility\s+statement)\.?$/i;

const NUMBERED_HEADING_RE =
  /^(?:(?:\d+(?:\.\d+){0,3}|[A-Z](?:\.\d+){1,2})\.?)\s+[A-Z][^\n]{2,88}$/;

const CAPTION_RE =
  /^(?:fig(?:ure)?\.?|table|tab\.?|algorithm|alg\.?|listing|theorem|lemma|proposition|corollary|definition|remark)\s*\d+(?:\.\d+)?\s*[:.—-]/i;

const LIST_ITEM_RE = /^(?:[•◦▪▫–—-]\s+|\(\d{1,2}\)\s+|\d{1,2}\)\s+)/;

const DISPLAY_EQUATION_MARKERS_RE =
  /(?:\$\$[\s\S]+\$\$|\\\[[\s\S]+\\\]|\\begin\{(?:equation|align|gather|multline)\*?\}[\s\S]+\\end\{(?:equation|align|gather|multline)\*?\})/;

const MATH_SIGNAL_RE =
  /(?:\$[^$\n]+\$|\\\([^)\n]+\\\)|\\(?:frac|sum|prod|int|mathbb|mathcal|mathbf|mathrm|text|operatorname|sqrt|alpha|beta|gamma|delta|epsilon|varepsilon|theta|lambda|mu|sigma|omega|phi|psi|pi|tau|rho|nabla|partial|infty|cdot|times|leq|geq|neq|approx|equiv|subset|subseteq|in|notin|forall|exists|arg\s*max|arg\s*min|log|exp|sin|cos)\b|[∑∏∫√∞≈≠≤≥∈∉∀∃∇∂×±→⇒↔↦λθασβγδεμωφψℝℕℤ𝔼])/u;

function isRunningHeaderOrNoise(line: string, lineIdx: number, totalLines: number): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (isGarbledPdfText(trimmed)) {
    return true;
  }
  if (RUNNING_NOISE_PATTERNS.some((re) => re.test(trimmed))) {
    return true;
  }
  // Drop top-edge author-list running header (e.g., `Leming Shen, Qiang Yang, Kaiyan Cui, ...`)
  if (lineIdx <= 2 && looksLikeAuthorRunningHeader(trimmed)) {
    return true;
  }
  // Drop very short ALL-CAPS running header at the very top/bottom edge (unless standard heading)
  if (
    (lineIdx <= 1 || lineIdx >= totalLines - 2) &&
    trimmed.length <= 58 &&
    !HEADING_EXACT_RE.test(trimmed) &&
    !NUMBERED_HEADING_RE.test(trimmed) &&
    /^[A-Z0-9\s:.,–—-]+$/.test(trimmed) &&
    !/[a-z]/.test(trimmed) &&
    trimmed.split(/\s+/).length >= 2
  ) {
    return true;
  }
  return false;
}

function isPureEquationBlock(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (
    (trimmed.startsWith("$$") && trimmed.endsWith("$$")) ||
    (trimmed.startsWith("\\[") && trimmed.endsWith("\\]")) ||
    /^\\begin\{(?:equation|align|gather|multline)\*?\}/.test(trimmed)
  ) {
    return true;
  }
  if (!MATH_SIGNAL_RE.test(trimmed)) return false;
  // Remove inline LaTeX commands & math tokens; if fewer than 4 ordinary words remain, treat as equation
  const stripped = trimmed
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/\(\d+(?:\.\d+)?\)\s*$/, "")
    .replace(/[^a-zA-Z\s]/g, " ")
    .trim();
  const proseWords = stripped.split(/\s+/).filter((w) => w.length >= 3);
  return proseWords.length <= 3 && trimmed.length <= 260;
}

const MARKDOWN_HEADING_RE = /^#{1,6}\s+(.+)$/;

function classifyParagraph(text: string): BilingualParagraphKind {
  const trimmed = text.trim();
  if (isPureEquationBlock(trimmed)) return "equation";
  if (MARKDOWN_HEADING_RE.test(trimmed)) return "heading";
  if (CAPTION_RE.test(trimmed)) return "caption";
  if (
    trimmed.length <= 105 &&
    !trimmed.endsWith(".") &&
    (HEADING_EXACT_RE.test(trimmed) || NUMBERED_HEADING_RE.test(trimmed))
  ) {
    return "heading";
  }
  if (HEADING_EXACT_RE.test(trimmed)) return "heading";
  if (LIST_ITEM_RE.test(trimmed)) return "list_item";
  return "paragraph";
}

function stripLeadingMarkdownHeadingHashes(text: string): string {
  const m = text.trim().match(MARKDOWN_HEADING_RE);
  return m ? m[1]!.trim() : text.trim();
}

/**
 * Splits overly dense raw PDF text blocks (> 900 chars without blank lines) at natural sentence
 * boundaries so translated cards stay scannable and fit every MT API's per-segment limits.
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

function buildAnchorSnippet(text: string): string {
  const clean = text
    .replace(/\$\$?([^$]+)\$\$?/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= 130) return clean;
  // Take first complete phrase/sentence up to 130 chars for high-precision 4-pass PDF matching
  const cut = clean.slice(0, 130);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 55 ? cut.slice(0, lastSpace) : cut).trim();
}

function shouldStartNewParagraph(prevLine: string, nextLine: string): boolean {
  const prev = prevLine.trim();
  const next = nextLine.trim();
  if (!prev || !next) return true;
  if (HEADING_EXACT_RE.test(prev) || NUMBERED_HEADING_RE.test(prev) || MARKDOWN_HEADING_RE.test(prev)) return true;
  if (HEADING_EXACT_RE.test(next) || NUMBERED_HEADING_RE.test(next) || MARKDOWN_HEADING_RE.test(next)) return true;
  if (CAPTION_RE.test(next)) return true;
  // Never merge body prose beneath a period-terminated Figure/Table caption!
  if (CAPTION_RE.test(prev) && /[.!?。！？"”)]$/.test(prev)) return true;
  if (LIST_ITEM_RE.test(next)) return true;
  if (DISPLAY_EQUATION_MARKERS_RE.test(prev) || DISPLAY_EQUATION_MARKERS_RE.test(next)) return true;
  if (isPureEquationBlock(prev) || isPureEquationBlock(next)) return true;
  // Short line ending in sentence punctuation followed by capitalized start often marks paragraph boundary
  if (prev.length < 70 && /[.!?。！？:]$/.test(prev) && /^[A-Z0-9“"(\u4e00-\u9fff]/.test(next)) {
    return true;
  }
  return false;
}

function joinWrappedLines(lines: readonly string[]): string {
  let out = "";
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]!.trim();
    if (!raw) continue;
    if (!out) {
      out = raw;
      continue;
    }
    // Rejoin hyphenated PDF line wraps: "optimi-" + "zation" -> "optimization"
    if (/[a-zA-Z]{2,}-$/.test(out) && /^[a-z]/.test(raw)) {
      out = `${out.slice(0, -1)}${raw}`;
    } else if (/[\u4e00-\u9fff\u3040-\u30ff]$/.test(out) && /^[\u4e00-\u9fff\u3040-\u30ff]/.test(raw)) {
      out = `${out}${raw}`;
    } else {
      out = `${out} ${raw}`;
    }
  }
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Segments raw extracted PDF page text into coherent, aligned academic blocks (`FR-37.1`).
 */
export function segmentPdfPageIntoParagraphs(
  rawPageText: string,
  pageNumber: number,
  maxParagraphs = 60,
): SegmentedPdfParagraph[] {
  const normalized = (rawPageText || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u00ad/g, "") // soft hyphen
    .replace(/\u00a0/g, " ");

  const rawLines = normalized.split("\n");
  const filtered: Array<{ text: string; blankBefore: boolean }> = [];
  let sawBlank = false;

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i]!.trim();
    if (!line) {
      sawBlank = true;
      continue;
    }
    if (isRunningHeaderOrNoise(line, i, rawLines.length)) {
      sawBlank = true;
      continue;
    }
    filtered.push({ text: line, blankBefore: sawBlank });
    sawBlank = false;
  }

  const blocks: string[][] = [];
  for (const item of filtered) {
    const currentBlock = blocks[blocks.length - 1];
    if (
      !currentBlock ||
      item.blankBefore ||
      shouldStartNewParagraph(currentBlock[currentBlock.length - 1]!, item.text)
    ) {
      blocks.push([item.text]);
    } else {
      currentBlock.push(item.text);
    }
  }

  const out: SegmentedPdfParagraph[] = [];
  for (const lines of blocks) {
    if (out.length >= maxParagraphs) break;
    const joined = joinWrappedLines(lines);
    if (!joined || joined.length < 2) continue;
    const rawKind = classifyParagraph(joined);
    const cleaned = rawKind === "heading" ? stripLeadingMarkdownHeadingHashes(joined) : joined;
    const segments = rawKind === "paragraph" ? splitOversizedParagraph(cleaned) : [cleaned];
    for (const seg of segments) {
      if (out.length >= maxParagraphs) break;
      const hasMath = MATH_SIGNAL_RE.test(seg) || DISPLAY_EQUATION_MARKERS_RE.test(seg);
      const skipTranslation = rawKind === "equation";
      const idx = out.length;
      out.push({
        id: `p${pageNumber}-b${idx}`,
        index: idx,
        kind: rawKind,
        text: seg,
        anchorSnippet: buildAnchorSnippet(seg),
        hasMath,
        skipTranslation,
      });
    }
  }

  return out;
}

// ── 4. Math, LaTeX, Code & Citation Token Shielding (FR-37.1) ────────────────

export interface ProtectedTokenMap {
  maskedText: string;
  tokens: string[];
}

const TOKEN_SHIELD_PATTERNS: RegExp[] = [
  // Display LaTeX blocks
  /\$\$[\s\S]+?\$\$/g,
  /\\\[[\s\S]+?\\\]/g,
  /\\begin\{(?:equation|align|gather|multline)\*?\}[\s\S]+?\\end\{(?:equation|align|gather|multline)\*?\}/g,
  // Inline LaTeX math
  /\\\([\s\S]+?\\\)/g,
  /(?<!\\)\$(?!\s)([^$\n]{1,180}?)(?<!\s)\$/g,
  // Inline code spans
  /`[^`\n]{1,120}`/g,
  // URLs and DOIs
  /https?:\/\/[^\s<>()]+/gi,
  /\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+/g,
  // Bare LaTeX math commands with optional subscript/superscript/brace args (e.g. \mathbb{R}^{d}, \alpha_t)
  /\\(?:mathbb|mathcal|mathbf|mathrm|text|operatorname|frac|sqrt|hat|tilde|bar|vec)\{[^{}]{1,48}\}(?:[_^](?:\{[^{}]{1,24}\}|[a-zA-Z0-9]))*/g,
  /\\(?:alpha|beta|gamma|delta|epsilon|varepsilon|theta|vartheta|lambda|mu|nu|xi|pi|rho|sigma|tau|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega|sum|prod|int|infty|nabla|partial|leq|geq|neq|approx|equiv|cdot|times|subset|subseteq|forall|exists|in|notin)(?![a-zA-Z])(?:[_^](?:\{[^{}]{1,24}\}|[a-zA-Z0-9]))*/g,
  // Compact numeric citation brackets `[1]`, `[2, 5]`, `[12-15]`
  /\[\d{1,3}(?:\s*[,;–-]\s*\d{1,3})*\]/g,
];

/**
 * Replaces mathematical expressions, LaTeX commands, code spans, URLs, and citation brackets
 * with machine-translator-safe sentinels (`ZXM0XZ`, `ZXM1XZ`, ...) BEFORE calling non-AI
 * translation APIs (Google, Bing, DeepL, MyMemory, LibreTranslate).
 */
export function protectMathAndCodeTokens(text: string): ProtectedTokenMap {
  const tokens: string[] = [];
  let masked = text;

  for (const pattern of TOKEN_SHIELD_PATTERNS) {
    masked = masked.replace(pattern, (match, group1?: string) => {
      // Never double-shield an already inserted sentinel
      if (/^ZXM\d+XZ$/.test(match)) return match;
      // Do not mistake currency pairs like "$5 per GPU and $12" for inline LaTeX math `$...$`
      if (
        match.startsWith("$") &&
        !match.startsWith("$$") &&
        typeof group1 === "string" &&
        /^\d[\d,.]*(?:\s+(?:per|to|for|and|or|in|of|at|from|with|by|million|billion|thousand|USD|EUR|GBP)\b)/i.test(
          group1,
        ) &&
        !/[=+\-*/^_\\<>∑∏∫]/.test(group1)
      ) {
        return match;
      }
      const idx = tokens.length;
      tokens.push(match);
      return `ZXM${idx}XZ`;
    });
  }

  return { maskedText: masked, tokens };
}

function normalizeFullwidthSentinelChars(raw: string): string {
  return raw
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\uFF21-\uFF3A]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\uFF41-\uFF5A]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

/**
 * Restores shielded math, LaTeX, code, URL, and citation tokens cleanly after machine translation.
 * Tolerates case changes, fullwidth CJK digits/letters, or inserted spaces (`zx m ０ xz`) introduced
 * by MT engines, and wraps bare LaTeX macros in `$...$` so offline KaTeX renders them crisply.
 */
export function restoreMathAndCodeTokens(
  translatedText: string,
  tokens: readonly string[],
): string {
  if (tokens.length === 0) return translatedText.trim();
  const normalized = normalizeFullwidthSentinelChars(translatedText);
  const restored = normalized.replace(/Z\s*X\s*M\s*(\d+)\s*X\s*Z/gi, (full, rawIdx) => {
    const idx = Number(rawIdx);
    const original = tokens[idx];
    if (original === undefined) return full;
    // Wrap standalone bare LaTeX commands (starting with \) in `$...$` for crisp offline KaTeX
    if (
      original.startsWith("\\") &&
      !original.startsWith("\\(") &&
      !original.startsWith("\\[") &&
      !original.startsWith("\\begin{")
    ) {
      return `$${original}$`;
    }
    return original;
  });
  return restored.replace(/[ \t]{2,}/g, " ").trim();
}

// ── 5. Batched Translation Chunking & Validation ─────────────────────────────

export interface TranslationBatchChunk {
  paragraphIndices: number[];
  maskedTexts: string[];
  tokenMaps: ProtectedTokenMap[];
  joinedPayload: string;
}

/**
 * Packs translatable paragraphs into engine-sized batches to minimize HTTP requests while
 * skipping pure display equations (`skipTranslation === true`).
 */
export function buildBatchedTranslationChunks(
  paragraphs: readonly SegmentedPdfParagraph[],
  maxBatchChars: number,
): TranslationBatchChunk[] {
  const chunks: TranslationBatchChunk[] = [];
  let curIndices: number[] = [];
  let curMasked: string[] = [];
  let curMaps: ProtectedTokenMap[] = [];
  let curChars = 0;

  const flush = () => {
    if (curIndices.length === 0) return;
    const joinedParts: string[] = [];
    curMasked.forEach((m, i) => {
      if (i > 0) joinedParts.push(`\nZXP${i}XZ\n`);
      joinedParts.push(m);
    });
    chunks.push({
      paragraphIndices: curIndices,
      maskedTexts: curMasked,
      tokenMaps: curMaps,
      joinedPayload: joinedParts.join(""),
    });
    curIndices = [];
    curMasked = [];
    curMaps = [];
    curChars = 0;
  };

  for (const para of paragraphs) {
    if (para.skipTranslation) continue;
    const protectedMap = protectMathAndCodeTokens(para.text);
    const len = protectedMap.maskedText.length + 14;
    if (curIndices.length > 0 && curChars + len > maxBatchChars) {
      flush();
    }
    curIndices.push(para.index);
    curMasked.push(protectedMap.maskedText);
    curMaps.push(protectedMap);
    curChars += len;
  }
  flush();

  return chunks;
}

/**
 * Splits a single-string translated batch back into per-paragraph strings aligned with `expectedCount`.
 * Returns `null` if the MT engine dropped or corrupted paragraph sentinels (signaling individual fallback).
 */
export function splitBatchedTranslationOutput(
  translatedJoined: string,
  expectedCount: number,
): string[] | null {
  if (expectedCount <= 0) return [];
  if (expectedCount === 1) return [translatedJoined.trim()];

  const parts: string[] = [];
  let remaining = normalizeFullwidthSentinelChars(translatedJoined);
  for (let i = 1; i < expectedCount; i += 1) {
    const markerRe = new RegExp(`\\s*Z\\s*X\\s*P\\s*${i}\\s*X\\s*Z\\s*`, "i");
    const match = markerRe.exec(remaining);
    if (!match) {
      return null;
    }
    parts.push(remaining.slice(0, match.index).trim());
    remaining = remaining.slice(match.index + match[0].length);
  }
  parts.push(remaining.trim());
  return parts.length === expectedCount ? parts : null;
}

/**
 * Builds final aligned `(sourceParagraph, translatedParagraph)` pairs with restored KaTeX math.
 * Only wraps pure equations in `$$...$$` when they actually contain LaTeX commands/delimiters,
 * preventing KaTeX parse errors on raw Unicode formulas extracted by PDF.js.
 */
export function assembleAlignedBilingualPairs(
  paragraphs: readonly SegmentedPdfParagraph[],
  translatedByIndex: ReadonlyMap<number, string>,
): BilingualParagraphPair[] {
  return paragraphs.map((p) => {
    if (p.skipTranslation) {
      const hasLatexDelims =
        p.text.startsWith("$$") || p.text.startsWith("\\[") || p.text.startsWith("\\begin{");
      const hasLatexSyntax = hasLatexDelims || /\\[a-zA-Z]{2,}|[_^]\{/.test(p.text);
      const displayMath = hasLatexDelims
        ? p.text
        : hasLatexSyntax
          ? `$$${p.text}$$`
          : p.text;
      return {
        id: p.id,
        index: p.index,
        kind: "equation",
        sourceText: p.text,
        translatedText: displayMath,
        anchorSnippet: p.anchorSnippet,
        hasMath: true,
        untranslated: true,
      };
    }
    const translated = (translatedByIndex.get(p.index) ?? "").trim() || p.text;
    return {
      id: p.id,
      index: p.index,
      kind: p.kind,
      sourceText: p.text,
      translatedText: translated,
      anchorSnippet: p.anchorSnippet,
      hasMath: p.hasMath,
    };
  });
}

/**
 * Splits a single overly long masked paragraph into sentence-aligned chunks <= `maxChars`
 * for engines with strict per-request ceilings (Bing Web `ttranslatev3` <= 1000 chars,
 * MyMemory GET <= 500 chars) without breaking `ZXM<n>XZ` sentinels.
 */
export function splitLongTextForEngine(text: string, maxChars: number): string[] {
  const clean = (text || "").trim();
  if (!clean || clean.length <= maxChars) return clean ? [clean] : [];
  const limit = Math.max(80, maxChars);

  const sentences = clean.split(/(?<=[.!?。！？;；])\s+/);
  const out: string[] = [];
  let buf = "";

  const pushHardSplit = (longSeg: string) => {
    let rest = longSeg.trim();
    while (rest.length > limit) {
      let cut = rest.lastIndexOf(" ", limit);
      if (cut < Math.floor(limit * 0.45)) cut = limit;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
  };

  for (const sent of sentences) {
    const piece = sent.trim();
    if (!piece) continue;
    if (piece.length > limit) {
      if (buf) {
        out.push(buf.trim());
        buf = "";
      }
      pushHardSplit(piece);
      continue;
    }
    const candidate = buf ? `${buf} ${piece}` : piece;
    if (buf && candidate.length > limit) {
      out.push(buf.trim());
      buf = piece;
    } else {
      buf = candidate;
    }
  }
  if (buf.trim()) out.push(buf.trim());
  return out.length > 0 ? out : [clean];
}

// ── 6. Non-AI Translation API Response Parsers ───────────────────────────────

const BCP47_SHORT_LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/;

/**
 * Parses Google Translate GTX JSON response (`[[["translated", "orig", ...], ...], ...]`)
 * as well as the `clients5.google.com/translate_a/t` mirror formats (`["translated"]`
 * or `[["translated", "en"]]`).
 */
export function parseGoogleGtxResponse(rawJson: unknown): string {
  if (!Array.isArray(rawJson) || rawJson.length === 0) return "";
  // Format A: `["translated"]` (single-string clients5 array)
  if (typeof rawJson[0] === "string") {
    if (
      rawJson.length === 2 &&
      typeof rawJson[1] === "string" &&
      BCP47_SHORT_LANG_RE.test(rawJson[1])
    ) {
      return rawJson[0].trim();
    }
    return rawJson.filter((x): x is string => typeof x === "string").join("").trim();
  }
  const sentences = rawJson[0];
  if (!Array.isArray(sentences)) return "";
  // Format B: `[["translated", "en"]]` (clients5 auto-detect tuple `[translatedText, sourceLang]`)
  if (
    sentences.length === 2 &&
    typeof sentences[0] === "string" &&
    typeof sentences[1] === "string" &&
    BCP47_SHORT_LANG_RE.test(sentences[1])
  ) {
    return sentences[0].trim();
  }
  // Format C: standard GTX `[[["seg1", "src1", ...], ["seg2", "src2", ...]], ...]`
  const out: string[] = [];
  for (const seg of sentences) {
    if (Array.isArray(seg) && typeof seg[0] === "string") {
      out.push(seg[0]);
    } else if (typeof seg === "string") {
      out.push(seg);
    }
  }
  return out.join("").trim();
}

export interface BingWebSessionParams {
  ig: string;
  iid: string;
  key: string;
  token: string;
  ttlMs: number;
}

/**
 * Extracts session credentials (`IG`, `IID`, and `params_AbusePreventionHelper` key/token/ttl)
 * from `https://www.bing.com/translator` (or `cn.bing.com/translator`) HTML for free `ttranslatev3`.
 */
export function extractBingWebSessionParams(html: string): BingWebSessionParams | null {
  if (!html) return null;
  const ig = html.match(/IG:"([A-Za-z0-9_-]{8,64})"/)?.[1];
  const iid = html.match(/data-iid="([A-Za-z0-9._-]{4,48})"/)?.[1] || "translator.5028";
  const abuse = html.match(/params_AbusePreventionHelper\s*=\s*\[\s*(\d+)\s*,\s*"([^"]+)"\s*,\s*(\d+)\s*\]/);
  if (!ig || !abuse?.[1] || !abuse[2]) return null;
  const rawTtl = Number(abuse[3]);
  const ttlMs = Number.isFinite(rawTtl) && rawTtl >= 60_000 ? Math.min(rawTtl, 30 * 60 * 1000) : 10 * 60 * 1000;
  return {
    ig,
    iid,
    key: abuse[1],
    token: abuse[2],
    ttlMs,
  };
}

/**
 * Parses Microsoft Bing / Azure Translator v3 JSON array response.
 */
export function parseBingTranslatorResponse(rawJson: unknown): string[] {
  if (!Array.isArray(rawJson)) return [];
  return rawJson.map((entry) => {
    if (!entry || typeof entry !== "object") return "";
    const translations = (entry as { translations?: Array<{ text?: string }> }).translations;
    return typeof translations?.[0]?.text === "string" ? translations[0].text : "";
  });
}

/**
 * Parses DeepL v2 `/v2/translate` JSON response.
 */
export function parseDeepLResponse(rawJson: unknown): string[] {
  if (!rawJson || typeof rawJson !== "object") return [];
  const translations = (rawJson as { translations?: Array<{ text?: string }> }).translations;
  if (!Array.isArray(translations)) return [];
  return translations.map((t) => (typeof t?.text === "string" ? t.text : ""));
}

/**
 * Parses Google Cloud Translation v2 JSON response.
 */
export function parseGoogleCloudV2Response(rawJson: unknown): string[] {
  if (!rawJson || typeof rawJson !== "object") return [];
  const data = (rawJson as { data?: { translations?: Array<{ translatedText?: string }> } }).data;
  const list = data?.translations;
  if (!Array.isArray(list)) return [];
  return list.map((t) => (typeof t?.translatedText === "string" ? t.translatedText : ""));
}

function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * Parses MyMemory REST JSON response while rejecting quota/warning HTTP-200 payloads.
 */
export function parseMyMemoryResponse(rawJson: unknown): string {
  if (!rawJson || typeof rawJson !== "object") return "";
  const obj = rawJson as {
    responseStatus?: number | string;
    responseData?: { translatedText?: string };
  };
  if (obj.responseStatus !== undefined && Number(obj.responseStatus) !== 200) {
    return "";
  }
  const text =
    typeof obj.responseData?.translatedText === "string"
      ? decodeBasicHtmlEntities(obj.responseData.translatedText.trim())
      : "";
  if (
    !text ||
    /^MYMEMORY WARNING:/i.test(text) ||
    /^PLEASE SELECT TWO DISTINCT LANGUAGES/i.test(text) ||
    /^QUERY LENGTH LIMIT EXCEEDED/i.test(text)
  ) {
    return "";
  }
  return text;
}

/**
 * Infers a sensible MyMemory source language pair (`<src>|<target>`) so translating non-English
 * PDFs into English never sends the invalid `en|en-US` pair.
 */
export function detectMyMemorySourceLang(sampleText: string, targetCode: string): string {
  const tgtBase = targetCode.toLowerCase().split("-")[0] ?? "en";
  const hasCjk = /[\u4e00-\u9fff]/.test(sampleText);
  const hasKana = /[\u3040-\u30ff]/.test(sampleText);
  const hasHangul = /[\uac00-\ud7af]/.test(sampleText);
  if (hasKana && tgtBase !== "ja") return "ja-JP";
  if (hasHangul && tgtBase !== "ko") return "ko-KR";
  if (hasCjk && tgtBase !== "zh") return "zh-CN";
  if (tgtBase === "en") return "autodetect";
  return "en-US";
}

/**
 * Parses LibreTranslate `/translate` JSON response.
 */
export function parseLibreTranslateResponse(rawJson: unknown): string {
  if (!rawJson || typeof rawJson !== "object") return "";
  const tt = (rawJson as { translatedText?: string }).translatedText;
  return typeof tt === "string" ? tt.trim() : "";
}

// ── 7. Deterministic Cache Hashing & Serialization (FR-37.2) ─────────────────

export const BILINGUAL_CACHE_SCHEMA_VERSION = 4 as const;

export interface BilingualDiskCacheFile {
  schemaVersion: typeof BILINGUAL_CACHE_SCHEMA_VERSION;
  attachmentKey: string;
  updatedAt: number;
  entries: Record<string, BilingualPageTranslation>;
}

/**
 * Computes a fast, deterministic FNV-1a 32-bit hex hash of normalized PDF page text.
 */
export function computePageTextHash(text: string): string {
  const norm = (text || "").replace(/\s+/g, " ").trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < norm.length; i += 1) {
    hash ^= norm.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function buildBilingualCacheEntryKey(
  pageNumber: number,
  targetLang: string,
  engine: BilingualTranslationEngineId,
  textHash: string,
): string {
  return `p${pageNumber}|${targetLang.toLowerCase()}|${engine}|${textHash}`;
}

export function serializeBilingualCacheFile(cache: BilingualDiskCacheFile): string {
  const sortedEntries: Record<string, BilingualPageTranslation> = {};
  for (const key of Object.keys(cache.entries).sort((a, b) => a.localeCompare(b))) {
    sortedEntries[key] = cache.entries[key]!;
  }
  return JSON.stringify({
    schemaVersion: BILINGUAL_CACHE_SCHEMA_VERSION,
    attachmentKey: cache.attachmentKey,
    updatedAt: cache.updatedAt,
    entries: sortedEntries,
  });
}

export function parseBilingualCacheFile(rawJson: string): BilingualDiskCacheFile | null {
  try {
    const parsed = JSON.parse(rawJson) as BilingualDiskCacheFile;
    if (
      !parsed ||
      parsed.schemaVersion !== BILINGUAL_CACHE_SCHEMA_VERSION ||
      typeof parsed.attachmentKey !== "string" ||
      !parsed.entries ||
      typeof parsed.entries !== "object"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// ── 8. Fail-Closed Privacy Guardrail Resolution (FR-37.3) ────────────────────

export interface BilingualPrivacyPolicyResult {
  allowed: boolean;
  effectiveEngine: BilingualTranslationEngineId;
  routedToLocalLibreTranslate: boolean;
  blockedCloudTranslation: boolean;
  reasons: string[];
}

/**
 * Strictly enforces Local-Only Privacy Guardrails (`FR-37.3`):
 * - If the PDF is protected (or metadata verification failed):
 *   - Cloud translation APIs (Google, Bing, DeepL, MyMemory, Azure, Google Cloud) are BLOCKED.
 *   - A loopback LibreTranslate server (`isLocalEndpointUrl`) IS permitted (100% local non-AI!).
 *   - Explicit `local_llm` override (when user clicks "Translate Locally with Ollama") IS permitted.
 */
export function resolveBilingualPrivacyPolicy(input: {
  requestedEngine: BilingualTranslationEngineId;
  libreTranslateUrl?: string;
  isProtectedPdf: boolean;
  privacyCheckFailed?: boolean;
  protectedReasons?: readonly string[];
}): BilingualPrivacyPolicyResult {
  const mustStayLocal = Boolean(input.isProtectedPdf || input.privacyCheckFailed);
  const reasons = Array.from(
    new Set(
      [
        ...(input.privacyCheckFailed
          ? ["Privacy metadata could not be verified (fail-closed)"]
          : []),
        ...(input.protectedReasons ?? []),
      ].filter(Boolean),
    ),
  );

  if (!mustStayLocal) {
    return {
      allowed: true,
      effectiveEngine: input.requestedEngine,
      routedToLocalLibreTranslate: false,
      blockedCloudTranslation: false,
      reasons: [],
    };
  }

  if (input.requestedEngine === "local_llm") {
    return {
      allowed: true,
      effectiveEngine: "local_llm",
      routedToLocalLibreTranslate: false,
      blockedCloudTranslation: false,
      reasons,
    };
  }

  const hasLocalLibre = Boolean(
    input.libreTranslateUrl && isLocalEndpointUrl(input.libreTranslateUrl),
  );
  if (input.requestedEngine === "libretranslate" && hasLocalLibre) {
    return {
      allowed: true,
      effectiveEngine: "libretranslate",
      routedToLocalLibreTranslate: true,
      blockedCloudTranslation: false,
      reasons,
    };
  }

  return {
    allowed: false,
    effectiveEngine: input.requestedEngine,
    routedToLocalLibreTranslate: false,
    blockedCloudTranslation: true,
    reasons,
  };
}

// ── 9. Offline Bilingual Side-by-Side Exporters (Markdown & Standalone HTML) ─

function escapeHtml(raw: string): string {
  return (raw || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function exportBilingualPagesToMarkdown(
  pages: readonly BilingualPageTranslation[],
  paperTitle?: string,
): string {
  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const title = paperTitle || sorted[0]?.paperTitle || "Bilingual Reading Copy";
  const targetLabel = sorted[0]?.targetLangLabel || sorted[0]?.targetLang || "";
  const engineLabel = sorted[0]?.engineLabel || "";

  const lines: string[] = [
    `# ${title} — Bilingual Reading Copy`,
    "",
    `- **Target Language:** ${targetLabel}`,
    `- **Translation Engine:** ${engineLabel}`,
    `- **Pages Exported:** ${sorted.map((p) => p.pageNumber).join(", ")}`,
    "",
  ];

  for (const page of sorted) {
    lines.push(`---`, "", `## Page ${page.pageNumber}`, "");
    for (const para of page.paragraphs) {
      if (para.kind === "equation") {
        lines.push(para.translatedText, "");
        continue;
      }
      if (para.kind === "heading") {
        lines.push(`### ${para.translatedText}`, `*${para.sourceText}*`, "");
        continue;
      }
      lines.push(`**Original:** ${para.sourceText}`, "", `**Translation:** ${para.translatedText}`, "");
    }
  }

  return lines.join("\n").trim();
}

export function exportBilingualPagesToHtml(
  pages: readonly BilingualPageTranslation[],
  paperTitle?: string,
): string {
  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const title = paperTitle || sorted[0]?.paperTitle || "Bilingual Reading Copy";
  const targetLabel = sorted[0]?.targetLangLabel || sorted[0]?.targetLang || "";
  const engineLabel = sorted[0]?.engineLabel || "";

  const pageSections = sorted
    .map((page) => {
      const rows = page.paragraphs
        .map((para) => {
          if (para.kind === "equation") {
            return `<div class="eq-block"><code>${escapeHtml(para.sourceText)}</code></div>`;
          }
          const cls = para.kind === "heading" ? "pair is-heading" : para.kind === "caption" ? "pair is-caption" : "pair";
          return `<div class="${cls}"><div class="col src">${escapeHtml(para.sourceText)}</div><div class="col tgt">${escapeHtml(para.translatedText)}</div></div>`;
        })
        .join("\n");
      return `<section class="page"><h2>Page ${page.pageNumber}</h2>${rows}</section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)} — Bilingual Reading Copy</title>
<style>
  :root { color-scheme: light dark; --bg: #ffffff; --card: #f8fafc; --text: #0f172a; --muted: #475569; --border: #e2e8f0; --accent: #3b82f6; }
  @media (prefers-color-scheme: dark) { :root { --bg: #111827; --card: #1e293b; --text: #f1f5f9; --muted: #94a3b8; --border: #334155; --accent: #60a5fa; } }
  body { margin: 0; padding: 28px 20px; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.62; }
  main { max-width: 1120px; margin: 0 auto; }
  header { border-bottom: 2px solid var(--border); padding-bottom: 14px; margin-bottom: 24px; }
  h1 { margin: 0 0 6px; font-size: 1.45rem; }
  .meta { color: var(--muted); font-size: 0.88rem; }
  section.page { margin-bottom: 32px; }
  section.page h2 { font-size: 1.05rem; color: var(--accent); border-bottom: 1px solid var(--border); padding-bottom: 6px; margin: 0 0 12px; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; padding: 11px 14px; margin-bottom: 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--card); }
  .pair.is-heading { font-weight: 700; font-size: 1.04rem; }
  .pair.is-caption { font-size: 0.9rem; color: var(--muted); }
  .col.src { color: var(--muted); }
  .eq-block { padding: 10px 14px; margin-bottom: 10px; border: 1px dashed var(--border); border-radius: 8px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; overflow-x: auto; }
  @media (max-width: 720px) { .pair { grid-template-columns: 1fr; gap: 8px; } }
  @media print { .pair { break-inside: avoid; } }
</style>
</head>
<body>
<main>
  <header>
    <h1>${escapeHtml(title)}</h1>
    <div class="meta">Target: ${escapeHtml(targetLabel)} · Engine: ${escapeHtml(engineLabel)} · Pages: ${sorted.map((p) => p.pageNumber).join(", ")}</div>
  </header>
  ${pageSections}
</main>
</body>
</html>`;
}
