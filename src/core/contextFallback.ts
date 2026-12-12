/**
 * Pure TypeScript core engine for Epic 49:
 * - OS Clipboard text secret redaction & counting (`FR-49.1`)
 * - Magic-byte MIME verification for clipboard PNG/JPEG images (`FR-49.1`)
 * - Selected PDF annotation formatting & quote conversion (`FR-49.2`)
 * - Deterministic Smart Context Fallback Cascade for utility skills (`FR-49.3`)
 */

import { redactSecrets } from "./redact";
import type {
  AttachedMentionContext,
  AttachedQuoteItem,
  ContextFallbackSource,
  ContextSourceProvenance,
  MentionCandidate,
  PrismSkill,
  SelectedAnnotationSnapshot,
} from "./types";
import { estimateTokens } from "./uiHelpers";

export const MAX_CLIPBOARD_TEXT_CHARS = 24_000;
export const MAX_CLIPBOARD_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_FALLBACK_CONTEXT_CHARS = 16_000;
export const MAX_SELECTED_ANNOTATIONS_INJECT = 25;

export interface ScrubbedClipboardTextResult {
  text: string;
  previewText: string;
  estimatedTokens: number;
  secretsRedacted: boolean;
  redactedCount: number;
  truncated: boolean;
}

/**
 * Counts how many `[REDACTED]` markers were introduced by `redactSecrets()` compared
 * to any literal `[REDACTED]` tokens already present in the input.
 */
function countNewRedactions(original: string, redacted: string): number {
  const beforeCount = (original.match(/\[REDACTED\]/g) ?? []).length;
  const afterCount = (redacted.match(/\[REDACTED\]/g) ?? []).length;
  if (afterCount > beforeCount) {
    return afterCount - beforeCount;
  }
  return redacted !== original ? 1 : 0;
}

/**
 * Normalizes and locally scrubs OS clipboard plain text through `redactSecrets()`,
 * reporting exact redaction counts, token estimates, and a compact hover preview (`FR-49.1`).
 */
export function scrubClipboardText(
  raw: string,
  maxChars = MAX_CLIPBOARD_TEXT_CHARS,
): ScrubbedClipboardTextResult {
  const normalized = (typeof raw === "string" ? raw : "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) {
    return {
      text: "",
      previewText: "",
      estimatedTokens: 0,
      secretsRedacted: false,
      redactedCount: 0,
      truncated: false,
    };
  }
  const scrubbedFull = redactSecrets(normalized);
  const redactedCount = countNewRedactions(normalized, scrubbedFull);
  const secretsRedacted = redactedCount > 0 || scrubbedFull !== normalized;
  const truncated = scrubbedFull.length > maxChars;
  const text = truncated ? `${scrubbedFull.slice(0, maxChars)}\n…[truncated]` : scrubbedFull;
  const singleLine = scrubbedFull.replace(/\s+/g, " ").trim();
  const previewText =
    singleLine.length > 140 ? `${singleLine.slice(0, 140).trimEnd()}…` : singleLine;
  return {
    text,
    previewText,
    estimatedTokens: Math.max(1, estimateTokens(text)),
    secretsRedacted,
    redactedCount: secretsRedacted ? Math.max(1, redactedCount) : 0,
    truncated,
  };
}

/**
 * Verifies PNG or JPEG magic bytes on raw clipboard binary data (`FR-49.1`).
 * Returns `null` for unsupported formats, empty payloads, or oversized images.
 */
export function detectClipboardImageMime(
  bytes: Uint8Array,
  maxBytes = MAX_CLIPBOARD_IMAGE_BYTES,
): { mimeType: "image/png" | "image/jpeg"; filename: string } | null {
  if (!bytes || bytes.byteLength < 8 || bytes.byteLength > maxBytes) {
    return null;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mimeType: "image/png", filename: "clipboard-image.png" };
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: "image/jpeg", filename: "clipboard-image.jpg" };
  }
  return null;
}

/**
 * Checks whether an `@` mention query should surface the dynamic `@clipboard` item.
 */
export function matchesClipboardMentionQuery(rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const keywords = [
    "clipboard",
    "clip",
    "paste",
    "剪贴板",
    "剪貼簿",
    "クリップボード",
    "클립보드",
  ];
  return keywords.some((kw) => kw.includes(q) || q.includes(kw));
}

