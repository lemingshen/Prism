import type { JSX, RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  computeSelectionOccurrenceIndex,
  computeSelectionPopoverCoords,
  extractCleanTextFromHtmlFragment,
  normalizeSelectionExcerpt,
  type SelectionPopoverCoords,
  type SelectionPopoverRect,
} from "../../core/selectionSideQuestion";
import { useI18n } from "../i18nContext";
import { MessageSquareIcon, QuoteIcon, SparklesIcon } from "./Icons";

export interface AssistantSelectionPayload {
  text: string;
  sourceNodeId: string;
  highlightAnchorText?: string;
  occurrenceIndex?: number;
}

interface SelectionActionPopoverProps {
  containerRef: RefObject<HTMLElement | null>;
  disabled?: boolean;
  onQuote: (selection: AssistantSelectionPayload) => void;
  onExplain: (selection: AssistantSelectionPayload) => void;
  onSideQuestion: (selection: AssistantSelectionPayload) => void;
}

interface ActivePopoverState {
  text: string;
  sourceNodeId: string;
  highlightAnchorText?: string;
  occurrenceIndex?: number;
  selectionRect: SelectionPopoverRect;
  coords: SelectionPopoverCoords;
}

const INTERACTIVE_EXCLUDE_SELECTOR =
  "button, input, textarea, select, [contenteditable='true'], .prism-approval-card, .prism-clarification-card, .prism-msg-actions, .prism-side-drawer, .prism-selection-popover, .prism-side-hl-popover, .prism-side-hl-badge, .prism-side-fallback-strip";

const HIGHLIGHT_SKIP_TEXT_SELECTOR =
  ".prism-citation-chip, .prism-web-source-chip, .prism-code-copy, .prism-table-copy, .prism-side-hl-badge, .prism-side-fallback-strip, .katex-mathml, .prism-md-sources";

function computeDomHighlightAnchor(
  mdRoot: HTMLElement | null,
  range: Range,
): { highlightAnchorText?: string; occurrenceIndex?: number } {
  if (!mdRoot) return {};
  try {
    const frag = range.cloneContents();
    const tmp = document.createElement("div");
    tmp.appendChild(frag);
    const ignored = tmp.querySelectorAll(HIGHLIGHT_SKIP_TEXT_SELECTOR);
    for (let i = 0; i < ignored.length; i += 1) {
      ignored[i]?.remove();
    }
    const anchorText = normalizeSelectionExcerpt(tmp.textContent ?? "", 1_200);
    if (!anchorText || anchorText.length < 2) return {};

    // Walk visible text nodes in mdRoot to compute exact start character offset of this range
    const walker = document.createTreeWalker(mdRoot, NodeFilter.SHOW_TEXT);
    let fullText = "";
    let startOffsetInFull = -1;
    let node: Node | null;
    while ((node = walker.nextNode()) !== null) {
      const parentEl = node.parentElement;
      if (parentEl && parentEl.closest(HIGHLIGHT_SKIP_TEXT_SELECTOR)) continue;
      const val = node.nodeValue ?? "";
      if (startOffsetInFull < 0 && range.intersectsNode(node)) {
        const localStart = node === range.startContainer ? range.startOffset : 0;
        startOffsetInFull = fullText.length + localStart;
      }
      fullText += val;
    }

    const occurrenceIndex =
      startOffsetInFull >= 0
        ? computeSelectionOccurrenceIndex(fullText, anchorText, startOffsetInFull)
        : 0;

    return {
      highlightAnchorText: anchorText,
      occurrenceIndex,
    };
  } catch {
    return {};
  }
}

function getClosestElement(node: Node | null): HTMLElement | null {
  if (!node) return null;
  if (node.nodeType === Node.ELEMENT_NODE) return node as HTMLElement;
  return node.parentElement;
}

/**
 * Extracts clean text + LaTeX source from a live DOM Range inside an assistant message.
 * Replaces rendered KaTeX elements using their `<annotation encoding="application/x-tex">`
 * so selecting equations never produces duplicated MathML + visual HTML text (`FR-33.1`).
 */
