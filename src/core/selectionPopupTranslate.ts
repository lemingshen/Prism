/**
 * Pure TypeScript helpers for Zotero Reader Selection Popup Auto-Translation
 * (inspired by "Translation for Zotero" / zotero-pdf-translate).
 *
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

export const MAX_POPUP_SELECTION_CHARS = 3_000;

export interface CleanedSelectionResult {
  text: string;
  truncated: boolean;
  skippable: boolean;
}

const PURE_NON_LINGUISTIC_RE = /^[\s\d.,;:!?()[\]{}<>+\-–—=_/*\\|"'`~@#$%^&€£¥°%·•…]+$/;

/**
 * Cleans raw PDF/EPUB Reader text selection before sending to a translation engine:
 * - Rejoins academic PDF soft-hyphenation wraps (`optimiza-\ntion` -> `optimization`)
 * - Preserves intentional paragraph breaks (`\n\n`) while collapsing single mid-line wraps
 * - Marks empty or purely numeric/punctuation/citation-bracket selections (`[12]`, `2024.`) as skippable
 * - Caps excessively long selections cleanly at a word boundary for responsive popup display
 */
export function cleanSelectionForPopupTranslation(
  rawText: string | null | undefined,
  maxChars = MAX_POPUP_SELECTION_CHARS,
): CleanedSelectionResult {
  if (typeof rawText !== "string") {
    return { text: "", truncated: false, skippable: true };
  }

  // Normalize line endings and soft-hyphen characters
  let cleaned = rawText.replace(/\r\n?/g, "\n").replace(/\u00ad/g, "");

  // Rejoin PDF soft-hyphen wraps across line breaks (keep compound hyphens when followed by uppercase or digits)
  cleaned = cleaned.replace(/([A-Za-z])-\s*\n\s*([a-z])/g, "$1$2");

  // Preserve paragraph breaks while collapsing single visual line breaks inside a paragraph
  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((para) =>
      para
        .replace(/\n+/g, " ")
        .replace(/[ \t]{2,}/g, " ")
        .trim(),
    )
    .filter(Boolean);

  cleaned = paragraphs.join("\n\n").trim();

  if (!cleaned || PURE_NON_LINGUISTIC_RE.test(cleaned)) {
    return { text: cleaned, truncated: false, skippable: true };
  }

  // Skip single ASCII letter selections (e.g. accidental drag on "a" or "x"),
  // while still allowing single CJK / Kana / Hangul characters and 2+ char words.
  const nonWs = cleaned.replace(/\s+/g, "");
  if (nonWs.length === 1 && /^[\x20-\x7e]$/.test(nonWs)) {
    return { text: cleaned, truncated: false, skippable: true };
  }

  const limit = Math.max(120, Math.floor(maxChars));
  if (cleaned.length <= limit) {
    return { text: cleaned, truncated: false, skippable: false };
  }

  let cut = cleaned.slice(0, limit);
  const lastSpace = cut.lastIndexOf(" ");
  if (lastSpace > limit * 0.75) {
    cut = cut.slice(0, lastSpace);
  }
  return {
    text: cut.trimEnd(),
    truncated: true,
    skippable: false,
  };
}

/**
 * Computes a deterministic cache key for an inline Reader popup translation.
 */
export function buildPopupTranslationCacheKey(
  textHash: string,
  targetLangCode: string,
  engineId: string,
): string {
  return `${engineId.trim().toLowerCase()}|${targetLangCode.trim().toLowerCase()}|${textHash}`;
}

/**
 * Merges a translated passage into an existing Zotero PDF highlight comment cleanly
 * without duplicating the same translation if clicked repeatedly.
 */
export function mergeTranslationIntoAnnotationComment(
  existingComment: string | null | undefined,
  translatedText: string,
): { nextComment: string; changed: boolean } {
  const cleanTrans = translatedText.replace(/\r\n?/g, "\n").trim();
  const cleanExisting = (existingComment ?? "").replace(/\r\n?/g, "\n").trim();
  if (!cleanTrans) {
    return { nextComment: cleanExisting, changed: false };
  }
  if (!cleanExisting) {
    return { nextComment: cleanTrans, changed: true };
  }
  if (cleanExisting === cleanTrans || cleanExisting.includes(cleanTrans)) {
    return { nextComment: cleanExisting, changed: false };
  }
  return {
    nextComment: `${cleanExisting}\n\n${cleanTrans}`,
    changed: true,
  };
}

export interface PaperContextForPopupTranslation {
  title?: string;
  authors?: string;
  year?: string;
  abstract?: string;
  pageNumber?: number | null;
  surroundingPageText?: string;
}

/**
 * Extracts a focused excerpt from a PDF page centered around `selectedText` so
 * context-aware AI popup translation gets nearby terminology and phrasing without
 * bloating prompt tokens.
 */
