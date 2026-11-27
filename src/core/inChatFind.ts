/**
 * In-chat find (Ctrl/Cmd+F) utilities for searching and highlighting matches within the active
 * conversation branch.
 *
 * Uses direct DOM `TreeWalker` + `Range` / `splitText` wrapping (`<mark class="prism-inchat-find-mark">`)
 * with clean unwrap & `normalize()` teardown — never `innerHTML` — so Zotero's Gecko `nsTreeSanitizer`,
 * inline citation chips, code copy handlers, KaTeX formulas, and SVG diagrams remain 100% intact.
 */

export const IN_CHAT_FIND_MARK_CLASS = "prism-inchat-find-mark";
export const MAX_IN_CHAT_FIND_MATCHES = 2000;

export interface TextMatchRange {
  start: number;
  end: number;
}

export interface InChatFindMatchOptions {
  caseSensitive?: boolean;
  maxMatches?: number;
}

/**
 * Matches `Cmd+F` on macOS or `Ctrl+F` on Windows/Linux (strictly without Shift/Alt, so
 * `Cmd/Ctrl+Shift+F` remains dedicated to cross-chat history search).
 */
export function isInChatFindShortcut(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
  isMac: boolean,
): boolean {
  const hasAccel = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!hasAccel || event.shiftKey || event.altKey) {
    return false;
  }
  return event.key.toLowerCase() === "f";
}

/**
 * Matches standard "Find Next" / "Find Previous" shortcuts (`Cmd/Ctrl+G`, `Cmd/Ctrl+Shift+G`,
 * `F3`, `Shift+F3`) when the in-chat find bar is open.
 */
export function isInChatFindAgainShortcut(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
  isMac: boolean,
): "next" | "prev" | null {
  if (event.altKey) return null;
  if (event.key === "F3" && !event.metaKey && !event.ctrlKey) {
    return event.shiftKey ? "prev" : "next";
  }
  const hasAccel = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (hasAccel && event.key.toLowerCase() === "g") {
    return event.shiftKey ? "prev" : "next";
  }
  return null;
}

/**
 * Finds all non-overlapping substring match ranges within `text`.
 */
export function findTextMatchRanges(
  text: string,
  query: string,
  options: InChatFindMatchOptions = {},
): TextMatchRange[] {
  if (!text || !query) {
    return [];
  }
  const caseSensitive = Boolean(options.caseSensitive);
  const maxMatches = Math.max(1, options.maxMatches ?? MAX_IN_CHAT_FIND_MATCHES);
  const haystack = caseSensitive ? text : text.toLocaleLowerCase();
  const needle = caseSensitive ? query : query.toLocaleLowerCase();
  if (!needle) {
    return [];
  }

  const ranges: TextMatchRange[] = [];
  let cursor = 0;
  const stepLen = needle.length;
  while (cursor <= haystack.length - stepLen && ranges.length < maxMatches) {
    const idx = haystack.indexOf(needle, cursor);
    if (idx === -1) {
      break;
    }
    ranges.push({ start: idx, end: idx + stepLen });
    cursor = idx + stepLen;
  }
  return ranges;
}

/**
 * Cycles the active match index with wrap-around across `[0, totalMatches - 1]`.
 * Returns `-1` when `totalMatches <= 0`.
 */
export function stepInChatMatchIndex(
  currentIndex: number,
  totalMatches: number,
  delta: 1 | -1,
): number {
  if (totalMatches <= 0) {
    return -1;
  }
  if (currentIndex < 0 || currentIndex >= totalMatches) {
    return delta > 0 ? 0 : totalMatches - 1;
  }
  return (currentIndex + delta + totalMatches) % totalMatches;
}

/**
 * Extracts a clean single-line seed query from the user's current text selection (e.g. when
 * pressing `Ctrl/Cmd+F` while a word/phrase is highlighted in the conversation).
 */
export function extractSeedQueryFromSelection(selectedText: string | null | undefined): string {
  if (!selectedText) return "";
  const cleaned = selectedText.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length > 120) {
    return "";
  }
  return cleaned;
}

const SKIP_ELEMENT_SELECTOR = [
  "script",
  "style",
  "noscript",
  "svg",
  "input",
  "textarea",
  "select",
  "button",
  ".katex-mathml",
  ".prism-inline-edit-box",
  ".prism-live-composer",
  ".ProseMirror",
  ".prism-citation-chip",
  ".prism-citation-popover",
  ".prism-user-actions",
  ".prism-msg-actions",
  ".prism-msg-header",
  ".prism-more-menu",
  ".prism-diagram-stage",
  ".prism-code-copy",
  "[aria-hidden='true']",
  `.${IN_CHAT_FIND_MARK_CLASS}`,
].join(",");