/**
 * Builds an `@clipboard` `MentionCandidate` for the `@` mention picker (`FR-49.1`).
 */
export function buildClipboardMentionCandidate(params: {
  label: string;
  previewText?: string;
  estimatedTokens?: number;
  hasImage?: boolean;
  secretsRedacted?: boolean;
  redactedCount?: number;
  emptySubtitle: string;
  imageSubtitle: string;
  redactedSuffix?: string;
  textContent?: string;
}): MentionCandidate {
  const parts: string[] = [];
  if (params.previewText) {
    parts.push(params.previewText);
  } else if (params.hasImage) {
    parts.push(params.imageSubtitle);
  } else {
    parts.push(params.emptySubtitle);
  }
  if (params.previewText && params.hasImage) {
    parts.push(params.imageSubtitle);
  }
  if (params.secretsRedacted && params.redactedSuffix) {
    parts.push(params.redactedSuffix);
  }
  return {
    id: "clipboard:os",
    kind: "clipboard",
    key: "clipboard",
    label: params.label,
    subtitle: parts.join(" · "),
    estimatedTokens:
      params.estimatedTokens && params.estimatedTokens > 0
        ? params.estimatedTokens
        : params.hasImage
          ? 850
          : 0,
    ...(params.textContent ? { textContent: params.textContent } : {}),
    ...(params.secretsRedacted ? { secretsRedacted: true } : {}),
    ...(params.redactedCount && params.redactedCount > 0
      ? { redactedCount: params.redactedCount }
      : {}),
    ...(params.hasImage ? { hasClipboardImage: true } : {}),
  };
}

/**
 * Builds a removable attached `@clipboard` mention record from scrubbed clipboard text (`FR-49.1`).
 */
export function buildAttachedClipboardMention(params: {
  id?: string;
  label: string;
  scrubbed: ScrubbedClipboardTextResult;
  redactedSuffix?: string;
}): AttachedMentionContext {
  const subtitleParts = [params.scrubbed.previewText];
  if (params.scrubbed.secretsRedacted && params.redactedSuffix) {
    subtitleParts.push(params.redactedSuffix);
  }
  return {
    id: params.id ?? "clipboard:os",
    kind: "clipboard",
    key: "clipboard",
    label: params.label,
    subtitle: subtitleParts.filter(Boolean).join(" · "),
    estimatedTokens: params.scrubbed.estimatedTokens,
    textContent: params.scrubbed.text,
    ...(params.scrubbed.secretsRedacted
      ? { secretsRedacted: true, redactedCount: params.scrubbed.redactedCount }
      : {}),
  };
}

/**
 * Formats a single selected Zotero PDF annotation into a concise, verifiable line (`FR-49.2`).
 */
export function formatSelectedAnnotationLine(ann: SelectedAnnotationSnapshot): string {
  const pageBadge =
    typeof ann.pageNumber === "number" && ann.pageNumber > 0
      ? `[p. ${ann.pageNumber}]`
      : ann.pageLabel?.trim()
        ? `[p. ${ann.pageLabel.trim()}]`
        : "[p. ?]";
  const colorHint = ann.color?.trim() ? ` (${ann.color.trim()})` : "";
  const quote = ann.text.replace(/\s+/g, " ").trim();
  const comment = (ann.comment ?? "").replace(/\s+/g, " ").trim();
  const parts: string[] = [`- ${pageBadge}${colorHint}`];
  if (quote) {
    parts.push(`"${quote}"`);
  }
  if (comment) {
    parts.push(`— Comment: ${comment}`);
  }
  return parts.join(" ");
}

/**
 * Formats an array of selected PDF annotations into a bounded multi-line context block (`FR-49.2`).
 */
export function formatSelectedAnnotationsBlock(
  annotations: readonly SelectedAnnotationSnapshot[],
  maxChars = MAX_FALLBACK_CONTEXT_CHARS,
): string {
  if (!annotations || annotations.length === 0) return "";
  const lines: string[] = [];
  let charCount = 0;
  for (const ann of annotations.slice(0, MAX_SELECTED_ANNOTATIONS_INJECT)) {
    const cleanText = ann.text.trim();
    const cleanComment = (ann.comment ?? "").trim();
    if (!cleanText && !cleanComment) continue;
    const line = formatSelectedAnnotationLine(ann);
    if (charCount + line.length + 1 > maxChars && lines.length > 0) {
      break;
    }
    lines.push(line);
    charCount += line.length + 1;
  }
  return lines.join("\n");
}