export function extractSurroundingExcerpt(
  pageText: string | null | undefined,
  selectedText: string,
  maxChars = 1_800,
): string {
  const normalizedPage = (pageText ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!normalizedPage) return "";
  if (normalizedPage.length <= maxChars) return normalizedPage;

  const probe = selectedText
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64)
    .toLowerCase();
  const lowerPage = normalizedPage.toLowerCase();
  let hitIdx = probe.length >= 8 ? lowerPage.indexOf(probe) : -1;
  if (hitIdx < 0 && probe.length >= 16) {
    // Fallback to a shorter middle anchor in case line breaks differed slightly
    hitIdx = lowerPage.indexOf(probe.slice(0, 24));
  }

  if (hitIdx < 0) {
    return `${normalizedPage.slice(0, maxChars).trimEnd()}…`;
  }

  const half = Math.floor(maxChars / 2);
  let start = Math.max(0, hitIdx - half);
  const end = Math.min(normalizedPage.length, start + maxChars);
  if (end - start < maxChars && start > 0) {
    start = Math.max(0, end - maxChars);
  }
  const slice = normalizedPage.slice(start, end).trim();
  return `${start > 0 ? "…" : ""}${slice}${end < normalizedPage.length ? "…" : ""}`;
}

/**
 * Builds strict translation-only system & user messages for in-popup AI-enhanced
 * translation grounded in the active paper's metadata and surrounding page text.
 */
export function buildContextAwareAiTranslationMessages(params: {
  selectedText: string;
  targetLangLabel: string;
  paperContext?: PaperContextForPopupTranslation;
}): { systemPrompt: string; userPrompt: string } {
  const { selectedText, targetLangLabel, paperContext } = params;
  const systemPrompt = [
    `You are an expert academic translator. Translate ONLY the excerpt inside <selected_text> into ${targetLangLabel}.`,
    `Use <paper_context> solely to disambiguate domain terminology, acronyms, mathematical notation, and rhetorical tone.`,
    `Strict rules:`,
    `1. Output ONLY the translated text of <selected_text>.`,
    `2. Do NOT include any preamble, explanations, footnotes, bullet commentary, labels, XML tags, or surrounding quotation marks/code fences.`,
    `3. Do NOT translate or repeat surrounding sentences from <paper_context>.`,
    `4. Preserve inline/display LaTeX math ($...$, $$...$$), code identifiers, numbers, and citation markers ([1], (Author, 2024)) faithfully.`,
  ].join("\n");

  const ctxLines: string[] = [];
  const title = paperContext?.title?.trim();
  const authors = paperContext?.authors?.trim();
  const year = paperContext?.year?.trim();
  const abstract = paperContext?.abstract?.replace(/\s+/g, " ").trim();
  const excerpt = extractSurroundingExcerpt(paperContext?.surroundingPageText, selectedText, 1_800);

  if (title) ctxLines.push(`Title: ${title}`);
  if (authors || year) {
    ctxLines.push(`Citation: ${[authors, year].filter(Boolean).join(" ")}`);
  }
  if (abstract) {
    ctxLines.push(
      `Abstract: ${abstract.length > 900 ? `${abstract.slice(0, 900).trimEnd()}…` : abstract}`,
    );
  }
  if (excerpt) {
    const pageTag =
      typeof paperContext?.pageNumber === "number" && paperContext.pageNumber > 0
        ? ` (Page ${paperContext.pageNumber})`
        : "";
    ctxLines.push(`Surrounding excerpt${pageTag}:\n${excerpt}`);
  }

  const userParts: string[] = [];
  if (ctxLines.length > 0) {
    userParts.push(`<paper_context>\n${ctxLines.join("\n")}\n</paper_context>`);
  }
  userParts.push(`<selected_text>\n${selectedText.trim()}\n</selected_text>`);

  return {
    systemPrompt,
    userPrompt: userParts.join("\n\n"),
  };
}

/**
 * Gently strips accidental outer code fences or XML wrapper tags emitted by smaller LLMs
 * while preserving genuine translated prose intact.
 */
export function sanitizeAiTranslationOutput(raw: string): string {
  let out = raw.replace(/\r\n?/g, "\n").trim();
  if (!out) return "";

  // Strip accidental single fenced wrapper (```...```)
  const fenceMatch = /^```[a-zA-Z0-9_-]*\n([\s\S]*?)\n```$/.exec(out);
  if (fenceMatch && fenceMatch[1]) {
    out = fenceMatch[1].trim();
  }

  // Strip accidental <translation>...</translation> or <selected_text>...</selected_text> wrapper
  const xmlMatch = /^<(?:translation|selected_text|output)>\s*([\s\S]*?)\s*<\/(?:translation|selected_text|output)>$/i.exec(
    out,
  );
  if (xmlMatch && xmlMatch[1]) {
    out = xmlMatch[1].trim();
  }

  return out;
}
