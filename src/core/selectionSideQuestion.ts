/**
 * Pure TypeScript core engine for Epic 33: In-Chat Assistant Selection Popover ("Quote" & "Side Question").
 *
 * Responsibilities:
 * - Extract clean plain text / LaTeX from HTML fragments containing rendered KaTeX formulas
 *   (`<annotation encoding="application/x-tex">`) without duplicated MathML noise (`FR-33.1`).
 * - Compute viewport-clamped floating popover coordinates anchored above or below the selection.
 * - Construct removable composer quote attachments & prompt formatting preserving provenance across
 *   Edit & Regenerate (`FR-33.2`).
 * - Assemble bounded, deterministic ephemeral Side Question prompts & promote useful side exchanges
 *   into the main conversation cleanly (`FR-33.3`).
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import type {
  AttachedContextItem,
  AttachedQuoteItem,
  CitationAnchor,
  LlmChatMessage,
  SideQuestionExchangeTurn,
} from "./types";
import { createUuid, estimateTokens } from "./uiHelpers";

export const MAX_SELECTION_EXCERPT_CHARS = 2400;
export const MAX_SIDE_PARENT_CONTEXT_CHARS = 3600;
export const MAX_SIDE_HISTORY_TURNS = 8;

function decodeBasicHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

/**
 * Normalizes extracted selection text while preserving meaningful line breaks (e.g. code blocks
 * or multi-paragraph excerpts) and clamping excessively huge selections to a safe upper bound.
 */
export function normalizeSelectionExcerpt(
  raw: string,
  maxChars = MAX_SELECTION_EXCERPT_CHARS,
): string {
  if (!raw) return "";
  const normalized = raw
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!normalized) return "";
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

const TEX_ANNOTATION_RE =
  /<annotation\b[^>]*encoding\s*=\s*(?:"application\/x-tex"|'application\/x-tex')[^>]*>([\s\S]*?)<\/annotation>/i;

/**
 * Replaces balanced `<span>` / `<div>` elements whose CSS class list satisfies `hasTargetClass`,
 * handling arbitrary nesting (such as KaTeX `.katex` -> `.katex-mathml` + `.katex-html` -> nested spans).
 */
function replaceBalancedElementsByClass(
  html: string,
  hasTargetClass: (classNames: readonly string[]) => boolean,
  replacer: (innerHtml: string, fullMatch: string) => string,
): string {
  const openRe = /<(span|div)\b([^>]*)>/gi;
  let out = "";
  let cursor = 0;

  while (cursor < html.length) {
    openRe.lastIndex = cursor;
    const openMatch = openRe.exec(html);
    if (!openMatch) {
      out += html.slice(cursor);
      break;
    }

    const tagName = (openMatch[1] ?? "").toLowerCase();
    const attrs = openMatch[2] ?? "";
    const isSelfClosing = /\/\s*$/.test(attrs);
    const classAttrMatch = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const rawClasses = (classAttrMatch?.[1] ?? classAttrMatch?.[2] ?? "").trim();
    const classList = rawClasses ? rawClasses.split(/\s+/) : [];

    if (isSelfClosing || classList.length === 0 || !hasTargetClass(classList)) {
      const nextPos = openMatch.index + openMatch[0].length;
      out += html.slice(cursor, nextPos);
      cursor = nextPos;
      continue;
    }

    const openEnd = openMatch.index + openMatch[0].length;
    const tagRe = new RegExp(`<(\\/?)${tagName}\\b([^>]*)>`, "gi");
    tagRe.lastIndex = openEnd;
    let depth = 1;
    let innerEnd = html.length;
    let closeEnd = html.length;

    let nested: RegExpExecArray | null;
    while ((nested = tagRe.exec(html)) !== null) {
      if (nested[1] === "/") {
        depth -= 1;
        if (depth === 0) {
          innerEnd = nested.index;
          closeEnd = tagRe.lastIndex;
          break;
        }
      } else if (!/\/\s*$/.test(nested[2] ?? "")) {
        depth += 1;
      }
    }

    const innerHtml = html.slice(openEnd, innerEnd);
    const fullMatch = html.slice(openMatch.index, closeEnd);
    out += html.slice(cursor, openMatch.index);
    out += replacer(innerHtml, fullMatch);
    cursor = closeEnd;
  }

  return out;
}

/**
 * Pure-TS sanitizer-safe extractor that converts an HTML selection snippet (for example from a
 * cloned DOM Range inside `.prism-msg-assistant`) into clean readable prose + LaTeX source.
 *
 * Replaces rendered `.katex-display` blocks with `$$...$$` and inline `.katex` spans with `$...$`
 * using `<annotation encoding="application/x-tex">` so selecting equations never produces garbled
 * duplicated MathML + visual HTML text (`FR-33.1`).
 */
