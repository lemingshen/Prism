/**
 * Right-side Chat History Turn Navigator (Gemini-style minimap rail + hover outline popover).
 *
 * Pure TypeScript — zero DOM/Zotero dependencies, 100% unit-testable in Vitest.
 */

import type { ChatNode } from "../types";
import { getNodeMarkdownText } from "./tree";

export interface ChatTurnNavItem {
  id: string;
  /** 1-based user turn index in the active conversation path */
  turnIndex: number;
  /** Compact single-line label shown inside the floating navigator card */
  label: string;
  /** Full normalized single-line prompt text for tooltips / accessibility */
  fullText: string;
}

export interface ChatTurnNavLabelOptions {
  imageFallback?: string;
  turnFallback?: (turnIndex: number) => string;
  maxLabelLength?: number;
}

function normalizeInlineText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/```[\s\S]*?```/g, (block) => {
      const inner = block.replace(/^```[^\n]*\n?/, "").replace(/```$/, "").trim();
      return inner ? ` ${inner} ` : " ";
    })
    .replace(/\s+/g, " ")
    .trim();
}

function deriveUserTurnText(
  node: ChatNode,
  turnIndex: number,
  options?: ChatTurnNavLabelOptions,
): string {
  const inline = normalizeInlineText(getNodeMarkdownText(node));
  if (inline) {
    return inline;
  }

  const commandLabels = (node.attachedCommands ?? [])
    .map((cmd) => (cmd.trigger || cmd.label || "").trim())
    .filter(Boolean);
  if (commandLabels.length > 0) {
    return commandLabels.join(" ");
  }

  const mentionLabels = (node.attachedMentions ?? [])
    .map((m) => `@${(m.label || "").trim()}`)
    .filter((s) => s.length > 1);
  if (mentionLabels.length > 0) {
    return mentionLabels.join(" ");
  }

  const quoteText = (node.attachedQuotes ?? [])
    .map((q) => normalizeInlineText(q.text || ""))
    .find(Boolean);
  if (quoteText) {
    return `“${quoteText}”`;
  }

  const fileNames = node.parts
    .filter((p): p is Extract<ChatNode["parts"][number], { type: "file_ref" }> => p.type === "file_ref")
    .map((p) => p.name.trim())
    .filter(Boolean);
  if (fileNames.length > 0) {
    return fileNames.join(", ");
  }

  const hasImagePart =
    node.parts.some((p) => p.type === "media_ref" || p.type === "pdf_crop_ref") ||
    Boolean(node.ephemeralImages && node.ephemeralImages.length > 0);
  if (hasImagePart) {
    return options?.imageFallback?.trim() || "Image attachment";
  }

  if (options?.turnFallback) {
    return options.turnFallback(turnIndex);
  }
  return `Turn ${turnIndex}`;
}

/**
 * Extracts ordered user turns from the active conversation branch for the right-side navigator.
 */
export function extractChatTurnNavItems(
  activePath: readonly ChatNode[],
  options?: ChatTurnNavLabelOptions,
): ChatTurnNavItem[] {
  const maxLen = Math.max(16, Math.round(options?.maxLabelLength ?? 72));
  const items: ChatTurnNavItem[] = [];
  let turnIndex = 0;

  for (const node of activePath) {
    if (node.role !== "user" || node.kind === "compaction") {
      continue;
    }
    turnIndex += 1;
    const fullText = deriveUserTurnText(node, turnIndex, options);
    const label =
      fullText.length > maxLen ? `${fullText.slice(0, maxLen - 1).trimEnd()}…` : fullText;
    items.push({
      id: node.id,
      turnIndex,
      label,
      fullText,
    });
  }

  return items;
}

export interface TurnOffsetEntry {
  id: string;
  /** Offset top (in px) relative to the top of the scrollable chat content */
  top: number;
}

/**
 * Determines which user turn is currently active based on scroll position and measured offsets.
 */
export function resolveActiveTurnIdFromPositions(
  entries: readonly TurnOffsetEntry[],
  scrollTop: number,
  viewportHeight: number,
  scrollHeight: number,
): string | null {
  if (entries.length === 0) {
    return null;
  }
  if (entries.length === 1) {
    return entries[0]!.id;
  }

  const safeScrollTop = Math.max(0, Number.isFinite(scrollTop) ? scrollTop : 0);
  const safeViewport = Math.max(0, Number.isFinite(viewportHeight) ? viewportHeight : 0);
  const safeScrollHeight = Math.max(0, Number.isFinite(scrollHeight) ? scrollHeight : 0);
  const isScrollable = safeScrollHeight > safeViewport + 24;

  // At the very top of the thread, always highlight the first turn
  if (safeScrollTop <= 8) {
    return entries[0]!.id;
  }

  // When scrolled to the very bottom of a scrollable thread, highlight the latest turn
  if (isScrollable && safeScrollTop + safeViewport >= safeScrollHeight - 24) {
    return entries[entries.length - 1]!.id;
  }

  // Reading anchor sits comfortably in the upper quarter of the visible chat viewport
  const anchorY = safeScrollTop + Math.min(120, Math.max(36, safeViewport * 0.25));
  let activeId = entries[0]!.id;
  for (const entry of entries) {
    if (entry.top <= anchorY) {
      activeId = entry.id;
    } else {
      break;
    }
  }
  return activeId;
}