/**
 * Converts a `SelectedAnnotationSnapshot` into a rich `AttachedQuoteItem` with `[p. N]` verification
 * metadata (`FR-49.2`).
 */
export function selectedAnnotationToQuoteItem(
  ann: SelectedAnnotationSnapshot,
): AttachedQuoteItem | null {
  const cleanText = ann.text.trim();
  const cleanComment = (ann.comment ?? "").trim();
  if (!cleanText && !cleanComment) return null;
  const combined =
    cleanText && cleanComment
      ? `${cleanText}\n[Note: ${cleanComment}]`
      : cleanText || cleanComment;
  return {
    text: combined,
    ...(typeof ann.pageNumber === "number" && ann.pageNumber > 0
      ? { pageNumber: ann.pageNumber }
      : {}),
    ...(ann.itemKey ? { itemKey: ann.itemKey } : {}),
    sourceKind: "annotation",
    annotationKey: ann.annotationKey,
    ...(ann.color ? { annotationColor: ann.color } : {}),
    ...(ann.annotationType ? { annotationType: ann.annotationType } : {}),
    ...(cleanComment ? { comment: cleanComment } : {}),
  };
}

/**
 * Determines whether any invoked skill in this turn opts into the Smart Context Fallback Cascade
 * (`FR-49.3`), and whether OS clipboard fallback (step 6) is explicitly allowed.
 */
export function getSmartFallbackPolicyForSkills(skills: readonly PrismSkill[]): {
  enabled: boolean;
  allowClipboard: boolean;
} {
  let enabled = false;
  let allowClipboard = false;
  for (const skill of skills) {
    if (skill.fallbackContext === true) {
      enabled = true;
    }
    if (skill.fallbackAllowClipboard === true) {
      enabled = true;
      allowClipboard = true;
    }
  }
  return { enabled, allowClipboard };
}

export interface SmartContextFallbackCandidates {
  /** User text after stripping leading `/skill` trigger tokens */
  cleanedUserInput: string;
  /** True if the user already attached quotes, `@clipboard`, images, or external files */
  hasExplicitAttachments?: boolean;
  /** Active Better Notes / Zotero Note Editor text selection (Step 2) */
  noteSelection?: string;
  /** Active Zotero PDF Reader text selection (Step 3) */
  pdfSelection?: string;
  /** Current reader page number for PDF selection provenance */
  pdfSelectionPageNumber?: number | null;
  /** Currently selected PDF annotation(s) in Zotero Reader (Step 4) */
  selectedAnnotations?: readonly SelectedAnnotationSnapshot[];
  /** Previous assistant reply in the active branch (Step 5) */
  lastReply?: string;
  /** OS clipboard text (Step 6 — ONLY consulted when `allowClipboard: true`) */
  clipboardText?: string;
  /** Preserves redacted flag when `clipboardText` was already scrubbed by `clipboardBridge` */
  clipboardSecretsRedacted?: boolean;
  /** Step 6 gate: must be true for OS clipboard to be eligible */
  allowClipboard?: boolean;
  /** Maximum characters to include from resolved fallback text */
  maxChars?: number;
}

export interface SmartContextFallbackResult {
  source: ContextFallbackSource;
  usedFallback: boolean;
  resolvedText: string;
  provenance?: ContextSourceProvenance;
  promptInjectionBlock: string;
}

function makePreview(text: string): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length > 110 ? `${single.slice(0, 110).trimEnd()}…` : single;
}

