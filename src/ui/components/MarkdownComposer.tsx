import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { renderLatexToMathMlHtml } from "../../core/markdown/latexMath";
import { hasRichMarkdownPreviewContent } from "../../core/markdown/parser";
import {
  detectBlockPrefixTrigger,
  detectInlineTrigger,
  domNodeToMarkdown,
  markdownToTyporaHtml,
  renderTyporaBlockMathHtml,
  renderTyporaCodeBlockHtml,
  renderTyporaInlineMathHtml,
  ZERO_WIDTH_SPACE,
  type MinimalDomNode,
} from "../../core/markdown/typoraCodec";
import { extractAtMentionQuery } from "../../core/mentions";
import type { CitationAnchor, MentionCandidate } from "../../core/types";
import { createUuid } from "../../core/uiHelpers";
import { CloseIcon } from "./Icons";
import { MathFormula } from "./MarkdownRenderer";
import { MentionPicker, type MentionFilterTab } from "./MentionPicker";

export interface DraftMediaAttachment {
  id: string;
  mimeType: string;
  dataBase64: string;
  dataUrl: string;
  name: string;
  byteSize: number;
  pdfCropRef?: {
    attachmentKey: string;
    pageIndex: number;
    rect: [number, number, number, number];
  };
}

export interface ComposerFocusHandle {
  focus: () => void;
}

const MAX_IMAGE_DIM = 1600;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB raw guardrail (FR-2.4)

/**
 * Compresses/normalizes pasted or dropped images cleanly using an offscreen canvas when oversized,
 * keeping multimodal payloads fast and WebDAV-friendly (FR-2.4 & FR-3.5).
 */
export async function processImageFileToAttachment(
  file: File,
): Promise<DraftMediaAttachment | null> {
  if (!file.type.startsWith("image/")) {
    return null;
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });

  const mimeType = file.type || "image/png";
  const match = rawDataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;

  let finalMime = match[1] ?? mimeType;
  let finalBase64 = match[2] ?? "";
  let finalDataUrl = rawDataUrl;

  if (file.size > 600_000 && finalMime !== "image/gif") {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("Image decode failed"));
        el.src = rawDataUrl;
      });
      const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, w, h);
        const compressedUrl = canvas.toDataURL("image/jpeg", 0.86);
        const cMatch = compressedUrl.match(/^data:([^;]+);base64,(.+)$/);
        if (cMatch && cMatch[2] && cMatch[2].length < finalBase64.length) {
          finalMime = cMatch[1]!;
          finalBase64 = cMatch[2]!;
          finalDataUrl = compressedUrl;
        }
      }
    } catch {
      // Keep original image if canvas compression is unavailable
    }
  }

  const approxBytes = Math.round((finalBase64.length * 3) / 4);
  if (approxBytes > MAX_IMAGE_BYTES) {
    return null;
  }

  return {
    id: `img-${createUuid().slice(0, 12)}`,
    mimeType: finalMime,
    dataBase64: finalBase64,
    dataUrl: finalDataUrl,
    name: file.name || "Pasted image",
    byteSize: approxBytes,
  };
}

function createElementFromHtml(html: string): HTMLElement | null {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  return tpl.content.firstElementChild as HTMLElement | null;
}

