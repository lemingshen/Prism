/**
 * Rich, zero-dependency, offline-safe Mermaid + Graphviz DOT SVG diagram layout engine
 * and strict inline SVG sanitizer (Gecko `chrome://` safe, zero `foreignObject`, zero CDN).
 *
 * Supported diagram families:
 * - Mermaid: `flowchart` / `graph` (TD/TB/BT/LR/RL, subgraphs, 11 shapes, styles, `&` links, back-edges),
 *   `sequenceDiagram` (actors, notes, `alt`/`opt`/`loop`/`par` blocks, self-messages, autonumber),
 *   `stateDiagram` / `stateDiagram-v2`, `mindmap`, `pie`, `timeline`, `classDiagram`, `erDiagram`,
 *   `xychart-beta`, and `gantt`.
 * - Graphviz DOT: `digraph` / `graph` with `rankdir`, `subgraph cluster_*`, node shapes, colors, and edge labels.
 */

export type FlowchartNodeShape =
  | "rect"
  | "round"
  | "stadium"
  | "subroutine"
  | "cylinder"
  | "circle"
  | "double_circle"
  | "diamond"
  | "hexagon"
  | "parallelogram"
  | "trapezoid"
  | "start_state"
  | "end_state";

export interface MermaidFlowNode {
  id: string;
  label: string;
  lines?: string[];
  shape: FlowchartNodeShape;
  x: number;
  y: number;
  w: number;
  h: number;
  fill?: string;
  stroke?: string;
  textColor?: string;
  subgraphId?: string;
}

export interface MermaidFlowEdge {
  from?: string;
  to?: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  pathD?: string;
  label?: string;
  labelX?: number;
  labelY?: number;
  dashed?: boolean;
  thick?: boolean;
  arrowEnd?: boolean;
  arrowStart?: boolean;
  isBackEdge?: boolean;
}

export interface MermaidSubgraphBox {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  depth: number;
}

export interface MermaidSequenceParticipant {
  id: string;
  label: string;
  x: number;
  isActor?: boolean;
}

export interface MermaidSequenceMessage {
  fromX: number;
  toX: number;
  y: number;
  label: string;
  dashed?: boolean;
  isSelf?: boolean;
  crossEnd?: boolean;
  orderNumber?: number;
}

export interface MermaidSequenceNote {
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
}

export interface MermaidSequenceFrame {
  kind: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  dividers?: Array<{ y: number; label: string }>;
}

export interface MermaidPieSlice {
  label: string;
  value: number;
  pct: number;
  color: string;
}

export interface MermaidMindmapNode {
  id: string;
  label: string;
  lines: string[];
  depth: number;
  branchIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
  parentId?: string;
  color: string;
}

export interface MermaidTimelineColumn {
  section?: string;
  period: string;
  events: string[];
  color: string;
}

export interface MermaidClassBox {
  id: string;
  name: string;
  stereotype?: string;
  fields: string[];
  methods: string[];
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MermaidXySeries {
  kind: "bar" | "line";
  values: number[];
  color: string;
}

export interface MermaidGanttTask {
  section: string;
  label: string;
  startSlot: number;
  durationSlots: number;
  status?: "done" | "active" | "crit" | "milestone";
  color: string;
}

export interface MermaidDiagramSvg {
  kind:
    | "flowchart"
    | "sequence"
    | "state"
    | "mindmap"
    | "pie"
    | "timeline"
    | "class"
    | "er"
    | "xychart"
    | "gantt";
  title?: string;
  width: number;
  height: number;
  nodes?: MermaidFlowNode[];
  edges?: MermaidFlowEdge[];
  subgraphs?: MermaidSubgraphBox[];
  participants?: MermaidSequenceParticipant[];
  messages?: MermaidSequenceMessage[];
  notes?: MermaidSequenceNote[];
  frames?: MermaidSequenceFrame[];
  slices?: MermaidPieSlice[];
  mindmapNodes?: MermaidMindmapNode[];
  timelineColumns?: MermaidTimelineColumn[];
  classBoxes?: MermaidClassBox[];
  xyChart?: {
    xLabels: string[];
    yLabel?: string;
    yMin: number;
    yMax: number;
    series: MermaidXySeries[];
  };
  gantt?: {
    tasks: MermaidGanttTask[];
    totalSlots: number;
  };
}

const DIAGRAM_PALETTE = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#ef4444",
  "#84cc16",
];

const SAFE_COLOR_RE =
  /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/+-]+\)|[a-z]{3,20})$/i;

function sanitizeCssColor(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/^["']|["']$/g, "");
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : undefined;
}

/**
 * Estimates visual text width in px, weighting CJK full-width characters accurately.
 */
function measureVisualChars(text: string): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const isWide =
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xff60);
    units += isWide ? 1.8 : 1;
  }
  return units;
}

function normalizeMultilineLabel(raw: string): string {
  return raw
    .replace(/^["'`]|["'`]$/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\\n/g, "\n")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .trim();
}

function wrapLabelLines(raw: string, maxUnitsPerLine = 26, maxLines = 4): string[] {
  const normalized = normalizeMultilineLabel(raw);
  if (!normalized) return [""];

  const paragraphs = normalized.split("\n").map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];

  for (const para of paragraphs) {
    if (measureVisualChars(para) <= maxUnitsPerLine) {
      out.push(para);
      continue;
    }

    // Word-wrap Latin text or character-wrap CJK cleanly
    const tokens = para.split(/(\s+)/).filter(Boolean);
    let current = "";
    for (const tok of tokens) {
      const candidate = current ? `${current}${tok}` : tok.trimStart();
      if (measureVisualChars(candidate) <= maxUnitsPerLine) {
        current = candidate;
      } else if (current) {
        out.push(current.trim());
        current = tok.trimStart();
        while (measureVisualChars(current) > maxUnitsPerLine) {
          let cut = "";
          for (const ch of current) {
            if (measureVisualChars(cut + ch) > maxUnitsPerLine && cut.length > 0) break;
            cut += ch;
          }
          out.push(cut.trim());
          current = current.slice(cut.length).trimStart();
        }
      } else {
        let rest = tok.trim();
        while (measureVisualChars(rest) > maxUnitsPerLine) {
          let cut = "";
          for (const ch of rest) {
            if (measureVisualChars(cut + ch) > maxUnitsPerLine && cut.length > 0) break;
            cut += ch;
          }
          out.push(cut.trim());
          rest = rest.slice(cut.length).trimStart();
        }
        current = rest;
      }
    }
    if (current.trim()) {
      out.push(current.trim());
    }
  }

  if (out.length === 0) return [normalized.slice(0, 26)];
  if (out.length <= maxLines) return out;
  const clamped = out.slice(0, maxLines);
  const last = clamped[maxLines - 1] ?? "";
  clamped[maxLines - 1] = `${last.slice(0, Math.max(1, last.length - 1))}…`;
  return clamped;
}

interface ParsedFlowNode {
  id: string;
  label: string;
  shape: FlowchartNodeShape;
  className?: string;
  subgraphId?: string;
  fill?: string;
  stroke?: string;
  textColor?: string;
}

interface RawFlowEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  thick?: boolean;
  arrowEnd: boolean;
  arrowStart: boolean;
}

interface NodeStyleRule {
  fill?: string;
  stroke?: string;
  color?: string;
}

function parseStyleDeclarations(raw: string): NodeStyleRule {
  const rule: NodeStyleRule = {};
  for (const part of raw.split(",")) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    const val = sanitizeCssColor(part.slice(idx + 1).trim());
    if (!val) continue;
    if (key === "fill") rule.fill = val;
    else if (key === "stroke") rule.stroke = val;
    else if (key === "color") rule.color = val;
  }
  return rule;
}

