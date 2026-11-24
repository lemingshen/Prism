import type { CitationAnchor } from "./types";

/**
 * Rough token approximation (~4 chars per token for Latin text, ~1.5 chars per token for CJK).
 * Used for the real-time context budget pill display (FR-3.6).
 */
export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  const cjkMatches = trimmed.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjkCount = trimmed.length - cjkCount;
  return Math.max(1, Math.ceil(nonCjkCount / 4 + cjkCount / 1.5));
}

export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    if (Math.abs(m - Math.round(m)) < 0.005) {
      return `${Math.round(m)}M`;
    }
    return `${Number(m.toFixed(2))}M`;
  }
  if (tokens >= 1000) {
    const k = tokens / 1000;
    return `${k >= 10 ? Math.round(k) : k.toFixed(1)}k`;
  }
  return `${tokens}`;
}

export function deriveThreadTitle(prompt: string, maxLength = 42): string {
  const normalized = prompt.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "New chat";
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

export interface ParsedShortcut {
  accel: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

export const DEFAULT_TOGGLE_SHORTCUT = "Accel+J";

export function parseShortcutSpec(raw?: string): ParsedShortcut {
  const spec = (raw ?? "").trim() || DEFAULT_TOGGLE_SHORTCUT;
  const parts = spec
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  let accel = false;
  let shift = false;
  let alt = false;
  let key = "j";

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "accel" || lower === "cmd" || lower === "ctrl" || lower === "meta" || lower === "mod") {
      accel = true;
    } else if (lower === "shift") {
      shift = true;
    } else if (lower === "alt" || lower === "option" || lower === "opt") {
      alt = true;
    } else {
      key = lower;
    }
  }

  if (!accel && !alt) {
    accel = true;
  }
  return { accel, shift, alt, key };
}

export function normalizeShortcutSpec(raw?: string): string {
  const parsed = parseShortcutSpec(raw);
  const tokens: string[] = [];
  if (parsed.accel) tokens.push("Accel");
  if (parsed.shift) tokens.push("Shift");
  if (parsed.alt) tokens.push("Alt");
  tokens.push(parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key);
  return tokens.join("+");
}

export function formatShortcutLabel(raw: string | undefined, isMac: boolean): string {
  const parsed = parseShortcutSpec(raw);
  const keyDisplay = parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key;
  if (isMac) {
    return `${parsed.alt ? "⌥" : ""}${parsed.shift ? "⇧" : ""}${parsed.accel ? "⌘" : ""}${keyDisplay}`;
  }
  const tokens: string[] = [];
  if (parsed.accel) tokens.push("Ctrl");
  if (parsed.shift) tokens.push("Shift");
  if (parsed.alt) tokens.push("Alt");
  tokens.push(keyDisplay);
  return tokens.join("+");
}

export function isToggleSidebarShortcut(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  isMac: boolean,
  shortcutSpec: string = DEFAULT_TOGGLE_SHORTCUT,
): boolean {
  const parsed = parseShortcutSpec(shortcutSpec);
  const hasAccel = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (parsed.accel !== hasAccel) return false;
  if (parsed.shift !== Boolean(event.shiftKey)) return false;
  if (parsed.alt !== Boolean(event.altKey)) return false;
  return event.key.toLowerCase() === parsed.key;
}

export type InlineSegment =
  | { type: "text"; value: string }
  | { type: "strong"; value: string }
  | { type: "em"; value: string }
  | { type: "del"; value: string }
  | { type: "code"; value: string }
  | { type: "link"; label: string; href: string }
  | { type: "citation"; label: string; citation?: CitationAnchor };

/**
 * Splits a single line of Markdown text into styled inline segments (bold, italic,
 * strikethrough, inline code, safe http/https links, and interactive citation tokens).
 */
export function parseInlineSegments(
  line: string,
  citations: CitationAnchor[] = [],
): InlineSegment[] {
  const byIndex = new Map<string, CitationAnchor>();
  citations.forEach((cit, idx) => {
    byIndex.set(String(idx + 1), cit);
    if (cit.id) {
      byIndex.set(cit.id, cit);
    }
    if (cit.label) {
      byIndex.set(cit.label.toLowerCase(), cit);
    }
  });

  const tokenRegex =
    /(\[[^\]]+\]\((https?:\/\/[^\s)]+)\)|\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*\s][^*]*\*|\[(?:\d+|p\.\s*\d+)\])/g;
  const segments: InlineSegment[] = [];
  let lastIndex = 0;

  for (const match of line.matchAll(tokenRegex)) {
    const raw = match[0];
    const start = match.index ?? 0;
    if (start > lastIndex) {
      segments.push({ type: "text", value: line.slice(lastIndex, start) });
    }

    if (match[2]) {
      const linkMatch = raw.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        segments.push({ type: "link", label: linkMatch[1]!, href: linkMatch[2]! });
      } else {
        segments.push({ type: "text", value: raw });
      }
    } else if (raw.startsWith("**") && raw.endsWith("**")) {
      segments.push({ type: "strong", value: raw.slice(2, -2) });
    } else if (raw.startsWith("~~") && raw.endsWith("~~")) {
      segments.push({ type: "del", value: raw.slice(2, -2) });
    } else if (raw.startsWith("`") && raw.endsWith("`")) {
      segments.push({ type: "code", value: raw.slice(1, -1) });
    } else if (raw.startsWith("*") && raw.endsWith("*") && raw.length > 2) {
      segments.push({ type: "em", value: raw.slice(1, -1) });
    } else if (raw.startsWith("[") && raw.endsWith("]")) {
      const inner = raw.slice(1, -1).trim();
      const matched =
        byIndex.get(inner) ??
        byIndex.get(inner.toLowerCase()) ??
        citations.find((c) => `p. ${c.pageNumber}` === inner.toLowerCase());
      segments.push({
        type: "citation",
        label: matched?.label ?? inner,
        citation: matched,
      });
    }

    lastIndex = start + raw.length;
  }

  if (lastIndex < line.length) {
    segments.push({ type: "text", value: line.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: "text", value: line }];
}

export function clampSidebarWidth(width: number, min = 320, max = 680): number {
  if (!Number.isFinite(width)) {
    return 380;
  }
  return Math.min(max, Math.max(min, Math.round(width)));
}

export function createUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `prism-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