export function extractCleanTextFromHtmlFragment(
  html: string,
  maxChars = MAX_SELECTION_EXCERPT_CHARS,
): string {
  if (!html || !html.trim()) return "";

  let work = html;

  // 1. Replace display math containers containing KaTeX TeX annotations first (balanced tags)
  work = replaceBalancedElementsByClass(
    work,
    (classes) => classes.includes("katex-display"),
    (inner) => {
      const ann = TEX_ANNOTATION_RE.exec(inner);
      const cleanTex = ann?.[1] ? decodeBasicHtmlEntities(ann[1]).trim() : "";
      return cleanTex ? `\n$$${cleanTex}$$\n` : inner;
    },
  );

  // 2. Replace inline KaTeX blocks (balanced over both `.katex-mathml` and nested `.katex-html`)
  work = replaceBalancedElementsByClass(
    work,
    (classes) => classes.includes("katex"),
    (inner) => {
      const ann = TEX_ANNOTATION_RE.exec(inner);
      const cleanTex = ann?.[1] ? decodeBasicHtmlEntities(ann[1]).trim() : "";
      return cleanTex ? `$${cleanTex}$` : inner;
    },
  );

  // 3. Fallback: if a partial selection clipped the outer `.katex` wrapper but still includes `<math>...<annotation encoding="application/x-tex">`
  work = work.replace(
    /<math\b[\s\S]*?<annotation\b[^>]*encoding\s*=\s*(?:"application\/x-tex"|'application\/x-tex')[^>]*>([\s\S]*?)<\/annotation>[\s\S]*?<\/math>/gi,
    (_match, tex: string) => {
      const cleanTex = decodeBasicHtmlEntities(tex).trim();
      return cleanTex ? `$${cleanTex}$` : "";
    },
  );

  // 4. Strip any remaining `.katex-html` duplicate visual glyphs (regardless of attribute order or nesting)
  work = replaceBalancedElementsByClass(
    work,
    (classes) => classes.includes("katex-html"),
    () => "",
  );

  // 5. Strip interactive citation chips and copy buttons that should not pollute quoted prose
  work = replaceBalancedElementsByClass(
    work,
    (classes) =>
      classes.includes("prism-citation-chip") ||
      classes.includes("prism-code-copy") ||
      classes.includes("prism-table-copy"),
    () => "",
  );

  // 6. Preserve block structure cleanly before stripping remaining tags
  work = work
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6]|pre|blockquote)>/gi, "\n")
    .replace(/<(?:td|th)[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, "");

  return normalizeSelectionExcerpt(decodeBasicHtmlEntities(work), maxChars);
}

/**
 * Formats a compact single-line preview suitable for composer quote pills and chips.
 */
export function formatQuoteChipPreview(text: string, maxChars = 42): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (!oneLine) return "";
  if (oneLine.length <= maxChars) return `“${oneLine}”`;
  return `“${oneLine.slice(0, Math.max(4, maxChars - 1)).trimEnd()}…”`;
}

/**
 * Builds a structured removable composer attachment (`AttachedContextItem`) when the user clicks
 * **Quote** inside the assistant selection popover (`FR-33.2`).
 */
export function buildAssistantQuoteAttachment(input: {
  text: string;
  sourceNodeId: string;
  id?: string;
}): AttachedContextItem | null {
  const cleanText = normalizeSelectionExcerpt(input.text);
  if (!cleanText) return null;
  const sourceNodeId = input.sourceNodeId.trim();
  return {
    id: input.id ?? `assistant-quote:${sourceNodeId || "reply"}:${createUuid().slice(0, 8)}`,
    kind: "selection",
    key: sourceNodeId || undefined,
    sourceNodeId: sourceNodeId || undefined,
    sourceKind: "assistant",
    label: formatQuoteChipPreview(cleanText, 38),
    detail: cleanText,
    text: cleanText,
    estimatedTokens: estimateTokens(cleanText),
    removable: true,
  };
}

/**
 * Formats an `AttachedQuoteItem` into a clear, provenance-aware line inside the outgoing LLM prompt.
 */
export function formatAttachedQuoteForPrompt(quote: AttachedQuoteItem, index: number): string {
  const text = quote.text.trim();
  if (!text) return "";
  if (quote.sourceKind === "assistant" || quote.sourceNodeId) {
    return `[Quoted from earlier Prism reply #${index + 1}]: "${text}"`;
  }
  const pageTag = quote.pageNumber ? ` (p. ${quote.pageNumber})` : "";
  return `[Excerpt ${index + 1}${pageTag}]: "${text}"`;
}