/**
 * Unwraps all `<mark class="prism-inchat-find-mark">` highlights inside `root` and merges
 * adjacent split text nodes back to their original DOM structure.
 */
export function clearInChatFindHighlights(root: ParentNode | null): void {
  if (!root) return;
  const marks = Array.from(root.querySelectorAll(`mark.${IN_CHAT_FIND_MARK_CLASS}`));
  if (marks.length === 0) return;

  const parentsToNormalize = new Set<Node>();
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    const text = mark.ownerDocument.createTextNode(mark.textContent ?? "");
    parent.replaceChild(text, mark);
    parentsToNormalize.add(parent);
  }
  for (const parent of parentsToNormalize) {
    if ("normalize" in parent && typeof parent.normalize === "function") {
      parent.normalize();
    }
  }
}

/**
 * Walks visible message text nodes under `root` and wraps every match for `query` in
 * `<mark class="prism-inchat-find-mark">`. Always clears any prior marks first.
 */
export function applyInChatFindHighlights(
  root: HTMLElement | null,
  query: string,
  options: InChatFindMatchOptions = {},
): HTMLElement[] {
  clearInChatFindHighlights(root);
  if (!root || !query) {
    return [];
  }

  const maxMatches = Math.max(1, options.maxMatches ?? MAX_IN_CHAT_FIND_MATCHES);
  const doc = root.ownerDocument;
  const textNodes: Text[] = [];

  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */, {
    acceptNode(node: Node): number {
      const value = node.nodeValue;
      if (!value || !value.trim()) {
        return 2 /* NodeFilter.FILTER_REJECT */;
      }
      const parentEl = node.parentElement;
      if (!parentEl) {
        return 2;
      }
      if (parentEl.closest(SKIP_ELEMENT_SELECTOR)) {
        return 2;
      }
      return 1 /* NodeFilter.FILTER_ACCEPT */;
    },
  });

  let current = walker.nextNode();
  while (current) {
    textNodes.push(current as Text);
    current = walker.nextNode();
  }

  const createdMarks: HTMLElement[] = [];
  let remaining = maxMatches;

  for (const textNode of textNodes) {
    if (remaining <= 0) break;
    const text = textNode.nodeValue ?? "";
    const ranges = findTextMatchRanges(text, query, {
      caseSensitive: options.caseSensitive,
      maxMatches: remaining,
    });
    if (ranges.length === 0) continue;

    // Split from end to start so earlier offsets remain valid on `textNode`
    const nodeMarks: HTMLElement[] = [];
    for (let i = ranges.length - 1; i >= 0; i -= 1) {
      const range = ranges[i]!;
      const matchTextNode = textNode.splitText(range.start);
      matchTextNode.splitText(range.end - range.start);
      const mark = doc.createElement("mark");
      mark.className = IN_CHAT_FIND_MARK_CLASS;
      matchTextNode.parentNode?.replaceChild(mark, matchTextNode);
      mark.appendChild(matchTextNode);
      nodeMarks.push(mark);
    }
    nodeMarks.reverse();
    createdMarks.push(...nodeMarks);
    remaining -= nodeMarks.length;
  }

  return createdMarks;
}

/**
 * Marks `marks[activeIndex]` as `.is-active`, expands any collapsed `<details>` ancestors
 * (such as thinking blocks or Markdown disclosures), and optionally scrolls it to center.
 */
export function activateInChatFindMatch(
  marks: HTMLElement[],
  activeIndex: number,
  options: { scroll?: boolean; behavior?: ScrollBehavior } = {},
): HTMLElement | null {
  for (let i = 0; i < marks.length; i += 1) {
    marks[i]?.classList.toggle("is-active", i === activeIndex);
  }
  if (activeIndex < 0 || activeIndex >= marks.length) {
    return null;
  }
  const target = marks[activeIndex] ?? null;
  if (!target) {
    return null;
  }

  // Ensure matches inside collapsed `<details>` (reasoning trace / disclosure) become visible
  let ancestor: HTMLElement | null = target.parentElement;
  while (ancestor) {
    if (ancestor.tagName === "DETAILS") {
      const detailsEl = ancestor as HTMLDetailsElement;
      if (!detailsEl.open) {
        detailsEl.open = true;
      }
    }
    ancestor = ancestor.parentElement;
  }

  if (options.scroll !== false && typeof target.scrollIntoView === "function") {
    try {
      target.scrollIntoView({
        behavior: options.behavior ?? "smooth",
        block: "center",
        inline: "nearest",
      });
    } catch {
      target.scrollIntoView();
    }
  }
  return target;
}