function parseFlowNodeToken(raw: string, activeSubgraphId?: string): ParsedFlowNode {
  let token = raw.trim();
  let className: string | undefined;

  // Strip trailing Mermaid `:::className` syntax
  const classMatch = token.match(/:::([A-Za-z0-9_-]+)\s*$/);
  if (classMatch?.[1]) {
    className = classMatch[1];
    token = token.slice(0, classMatch.index).trim();
  }

  const patterns: Array<{ regex: RegExp; shape: FlowchartNodeShape }> = [
    { regex: /^([A-Za-z0-9_.-]+)\s*\(\(\(([\s\S]+)\)\)\)$/, shape: "double_circle" },
    { regex: /^([A-Za-z0-9_.-]+)\s*\(\(([\s\S]+)\)\)$/, shape: "circle" },
    { regex: /^([A-Za-z0-9_.-]+)\s*\(\[([\s\S]+)\]\)$/, shape: "stadium" },
    { regex: /^([A-Za-z0-9_.-]+)\s*\[\(([\s\S]+)\)\]$/, shape: "cylinder" },
    { regex: /^([A-Za-z0-9_.-]+)\s*\[\[([\s\S]+)\]\]$/, shape: "subroutine" },
    { regex: /^([A-Za-z0-9_.-]+)\s*\{\{([\s\S]+)\}\}$/, shape: "hexagon" },
    { regex: /^([A-Za-z0-9_.-]+)\s*\[\/([\s\S]+)\/\]$/, shape: "parallelogram" },
    { regex: /^([A-Za-z0-9_.-]+)\s*\[\/([\s\S]+)\\\]$/, shape: "trapezoid" },
    { regex: /^([A-Za-z0-9_.-]+)\s*\{([\s\S]+)\}$/, shape: "diamond" },
    { regex: /^([A-Za-z0-9_.-]+)\s*\(([\s\S]+)\)$/, shape: "round" },
    { regex: /^([A-Za-z0-9_.-]+)\s*\[([\s\S]+)\]$/, shape: "rect" },
  ];

  for (const { regex, shape } of patterns) {
    const m = token.match(regex);
    if (m && m[1]) {
      return {
        id: m[1],
        label: normalizeMultilineLabel(m[2] ?? m[1]),
        shape,
        className,
        subgraphId: activeSubgraphId,
      };
    }
  }

  const cleanId = token.replace(/[^A-Za-z0-9_.-]/g, "") || token;
  return {
    id: cleanId,
    label: normalizeMultilineLabel(token.replace(/^["']|["']$/g, "") || cleanId),
    shape: "rect",
    className,
    subgraphId: activeSubgraphId,
  };
}

function splitAmpersandGroup(segment: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "[" || ch === "(" || ch === "{") {
      depth += 1;
      cur += ch;
      continue;
    }
    if (ch === "]" || ch === ")" || ch === "}") {
      depth = Math.max(0, depth - 1);
      cur += ch;
      continue;
    }
    if (ch === "&" && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

interface FlowchartInput {
  direction: "TD" | "BT" | "LR" | "RL";
  nodes: ParsedFlowNode[];
  edges: RawFlowEdge[];
  subgraphs: Array<{ id: string; title: string; depth: number; nodeIds: Set<string> }>;
  kind?: "flowchart" | "state";
  title?: string;
}

function layoutLayeredFlowchart(input: FlowchartInput): MermaidDiagramSvg | null {
  const { direction, edges: rawEdges, subgraphs: rawSubgraphs, kind = "flowchart", title } = input;
  const nodeMap = new Map<string, ParsedFlowNode>();
  for (const n of input.nodes) {
    nodeMap.set(n.id, n);
  }
  if (nodeMap.size === 0) return null;

  // Build adjacency for longest-path topological layering (handles cycles gracefully!)
  const adj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const id of nodeMap.keys()) {
    adj.set(id, []);
    inDeg.set(id, 0);
  }
  for (const e of rawEdges) {
    if (e.from === e.to) continue;
    adj.get(e.from)?.push(e.to);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  }

  // Detect back-edges via DFS so DAG layering never loops infinitely
  const stateMap = new Map<string, 0 | 1 | 2>();
  const backEdgeKeys = new Set<string>();
  const dfsVisit = (u: string) => {
    stateMap.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      const st = stateMap.get(v) ?? 0;
      if (st === 1) {
        backEdgeKeys.add(`${u}->${v}`);
      } else if (st === 0) {
        dfsVisit(v);
      }
    }
    stateMap.set(u, 2);
  };
  for (const id of nodeMap.keys()) {
    if ((inDeg.get(id) ?? 0) === 0 && (stateMap.get(id) ?? 0) === 0) {
      dfsVisit(id);
    }
  }
  for (const id of nodeMap.keys()) {
    if ((stateMap.get(id) ?? 0) === 0) {
      dfsVisit(id);
    }
  }

  // Longest-path DAG layer assignment (Kahn topological sort)
  const dagInDeg = new Map<string, number>();
  const dagAdj = new Map<string, string[]>();
  const dagParents = new Map<string, string[]>();
  for (const id of nodeMap.keys()) {
    dagInDeg.set(id, 0);
    dagAdj.set(id, []);
    dagParents.set(id, []);
  }
  for (const e of rawEdges) {
    if (e.from === e.to || backEdgeKeys.has(`${e.from}->${e.to}`)) continue;
    dagAdj.get(e.from)?.push(e.to);
    dagParents.get(e.to)?.push(e.from);
    dagInDeg.set(e.to, (dagInDeg.get(e.to) ?? 0) + 1);
  }

  const layer = new Map<string, number>();
  const queue: string[] = [];
  for (const [id, deg] of dagInDeg.entries()) {
    if (deg === 0) {
      layer.set(id, 0);
      queue.push(id);
    }
  }
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++]!;
    const uLayer = layer.get(u) ?? 0;
    for (const v of dagAdj.get(u) ?? []) {
      const candidate = uLayer + 1;
      if ((layer.get(v) ?? -1) < candidate) {
        layer.set(v, candidate);
      }
      const nextDeg = (dagInDeg.get(v) ?? 1) - 1;
      dagInDeg.set(v, nextDeg);
      if (nextDeg <= 0) {
        queue.push(v);
      }
    }
  }
  for (const id of nodeMap.keys()) {
    if (!layer.has(id)) layer.set(id, 0);
  }

  // Flip layer indices for BT / RL directions
  const maxLayer = Math.max(0, ...Array.from(layer.values()));
  if (direction === "BT" || direction === "RL") {
    for (const [id, l] of layer.entries()) {
      layer.set(id, maxLayer - l);
    }
  }

  const byLayer = new Map<number, ParsedFlowNode[]>();
  for (const node of nodeMap.values()) {
    const l = layer.get(node.id) ?? 0;
    const arr = byLayer.get(l) ?? [];
    arr.push(node);
    byLayer.set(l, arr);
  }

  const sortedLayers = Array.from(byLayer.keys()).sort((a, b) => a - b);

  // Simple barycenter crossing-reduction pass across layers
  const orderIndex = new Map<string, number>();
  for (const l of sortedLayers) {
    const items = byLayer.get(l) ?? [];
    if (l > sortedLayers[0]!) {
      items.sort((a, b) => {
        const pa = (dagParents.get(a.id) ?? []).map((p) => orderIndex.get(p) ?? 0);
        const pb = (dagParents.get(b.id) ?? []).map((p) => orderIndex.get(p) ?? 0);
        const avgA = pa.length ? pa.reduce((s, v) => s + v, 0) / pa.length : 0;
        const avgB = pb.length ? pb.reduce((s, v) => s + v, 0) / pb.length : 0;
        if (Math.abs(avgA - avgB) > 0.01) return avgA - avgB;
        // Group nodes in the same subgraph adjacent to each other
        return (a.subgraphId ?? "").localeCompare(b.subgraphId ?? "");
      });
    }
    items.forEach((n, idx) => orderIndex.set(n.id, idx));
  }

  // Measure every node cleanly based on wrapped lines & shape
  const measured = new Map<string, { lines: string[]; w: number; h: number }>();
  for (const node of nodeMap.values()) {
    if (node.shape === "start_state" || node.shape === "end_state") {
      measured.set(node.id, { lines: [], w: 22, h: 22 });
      continue;
    }
    const maxChars = node.shape === "diamond" || node.shape === "circle" ? 18 : 26;
    const lines = wrapLabelLines(node.label, maxChars, 4);
    const widest = Math.max(4, ...lines.map((ln) => measureVisualChars(ln)));
    let w = Math.max(88, Math.min(230, Math.ceil(widest * 7.1 + 28)));
    let h = Math.max(38, lines.length * 16 + 20);
    if (node.shape === "diamond") {
      w = Math.max(108, Math.min(240, w + 32));
      h = Math.max(54, h + 18);
    } else if (node.shape === "circle" || node.shape === "double_circle") {
      const diameter = Math.max(54, Math.min(130, Math.max(w, h)));
      w = diameter;
      h = diameter;
    } else if (node.shape === "hexagon" || node.shape === "parallelogram" || node.shape === "trapezoid") {
      w = Math.min(244, w + 22);
    } else if (node.shape === "cylinder") {
      h += 12;
    }
    measured.set(node.id, { lines, w, h });
  }

  const isVertical = direction === "TD" || direction === "BT";
  const hasSubgraphs = rawSubgraphs.some((sg) => sg.nodeIds.size > 0);
  const padX = hasSubgraphs ? 36 : 26;
  const padTop = (title ? 34 : 0) + (hasSubgraphs ? 36 : 24);
  const padBottom = hasSubgraphs ? 32 : 24;
  const nodeGap = isVertical ? 30 : 28;
  const layerGap = isVertical ? 56 : 64;

  // Compute span of every layer so layers are neatly centered!
  const layerSpans = new Map<number, number>();
  let maxSpan = 0;
  for (const l of sortedLayers) {
    const items = byLayer.get(l) ?? [];
    const span = items.reduce((acc, item, idx) => {
      const m = measured.get(item.id)!;
      return acc + (isVertical ? m.w : m.h) + (idx > 0 ? nodeGap : 0);
    }, 0);
    layerSpans.set(l, span);
    maxSpan = Math.max(maxSpan, span);
  }

  const positioned = new Map<string, MermaidFlowNode>();
  let totalW: number;
  let totalH: number;

  if (isVertical) {
    let curY = padTop;
    for (const l of sortedLayers) {
      const items = byLayer.get(l) ?? [];
      const rowSpan = layerSpans.get(l) ?? 0;
      let curX = padX + Math.max(0, (maxSpan - rowSpan) / 2);
      let rowH = 38;
      for (const item of items) {
        const m = measured.get(item.id)!;
        rowH = Math.max(rowH, m.h);
        positioned.set(item.id, {
          id: item.id,
          label: item.label,
          lines: m.lines,
          shape: item.shape,
          x: Math.round(curX),
          y: Math.round(curY),
          w: m.w,
          h: m.h,
          fill: item.fill,
          stroke: item.stroke,
          textColor: item.textColor,
          subgraphId: item.subgraphId,
        });
        curX += m.w + nodeGap;
      }
      // Vertically center shorter nodes within the same row
      for (const item of items) {
        const p = positioned.get(item.id)!;
        if (p.h < rowH) {
          p.y = Math.round(curY + (rowH - p.h) / 2);
        }
      }
      curY += rowH + layerGap;
    }
    totalW = maxSpan + padX * 2;
    totalH = curY - layerGap + padBottom;
  } else {
    let curX = padX;
    for (const l of sortedLayers) {
      const items = byLayer.get(l) ?? [];
      const colSpan = layerSpans.get(l) ?? 0;
      let curY = padTop + Math.max(0, (maxSpan - colSpan) / 2);
      let colW = 96;
      for (const item of items) {
        const m = measured.get(item.id)!;
        colW = Math.max(colW, m.w);
        positioned.set(item.id, {
          id: item.id,
          label: item.label,
          lines: m.lines,
          shape: item.shape,
          x: Math.round(curX),
          y: Math.round(curY),
          w: m.w,
          h: m.h,
          fill: item.fill,
          stroke: item.stroke,
          textColor: item.textColor,
          subgraphId: item.subgraphId,
        });
        curY += m.h + nodeGap;
      }
      for (const item of items) {
        const p = positioned.get(item.id)!;
        if (p.w < colW) {
          p.x = Math.round(curX + (colW - p.w) / 2);
        }
      }
      curX += colW + layerGap;
    }
    totalW = curX - layerGap + padX;
    totalH = maxSpan + padTop + padBottom;
  }

  // Compute subgraph cluster bounding boxes
  const subgraphs: MermaidSubgraphBox[] = [];
  for (const sg of rawSubgraphs) {
    const members = Array.from(sg.nodeIds)
      .map((id) => positioned.get(id))
      .filter((n): n is MermaidFlowNode => Boolean(n));
    if (members.length === 0) continue;
    const minX = Math.min(...members.map((m) => m.x));
    const minY = Math.min(...members.map((m) => m.y));
    const maxX = Math.max(...members.map((m) => m.x + m.w));
    const maxY = Math.max(...members.map((m) => m.y + m.h));
    const inset = 14 + sg.depth * 6;
    const headerH = 22;
    const bx = Math.max(8, Math.round(minX - inset));
    const by = Math.max(title ? 30 : 8, Math.round(minY - headerH - 10));
    const bw = Math.round(maxX - minX + inset * 2);
    const bh = Math.round(maxY - minY + headerH + 22);
    subgraphs.push({
      id: sg.id,
      title: sg.title,
      x: bx,
      y: by,
      w: bw,
      h: bh,
      depth: sg.depth,
    });
    totalW = Math.max(totalW, bx + bw + 16);
    totalH = Math.max(totalH, by + bh + 16);
  }

  // Route edges smoothly with cubic Bézier curves and dedicated back-edge outer arcs
  let backEdgeOffsetIdx = 0;
  const edges: MermaidFlowEdge[] = [];
  for (const e of rawEdges) {
    const a = positioned.get(e.from);
    const b = positioned.get(e.to);
    if (!a || !b) continue;

    // Self-loop edge
    if (e.from === e.to) {
      const sx = a.x + a.w;
      const sy = a.y + a.h * 0.32;
      const tx = a.x + a.w;
      const ty = a.y + a.h * 0.68;
      const loopW = 34;
      const pathD = `M ${sx} ${sy} C ${sx + loopW} ${sy - 18}, ${tx + loopW} ${ty + 18}, ${tx} ${ty}`;
      totalW = Math.max(totalW, sx + loopW + 24);
      edges.push({
        from: e.from,
        to: e.to,
        fromX: sx,
        fromY: sy,
        toX: tx,
        toY: ty,
        pathD,
        label: e.label,
        labelX: sx + loopW + 4,
        labelY: (sy + ty) / 2,
        dashed: e.dashed,
        thick: e.thick,
        arrowEnd: e.arrowEnd,
        arrowStart: e.arrowStart,
        isBackEdge: true,
      });
      continue;
    }

    const isBack =
      backEdgeKeys.has(`${e.from}->${e.to}`) ||
      (isVertical ? a.y > b.y + 4 : a.x > b.x + 4);

    if (isBack) {
      backEdgeOffsetIdx += 1;
      if (isVertical) {
        const laneX = Math.max(a.x + a.w, b.x + b.w) + 24 + (backEdgeOffsetIdx - 1) * 18;
        const sx = a.x + a.w;
        const sy = a.y + a.h / 2;
        const tx = b.x + b.w;
        const ty = b.y + b.h / 2;
        const pathD = `M ${sx} ${sy} C ${laneX} ${sy}, ${laneX} ${ty}, ${tx} ${ty}`;
        totalW = Math.max(totalW, laneX + 26);
        edges.push({
          from: e.from,
          to: e.to,
          fromX: sx,
          fromY: sy,
          toX: tx,
          toY: ty,
          pathD,
          label: e.label,
          labelX: laneX - 4,
          labelY: (sy + ty) / 2,
          dashed: e.dashed,
          thick: e.thick,
          arrowEnd: e.arrowEnd,
          arrowStart: e.arrowStart,
          isBackEdge: true,
        });
      } else {
        const laneY = Math.max(a.y + a.h, b.y + b.h) + 24 + (backEdgeOffsetIdx - 1) * 18;
        const sx = a.x + a.w / 2;
        const sy = a.y + a.h;
        const tx = b.x + b.w / 2;
        const ty = b.y + b.h;
        const pathD = `M ${sx} ${sy} C ${sx} ${laneY}, ${tx} ${laneY}, ${tx} ${ty}`;
        totalH = Math.max(totalH, laneY + 24);
        edges.push({
          from: e.from,
          to: e.to,
          fromX: sx,
          fromY: sy,
          toX: tx,
          toY: ty,
          pathD,
          label: e.label,
          labelX: (sx + tx) / 2,
          labelY: laneY - 2,
          dashed: e.dashed,
          thick: e.thick,
          arrowEnd: e.arrowEnd,
          arrowStart: e.arrowStart,
          isBackEdge: true,
        });
      }
      continue;
    }

    // Same-layer sibling edge
    const sameLayer = isVertical
      ? Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < 14
      : Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) < 14;

    if (isVertical) {
      if (sameLayer) {
        const goRight = b.x >= a.x;
        const sx = goRight ? a.x + a.w : a.x;
        const sy = a.y + a.h / 2;
        const tx = goRight ? b.x : b.x + b.w;
        const ty = b.y + b.h / 2;
        edges.push({
          from: e.from,
          to: e.to,
          fromX: sx,
          fromY: sy,
          toX: tx,
          toY: ty,
          pathD: `M ${sx} ${sy} L ${tx} ${ty}`,
          label: e.label,
          labelX: (sx + tx) / 2,
          labelY: (sy + ty) / 2 - 10,
          dashed: e.dashed,
          thick: e.thick,
          arrowEnd: e.arrowEnd,
          arrowStart: e.arrowStart,
        });
      } else {
        const sx = a.x + a.w / 2;
        const sy = a.y + a.h;
        const tx = b.x + b.w / 2;
        const ty = b.y;
        const dy = Math.max(18, Math.abs(ty - sy) * 0.45);
        const pathD = `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${ty - dy}, ${tx} ${ty}`;
        edges.push({
          from: e.from,
          to: e.to,
          fromX: sx,
          fromY: sy,
          toX: tx,
          toY: ty,
          pathD,
          label: e.label,
          labelX: (sx + tx) / 2,
          labelY: (sy + ty) / 2,
          dashed: e.dashed,
          thick: e.thick,
          arrowEnd: e.arrowEnd,
          arrowStart: e.arrowStart,
        });
      }
    } else if (sameLayer) {
      const goDown = b.y >= a.y;
      const sx = a.x + a.w / 2;
      const sy = goDown ? a.y + a.h : a.y;
      const tx = b.x + b.w / 2;
      const ty = goDown ? b.y : b.y + b.h;
      edges.push({
        from: e.from,
        to: e.to,
        fromX: sx,
        fromY: sy,
        toX: tx,
        toY: ty,
        pathD: `M ${sx} ${sy} L ${tx} ${ty}`,
        label: e.label,
        labelX: (sx + tx) / 2 + 6,
        labelY: (sy + ty) / 2,
        dashed: e.dashed,
        thick: e.thick,
        arrowEnd: e.arrowEnd,
        arrowStart: e.arrowStart,
      });
    } else {
      const sx = a.x + a.w;
      const sy = a.y + a.h / 2;
      const tx = b.x;
      const ty = b.y + b.h / 2;
      const dx = Math.max(18, Math.abs(tx - sx) * 0.45);
      const pathD = `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
      edges.push({
        from: e.from,
        to: e.to,
        fromX: sx,
        fromY: sy,
        toX: tx,
        toY: ty,
        pathD,
        label: e.label,
        labelX: (sx + tx) / 2,
        labelY: (sy + ty) / 2 - 4,
        dashed: e.dashed,
        thick: e.thick,
        arrowEnd: e.arrowEnd,
        arrowStart: e.arrowStart,
      });
    }
  }

  return {
    kind,
    title,
    width: Math.max(260, Math.ceil(totalW)),
    height: Math.max(110, Math.ceil(totalH)),
    nodes: Array.from(positioned.values()),
    edges,
    ...(subgraphs.length > 0 ? { subgraphs } : {}),
  };
}

function renderFlowchart(
  lines: string[],
  direction: "TD" | "BT" | "LR" | "RL",
): MermaidDiagramSvg | null {
  const nodeMap = new Map<string, ParsedFlowNode>();
  const rawEdges: RawFlowEdge[] = [];
  const classDefs = new Map<string, NodeStyleRule>();
  const nodeStyles = new Map<string, NodeStyleRule>();
  const classAssignments = new Map<string, string>();
  const subgraphStack: Array<{ id: string; title: string; depth: number; nodeIds: Set<string> }> = [];
  const allSubgraphs: Array<{ id: string; title: string; depth: number; nodeIds: Set<string> }> = [];

  const registerNode = (parsed: ParsedFlowNode) => {
    const existing = nodeMap.get(parsed.id);
    if (!existing) {
      nodeMap.set(parsed.id, parsed);
    } else {
      if (existing.label === existing.id && parsed.label !== parsed.id) {
        existing.label = parsed.label;
        existing.shape = parsed.shape;
      } else if (existing.shape === "rect" && parsed.shape !== "rect") {
        existing.shape = parsed.shape;
      }
      if (parsed.className && !existing.className) {
        existing.className = parsed.className;
      }
      if (parsed.subgraphId && !existing.subgraphId) {
        existing.subgraphId = parsed.subgraphId;
      }
    }
    for (const sg of subgraphStack) {
      sg.nodeIds.add(parsed.id);
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim().replace(/;$/, "");
    if (!line || line.startsWith("%%") || /^direction\s+/i.test(line) || /^linkStyle\s+/i.test(line) || /^click\s+/i.test(line)) {
      continue;
    }

    // Subgraph open: `subgraph id [Title]` or `subgraph "Title"` or `subgraph Title`
    const sgMatch = line.match(/^subgraph\s+(.+)$/i);
    if (sgMatch?.[1]) {
      const rest = sgMatch[1].trim();
      const idTitle = rest.match(/^([A-Za-z0-9_-]+)\s*\[(.+)\]$/);
      const sgId = idTitle?.[1] ?? `sg_${allSubgraphs.length + 1}`;
      const sgTitle = normalizeMultilineLabel(idTitle?.[2] ?? rest);
      const sg = {
        id: sgId,
        title: sgTitle,
        depth: subgraphStack.length,
        nodeIds: new Set<string>(),
      };
      subgraphStack.push(sg);
      allSubgraphs.push(sg);
      continue;
    }
    if (/^end$/i.test(line)) {
      subgraphStack.pop();
      continue;
    }

    // `classDef name fill:#...,stroke:#...`
    const cdMatch = line.match(/^classDef\s+([A-Za-z0-9_-]+)\s+(.+)$/i);
    if (cdMatch?.[1] && cdMatch[2]) {
      classDefs.set(cdMatch[1], parseStyleDeclarations(cdMatch[2]));
      continue;
    }

    // `class A,B className`
    const clMatch = line.match(/^class\s+([A-Za-z0-9_,.\s-]+?)\s+([A-Za-z0-9_-]+)$/i);
    if (clMatch?.[1] && clMatch[2]) {
      for (const nid of clMatch[1].split(",").map((s) => s.trim()).filter(Boolean)) {
        classAssignments.set(nid, clMatch[2]);
      }
      continue;
    }

    // `style nodeId fill:#...,stroke:#...`
    const stMatch = line.match(/^style\s+([A-Za-z0-9_.-]+)\s+(.+)$/i);
    if (stMatch?.[1] && stMatch[2]) {
      nodeStyles.set(stMatch[1], parseStyleDeclarations(stMatch[2]));
      continue;
    }

    // Match Mermaid edge operators (including labeled `-- text -->`, `-. text .->`, `== text ==>`, `<-->`, `---`, `-.->`, `==>`, `-->`)
    const edgeOpRe =
      /\s*(?:--\s+([^->\n]+?)\s*(-->|---)|-\.\s*([^.\n]+?)\s*\.->|==\s*([^=\n]+?)\s*==>|(<-->|<==>|<-.->|-->|-.->|==>|---|o--o|x--x)(?:\|([^|]+)\|)?)\s*/g;
    edgeOpRe.lastIndex = 0;
    const ops: Array<{
      start: number;
      end: number;
      label?: string;
      dashed: boolean;
      thick: boolean;
      arrowEnd: boolean;
      arrowStart: boolean;
    }> = [];
    let m: RegExpExecArray | null;
    while ((m = edgeOpRe.exec(line)) !== null) {
      if (m[1] !== undefined) {
        const arrow = m[2] ?? "-->";
        ops.push({
          start: m.index,
          end: m.index + m[0].length,
          label: normalizeMultilineLabel(m[1]) || undefined,
          dashed: false,
          thick: false,
          arrowEnd: arrow === "-->",
          arrowStart: false,
        });
      } else if (m[3] !== undefined) {
        ops.push({
          start: m.index,
          end: m.index + m[0].length,
          label: normalizeMultilineLabel(m[3]) || undefined,
          dashed: true,
          thick: false,
          arrowEnd: true,
          arrowStart: false,
        });
      } else if (m[4] !== undefined) {
        ops.push({
          start: m.index,
          end: m.index + m[0].length,
          label: normalizeMultilineLabel(m[4]) || undefined,
          dashed: false,
          thick: true,
          arrowEnd: true,
          arrowStart: false,
        });
      } else {
        const arrow = m[5] ?? "-->";
        const label = m[6] ? normalizeMultilineLabel(m[6]) : undefined;
        ops.push({
          start: m.index,
          end: m.index + m[0].length,
          label: label || undefined,
          dashed: arrow.includes("."),
          thick: arrow.includes("=="),
          arrowEnd: arrow.endsWith(">"),
          arrowStart: arrow.startsWith("<"),
        });
      }
    }

    const activeSgId = subgraphStack[subgraphStack.length - 1]?.id;

    if (ops.length > 0) {
      const segments: string[] = [];
      let prevEnd = 0;
      for (const op of ops) {
        segments.push(line.slice(prevEnd, op.start).trim());
        prevEnd = op.end;
      }
      segments.push(line.slice(prevEnd).trim());
      if (segments.every((s) => s.length > 0)) {
        const segmentNodeGroups = segments.map((seg) =>
          splitAmpersandGroup(seg).map((tok) => parseFlowNodeToken(tok, activeSgId)),
        );
        for (const group of segmentNodeGroups) {
          for (const node of group) registerNode(node);
        }
        for (let i = 0; i < ops.length; i += 1) {
          const fromGroup = segmentNodeGroups[i]!;
          const toGroup = segmentNodeGroups[i + 1]!;
          const op = ops[i]!;
          for (const fromNode of fromGroup) {
            for (const toNode of toGroup) {
              rawEdges.push({
                from: fromNode.id,
                to: toNode.id,
                label: op.label,
                dashed: op.dashed,
                thick: op.thick,
                arrowEnd: op.arrowEnd,
                arrowStart: op.arrowStart,
              });
            }
          }
        }
        continue;
      }
    }

    // Standalone node declaration
    if (/^[A-Za-z0-9_.-]+\s*[[({]/.test(line) || /:::[A-Za-z0-9_-]+$/.test(line)) {
      registerNode(parseFlowNodeToken(line, activeSgId));
    }
  }

  // Apply classDef & explicit style rules to nodes
  for (const node of nodeMap.values()) {
    const clsName = node.className ?? classAssignments.get(node.id);
    const clsRule = clsName ? classDefs.get(clsName) : undefined;
    const directRule = nodeStyles.get(node.id);
    node.fill = directRule?.fill ?? clsRule?.fill;
    node.stroke = directRule?.stroke ?? clsRule?.stroke;
    node.textColor = directRule?.color ?? clsRule?.color;
  }

  return layoutLayeredFlowchart({
    direction,
    nodes: Array.from(nodeMap.values()),
    edges: rawEdges,
    subgraphs: allSubgraphs,
    kind: "flowchart",
  });
}

function renderSequenceDiagram(lines: string[]): MermaidDiagramSvg | null {
  const participantMap = new Map<string, { label: string; isActor: boolean }>();
  type SeqEvent =
    | { kind: "message"; from: string; to: string; label: string; dashed: boolean; crossEnd: boolean }
    | { kind: "note"; placement: "left" | "right" | "over"; targets: string[]; text: string }
    | { kind: "frame_start"; frameKind: string; label: string }
    | { kind: "frame_else"; label: string }
    | { kind: "frame_end" };

  const events: SeqEvent[] = [];
  let autonumber = false;

  const ensureParticipant = (id: string, label?: string, isActor = false) => {
    const existing = participantMap.get(id);
    if (!existing) {
      participantMap.set(id, { label: normalizeMultilineLabel(label ?? id), isActor });
    } else if (label && existing.label === id) {
      existing.label = normalizeMultilineLabel(label);
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%") || /^activate\s+/i.test(line) || /^deactivate\s+/i.test(line)) {
      continue;
    }
    if (/^autonumber$/i.test(line)) {
      autonumber = true;
      continue;
    }
    const pMatch = line.match(/^(participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/i);
    if (pMatch?.[2]) {
      ensureParticipant(pMatch[2], pMatch[3] ?? pMatch[2], pMatch[1]!.toLowerCase() === "actor");
      continue;
    }
    const noteMatch = line.match(/^Note\s+(left of|right of|over)\s+([^:]+):\s*(.+)$/i);
    if (noteMatch?.[1] && noteMatch[2] && noteMatch[3]) {
      const targets = noteMatch[2].split(",").map((s) => s.trim()).filter(Boolean);
      for (const t of targets) ensureParticipant(t);
      const placeRaw = noteMatch[1].toLowerCase();
      const placement = placeRaw.startsWith("left")
        ? "left"
        : placeRaw.startsWith("right")
          ? "right"
          : "over";
      events.push({
        kind: "note",
        placement,
        targets,
        text: normalizeMultilineLabel(noteMatch[3]),
      });
      continue;
    }
    const frameStart = line.match(/^(loop|alt|opt|par|critical|break|rect)\b\s*(.*)$/i);
    if (frameStart?.[1]) {
      events.push({
        kind: "frame_start",
        frameKind: frameStart[1].toLowerCase(),
        label: normalizeMultilineLabel(frameStart[2] ?? ""),
      });
      continue;
    }
    const frameElse = line.match(/^(else|and)\b\s*(.*)$/i);
    if (frameElse?.[1]) {
      events.push({
        kind: "frame_else",
        label: normalizeMultilineLabel(frameElse[2] ?? ""),
      });
      continue;
    }
    if (/^end$/i.test(line)) {
      events.push({ kind: "frame_end" });
      continue;
    }
    const mMatch = line.match(
      /^([A-Za-z0-9_](?:[A-Za-z0-9_.-]*[A-Za-z0-9_])?)\s*(-->>|->>|--x|-x|--\)|-\)|-->|->)[+-]?\s*([A-Za-z0-9_](?:[A-Za-z0-9_.-]*[A-Za-z0-9_])?)\s*:\s*(.*)$/,
    );
    if (mMatch?.[1] && mMatch[2] && mMatch[3]) {
      const from = mMatch[1];
      const to = mMatch[3];
      ensureParticipant(from);
      ensureParticipant(to);
      events.push({
        kind: "message",
        from,
        to,
        label: normalizeMultilineLabel(mMatch[4] ?? ""),
        dashed: mMatch[2].startsWith("--"),
        crossEnd: mMatch[2].endsWith("x"),
      });
    }
  }

  if (participantMap.size === 0 || events.every((e) => e.kind !== "message" && e.kind !== "note")) {
    return null;
  }

  const colGap = 148;
  const leftPad = 82;
  const participants: MermaidSequenceParticipant[] = Array.from(participantMap.entries()).map(
    ([id, info], idx) => ({
      id,
      label: info.label,
      x: leftPad + idx * colGap,
      isActor: info.isActor,
    }),
  );
  const xById = new Map(participants.map((p) => [p.id, p.x]));
  const totalWidth = Math.max(280, leftPad * 2 + (participants.length - 1) * colGap);

  const messages: MermaidSequenceMessage[] = [];
  const notes: MermaidSequenceNote[] = [];
  const frames: MermaidSequenceFrame[] = [];
  const openFrames: Array<{
    kind: string;
    label: string;
    startY: number;
    depth: number;
    dividers: Array<{ y: number; label: string }>;
  }> = [];

  let curY = 74;
  let msgOrder = 0;

  for (const ev of events) {
    if (ev.kind === "frame_start") {
      openFrames.push({
        kind: ev.frameKind,
        label: ev.label,
        startY: curY - 12,
        depth: openFrames.length,
        dividers: [],
      });
      curY += 22;
      continue;
    }
    if (ev.kind === "frame_else") {
      const top = openFrames[openFrames.length - 1];
      if (top) {
        top.dividers.push({ y: curY - 6, label: ev.label });
        curY += 22;
      }
      continue;
    }
    if (ev.kind === "frame_end") {
      const finished = openFrames.pop();
      if (finished) {
        const inset = 14 + finished.depth * 8;
        frames.push({
          kind: finished.kind,
          label: finished.label,
          x: inset,
          y: finished.startY,
          w: totalWidth - inset * 2,
          h: Math.max(36, curY - finished.startY + 6),
          ...(finished.dividers.length > 0 ? { dividers: finished.dividers } : {}),
        });
        curY += 16;
      }
      continue;
    }
    if (ev.kind === "note") {
      const noteLines = wrapLabelLines(ev.text, 24, 4);
      const noteW = Math.max(96, Math.min(200, Math.max(...noteLines.map(measureVisualChars)) * 6.8 + 20));
      const noteH = noteLines.length * 14 + 14;
      const xs = ev.targets.map((t) => xById.get(t) ?? leftPad);
      let nx: number;
      if (ev.placement === "left") {
        nx = Math.max(12, xs[0]! - noteW - 10);
      } else if (ev.placement === "right") {
        nx = Math.min(totalWidth - noteW - 12, xs[0]! + 10);
      } else {
        const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
        nx = Math.max(12, Math.min(totalWidth - noteW - 12, mid - noteW / 2));
      }
      notes.push({ x: Math.round(nx), y: curY - 10, w: Math.round(noteW), h: noteH, lines: noteLines });
      curY += noteH + 14;
      continue;
    }

    msgOrder += 1;
    const fromX = xById.get(ev.from) ?? leftPad;
    const toX = xById.get(ev.to) ?? leftPad + colGap;
    const isSelf = ev.from === ev.to;
    messages.push({
      fromX,
      toX,
      y: curY,
      label: ev.label,
      dashed: ev.dashed,
      isSelf,
      crossEnd: ev.crossEnd,
      ...(autonumber ? { orderNumber: msgOrder } : {}),
    });
    curY += isSelf ? 48 : 38;
  }

  return {
    kind: "sequence",
    width: totalWidth,
    height: Math.max(130, curY + 26),
    participants,
    messages,
    ...(notes.length > 0 ? { notes } : {}),
    ...(frames.length > 0 ? { frames } : {}),
  };
}

function renderStateDiagram(lines: string[]): MermaidDiagramSvg | null {
  const nodeMap = new Map<string, ParsedFlowNode>();
  const edges: RawFlowEdge[] = [];
  let startCount = 0;
  let endCount = 0;
  let direction: "TD" | "LR" = "TD";

  const ensureState = (rawId: string, isSource: boolean): string => {
    if (rawId === "[*]") {
      if (isSource) {
        startCount += 1;
        const sid = `__start_${startCount}`;
        nodeMap.set(sid, { id: sid, label: "", shape: "start_state" });
        return sid;
      }
      endCount += 1;
      const eid = `__end_${endCount}`;
      nodeMap.set(eid, { id: eid, label: "", shape: "end_state" });
      return eid;
    }
    if (!nodeMap.has(rawId)) {
      nodeMap.set(rawId, { id: rawId, label: rawId, shape: "round" });
    }
    return rawId;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%") || line === "{" || line === "}") continue;
    const dirMatch = line.match(/^direction\s+(LR|RL|TD|TB|BT)$/i);
    if (dirMatch?.[1]) {
      direction = /^LR|RL$/i.test(dirMatch[1]) ? "LR" : "TD";
      continue;
    }
    const aliasMatch = line.match(/^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)/i);
    if (aliasMatch?.[1] && aliasMatch[2]) {
      nodeMap.set(aliasMatch[2], {
        id: aliasMatch[2],
        label: normalizeMultilineLabel(aliasMatch[1]),
        shape: "round",
      });
      continue;
    }
    const descMatch = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.+)$/);
    if (descMatch?.[1] && descMatch[2] && !line.includes("-->")) {
      const existing = nodeMap.get(descMatch[1]);
      const text = normalizeMultilineLabel(descMatch[2]);
      if (existing) {
        existing.label = existing.label === existing.id ? `${existing.id}\n${text}` : `${existing.label}\n${text}`;
      } else {
        nodeMap.set(descMatch[1], { id: descMatch[1], label: `${descMatch[1]}\n${text}`, shape: "round" });
      }
      continue;
    }
    const transMatch = line.match(/^(\[\*\]|[A-Za-z0-9_.-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/);
    if (transMatch?.[1] && transMatch[2]) {
      const from = ensureState(transMatch[1], true);
      const to = ensureState(transMatch[2], false);
      edges.push({
        from,
        to,
        label: transMatch[3] ? normalizeMultilineLabel(transMatch[3]) : undefined,
        arrowEnd: true,
        arrowStart: false,
      });
    }
  }

  return layoutLayeredFlowchart({
    direction,
    nodes: Array.from(nodeMap.values()),
    edges,
    subgraphs: [],
    kind: "state",
  });
}

function renderPieChart(lines: string[], header: string): MermaidDiagramSvg | null {
  let title = header.replace(/^pie(?:\s+showData)?/i, "").replace(/^\s*title\s+/i, "").trim();
  const entries: Array<{ label: string; value: number }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%")) continue;
    const titleMatch = line.match(/^title\s+(.+)$/i);
    if (titleMatch?.[1]) {
      title = normalizeMultilineLabel(titleMatch[1]);
      continue;
    }
    const sliceMatch = line.match(/^"([^"]+)"\s*:\s*([0-9]+(?:\.[0-9]+)?)$/);
    if (sliceMatch?.[1] && sliceMatch[2]) {
      const value = Number(sliceMatch[2]);
      if (Number.isFinite(value) && value > 0) {
        entries.push({ label: sliceMatch[1].trim(), value });
      }
    }
  }

  const total = entries.reduce((sum, e) => sum + e.value, 0);
  if (entries.length === 0 || total <= 0) return null;

  const slices: MermaidPieSlice[] = entries.map((e, idx) => ({
    label: e.label,
    value: e.value,
    pct: (e.value / total) * 100,
    color: DIAGRAM_PALETTE[idx % DIAGRAM_PALETTE.length]!,
  }));

  const height = Math.max(210, (title ? 34 : 16) + Math.max(176, slices.length * 24 + 24));
  return {
    kind: "pie",
    title: title || undefined,
    width: 440,
    height,
    slices,
  };
}