function placeCaretAtStart(el: Node): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  if (el.nodeType === Node.TEXT_NODE) {
    range.setStart(el, 0);
  } else {
    range.setStart(el, 0);
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function placeCaretAtEnd(el: Node): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function placeCaretAfterNode(node: Node): void {
  const sel = window.getSelection();
  if (!sel || !node.parentNode) return;
  const next = node.nextSibling;
  const range = document.createRange();
  if (next && next.nodeType === Node.TEXT_NODE) {
    const text = next as Text;
    const offset = text.data.startsWith(ZERO_WIDTH_SPACE) ? 1 : 0;
    range.setStart(text, Math.min(offset, text.data.length));
  } else {
    const zw = document.createTextNode(ZERO_WIDTH_SPACE);
    node.parentNode.insertBefore(zw, next);
    range.setStart(zw, 1);
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function findAncestor(
  start: Node | null,
  root: HTMLElement,
  predicate: (el: HTMLElement) => boolean,
): HTMLElement | null {
  let cur: Node | null = start;
  while (cur && cur !== root) {
    if (cur.nodeType === Node.ELEMENT_NODE && predicate(cur as HTMLElement)) {
      return cur as HTMLElement;
    }
    cur = cur.parentNode;
  }
  return null;
}

function getCurrentBlockElement(node: Node | null, root: HTMLElement): HTMLElement | null {
  let cur: Node | null = node;
  let lastEl: HTMLElement | null = null;
  while (cur && cur !== root) {
    if (cur.nodeType === Node.ELEMENT_NODE) {
      const el = cur as HTMLElement;
      const tag = el.tagName.toUpperCase();
      if (
        tag === "P" ||
        tag === "DIV" ||
        tag === "LI" ||
        /^H[1-6]$/.test(tag) ||
        tag === "BLOCKQUOTE"
      ) {
        return el;
      }
      lastEl = el;
    }
    cur = cur.parentNode;
  }
  return lastEl;
}

function isCaretAtStartOfElement(range: Range, el: HTMLElement): boolean {
  if (!range.collapsed) return false;
  const preRange = document.createRange();
  preRange.selectNodeContents(el);
  preRange.setEnd(range.startContainer, range.startOffset);
  const textBefore = preRange.toString().replace(/\u200B/g, "");
  return textBefore.length === 0;
}

interface ActiveMathEdit {
  element: HTMLElement;
  display: "inline" | "block";
  latex: string;
  isNew: boolean;
}

export interface MarkdownComposerProps {
  value: string;
  placeholder: string;
  liveMode: boolean;
  images?: DraftMediaAttachment[];
  maxHeightPx?: number;
  resizable?: boolean;
  resizeDirection?: "top" | "bottom";
  persistHeightKey?: string;
  autoFocus?: boolean;
  focusHandleRef?: { current: ComposerFocusHandle | null };
  mentionCandidates?: MentionCandidate[];
  mentionLoading?: boolean;
  onSearchMentions?: (query: string) => void;
  onSelectMention?: (candidate: MentionCandidate) => void;
  onChange: (next: string) => void;
  onSubmit: () => void;
  onEscape?: () => void;
  onToggleLiveMode?: () => void;
  onAddImages?: (items: DraftMediaAttachment[]) => void;
  onRemoveImage?: (id: string) => void;
  onOpenImage?: (src: string, alt: string) => void;
  onOpenUrl?: (url: string) => void;
  onCopy?: (text: string) => void;
  onJumpToCitation?: (citation: CitationAnchor) => void;
}

const MIN_COMPOSER_HEIGHT_PX = 28;
const MAX_COMPOSER_HEIGHT_PX = 520;

function readPersistedHeight(key?: string): number | null {
  if (!key) return null;
  try {
    const raw = window.localStorage?.getItem(key);
    if (!raw) return null;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= MIN_COMPOSER_HEIGHT_PX && parsed <= MAX_COMPOSER_HEIGHT_PX) {
      return Math.round(parsed);
    }
  } catch {
    // Ignore storage unavailability
  }
  return null;
}

function writePersistedHeight(key: string | undefined, heightPx: number | null): void {
  if (!key) return;
  try {
    if (heightPx === null) {
      window.localStorage?.removeItem(key);
    } else {
      window.localStorage?.setItem(key, String(Math.round(heightPx)));
    }
  } catch {
    // Ignore storage unavailability
  }
}

export function MarkdownComposer({
  value,
  placeholder,
  liveMode,
  images = [],
  maxHeightPx = 180,
  resizable = false,
  resizeDirection = "top",
  persistHeightKey,
  autoFocus = false,
  focusHandleRef,
  mentionCandidates = [],
  mentionLoading = false,
  onSearchMentions,
  onSelectMention,
  onChange,
  onSubmit,
  onEscape,
  onToggleLiveMode,
  onAddImages,
  onRemoveImage,
  onOpenImage,
}: MarkdownComposerProps): JSX.Element {
  const editorRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const mathInputRef = useRef<HTMLInputElement>(null);

  const lastSyncedMdRef = useRef<string>("");
  const isComposingRef = useRef<boolean>(false);
  const mentionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isDragOver, setIsDragOver] = useState(false);
  const [activeMathEdit, setActiveMathEdit] = useState<ActiveMathEdit | null>(null);
  const [mentionState, setMentionState] = useState<{
    query: string;
    startOffset: number;
    endOffset: number;
    mode: "typora" | "source";
    textNode?: Text;
  } | null>(null);
  const [mentionFilter, setMentionFilter] = useState<MentionFilterTab>("all");
  const [mentionIndex, setMentionIndex] = useState<number>(0);
  const [customHeightPx, setCustomHeightPx] = useState<number | null>(() =>
    readPersistedHeight(persistHeightKey),
  );
  const [isResizing, setIsResizing] = useState(false);

  const visibleMentionCandidates = useMemo(() => {
    if (mentionFilter === "all") return mentionCandidates;
    if (mentionFilter === "pdf") {
      return mentionCandidates.filter((c) => c.kind === "pdf" || c.kind === "snapshot");
    }
    return mentionCandidates.filter((c) => c.kind === mentionFilter);
  }, [mentionCandidates, mentionFilter]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionState?.query, mentionFilter, mentionCandidates.length]);

  useEffect(() => {
    return () => {
      if (mentionTimerRef.current !== null) {
        clearTimeout(mentionTimerRef.current);
      }
    };
  }, []);

  const focusEditor = useCallback(() => {
    if (liveMode) {
      const el = editorRef.current;
      if (!el) return;
      el.focus();
      placeCaretAtEnd(el);
    } else {
      sourceRef.current?.focus();
    }
  }, [liveMode]);

  useEffect(() => {
    if (focusHandleRef) {
      focusHandleRef.current = { focus: focusEditor };
    }
    return () => {
      if (focusHandleRef) {
        focusHandleRef.current = null;
      }
    };
  }, [focusHandleRef, focusEditor]);

  useEffect(() => {
    if (autoFocus) {
      setTimeout(() => focusEditor(), 20);
    }
  }, [autoFocus, focusEditor]);

  // Hydrate Typora WYSIWYG DOM ONLY when external `value` differs from our live DOM (zero cursor jump!)
  useEffect(() => {
    if (!liveMode) {
      setActiveMathEdit(null);
      return;
    }
    const el = editorRef.current;
    if (!el) return;
    if (value !== lastSyncedMdRef.current || (value === "" && el.innerHTML !== "")) {
      el.innerHTML = markdownToTyporaHtml(value);
      lastSyncedMdRef.current = value;
    }
  }, [value, liveMode]);

  // Auto-size Source Mode textarea when user hasn't pinned a custom height
  useEffect(() => {
    if (liveMode) return;
    const ta = sourceRef.current;
    if (!ta) return;
    if (customHeightPx !== null) {
      ta.style.height = `${customHeightPx}px`;
      return;
    }
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, maxHeightPx)}px`;
  }, [value, liveMode, maxHeightPx, customHeightPx]);

  const handleResetHeight = useCallback(() => {
    setCustomHeightPx(null);
    writePersistedHeight(persistHeightKey, null);
  }, [persistHeightKey]);

  const handleResizePointerDown = useCallback(
    (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();

      const activeSurface = liveMode ? editorRef.current : sourceRef.current;
      const startHeight =
        customHeightPx ?? Math.round(activeSurface?.getBoundingClientRect().height ?? 44);
      const startY = event.clientY;
      const maxAllowed = Math.min(
        MAX_COMPOSER_HEIGHT_PX,
        Math.max(240, Math.round(window.innerHeight * 0.58)),
      );

      setIsResizing(true);
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = "ns-resize";
      document.body.style.userSelect = "none";

      let latestHeight = startHeight;

      const onMove = (moveEvent: PointerEvent) => {
        const delta =
          resizeDirection === "top" ? startY - moveEvent.clientY : moveEvent.clientY - startY;
        latestHeight = Math.round(
          Math.max(MIN_COMPOSER_HEIGHT_PX, Math.min(maxAllowed, startHeight + delta)),
        );
        setCustomHeightPx(latestHeight);
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        setIsResizing(false);
        writePersistedHeight(persistHeightKey, latestHeight);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [customHeightPx, liveMode, persistHeightKey, resizeDirection],
  );

  const handleResizeKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown" && event.key !== "Enter") {
        return;
      }
      event.preventDefault();
      if (event.key === "Enter") {
        handleResetHeight();
        return;
      }
      const activeSurface = liveMode ? editorRef.current : sourceRef.current;
      const base =
        customHeightPx ?? Math.round(activeSurface?.getBoundingClientRect().height ?? 44);
      const step = event.key === "ArrowUp" ? 24 : -24;
      const signedStep = resizeDirection === "top" ? step : -step;
      const maxAllowed = Math.min(
        MAX_COMPOSER_HEIGHT_PX,
        Math.max(240, Math.round(window.innerHeight * 0.58)),
      );
      const next = Math.max(MIN_COMPOSER_HEIGHT_PX, Math.min(maxAllowed, base + signedStep));
      setCustomHeightPx(next);
      writePersistedHeight(persistHeightKey, next);
    },
    [customHeightPx, handleResetHeight, liveMode, persistHeightKey, resizeDirection],
  );

  useEffect(() => {
    if (activeMathEdit) {
      setTimeout(() => {
        mathInputRef.current?.focus();
        mathInputRef.current?.select();
      }, 10);
    }
  }, [activeMathEdit?.element]);

  const syncDomToMarkdown = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const md = domNodeToMarkdown(el as unknown as MinimalDomNode);
    if (md === "" && el.innerHTML !== "") {
      // Clear lingering Gecko sentinel `<br>` / `<p><br></p>` so `:empty` shows placeholder cleanly
      const hasWidgets = Boolean(
        el.querySelector("[data-typora-code], [data-typora-math], hr, img, table, ul, ol, h1, h2, h3, h4, h5, h6, blockquote"),
      );
      if (!hasWidgets) {
        el.innerHTML = "";
      }
    }
    lastSyncedMdRef.current = md;
    onChange(md);
  }, [onChange]);

  const openMathPopoverFor = useCallback(
    (element: HTMLElement, display: "inline" | "block", isNew = false) => {
      const latex = element.getAttribute("data-latex") ?? "";
      setActiveMathEdit({ element, display, latex, isNew });
    },
    [],
  );

  const commitMathEdit = useCallback(
    (removeIfEmpty = true) => {
      if (!activeMathEdit) return;
      const { element, display, latex } = activeMathEdit;
      const trimmed = latex.trim();
      setActiveMathEdit(null);

      if (!trimmed && removeIfEmpty) {
        const parent = element.parentNode;
        const prev = element.previousSibling;
        element.remove();
        syncDomToMarkdown();
        const editor = editorRef.current;
        if (editor) {
          editor.focus();
          if (prev) placeCaretAfterNode(prev);
          else if (parent) placeCaretAtStart(parent);
        }
        return;
      }

      element.setAttribute("data-latex", trimmed);
      element.setAttribute(
        "title",
        display === "inline" ? `Click to edit LaTeX: ${trimmed}` : "Click to edit LaTeX equation",
      );
      element.innerHTML = renderLatexToMathMlHtml(trimmed, display);
      syncDomToMarkdown();

      const editor = editorRef.current;
      if (editor) {
        editor.focus();
        if (display === "block") {
          let nextBlock = element.nextElementSibling as HTMLElement | null;
          if (!nextBlock) {
            nextBlock = document.createElement("p");
            nextBlock.innerHTML = "<br />";
            element.parentNode?.insertBefore(nextBlock, element.nextSibling);
          }
          placeCaretAtStart(nextBlock);
        } else {
          placeCaretAfterNode(element);
        }
      }
    },
    [activeMathEdit, syncDomToMarkdown],
  );

  const cancelMathEdit = useCallback(() => {
    if (!activeMathEdit) return;
    const { element, isNew, latex } = activeMathEdit;
    setActiveMathEdit(null);
    if (isNew && !latex.trim()) {
      element.remove();
      syncDomToMarkdown();
    }
    editorRef.current?.focus();
  }, [activeMathEdit, syncDomToMarkdown]);

  const removeMathNode = useCallback(() => {
    if (!activeMathEdit) return;
    activeMathEdit.element.remove();
    setActiveMathEdit(null);
    syncDomToMarkdown();
    editorRef.current?.focus();
  }, [activeMathEdit, syncDomToMarkdown]);

  const insertInlineMathAtCaret = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) {
      placeCaretAtEnd(editor);
    }
    const activeSel = window.getSelection();
    if (!activeSel || activeSel.rangeCount === 0) return;
    const range = activeSel.getRangeAt(0);
    const selectedText = range.toString().trim();
    range.deleteContents();

    const mathEl = createElementFromHtml(renderTyporaInlineMathHtml(selectedText || "x"));
    if (!mathEl) return;
    if (!selectedText) {
      mathEl.setAttribute("data-latex", "");
    }
    range.insertNode(mathEl);
    placeCaretAfterNode(mathEl);
    syncDomToMarkdown();
    openMathPopoverFor(mathEl, "inline", !selectedText);
  }, [openMathPopoverFor, syncDomToMarkdown]);

  const replaceBlockWithNode = (
    editor: HTMLElement,
    targetBlock: HTMLElement | null,
    replacement: HTMLElement,
    appendTrailingPara = false,
  ): HTMLElement | null => {
    let trailing: HTMLElement | null = null;
    if (targetBlock && targetBlock !== editor && targetBlock.parentNode) {
      targetBlock.parentNode.replaceChild(replacement, targetBlock);
    } else {
      // Text sat directly inside root editor — clear current line text nodes
      const sel = window.getSelection();
      const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
      if (range && range.startContainer.nodeType === Node.TEXT_NODE && range.startContainer.parentNode === editor) {
        editor.replaceChild(replacement, range.startContainer);
      } else {
        editor.appendChild(replacement);
      }
    }

    if (appendTrailingPara && !replacement.nextElementSibling) {
      trailing = document.createElement("p");
      trailing.innerHTML = "<br />";
      replacement.parentNode?.insertBefore(trailing, replacement.nextSibling);
    }
    return trailing;
  };

  /**
   * Attempts Typora block-level auto-conversion (`# `, `> `, `- `, `1. `, `- [ ] `, ```` ```lang ````, `$$`, `---`).
   */
  const tryTransformBlockPrefix = useCallback(
    (triggerKey: "space" | "enter"): boolean => {
      const editor = editorRef.current;
      const sel = window.getSelection();
      if (!editor || !sel || sel.rangeCount === 0 || !sel.isCollapsed) {
        return false;
      }
      const range = sel.getRangeAt(0);
      if (!editor.contains(range.startContainer)) return false;

      // Never trigger inside code blocks or tables
      if (
        findAncestor(
          range.startContainer,
          editor,
          (el) =>
            el.getAttribute("data-typora-code") === "true" ||
            el.tagName === "TD" ||
            el.tagName === "TH",
        )
      ) {
        return false;
      }

      const block = getCurrentBlockElement(range.startContainer, editor);
      if (block) {
        const tag = block.tagName.toUpperCase();
        // Already converted block types shouldn't re-trigger except `<li>` turning into task list or plain `<p>`/`<div>`
        if (/^H[1-6]$/.test(tag) || tag === "BLOCKQUOTE") {
          return false;
        }
        if (tag === "LI") {
          // Support turning `- [ ] ` inside an existing bullet list item into a task checkbox!
          if (triggerKey === "space" && block.getAttribute("data-task") !== "true") {
            const raw = (block.textContent ?? "").replace(/\u200B/g, "").replace(/\u00A0/g, " ");
            const taskInLi = raw.match(/^\[([ xX])\]\s$/);
            if (taskInLi) {
              const checked = taskInLi[1]!.toLowerCase() === "x";
              block.className = "prism-typora-task-li";
              block.setAttribute("data-task", "true");
              block.setAttribute("data-checked", checked ? "true" : "false");
              block.innerHTML = `<input type="checkbox" class="prism-typora-task-cb" contenteditable="false"${checked ? ' checked="checked"' : ""} /><span class="prism-typora-task-text">${ZERO_WIDTH_SPACE}</span>`;
              const textSpan = block.querySelector(".prism-typora-task-text");
              if (textSpan) placeCaretAtEnd(textSpan);
              syncDomToMarkdown();
              return true;
            }
          }
          return false;
        }
      }

      let rawLine: string;
      if (block) {
        rawLine = block.textContent ?? "";
      } else if (range.startContainer.nodeType === Node.TEXT_NODE) {
        rawLine = (range.startContainer as Text).data;
      } else {
        return false;
      }

      const trigger = detectBlockPrefixTrigger(rawLine, triggerKey);
      if (!trigger) return false;

      switch (trigger.kind) {
        case "heading": {
          const h = document.createElement(`h${trigger.level}`);
          h.innerHTML = "<br />";
          replaceBlockWithNode(editor, block, h);
          placeCaretAtStart(h);
          syncDomToMarkdown();
          return true;
        }
        case "blockquote": {
          const bq = document.createElement("blockquote");
          const p = document.createElement("p");
          p.innerHTML = "<br />";
          bq.appendChild(p);
          replaceBlockWithNode(editor, block, bq);
          placeCaretAtStart(p);
          syncDomToMarkdown();
          return true;
        }
        case "ul":
        case "ol": {
          const list = document.createElement(trigger.kind);
          const li = document.createElement("li");
          li.innerHTML = "<br />";
          list.appendChild(li);
          replaceBlockWithNode(editor, block, list);
          placeCaretAtStart(li);
          syncDomToMarkdown();
          return true;
        }
        case "task": {
          const ul = document.createElement("ul");
          const li = document.createElement("li");
          li.className = "prism-typora-task-li";
          li.setAttribute("data-task", "true");
          li.setAttribute("data-checked", trigger.checked ? "true" : "false");
          li.innerHTML = `<input type="checkbox" class="prism-typora-task-cb" contenteditable="false"${trigger.checked ? ' checked="checked"' : ""} /><span class="prism-typora-task-text">${ZERO_WIDTH_SPACE}</span>`;
          ul.appendChild(li);
          replaceBlockWithNode(editor, block, ul);
          const textSpan = li.querySelector(".prism-typora-task-text");
          if (textSpan) placeCaretAtEnd(textSpan);
          syncDomToMarkdown();
          return true;
        }
        case "code": {
          const codeBlock = createElementFromHtml(renderTyporaCodeBlockHtml(trigger.language, ""));
          if (!codeBlock) return false;
          replaceBlockWithNode(editor, block, codeBlock, true);
          const codeBody = codeBlock.querySelector(".prism-typora-code-body");
          if (codeBody) {
            codeBody.innerHTML = "";
            placeCaretAtStart(codeBody);
          }
          syncDomToMarkdown();
          return true;
        }
        case "math_block": {
          const mathBlock = createElementFromHtml(renderTyporaBlockMathHtml(""));
          if (!mathBlock) return false;
          replaceBlockWithNode(editor, block, mathBlock, true);
          syncDomToMarkdown();
          openMathPopoverFor(mathBlock, "block", true);
          return true;
        }
        case "hr": {
          const hr = document.createElement("hr");
          hr.className = "prism-typora-hr";
          const trailing = replaceBlockWithNode(editor, block, hr, true);
          const nextEl = trailing ?? (hr.nextElementSibling as HTMLElement | null);
          if (nextEl) {
            placeCaretAtStart(nextEl);
          }
          syncDomToMarkdown();
          return true;
        }
      }
    },
    [openMathPopoverFor, syncDomToMarkdown],
  );

  /**
   * Attempts Typora live inline conversion (`**bold**`, `*italic*`, `~~del~~`, `` `code` ``,
   * `$math$`, `$$math$$`, `[link](url)`, `![img](url)`) right as the closing delimiter is typed.
   */
  const tryTransformInlineAtCaret = useCallback((): boolean => {
    const editor = editorRef.current;
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      return false;
    }
    const range = sel.getRangeAt(0);
    if (range.startContainer.nodeType !== Node.TEXT_NODE) return false;
    if (!editor.contains(range.startContainer)) return false;

    // Never auto-convert inside code blocks or inline `<code>`
    if (
      findAncestor(
        range.startContainer,
        editor,
        (el) => el.getAttribute("data-typora-code") === "true" || el.tagName === "CODE",
      )
    ) {
      return false;
    }

    const textNode = range.startContainer as Text;
    const rawBefore = textNode.data.slice(0, range.startOffset);
    // Keep offset mapping clean when stripping zero-width spacers
    const strippedBefore = rawBefore.replace(/\u200B/g, "");
    const trigger = detectInlineTrigger(strippedBefore);
    if (!trigger) return false;

    // Map `trigger.matchStart` back to `rawBefore` index
    let strippedIdx = 0;
    let rawStart = 0;
    for (let i = 0; i < rawBefore.length; i += 1) {
      if (strippedIdx === trigger.matchStart) {
        rawStart = i;
        break;
      }
      if (rawBefore[i] !== ZERO_WIDTH_SPACE) {
        strippedIdx += 1;
      }
    }

    const beforeText = rawBefore.slice(0, rawStart);
    const afterText = textNode.data.slice(range.startOffset);

    if (trigger.kind === "math_block_inline") {
      const mathBlock = createElementFromHtml(renderTyporaBlockMathHtml(trigger.latex));
      if (!mathBlock) return false;
      const parentBlock = getCurrentBlockElement(textNode, editor);
      if (beforeText.trim() === "" && afterText.trim() === "" && parentBlock) {
        const trailing = replaceBlockWithNode(editor, parentBlock, mathBlock, true);
        if (trailing) placeCaretAtStart(trailing);
      } else {
        textNode.data = beforeText;
        const containerBlock = parentBlock ?? editor;
        if (containerBlock === editor) {
          editor.appendChild(mathBlock);
        } else {
          containerBlock.parentNode?.insertBefore(mathBlock, containerBlock.nextSibling);
        }
        const trailing = document.createElement("p");
        trailing.textContent = afterText || "";
        if (!afterText) trailing.innerHTML = "<br />";
        mathBlock.parentNode?.insertBefore(trailing, mathBlock.nextSibling);
        placeCaretAtStart(trailing);
      }
      syncDomToMarkdown();
      return true;
    }

    let renderedEl: HTMLElement | null = null;
    switch (trigger.kind) {
      case "strong": {
        const el = document.createElement("strong");
        el.textContent = trigger.text;
        renderedEl = el;
        break;
      }
      case "em": {
        const el = document.createElement("em");
        el.textContent = trigger.text;
        renderedEl = el;
        break;
      }
      case "del": {
        const el = document.createElement("del");
        el.textContent = trigger.text;
        renderedEl = el;
        break;
      }
      case "code": {
        const el = document.createElement("code");
        el.className = "prism-inline-code";
        el.textContent = trigger.text;
        renderedEl = el;
        break;
      }
      case "math_inline": {
        renderedEl = createElementFromHtml(renderTyporaInlineMathHtml(trigger.latex));
        break;
      }
      case "link": {
        const a = document.createElement("a");
        a.className = "prism-md-link";
        a.href = trigger.href;
        a.setAttribute("data-href", trigger.href);
        a.textContent = trigger.label;
        renderedEl = a;
        break;
      }
      case "image": {
        const img = document.createElement("img");
        img.className = "prism-typora-inline-img";
        img.src = trigger.src;
        img.alt = trigger.alt;
        renderedEl = img;
        break;
      }
    }

    if (!renderedEl || !textNode.parentNode) return false;

    const parent = textNode.parentNode;
    const afterNode = document.createTextNode(afterText ? afterText : ZERO_WIDTH_SPACE);
    if (beforeText) {
      textNode.data = beforeText;
      parent.insertBefore(renderedEl, textNode.nextSibling);
      parent.insertBefore(afterNode, renderedEl.nextSibling);
    } else {
      parent.replaceChild(renderedEl, textNode);
      parent.insertBefore(afterNode, renderedEl.nextSibling);
    }

    const nextRange = document.createRange();
    nextRange.setStart(afterNode, afterText ? 0 : 1);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);

    syncDomToMarkdown();
    return true;
  }, [syncDomToMarkdown]);

  const triggerMentionSearch = useCallback(
    (query: string) => {
      if (!onSearchMentions) return;
      if (mentionTimerRef.current !== null) {
        clearTimeout(mentionTimerRef.current);
      }
      mentionTimerRef.current = setTimeout(() => {
        mentionTimerRef.current = null;
        onSearchMentions(query);
      }, 70);
    },
    [onSearchMentions],
  );

  const updateTyporaMentionTrigger = useCallback(() => {
    if (!onSearchMentions || !onSelectMention) return;
    const editor = editorRef.current;
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      setMentionState(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (range.startContainer.nodeType !== Node.TEXT_NODE || !editor.contains(range.startContainer)) {
      setMentionState(null);
      return;
    }
    const inCode = findAncestor(
      range.startContainer,
      editor,
      (el) => el.getAttribute("data-typora-code") === "true" || el.tagName === "CODE",
    );
    if (inCode) {
      setMentionState(null);
      return;
    }
    const textNode = range.startContainer as Text;
    const before = textNode.data.slice(0, range.startOffset);
    const match = extractAtMentionQuery(before);
    if (!match) {
      setMentionState(null);
      return;
    }
    // Map normalized offset back to raw `textNode.data` index (accounting for zero-width spaces)
    let normIdx = 0;
    let rawStart = 0;
    for (let i = 0; i < before.length; i += 1) {
      if (normIdx === match.startOffset) {
        rawStart = i;
        break;
      }
      if (before[i] !== ZERO_WIDTH_SPACE) {
        normIdx += 1;
      }
    }
    setMentionState({
      query: match.query,
      startOffset: rawStart,
      endOffset: range.startOffset,
      mode: "typora",
      textNode,
    });
    triggerMentionSearch(match.query);
  }, [onSearchMentions, onSelectMention, triggerMentionSearch]);

  const updateSourceMentionTrigger = useCallback(
    (nextText: string, caretPos: number) => {
      if (!onSearchMentions || !onSelectMention) return;
      const match = extractAtMentionQuery(nextText.slice(0, caretPos));
      if (!match) {
        setMentionState(null);
        return;
      }
      setMentionState({
        query: match.query,
        startOffset: match.startOffset,
        endOffset: caretPos,
        mode: "source",
      });
      triggerMentionSearch(match.query);
    },
    [onSearchMentions, onSelectMention, triggerMentionSearch],
  );

  const commitMentionSelection = useCallback(
    (candidate: MentionCandidate) => {
      const current = mentionState;
      setMentionState(null);
      setMentionFilter("all");
      if (!current) {
        onSelectMention?.(candidate);
        return;
      }

      if (current.mode === "typora" && current.textNode && current.textNode.parentNode) {
        const tn = current.textNode;
        const before = tn.data.slice(0, current.startOffset);
        const after = tn.data.slice(current.endOffset);
        tn.data = `${before}${after}`;
        const sel = window.getSelection();
        if (sel) {
          const r = document.createRange();
          r.setStart(tn, before.length);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        }
        syncDomToMarkdown();
      } else if (current.mode === "source") {
        const nextVal = `${value.slice(0, current.startOffset)}${value.slice(current.endOffset)}`;
        onChange(nextVal);
        setTimeout(() => {
          const ta = sourceRef.current;
          if (ta) {
            ta.focus();
            ta.setSelectionRange(current.startOffset, current.startOffset);
          }
        }, 0);
      }

      onSelectMention?.(candidate);
    },
    [mentionState, onChange, onSelectMention, syncDomToMarkdown, value],
  );

  const handleTyporaInput = () => {
    if (isComposingRef.current) return;
    if (tryTransformBlockPrefix("space")) {
      setMentionState(null);
      return;
    }
    if (tryTransformInlineAtCaret()) {
      setMentionState(null);
      return;
    }
    syncDomToMarkdown();
    updateTyporaMentionTrigger();
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    if (!onAddImages) return;
    const added: DraftMediaAttachment[] = [];
    for (const file of Array.from(fileList)) {
      if (file.type.startsWith("image/")) {
        const att = await processImageFileToAttachment(file);
        if (att) added.push(att);
      }
    }
    if (added.length > 0) {
      onAddImages(added);
    }
  };

  const handlePaste = (e: ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (items && onAddImages) {
      const imageFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void handleFiles(imageFiles);
        return;
      }
    }

    if (!liveMode) return;
    const plain = e.clipboardData?.getData("text/plain");
    if (plain === undefined || plain === null) return;
    e.preventDefault();

    const editor = editorRef.current;
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0) return;
    const inCode = findAncestor(
      sel.getRangeAt(0).startContainer,
      editor,
      (el) => el.getAttribute("data-typora-code") === "true",
    );

    if (!inCode && hasRichMarkdownPreviewContent(plain)) {
      const html = markdownToTyporaHtml(plain);
      const range = sel.getRangeAt(0);
      range.deleteContents();
      const tpl = document.createElement("template");
      tpl.innerHTML = html;
      const frag = tpl.content;
      const lastInserted = frag.lastChild;
      range.insertNode(frag);
      if (lastInserted) {
        placeCaretAfterNode(lastInserted);
      }
      syncDomToMarkdown();
      return;
    }

    document.execCommand("insertText", false, plain);
    syncDomToMarkdown();
  };

  const wrapSelectionInSourceMode = (before: string, after: string) => {
    const el = sourceRef.current;
    if (!el) return;
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const next = `${value.slice(0, start)}${before}${selected}${after}${value.slice(end)}`;
    onChange(next);
    setTimeout(() => {
      el.focus();
      const cursorStart = start + before.length;
      el.setSelectionRange(cursorStart, cursorStart + selected.length);
    }, 0);
  };

  const wrapSelectionWithInlineTag = (tag: "code" | "a") => {
    const editor = editorRef.current;
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const selectedText = range.toString();
    range.deleteContents();

    if (tag === "code") {
      const codeEl = document.createElement("code");
      codeEl.className = "prism-inline-code";
      codeEl.textContent = selectedText || "code";
      range.insertNode(codeEl);
      if (selectedText) {
        placeCaretAfterNode(codeEl);
      } else {
        const innerRange = document.createRange();
        innerRange.selectNodeContents(codeEl);
        sel.removeAllRanges();
        sel.addRange(innerRange);
      }
    } else {
      const a = document.createElement("a");
      a.className = "prism-md-link";
      const href = /^https?:\/\//i.test(selectedText) ? selectedText : "https://";
      a.href = href;
      a.setAttribute("data-href", href);
      a.textContent = selectedText || "link";
      range.insertNode(a);
      placeCaretAfterNode(a);
    }
    syncDomToMarkdown();
  };

  const handleTyporaKeyDown = (event: KeyboardEvent) => {
    const editor = editorRef.current;
    if (!editor) return;

    // Ignore events originating from nested language `<input>` inside code block headers
    if ((event.target as HTMLElement | null)?.tagName === "INPUT") {
      if (event.key === "Enter") {
        event.preventDefault();
        const codeBlock = (event.target as HTMLElement).closest("[data-typora-code]");
        const codeBody = codeBlock?.querySelector(".prism-typora-code-body");
        if (codeBody) placeCaretAtStart(codeBody);
      }
      return;
    }

    // Handle keyboard navigation inside `@` Mention autocomplete popup first
    if (mentionState) {
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionState(null);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (visibleMentionCandidates.length > 0) {
          setMentionIndex((i) => (i + 1) % visibleMentionCandidates.length);
        }
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (visibleMentionCandidates.length > 0) {
          setMentionIndex(
            (i) => (i - 1 + visibleMentionCandidates.length) % visibleMentionCandidates.length,
          );
        }
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && visibleMentionCandidates.length > 0) {
        event.preventDefault();
        const chosen = visibleMentionCandidates[mentionIndex] ?? visibleMentionCandidates[0];
        if (chosen) commitMentionSelection(chosen);
        return;
      }
    }

    const mod = event.metaKey || event.ctrlKey;

    if (event.key === "Escape") {
      if (activeMathEdit) {
        event.preventDefault();
        cancelMathEdit();
        return;
      }
      if (onEscape) {
        event.preventDefault();
        onEscape();
        return;
      }
    }

    // Typora signature shortcut: Cmd/Ctrl+/ toggles WYSIWYG <-> Source Code Mode
    if (mod && event.key === "/" && onToggleLiveMode) {
      event.preventDefault();
      onToggleLiveMode();
      return;
    }

    if (mod && !event.altKey) {
      const lower = event.key.toLowerCase();
      if (lower === "enter") {
        event.preventDefault();
        onSubmit();
        return;
      }
      if (lower === "b") {
        event.preventDefault();
        document.execCommand("bold");
        syncDomToMarkdown();
        return;
      }
      if (lower === "i") {
        event.preventDefault();
        document.execCommand("italic");
        syncDomToMarkdown();
        return;
      }
      if (lower === "e") {
        event.preventDefault();
        wrapSelectionWithInlineTag("code");
        return;
      }
      if (lower === "k") {
        event.preventDefault();
        wrapSelectionWithInlineTag("a");
        return;
      }
      if (lower === "m" && event.shiftKey) {
        event.preventDefault();
        insertInlineMathAtCaret();
        return;
      }
    }

    if (event.isComposing || isComposingRef.current) {
      return;
    }

    const sel = window.getSelection();
    const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
    const codeBlock = range
      ? findAncestor(
          range.startContainer,
          editor,
          (el) => el.getAttribute("data-typora-code") === "true",
        )
      : null;

    if (event.key === "Tab" && codeBlock) {
      event.preventDefault();
      document.execCommand("insertText", false, "  ");
      syncDomToMarkdown();
      return;
    }

    if (event.key === "Enter") {
      // Inside a fenced code block, Enter inserts a newline; Cmd/Ctrl+Enter sends
      if (codeBlock) {
        event.preventDefault();
        document.execCommand("insertText", false, "\n");
        syncDomToMarkdown();
        return;
      }

      // Check Typora enter-triggered block syntax (`$$`, ```` ```lang ````, `---`) before sending
      if (tryTransformBlockPrefix("enter")) {
        event.preventDefault();
        return;
      }

      if (!event.shiftKey) {
        event.preventDefault();
        onSubmit();
        return;
      }

      // Shift+Enter inside a heading or empty list item exits cleanly into a normal paragraph
      if (range) {
        const block = getCurrentBlockElement(range.startContainer, editor);
        if (block && /^H[1-6]$/.test(block.tagName)) {
          event.preventDefault();
          const p = document.createElement("p");
          p.innerHTML = "<br />";
          block.parentNode?.insertBefore(p, block.nextSibling);
          placeCaretAtStart(p);
          syncDomToMarkdown();
          return;
        }
        if (block && block.tagName === "LI") {
          const liText = (block.textContent ?? "").replace(/\u200B/g, "").trim();
          if (!liText) {
            event.preventDefault();
            const list = block.parentElement;
            const p = document.createElement("p");
            p.innerHTML = "<br />";
            if (list && list.parentNode) {
              block.remove();
              list.parentNode.insertBefore(p, list.nextSibling);
              if (list.children.length === 0) list.remove();
              placeCaretAtStart(p);
              syncDomToMarkdown();
              return;
            }
          }
        }
      }
      return;
    }

    // Backspace at the very start of a heading / blockquote / list item unwraps it back to `<p>`
    if (event.key === "Backspace" && range && range.collapsed && !codeBlock) {
      const block = getCurrentBlockElement(range.startContainer, editor);
      if (block && isCaretAtStartOfElement(range, block)) {
        const tag = block.tagName.toUpperCase();
        if (/^H[1-6]$/.test(tag)) {
          event.preventDefault();
          const p = document.createElement("p");
          p.innerHTML = block.innerHTML || "<br />";
          block.parentNode?.replaceChild(p, block);
          placeCaretAtStart(p);
          syncDomToMarkdown();
          return;
        }
        if (tag === "LI") {
          event.preventDefault();
          const list = block.parentElement;
          const p = document.createElement("p");
          if (block.getAttribute("data-task") === "true") {
            const textSpan = block.querySelector(".prism-typora-task-text");
            p.innerHTML = textSpan?.innerHTML || "<br />";
          } else {
            p.innerHTML = block.innerHTML || "<br />";
          }
          if (list && list.parentNode) {
            list.parentNode.insertBefore(p, list.nextSibling);
            block.remove();
            if (list.children.length === 0) list.remove();
            placeCaretAtStart(p);
            syncDomToMarkdown();
            return;
          }
        }
        const bq = findAncestor(block, editor, (el) => el.tagName === "BLOCKQUOTE");
        if (bq && isCaretAtStartOfElement(range, bq)) {
          event.preventDefault();
          const p = document.createElement("p");
          p.innerHTML = block.innerHTML || "<br />";
          bq.parentNode?.replaceChild(p, bq);
          placeCaretAtStart(p);
          syncDomToMarkdown();
          return;
        }
      }
    }
  };

  const handleTyporaClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // Interactive task checkbox toggle directly inside the composer
    if (target.classList.contains("prism-typora-task-cb") && target instanceof HTMLInputElement) {
      const li = target.closest("li");
      if (li) {
        li.setAttribute("data-checked", target.checked ? "true" : "false");
        syncDomToMarkdown();
      }
      return;
    }

    // Click any inline or block MathML formula to edit its LaTeX source (Typora UX!)
    const mathEl = target.closest<HTMLElement>("[data-typora-math]");
    if (mathEl) {
      event.preventDefault();
      event.stopPropagation();
      const kind = mathEl.getAttribute("data-typora-math") === "block" ? "block" : "inline";
      openMathPopoverFor(mathEl, kind, false);
      return;
    }

    // Click inline Markdown image to zoom in lightbox
    if (target.classList.contains("prism-typora-inline-img") && target instanceof HTMLImageElement) {
      event.preventDefault();
      onOpenImage?.(target.src, target.alt || "Embedded image");
    }
  };

  const handleTyporaChangeOrInputCapture = (event: Event) => {
    const target = event.target as HTMLElement | null;
    if (target && target.classList.contains("prism-typora-lang-input") && target instanceof HTMLInputElement) {
      const codeBlock = target.closest("[data-typora-code]");
      if (codeBlock) {
        codeBlock.setAttribute("data-lang", target.value.trim());
        syncDomToMarkdown();
      }
    }
  };

  const editorSurfaceStyle =
    customHeightPx !== null
      ? {
          height: `${customHeightPx}px`,
          minHeight: `${customHeightPx}px`,
          maxHeight: `min(${customHeightPx}px, 58vh)`,
        }
      : { maxHeight: `${maxHeightPx}px` };

  const resizeHandleEl = resizable ? (
    <div
      class={`prism-resize-handle pos-${resizeDirection} ${isResizing ? "is-active" : ""}`}
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize input height"
      tabIndex={0}
      title={
        customHeightPx !== null
          ? "Drag to resize input height · Double-click to reset to auto-fit"
          : "Drag to adjust input box height"
      }
      onPointerDown={handleResizePointerDown}
      onDblClick={handleResetHeight}
      onKeyDown={handleResizeKeyDown}
    >
      <span class="prism-resize-grip" aria-hidden="true" />
    </div>
  ) : null;

  return (
    <div
      class={`prism-live-composer ${isDragOver ? "is-drag-over" : ""} ${
        isResizing ? "is-resizing" : ""
      }`}
      onDragOver={(e) => {
        if (!onAddImages) return;
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        if (!onAddImages) return;
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer?.files?.length) {
          void handleFiles(e.dataTransfer.files);
        }
      }}
    >
      {resizeDirection === "top" && resizeHandleEl}

      {mentionState && (
        <MentionPicker
          query={mentionState.query}
          candidates={mentionCandidates}
          loading={mentionLoading}
          activeFilter={mentionFilter}
          selectedIndex={mentionIndex}
          onChangeFilter={setMentionFilter}
          onHoverIndex={setMentionIndex}
          onSelect={commitMentionSelection}
          onClose={() => setMentionState(null)}
        />
      )}

      {images.length > 0 && (
        <div class="prism-draft-media-strip">
          {images.map((img) => (
            <div key={img.id} class="prism-draft-thumb">
              <img
                src={img.dataUrl}
                alt={img.name}
                class="prism-draft-thumb-img"
                title={`Click to zoom · ${img.name}`}
                onClick={() => onOpenImage?.(img.dataUrl, img.name)}
              />
              {onRemoveImage && (
                <button
                  type="button"
                  class="prism-draft-thumb-remove"
                  aria-label={`Remove ${img.name}`}
                  onClick={() => onRemoveImage(img.id)}
                >
                  <CloseIcon size={10} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {liveMode && activeMathEdit && (
        <div class="prism-math-popover" role="dialog" aria-label="Edit LaTeX formula">
          <div class="prism-math-popover-preview">
            <MathFormula latex={activeMathEdit.latex || "\\;"} display={activeMathEdit.display} />
          </div>
          <div class="prism-math-popover-row">
            <span class="prism-math-delim">
              {activeMathEdit.display === "block" ? "$$" : "$"}
            </span>
            <input
              ref={mathInputRef}
              type="text"
              class="prism-math-popover-input"
              value={activeMathEdit.latex}
              placeholder="E = mc^2 or \frac{a}{b}"
              onInput={(e) => {
                const nextLatex = (e.currentTarget as HTMLInputElement).value;
                setActiveMathEdit((prev) => (prev ? { ...prev, latex: nextLatex } : null));
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitMathEdit(true);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  cancelMathEdit();
                }
              }}
            />
            <span class="prism-math-delim">
              {activeMathEdit.display === "block" ? "$$" : "$"}
            </span>
          </div>
          <div class="prism-math-popover-actions">
            <button type="button" class="prism-btn-mini is-danger" onClick={removeMathNode}>
              Remove
            </button>
            <div class="prism-math-popover-right">
              <button type="button" class="prism-btn-mini" onClick={cancelMathEdit}>
                Cancel
              </button>
              <button
                type="button"
                class="prism-btn-primary prism-btn-xs"
                onClick={() => commitMathEdit(true)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {liveMode ? (
        <div
          ref={editorRef}
          class="prism-typora-editor"
          contentEditable
          role="textbox"
          aria-multiline="true"
          aria-label={placeholder}
          data-placeholder={placeholder}
          spellcheck
          style={editorSurfaceStyle}
          onInput={(e) => {
            if ((e.target as HTMLElement | null)?.classList.contains("prism-typora-lang-input")) {
              handleTyporaChangeOrInputCapture(e);
              return;
            }
            handleTyporaInput();
          }}
          onKeyDown={handleTyporaKeyDown}
          onPaste={handlePaste}
          onClick={handleTyporaClick}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
            handleTyporaInput();
          }}
        />
      ) : (
        <textarea
          ref={sourceRef}
          class="prism-textarea prism-source-textarea"
          rows={1}
          value={value}
          placeholder={placeholder}
          style={editorSurfaceStyle}
          onPaste={handlePaste}
          onInput={(event) => {
            const ta = event.currentTarget as HTMLTextAreaElement;
            onChange(ta.value);
            updateSourceMentionTrigger(ta.value, ta.selectionStart ?? ta.value.length);
          }}
          onKeyDown={(event) => {
            // Handle keyboard navigation inside `@` Mention autocomplete popup first
    if (mentionState) {
      if (event.key === "Escape") {
        event.preventDefault();
        setMentionState(null);
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (visibleMentionCandidates.length > 0) {
          setMentionIndex((i) => (i + 1) % visibleMentionCandidates.length);
        }
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (visibleMentionCandidates.length > 0) {
          setMentionIndex(
            (i) => (i - 1 + visibleMentionCandidates.length) % visibleMentionCandidates.length,
          );
        }
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && visibleMentionCandidates.length > 0) {
        event.preventDefault();
        const chosen = visibleMentionCandidates[mentionIndex] ?? visibleMentionCandidates[0];
        if (chosen) commitMentionSelection(chosen);
        return;
      }
    }

    const mod = event.metaKey || event.ctrlKey;
            if (event.key === "Escape" && onEscape) {
              event.preventDefault();
              onEscape();
              return;
            }
            if (mod && event.key === "/" && onToggleLiveMode) {
              event.preventDefault();
              onToggleLiveMode();
              return;
            }
            if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
              event.preventDefault();
              onSubmit();
              return;
            }
            if (mod && !event.altKey) {
              const lower = event.key.toLowerCase();
              if (lower === "b") {
                event.preventDefault();
                wrapSelectionInSourceMode("**", "**");
              } else if (lower === "i") {
                event.preventDefault();
                wrapSelectionInSourceMode("*", "*");
              } else if (lower === "e") {
                event.preventDefault();
                wrapSelectionInSourceMode("`", "`");
              } else if (lower === "k") {
                event.preventDefault();
                wrapSelectionInSourceMode("[", "](https://)");
              }
            }
          }}
        />
      )}

      {resizeDirection === "bottom" && resizeHandleEl}

      {isDragOver && <div class="prism-drop-banner">Drop image to attach</div>}
    </div>
  );
}
