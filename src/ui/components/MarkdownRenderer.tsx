import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { renderLatexWithKatex } from "../../core/markdown/katexRenderer";
import {
  renderMarkdownDocument,
  splitStreamingMarkdownBlocks,
} from "../../core/markdown/markdownItEngine";
import type { CitationAnchor } from "../../core/types";
import { useI18n } from "../i18nContext";
import { InteractiveVisualBlock } from "./DiagramRenderer";
import { FileTextIcon } from "./Icons";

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
  isStreaming?: boolean;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenUrl: (url: string) => void;
  onCopy: (text: string) => void;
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

function extractIndexedClass(el: HTMLElement, prefix: string): number | null {
  const dataAttr =
    prefix === "prism-cit-idx-"
      ? el.getAttribute("data-prism-citation-idx")
      : prefix === "prism-tbl-idx-"
        ? el.getAttribute("data-prism-table-idx")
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

interface MarkdownBlockProps extends MarkdownRendererProps {
  containerClass?: string;
}

const MarkdownBlock = memo(function MarkdownBlockImpl({
  content,
  citations,
  isStreaming = false,
  containerClass = "prism-md",
  onJumpToCitation,
  onOpenUrl,
  onCopy,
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
  }, [doc, t]);

  const [hoveredCitation, setHoveredCitation] = useState<{
    citation: CitationAnchor;
    left: number;
    top: number;
    caretLeft: number;
    width: number;
    below: boolean;
  } | null>(null);
  const hideTimerRef = useRef<number | null>(null);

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
    }, 150);
  }, [cancelPendingHide]);

  useEffect(() => {
    return () => cancelPendingHide();
  }, [cancelPendingHide]);

  useEffect(() => {
    if (!hoveredCitation) return;
    const dismiss = () => {
      cancelPendingHide();
      setHoveredCitation(null);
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
  }, [hoveredCitation, cancelPendingHide]);

  const showCitationPopover = (btn: HTMLElement) => {
    const idx = extractIndexedClass(btn, "prism-cit-idx-");
    if (idx === null) return;
    const entry = doc.citations[idx];
    if (!entry?.citation) return;
    cancelPendingHide();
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
    setHoveredCitation({
      citation: entry.citation,
      left: clampedLeft,
      top: showBelow ? rect.bottom + 8 : rect.top - 8,
      caretLeft,
      width: popWidth,
      below: showBelow,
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
    if (target.closest(".prism-citation-chip, .prism-code-copy, .prism-table-copy")) {
      activateTarget(target, event);
    }
  };

  const handlePointerOver = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const citBtn = target?.closest<HTMLElement>(".prism-citation-chip, [data-prism-citation-idx]");
    if (citBtn) {
      showCitationPopover(citBtn);
    }
  };

  const handlePointerOut = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const citBtn = target?.closest<HTMLElement>(".prism-citation-chip, [data-prism-citation-idx]");
    if (citBtn) {
      const related = event.relatedTarget as HTMLElement | null;
      if (related && citBtn.contains(related)) return;
      scheduleHidePopover();
    }
  };

  const handleFocusIn = (event: FocusEvent) => {
    const target = event.target as HTMLElement | null;
    const citBtn = target?.closest<HTMLElement>(".prism-citation-chip, [data-prism-citation-idx]");
    if (citBtn) {
      showCitationPopover(citBtn);
    }
  };

  const handleFocusOut = (event: FocusEvent) => {
    const target = event.target as HTMLElement | null;
    const citBtn = target?.closest<HTMLElement>(".prism-citation-chip, [data-prism-citation-idx]");
    if (citBtn) {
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
