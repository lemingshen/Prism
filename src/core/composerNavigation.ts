/**
 * Gecko / Zotero `chrome://` caret navigation handler for `contenteditable` editors
 * (TipTap / ProseMirror).
 *
 * Inside Zotero 7–10 (Firefox ESR 115–140), `chrome://` iframes share a chrome docShell with
 * Zotero's XUL window. ProseMirror intentionally leaves `event.defaultPrevented === false` on
 * normal arrow-key text motion so the browser moves the caret natively — which lets Gecko's
 * chrome/XUL system-group default handler intercept the unprevented direction key and steal
 * focus out of the `contenteditable` surface (even when bubble-phase `stopPropagation()` is used).
 *
 * Running this handler after ProseMirror's own keymap/captureKeyDown (when `!event.defaultPrevented`)
 * moves the DOM selection programmatically, clamps it strictly inside `editorRoot`, keeps the caret
 * scrolled into view, retains focus, and calls `event.preventDefault()` + `event.stopPropagation()`
 * so Gecko's chrome default action never fires.
 */

export type ComposerNavigationKey =
  | "ArrowLeft"
  | "ArrowRight"
  | "ArrowUp"
  | "ArrowDown"
  | "Home"
  | "End"
  | "PageUp"
  | "PageDown";

export interface ComposerNavigationKeyInput {
  key: string;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
}

export type ComposerNavigationAction =
  | {
      kind: "collapse-to-edge";
      edge: "start" | "end";
    }
  | {
      kind: "modify";
      alter: "move" | "extend";
      direction: "left" | "right" | "backward" | "forward";
      granularity: "character" | "word" | "line" | "lineboundary";
      collapseFirst?: "start" | "end";
    }
  | {
      kind: "paragraph-boundary";
      alter: "move" | "extend";
      direction: "backward" | "forward";
    }
  | {
      kind: "doc-boundary";
      alter: "move" | "extend";
      edge: "start" | "end";
    };

