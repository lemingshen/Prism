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
  ApprovalProposal,
  AttachedContextItem,
  AttachedQuoteItem,
  CitationAnchor,
  ClarificationRequest,
  GeneratedFileOutput,
  GeneratedImageOutput,
  LlmChatMessage,
  NativeServerToolKind,
  ReasoningEffort,
  SavedSideQuestionThread,
  SideQuestionExchangeTurn,
  SideQuestionMode,
  TokenUsage,
  ToolActivityRecord,
} from "./types";
import { NATIVE_SERVER_TOOL_LABELS } from "./providers/catalog";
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
 * Supports full Prism Agent Mode when `agentToolsEnabled` is true (Zotero PDF/library read & write
 * tools, Approval Cards, Clarification Cards, Code Execution, web/academic search, and MCP tools).
 */
export function buildSideQuestionMessages(input: {
  selectedText: string;
  parentAssistantText: string;
  question: string;
  mode?: import("./types").SideQuestionMode;
  turns?: Array<{ role: "user" | "assistant"; text: string }>;
  paperTitle?: string | null;
  paperAuthorsYear?: string | null;
  paperItemKey?: string | null;
  citationGroundingPrompt?: string;
  evidenceContextText?: string;
  responseLanguageInstruction?: string;
  agentToolsEnabled?: boolean;
  activeNativeServerTools?: NativeServerToolKind[];
  hasNativeWebSearch?: boolean;
  externalWebSearchDisabled?: boolean;
  supportsVision?: boolean;
  collectionTreePrompt?: string;
  collectionMemoryPrompt?: string;
  enablePromptCaching?: boolean;
}): LlmChatMessage[] {
  const excerpt = normalizeSelectionExcerpt(input.selectedText, MAX_SELECTION_EXCERPT_CHARS);
  const parentWindow = extractBoundedParentWindow(
    input.parentAssistantText,
    excerpt,
    MAX_SIDE_PARENT_CONTEXT_CHARS,
  );
  const cleanQuestion = input.question.trim();
  const isExplainMode = input.mode === "explain";
  const agentToolsEnabled = Boolean(input.agentToolsEnabled);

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
        "You are Prism operating in an isolated **Side Question** agent thread anchored to a specific excerpt the researcher highlighted from your earlier assistant reply.",
        "Guidelines:",
        "- Stay focused, clear, and directly anchored to the highlighted excerpt and the user's side question (avoid repeating the entire parent reply).",
        "- Use clean Markdown and KaTeX LaTeX (`$...$` / `$$...$$`) for equations when helpful.",
        "- If paper evidence is provided below (or retrieved via tools) and you reference specific facts from Zotero papers, include inline numbered citations (`[1]`, `[2]`, …) matching the citation instructions so the user can jump straight to the PDF.",
      ];

  if (agentToolsEnabled) {
    const visionToolNote = input.supportsVision
      ? "`read_paper_pages`, `view_paper_pages` (inspect figures/tables/equations visually), "
      : "`read_paper_pages`, ";
    systemLines.push(
      "",
      "## Agent Mode Capabilities (Isolated Side Thread)",
      "- You have full Prism agent capabilities inside this side thread without cluttering the user's main chat history. Answer directly if the excerpt and provided evidence already suffice; proactively invoke tools whenever deeper PDF inspection, library search, web/academic lookup, calculation/plotting, or Zotero action improves accuracy or fulfills the user's request.",
      `- **Paper & Zotero Library Tools:** ${visionToolNote}\`get_active_paper_metadata\`, \`get_paper_annotations\`, \`search_annotations\`, \`search_library_metadata\`, \`semantic_search_library\`, \`search_library_fulltext\`, \`get_paper_notes\`, \`read_note_content\`, and \`list_library_taxonomy\`.`,
      "- **Zotero Actions & External MCP (Discover → Clarify → Act):** You can highlight PDF passages (`propose_pdf_annotations`), create/edit notes (`create_note`, `edit_note`), organize tags/collections/metadata (`manage_tags`, `assign_collections`, `update_metadata`), import external papers (`propose_import_paper`), and call enabled external MCP tools (`load_mcp_tools` when deferred). Inspect real context before writing; use `ask_user_questions` only when meaningful write/action parameters are unspecified (never stall pure reading or explanation questions with unnecessary clarification); after any Approval Card or clarification settles, continue automatically in the same turn.",
      "- **Charts, Code Execution & Inline Web Citations:** Emit fenced ```chart JSON, ```mermaid, ```dot, or self-contained ```svg blocks for quick visuals, or invoke Code Execution / Code Interpreter (when available) to verify derivations, compute statistics, generate matplotlib plots, or export files (`$OUTPUT_DIR` / `/mnt/data/`). Whenever a claim comes from external web/academic search, mark that sentence inline with `[↗](exact_url \"Short Title\")` (avoid `|` in titles).",
    );

    if (input.activeNativeServerTools && input.activeNativeServerTools.length > 0) {
      const labels = input.activeNativeServerTools
        .map((k) => NATIVE_SERVER_TOOL_LABELS[k] ?? k)
        .join(", ");
      systemLines.push(`- **Provider Native Tools Enabled:** ${labels}.`);
    }
    if (!input.hasNativeWebSearch && !input.externalWebSearchDisabled) {
      systemLines.push(
        "- **External Search Tools Enabled:** `web_search`, `search_academic_papers`, and `fetch_web_url`.",
      );
    } else if (input.externalWebSearchDisabled) {
      systemLines.push(
        "- **External Web Search:** Disabled in Prism Settings (you can still read a user-pasted URL via `fetch_web_url`).",
      );
    }
  }

  if (input.responseLanguageInstruction?.trim()) {
    systemLines.push(input.responseLanguageInstruction.trim());
  } else if (isExplainMode) {
    systemLines.push(
      "Match the language of the highlighted assistant reply and user request unless asked otherwise.",
    );
  }
  if (input.collectionMemoryPrompt?.trim()) {
    systemLines.push("", input.collectionMemoryPrompt.trim());
  }
  if (input.paperTitle?.trim()) {
    const meta = input.paperAuthorsYear?.trim()
      ? `${input.paperTitle.trim()} (${input.paperAuthorsYear.trim()})`
      : input.paperTitle.trim();
    const keySuffix = input.paperItemKey?.trim() ? ` [itemKey: ${input.paperItemKey.trim()}]` : "";
    systemLines.push("", `Active paper: ${meta}${keySuffix}`);
  }
  if (input.collectionTreePrompt?.trim()) {
    systemLines.push("", input.collectionTreePrompt.trim());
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
      parts: [
        {
          type: "text",
          text: systemLines.join("\n"),
          ...(input.enablePromptCaching ? { cacheControl: true } : {}),
        },
      ],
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
 * chat session as structured user/assistant turns (`Continue in Main Chat`, `FR-33.3`), preserving
 * quotes, citations, reasoning traces, tool activities, proposals, clarifications, and media outputs.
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
  reasoning?: string;
  reasoningEffort?: ReasoningEffort;
  reasoningDurationMs?: number;
  toolActivities?: ToolActivityRecord[];
  proposals?: ApprovalProposal[];
  clarifications?: ClarificationRequest[];
  ephemeralImages?: GeneratedImageOutput[];
  ephemeralFiles?: GeneratedFileOutput[];
  model?: string;
  usage?: TokenUsage;
}> {
  const cleanExcerpt = normalizeSelectionExcerpt(input.selectedText);
  const validTurns = input.turns.filter(
    (t) =>
      !t.error &&
      (t.text.trim().length > 0 ||
        (t.proposals && t.proposals.length > 0) ||
        (t.ephemeralImages && t.ephemeralImages.length > 0) ||
        (t.ephemeralFiles && t.ephemeralFiles.length > 0)),
  );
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
      ...(t.reasoning && t.reasoning.trim().length > 0 ? { reasoning: t.reasoning } : {}),
      ...(t.reasoningEffort ? { reasoningEffort: t.reasoningEffort } : {}),
      ...(typeof t.reasoningDurationMs === "number"
        ? { reasoningDurationMs: t.reasoningDurationMs }
        : {}),
      ...(t.toolActivities && t.toolActivities.length > 0
        ? { toolActivities: t.toolActivities }
        : {}),
      ...(t.proposals && t.proposals.length > 0 ? { proposals: t.proposals } : {}),
      ...(t.clarifications && t.clarifications.length > 0
        ? { clarifications: t.clarifications }
        : {}),
      ...(t.ephemeralImages && t.ephemeralImages.length > 0
        ? { ephemeralImages: t.ephemeralImages }
        : {}),
      ...(t.ephemeralFiles && t.ephemeralFiles.length > 0
        ? { ephemeralFiles: t.ephemeralFiles }
        : {}),
      ...(t.model ? { model: t.model } : {}),
      ...(t.usage ? { usage: t.usage } : {}),
    };
  });
}