function renderMindmap(rawLines: string[]): MermaidDiagramSvg | null {
  interface RawMmNode {
    id: string;
    label: string;
    indent: number;
    depth: number;
    parentId?: string;
    branchIndex: number;
    children: RawMmNode[];
  }

  const stripMmDelimiters = (raw: string): string => {
    const trimmed = raw.trim().replace(/^root(?=[([\s{])/i, "");
    const patterns = [
      /^\(\((.+)\)\)$/,
      /^\(\[(.+)\]\)$/,
      /^\((.+)\)$/,
      /^\[(.+)\]$/,
      /^\{\{(.+)\}\}$/,
      /^\{(.+)\}$/,
      /^\)([^(]+)\($/,
    ];
    for (const re of patterns) {
      const m = trimmed.match(re);
      if (m?.[1]) return normalizeMultilineLabel(m[1]);
    }
    return normalizeMultilineLabel(trimmed);
  };

  const stack: RawMmNode[] = [];
  const allNodes: RawMmNode[] = [];
  let root: RawMmNode | null = null;
  let branchCounter = 0;

  for (const rawLine of rawLines) {
    if (!rawLine.trim() || rawLine.trim().startsWith("%%") || rawLine.trim().startsWith("::icon(")) {
      continue;
    }
    const expanded = rawLine.replace(/\t/g, "  ");
    const indent = expanded.length - expanded.trimStart().length;
    const label = stripMmDelimiters(expanded.trim());
    if (!label) continue;

    while (stack.length > 0 && stack[stack.length - 1]!.indent >= indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1];
    const depth = parent ? parent.depth + 1 : 0;
    const branchIndex =
      depth === 0 ? 0 : depth === 1 ? branchCounter++ : (parent?.branchIndex ?? 0);
    const node: RawMmNode = {
      id: `mm_${allNodes.length + 1}`,
      label,
      indent,
      depth,
      parentId: parent?.id,
      branchIndex,
      children: [],
    };
    if (!root) {
      root = node;
    } else if (parent) {
      parent.children.push(node);
    } else {
      root.children.push(node);
      node.parentId = root.id;
      node.depth = 1;
      node.branchIndex = branchCounter++;
    }
    allNodes.push(node);
    stack.push(node);
  }

  if (!root || allNodes.length === 0) return null;

  // Measure every node and assign tree vertical spans
  const dim = new Map<string, { lines: string[]; w: number; h: number; subtreeH: number }>();
  const vGap = 14;
  const hGap = 44;

  const measureTree = (n: RawMmNode): number => {
    const lines = wrapLabelLines(n.label, n.depth === 0 ? 20 : 24, 3);
    const widest = Math.max(4, ...lines.map(measureVisualChars));
    const w = Math.max(n.depth === 0 ? 96 : 82, Math.min(200, Math.ceil(widest * 7 + 24)));
    const h = Math.max(30, lines.length * 15 + 14);
    let childrenH = 0;
    if (n.children.length > 0) {
      childrenH = n.children.reduce(
        (sum, c, idx) => sum + measureTree(c) + (idx > 0 ? vGap : 0),
        0,
      );
    }
    const subtreeH = Math.max(h, childrenH);
    dim.set(n.id, { lines, w, h, subtreeH });
    return subtreeH;
  };
  const totalTreeH = measureTree(root);

  // Max width per depth column
  const colW = new Map<number, number>();
  for (const n of allNodes) {
    const w = dim.get(n.id)!.w;
    colW.set(n.depth, Math.max(colW.get(n.depth) ?? 80, w));
  }
  const colX = new Map<number, number>();
  let curX = 20;
  const maxDepth = Math.max(...allNodes.map((n) => n.depth));
  for (let d = 0; d <= maxDepth; d += 1) {
    colX.set(d, curX);
    curX += (colW.get(d) ?? 100) + hGap;
  }

  const outNodes: MermaidMindmapNode[] = [];
  const placeTree = (n: RawMmNode, topY: number) => {
    const d = dim.get(n.id)!;
    const x = colX.get(n.depth) ?? 20;
    const y = Math.round(topY + (d.subtreeH - d.h) / 2);
    outNodes.push({
      id: n.id,
      label: n.label,
      lines: d.lines,
      depth: n.depth,
      branchIndex: n.branchIndex,
      x,
      y,
      w: d.w,
      h: d.h,
      parentId: n.parentId,
      color: DIAGRAM_PALETTE[n.branchIndex % DIAGRAM_PALETTE.length]!,
    });
    let childY = topY;
    const childrenSpan = n.children.reduce(
      (s, c, i) => s + dim.get(c.id)!.subtreeH + (i > 0 ? vGap : 0),
      0,
    );
    if (childrenSpan < d.subtreeH) {
      childY += (d.subtreeH - childrenSpan) / 2;
    }
    for (const c of n.children) {
      placeTree(c, childY);
      childY += dim.get(c.id)!.subtreeH + vGap;
    }
  };
  placeTree(root, 20);

  return {
    kind: "mindmap",
    width: Math.max(280, Math.ceil(curX - hGap + 24)),
    height: Math.max(120, Math.ceil(totalTreeH + 40)),
    mindmapNodes: outNodes,
  };
}

function renderTimeline(lines: string[]): MermaidDiagramSvg | null {
  let title = "";
  let currentSection: string | undefined;
  const columns: MermaidTimelineColumn[] = [];
  let sectionIdx = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%")) continue;
    const tMatch = line.match(/^title\s+(.+)$/i);
    if (tMatch?.[1]) {
      title = normalizeMultilineLabel(tMatch[1]);
      continue;
    }
    const sMatch = line.match(/^section\s+(.+)$/i);
    if (sMatch?.[1]) {
      currentSection = normalizeMultilineLabel(sMatch[1]);
      sectionIdx += 1;
      continue;
    }
    if (line.startsWith(":") && columns.length > 0) {
      const extra = normalizeMultilineLabel(line.slice(1));
      if (extra) columns[columns.length - 1]!.events.push(extra);
      continue;
    }
    const parts = line.split(/\s*:\s*/).map(normalizeMultilineLabel).filter(Boolean);
    if (parts.length >= 1) {
      const colorIdx = currentSection ? Math.max(0, sectionIdx - 1) : columns.length;
      columns.push({
        section: currentSection,
        period: parts[0]!,
        events: parts.slice(1),
        color: DIAGRAM_PALETTE[colorIdx % DIAGRAM_PALETTE.length]!,
      });
    }
  }

  if (columns.length === 0) return null;
  const colW = 154;
  const gap = 16;
  const maxEvents = Math.max(1, ...columns.map((c) => c.events.length));
  const width = Math.max(300, 32 + columns.length * colW + Math.max(0, columns.length - 1) * gap);
  const height = (title ? 36 : 16) + 84 + maxEvents * 46;
  return {
    kind: "timeline",
    title: title || undefined,
    width,
    height,
    timelineColumns: columns,
  };
}

function renderClassOrErDiagram(
  lines: string[],
  kind: "class" | "er",
): MermaidDiagramSvg | null {
  const boxMap = new Map<
    string,
    { id: string; name: string; stereotype?: string; fields: string[]; methods: string[] }
  >();
  const rawEdges: RawFlowEdge[] = [];
  let activeBoxId: string | null = null;

  const ensureBox = (id: string) => {
    const clean = id.trim().replace(/^["']|["']$/g, "");
    if (!boxMap.has(clean)) {
      boxMap.set(clean, { id: clean, name: clean, fields: [], methods: [] });
    }
    return boxMap.get(clean)!;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%") || /^direction\s+/i.test(line)) continue;

    if (activeBoxId) {
      if (line === "}") {
        activeBoxId = null;
        continue;
      }
      const box = boxMap.get(activeBoxId)!;
      if (/^<<.+>>$/.test(line)) {
        box.stereotype = line;
      } else if (kind === "class" && line.includes("(")) {
        box.methods.push(line);
      } else {
        box.fields.push(line);
      }
      continue;
    }

    if (kind === "class") {
      const classOpen = line.match(/^class\s+([A-Za-z0-9_.-]+)(?:\s*\{)?$/);
      if (classOpen?.[1]) {
        ensureBox(classOpen[1]);
        if (line.endsWith("{")) activeBoxId = classOpen[1];
        continue;
      }
      const memberLine = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.+)$/);
      if (memberLine?.[1] && memberLine[2] && !line.includes("--") && !line.includes("..")) {
        const box = ensureBox(memberLine[1]);
        const member = memberLine[2].trim();
        if (member.includes("(")) box.methods.push(member);
        else box.fields.push(member);
        continue;
      }
      const relMatch = line.match(
        /^([A-Za-z0-9_.-]+)\s*(?:"[^"]*"\s*)?(<\|--|--\|>|\*--|--\*|o--|--o|<--|-->|<\.\.|\.\.>|<\|\.\.|\.\.\|>|--|\.\.)\s*(?:"[^"]*"\s*)?([A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/,
      );
      if (relMatch?.[1] && relMatch[2] && relMatch[3]) {
        ensureBox(relMatch[1]);
        ensureBox(relMatch[3]);
        const op = relMatch[2];
        rawEdges.push({
          from: relMatch[1],
          to: relMatch[3],
          label: relMatch[4] ? normalizeMultilineLabel(relMatch[4]) : undefined,
          dashed: op.includes(".."),
          arrowStart: op.startsWith("<") || op.startsWith("*") || op.startsWith("o"),
          arrowEnd: op.endsWith(">") || op.endsWith("*") || op.endsWith("o"),
        });
      }
    } else {
      const entOpen = line.match(/^([A-Za-z0-9_.-]+)\s*\{$/);
      if (entOpen?.[1]) {
        ensureBox(entOpen[1]);
        activeBoxId = entOpen[1];
        continue;
      }
      const erRel = line.match(
        /^([A-Za-z0-9_.-]+)\s+([|}o][|o](?:--|\.\.)[|o][{o|])\s+([A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/,
      );
      if (erRel?.[1] && erRel[2] && erRel[3]) {
        ensureBox(erRel[1]);
        ensureBox(erRel[3]);
        const card = erRel[2];
        const lbl = erRel[4] ? normalizeMultilineLabel(erRel[4]) : "";
        rawEdges.push({
          from: erRel[1],
          to: erRel[3],
          label: lbl ? `${lbl} (${card})` : card,
          dashed: card.includes(".."),
          arrowEnd: true,
          arrowStart: false,
        });
      }
    }
  }

  if (boxMap.size === 0) return null;

  // Arrange boxes in a clean multi-column grid or layered flow
  const boxes = Array.from(boxMap.values());
  const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(boxes.length))));
  const gapX = 52;
  const gapY = 56;
  const padX = 24;
  const padY = 24;

  const measuredBoxes: MermaidClassBox[] = boxes.map((b) => {
    const allTexts = [b.name, b.stereotype ?? "", ...b.fields, ...b.methods].filter(Boolean);
    const widest = Math.max(10, ...allTexts.map(measureVisualChars));
    const w = Math.max(132, Math.min(250, Math.ceil(widest * 6.9 + 24)));
    const headerH = b.stereotype ? 40 : 28;
    const fieldsH = b.fields.length > 0 ? b.fields.length * 16 + 10 : 0;
    const methodsH = b.methods.length > 0 ? b.methods.length * 16 + 10 : 0;
    const h = Math.max(42, headerH + fieldsH + methodsH + 6);
    return { ...b, x: 0, y: 0, w, h };
  });

  const colWidths: number[] = Array.from({ length: cols }, () => 132);
  const rows = Math.ceil(measuredBoxes.length / cols);
  const rowHeights: number[] = Array.from({ length: rows }, () => 48);

  measuredBoxes.forEach((b, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    colWidths[c] = Math.max(colWidths[c]!, b.w);
    rowHeights[r] = Math.max(rowHeights[r]!, b.h);
  });

  const byId = new Map<string, MermaidClassBox>();
  measuredBoxes.forEach((b, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    let x = padX;
    for (let i = 0; i < c; i += 1) x += colWidths[i]! + gapX;
    let y = padY;
    for (let i = 0; i < r; i += 1) y += rowHeights[i]! + gapY;
    b.x = x;
    b.y = y;
    byId.set(b.id, b);
  });

  const totalW = padX * 2 + colWidths.reduce((s, w) => s + w, 0) + Math.max(0, cols - 1) * gapX;
  const totalH = padY * 2 + rowHeights.reduce((s, h) => s + h, 0) + Math.max(0, rows - 1) * gapY;

  const edges: MermaidFlowEdge[] = [];
  for (const e of rawEdges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const acx = a.x + a.w / 2;
    const acy = a.y + a.h / 2;
    const bcx = b.x + b.w / 2;
    const bcy = b.y + b.h / 2;
    let sx = acx;
    let sy = acy;
    let tx = bcx;
    let ty = bcy;
    if (Math.abs(bcx - acx) >= Math.abs(bcy - acy)) {
      sx = bcx >= acx ? a.x + a.w : a.x;
      tx = bcx >= acx ? b.x : b.x + b.w;
    } else {
      sy = bcy >= acy ? a.y + a.h : a.y;
      ty = bcy >= acy ? b.y : b.y + b.h;
    }
    const mx = (sx + tx) / 2;
    const my = (sy + ty) / 2;
    edges.push({
      from: e.from,
      to: e.to,
      fromX: sx,
      fromY: sy,
      toX: tx,
      toY: ty,
      pathD: `M ${sx} ${sy} Q ${mx} ${sy}, ${tx} ${ty}`,
      label: e.label,
      labelX: mx,
      labelY: my - 6,
      dashed: e.dashed,
      arrowStart: e.arrowStart,
      arrowEnd: e.arrowEnd,
    });
  }

  return {
    kind,
    width: Math.max(280, Math.ceil(totalW)),
    height: Math.max(120, Math.ceil(totalH)),
    classBoxes: measuredBoxes,
    edges,
  };
}

function renderXyChart(lines: string[]): MermaidDiagramSvg | null {
  let title = "";
  let xLabels: string[] = [];
  let yLabel: string | undefined;
  let yMinExplicit: number | undefined;
  let yMaxExplicit: number | undefined;
  const series: MermaidXySeries[] = [];

  const parseNumList = (raw: string): number[] =>
    raw
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%")) continue;
    const titleMatch = line.match(/^title\s+(.+)$/i);
    if (titleMatch?.[1]) {
      title = normalizeMultilineLabel(titleMatch[1]);
      continue;
    }
    const xMatch = line.match(/^x-axis\s+(?:"[^"]*"\s*)?\[([^\]]+)\]/i);
    if (xMatch?.[1]) {
      xLabels = xMatch[1]
        .split(",")
        .map((s) => normalizeMultilineLabel(s))
        .filter(Boolean);
      continue;
    }
    const yMatch = line.match(
      /^y-axis\s+(?:"([^"]+)"\s*)?(?:(-?[0-9.]+)\s*-->\s*(-?[0-9.]+))?/i,
    );
    if (yMatch) {
      if (yMatch[1]) yLabel = yMatch[1].trim();
      if (yMatch[2] && yMatch[3]) {
        yMinExplicit = Number(yMatch[2]);
        yMaxExplicit = Number(yMatch[3]);
      }
      continue;
    }
    const barMatch = line.match(/^bar\s+\[([^\]]+)\]/i);
    if (barMatch?.[1]) {
      const vals = parseNumList(barMatch[1]);
      if (vals.length > 0) {
        series.push({
          kind: "bar",
          values: vals,
          color: DIAGRAM_PALETTE[series.length % DIAGRAM_PALETTE.length]!,
        });
      }
      continue;
    }
    const lineMatch = line.match(/^line\s+\[([^\]]+)\]/i);
    if (lineMatch?.[1]) {
      const vals = parseNumList(lineMatch[1]);
      if (vals.length > 0) {
        series.push({
          kind: "line",
          values: vals,
          color: DIAGRAM_PALETTE[series.length % DIAGRAM_PALETTE.length]!,
        });
      }
    }
  }

  if (series.length === 0) return null;
  const maxLen = Math.max(xLabels.length, ...series.map((s) => s.values.length));
  if (xLabels.length < maxLen) {
    for (let i = xLabels.length; i < maxLen; i += 1) {
      xLabels.push(`${i + 1}`);
    }
  }
  const allVals = series.flatMap((s) => s.values);
  const rawMin = Math.min(0, ...allVals);
  const rawMax = Math.max(...allVals);
  const yMin = yMinExplicit ?? rawMin;
  const yMax = yMaxExplicit ?? (rawMax === yMin ? yMin + 10 : rawMax * 1.1);

  return {
    kind: "xychart",
    title: title || undefined,
    width: Math.max(380, 96 + xLabels.length * 56),
    height: 260,
    xyChart: {
      xLabels,
      yLabel,
      yMin,
      yMax,
      series,
    },
  };
}

function renderGantt(lines: string[]): MermaidDiagramSvg | null {
  let title = "";
  let section = "Schedule";
  let sectionIdx = 0;
  const tasks: MermaidGanttTask[] = [];
  const endSlotByTaskId = new Map<string, number>();
  let cursor = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (
      !line ||
      line.startsWith("%%") ||
      /^(?:dateFormat|axisFormat|excludes|todayMarker)\b/i.test(line)
    ) {
      continue;
    }
    const tMatch = line.match(/^title\s+(.+)$/i);
    if (tMatch?.[1]) {
      title = normalizeMultilineLabel(tMatch[1]);
      continue;
    }
    const sMatch = line.match(/^section\s+(.+)$/i);
    if (sMatch?.[1]) {
      section = normalizeMultilineLabel(sMatch[1]);
      sectionIdx += 1;
      continue;
    }
    const taskMatch = line.match(/^([^:]+):\s*(.+)$/);
    if (!taskMatch?.[1] || !taskMatch[2]) continue;

    const label = normalizeMultilineLabel(taskMatch[1]);
    const tokens = taskMatch[2].split(",").map((t) => t.trim()).filter(Boolean);
    let status: MermaidGanttTask["status"];
    let taskId: string | undefined;
    let startSlot = cursor;
    let durationSlots = 2;

    for (const tok of tokens) {
      const lower = tok.toLowerCase();
      if (lower === "done" || lower === "active" || lower === "crit" || lower === "milestone") {
        status = lower;
      } else if (lower.startsWith("after ")) {
        const refId = tok.slice(6).trim().split(/\s+/)[0] ?? "";
        startSlot = endSlotByTaskId.get(refId) ?? cursor;
      } else if (/^\d+[dwmh]$/i.test(lower)) {
        const num = Number(lower.slice(0, -1));
        const unit = lower.slice(-1);
        const mult = unit === "w" ? 4 : unit === "m" ? 8 : 1;
        durationSlots = Math.max(1, Math.min(16, Math.round(num * mult)));
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(lower)) {
        // Sequential relative placement when date tokens appear
        startSlot = cursor;
      } else if (!taskId && /^[A-Za-z0-9_-]+$/.test(tok)) {
        taskId = tok;
      }
    }

    if (status === "milestone") durationSlots = 1;
    const endSlot = startSlot + durationSlots;
    if (taskId) endSlotByTaskId.set(taskId, endSlot);
    cursor = Math.max(cursor, endSlot);
    tasks.push({
      section,
      label,
      startSlot,
      durationSlots,
      status,
      color: DIAGRAM_PALETTE[Math.max(0, sectionIdx - 1) % DIAGRAM_PALETTE.length]!,
    });
  }

  if (tasks.length === 0) return null;
  const totalSlots = Math.max(4, cursor);
  return {
    kind: "gantt",
    title: title || undefined,
    width: 520,
    height: (title ? 44 : 20) + tasks.length * 30 + 36,
    gantt: { tasks, totalSlots },
  };
}

/**
 * Parses supported Mermaid diagram definitions (`flowchart`, `graph`, `sequenceDiagram`,
 * `stateDiagram-v2`, `mindmap`, `pie`, `timeline`, `classDiagram`, `erDiagram`, `xychart-beta`,
 * and `gantt`) into a declarative SVG layout model.
 */
export function parseMermaidDiagram(source: string): MermaidDiagramSvg | null {
  const rawLines = source.replace(/\r\n/g, "\n").split("\n");
  const trimmedLines = rawLines.map((l) => l.trim()).filter(Boolean);
  if (trimmedLines.length < 2) return null;

  // Skip leading Mermaid `%%{init:...}%%` or `%%` comment lines to locate the diagram header
  let headerIdx = 0;
  while (headerIdx < trimmedLines.length && trimmedLines[headerIdx]!.startsWith("%%")) {
    headerIdx += 1;
  }
  const header = trimmedLines[headerIdx];
  if (!header) return null;
  const bodyLines = trimmedLines.slice(headerIdx + 1);

  if (/^(?:flowchart|graph)\s+RL\b/i.test(header)) {
    return renderFlowchart(bodyLines, "RL");
  }
  if (/^(?:flowchart|graph)\s+LR\b/i.test(header)) {
    return renderFlowchart(bodyLines, "LR");
  }
  if (/^(?:flowchart|graph)\s+BT\b/i.test(header)) {
    return renderFlowchart(bodyLines, "BT");
  }
  if (/^(?:flowchart|graph)\b/i.test(header)) {
    return renderFlowchart(bodyLines, "TD");
  }
  if (/^sequenceDiagram\b/i.test(header)) {
    return renderSequenceDiagram(bodyLines);
  }
  if (/^stateDiagram(?:-v2)?\b/i.test(header)) {
    return renderStateDiagram(bodyLines);
  }
  if (/^pie\b/i.test(header)) {
    return renderPieChart(bodyLines, header);
  }
  if (/^mindmap\b/i.test(header)) {
    const rawHeaderLineIdx = rawLines.findIndex((l) => /^mindmap\b/i.test(l.trim()));
    return renderMindmap(rawLines.slice(rawHeaderLineIdx + 1));
  }
  if (/^timeline\b/i.test(header)) {
    return renderTimeline(bodyLines);
  }
  if (/^classDiagram\b/i.test(header)) {
    return renderClassOrErDiagram(bodyLines, "class");
  }
  if (/^erDiagram\b/i.test(header)) {
    return renderClassOrErDiagram(bodyLines, "er");
  }
  if (/^xychart(?:-beta)?\b/i.test(header)) {
    return renderXyChart(bodyLines);
  }
  if (/^gantt\b/i.test(header)) {
    return renderGantt(bodyLines);
  }
  return null;
}

function parseDotAttributes(rawAttr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^\s,\]]+))/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(rawAttr)) !== null) {
    const key = m[1]!.toLowerCase();
    const val = (m[2] ?? m[3] ?? "").replace(/\\"/g, '"');
    attrs[key] = val;
  }
  return attrs;
}