export interface SelectionPopoverRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export interface SelectionPopoverCoords {
  top: number;
  left: number;
  placement: "above" | "below";
}

/**
 * Computes viewport-clamped `position: fixed` coordinates for the floating Quote / Side Question
 * popover (`FR-33.1`), preferring placement above the selection and flipping below near the top edge.
 */
export function computeSelectionPopoverCoords(input: {
  selectionRect: SelectionPopoverRect;
  viewportWidth: number;
  viewportHeight: number;
  popoverWidth?: number;
  popoverHeight?: number;
  margin?: number;
  gap?: number;
}): SelectionPopoverCoords {
  const popW = input.popoverWidth ?? 196;
  const popH = input.popoverHeight ?? 36;
  const margin = input.margin ?? 8;
  const gap = input.gap ?? 8;
  const { selectionRect, viewportWidth, viewportHeight } = input;

  const centerX = selectionRect.left + selectionRect.width / 2;
  const rawLeft = centerX - popW / 2;
  const maxLeft = Math.max(margin, viewportWidth - popW - margin);
  const left = Math.round(Math.min(maxLeft, Math.max(margin, rawLeft)));

  const aboveTop = selectionRect.top - popH - gap;
  const belowTop = selectionRect.bottom + gap;
  const fitsAbove = aboveTop >= margin;
  const fitsBelow = belowTop + popH <= viewportHeight - margin;

  let placement: "above" | "below";
  let top: number;
  if (fitsAbove) {
    placement = "above";
    top = aboveTop;
  } else if (fitsBelow) {
    placement = "below";
    top = belowTop;
  } else {
    // Selection spans most of the viewport: pin cleanly inside viewport bounds
    placement = selectionRect.top > viewportHeight - selectionRect.bottom ? "above" : "below";
    top = Math.min(Math.max(margin, belowTop), Math.max(margin, viewportHeight - popH - margin));
  }

  return {
    top: Math.round(top),
    left,
    placement,
  };
}

/**
 * Extracts a bounded surrounding window of `parentAssistantText` centered around `selectedText`
 * so long multi-paragraph replies stay well within prompt budgets without losing local context.
 */
export function extractBoundedParentWindow(
  parentAssistantText: string,
  selectedText: string,
  maxChars = MAX_SIDE_PARENT_CONTEXT_CHARS,
): string {
  const trimmedParent = parentAssistantText.trim();
  if (!trimmedParent) return "";
  if (trimmedParent.length <= maxChars) return trimmedParent;

  const probe = selectedText.replace(/\s+/g, " ").trim().slice(0, 64).toLowerCase();
  const matchIdx = probe ? trimmedParent.toLowerCase().indexOf(probe) : -1;
  if (matchIdx < 0) {
    return `${trimmedParent.slice(0, maxChars - 1).trimEnd()}…`;
  }

  const half = Math.floor(maxChars / 2);
  let start = Math.max(0, matchIdx - half);
  const end = Math.min(trimmedParent.length, start + maxChars);
  if (end - start < maxChars) {
    start = Math.max(0, end - maxChars);
  }
  const prefix = start > 0 ? "…" : "";
  const suffix = end < trimmedParent.length ? "…" : "";
  return `${prefix}${trimmedParent.slice(start, end).trim()}${suffix}`;
}

/**
 * Constructs bounded, deterministic `LlmChatMessage[]` for an isolated ephemeral Side Question
 * or quick intuitive Explain exchange (`FR-33.3`) without mutating main conversation history.
 */
