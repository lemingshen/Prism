import type { JSX } from "preact";
import { memo } from "preact/compat";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RenderedCodeBlockEntry } from "../../core/markdown/markdownItEngine";
import type {
  FlowchartNodeShape,
  MermaidDiagramSvg,
  MermaidFlowNode,
} from "../../core/markdown/mermaidSvg";
import {
  computeNiceAxisTicks,
  formatChartTickValue,
  wrapChartAxisLabel,
  type ChartVisualSpec,
  type DelimitedTableSpec,
} from "../../core/markdown/multimodalVisuals";
import { useI18n } from "../i18nContext";
import { CheckIcon, CopyIcon, DownloadIcon, EyeIcon, NoteIcon } from "./Icons";

const SVG_NS = "http://www.w3.org/2000/svg";

const SAFE_SVG_TAGS = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "marker",
  "clippath",
  "mask",
  "pattern",
  "title",
  "desc",
]);

const SAFE_SVG_ATTRS = new Set([
  "viewbox",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "d",
  "points",
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "transform",
  "text-anchor",
  "dominant-baseline",
  "alignment-baseline",
  "font-size",
  "font-weight",
  "font-family",
  "font-style",
  "letter-spacing",
  "dx",
  "dy",
  "id",
  "class",
  "offset",
  "stop-color",
  "stop-opacity",
  "gradientunits",
  "gradienttransform",
  "markerwidth",
  "markerheight",
  "refx",
  "refy",
  "orient",
  "marker-end",
  "marker-start",
  "marker-mid",
  "clip-path",
  "mask",
  "preserveaspectratio",
  "xmlns",
]);

function cloneSafeSvgNode(srcNode: Node, doc: Document): Node | null {
  if (srcNode.nodeType === Node.TEXT_NODE) {
    return doc.createTextNode(srcNode.textContent ?? "");
  }
  if (srcNode.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }
  const el = srcNode as Element;
  const tagLower = el.localName.toLowerCase();
  if (!SAFE_SVG_TAGS.has(tagLower)) {
    return null;
  }
  // Preserve camelCase SVG tag names (`linearGradient`, `radialGradient`, `clipPath`)
  const canonicalTag =
    tagLower === "lineargradient"
      ? "linearGradient"
      : tagLower === "radialgradient"
        ? "radialGradient"
        : tagLower === "clippath"
          ? "clipPath"
          : tagLower;

  const out = doc.createElementNS(SVG_NS, canonicalTag);
  for (let i = 0; i < el.attributes.length; i += 1) {
    const attr = el.attributes[i]!;
    const attrLower = attr.name.toLowerCase();
    if (!SAFE_SVG_ATTRS.has(attrLower)) continue;
    const val = attr.value.trim();
    if (/(?:javascript|vbscript|data):/i.test(val.replace(/\s+/g, ""))) continue;
    if (attrLower === "viewbox") {
      out.setAttribute("viewBox", val);
    } else if (attrLower === "preserveaspectratio") {
      out.setAttribute("preserveAspectRatio", val);
    } else if (attrLower === "markerwidth") {
      out.setAttribute("markerWidth", val);
    } else if (attrLower === "markerheight") {
      out.setAttribute("markerHeight", val);
    } else if (attrLower === "refx") {
      out.setAttribute("refX", val);
    } else if (attrLower === "refy") {
      out.setAttribute("refY", val);
    } else if (attrLower === "gradientunits") {
      out.setAttribute("gradientUnits", val);
    } else if (attrLower === "gradienttransform") {
      out.setAttribute("gradientTransform", val);
    } else {
      out.setAttribute(attr.name, val);
    }
  }

  for (let i = 0; i < el.childNodes.length; i += 1) {
    const clonedChild = cloneSafeSvgNode(el.childNodes[i]!, doc);
    if (clonedChild) out.appendChild(clonedChild);
  }
  return out;
}

/**
 * Mounts model-emitted inline SVG using `DOMParser("image/svg+xml")` + direct `createElementNS`
 * allowlist cloning, completely bypassing Gecko's `chrome://` `nsTreeSanitizer` while remaining
 * strictly XSS-safe.
 */
export const SafeSvgHost = memo(function SafeSvgHost({
  rawSvg,
  onMeasured,
}: {
  rawSvg: string;
  onMeasured?: (dims: { width: number; height: number }) => void;
}): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.textContent = "";
    try {
      const parser = new DOMParser();
      const parsed = parser.parseFromString(rawSvg, "image/svg+xml");
      const root = parsed.documentElement;
      if (!root || root.localName.toLowerCase() !== "svg") return;
      const safeSvg = cloneSafeSvgNode(root, document) as SVGSVGElement | null;
      if (!safeSvg) return;
      safeSvg.setAttribute("xmlns", SVG_NS);
      // Ensure viewBox exists so wide SVGs scale cleanly inside the sidebar & preview window
      let width = Number.parseFloat(safeSvg.getAttribute("width") ?? "");
      let height = Number.parseFloat(safeSvg.getAttribute("height") ?? "");
      const vb = safeSvg.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
      if (vb && vb.length === 4 && Number.isFinite(vb[2]) && Number.isFinite(vb[3]) && vb[2]! > 0 && vb[3]! > 0) {
        if (!Number.isFinite(width) || width <= 0) width = vb[2]!;
        if (!Number.isFinite(height) || height <= 0) height = vb[3]!;
      } else if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
        safeSvg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      }
      host.appendChild(safeSvg);
      if (onMeasured) {
        const rect = safeSvg.getBoundingClientRect();
        const finalW = Number.isFinite(width) && width > 0 ? width : Math.max(240, rect.width || 640);
        const finalH = Number.isFinite(height) && height > 0 ? height : Math.max(160, rect.height || 400);
        onMeasured({ width: finalW, height: finalH });
      }
    } catch {
      // Ignore malformed SVG during partial streaming
    }
  }, [rawSvg, onMeasured]);

  return <div ref={hostRef} class="prism-inline-svg-host" />;
});

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Serializes a live SVG DOM element to a standalone, theme-resolved `data:image/svg+xml;base64,...`
 * URL + raw XML so it renders crisply in the Zoom Preview Window, downloaded `.svg` files, and PNG conversion.
 */