function extractCleanTextFromRange(range: Range): string {
  // Edge case: user selected exclusively inside a single rendered KaTeX formula
  const commonEl = getClosestElement(range.commonAncestorContainer);
  const enclosingKatex = commonEl?.closest<HTMLElement>(".katex-display, .katex");
  if (enclosingKatex) {
    const texAnn = enclosingKatex.querySelector('annotation[encoding="application/x-tex"]');
    const tex = texAnn?.textContent?.trim();
    if (tex) {
      return enclosingKatex.classList.contains("katex-display") ? `$$${tex}$$` : `$${tex}$`;
    }
  }

  try {
    const fragment = range.cloneContents();
    const wrapper = document.createElement("div");
    wrapper.appendChild(fragment);

    // Strip interactive citation chips, side-question badges, and copy buttons
    const removableNodes = wrapper.querySelectorAll(
      ".prism-citation-chip, .prism-code-copy, .prism-table-copy, .prism-side-hl-badge, button",
    );
    for (let i = 0; i < removableNodes.length; i += 1) {
      removableNodes[i]?.remove();
    }

    // Replace display KaTeX first, then inline KaTeX, using exact TeX annotations
    const displayKatexNodes = wrapper.querySelectorAll(".katex-display");
    for (let i = 0; i < displayKatexNodes.length; i += 1) {
      const el = displayKatexNodes[i];
      if (!el) continue;
      const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
      if (tex) {
        el.replaceWith(document.createTextNode(`\n$$${tex}$$\n`));
      }
    }

    const inlineKatexNodes = wrapper.querySelectorAll(".katex");
    for (let i = 0; i < inlineKatexNodes.length; i += 1) {
      const el = inlineKatexNodes[i];
      if (!el) continue;
      const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
      if (tex) {
        el.replaceWith(document.createTextNode(`$${tex}$`));
      }
    }

    // Handle clipped `<math>` fragments where outer `.katex` wasn't fully enclosed
    const mathNodes = wrapper.querySelectorAll("math");
    for (let i = 0; i < mathNodes.length; i += 1) {
      const el = mathNodes[i];
      if (!el) continue;
      const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
      if (tex) {
        el.replaceWith(document.createTextNode(`$${tex}$`));
      }
    }

    // Strip orphaned visual-only KaTeX spans if clipped
    const orphanKatexHtml = wrapper.querySelectorAll(".katex-html");
    for (let i = 0; i < orphanKatexHtml.length; i += 1) {
      orphanKatexHtml[i]?.remove();
    }

    // Use innerHTML through pure-TS block-preserving normalizer so paragraphs/code keep line breaks
    const fromHtml = extractCleanTextFromHtmlFragment(wrapper.innerHTML);
    if (fromHtml) return fromHtml;
  } catch {
    // Fall through to plain Range string
  }

  return normalizeSelectionExcerpt(range.toString());
}

