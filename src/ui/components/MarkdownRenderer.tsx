import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { renderLatexWithKatex } from "../../core/markdown/katexRenderer";
import {
  renderMarkdownDocument,
  splitStreamingMarkdownBlocks,
  type RenderedWebSourceEntry,
} from "../../core/markdown/markdownItEngine";
import { findHighlightMatchOffsets, formatQuoteChipPreview } from "../../core/selectionSideQuestion";
import type { CitationAnchor, SavedSideQuestionThread } from "../../core/types";
import { useI18n } from "../i18nContext";
import { InteractiveVisualBlock } from "./DiagramRenderer";
import { ExternalWindowIcon, FileTextIcon, GlobeIcon, MessageSquareIcon } from "./Icons";
import { SideQuestionHighlightPopover } from "./SideQuestionHighlightPopover";

export function MathFormula({
  latex,
  display,
}: {
  latex: string;
  display: "inline" | "block";
}): JSX.Element {
  const mathHtml = useMemo(() => renderLatexWithKatex(latex, display), [latex, display]);

  if (display === "block") {
    return (
      <div
        class="prism-math-block"
        title={latex}
        dangerouslySetInnerHTML={{ __html: mathHtml }}
      />
    );
  }
  return (
    <span
      class="prism-math-inline"
      title={latex}
      dangerouslySetInnerHTML={{ __html: mathHtml }}
    />
  );
}

type HtmlSegment =
  | { kind: "html"; html: string }
  | { kind: "diagram"; blockIdx: number };

const DIAGRAM_SLOT_RE = /<div class="prism-md-diagram-slot" data-prism-code-idx="(\d+)"><\/div>\n?/g;

function splitHtmlByDiagramSlots(html: string): HtmlSegment[] {
  const segments: HtmlSegment[] = [];
  let cursor = 0;
  DIAGRAM_SLOT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DIAGRAM_SLOT_RE.exec(html)) !== null) {
    if (match.index > cursor) {
      segments.push({ kind: "html", html: html.slice(cursor, match.index) });
    }
    segments.push({ kind: "diagram", blockIdx: Number(match[1]) });
    cursor = match.index + match[0].length;
  }
  if (cursor < html.length) {
    segments.push({ kind: "html", html: html.slice(cursor) });
  }
  return segments;
}

export interface MarkdownRendererProps {
  content: string;
  citations?: CitationAnchor[];
  sideQuestions?: SavedSideQuestionThread[];
  isStreaming?: boolean;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenUrl: (url: string) => void;
  onCopy: (text: string) => void;
  onOpenSideQuestionThread?: (thread: SavedSideQuestionThread) => void;
  onDeleteSideQuestionThread?: (threadId: string) => void;
  onOpenImage?: (
    src: string,
    alt: string,
    meta?: {
      model?: string;
      provider?: string;
      rawSvg?: string;
      kind?: "svg" | "diagram" | "image";
      sourceElement?: HTMLElement | null;
    },
  ) => void;
  onDownloadImage?: (src: string, alt: string) => void;
  onSaveImageToNote?: (src: string, alt: string) => void;
}

const SIDE_HL_SKIP_SELECTOR =
  ".prism-citation-chip, .prism-web-source-chip, .prism-code-copy, .prism-table-copy, .prism-side-hl-badge, .prism-side-fallback-strip, .katex-mathml, .prism-md-sources";

function extractIndexedClass(el: HTMLElement, prefix: string): number | null {
  const dataAttr =
    prefix === "prism-cit-idx-"
      ? el.getAttribute("data-prism-citation-idx")
      : prefix === "prism-wsrc-idx-"
        ? el.getAttribute("data-prism-wsrc-idx")
        : prefix === "prism-tbl-idx-"
          ? el.getAttribute("data-prism-table-idx")
          : prefix === "prism-side-hl-idx-"
            ? el.getAttribute("data-prism-side-hl-idx")
            : el.getAttribute("data-prism-copy-idx");
  if (dataAttr !== null && /^\d+$/.test(dataAttr)) {
    return Number(dataAttr);
  }
  for (const cls of el.className.split(/\s+/)) {
    if (cls.startsWith(prefix)) {
      const rest = cls.slice(prefix.length);
      if (/^\d+$/.test(rest)) return Number(rest);
    }
  }
  return null;
}