export function exportSvgElementToDataUrl(
  svgEl: SVGSVGElement,
  options?: { preserveOriginalBackdrop?: boolean },
): {
  dataUrl: string;
  xml: string;
  width: number;
  height: number;
} | null {
  try {
    const computedRoot = window.getComputedStyle(document.documentElement);
    const resolveCssVars = (raw: string): string =>
      raw.replace(/var\((--[a-zA-Z0-9_-]+)(?:,\s*([^)]+))?\)/g, (_full, varName: string, fallback?: string) => {
        const resolved = computedRoot?.getPropertyValue(varName).trim() ?? "";
        return resolved || fallback?.trim() || "#64748b";
      });

    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", SVG_NS);

    const vb = clone.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
    const rect = svgEl.getBoundingClientRect();
    const width = Math.max(
      240,
      Math.round(
        (vb && vb.length === 4 && Number.isFinite(vb[2]) && vb[2]! > 0 ? vb[2]! : 0) ||
          Number.parseFloat(clone.getAttribute("width") ?? "") ||
          rect.width ||
          600,
      ),
    );
    const height = Math.max(
      120,
      Math.round(
        (vb && vb.length === 4 && Number.isFinite(vb[3]) && vb[3]! > 0 ? vb[3]! : 0) ||
          Number.parseFloat(clone.getAttribute("height") ?? "") ||
          rect.height ||
          320,
      ),
    );
    if (!clone.getAttribute("viewBox")) {
      clone.setAttribute("viewBox", `0 0 ${width} ${height}`);
    }
    clone.setAttribute("width", String(width));
    clone.setAttribute("height", String(height));

    // Inline font-family + resolve CSS custom properties on every descendant attribute
    const bgHex = computedRoot?.getPropertyValue("--prism-card-bg").trim() || "#ffffff";
    const fontFamily =
      computedRoot?.getPropertyValue("--prism-font-sans").trim() ||
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    if (!clone.getAttribute("font-family")) {
      clone.setAttribute("font-family", fontFamily);
    }

    const walk = (el: Element) => {
      for (let i = 0; i < el.attributes.length; i += 1) {
        const attr = el.attributes[i]!;
        if (attr.value.includes("var(--")) {
          el.setAttribute(attr.name, resolveCssVars(attr.value));
        }
      }
      for (let i = 0; i < el.children.length; i += 1) {
        walk(el.children[i]!);
      }
    };
    walk(clone);

    // Prepend solid theme-matched backdrop rectangle for theme-styled Mermaid/Chart SVGs,
    // while keeping AI-generated inline SVGs' own backdrop intact.
    if (!options?.preserveOriginalBackdrop) {
      const bgRect = document.createElementNS(SVG_NS, "rect");
      bgRect.setAttribute("x", "0");
      bgRect.setAttribute("y", "0");
      bgRect.setAttribute("width", String(width));
      bgRect.setAttribute("height", String(height));
      bgRect.setAttribute("rx", "8");
      bgRect.setAttribute("fill", bgHex);
      clone.insertBefore(bgRect, clone.firstChild);
    }

    const xml = new XMLSerializer().serializeToString(clone);
    return {
      dataUrl: `data:image/svg+xml;base64,${encodeUtf8Base64(xml)}`,
      xml,
      width,
      height,
    };
  } catch {
    return null;
  }
}