export function buildSideQuestionMessages(input: {
  selectedText: string;
  parentAssistantText: string;
  question: string;
  mode?: import("./types").SideQuestionMode;
  turns?: Array<{ role: "user" | "assistant"; text: string }>;
  paperTitle?: string | null;
  paperAuthorsYear?: string | null;
  citationGroundingPrompt?: string;
  evidenceContextText?: string;
  responseLanguageInstruction?: string;
}): LlmChatMessage[] {
  const excerpt = normalizeSelectionExcerpt(input.selectedText, MAX_SELECTION_EXCERPT_CHARS);
  const parentWindow = extractBoundedParentWindow(
    input.parentAssistantText,
    excerpt,
    MAX_SIDE_PARENT_CONTEXT_CHARS,
  );
  const cleanQuestion = input.question.trim();
  const isExplainMode = input.mode === "explain";

  const systemLines: string[] = isExplainMode
    ? [
        "You are Prism providing a quick, easy-to-understand, high-level, and intuitive explanation of a specific excerpt the researcher highlighted from your earlier assistant reply.",
        "Guidelines:",
        "- Lead with the big picture: open with 1–2 plain, crystal-clear sentences capturing the core idea at a high level without heavy jargon.",
        "- Make it intuitive: unpack technical concepts, jargon, or equations using a relatable everyday mental model or analogy so the intuition clicks immediately.",
        "- Connect why it matters: briefly explain how this excerpt fits into the larger idea of the reply or paper.",
        "- Keep it concise, warm, and scannable; avoid dense step-by-step derivations unless the user asks in a follow-up. Use clean Markdown (and light KaTeX LaTeX `$...$` only when it genuinely clarifies).",
        "- If paper evidence is provided below and you reference specific facts from the paper, include inline numbered citations (`[1]`, `[2]`, …) matching the citation instructions so the user can jump straight to the PDF.",
      ]
    : [
        "You are Prism answering a quick, focused **Side Question** anchored to a specific excerpt the researcher highlighted from your earlier assistant reply.",
        "Guidelines:",
        "- Be concise, clear, and directly focused on the highlighted excerpt and the user's side question (avoid repeating the entire parent reply).",
        "- Use clean Markdown and KaTeX LaTeX (`$...$` / `$$...$$`) for equations when helpful.",
        "- If paper evidence is provided below and you reference specific facts from the paper, include inline numbered citations (`[1]`, `[2]`, …) matching the citation instructions so the user can jump straight to the PDF.",
      ];
  if (input.responseLanguageInstruction?.trim()) {
    systemLines.push(input.responseLanguageInstruction.trim());
  } else if (isExplainMode) {
    systemLines.push(
      "Match the language of the highlighted assistant reply and user request unless asked otherwise.",
    );
  }
  if (input.paperTitle?.trim()) {
    const meta = input.paperAuthorsYear?.trim()
      ? `${input.paperTitle.trim()} (${input.paperAuthorsYear.trim()})`
      : input.paperTitle.trim();
    systemLines.push("", `Active paper: ${meta}`);
  }
  if (excerpt) {
    systemLines.push("", "## Highlighted Excerpt from Prism Reply", `> ${excerpt.replace(/\n/g, "\n> ")}`);
  }
  if (parentWindow) {
    systemLines.push("", "## Surrounding Parent Assistant Reply (for context only)", parentWindow);
  }
  if (input.evidenceContextText?.trim()) {
    systemLines.push("", input.evidenceContextText.trim());
  }
  if (input.citationGroundingPrompt?.trim()) {
    systemLines.push("", input.citationGroundingPrompt.trim());
  }

  const messages: LlmChatMessage[] = [
    {
      role: "system",
      parts: [{ type: "text", text: systemLines.join("\n") }],
    },
  ];

  // Include at most the last MAX_SIDE_HISTORY_TURNS completed side turns
  const history = (input.turns ?? [])
    .filter((t) => t.text && t.text.trim().length > 0)
    .slice(-MAX_SIDE_HISTORY_TURNS);
  for (const turn of history) {
    messages.push({
      role: turn.role,
      parts: [{ type: "text", text: turn.text.trim() }],
    });
  }

  messages.push({
    role: "user",
    parts: [{ type: "text", text: cleanQuestion }],
  });

  return messages;
}

/**
 * Formats an ephemeral Side Question conversation so it can be cleanly promoted into the main
 * chat session as structured user/assistant turns (`Continue in Main Chat`, `FR-33.3`).
 */
export function buildPromotedSideTurnsForMainChat(input: {
  selectedText: string;
  sourceNodeId: string;
  turns: readonly SideQuestionExchangeTurn[];
}): Array<{
  role: "user" | "assistant";
  text: string;
  attachedQuotes?: AttachedQuoteItem[];
  citations?: CitationAnchor[];
  model?: string;
}> {
  const cleanExcerpt = normalizeSelectionExcerpt(input.selectedText);
  const validTurns = input.turns.filter((t) => t.text.trim().length > 0 && !t.error);
  if (validTurns.length === 0) return [];

  let attachedOnFirstUser = false;
  return validTurns.map((t) => {
    if (t.role === "user") {
      const attachQuote = !attachedOnFirstUser && cleanExcerpt.length > 0;
      if (attachQuote) attachedOnFirstUser = true;
      return {
        role: "user" as const,
        text: t.text.trim(),
        ...(attachQuote
          ? {
              attachedQuotes: [
                {
                  text: cleanExcerpt,
                  sourceNodeId: input.sourceNodeId || undefined,
                  sourceKind: "assistant" as const,
                },
              ],
            }
          : {}),
      };
    }
    return {
      role: "assistant" as const,
      text: t.text.trim(),
      ...(t.citations && t.citations.length > 0 ? { citations: t.citations } : {}),
      ...(t.model ? { model: t.model } : {}),
    };
  });
}