function capFallbackText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars)}\n…[truncated]`;
}

/**
 * Deterministic 6-step Smart Context Fallback Cascade for utility skills (`FR-49.3`):
 *   1. Explicit user input / attached quotes / attached clipboard / images / files
 *   2. Active Better Notes / Zotero Note Editor text selection
 *   3. Active Zotero PDF Reader text selection
 *   4. Currently selected PDF annotation(s)
 *   5. Previous assistant reply in the active branch
 *   6. OS clipboard text (ONLY when explicitly enabled via `allowClipboard: true`)
 */
export function resolveSmartContextFallback(
  candidates: SmartContextFallbackCandidates,
): SmartContextFallbackResult {
  const maxChars = candidates.maxChars ?? MAX_FALLBACK_CONTEXT_CHARS;

  // Step 1: Explicit user input or explicit attachments always win
  if (candidates.cleanedUserInput.trim() || candidates.hasExplicitAttachments) {
    return {
      source: "explicit",
      usedFallback: false,
      resolvedText: "",
      promptInjectionBlock: "",
    };
  }

  // Step 2: Active Better Notes / Zotero Note Editor text selection
  const noteSel = (candidates.noteSelection ?? "").trim();
  if (noteSel) {
    const resolvedText = capFallbackText(noteSel, maxChars);
    return {
      source: "note_selection",
      usedFallback: true,
      resolvedText,
      provenance: {
        source: "note_selection",
        preview: makePreview(resolvedText),
      },
      promptInjectionBlock: `## Resolved Target Context (From Active Note Selection)\n${resolvedText}`,
    };
  }

  // Step 3: Active Zotero PDF Reader text selection
  const pdfSel = (candidates.pdfSelection ?? "").trim();
  if (pdfSel) {
    const resolvedText = capFallbackText(pdfSel, maxChars);
    const pageNumber =
      typeof candidates.pdfSelectionPageNumber === "number" &&
      candidates.pdfSelectionPageNumber > 0
        ? candidates.pdfSelectionPageNumber
        : undefined;
    const pageSuffix = pageNumber ? ` (p. ${pageNumber})` : "";
    return {
      source: "pdf_selection",
      usedFallback: true,
      resolvedText,
      provenance: {
        source: "pdf_selection",
        ...(pageNumber ? { pageNumber } : {}),
        preview: makePreview(resolvedText),
      },
      promptInjectionBlock: `## Resolved Target Context (From PDF Selection${pageSuffix})\n${resolvedText}`,
    };
  }

  // Step 4: Currently selected PDF annotation(s)
  const validAnns = (candidates.selectedAnnotations ?? []).filter(
    (a) => Boolean(a.text.trim() || (a.comment ?? "").trim()),
  );
  if (validAnns.length > 0) {
    const formatted = formatSelectedAnnotationsBlock(validAnns, maxChars);
    if (formatted) {
      const firstPage = validAnns.find(
        (a) => typeof a.pageNumber === "number" && a.pageNumber > 0,
      )?.pageNumber;
      return {
        source: "selected_annotations",
        usedFallback: true,
        resolvedText: formatted,
        provenance: {
          source: "selected_annotations",
          count: validAnns.length,
          ...(firstPage ? { pageNumber: firstPage } : {}),
          preview: makePreview(validAnns[0]!.text || validAnns[0]!.comment || ""),
        },
        promptInjectionBlock: `## Resolved Target Context (From ${validAnns.length} Selected PDF Annotation${validAnns.length === 1 ? "" : "s"})\n${formatted}`,
      };
    }
  }

  // Step 5: Previous assistant reply in the active branch
  const lastReply = (candidates.lastReply ?? "").trim();
  if (lastReply) {
    const resolvedText = capFallbackText(lastReply, maxChars);
    return {
      source: "last_reply",
      usedFallback: true,
      resolvedText,
      provenance: {
        source: "last_reply",
        preview: makePreview(resolvedText),
      },
      promptInjectionBlock: `## Resolved Target Context (From Previous Assistant Reply)\n${resolvedText}`,
    };
  }

  // Step 6: OS clipboard text (ONLY when explicitly enabled for this skill)
  if (candidates.allowClipboard && (candidates.clipboardText ?? "").trim()) {
    const scrubbed = scrubClipboardText(candidates.clipboardText ?? "", maxChars);
    const anyRedacted = Boolean(scrubbed.secretsRedacted || candidates.clipboardSecretsRedacted);
    if (scrubbed.text) {
      const redactNote = anyRedacted
        ? "\n*(Note: Credential-like tokens in the clipboard were locally masked as `[REDACTED]`.)*"
        : "";
      return {
        source: "clipboard",
        usedFallback: true,
        resolvedText: scrubbed.text,
        provenance: {
          source: "clipboard",
          ...(anyRedacted ? { secretsRedacted: true } : {}),
          preview: scrubbed.previewText,
        },
        promptInjectionBlock: `## Resolved Target Context (From OS Clipboard)${redactNote}\n${scrubbed.text}`,
      };
    }
  }

  return {
    source: "explicit",
    usedFallback: false,
    resolvedText: "",
    promptInjectionBlock: "",
  };
}