function unwrapSideQuestionHighlights(root: HTMLElement): void {
  const badges = root.querySelectorAll<HTMLElement>(".prism-side-hl-badge");
  for (let i = 0; i < badges.length; i += 1) {
    badges[i]?.remove();
  }
  const parentsToNormalize = new Set<Node>();
  const marks = root.querySelectorAll<HTMLElement>(".prism-side-hl");
  for (let i = 0; i < marks.length; i += 1) {
    const span = marks[i];
    const parent = span?.parentNode;
    if (!span || !parent) continue;
    while (span.firstChild) {
      parent.insertBefore(span.firstChild, span);
    }
    span.remove();
    parentsToNormalize.add(parent);
  }
  for (const parent of parentsToNormalize) {
    parent.normalize();
  }
}

interface MarkdownBlockProps extends MarkdownRendererProps {
  containerClass?: string;
}

const MarkdownBlock = memo(function MarkdownBlockImpl({
  content,
  citations,
  sideQuestions,
  isStreaming = false,
  containerClass = "prism-md",
  onJumpToCitation,
  onOpenUrl,
  onCopy,
  onOpenSideQuestionThread,
  onDeleteSideQuestionThread,
  onOpenImage,
  onDownloadImage,
  onSaveImageToNote,
}: MarkdownBlockProps): JSX.Element {
  const { t } = useI18n();
  const doc = useMemo(
    () => renderMarkdownDocument(content, citations, { isStreaming }),
    [content, citations, isStreaming],
  );
  const segments = useMemo(() => splitHtmlByDiagramSlots(doc.html), [doc.html]);
  const rootRef = useRef<HTMLDivElement>(null);

  // Hydrate ARIA & dataset attributes via direct DOM APIs after `innerHTML` commits so
  // Gecko's privileged `chrome://` `nsTreeSanitizer` never breaks keyboard/hover interactivity.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const citEls = root.querySelectorAll<HTMLElement>(".prism-citation-chip");
    for (let i = 0; i < citEls.length; i += 1) {
      const el = citEls[i]!;
      const idx = extractIndexedClass(el, "prism-cit-idx-");
      if (idx === null) continue;
      const entry = doc.citations[idx];
      el.setAttribute("data-prism-citation-idx", String(idx));
      el.setAttribute("role", "button");
      if (entry?.citation) {
        el.setAttribute("tabindex", "0");
        el.setAttribute(
          "aria-label",
          `${entry.citation.authorYear || entry.citation.paperTitle || t("msg.citedPassage")}, ${t("msg.popoverPage", { page: entry.citation.pageNumber })}`,
        );
      } else {
        el.setAttribute("aria-disabled", "true");
      }
    }

    const copyEls = root.querySelectorAll<HTMLElement>(".prism-code-copy");
    for (let i = 0; i < copyEls.length; i += 1) {
      const el = copyEls[i]!;
      const idx = extractIndexedClass(el, "prism-copy-idx-");
      if (idx === null) continue;
      el.setAttribute("data-prism-copy-idx", String(idx));
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      if (!el.textContent?.includes("✓")) {
        el.textContent = t("common.copy");
      }
    }

    const tableCopyEls = root.querySelectorAll<HTMLElement>(".prism-table-copy");
    for (let i = 0; i < tableCopyEls.length; i += 1) {
      const el = tableCopyEls[i]!;
      const idx = extractIndexedClass(el, "prism-tbl-idx-");
      if (idx === null) continue;
      el.setAttribute("data-prism-table-idx", String(idx));
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      if (!el.textContent?.includes("✓")) {
        el.textContent = t("msg.copyTable");
      }
    }

    const webSrcEls = root.querySelectorAll<HTMLElement>(".prism-web-source-chip");
    for (let i = 0; i < webSrcEls.length; i += 1) {
      const el = webSrcEls[i]!;
      const idx = extractIndexedClass(el, "prism-wsrc-idx-");
      if (idx === null) continue;
      const entry = doc.webSources[idx];
      el.setAttribute("data-prism-wsrc-idx", String(idx));
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      if (entry) {
        const label =
          entry.host && entry.host.toLowerCase() !== entry.title.toLowerCase()
            ? `${entry.title} (${entry.host})`
            : entry.title;
        el.setAttribute("aria-label", `${t("msg.webSourceLabel")}: ${label}`);
      }
    }
  }, [doc, t]);

  const [hoveredCitation, setHoveredCitation] = useState<{
    citation: CitationAnchor;
    left: number;
    top: number;
    caretLeft: number;
    width: number;
    below: boolean;
  } | null>(null);
  const [hoveredWebSource, setHoveredWebSource] = useState<{
    source: RenderedWebSourceEntry;
    left: number;
    top: number;
    caretLeft: number;
    width: number;
    below: boolean;
  } | null>(null);
  const [hoveredSideQuestion, setHoveredSideQuestion] = useState<{
    thread: SavedSideQuestionThread;
    threadIdx: number;
    left: number;
    top: number;
    caretLeft: number;
    width: number;
    below: boolean;
  } | null>(null);
  const [unmatchedSideThreads, setUnmatchedSideThreads] = useState<SavedSideQuestionThread[]>([]);
  const hideTimerRef = useRef<number | null>(null);

  // Apply Gecko-safe inline Side Question highlight spans directly via DOM Text-node wrapping
  // (zero `<button>`/`<input>` inside `innerHTML`).
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    unwrapSideQuestionHighlights(root);

    if (isStreaming || !sideQuestions || sideQuestions.length === 0) {
      setUnmatchedSideThreads((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    // Collect visible text nodes with exact cumulative offsets
    const textEntries: Array<{ node: Text; start: number; end: number }> = [];
    let fullText = "";
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let cur: Node | null;
    while ((cur = walker.nextNode()) !== null) {
      const parentEl = cur.parentElement;
      if (parentEl && parentEl.closest(SIDE_HL_SKIP_SELECTOR)) continue;
      const val = cur.nodeValue ?? "";
      if (!val) continue;
      const start = fullText.length;
      fullText += val;
      textEntries.push({ node: cur as Text, start, end: fullText.length });
    }

    // Match each saved thread and reject overlapping spans so DOM wrapping stays clean
    const planned: Array<{
      thread: SavedSideQuestionThread;
      threadIdx: number;
      start: number;
      end: number;
    }> = [];
    const unmatched: SavedSideQuestionThread[] = [];
    const claimedRanges: Array<{ start: number; end: number }> = [];

    for (let i = 0; i < sideQuestions.length; i += 1) {
      const thread = sideQuestions[i]!;
      const matched = findHighlightMatchOffsets(
        fullText,
        [thread.highlightAnchorText, thread.selectedText],
        thread.occurrenceIndex ?? 0,
      );
      if (!matched) {
        unmatched.push(thread);
        continue;
      }
      const overlaps = claimedRanges.some(
        (r) => matched.start < r.end && matched.end > r.start,
      );
      if (overlaps) {
        unmatched.push(thread);
        continue;
      }
      claimedRanges.push(matched);
      planned.push({ thread, threadIdx: i, start: matched.start, end: matched.end });
    }

    // Apply wraps in reverse document order so earlier Text-node offsets remain valid
    const sortedDesc = [...planned].sort((a, b) => b.start - a.start);
    for (const plan of sortedDesc) {
      const { thread, threadIdx, start, end } = plan;
      const userCount = Math.max(
        1,
        thread.turns.filter((turn) => turn.role === "user").length,
      );
      const ariaLabel = `${t(thread.mode === "explain" ? "sideQuestion.explainTitle" : "sideQuestion.title")} (${userCount})`;

      // Find all intersecting text nodes in reverse order
      const slices: Array<{ node: Text; localStart: number; localEnd: number }> = [];
      for (const entry of textEntries) {
        if (entry.end <= start || entry.start >= end) continue;
        slices.push({
          node: entry.node,
          localStart: Math.max(0, start - entry.start),
          localEnd: Math.min(entry.node.length, end - entry.start),
        });
      }

      let lastWrappedSpan: HTMLSpanElement | null = null;
      for (let s = slices.length - 1; s >= 0; s -= 1) {
        const slice = slices[s]!;
        if (slice.localEnd <= slice.localStart || !slice.node.parentNode) continue;
        let targetNode = slice.node;
        if (slice.localEnd < targetNode.length) {
          targetNode.splitText(slice.localEnd);
        }
        if (slice.localStart > 0) {
          targetNode = targetNode.splitText(slice.localStart);
        }
        const span = document.createElement("span");
        span.className = `prism-side-hl prism-side-hl-idx-${threadIdx}`;
        span.setAttribute("data-prism-side-hl-idx", String(threadIdx));
        span.setAttribute("role", "button");
        span.setAttribute("tabindex", "0");
        span.setAttribute("aria-label", ariaLabel);
        targetNode.parentNode?.insertBefore(span, targetNode);
        span.appendChild(targetNode);
        if (!lastWrappedSpan) {
          lastWrappedSpan = span;
        }
      }

      if (lastWrappedSpan && lastWrappedSpan.parentNode) {
        const badge = document.createElement("span");
        badge.className = `prism-side-hl-badge prism-side-hl-idx-${threadIdx}`;
        badge.setAttribute("data-prism-side-hl-idx", String(threadIdx));
        badge.setAttribute("role", "button");
        badge.setAttribute("tabindex", "0");
        badge.setAttribute("aria-label", ariaLabel);
        badge.textContent = String(userCount);
        lastWrappedSpan.appendChild(badge);
      }
    }

    setUnmatchedSideThreads(unmatched);
  }, [doc, isStreaming, sideQuestions, t]);

  // Highlight all sibling wrapped slices when hovering any part of a multi-segment Side Question highlight
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const prev = root.querySelectorAll<HTMLElement>(".prism-side-hl.is-hovered");
    for (let i = 0; i < prev.length; i += 1) {
      prev[i]!.classList.remove("is-hovered");
    }
    if (hoveredSideQuestion && hoveredSideQuestion.threadIdx >= 0) {
      const siblings = root.querySelectorAll<HTMLElement>(
        `.prism-side-hl.prism-side-hl-idx-${hoveredSideQuestion.threadIdx}`,
      );
      for (let i = 0; i < siblings.length; i += 1) {
        siblings[i]!.classList.add("is-hovered");
      }
    }
  }, [hoveredSideQuestion]);

  const cancelPendingHide = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHidePopover = useCallback(() => {
    cancelPendingHide();
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null;
      setHoveredCitation(null);
      setHoveredWebSource(null);
      setHoveredSideQuestion(null);
    }, 170);
  }, [cancelPendingHide]);

  useEffect(() => {
    return () => cancelPendingHide();
  }, [cancelPendingHide]);

  // Subtly highlight the matching row in the bottom `SOURCES` list while hovering an inline link chip
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const highlighted = root.querySelectorAll<HTMLElement>(".prism-md-source-item.is-highlighted");
    for (let i = 0; i < highlighted.length; i += 1) {
      highlighted[i]!.classList.remove("is-highlighted");
    }
    const srcNum = hoveredWebSource?.source.sourceNumber;
    if (srcNum) {
      const targetRow = root.querySelector<HTMLElement>(`.prism-md-src-num-${srcNum}`);
      targetRow?.classList.add("is-highlighted");
    }
  }, [hoveredWebSource]);

  useEffect(() => {
    if (!hoveredCitation && !hoveredWebSource && !hoveredSideQuestion) return;
    const dismiss = () => {
      cancelPendingHide();
      setHoveredCitation(null);
      setHoveredWebSource(null);
      setHoveredSideQuestion(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [hoveredCitation, hoveredWebSource, hoveredSideQuestion, cancelPendingHide]);

  const computePopoverAnchor = (btn: HTMLElement) => {
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth || 400;
    const vh = window.innerHeight || 600;
    const popWidth = Math.min(300, Math.max(210, vw - 20));
    const chipCenterX = rect.left + rect.width / 2;
    const clampedLeft = Math.max(10, Math.min(vw - popWidth - 10, chipCenterX - popWidth / 2));
    const caretLeft = Math.max(14, Math.min(popWidth - 14, chipCenterX - clampedLeft));
    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const showBelow = spaceBelow >= 176 || spaceBelow >= spaceAbove;
    return {
      left: clampedLeft,
      top: showBelow ? rect.bottom + 8 : rect.top - 8,
      caretLeft,
      width: popWidth,
      below: showBelow,
    };
  };

  const showCitationPopover = (btn: HTMLElement) => {
    const idx = extractIndexedClass(btn, "prism-cit-idx-");
    if (idx === null) return;
    const entry = doc.citations[idx];
    if (!entry?.citation) return;
    cancelPendingHide();
    setHoveredWebSource(null);
    setHoveredSideQuestion(null);
    setHoveredCitation({
      citation: entry.citation,
      ...computePopoverAnchor(btn),
    });
  };

  const showWebSourcePopover = (btn: HTMLElement) => {
    const idx = extractIndexedClass(btn, "prism-wsrc-idx-");
    if (idx === null) return;
    const entry = doc.webSources[idx];
    if (!entry) return;
    cancelPendingHide();
    setHoveredCitation(null);
    setHoveredSideQuestion(null);
    setHoveredWebSource({
      source: entry,
      ...computePopoverAnchor(btn),
    });
  };

  const showSideQuestionPopover = (anchorEl: HTMLElement, thread: SavedSideQuestionThread, threadIdx: number) => {
    // Do not flash hover card while the user is actively dragging a text selection
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
    cancelPendingHide();
    setHoveredCitation(null);
    setHoveredWebSource(null);
    const anchor = computePopoverAnchor(anchorEl);
    const vw = window.innerWidth || 400;
    const popWidth = Math.min(340, Math.max(240, vw - 20));
    const rect = anchorEl.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const clampedLeft = Math.max(10, Math.min(vw - popWidth - 10, centerX - popWidth / 2));
    const caretLeft = Math.max(16, Math.min(popWidth - 16, centerX - clampedLeft));
    setHoveredSideQuestion({
      thread,
      threadIdx,
      left: clampedLeft,
      top: anchor.top,
      caretLeft,
      width: popWidth,
      below: anchor.below,
    });
  };

  const activateTarget = (target: HTMLElement, event: Event) => {
    const copyBtn = target.closest<HTMLElement>(".prism-code-copy, [data-prism-copy-idx]");
    if (copyBtn) {
      const idx = extractIndexedClass(copyBtn, "prism-copy-idx-");
      const block = idx !== null ? doc.codeBlocks[idx] : undefined;
      if (block) {
        event.preventDefault();
        onCopy(block.code);
        const orig = copyBtn.textContent;
        copyBtn.textContent = `${t("common.copied")} ✓`;
        setTimeout(() => {
          copyBtn.textContent = orig || t("common.copy");
        }, 1200);
      }
      return;
    }

    const tableCopyBtn = target.closest<HTMLElement>(".prism-table-copy, [data-prism-table-idx]");
    if (tableCopyBtn) {
      const idx = extractIndexedClass(tableCopyBtn, "prism-tbl-idx-");
      const tbl = idx !== null ? doc.tables[idx] : undefined;
      if (tbl) {
        event.preventDefault();
        onCopy(tbl.markdown);
        const orig = tableCopyBtn.textContent;
        tableCopyBtn.textContent = `${t("common.copied")} ✓`;
        setTimeout(() => {
          tableCopyBtn.textContent = orig || t("msg.copyTable");
        }, 1200);
      }
      return;
    }

    const citBtn = target.closest<HTMLElement>(".prism-citation-chip, [data-prism-citation-idx]");
    if (citBtn) {
      const idx = extractIndexedClass(citBtn, "prism-cit-idx-");
      const entry = idx !== null ? doc.citations[idx] : undefined;
      if (entry?.citation) {
        event.preventDefault();
        cancelPendingHide();
        setHoveredCitation(null);
        onJumpToCitation(entry.citation);
      }
      return;
    }

    const webSrcBtn = target.closest<HTMLElement>(".prism-web-source-chip, [data-prism-wsrc-idx]");
    if (webSrcBtn) {
      const idx = extractIndexedClass(webSrcBtn, "prism-wsrc-idx-");
      const entry = idx !== null ? doc.webSources[idx] : undefined;
      if (entry?.href) {
        event.preventDefault();
        cancelPendingHide();
        setHoveredWebSource(null);
        onOpenUrl(entry.href);
      }
      return;
    }

    const link = target.closest<HTMLAnchorElement>("a.prism-md-link, a[data-prism-href]");
    if (link) {
      event.preventDefault();
      const href = link.getAttribute("data-prism-href") || link.getAttribute("href") || link.href;
      if (href) {
        onOpenUrl(href);
      }
      return;
    }

    const img = target.closest<HTMLImageElement>("img.prism-md-inline-image, img[data-prism-img-src]");
    if (img && onOpenImage) {
      event.preventDefault();
      onOpenImage(
        img.getAttribute("data-prism-img-src") || img.getAttribute("src") || img.src,
        img.getAttribute("data-prism-img-alt") || img.getAttribute("alt") || img.alt || "Image",
        { sourceElement: img },
      );
      return;
    }

    const sideHl = target.closest<HTMLElement>(
      ".prism-side-hl, .prism-side-hl-badge, [data-prism-side-hl-idx]",
    );
    if (sideHl && onOpenSideQuestionThread && sideQuestions?.length) {
      // Allow dragging to select text inside a highlighted passage without reopening the drawer
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        return;
      }
      const idx = extractIndexedClass(sideHl, "prism-side-hl-idx-");
      const thread = idx !== null ? sideQuestions[idx] : undefined;
      if (thread) {
        event.preventDefault();
        event.stopPropagation();
        cancelPendingHide();
        setHoveredSideQuestion(null);
        onOpenSideQuestionThread(thread);
      }
    }
  };

  const handleClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;
    activateTarget(target, event);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        ".prism-citation-chip, .prism-web-source-chip, .prism-code-copy, .prism-table-copy, .prism-side-hl, .prism-side-hl-badge",
      )
    ) {
      activateTarget(target, event);
    }
  };

  const handlePointerOver = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const citBtn = target?.closest<HTMLElement>(".prism-citation-chip, [data-prism-citation-idx]");
    if (citBtn) {
      showCitationPopover(citBtn);
      return;
    }
    const webSrcBtn = target?.closest<HTMLElement>(".prism-web-source-chip, [data-prism-wsrc-idx]");
    if (webSrcBtn) {
      showWebSourcePopover(webSrcBtn);
      return;
    }
    const sideHl = target?.closest<HTMLElement>(
      ".prism-side-hl, .prism-side-hl-badge, [data-prism-side-hl-idx]",
    );
    if (sideHl && sideQuestions?.length) {
      const idx = extractIndexedClass(sideHl, "prism-side-hl-idx-");
      const thread = idx !== null ? sideQuestions[idx] : undefined;
      if (thread && idx !== null) {
        showSideQuestionPopover(sideHl, thread, idx);
      }
    }
  };

  const handlePointerOut = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const activeChip = target?.closest<HTMLElement>(
      ".prism-citation-chip, [data-prism-citation-idx], .prism-web-source-chip, [data-prism-wsrc-idx], .prism-side-hl, .prism-side-hl-badge, [data-prism-side-hl-idx]",
    );
    if (activeChip) {
      const related = event.relatedTarget as HTMLElement | null;
      if (related && activeChip.contains(related)) return;
      scheduleHidePopover();
    }
  };

  const handleFocusIn = (event: FocusEvent) => {
    const target = event.target as HTMLElement | null;
    const citBtn = target?.closest<HTMLElement>(".prism-citation-chip, [data-prism-citation-idx]");
    if (citBtn) {
      showCitationPopover(citBtn);
      return;
    }
    const webSrcBtn = target?.closest<HTMLElement>(".prism-web-source-chip, [data-prism-wsrc-idx]");
    if (webSrcBtn) {
      showWebSourcePopover(webSrcBtn);
      return;
    }
    const sideHl = target?.closest<HTMLElement>(
      ".prism-side-hl, .prism-side-hl-badge, [data-prism-side-hl-idx]",
    );
    if (sideHl && sideQuestions?.length) {
      const idx = extractIndexedClass(sideHl, "prism-side-hl-idx-");
      const thread = idx !== null ? sideQuestions[idx] : undefined;
      if (thread && idx !== null) {
        showSideQuestionPopover(sideHl, thread, idx);
      }
    }
  };

  const handleFocusOut = (event: FocusEvent) => {
    const target = event.target as HTMLElement | null;
    const activeChip = target?.closest<HTMLElement>(
      ".prism-citation-chip, [data-prism-citation-idx], .prism-web-source-chip, [data-prism-wsrc-idx], .prism-side-hl, .prism-side-hl-badge, [data-prism-side-hl-idx]",
    );
    if (activeChip) {
      scheduleHidePopover();
    }
  };

  return (
    <div
      ref={rootRef}
      class={containerClass}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onMouseOver={handlePointerOver}
      onMouseOut={handlePointerOut}
      onFocusIn={handleFocusIn}
      onFocusOut={handleFocusOut}
    >
      {segments.map((seg, idx) => {
        if (seg.kind === "diagram") {
          const entry = doc.codeBlocks[seg.blockIdx];
          if (!entry) return null;
          return (
            <InteractiveVisualBlock
              key={`diag-${idx}`}
              entry={entry}
              onCopy={onCopy}
              onOpenImage={onOpenImage}
              onDownloadImage={onDownloadImage}
              onSaveImageToNote={onSaveImageToNote}
            />
          );
        }
        return <div key={`html-${idx}`} class="prism-md-segment" dangerouslySetInnerHTML={{ __html: seg.html }} />;
      })}

      {hoveredCitation && (
        <div
          class={`prism-citation-popover is-fixed ${hoveredCitation.below ? "is-below" : "is-above"}`}
          role="tooltip"
          style={{
            left: `${hoveredCitation.left}px`,
            top: `${hoveredCitation.top}px`,
            width: `${hoveredCitation.width}px`,
          }}
          onMouseEnter={cancelPendingHide}
          onMouseLeave={scheduleHidePopover}
        >
          <span
            class="prism-citation-popover-caret"
            aria-hidden="true"
            style={{ left: `${hoveredCitation.caretLeft}px` }}
          />
          <div class="prism-popover-head">
            <span
              class="prism-popover-title"
              title={hoveredCitation.citation.paperTitle ?? hoveredCitation.citation.authorYear}
            >
              {hoveredCitation.citation.authorYear ||
                hoveredCitation.citation.paperTitle ||
                t("msg.citedPassage")}
            </span>
            <span class="prism-popover-page">
              {hoveredCitation.citation.sectionTitle
                ? hoveredCitation.citation.sectionTitle
                : t("msg.popoverPage", { page: hoveredCitation.citation.pageNumber })}
            </span>
          </div>
          <div class="prism-popover-body">
            <span class="prism-popover-quote">“{hoveredCitation.citation.quoteSnippet}”</span>
          </div>
          <button
            type="button"
            class="prism-popover-foot"
            onClick={(e) => {
              e.stopPropagation();
              const targetCitation = hoveredCitation.citation;
              cancelPendingHide();
              setHoveredCitation(null);
              onJumpToCitation(targetCitation);
            }}
          >
            <FileTextIcon size={12} class="prism-popover-foot-icon" />
            <span>
              {t("msg.popoverJumpHint", { page: hoveredCitation.citation.pageNumber })}
            </span>
          </button>
        </div>
      )}

      {hoveredWebSource && (
        <div
          class={`prism-citation-popover prism-web-source-popover is-fixed ${hoveredWebSource.below ? "is-below" : "is-above"}`}
          role="tooltip"
          style={{
            left: `${hoveredWebSource.left}px`,
            top: `${hoveredWebSource.top}px`,
            width: `${hoveredWebSource.width}px`,
          }}
          onMouseEnter={cancelPendingHide}
          onMouseLeave={scheduleHidePopover}
        >
          <span
            class="prism-citation-popover-caret"
            aria-hidden="true"
            style={{ left: `${hoveredWebSource.caretLeft}px` }}
          />
          <div class="prism-popover-head">
            <span class="prism-web-source-pop-domain">
              <GlobeIcon size={11} />
              <span>{hoveredWebSource.source.host || t("msg.webSourceLabel")}</span>
            </span>
            {hoveredWebSource.source.sourceNumber && (
              <span class="prism-web-source-pop-num">
                #{hoveredWebSource.source.sourceNumber}
              </span>
            )}
          </div>
          <div class="prism-popover-body">
            <span class="prism-web-source-pop-title">{hoveredWebSource.source.title}</span>
            <span class="prism-web-source-pop-url" title={hoveredWebSource.source.href}>
              {hoveredWebSource.source.href}
            </span>
          </div>
          <button
            type="button"
            class="prism-popover-foot prism-web-source-pop-foot"
            onClick={(e) => {
              e.stopPropagation();
              const href = hoveredWebSource.source.href;
              cancelPendingHide();
              setHoveredWebSource(null);
              onOpenUrl(href);
            }}
          >
            <ExternalWindowIcon size={11} class="prism-popover-foot-icon" />
            <span>
              {t("msg.webSourceOpenHint", {
                host: hoveredWebSource.source.host || t("msg.webSourceLabel"),
              })}
            </span>
          </button>
        </div>
      )}

      {unmatchedSideThreads.length > 0 && (
        <div class="prism-side-fallback-strip">
          {unmatchedSideThreads.map((thread) => {
            const count = Math.max(
              1,
              thread.turns.filter((turn) => turn.role === "user").length,
            );
            return (
              <button
                key={thread.id}
                type="button"
                class="prism-side-fallback-chip"
                onMouseEnter={(e) =>
                  showSideQuestionPopover(e.currentTarget as HTMLElement, thread, -1)
                }
                onMouseLeave={scheduleHidePopover}
                onClick={(e) => {
                  e.stopPropagation();
                  cancelPendingHide();
                  setHoveredSideQuestion(null);
                  onOpenSideQuestionThread?.(thread);
                }}
              >
                <MessageSquareIcon size={11} />
                <span class="prism-side-fallback-chip-text">
                  {formatQuoteChipPreview(thread.selectedText, 36)}
                </span>
                <span class="prism-side-fallback-chip-count">{count}</span>
              </button>
            );
          })}
        </div>
      )}

      {hoveredSideQuestion && (
        <SideQuestionHighlightPopover
          thread={hoveredSideQuestion.thread}
          left={hoveredSideQuestion.left}
          top={hoveredSideQuestion.top}
          caretLeft={hoveredSideQuestion.caretLeft}
          width={hoveredSideQuestion.width}
          below={hoveredSideQuestion.below}
          onMouseEnter={cancelPendingHide}
          onMouseLeave={scheduleHidePopover}
          onOpen={(thread) => {
            cancelPendingHide();
            setHoveredSideQuestion(null);
            onOpenSideQuestionThread?.(thread);
          }}
          onDelete={
            onDeleteSideQuestionThread
              ? (threadId) => {
                  cancelPendingHide();
                  setHoveredSideQuestion(null);
                  onDeleteSideQuestionThread(threadId);
                }
              : undefined
          }
        />
      )}
    </div>
  );
});