export const MAX_SAVED_SIDE_THREADS_PER_NODE = 30;
export const MAX_SAVED_TURNS_PER_SIDE_THREAD = 40;

function stripInlineDataUrls(text: string): string {
  if (!text.includes("data:")) return text;
  return text
    .replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{256,}/g, "[omitted-inline-image]")
    .replace(/data:audio\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{256,}/g, "[omitted-inline-audio]");
}

/**
 * Validates and sanitizes a single persisted Side Question thread so it can be safely stored
 * inside `ChatNode.sideQuestions` and synced across devices via Zotero File Sync.
 */
export function sanitizeSavedSideQuestionThread(
  raw: unknown,
): SavedSideQuestionThread | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim().slice(0, 128) : "";
  const selectedText =
    typeof obj.selectedText === "string"
      ? normalizeSelectionExcerpt(stripInlineDataUrls(obj.selectedText), MAX_SELECTION_EXCERPT_CHARS)
      : "";
  if (!id || !selectedText) return null;

  const mode: SideQuestionMode = obj.mode === "explain" ? "explain" : "question";
  const rawTurns = Array.isArray(obj.turns) ? obj.turns : [];
  const turns: SideQuestionExchangeTurn[] = [];
  for (const rawTurn of rawTurns) {
    if (!rawTurn || typeof rawTurn !== "object") continue;
    const tObj = rawTurn as Record<string, unknown>;
    const role = tObj.role === "user" || tObj.role === "assistant" ? tObj.role : null;
    if (!role) continue;
    const text =
      typeof tObj.text === "string" ? stripInlineDataUrls(tObj.text).trim().slice(0, 32_000) : "";
    const error = typeof tObj.error === "string" && tObj.error.trim() ? tObj.error.trim().slice(0, 1000) : undefined;
    const hasRich =
      (Array.isArray(tObj.proposals) && tObj.proposals.length > 0) ||
      (Array.isArray(tObj.ephemeralFiles) && tObj.ephemeralFiles.length > 0) ||
      (Array.isArray(tObj.toolActivities) && tObj.toolActivities.length > 0);
    if (!text && !error && !hasRich) continue;

    const cleanTurn: SideQuestionExchangeTurn = {
      id:
        typeof tObj.id === "string" && tObj.id.trim()
          ? tObj.id.trim().slice(0, 128)
          : createUuid(),
      role,
      text,
      createdAt:
        typeof tObj.createdAt === "number" && Number.isFinite(tObj.createdAt)
          ? Math.round(tObj.createdAt)
          : Date.now(),
    };
    if (typeof tObj.reasoning === "string" && tObj.reasoning.trim()) {
      cleanTurn.reasoning = stripInlineDataUrls(tObj.reasoning).trim().slice(0, 16_000);
    }
    if (typeof tObj.reasoningEffort === "string" && tObj.reasoningEffort.trim()) {
      cleanTurn.reasoningEffort = tObj.reasoningEffort.trim() as ReasoningEffort;
    }
    if (
      typeof tObj.reasoningDurationMs === "number" &&
      Number.isFinite(tObj.reasoningDurationMs) &&
      tObj.reasoningDurationMs > 0
    ) {
      cleanTurn.reasoningDurationMs = Math.round(tObj.reasoningDurationMs);
    }
    if (Array.isArray(tObj.citations) && tObj.citations.length > 0) {
      cleanTurn.citations = tObj.citations as CitationAnchor[];
    }
    if (Array.isArray(tObj.toolActivities) && tObj.toolActivities.length > 0) {
      cleanTurn.toolActivities = tObj.toolActivities as ToolActivityRecord[];
    }
    if (Array.isArray(tObj.proposals) && tObj.proposals.length > 0) {
      cleanTurn.proposals = (tObj.proposals as ApprovalProposal[]).map((p) =>
        p.status === "applying" ? { ...p, status: "pending" as const } : p,
      );
    }
    if (Array.isArray(tObj.clarifications) && tObj.clarifications.length > 0) {
      cleanTurn.clarifications = tObj.clarifications as ClarificationRequest[];
    }
    if (typeof tObj.model === "string" && tObj.model.trim()) {
      cleanTurn.model = tObj.model.trim().slice(0, 128);
    }
    if (tObj.usage && typeof tObj.usage === "object") {
      cleanTurn.usage = tObj.usage as TokenUsage;
    }
    if (error) {
      cleanTurn.error = error;
    }
    turns.push(cleanTurn);
    if (turns.length >= MAX_SAVED_TURNS_PER_SIDE_THREAD) break;
  }

  if (turns.length === 0) return null;

  const highlightAnchorText =
    typeof obj.highlightAnchorText === "string" && obj.highlightAnchorText.trim()
      ? normalizeSelectionExcerpt(stripInlineDataUrls(obj.highlightAnchorText), 1_200)
      : undefined;
  const occurrenceIndex =
    typeof obj.occurrenceIndex === "number" &&
    Number.isFinite(obj.occurrenceIndex) &&
    obj.occurrenceIndex >= 0
      ? Math.floor(obj.occurrenceIndex)
      : undefined;

  const createdAt =
    typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt)
      ? Math.round(obj.createdAt)
      : turns[0]!.createdAt;
  const updatedAt =
    typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)
      ? Math.round(obj.updatedAt)
      : Math.max(createdAt, turns[turns.length - 1]!.createdAt);

  return {
    id,
    selectedText,
    ...(highlightAnchorText ? { highlightAnchorText } : {}),
    ...(occurrenceIndex !== undefined ? { occurrenceIndex } : {}),
    mode,
    turns,
    createdAt,
    updatedAt,
  };
}

