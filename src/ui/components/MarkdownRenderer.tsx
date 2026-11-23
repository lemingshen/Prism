import type { JSX } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import { renderLatexToMathMlHtml } from "../../core/markdown/latexMath";
import {
  parseMermaidDiagram,
  sanitizeInlineSvg,
  type MermaidDiagramSvg,
} from "../../core/markdown/mermaidSvg";
import {
  parseMarkdownBlocks,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
} from "../../core/markdown/parser";
import { tokenizeCodeLine } from "../../core/markdown/syntaxHighlight";
import type { CitationAnchor } from "../../core/types";
import { CheckIcon, CopyIcon } from "./Icons";

export function MathFormula({
  latex,
  display,
}: {
  latex: string;
  display: "inline" | "block";
}): JSX.Element {
  const mathHtml = useMemo(() => renderLatexToMathMlHtml(latex, display), [latex, display]);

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

function CitationChip({
  label,
  citation,
  onJump,
}: {
  label: string;
  citation?: CitationAnchor;
  onJump: (citation: CitationAnchor) => void;
}): JSX.Element {
  const [popoverStyle, setPopoverStyle] = useState<{ left: number; top: number; below: boolean } | null>(
    null,
  );
  const chipRef = useRef<HTMLButtonElement>(null);

  const openPopover = () => {
    if (!citation || !chipRef.current) return;
    const rect = chipRef.current.getBoundingClientRect();
    const popWidth = Math.min(256, Math.max(180, window.innerWidth - 20));
    const centeredLeft = rect.left + rect.width / 2 - popWidth / 2;
    const clampedLeft = Math.max(10, Math.min(window.innerWidth - popWidth - 10, centeredLeft));
    const showBelow = rect.top < 140;
    setPopoverStyle({
      left: clampedLeft,
      top: showBelow ? rect.bottom + 6 : rect.top - 6,
      below: showBelow,
    });
  };

  return (
    <span
      class="prism-citation-wrap"
      onMouseEnter={openPopover}
      onMouseLeave={() => setPopoverStyle(null)}
    >
      <button
        ref={chipRef}
        type="button"
        class={`prism-citation-chip ${citation ? "is-grounded" : ""}`}
        disabled={!citation}
        onFocus={openPopover}
        onBlur={() => setPopoverStyle(null)}
        onClick={() => {
          if (citation) onJump(citation);
        }}
      >
        {label}
      </button>
      {popoverStyle && citation && (
        <span
          class={`prism-citation-popover is-fixed ${popoverStyle.below ? "is-below" : "is-above"}`}
          role="tooltip"
          style={{
            left: `${popoverStyle.left}px`,
            top: `${popoverStyle.top}px`,
          }}
        >
          <span class="prism-popover-head">
            <span class="prism-popover-title">{citation.paperTitle ?? "Cited Passage"}</span>
            <span class="prism-popover-page">p. {citation.pageNumber}</span>
          </span>
          <span class="prism-popover-quote">“{citation.quoteSnippet}”</span>
          <span class="prism-popover-hint">
            Click to jump &amp; highlight sentence on p. {citation.pageNumber}
          </span>
        </span>
      )}
    </span>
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

function HighlightedCode({ language, code }: { language: string; code: string }): JSX.Element {
  const lines = code.split("\n");
  return (
    <pre class="prism-code-block">
      <code>
        {lines.map((line, lIdx) => {
          const tokens = tokenizeCodeLine(line, language);
          return (
            <span key={lIdx} class="prism-code-line">
              {tokens.map((tok, tIdx) =>
                tok.kind === "plain" ? (
                  <span key={tIdx}>{tok.value}</span>
                ) : (
                  <span key={tIdx} class={`prism-tok-${tok.kind}`}>
                    {tok.value}
                  </span>
                ),
              )}
              {lIdx < lines.length - 1 ? "\n" : ""}
            </span>
          );
        })}
      </code>
    </pre>
  );
}

function CodeOrDiagramBlock({
  language,
  code,
  onCopy,
}: {
  language: string;
  code: string;
  onCopy: (text: string) => void;
}): JSX.Element {
  const [copied, setCopied] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const lowerLang = language.trim().toLowerCase();

  const mermaidDiagram = useMemo(
    () => (lowerLang === "mermaid" ? parseMermaidDiagram(code) : null),
    [lowerLang, code],
  );
  const sanitizedSvg = useMemo(
    () => (lowerLang === "svg" ? sanitizeInlineSvg(code) : null),
    [lowerLang, code],
  );
  const hasDiagramPreview = Boolean(mermaidDiagram || sanitizedSvg);

  return (
    <div class="prism-code-wrap">
      <div class="prism-code-head">
        <span class="prism-code-lang">{language || "code"}</span>
        <div class="prism-code-head-actions">
          {hasDiagramPreview && (
            <button
              type="button"
              class="prism-code-copy"
              onClick={() => setShowSource((v) => !v)}
            >
              <span>{showSource ? "Preview" : "Source"}</span>
            </button>
          )}
          <button
            type="button"
            class="prism-code-copy"
            onClick={() => {
              onCopy(code);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            }}
          >
            {copied ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>

      {hasDiagramPreview && !showSource ? (
        <div class="prism-diagram-stage">
          {mermaidDiagram ? (
            <MermaidSvgView diagram={mermaidDiagram} />
          ) : (
            <div
              class="prism-inline-svg-host"
              dangerouslySetInnerHTML={{ __html: sanitizedSvg! }}
            />
          )}
        </div>
      ) : (
        <HighlightedCode language={language} code={code} />
      )}
    </div>
  );
}

function renderInlineNodes(
  nodes: MarkdownInlineNode[],
  onJumpToCitation: (citation: CitationAnchor) => void,
  onOpenUrl: (url: string) => void,
  onOpenImage?: (src: string, alt: string) => void,
): JSX.Element[] {
  return nodes.map((node, idx) => {
    switch (node.type) {
      case "br":
        return <br key={idx} />;
      case "strong":
        return (
          <strong key={idx}>
            {renderInlineNodes(node.children, onJumpToCitation, onOpenUrl, onOpenImage)}
          </strong>
        );
      case "em":
        return (
          <em key={idx}>
            {renderInlineNodes(node.children, onJumpToCitation, onOpenUrl, onOpenImage)}
          </em>
        );
      case "del":
        return (
          <del key={idx}>
            {renderInlineNodes(node.children, onJumpToCitation, onOpenUrl, onOpenImage)}
          </del>
        );
      case "code":
        return (
          <code key={idx} class="prism-inline-code">
            {node.value}
          </code>
        );
      case "math_inline":
        return <MathFormula key={idx} latex={node.latex} display="inline" />;
      case "link":
        return (
          <a
            key={idx}
            href={node.href}
            class="prism-md-link"
            title={node.href}
            onClick={(e) => {
              e.preventDefault();
              onOpenUrl(node.href);
            }}
          >
            {node.label}
          </a>
        );
      case "image":
        return (
          <img
            key={idx}
            src={node.src}
            alt={node.alt || "Embedded image"}
            class="prism-md-inline-image"
            onClick={() => onOpenImage?.(node.src, node.alt || "Image")}
          />
        );
      case "citation":
        return (
          <CitationChip
            key={idx}
            label={node.label}
            citation={node.citation}
            onJump={onJumpToCitation}
          />
        );
      default:
        return <span key={idx}>{node.value}</span>;
    }
  });
}

function renderBlocks(
  blocks: MarkdownBlockNode[],
  onJumpToCitation: (citation: CitationAnchor) => void,
  onOpenUrl: (url: string) => void,
  onCopy: (text: string) => void,
  onOpenImage?: (src: string, alt: string) => void,
): JSX.Element[] {
  return blocks.map((block, idx) => {
    switch (block.type) {
      case "heading":
        return (
          <div key={idx} class={`prism-md-heading level-${block.level}`}>
            {renderInlineNodes(block.children, onJumpToCitation, onOpenUrl, onOpenImage)}
          </div>
        );
      case "paragraph":
        return (
          <p key={idx} class="prism-md-para">
            {renderInlineNodes(block.children, onJumpToCitation, onOpenUrl, onOpenImage)}
          </p>
        );
      case "code":
        return (
          <CodeOrDiagramBlock
            key={idx}
            language={block.language}
            code={block.code}
            onCopy={onCopy}
          />
        );
      case "math_block":
        return <MathFormula key={idx} latex={block.latex} display="block" />;
      case "blockquote":
        return (
          <blockquote key={idx} class="prism-md-blockquote">
            {renderBlocks(block.blocks, onJumpToCitation, onOpenUrl, onCopy, onOpenImage)}
          </blockquote>
        );
      case "list": {
        const ListTag = block.ordered ? "ol" : "ul";
        return (
          <ListTag key={idx} class="prism-md-list">
            {block.items.map((item, liIdx) => (
              <li key={liIdx} class={typeof item.checked === "boolean" ? "prism-task-li" : undefined}>
                {typeof item.checked === "boolean" && (
                  <input
                    type="checkbox"
                    class="prism-task-check"
                    checked={item.checked}
                    readOnly
                    tabIndex={-1}
                  />
                )}
                <span>
                  {renderInlineNodes(item.children, onJumpToCitation, onOpenUrl, onOpenImage)}
                </span>
              </li>
            ))}
          </ListTag>
        );
      }
      case "table":
        return (
          <div key={idx} class="prism-table-wrap">
            <table class="prism-md-table">
              <thead>
                <tr>
                  {block.headers.map((h, hIdx) => (
                    <th key={hIdx} style={block.alignments[hIdx] ? { textAlign: block.alignments[hIdx]! } : undefined}>
                      {renderInlineNodes(h, onJumpToCitation, onOpenUrl, onOpenImage)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} style={block.alignments[cIdx] ? { textAlign: block.alignments[cIdx]! } : undefined}>
                        {renderInlineNodes(cell, onJumpToCitation, onOpenUrl, onOpenImage)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "hr":
        return <hr key={idx} class="prism-md-hr" />;
    }
  });
}

export interface MarkdownRendererProps {
  content: string;
  citations?: CitationAnchor[];
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenUrl: (url: string) => void;
  onCopy: (text: string) => void;
  onOpenImage?: (src: string, alt: string) => void;
}

export function MarkdownRenderer({
  content,
  citations,
  onJumpToCitation,
  onOpenUrl,
  onCopy,
  onOpenImage,
}: MarkdownRendererProps): JSX.Element {
  const blocks = useMemo(
    () => parseMarkdownBlocks(content, citations),
    [content, citations],
  );
  return (
    <div class="prism-md">
      {renderBlocks(blocks, onJumpToCitation, onOpenUrl, onCopy, onOpenImage)}
    </div>
  );
}