/**
 * Off-the-shelf `markdown-it` + `KaTeX` + `highlight.js` real-time Markdown renderer
 * for chat messages, preserving interactive Zotero citation chips, hover quote popovers,
 * callout admonitions, footnotes, collapsible details, copyable tables, syntax-highlighted
 * code blocks, rich Mermaid/DOT/SVG/Chart/CSV/ASCII visual cards, and lightbox images.
 *
 * While streaming long responses, completed preceding blocks are split out into memoized
 * `<MarkdownBlock>` chunks so each token delta only re-parses and hydrates the final tail block.
 */
function MarkdownRendererImpl(props: MarkdownRendererProps): JSX.Element {
  const { content, citations, isStreaming = false } = props;
  const streamingSplit = useMemo(
    () => (isStreaming && content.length > 480 ? splitStreamingMarkdownBlocks(content) : null),
    [content, isStreaming],
  );

  if (streamingSplit && streamingSplit.settled.length > 0) {
    return (
      <div class="prism-md">
        {streamingSplit.settled.map((chunk, idx) => (
          <MarkdownBlock
            key={`s-${idx}`}
            content={chunk}
            citations={citations}
            isStreaming={false}
            containerClass="prism-md-chunk"
            onJumpToCitation={props.onJumpToCitation}
            onOpenUrl={props.onOpenUrl}
            onCopy={props.onCopy}
            onOpenImage={props.onOpenImage}
            onDownloadImage={props.onDownloadImage}
            onSaveImageToNote={props.onSaveImageToNote}
          />
        ))}
        {streamingSplit.tail && (
          <MarkdownBlock
            key="tail"
            content={streamingSplit.tail}
            citations={citations}
            isStreaming={true}
            containerClass="prism-md-chunk"
            onJumpToCitation={props.onJumpToCitation}
            onOpenUrl={props.onOpenUrl}
            onCopy={props.onCopy}
            onOpenImage={props.onOpenImage}
            onDownloadImage={props.onDownloadImage}
            onSaveImageToNote={props.onSaveImageToNote}
          />
        )}
      </div>
    );
  }

  return <MarkdownBlock {...props} isStreaming={isStreaming} containerClass="prism-md" />;
}

export const MarkdownRenderer = memo(MarkdownRendererImpl);
