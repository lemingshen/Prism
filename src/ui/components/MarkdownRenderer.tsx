import type { JSX } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { renderLatexWithKatex } from "../../core/markdown/katexRenderer";
import {
  renderMarkdownDocument,
  type RenderedCodeBlockEntry,
} from "../../core/markdown/markdownItEngine";
import type { MermaidDiagramSvg } from "../../core/markdown/mermaidSvg";
import type { CitationAnchor } from "../../core/types";
import { useI18n } from "../i18nContext";
import { CheckIcon, CopyIcon } from "./Icons";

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

function MermaidSvgView({ diagram }: { diagram: MermaidDiagramSvg }): JSX.Element {
  const markerId = useMemo(
    () => `prism-arrow-${Math.random().toString(36).slice(2, 8)}`,
    [],
  );

  if (diagram.kind === "sequence" && diagram.participants && diagram.messages) {
    return (
      <svg
        class="prism-mermaid-svg"
        viewBox={`0 0 ${diagram.width} ${diagram.height}`}
        width={diagram.width}
        height={diagram.height}
      >
        <defs>
          <marker
            id={markerId}
            markerWidth="8"
            markerHeight="8"
            refX="7"
            refY="4"
            orient="auto"
          >
            <path d="M0,1 L7,4 L0,7 Z" fill="var(--prism-accent-text)" />
          </marker>
        </defs>
        {diagram.participants.map((p) => (
          <g key={p.id}>
            <line
              x1={p.x}
              y1={36}
              x2={p.x}
              y2={diagram.height - 14}
              stroke="var(--prism-border-strong)"
              stroke-dasharray="4 3"
              stroke-width="1.2"
            />
            <rect
              x={p.x - 48}
              y={10}
              width={96}
              height={26}
              rx={6}
              fill="var(--prism-toolbar-bg)"
              stroke="var(--prism-accent-border)"
              stroke-width="1.2"
            />
            <text
              x={p.x}
              y={27}
              text-anchor="middle"
              font-size="11"
              font-weight="600"
              fill="var(--prism-text)"
            >
              {p.label.slice(0, 14)}
            </text>
          </g>
        ))}
        {diagram.messages.map((m, idx) => (
          <g key={idx}>
            <line
              x1={m.fromX}
              y1={m.y}
              x2={m.toX}
              y2={m.y}
              stroke="var(--prism-accent-text)"
              stroke-width="1.4"
              stroke-dasharray={m.dashed ? "4 3" : undefined}
              marker-end={`url(#${markerId})`}
            />
            <text
              x={(m.fromX + m.toX) / 2}
              y={m.y - 6}
              text-anchor="middle"
              font-size="10.5"
              fill="var(--prism-text-secondary)"
            >
              {m.label.slice(0, 28)}
            </text>
          </g>
        ))}
      </svg>
    );
  }

  return (
    <svg
      class="prism-mermaid-svg"
      viewBox={`0 0 ${diagram.width} ${diagram.height}`}
      width={diagram.width}
      height={diagram.height}
    >
      <defs>
        <marker id={markerId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
          <path d="M0,1 L7,4 L0,7 Z" fill="var(--prism-accent-text)" />
        </marker>
      </defs>
      {diagram.edges?.map((e, idx) => (
        <g key={idx}>
          <line
            x1={e.fromX}
            y1={e.fromY}
            x2={e.toX}
            y2={e.toY}
            stroke="var(--prism-accent-text)"
            stroke-width="1.4"
            stroke-dasharray={e.dashed ? "4 3" : undefined}
            marker-end={`url(#${markerId})`}
          />
          {e.label && (
            <text
              x={(e.fromX + e.toX) / 2}
              y={(e.fromY + e.toY) / 2 - 4}
              text-anchor="middle"
              font-size="10"
              fill="var(--prism-muted)"
            >
              {e.label}
            </text>
          )}
        </g>
      ))}
      {diagram.nodes?.map((n) => {
        const cx = n.x + n.w / 2;
        const cy = n.y + n.h / 2;
        return (
          <g key={n.id}>
            {n.shape === "diamond" ? (
              <polygon
                points={`${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h} ${n.x},${cy}`}
                fill="var(--prism-toolbar-bg)"
                stroke="var(--prism-accent-border)"
                stroke-width="1.3"
              />
            ) : (
              <rect
                x={n.x}
                y={n.y}
                width={n.w}
                height={n.h}
                rx={n.shape === "circle" ? n.h / 2 : n.shape === "round" ? 12 : 6}
                fill="var(--prism-toolbar-bg)"
                stroke="var(--prism-accent-border)"
                stroke-width="1.3"
              />
            )}
            <text
              x={cx}
              y={cy + 4}
              text-anchor="middle"
              font-size="11"
              font-weight="500"
              fill="var(--prism-text)"
            >
              {n.label.slice(0, 24)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function InteractiveDiagramBlock({
  entry,
  onCopy,
}: {
  entry: RenderedCodeBlockEntry;
  onCopy: (text: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [showSource, setShowSource] = useState(false);

  return (
    <div class="prism-code-wrap">
      <div class="prism-code-head">
        <span class="prism-code-lang">{entry.language || "diagram"}</span>
        <div class="prism-code-head-actions">
          <button
            type="button"
            class="prism-code-copy"
            onClick={() => setShowSource((v) => !v)}
          >
            <span>{showSource ? t("common.preview") : t("common.source")}</span>
          </button>
          <button
            type="button"
            class="prism-code-copy"
            onClick={() => {
              onCopy(entry.code);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
          >
            {copied ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            <span>{copied ? t("common.copied") : t("common.copy")}</span>
          </button>
        </div>
      </div>

      {!showSource ? (
        <div class="prism-diagram-stage">
          {entry.mermaid ? (
            <MermaidSvgView diagram={entry.mermaid} />
          ) : (
            <div
              class="prism-inline-svg-host"
              dangerouslySetInnerHTML={{ __html: entry.sanitizedSvg ?? "" }}
            />
          )}
        </div>
      ) : (
        <pre class="prism-code-block">
          <code>{entry.code}</code>
        </pre>
      )}
    </div>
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
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenUrl: (url: string) => void;
  onCopy: (text: string) => void;
  onOpenImage?: (src: string, alt: string) => void;
}

/**
 * Off-the-shelf `markdown-it` + `KaTeX` + `highlight.js` real-time Markdown renderer
 * for chat messages, preserving interactive Zotero citation chips, hover quote popovers,
 * syntax-highlighted copyable code blocks, Mermaid/SVG diagrams, and lightbox images.
 */
export function MarkdownRenderer({
  content,
  citations,
  onJumpToCitation,
  onOpenUrl,
  onCopy,
  onOpenImage,
}: MarkdownRendererProps): JSX.Element {
  const { t } = useI18n();
  const doc = useMemo(
    () => renderMarkdownDocument(content, citations),
    [content, citations],
  );
  const segments = useMemo(() => splitHtmlByDiagramSlots(doc.html), [doc.html]);
  const rootRef = useRef<HTMLDivElement>(null);

  const [hoveredCitation, setHoveredCitation] = useState<{
    citation: CitationAnchor;
    left: number;
    top: number;
    below: boolean;
  } | null>(null);

  const showCitationPopover = (btn: HTMLElement) => {
    const idxAttr = btn.getAttribute("data-prism-citation-idx");
    if (idxAttr === null) return;
    const entry = doc.citations[Number(idxAttr)];
    if (!entry?.citation) return;
    const rect = btn.getBoundingClientRect();
    const popWidth = Math.min(256, Math.max(180, window.innerWidth - 20));
    const centeredLeft = rect.left + rect.width / 2 - popWidth / 2;
    const clampedLeft = Math.max(10, Math.min(window.innerWidth - popWidth - 10, centeredLeft));
    const showBelow = rect.top < 140;
    setHoveredCitation({
      citation: entry.citation,
      left: clampedLeft,
      top: showBelow ? rect.bottom + 6 : rect.top - 6,
      below: showBelow,
    });
  };

  const handleClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const copyBtn = target.closest<HTMLButtonElement>("[data-prism-copy-idx]");
    if (copyBtn) {
      const idx = Number(copyBtn.getAttribute("data-prism-copy-idx"));
      const block = doc.codeBlocks[idx];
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

    const citBtn = target.closest<HTMLButtonElement>("[data-prism-citation-idx]");
    if (citBtn) {
      const idx = Number(citBtn.getAttribute("data-prism-citation-idx"));
      const entry = doc.citations[idx];
      if (entry?.citation) {
        event.preventDefault();
        onJumpToCitation(entry.citation);
      }
      return;
    }

    const link = target.closest<HTMLAnchorElement>("a[data-prism-href]");
    if (link) {
      event.preventDefault();
      const href = link.getAttribute("data-prism-href") || link.href;
      if (href) {
        onOpenUrl(href);
      }
      return;
    }

    const img = target.closest<HTMLImageElement>("img[data-prism-img-src]");
    if (img && onOpenImage) {
      event.preventDefault();
      onOpenImage(
        img.getAttribute("data-prism-img-src") || img.src,
        img.getAttribute("data-prism-img-alt") || img.alt || "Image",
      );
    }
  };

  const handlePointerOver = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const citBtn = target?.closest<HTMLElement>("[data-prism-citation-idx]");
    if (citBtn) {
      showCitationPopover(citBtn);
    }
  };

  const handlePointerOut = (event: MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const citBtn = target?.closest<HTMLElement>("[data-prism-citation-idx]");
    if (citBtn) {
      setHoveredCitation(null);
    }
  };

  return (
    <div
      ref={rootRef}
      class="prism-md"
      onClick={handleClick}
      onMouseOver={handlePointerOver}
      onMouseOut={handlePointerOut}
    >
      {segments.map((seg, idx) => {
        if (seg.kind === "diagram") {
          const entry = doc.codeBlocks[seg.blockIdx];
          if (!entry) return null;
          return <InteractiveDiagramBlock key={`diag-${idx}`} entry={entry} onCopy={onCopy} />;
        }
        return <div key={`html-${idx}`} class="prism-md-segment" dangerouslySetInnerHTML={{ __html: seg.html }} />;
      })}

      {hoveredCitation && (
        <span
          class={`prism-citation-popover is-fixed ${hoveredCitation.below ? "is-below" : "is-above"}`}
          role="tooltip"
          style={{
            left: `${hoveredCitation.left}px`,
            top: `${hoveredCitation.top}px`,
          }}
        >
          <span class="prism-popover-head">
            <span class="prism-popover-title">
              {hoveredCitation.citation.paperTitle ?? t("msg.citedPassage")}
            </span>
            <span class="prism-popover-page">p. {hoveredCitation.citation.pageNumber}</span>
          </span>
          <span class="prism-popover-quote">“{hoveredCitation.citation.quoteSnippet}”</span>
          <span class="prism-popover-hint">
            {t("msg.popoverJumpHint", { page: hoveredCitation.citation.pageNumber })}
          </span>
        </span>
      )}
    </div>
  );
}