const NAVIGATION_KEYS = new Set<string>([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

export function isComposerNavigationKey(key: string): key is ComposerNavigationKey {
  return NAVIGATION_KEYS.has(key);
}

/**
 * Resolves the platform-native caret movement action for a direction / navigation keystroke.
 * Returns `null` when the key should be ignored (non-navigation key, IME composition, or
 * multi-modifier Zotero/OS shortcuts such as `Cmd+Opt+Arrow` tab switching on macOS).
 */
export function resolveComposerNavigationAction(
  event: ComposerNavigationKeyInput,
  options: { isMac: boolean; selectionCollapsed: boolean },
): ComposerNavigationAction | null {
  if (event.isComposing || event.keyCode === 229) {
    return null;
  }
  if (!isComposerNavigationKey(event.key)) {
    return null;
  }

  const meta = Boolean(event.metaKey);
  const alt = Boolean(event.altKey);
  const ctrl = Boolean(event.ctrlKey);
  const shift = Boolean(event.shiftKey);

  // Never hijack multi-modifier window/tab shortcuts (e.g. macOS Cmd+Opt+Left/Right tab cycling)
  if ((meta && alt) || (ctrl && alt) || (meta && ctrl)) {
    return null;
  }

  const { isMac, selectionCollapsed } = options;
  const alter: "move" | "extend" = shift ? "extend" : "move";

  switch (event.key) {
    case "ArrowLeft":
    case "ArrowRight": {
      const isRight = event.key === "ArrowRight";
      if (isMac && meta) {
        return {
          kind: "modify",
          alter,
          direction: isRight ? "forward" : "backward",
          granularity: "lineboundary",
        };
      }
      if ((isMac && alt) || (!isMac && ctrl)) {
        return {
          kind: "modify",
          alter,
          direction: isRight ? "right" : "left",
          granularity: "word",
        };
      }
      if (!shift && !selectionCollapsed && !meta && !alt && !ctrl) {
        return {
          kind: "collapse-to-edge",
          edge: isRight ? "end" : "start",
        };
      }
      return {
        kind: "modify",
        alter,
        direction: isRight ? "right" : "left",
        granularity: "character",
      };
    }

    case "ArrowUp":
    case "ArrowDown": {
      const isDown = event.key === "ArrowDown";
      if (isMac && meta) {
        return {
          kind: "doc-boundary",
          alter,
          edge: isDown ? "end" : "start",
        };
      }
      if ((isMac && alt) || (!isMac && ctrl)) {
        return {
          kind: "paragraph-boundary",
          alter,
          direction: isDown ? "forward" : "backward",
        };
      }
      return {
        kind: "modify",
        alter,
        direction: isDown ? "forward" : "backward",
        granularity: "line",
        collapseFirst: !shift && !selectionCollapsed ? (isDown ? "end" : "start") : undefined,
      };
    }

    case "Home":
    case "End": {
      const isEnd = event.key === "End";
      if (isMac || ctrl) {
        return {
          kind: "doc-boundary",
          alter,
          edge: isEnd ? "end" : "start",
        };
      }
      return {
        kind: "modify",
        alter,
        direction: isEnd ? "forward" : "backward",
        granularity: "lineboundary",
      };
    }

    case "PageUp":
    case "PageDown": {
      return {
        kind: "doc-boundary",
        alter,
        edge: event.key === "PageDown" ? "end" : "start",
      };
    }
  }
}

function findBoundaryPosition(
  editorRoot: HTMLElement,
  edge: "start" | "end",
): { node: Node; offset: number } {
  const doc = editorRoot.ownerDocument;
  const walker = doc.createTreeWalker(editorRoot, 4 /* NodeFilter.SHOW_TEXT */);
  let firstText: Text | null = null;
  let lastText: Text | null = null;
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    if (!firstText) {
      firstText = textNode;
    }
    lastText = textNode;
    current = walker.nextNode();
  }
  if (edge === "start") {
    if (firstText) return { node: firstText, offset: 0 };
    return { node: editorRoot, offset: 0 };
  }
  if (lastText) {
    return { node: lastText, offset: lastText.data.length };
  }
  return { node: editorRoot, offset: editorRoot.childNodes.length };
}

function isSelectionContainedIn(sel: Selection, root: HTMLElement): boolean {
  if (!sel.focusNode || !sel.anchorNode) return false;
  return root.contains(sel.focusNode) && root.contains(sel.anchorNode);
}

function restoreSelectionSnapshot(
  sel: Selection,
  snapshot: {
    anchorNode: Node | null;
    anchorOffset: number;
    focusNode: Node | null;
    focusOffset: number;
  },
): void {
  if (!snapshot.anchorNode || !snapshot.focusNode) return;
  try {
    if (typeof sel.setBaseAndExtent === "function") {
      sel.setBaseAndExtent(
        snapshot.anchorNode,
        snapshot.anchorOffset,
        snapshot.focusNode,
        snapshot.focusOffset,
      );
      return;
    }
    sel.collapse(snapshot.anchorNode, snapshot.anchorOffset);
    if (
      (snapshot.anchorNode !== snapshot.focusNode ||
        snapshot.anchorOffset !== snapshot.focusOffset) &&
      typeof sel.extend === "function"
    ) {
      sel.extend(snapshot.focusNode, snapshot.focusOffset);
    }
  } catch {
    // Ignore stale node restoration errors
  }
}

function scrollCaretIntoContainer(scrollContainer: HTMLElement | null, sel: Selection): void {
  if (!scrollContainer || scrollContainer.scrollHeight <= scrollContainer.clientHeight) {
    return;
  }
  if (sel.rangeCount === 0) return;
  try {
    const range = sel.getRangeAt(0).cloneRange();
    range.collapse(false);
    let rect = range.getBoundingClientRect();
    if (rect.height === 0 && rect.top === 0 && rect.bottom === 0) {
      const clientRects = range.getClientRects();
      if (clientRects && clientRects.length > 0) {
        rect = clientRects[0]!;
      } else {
        const focusEl =
          sel.focusNode?.nodeType === 1
            ? (sel.focusNode as HTMLElement)
            : sel.focusNode?.parentElement;
        if (focusEl) {
          rect = focusEl.getBoundingClientRect();
        }
      }
    }
    if (!rect || (rect.top === 0 && rect.bottom === 0 && rect.height === 0)) {
      return;
    }
    const containerRect = scrollContainer.getBoundingClientRect();
    const pad = 4;
    if (rect.top < containerRect.top + pad) {
      scrollContainer.scrollTop -= containerRect.top + pad - rect.top;
    } else if (rect.bottom > containerRect.bottom - pad) {
      scrollContainer.scrollTop += rect.bottom - (containerRect.bottom - pad);
    }
  } catch {
    // Ignore DOM geometry errors
  }
}

export function detectMacPlatform(nav?: Pick<Navigator, "platform" | "userAgent">): boolean {
  const source = nav ?? (typeof navigator !== "undefined" ? navigator : undefined);
  const hint = `${source?.platform ?? ""} ${source?.userAgent ?? ""}`;
  return /mac|iphone|ipad|ipod/i.test(hint);
}

/**
 * Executes Gecko-safe caret navigation inside `editorRoot`, clamping the selection inside
 * `editorRoot`, scrolling the caret into view, keeping focus locked on `editorRoot`, and
 * suppressing Gecko's chrome default action via `event.preventDefault()`.
 *
 * Returns `true` when the keystroke was handled.
 */
export function applyComposerCaretNavigation(params: {
  editorRoot: HTMLElement;
  scrollContainer?: HTMLElement | null;
  event: KeyboardEvent;
  isMac?: boolean;
}): boolean {
  const { editorRoot, scrollContainer = null, event } = params;
  if (event.defaultPrevented) {
    return false;
  }

  const doc = editorRoot.ownerDocument;
  const win = doc?.defaultView;
  const sel = win?.getSelection?.();
  if (!sel) {
    return false;
  }

  const isMac = params.isMac ?? detectMacPlatform(win?.navigator);
  const action = resolveComposerNavigationAction(event, {
    isMac,
    selectionCollapsed: sel.isCollapsed,
  });
  if (!action) {
    return false;
  }

  const before = {
    anchorNode: sel.anchorNode,
    anchorOffset: sel.anchorOffset,
    focusNode: sel.focusNode,
    focusOffset: sel.focusOffset,
  };

  // Ensure we start from a selection inside editorRoot
  if (!isSelectionContainedIn(sel, editorRoot)) {
    const startPos = findBoundaryPosition(editorRoot, "end");
    try {
      sel.collapse(startPos.node, startPos.offset);
    } catch {
      // Ignore selection initialization failures
    }
  }

  const safeModify = (
    alter: "move" | "extend",
    direction: "left" | "right" | "backward" | "forward",
    granularity: "character" | "word" | "line" | "lineboundary",
  ): void => {
    try {
      if (typeof sel.modify === "function") {
        sel.modify(alter, direction, granularity);
      }
    } catch {
      // Ignore unsupported granularity on non-Gecko engines
    }
  };

  const collapseToRangeEdge = (edge: "start" | "end"): void => {
    if (sel.rangeCount === 0) return;
    try {
      const range = sel.getRangeAt(0);
      if (edge === "start") {
        sel.collapse(range.startContainer, range.startOffset);
      } else {
        sel.collapse(range.endContainer, range.endOffset);
      }
    } catch {
      // Ignore range collapse failure
    }
  };

  switch (action.kind) {
    case "collapse-to-edge": {
      collapseToRangeEdge(action.edge);
      break;
    }
    case "modify": {
      if (action.collapseFirst) {
        collapseToRangeEdge(action.collapseFirst);
      }
      safeModify(action.alter, action.direction, action.granularity);
      break;
    }
    case "paragraph-boundary": {
      const prevNode = sel.focusNode;
      const prevOffset = sel.focusOffset;
      safeModify(action.alter, action.direction, "lineboundary");
      if (sel.focusNode === prevNode && sel.focusOffset === prevOffset) {
        safeModify(action.alter, action.direction, "line");
        safeModify(action.alter, action.direction, "lineboundary");
      }
      break;
    }
    case "doc-boundary": {
      const target = findBoundaryPosition(editorRoot, action.edge);
      try {
        if (action.alter === "extend" && typeof sel.extend === "function") {
          sel.extend(target.node, target.offset);
        } else {
          sel.collapse(target.node, target.offset);
        }
      } catch {
        // Ignore boundary move failures
      }
      break;
    }
  }

  // Clamp selection strictly inside `editorRoot` so boundary hits never bleed focus out
  if (!isSelectionContainedIn(sel, editorRoot)) {
    if (before.anchorNode && before.focusNode && editorRoot.contains(before.focusNode)) {
      restoreSelectionSnapshot(sel, before);
    } else {
      const fallbackEdge =
        event.key === "ArrowLeft" || event.key === "ArrowUp" || event.key === "Home" || event.key === "PageUp"
          ? "start"
          : "end";
      const clamped = findBoundaryPosition(editorRoot, fallbackEdge);
      try {
        sel.collapse(clamped.node, clamped.offset);
      } catch {
        // Ignore clamp failure
      }
    }
  }

  scrollCaretIntoContainer(scrollContainer, sel);

  if (doc.activeElement !== editorRoot && !editorRoot.contains(doc.activeElement)) {
    try {
      editorRoot.focus({ preventScroll: true });
    } catch {
      editorRoot.focus();
    }
  }

  event.preventDefault();
  event.stopPropagation();
  return true;
}