export function SelectionActionPopover({
  containerRef,
  disabled = false,
  onQuote,
  onExplain,
  onSideQuestion,
}: SelectionActionPopoverProps): JSX.Element | null {
  const { t } = useI18n();
  const [popover, setPopover] = useState<ActivePopoverState | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const lastMeasuredKeyRef = useRef<string | null>(null);

  const clearSelectionSilently = useCallback(() => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignore selection clear error
    }
  }, []);

  const evaluateSelection = useCallback(() => {
    if (disabled) {
      setPopover(null);
      return;
    }
    const container = containerRef.current;
    if (!container) {
      setPopover(null);
      return;
    }

    const sel = window.getSelection?.();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setPopover(null);
      return;
    }

    const range = sel.getRangeAt(0);
    const startEl = getClosestElement(range.startContainer);
    const endEl = getClosestElement(range.endContainer);
    if (!startEl || !endEl) {
      setPopover(null);
      return;
    }

    // Selection must remain inside the chat container and inside assistant message content
    if (!container.contains(startEl) || !container.contains(endEl)) {
      setPopover(null);
      return;
    }
    if (
      startEl.closest(INTERACTIVE_EXCLUDE_SELECTOR) ||
      endEl.closest(INTERACTIVE_EXCLUDE_SELECTOR)
    ) {
      setPopover(null);
      return;
    }

    const startAssistant = startEl.closest<HTMLElement>(".prism-msg-assistant .prism-assistant-body");
    const endAssistant = endEl.closest<HTMLElement>(".prism-msg-assistant .prism-assistant-body");
    if (!startAssistant || !endAssistant || startAssistant !== endAssistant) {
      setPopover(null);
      return;
    }

    const nodeHost = startAssistant.closest<HTMLElement>("[data-node-id]");
    const sourceNodeId = nodeHost?.getAttribute("data-node-id")?.trim() ?? "";
    if (!sourceNodeId) {
      setPopover(null);
      return;
    }

    const cleanText = extractCleanTextFromRange(range);
    if (!cleanText || cleanText.length < 2) {
      setPopover(null);
      return;
    }

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setPopover(null);
      return;
    }

    // Hide popover if selection is scrolled completely out of the visible scroll viewport
    const containerRect = container.getBoundingClientRect();
    if (rect.bottom < containerRect.top + 4 || rect.top > containerRect.bottom - 4) {
      setPopover(null);
      return;
    }

    const selectionRect: SelectionPopoverRect = {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    };
    const popW = popoverRef.current?.offsetWidth || 276;
    const popH = popoverRef.current?.offsetHeight || 36;
    const coords = computeSelectionPopoverCoords({
      selectionRect,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      popoverWidth: popW,
      popoverHeight: popH,
      margin: 8,
      gap: 8,
    });

    const mdRoot = startAssistant.querySelector<HTMLElement>(".prism-md");
    const domAnchor = computeDomHighlightAnchor(mdRoot, range);

    setPopover({
      text: cleanText,
      sourceNodeId,
      highlightAnchorText: domAnchor.highlightAnchorText,
      occurrenceIndex: domAnchor.occurrenceIndex,
      selectionRect,
      coords,
    });
  }, [containerRef, disabled]);

  useEffect(() => {
    if (disabled) {
      setPopover(null);
      return;
    }

    const scheduleEvaluate = (delayMs: number) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        debounceTimerRef.current = null;
        evaluateSelection();
      }, delayMs);
    };

    const onMouseUp = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && popoverRef.current?.contains(target)) {
        return;
      }
      scheduleEvaluate(12);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPopover(null);
        return;
      }
      if (event.shiftKey || event.key === "a" || event.key === "A") {
        scheduleEvaluate(40);
      }
    };

    const onSelectionChange = () => {
      const sel = window.getSelection?.();
      if (!sel || sel.isCollapsed) {
        setPopover(null);
        return;
      }
      scheduleEvaluate(90);
    };

    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && popoverRef.current?.contains(target)) {
        return;
      }
      setPopover(null);
    };

    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPopover(null);
      }
    };

    const onScrollOrResize = () => {
      evaluateSelection();
    };

    const container = containerRef.current;
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onEscape, true);
    container?.addEventListener("scroll", onScrollOrResize, { passive: true });
    window.addEventListener("resize", onScrollOrResize);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keyup", onKeyUp);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onEscape, true);
      container?.removeEventListener("scroll", onScrollOrResize);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [containerRef, disabled, evaluateSelection]);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!popover || !el) {
      lastMeasuredKeyRef.current = null;
      return;
    }
    const measureKey = `${popover.sourceNodeId}:${popover.text.length}:${Math.round(popover.selectionRect.left)}:${Math.round(popover.selectionRect.top)}:${Math.round(popover.selectionRect.width)}:${window.innerWidth}x${window.innerHeight}`;
    if (lastMeasuredKeyRef.current === measureKey) return;
    lastMeasuredKeyRef.current = measureKey;

    const measuredW = el.offsetWidth;
    const measuredH = el.offsetHeight;
    if (measuredW <= 0 || measuredH <= 0) return;
    const refined = computeSelectionPopoverCoords({
      selectionRect: popover.selectionRect,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      popoverWidth: measuredW,
      popoverHeight: measuredH,
      margin: 8,
      gap: 8,
    });
    if (
      refined.left !== popover.coords.left ||
      refined.top !== popover.coords.top ||
      refined.placement !== popover.coords.placement
    ) {
      setPopover((prev) => (prev ? { ...prev, coords: refined } : prev));
    }
  }, [popover]);

  if (!popover) return null;

  return (
    <div
      ref={popoverRef}
      role="toolbar"
      aria-label={t("selectionPopover.ariaLabel")}
      class={`prism-selection-popover is-${popover.coords.placement}`}
      style={{
        top: `${popover.coords.top}px`,
        left: `${popover.coords.left}px`,
      }}
      onMouseDown={(e) => {
        // Keep selection intact until click handler executes
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <button
        type="button"
        class="prism-selection-popover-btn"
        title={t("selectionPopover.quoteTooltip")}
        onClick={() => {
          const payload: AssistantSelectionPayload = {
            text: popover.text,
            sourceNodeId: popover.sourceNodeId,
          };
          setPopover(null);
          clearSelectionSilently();
          onQuote(payload);
        }}
      >
        <QuoteIcon size={12} />
        <span>{t("selectionPopover.quoteBtn")}</span>
      </button>
      <span class="prism-selection-popover-sep" aria-hidden="true" />
      <button
        type="button"
        class="prism-selection-popover-btn is-explain"
        title={t("selectionPopover.explainTooltip")}
        onClick={() => {
          const payload: AssistantSelectionPayload = {
            text: popover.text,
            sourceNodeId: popover.sourceNodeId,
            highlightAnchorText: popover.highlightAnchorText,
            occurrenceIndex: popover.occurrenceIndex,
          };
          setPopover(null);
          clearSelectionSilently();
          onExplain(payload);
        }}
      >
        <SparklesIcon size={12} />
        <span>{t("selectionPopover.explainBtn")}</span>
      </button>
      <span class="prism-selection-popover-sep" aria-hidden="true" />
      <button
        type="button"
        class="prism-selection-popover-btn is-primary"
        title={t("selectionPopover.sideQuestionTooltip")}
        onClick={() => {
          const payload: AssistantSelectionPayload = {
            text: popover.text,
            sourceNodeId: popover.sourceNodeId,
            highlightAnchorText: popover.highlightAnchorText,
            occurrenceIndex: popover.occurrenceIndex,
          };
          setPopover(null);
          clearSelectionSilently();
          onSideQuestion(payload);
        }}
      >
        <MessageSquareIcon size={12} />
        <span>{t("selectionPopover.sideQuestionBtn")}</span>
      </button>
    </div>
  );
}