export async function rasterizeSvgDataUrlToPng(
  svgDataUrl: string,
  width: number,
  height: number,
): Promise<string | null> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("SVG rasterize failed"));
      el.src = svgDataUrl;
    });
    const scale = Math.min(2, 1600 / Math.max(width, height, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

function pickContrastingTextColor(fillHex?: string, explicitColor?: string): string {
  if (explicitColor) return explicitColor;
  if (!fillHex) return "var(--prism-text)";
  const hex = fillHex.trim().replace(/^#/, "");
  let r: number;
  let g: number;
  let b: number;
  if (hex.length === 3) {
    r = Number.parseInt(hex[0]! + hex[0]!, 16);
    g = Number.parseInt(hex[1]! + hex[1]!, 16);
    b = Number.parseInt(hex[2]! + hex[2]!, 16);
  } else if (hex.length >= 6) {
    r = Number.parseInt(hex.slice(0, 2), 16);
    g = Number.parseInt(hex.slice(2, 4), 16);
    b = Number.parseInt(hex.slice(4, 6), 16);
  } else {
    return "var(--prism-text)";
  }
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return "var(--prism-text)";
  }
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.56 ? "#0f172a" : "#f8fafc";
}

function renderFlowNodeShape(n: MermaidFlowNode): JSX.Element {
  const cx = n.x + n.w / 2;
  const cy = n.y + n.h / 2;
  const fill = n.fill || "var(--prism-toolbar-bg)";
  const stroke = n.stroke || "var(--prism-accent-border)";
  const shape: FlowchartNodeShape = n.shape;

  if (shape === "start_state") {
    return (
      <circle
        cx={cx}
        cy={cy}
        r={9}
        fill="var(--prism-accent)"
        stroke="var(--prism-accent)"
        stroke-width="1.5"
      />
    );
  }
  if (shape === "end_state") {
    return (
      <g>
        <circle cx={cx} cy={cy} r={10} fill="none" stroke="var(--prism-accent)" stroke-width="1.6" />
        <circle cx={cx} cy={cy} r={6} fill="var(--prism-accent)" />
      </g>
    );
  }
  if (shape === "diamond") {
    return (
      <polygon
        points={`${cx},${n.y} ${n.x + n.w},${cy} ${cx},${n.y + n.h} ${n.x},${cy}`}
        fill={fill}
        stroke={stroke}
        stroke-width="1.4"
      />
    );
  }
  if (shape === "hexagon") {
    const dx = Math.min(16, n.w * 0.16);
    return (
      <polygon
        points={`${n.x + dx},${n.y} ${n.x + n.w - dx},${n.y} ${n.x + n.w},${cy} ${n.x + n.w - dx},${n.y + n.h} ${n.x + dx},${n.y + n.h} ${n.x},${cy}`}
        fill={fill}
        stroke={stroke}
        stroke-width="1.4"
      />
    );
  }
  if (shape === "parallelogram") {
    const skew = Math.min(14, n.w * 0.14);
    return (
      <polygon
        points={`${n.x + skew},${n.y} ${n.x + n.w},${n.y} ${n.x + n.w - skew},${n.y + n.h} ${n.x},${n.y + n.h}`}
        fill={fill}
        stroke={stroke}
        stroke-width="1.4"
      />
    );
  }
  if (shape === "trapezoid") {
    const inset = Math.min(14, n.w * 0.14);
    return (
      <polygon
        points={`${n.x + inset},${n.y} ${n.x + n.w - inset},${n.y} ${n.x + n.w},${n.y + n.h} ${n.x},${n.y + n.h}`}
        fill={fill}
        stroke={stroke}
        stroke-width="1.4"
      />
    );
  }
  if (shape === "cylinder") {
    const ry = 7;
    const bodyTop = n.y + ry;
    const bodyBottom = n.y + n.h - ry;
    const rx = n.w / 2;
    return (
      <g>
        <path
          d={`M ${n.x} ${bodyTop} L ${n.x} ${bodyBottom} A ${rx} ${ry} 0 0 0 ${n.x + n.w} ${bodyBottom} L ${n.x + n.w} ${bodyTop} Z`}
          fill={fill}
          stroke={stroke}
          stroke-width="1.4"
        />
        <ellipse
          cx={cx}
          cy={bodyTop}
          rx={rx}
          ry={ry}
          fill={fill}
          stroke={stroke}
          stroke-width="1.4"
        />
      </g>
    );
  }
  if (shape === "circle" || shape === "double_circle") {
    const r = Math.min(n.w, n.h) / 2;
    return (
      <g>
        <circle cx={cx} cy={cy} r={r} fill={fill} stroke={stroke} stroke-width="1.4" />
        {shape === "double_circle" && (
          <circle cx={cx} cy={cy} r={Math.max(4, r - 4)} fill="none" stroke={stroke} stroke-width="1.2" />
        )}
      </g>
    );
  }
  if (shape === "subroutine") {
    return (
      <g>
        <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={5} fill={fill} stroke={stroke} stroke-width="1.4" />
        <line x1={n.x + 8} y1={n.y} x2={n.x + 8} y2={n.y + n.h} stroke={stroke} stroke-width="1.2" />
        <line x1={n.x + n.w - 8} y1={n.y} x2={n.x + n.w - 8} y2={n.y + n.h} stroke={stroke} stroke-width="1.2" />
      </g>
    );
  }
  const rx = shape === "stadium" ? n.h / 2 : shape === "round" ? 12 : 6;
  return (
    <rect
      x={n.x}
      y={n.y}
      width={n.w}
      height={n.h}
      rx={rx}
      fill={fill}
      stroke={stroke}
      stroke-width="1.4"
    />
  );
}

function MultilineSvgText({
  lines,
  cx,
  cy,
  fontSize = 11.5,
  fontWeight = "500",
  fill = "var(--prism-text)",
  lineHeight = 15,
}: {
  lines: string[];
  cx: number;
  cy: number;
  fontSize?: number;
  fontWeight?: string;
  fill?: string;
  lineHeight?: number;
}): JSX.Element | null {
  if (lines.length === 0) return null;
  const totalH = (lines.length - 1) * lineHeight;
  const startY = cy - totalH / 2 + fontSize * 0.35;
  return (
    <text
      x={cx}
      y={startY}
      text-anchor="middle"
      font-size={String(fontSize)}
      font-weight={fontWeight}
      fill={fill}
    >
      {lines.map((line, i) => (
        <tspan key={i} x={cx} dy={i === 0 ? "0" : String(lineHeight)}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeDonutArc(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const sweep = Math.min(359.99, endAngle - startAngle);
  const startOuter = polarToCartesian(cx, cy, outerR, startAngle);
  const endOuter = polarToCartesian(cx, cy, outerR, startAngle + sweep);
  const largeArc = sweep > 180 ? 1 : 0;

  if (innerR <= 0) {
    return `M ${cx} ${cy} L ${startOuter.x} ${startOuter.y} A ${outerR} ${outerR} 0 ${largeArc} 1 ${endOuter.x} ${endOuter.y} Z`;
  }
  const endInner = polarToCartesian(cx, cy, innerR, startAngle + sweep);
  const startInner = polarToCartesian(cx, cy, innerR, startAngle);
  return [
    `M ${startOuter.x} ${startOuter.y}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${endOuter.x} ${endOuter.y}`,
    `L ${endInner.x} ${endInner.y}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${startInner.x} ${startInner.y}`,
    "Z",
  ].join(" ");
}

function MermaidDiagramSvgView({ diagram }: { diagram: MermaidDiagramSvg }): JSX.Element {
  const markerId = useMemo(
    () => `prism-arrow-${Math.random().toString(36).slice(2, 8)}`,
    [],
  );
  const markerStartId = `${markerId}-start`;

  // 1. Sequence diagram
  if (diagram.kind === "sequence" && diagram.participants && diagram.messages) {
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

        {diagram.frames?.map((frame, idx) => (
          <g key={`fr-${idx}`}>
            <rect
              x={frame.x}
              y={frame.y}
              width={frame.w}
              height={frame.h}
              rx={6}
              fill="var(--prism-chip-bg)"
              fill-opacity="0.45"
              stroke="var(--prism-border-strong)"
              stroke-width="1.1"
              stroke-dasharray="4 3"
            />
            <rect
              x={frame.x}
              y={frame.y}
              width={Math.max(44, frame.kind.length * 8 + 16)}
              height={18}
              rx={4}
              fill="var(--prism-accent-soft)"
              stroke="var(--prism-accent-border)"
              stroke-width="1"
            />
            <text
              x={frame.x + 8}
              y={frame.y + 12.5}
              font-size="10"
              font-weight="700"
              fill="var(--prism-accent-text)"
            >
              {frame.kind.toUpperCase()}
            </text>
            {frame.label && (
              <text
                x={frame.x + Math.max(44, frame.kind.length * 8 + 16) + 8}
                y={frame.y + 12.5}
                font-size="10"
                font-weight="500"
                fill="var(--prism-text-secondary)"
              >
                [{frame.label.slice(0, 38)}]
              </text>
            )}
            {frame.dividers?.map((div, dIdx) => (
              <g key={`div-${dIdx}`}>
                <line
                  x1={frame.x}
                  y1={div.y}
                  x2={frame.x + frame.w}
                  y2={div.y}
                  stroke="var(--prism-border-strong)"
                  stroke-dasharray="4 3"
                  stroke-width="1"
                />
                {div.label && (
                  <text
                    x={frame.x + 10}
                    y={div.y + 13}
                    font-size="10"
                    font-weight="600"
                    fill="var(--prism-text-secondary)"
                  >
                    [{div.label.slice(0, 36)}]
                  </text>
                )}
              </g>
            ))}
          </g>
        ))}

        {diagram.participants.map((p) => (
          <g key={p.id}>
            <line
              x1={p.x}
              y1={42}
              x2={p.x}
              y2={diagram.height - 16}
              stroke="var(--prism-border-strong)"
              stroke-dasharray="4 3"
              stroke-width="1.2"
            />
            <rect
              x={p.x - 56}
              y={10}
              width={112}
              height={30}
              rx={p.isActor ? 15 : 7}
              fill="var(--prism-toolbar-bg)"
              stroke="var(--prism-accent-border)"
              stroke-width="1.3"
            />
            <text
              x={p.x}
              y={29}
              text-anchor="middle"
              font-size="11.5"
              font-weight="600"
              fill="var(--prism-text)"
            >
              {p.label.slice(0, 16)}
            </text>
          </g>
        ))}

        {diagram.notes?.map((note, idx) => (
          <g key={`note-${idx}`}>
            <rect
              x={note.x}
              y={note.y}
              width={note.w}
              height={note.h}
              rx={5}
              fill="var(--prism-warn-bg)"
              stroke="var(--prism-border-strong)"
              stroke-width="1"
            />
            <MultilineSvgText
              lines={note.lines}
              cx={note.x + note.w / 2}
              cy={note.y + note.h / 2}
              fontSize={10.5}
              fontWeight="500"
              fill="var(--prism-text)"
              lineHeight={14}
            />
          </g>
        ))}

        {diagram.messages.map((m, idx) => {
          const fullLabel = m.orderNumber ? `${m.orderNumber}. ${m.label}` : m.label;
          if (m.isSelf) {
            return (
              <g key={`msg-${idx}`}>
                <path
                  d={`M ${m.fromX} ${m.y} C ${m.fromX + 38} ${m.y}, ${m.fromX + 38} ${m.y + 24}, ${m.fromX + 4} ${m.y + 24}`}
                  fill="none"
                  stroke="var(--prism-accent-text)"
                  stroke-width="1.5"
                  stroke-dasharray={m.dashed ? "4 3" : undefined}
                  marker-end={`url(#${markerId})`}
                />
                <text
                  x={m.fromX + 42}
                  y={m.y + 15}
                  text-anchor="start"
                  font-size="10.5"
                  fill="var(--prism-text-secondary)"
                >
                  {fullLabel.slice(0, 32)}
                </text>
              </g>
            );
          }
          return (
            <g key={`msg-${idx}`}>
              <line
                x1={m.fromX}
                y1={m.y}
                x2={m.toX}
                y2={m.y}
                stroke="var(--prism-accent-text)"
                stroke-width="1.5"
                stroke-dasharray={m.dashed ? "4 3" : undefined}
                marker-end={m.crossEnd ? undefined : `url(#${markerId})`}
              />
              {m.crossEnd && (
                <g stroke="var(--prism-danger)" stroke-width="1.6">
                  <line x1={m.toX - 4} y1={m.y - 4} x2={m.toX + 4} y2={m.y + 4} />
                  <line x1={m.toX + 4} y1={m.y - 4} x2={m.toX - 4} y2={m.y + 4} />
                </g>
              )}
              <text
                x={(m.fromX + m.toX) / 2}
                y={m.y - 6}
                text-anchor="middle"
                font-size="10.5"
                fill="var(--prism-text-secondary)"
              >
                {fullLabel.slice(0, 36)}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  // 2. Pie chart
  if (diagram.kind === "pie" && diagram.slices) {
    const cx = 108;
    const cy = (diagram.title ? 34 : 14) + 86;
    const outerR = 74;
    const innerR = 34;
    let angle = 0;
    return (
      <svg
        class="prism-mermaid-svg"
        viewBox={`0 0 ${diagram.width} ${diagram.height}`}
        width={diagram.width}
        height={diagram.height}
      >
        {diagram.title && (
          <text
            x={diagram.width / 2}
            y={22}
            text-anchor="middle"
            font-size="12.5"
            font-weight="600"
            fill="var(--prism-text)"
          >
            {diagram.title}
          </text>
        )}
        {diagram.slices.map((s, idx) => {
          const sweep = (s.pct / 100) * 360;
          const d = describeDonutArc(cx, cy, outerR, innerR, angle, angle + sweep);
          angle += sweep;
          return (
            <path
              key={idx}
              d={d}
              fill={s.color}
              stroke="var(--prism-card-bg)"
              stroke-width="1.5"
            />
          );
        })}
        {diagram.slices.map((s, idx) => {
          const ly = (diagram.title ? 44 : 24) + idx * 23;
          return (
            <g key={`leg-${idx}`}>
              <rect x={208} y={ly - 9} width={11} height={11} rx={3} fill={s.color} />
              <text x={226} y={ly} font-size="11" fill="var(--prism-text)">
                {s.label.slice(0, 22)}
              </text>
              <text
                x={diagram.width - 14}
                y={ly}
                text-anchor="end"
                font-size="11"
                font-weight="600"
                fill="var(--prism-text-secondary)"
              >
                {s.pct.toFixed(1)}%
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  // 3. Mindmap
  if (diagram.kind === "mindmap" && diagram.mindmapNodes) {
    const byId = new Map(diagram.mindmapNodes.map((n) => [n.id, n]));
    return (
      <svg
        class="prism-mermaid-svg"
        viewBox={`0 0 ${diagram.width} ${diagram.height}`}
        width={diagram.width}
        height={diagram.height}
      >
        {diagram.mindmapNodes.map((n) => {
          if (!n.parentId) return null;
          const p = byId.get(n.parentId);
          if (!p) return null;
          const sx = p.x + p.w;
          const sy = p.y + p.h / 2;
          const tx = n.x;
          const ty = n.y + n.h / 2;
          const mx = (sx + tx) / 2;
          return (
            <path
              key={`edge-${n.id}`}
              d={`M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${ty}, ${tx} ${ty}`}
              fill="none"
              stroke={n.color}
              stroke-width={n.depth === 1 ? "2.2" : "1.5"}
              stroke-opacity="0.85"
            />
          );
        })}
        {diagram.mindmapNodes.map((n) => (
          <g key={n.id}>
            <rect
              x={n.x}
              y={n.y}
              width={n.w}
              height={n.h}
              rx={n.depth === 0 ? n.h / 2 : 8}
              fill={n.depth === 0 ? "var(--prism-accent)" : "var(--prism-toolbar-bg)"}
              stroke={n.depth === 0 ? "var(--prism-accent)" : n.color}
              stroke-width={n.depth <= 1 ? "1.6" : "1.2"}
            />
            <MultilineSvgText
              lines={n.lines}
              cx={n.x + n.w / 2}
              cy={n.y + n.h / 2}
              fontSize={n.depth === 0 ? 12 : 11}
              fontWeight={n.depth <= 1 ? "600" : "500"}
              fill={n.depth === 0 ? "#ffffff" : "var(--prism-text)"}
            />
          </g>
        ))}
      </svg>
    );
  }

  // 4. Timeline
  if (diagram.kind === "timeline" && diagram.timelineColumns) {
    const colW = 154;
    const gap = 16;
    const topY = diagram.title ? 44 : 20;
    const railY = topY + 34;
    return (
      <svg
        class="prism-mermaid-svg"
        viewBox={`0 0 ${diagram.width} ${diagram.height}`}
        width={diagram.width}
        height={diagram.height}
      >
        {diagram.title && (
          <text
            x={diagram.width / 2}
            y={22}
            text-anchor="middle"
            font-size="12.5"
            font-weight="600"
            fill="var(--prism-text)"
          >
            {diagram.title}
          </text>
        )}
        <line
          x1={24}
          y1={railY}
          x2={diagram.width - 24}
          y2={railY}
          stroke="var(--prism-border-strong)"
          stroke-width="2"
        />
        {diagram.timelineColumns.map((col, idx) => {
          const x = 16 + idx * (colW + gap);
          const cx = x + colW / 2;
          return (
            <g key={idx}>
              {col.section && (
                <text
                  x={cx}
                  y={topY + 4}
                  text-anchor="middle"
                  font-size="9.5"
                  font-weight="700"
                  fill={col.color}
                >
                  {col.section.slice(0, 22)}
                </text>
              )}
              <circle cx={cx} cy={railY} r={5.5} fill={col.color} stroke="var(--prism-card-bg)" stroke-width="2" />
              <rect
                x={x + 8}
                y={railY + 12}
                width={colW - 16}
                height={26}
                rx={13}
                fill={col.color}
                fill-opacity="0.14"
                stroke={col.color}
                stroke-width="1.2"
              />
              <text
                x={cx}
                y={railY + 29}
                text-anchor="middle"
                font-size="11"
                font-weight="700"
                fill="var(--prism-text)"
              >
                {col.period.slice(0, 20)}
              </text>
              {col.events.map((ev, eIdx) => {
                const ey = railY + 48 + eIdx * 44;
                return (
                  <g key={eIdx}>
                    <rect
                      x={x}
                      y={ey}
                      width={colW}
                      height={36}
                      rx={7}
                      fill="var(--prism-toolbar-bg)"
                      stroke="var(--prism-border)"
                      stroke-width="1"
                    />
                    <text
                      x={cx}
                      y={ey + 21}
                      text-anchor="middle"
                      font-size="10.5"
                      fill="var(--prism-text-secondary)"
                    >
                      {ev.length > 22 ? `${ev.slice(0, 21)}…` : ev}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    );
  }

  // 5. Class / ER diagrams
  if ((diagram.kind === "class" || diagram.kind === "er") && diagram.classBoxes) {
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
          <marker id={markerStartId} markerWidth="8" markerHeight="8" refX="1" refY="4" orient="auto">
            <path d="M7,1 L0,4 L7,7 Z" fill="var(--prism-accent-text)" />
          </marker>
        </defs>
        {diagram.edges?.map((e, idx) => (
          <g key={`ce-${idx}`}>
            <path
              d={e.pathD ?? `M ${e.fromX} ${e.fromY} L ${e.toX} ${e.toY}`}
              fill="none"
              stroke="var(--prism-accent-text)"
              stroke-width="1.3"
              stroke-dasharray={e.dashed ? "4 3" : undefined}
              marker-end={e.arrowEnd ? `url(#${markerId})` : undefined}
              marker-start={e.arrowStart ? `url(#${markerStartId})` : undefined}
            />
            {e.label && (
              <text
                x={e.labelX ?? (e.fromX + e.toX) / 2}
                y={e.labelY ?? (e.fromY + e.toY) / 2 - 5}
                text-anchor="middle"
                font-size="10"
                fill="var(--prism-text-secondary)"
              >
                {e.label}
              </text>
            )}
          </g>
        ))}
        {diagram.classBoxes.map((b) => {
          const headerH = b.stereotype ? 40 : 28;
          const fieldsTop = b.y + headerH;
          const methodsTop = fieldsTop + (b.fields.length > 0 ? b.fields.length * 16 + 10 : 0);
          return (
            <g key={b.id}>
              <rect
                x={b.x}
                y={b.y}
                width={b.w}
                height={b.h}
                rx={7}
                fill="var(--prism-toolbar-bg)"
                stroke="var(--prism-accent-border)"
                stroke-width="1.3"
              />
              <rect
                x={b.x}
                y={b.y}
                width={b.w}
                height={headerH}
                rx={7}
                fill="var(--prism-accent-soft)"
              />
              {b.stereotype && (
                <text
                  x={b.x + b.w / 2}
                  y={b.y + 13}
                  text-anchor="middle"
                  font-size="9.5"
                  fill="var(--prism-accent-text)"
                >
                  {b.stereotype}
                </text>
              )}
              <text
                x={b.x + b.w / 2}
                y={b.y + (b.stereotype ? 29 : 18)}
                text-anchor="middle"
                font-size="11.5"
                font-weight="700"
                fill="var(--prism-text)"
              >
                {b.name}
              </text>
              {b.fields.length > 0 && (
                <g>
                  <line
                    x1={b.x}
                    y1={fieldsTop}
                    x2={b.x + b.w}
                    y2={fieldsTop}
                    stroke="var(--prism-border)"
                    stroke-width="1"
                  />
                  {b.fields.map((f, fIdx) => (
                    <text
                      key={fIdx}
                      x={b.x + 10}
                      y={fieldsTop + 15 + fIdx * 16}
                      font-size="10.5"
                      fill="var(--prism-text-secondary)"
                    >
                      {f.slice(0, 32)}
                    </text>
                  ))}
                </g>
              )}
              {b.methods.length > 0 && (
                <g>
                  <line
                    x1={b.x}
                    y1={methodsTop}
                    x2={b.x + b.w}
                    y2={methodsTop}
                    stroke="var(--prism-border)"
                    stroke-width="1"
                  />
                  {b.methods.map((m, mIdx) => (
                    <text
                      key={mIdx}
                      x={b.x + 10}
                      y={methodsTop + 15 + mIdx * 16}
                      font-size="10.5"
                      fill="var(--prism-text)"
                    >
                      {m.slice(0, 32)}
                    </text>
                  ))}
                </g>
              )}
            </g>
          );
        })}
      </svg>
    );
  }

  // 6. XY Chart (`xychart-beta`)
  if (diagram.kind === "xychart" && diagram.xyChart) {
    const { xLabels, yLabel, yMin, yMax, series } = diagram.xyChart;
    const padL = 54;
    const padR = 20;
    const padT = diagram.title ? 38 : 18;
    const padB = 38;
    const plotW = diagram.width - padL - padR;
    const plotH = diagram.height - padT - padB;
    const range = Math.max(1e-6, yMax - yMin);
    const toY = (v: number) => padT + plotH - ((v - yMin) / range) * plotH;
    const stepX = plotW / Math.max(1, xLabels.length);
    const barSeries = series.filter((s) => s.kind === "bar");
    const lineSeries = series.filter((s) => s.kind === "line");

    return (
      <svg
        class="prism-mermaid-svg"
        viewBox={`0 0 ${diagram.width} ${diagram.height}`}
        width={diagram.width}
        height={diagram.height}
      >
        {diagram.title && (
          <text
            x={diagram.width / 2}
            y={20}
            text-anchor="middle"
            font-size="12.5"
            font-weight="600"
            fill="var(--prism-text)"
          >
            {diagram.title}
          </text>
        )}
        {[0, 0.25, 0.5, 0.75, 1].map((frac, idx) => {
          const val = yMin + range * frac;
          const y = toY(val);
          return (
            <g key={idx}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="var(--prism-border)" stroke-dasharray="3 3" />
              <text x={padL - 8} y={y + 3.5} text-anchor="end" font-size="10" fill="var(--prism-muted)">
                {Number.isInteger(val) ? String(val) : val.toFixed(1)}
              </text>
            </g>
          );
        })}
        {yLabel && (
          <text
            x={14}
            y={padT + plotH / 2}
            text-anchor="middle"
            font-size="10"
            fill="var(--prism-text-secondary)"
            transform={`rotate(-90 14 ${padT + plotH / 2})`}
          >
            {yLabel}
          </text>
        )}
        <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="var(--prism-border-strong)" />
        {barSeries.map((ser, sIdx) => {
          const groupW = Math.min(36, stepX * 0.65);
          const singleW = groupW / Math.max(1, barSeries.length);
          return ser.values.map((v, i) => {
            const x = padL + i * stepX + (stepX - groupW) / 2 + sIdx * singleW;
            const y = toY(v);
            const zeroY = toY(Math.max(yMin, 0));
            return (
              <rect
                key={`b-${sIdx}-${i}`}
                x={x}
                y={Math.min(y, zeroY)}
                width={Math.max(4, singleW - 2)}
                height={Math.max(2, Math.abs(zeroY - y))}
                rx={3}
                fill={ser.color}
                fill-opacity="0.85"
              />
            );
          });
        })}
        {lineSeries.map((ser, sIdx) => {
          const pts = ser.values.map((v, i) => ({
            x: padL + i * stepX + stepX / 2,
            y: toY(v),
          }));
          const pathD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
          return (
            <g key={`l-${sIdx}`}>
              <path d={pathD} fill="none" stroke={ser.color} stroke-width="2.2" />
              {pts.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r={3.5} fill={ser.color} stroke="var(--prism-card-bg)" stroke-width="1.5" />
              ))}
            </g>
          );
        })}
        {xLabels.map((lbl, i) => (
          <text
            key={i}
            x={padL + i * stepX + stepX / 2}
            y={padT + plotH + 18}
            text-anchor="middle"
            font-size="10.5"
            fill="var(--prism-text-secondary)"
          >
            {lbl.slice(0, 12)}
          </text>
        ))}
      </svg>
    );
  }

  // 7. Gantt chart
  if (diagram.kind === "gantt" && diagram.gantt) {
    const { tasks, totalSlots } = diagram.gantt;
    const labelW = 160;
    const chartW = diagram.width - labelW - 20;
    const topY = diagram.title ? 38 : 16;
    return (
      <svg
        class="prism-mermaid-svg"
        viewBox={`0 0 ${diagram.width} ${diagram.height}`}
        width={diagram.width}
        height={diagram.height}
      >
        {diagram.title && (
          <text
            x={diagram.width / 2}
            y={20}
            text-anchor="middle"
            font-size="12.5"
            font-weight="600"
            fill="var(--prism-text)"
          >
            {diagram.title}
          </text>
        )}
        {tasks.map((task, idx) => {
          const y = topY + idx * 30;
          const bx = labelW + (task.startSlot / totalSlots) * chartW;
          const bw = Math.max(12, (task.durationSlots / totalSlots) * chartW);
          const barFill =
            task.status === "crit"
              ? "#ef4444"
              : task.status === "done"
                ? "#10b981"
                : task.color;
          return (
            <g key={idx}>
              <line x1={12} y1={y + 24} x2={diagram.width - 12} y2={y + 24} stroke="var(--prism-border)" stroke-opacity="0.5" />
              <text x={14} y={y + 16} font-size="10.5" fill="var(--prism-text)">
                {task.label.slice(0, 22)}
              </text>
              {task.status === "milestone" ? (
                <polygon
                  points={`${bx},${y + 4} ${bx + 8},${y + 12} ${bx},${y + 20} ${bx - 8},${y + 12}`}
                  fill={barFill}
                />
              ) : (
                <rect
                  x={bx}
                  y={y + 4}
                  width={bw}
                  height={16}
                  rx={4}
                  fill={barFill}
                  fill-opacity={task.status === "done" ? "0.65" : "0.9"}
                />
              )}
            </g>
          );
        })}
      </svg>
    );
  }

  // 8. Layered Flowchart / State / Graphviz DOT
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
        <marker id={markerStartId} markerWidth="8" markerHeight="8" refX="1" refY="4" orient="auto">
          <path d="M7,1 L0,4 L7,7 Z" fill="var(--prism-accent-text)" />
        </marker>
      </defs>

      {diagram.title && (
        <text
          x={diagram.width / 2}
          y={20}
          text-anchor="middle"
          font-size="12.5"
          font-weight="600"
          fill="var(--prism-text)"
        >
          {diagram.title}
        </text>
      )}

      {/* Subgraph clusters behind edges and nodes */}
      {diagram.subgraphs?.map((sg) => (
        <g key={sg.id}>
          <rect
            x={sg.x}
            y={sg.y}
            width={sg.w}
            height={sg.h}
            rx={10}
            fill="var(--prism-chip-bg)"
            fill-opacity={sg.depth % 2 === 0 ? "0.52" : "0.72"}
            stroke="var(--prism-border-strong)"
            stroke-width="1.15"
            stroke-dasharray="5 3"
          />
          <text
            x={sg.x + 12}
            y={sg.y + 15}
            font-size="10.5"
            font-weight="700"
            fill="var(--prism-text-secondary)"
          >
            {sg.title}
          </text>
        </g>
      ))}

      {/* Curved edges + pill-backed edge labels */}
      {diagram.edges?.map((e, idx) => {
        const lx = e.labelX ?? (e.fromX + e.toX) / 2;
        const ly = e.labelY ?? (e.fromY + e.toY) / 2;
        const labelW = e.label ? Math.min(148, e.label.length * 6.2 + 12) : 0;
        return (
          <g key={`e-${idx}`}>
            <path
              d={e.pathD ?? `M ${e.fromX} ${e.fromY} L ${e.toX} ${e.toY}`}
              fill="none"
              stroke="var(--prism-accent-text)"
              stroke-width={e.thick ? "2.4" : "1.5"}
              stroke-dasharray={e.dashed ? "5 3" : undefined}
              marker-end={e.arrowEnd !== false ? `url(#${markerId})` : undefined}
              marker-start={e.arrowStart ? `url(#${markerStartId})` : undefined}
            />
            {e.label && (
              <g>
                <rect
                  x={lx - labelW / 2}
                  y={ly - 9}
                  width={labelW}
                  height={16}
                  rx={8}
                  fill="var(--prism-card-bg)"
                  stroke="var(--prism-border)"
                  stroke-width="0.9"
                />
                <text
                  x={lx}
                  y={ly + 2.5}
                  text-anchor="middle"
                  font-size="9.5"
                  font-weight="500"
                  fill="var(--prism-text-secondary)"
                >
                  {e.label.length > 22 ? `${e.label.slice(0, 21)}…` : e.label}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {/* Nodes */}
      {diagram.nodes?.map((n) => {
        const cx = n.x + n.w / 2;
        const cy = n.y + n.h / 2 + (n.shape === "cylinder" ? 3 : 0);
        const lines = n.lines ?? [n.label];
        return (
          <g key={n.id}>
            {renderFlowNodeShape(n)}
            <MultilineSvgText
              lines={lines}
              cx={cx}
              cy={cy}
              fontSize={11}
              fontWeight="500"
              fill={pickContrastingTextColor(n.fill, n.textColor)}
            />
          </g>
        );
      })}
    </svg>
  );
}

function ChartSpecSvgView({ chart }: { chart: ChartVisualSpec }): JSX.Element {
  const { chartType, title, xLabel, yLabel, labels, datasets } = chart;

  if (chartType === "pie" || chartType === "doughnut") {
    const ds = datasets[0]!;
    const total = Math.max(1e-6, ds.values.reduce((s, v) => s + Math.max(0, v), 0));
    const palette = [
      "#3b82f6",
      "#10b981",
      "#f59e0b",
      "#8b5cf6",
      "#ec4899",
      "#06b6d4",
      "#ef4444",
      "#84cc16",
    ];
    const width = 440;
    const height = Math.max(210, (title ? 36 : 16) + Math.max(176, labels.length * 22 + 24));
    const cx = 108;
    const cy = (title ? 34 : 14) + 86;
    const outerR = 74;
    const innerR = chartType === "doughnut" ? 40 : 0;
    let angle = 0;

    return (
      <svg class="prism-mermaid-svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
        {title && (
          <text x={width / 2} y={22} text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--prism-text)">
            {title}
          </text>
        )}
        {ds.values.map((val, idx) => {
          const pct = (Math.max(0, val) / total) * 100;
          const sweep = (pct / 100) * 360;
          const d = describeDonutArc(cx, cy, outerR, innerR, angle, angle + sweep);
          angle += sweep;
          return (
            <path
              key={idx}
              d={d}
              fill={palette[idx % palette.length]!}
              stroke="var(--prism-card-bg)"
              stroke-width="1.5"
            />
          );
        })}
        {labels.map((lbl, idx) => {
          const val = Math.max(0, ds.values[idx] ?? 0);
          const pct = (val / total) * 100;
          const ly = (title ? 44 : 24) + idx * 22;
          return (
            <g key={`cleg-${idx}`}>
              <rect x={208} y={ly - 9} width={11} height={11} rx={3} fill={palette[idx % palette.length]!} />
              <text x={226} y={ly} font-size="11" fill="var(--prism-text)">
                {lbl.slice(0, 20)}
              </text>
              <text x={width - 14} y={ly} text-anchor="end" font-size="11" font-weight="600" fill="var(--prism-text-secondary)">
                {pct.toFixed(1)}%
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  const showLegend = datasets.length > 1;
  const padL = yLabel ? 62 : 52;
  const padR = 24;

  if (chartType === "scatter") {
    const width = 500;
    const height = 280 + (showLegend ? 22 : 0) + (xLabel ? 16 : 0);
    const padT = (title ? 34 : 16) + (showLegend ? 22 : 0);
    const padB = 38 + (xLabel ? 16 : 0);
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const allPts = datasets.flatMap((d) => d.points ?? []);
    const xs = allPts.map((p) => p.x);
    const ys = allPts.map((p) => p.y);
    const xAxis = computeNiceAxisTicks(Math.min(...xs), Math.max(...xs), 4);
    const yAxis = computeNiceAxisTicks(Math.min(...ys), Math.max(...ys), 4);
    const rx = Math.max(1e-6, xAxis.max - xAxis.min);
    const ry = Math.max(1e-6, yAxis.max - yAxis.min);
    const toX = (x: number) => padL + ((x - xAxis.min) / rx) * plotW;
    const toY = (y: number) => padT + plotH - ((y - yAxis.min) / ry) * plotH;

    return (
      <svg class="prism-mermaid-svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
        {title && (
          <text x={width / 2} y={20} text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--prism-text)">
            {title}
          </text>
        )}
        {yAxis.ticks.map((yVal, idx) => {
          const y = toY(yVal);
          return (
            <g key={`sy-${idx}`}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="var(--prism-border)" stroke-dasharray="3 3" />
              <text x={padL - 8} y={y + 3.5} text-anchor="end" font-size="10" fill="var(--prism-muted)">
                {formatChartTickValue(yVal)}
              </text>
            </g>
          );
        })}
        {xAxis.ticks.map((xVal, idx) => {
          const x = toX(xVal);
          return (
            <text
              key={`sx-${idx}`}
              x={x}
              y={padT + plotH + 16}
              text-anchor="middle"
              font-size="10"
              fill="var(--prism-muted)"
            >
              {formatChartTickValue(xVal)}
            </text>
          );
        })}
        <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--prism-border-strong)" />
        <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="var(--prism-border-strong)" />
        {datasets.map((ds, dIdx) =>
          (ds.points ?? []).map((p, pIdx) => (
            <circle
              key={`${dIdx}-${pIdx}`}
              cx={toX(p.x)}
              cy={toY(p.y)}
              r={4.2}
              fill={ds.color}
              fill-opacity="0.85"
              stroke="var(--prism-card-bg)"
              stroke-width="1.2"
            />
          )),
        )}
        {xLabel && (
          <text x={padL + plotW / 2} y={height - 8} text-anchor="middle" font-size="10.5" fill="var(--prism-text-secondary)">
            {xLabel}
          </text>
        )}
        {yLabel && (
          <text
            x={15}
            y={padT + plotH / 2}
            text-anchor="middle"
            font-size="10.5"
            fill="var(--prism-text-secondary)"
            transform={`rotate(-90 15 ${padT + plotH / 2})`}
          >
            {yLabel}
          </text>
        )}
      </svg>
    );
  }

  const allVals = datasets.flatMap((d) => d.values);
  const rawMin = Math.min(0, ...allVals);
  const rawMax = Math.max(0, ...allVals);
  const yAxis = computeNiceAxisTicks(rawMin, rawMax, 4);
  const yMin = yAxis.min;
  const yMax = yAxis.max;
  const range = Math.max(1e-6, yMax - yMin);

  const slotMinW =
    chartType === "bar" ? Math.max(88, datasets.length * 28 + 30) : Math.max(72, 82);
  const width = Math.max(
    460,
    Math.min(920, padL + padR + Math.max(labels.length, 4) * slotMinW),
  );
  const plotW = width - padL - padR;
  const stepX = plotW / Math.max(1, labels.length);

  // Wrap category labels into up to 3 lines based on the real horizontal slot width
  const maxCharsPerLine = Math.max(8, Math.min(18, Math.floor((stepX - 8) / 5.5)));
  const wrappedLabels = labels.map((lbl) => wrapChartAxisLabel(lbl, maxCharsPerLine, 3));
  const maxLabelLines = Math.max(1, ...wrappedLabels.map((lines) => lines.length));

  // Build centered, auto-wrapping legend rows so series names never collide or overflow
  const legendRows: Array<Array<{ ds: ChartVisualSpec["datasets"][number]; width: number; text: string }>> = [];
  if (showLegend) {
    let currentRow: Array<{ ds: ChartVisualSpec["datasets"][number]; width: number; text: string }> = [];
    let currentRowW = 0;
    for (const ds of datasets) {
      const text = ds.label.length > 24 ? `${ds.label.slice(0, 23)}…` : ds.label;
      const itemW = 16 + text.length * 6.2 + 16;
      if (currentRow.length > 0 && currentRowW + itemW > plotW) {
        legendRows.push(currentRow);
        currentRow = [];
        currentRowW = 0;
      }
      currentRow.push({ ds, width: itemW, text });
      currentRowW += itemW;
    }
    if (currentRow.length > 0) legendRows.push(currentRow);
  }

  const groupW = Math.min(56, stepX * 0.7);
  const singleW = groupW / Math.max(1, datasets.length);
  const barWidth = Math.max(5, singleW - (datasets.length > 1 ? 3 : 2));
  const showBarValues =
    chartType === "bar" && barWidth >= 14 && labels.length * datasets.length <= 24;

  const titleBlockH = title ? 28 : 8;
  const legendBlockH = legendRows.length > 0 ? legendRows.length * 18 + 6 : 0;
  const padT = titleBlockH + legendBlockH + (showBarValues ? 18 : 10);
  const plotH = 196;
  const padB = 18 + maxLabelLines * 13 + (xLabel ? 18 : 6);
  const height = padT + plotH + padB;

  const toY = (v: number) => padT + plotH - ((v - yMin) / range) * plotH;
  const zeroY = toY(Math.max(yMin, Math.min(yMax, 0)));

  return (
    <svg class="prism-mermaid-svg" viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
      {title && (
        <text x={width / 2} y={19} text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--prism-text)">
          {title}
        </text>
      )}
      {legendRows.map((row, rowIdx) => {
        const totalRowW = row.reduce((sum, item) => sum + item.width, 0) - 16;
        let cursorX = padL + Math.max(0, (plotW - totalRowW) / 2);
        const ly = titleBlockH + 11 + rowIdx * 18;
        return (
          <g key={`lgr-${rowIdx}`}>
            {row.map((item, idx) => {
              const x = cursorX;
              cursorX += item.width;
              return (
                <g key={`lg-${rowIdx}-${idx}`}>
                  <rect x={x} y={ly - 8} width={10} height={10} rx={2.5} fill={item.ds.color} />
                  <text x={x + 14} y={ly} font-size="10.5" font-weight="500" fill="var(--prism-text-secondary)">
                    {item.text}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
      {yAxis.ticks.map((val, idx) => {
        const y = toY(val);
        const isZero = Math.abs(val) < 1e-9;
        return (
          <g key={`yt-${idx}`}>
            <line
              x1={padL}
              y1={y}
              x2={padL + plotW}
              y2={y}
              stroke={isZero ? "var(--prism-border-strong)" : "var(--prism-border)"}
              stroke-dasharray={isZero ? undefined : "3 3"}
            />
            <text x={padL - 8} y={y + 3.5} text-anchor="end" font-size="10" fill="var(--prism-muted)">
              {formatChartTickValue(val)}
            </text>
          </g>
        );
      })}
      <line x1={padL} y1={padT} x2={padL} y2={padT + plotH} stroke="var(--prism-border-strong)" />
      <line x1={padL} y1={padT + plotH} x2={padL + plotW} y2={padT + plotH} stroke="var(--prism-border-strong)" />

      {chartType === "bar" &&
        datasets.map((ds, dIdx) =>
          ds.values.map((v, i) => {
            const x = padL + i * stepX + (stepX - groupW) / 2 + dIdx * singleW + 1;
            const y = toY(v);
            const rectY = Math.min(y, zeroY);
            const rectH = Math.max(v === 0 ? 1 : 2, Math.abs(zeroY - y));
            const valLabelY = v >= 0 ? rectY - 4 : rectY + rectH + 10;
            return (
              <g key={`bar-${dIdx}-${i}`}>
                <rect
                  x={x}
                  y={rectY}
                  width={barWidth}
                  height={rectH}
                  rx={3}
                  fill={ds.color}
                  fill-opacity="0.9"
                />
                {showBarValues && (
                  <text
                    x={x + barWidth / 2}
                    y={valLabelY}
                    text-anchor="middle"
                    font-size="9.5"
                    font-weight="600"
                    fill="var(--prism-text-secondary)"
                  >
                    {formatChartTickValue(v)}
                  </text>
                )}
              </g>
            );
          }),
        )}

      {(chartType === "line" || chartType === "area") &&
        datasets.map((ds, dIdx) => {
          const pts = ds.values.map((v, i) => ({
            x: padL + i * stepX + stepX / 2,
            y: toY(v),
          }));
          const lineD = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
          const areaD =
            pts.length > 0
              ? `${lineD} L ${pts[pts.length - 1]!.x} ${zeroY} L ${pts[0]!.x} ${zeroY} Z`
              : "";
          return (
            <g key={`ln-${dIdx}`}>
              {chartType === "area" && areaD && (
                <path d={areaD} fill={ds.color} fill-opacity="0.16" />
              )}
              <path d={lineD} fill="none" stroke={ds.color} stroke-width="2.2" />
              {pts.map((p, i) => (
                <circle
                  key={i}
                  cx={p.x}
                  cy={p.y}
                  r={3.5}
                  fill={ds.color}
                  stroke="var(--prism-card-bg)"
                  stroke-width="1.5"
                />
              ))}
            </g>
          );
        })}

      {wrappedLabels.map((lines, i) => {
        const cx = padL + i * stepX + stepX / 2;
        return (
          <text
            key={`xl-${i}`}
            x={cx}
            y={padT + plotH + 15}
            text-anchor="middle"
            font-size="10"
            fill="var(--prism-text-secondary)"
          >
            {lines.map((line, lIdx) => (
              <tspan key={lIdx} x={cx} dy={lIdx === 0 ? "0" : "12.5"}>
                {line}
              </tspan>
            ))}
          </text>
        );
      })}
      {xLabel && (
        <text x={padL + plotW / 2} y={height - 6} text-anchor="middle" font-size="10.5" font-weight="500" fill="var(--prism-text-secondary)">
          {xLabel}
        </text>
      )}
      {yLabel && (
        <text
          x={15}
          y={padT + plotH / 2}
          text-anchor="middle"
          font-size="10.5"
          font-weight="500"
          fill="var(--prism-text-secondary)"
          transform={`rotate(-90 15 ${padT + plotH / 2})`}
        >
          {yLabel}
        </text>
      )}
    </svg>
  );
}

function CsvTablePreview({ table }: { table: DelimitedTableSpec }): JSX.Element {
  return (
    <div class="prism-table-scroll">
      <table class="prism-md-table">
        <thead>
          <tr>
            {table.headers.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rIdx) => (
            <tr key={rIdx}>
              {row.map((cell, cIdx) => (
                <td key={cIdx}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface InteractiveVisualBlockProps {
  entry: RenderedCodeBlockEntry;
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

function InteractiveVisualBlockImpl({
  entry,
  onCopy,
  onOpenImage,
  onDownloadImage,
  onSaveImageToNote,
}: InteractiveVisualBlockProps): JSX.Element {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);

  const hasSvgVisual = Boolean(entry.mermaid || entry.sanitizedSvg || entry.chart);
  const visualTitle =
    entry.mermaid?.title ||
    entry.chart?.title ||
    entry.visualLabel ||
    entry.language ||
    "Diagram";

  const captureLiveSvg = () => {
    const svgEl = stageRef.current?.querySelector("svg") as SVGSVGElement | null;
    if (!svgEl) return null;
    return exportSvgElementToDataUrl(svgEl, {
      preserveOriginalBackdrop: Boolean(entry.sanitizedSvg),
    });
  };

  const handleZoom = () => {
    const exported = captureLiveSvg();
    if (exported && onOpenImage) {
      onOpenImage(exported.dataUrl, visualTitle, {
        rawSvg: exported.xml,
        kind: entry.sanitizedSvg ? "svg" : "diagram",
        sourceElement: stageRef.current,
      });
    }
  };

  const handleDownload = () => {
    const exported = captureLiveSvg();
    if (!exported) return;
    if (onDownloadImage) {
      onDownloadImage(exported.dataUrl, visualTitle);
      return;
    }
    const a = document.createElement("a");
    a.href = exported.dataUrl;
    a.download = `${visualTitle.replace(/[^a-zA-Z0-9_-]+/g, "_") || "prism-diagram"}.svg`;
    a.click();
  };

  const handleSaveToNote = async () => {
    if (!onSaveImageToNote) return;
    const exported = captureLiveSvg();
    if (!exported) return;
    const pngDataUrl = await rasterizeSvgDataUrlToPng(
      exported.dataUrl,
      exported.width,
      exported.height,
    );
    if (pngDataUrl) {
      onSaveImageToNote(pngDataUrl, visualTitle);
    }
  };

  const canClickZoomStage = !showSource && hasSvgVisual && Boolean(onOpenImage);

  return (
    <div class="prism-code-wrap prism-visual-card">
      <div class="prism-code-head">
        <span class="prism-code-lang">{entry.visualLabel || entry.language || "diagram"}</span>
        <div class="prism-code-head-actions">
          {!showSource && hasSvgVisual && onOpenImage && (
            <button
              type="button"
              class="prism-code-copy"
              title={t("preview.openInWindow")}
              onClick={handleZoom}
            >
              <EyeIcon size={11} />
              <span>{t("msg.zoomDiagram")}</span>
            </button>
          )}
          {!showSource && hasSvgVisual && onSaveImageToNote && (
            <button
              type="button"
              class="prism-code-copy"
              title={t("msg.saveImageToNote")}
              onClick={() => {
                void handleSaveToNote();
              }}
            >
              <NoteIcon size={11} />
              <span>{t("msg.saveToNote")}</span>
            </button>
          )}
          {!showSource && hasSvgVisual && (
            <button
              type="button"
              class="prism-code-copy"
              title={t("msg.downloadImage")}
              onClick={handleDownload}
            >
              <DownloadIcon size={11} />
              <span>{t("common.save")}</span>
            </button>
          )}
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
        <div
          ref={stageRef}
          class={`prism-diagram-stage ${entry.table ? "is-table" : ""} ${entry.isAsciiDiagram ? "is-ascii" : ""} ${canClickZoomStage ? "is-zoomable" : ""}`}
          data-prism-visual-title={canClickZoomStage ? visualTitle : undefined}
          data-prism-visual-kind={canClickZoomStage ? (entry.sanitizedSvg ? "svg" : "diagram") : undefined}
          data-prism-preserve-backdrop={canClickZoomStage ? (entry.sanitizedSvg ? "1" : "0") : undefined}
          role={canClickZoomStage ? "button" : undefined}
          tabIndex={canClickZoomStage ? 0 : undefined}
          title={canClickZoomStage ? t("preview.clickToZoom") : undefined}
          aria-label={canClickZoomStage ? `${visualTitle} — ${t("preview.openInWindow")}` : undefined}
          onClick={canClickZoomStage ? handleZoom : undefined}
          onKeyDown={
            canClickZoomStage
              ? (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleZoom();
                  }
                }
              : undefined
          }
        >
          {entry.mermaid ? (
            <MermaidDiagramSvgView diagram={entry.mermaid} />
          ) : entry.chart ? (
            <ChartSpecSvgView chart={entry.chart} />
          ) : entry.sanitizedSvg ? (
            <SafeSvgHost rawSvg={entry.sanitizedSvg} />
          ) : entry.table ? (
            <CsvTablePreview table={entry.table} />
          ) : (
            <pre class="prism-ascii-diagram">
              <code>{entry.code}</code>
            </pre>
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

export const InteractiveVisualBlock = memo(
  InteractiveVisualBlockImpl,
  (prev, next) =>
    prev.entry.code === next.entry.code &&
    prev.entry.language === next.entry.language &&
    prev.entry.visualLabel === next.entry.visualLabel &&
    prev.entry.sanitizedSvg === next.entry.sanitizedSvg &&
    prev.entry.isAsciiDiagram === next.entry.isAsciiDiagram &&
    Boolean(prev.entry.mermaid) === Boolean(next.entry.mermaid) &&
    Boolean(prev.entry.chart) === Boolean(next.entry.chart) &&
    Boolean(prev.entry.table) === Boolean(next.entry.table) &&
    prev.onCopy === next.onCopy &&
    prev.onOpenImage === next.onOpenImage &&
    prev.onDownloadImage === next.onDownloadImage &&
    prev.onSaveImageToNote === next.onSaveImageToNote,
);