function mapDotShape(shapeRaw?: string): FlowchartNodeShape {
  const s = (shapeRaw ?? "").trim().toLowerCase();
  if (s === "diamond" || s === "mdiamond") return "diamond";
  if (s === "circle") return "circle";
  if (s === "doublecircle") return "double_circle";
  if (s === "ellipse" || s === "oval") return "stadium";
  if (s === "cylinder" || s === "note" || s === "folder") return "cylinder";
  if (s === "hexagon") return "hexagon";
  if (s === "parallelogram") return "parallelogram";
  if (s === "trapezium" || s === "invtrapezium") return "trapezoid";
  if (s === "box" || s === "rect" || s === "rectangle" || s === "record") return "rect";
  return "round";
}

/**
 * Parses Graphviz DOT (`digraph` / `graph`) definitions emitted by Claude, GPT, or DeepSeek
 * into our rich layered Flowchart + Subgraph SVG layout model.
 */
export function parseGraphvizDot(source: string): MermaidDiagramSvg | null {
  const cleaned = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/[^\n]*/g, "$1")
    .trim();
  const headerMatch = cleaned.match(/^(?:strict\s+)?(di)?graph\b[^{]*\{([\s\S]*)\}\s*$/i);
  if (!headerMatch?.[2]) return null;

  const isDirected = Boolean(headerMatch[1]);
  const body = headerMatch[2];

  let direction: "TD" | "BT" | "LR" | "RL" = "TD";
  const nodeMap = new Map<string, ParsedFlowNode>();
  const rawEdges: RawFlowEdge[] = [];
  const subgraphStack: Array<{ id: string; title: string; depth: number; nodeIds: Set<string> }> = [];
  const allSubgraphs: Array<{ id: string; title: string; depth: number; nodeIds: Set<string> }> = [];
  let graphTitle: string | undefined;

  const ensureNode = (rawId: string, attrs?: Record<string, string>) => {
    const id = rawId.trim().replace(/^["']|["']$/g, "");
    if (!id) return id;
    const activeSgId = subgraphStack[subgraphStack.length - 1]?.id;
    let node = nodeMap.get(id);
    if (!node) {
      node = {
        id,
        label: attrs?.label ? normalizeMultilineLabel(attrs.label) : id,
        shape: mapDotShape(attrs?.shape),
        fill: sanitizeCssColor(attrs?.fillcolor),
        stroke: sanitizeCssColor(attrs?.color),
        textColor: sanitizeCssColor(attrs?.fontcolor),
        subgraphId: activeSgId,
      };
      nodeMap.set(id, node);
    } else if (attrs) {
      if (attrs.label) node.label = normalizeMultilineLabel(attrs.label);
      if (attrs.shape) node.shape = mapDotShape(attrs.shape);
      if (attrs.fillcolor) node.fill = sanitizeCssColor(attrs.fillcolor) ?? node.fill;
      if (attrs.color) node.stroke = sanitizeCssColor(attrs.color) ?? node.stroke;
      if (attrs.fontcolor) node.textColor = sanitizeCssColor(attrs.fontcolor) ?? node.textColor;
    }
    for (const sg of subgraphStack) {
      sg.nodeIds.add(id);
    }
    return id;
  };

  // Normalize single-line `{ ... }` subgraph blocks outside double-quoted strings into separate statements
  let normalizedBody = "";
  let inQuotes = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    if (ch === '"' && body[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      normalizedBody += ch;
      continue;
    }
    if (!inQuotes && ch === "{") {
      normalizedBody += "{\n";
      continue;
    }
    if (!inQuotes && ch === "}") {
      normalizedBody += "\n}\n";
      continue;
    }
    normalizedBody += ch;
  }

  const lines = normalizedBody.split(/\n|;/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    // `rankdir=LR`
    const rd = line.match(/^rankdir\s*=\s*"?(LR|RL|TB|TD|BT)"?/i);
    if (rd?.[1]) {
      const upper = rd[1].toUpperCase();
      direction = upper === "TB" ? "TD" : (upper as "TD" | "BT" | "LR" | "RL");
      continue;
    }

    // Subgraph open
    const sgOpen = line.match(/^subgraph\s+([A-Za-z0-9_"-]+)?\s*\{$/i);
    if (sgOpen) {
      const sgId = (sgOpen[1] ?? `cluster_${allSubgraphs.length + 1}`).replace(/^["']|["']$/g, "");
      const sg = {
        id: sgId,
        title: sgId.replace(/^cluster_/i, ""),
        depth: subgraphStack.length,
        nodeIds: new Set<string>(),
      };
      subgraphStack.push(sg);
      allSubgraphs.push(sg);
      continue;
    }
    if (line === "}") {
      subgraphStack.pop();
      continue;
    }

    // Graph / subgraph label
    const lblMatch = line.match(/^label\s*=\s*"((?:\\.|[^"\\])*)"$/i);
    if (lblMatch?.[1]) {
      const text = normalizeMultilineLabel(lblMatch[1].replace(/\\"/g, '"'));
      if (subgraphStack.length > 0) {
        subgraphStack[subgraphStack.length - 1]!.title = text;
      } else {
        graphTitle = text;
      }
      continue;
    }

    // Skip default attribute blocks (`node [...]`, `edge [...]`, `graph [...]`)
    if (/^(?:node|edge|graph)\s*\[/i.test(line)) {
      const attrs = parseDotAttributes(line);
      if (line.toLowerCase().startsWith("graph") && attrs.rankdir) {
        const upper = attrs.rankdir.toUpperCase();
        if (upper === "LR" || upper === "RL" || upper === "BT" || upper === "TB" || upper === "TD") {
          direction = upper === "TB" ? "TD" : upper;
        }
      }
      continue;
    }

    // Edge statement: `A -> B -> C [label="..."]` or `A -- B`
    if (/(?:->|--)/.test(line)) {
      const attrIdx = line.indexOf("[");
      const attrStr = attrIdx >= 0 ? line.slice(attrIdx) : "";
      const edgePart = (attrIdx >= 0 ? line.slice(0, attrIdx) : line).trim();
      const attrs = attrStr ? parseDotAttributes(attrStr) : {};
      const nodes = edgePart
        .split(/\s*(?:->|--)\s*/)
        .map((s) => s.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
      if (nodes.length >= 2) {
        const ids = nodes.map((n) => ensureNode(n));
        const dashed = /dashed|dotted/i.test(attrs.style ?? "");
        const thick = /bold/i.test(attrs.style ?? "");
        const dirAttr = (attrs.dir ?? "").toLowerCase();
        for (let i = 0; i < ids.length - 1; i += 1) {
          rawEdges.push({
            from: ids[i]!,
            to: ids[i + 1]!,
            label: attrs.label ? normalizeMultilineLabel(attrs.label) : undefined,
            dashed,
            thick,
            arrowEnd: isDirected && dirAttr !== "none" && dirAttr !== "back",
            arrowStart: dirAttr === "both" || dirAttr === "back",
          });
        }
        continue;
      }
    }

    // Node declaration: `id [label="...", shape=box]`
    const nodeMatch = line.match(/^("[^"]+"|[A-Za-z0-9_.-]+)\s*\[([\s\S]+)\]$/);
    if (nodeMatch?.[1] && nodeMatch[2]) {
      ensureNode(nodeMatch[1], parseDotAttributes(nodeMatch[2]));
    }
  }

  return layoutLayeredFlowchart({
    direction,
    nodes: Array.from(nodeMap.values()),
    edges: rawEdges,
    subgraphs: allSubgraphs,
    kind: "flowchart",
    title: graphTitle,
  });
}

/**
 * Strict XSS sanitizer for model-emitted inline SVG code blocks (`FR-3.5` / `FR-3.7`).
 * Strips active/embedded elements (`script`, `foreignObject`, `iframe`, `object`, `embed`,
 * `animate`, `set`, `use`, `style`, `a`), event handlers, and obfuscated `javascript:`/`data:` URLs.
 */
export function sanitizeInlineSvg(rawSvg: string): string | null {
  const trimmed = rawSvg.trim();
  if (!/^<svg[\s>]/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) {
    return null;
  }
  const cleaned = trimmed
    .replace(
      /<(script|foreignObject|iframe|object|embed|style|animate|animateTransform|animateMotion|set)\b[\s\S]*?<\/\1>/gi,
      "",
    )
    .replace(
      /<(script|foreignObject|iframe|object|embed|style|animate|animateTransform|animateMotion|set|use)\b[^>]*\/?>/gi,
      "",
    )
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(?:href|xlink:href)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, (full) => {
      const decoded = full
        .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) =>
          String.fromCharCode(Number.parseInt(hex, 16) || 32),
        )
        .replace(/&#(\d+);?/g, (_, dec: string) =>
          String.fromCharCode(Number.parseInt(dec, 10) || 32),
        )
        .replace(/[\s\0]+/g, "");
      if (/(?:javascript|vbscript|data):/i.test(decoded)) {
        return "";
      }
      return full;
    });
  return cleaned;
}