export function sanitizeSavedSideQuestionThreads(
  raw: unknown,
): SavedSideQuestionThread[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const out: SavedSideQuestionThread[] = [];
  for (const item of raw) {
    const clean = sanitizeSavedSideQuestionThread(item);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    out.push(clean);
    if (out.length >= MAX_SAVED_SIDE_THREADS_PER_NODE) break;
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Builds a normalized single-space string together with a character-index map back to the
 * original raw string so highlight matching works cleanly across line wraps and inline tags.
 */
function buildWhitespaceNormalizedIndex(raw: string): { norm: string; indexMap: number[] } {
  let norm = "";
  const indexMap: number[] = [];
  let inWs = true; // Trim leading whitespace
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (/\s/.test(ch)) {
      if (!inWs) {
        norm += " ";
        indexMap.push(i);
        inWs = true;
      }
    } else {
      norm += ch;
      indexMap.push(i);
      inWs = false;
    }
  }
  if (norm.endsWith(" ")) {
    norm = norm.slice(0, -1);
    indexMap.pop();
  }
  return { norm, indexMap };
}

/**
 * Locates exact `[start, end)` character offsets in `fullText` for a saved Side Question highlight,
 * matching flexibly across collapsed whitespace and supporting `occurrenceIndex` disambiguation.
 */
export function findHighlightMatchOffsets(
  fullText: string,
  candidates: readonly (string | undefined)[],
  occurrenceIndex = 0,
): { start: number; end: number } | null {
  if (!fullText) return null;
  const { norm: normFull, indexMap } = buildWhitespaceNormalizedIndex(fullText);
  if (!normFull) return null;
  const lowerFull = normFull.toLowerCase();

  const tryNeedle = (rawNeedle: string, occIdx: number): { start: number; end: number } | null => {
    const normNeedle = rawNeedle.replace(/\s+/g, " ").trim();
    if (normNeedle.length < 2) return null;
    const lowerNeedle = normNeedle.toLowerCase();

    const matches: number[] = [];
    let from = 0;
    while (from <= lowerFull.length - lowerNeedle.length) {
      const idx = lowerFull.indexOf(lowerNeedle, from);
      if (idx < 0) break;
      matches.push(idx);
      from = idx + Math.max(1, lowerNeedle.length);
    }
    if (matches.length === 0) return null;

    const chosenNormStart = matches[Math.min(Math.max(0, occIdx), matches.length - 1)]!;
    const chosenNormEndIdx = chosenNormStart + lowerNeedle.length - 1;
    const rawStart = indexMap[chosenNormStart];
    const rawLast = indexMap[chosenNormEndIdx];
    if (rawStart === undefined || rawLast === undefined) return null;
    return { start: rawStart, end: rawLast + 1 };
  };

  for (const cand of candidates) {
    if (!cand) continue;
    const exact = tryNeedle(cand, occurrenceIndex);
    if (exact) return exact;
  }

  // Fallback for very long or partially formatted excerpts: match first substantial sentence/prefix
  for (const cand of candidates) {
    if (!cand) continue;
    const clean = cand.replace(/\s+/g, " ").trim();
    if (clean.length > 64) {
      const prefix = tryNeedle(clean.slice(0, 64), occurrenceIndex);
      if (prefix) return prefix;
    }
  }

  return null;
}

/**
 * Counts how many earlier occurrences of `selectedRawText` appear before `selectionStartOffset`
 * inside `fullText` so repeated phrases highlight the exact occurrence the user selected.
 */
export function computeSelectionOccurrenceIndex(
  fullText: string,
  selectedRawText: string,
  selectionStartOffset: number,
): number {
  const normNeedle = selectedRawText.replace(/\s+/g, " ").trim().toLowerCase();
  if (normNeedle.length < 2 || selectionStartOffset <= 0) return 0;
  const prefix = fullText.slice(0, selectionStartOffset);
  const normPrefix = prefix.replace(/\s+/g, " ").trim().toLowerCase();
  let count = 0;
  let from = 0;
  while (from <= normPrefix.length - normNeedle.length) {
    const idx = normPrefix.indexOf(normNeedle, from);
    if (idx < 0) break;
    count += 1;
    from = idx + Math.max(1, normNeedle.length);
  }
  return count;
}

/**
 * Derives a concise, meaningful session title when branching a Side Question into its own new chat.
 */
export function buildSideQuestionSessionTitle(input: {
  selectedText: string;
  turns: readonly SideQuestionExchangeTurn[];
}): string {
  const firstUser = input.turns.find((t) => t.role === "user" && t.text.trim())?.text.trim();
  const base = (firstUser || input.selectedText || "Side question").replace(/\s+/g, " ").trim();
  if (base.length <= 48) return base;
  return `${base.slice(0, 47).trimEnd()}…`;
}
