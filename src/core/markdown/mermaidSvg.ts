/**
 * Lightweight, offline-safe Mermaid SVG diagram renderer (flowcharts & sequence diagrams)
 * plus strict inline SVG sanitizer (FR-3.5 & FR-3.7).
 */

export interface MermaidDiagramSvg {
  kind: "flowchart" | "sequence";
  width: number;
  height: number;
  nodes?: Array<{
    id: string;
    label: string;
    shape: "rect" | "round" | "diamond" | "circle";
    x: number;
    y: number;
    w: number;
    h: number;
  }>;
  edges?: Array<{
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    label?: string;
    dashed?: boolean;
  }>;
  participants?: Array<{
    id: string;
    label: string;
    x: number;
  }>;
  messages?: Array<{
    fromX: number;
    toX: number;
    y: number;
    label: string;
    dashed?: boolean;
  }>;
}

interface ParsedNode {
  id: string;
  label: string;
  shape: "rect" | "round" | "diamond" | "circle";
}

function parseNodeToken(raw: string): ParsedNode {
  const token = raw.trim();
  const patterns: Array<{ regex: RegExp; shape: ParsedNode["shape"] }> = [
    { regex: /^([A-Za-z0-9_-]+)\s*\(\((.+)\)\)$/, shape: "circle" },
    { regex: /^([A-Za-z0-9_-]+)\s*\{(.+)\}$/, shape: "diamond" },
    { regex: /^([A-Za-z0-9_-]+)\s*\((.+)\)$/, shape: "round" },
    { regex: /^([A-Za-z0-9_-]+)\s*\[(.+)\]$/, shape: "rect" },
  ];
  for (const { regex, shape } of patterns) {
    const m = token.match(regex);
    if (m) {
      return {
        id: m[1]!,
        label: m[2]!.replace(/^["']|["']$/g, "").trim(),
        shape,
      };
    }
  }
  const cleanId = token.replace(/[^A-Za-z0-9_-]/g, "") || token;
  return { id: cleanId, label: cleanId, shape: "rect" };
}

function renderFlowchart(lines: string[], direction: "TD" | "LR"): MermaidDiagramSvg | null {
  const nodeMap = new Map<string, ParsedNode>();
  const rawEdges: Array<{ from: string; to: string; label?: string; dashed?: boolean }> = [];

  const registerNode = (parsed: ParsedNode) => {
    const existing = nodeMap.get(parsed.id);
    if (!existing || (existing.label === existing.id && parsed.label !== parsed.id)) {
      nodeMap.set(parsed.id, parsed);
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim().replace(/;$/, "");
    if (!line || line.startsWith("%%") || line.startsWith("subgraph") || line === "end" || line.startsWith("style ") || line.startsWith("classDef ")) {
      continue;
    }

    // Match single or chained edges: `A --> B`, `A -->|lbl| B --> C`, `A -- lbl --> B`, `A -.-> B`, `A ==> B`
    const edgeOpRe = /\s*(?:--\s+([^->]+?)\s*-->|(-->|-.->|==>)(?:\|([^|]+)\|)?)\s*/g;
    edgeOpRe.lastIndex = 0;
    const ops: Array<{ start: number; end: number; label?: string; dashed: boolean }> = [];
    let m: RegExpExecArray | null;
    while ((m = edgeOpRe.exec(line)) !== null) {
      const arrow = m[2] ?? "-->";
      const label = (m[1] ?? m[3] ?? "").trim() || undefined;
      ops.push({
        start: m.index,
        end: m.index + m[0].length,
        label,
        dashed: arrow === "-.->",
      });
    }
    if (ops.length > 0) {
      const segments: string[] = [];
      let prevEnd = 0;
      for (const op of ops) {
        segments.push(line.slice(prevEnd, op.start).trim());
        prevEnd = op.end;
      }
      segments.push(line.slice(prevEnd).trim());
      if (segments.every((s) => s.length > 0)) {
        const parsedNodes = segments.map((s) => parseNodeToken(s));
        for (const n of parsedNodes) registerNode(n);
        for (let i = 0; i < ops.length; i += 1) {
          rawEdges.push({
            from: parsedNodes[i]!.id,
            to: parsedNodes[i + 1]!.id,
            label: ops[i]!.label,
            dashed: ops[i]!.dashed,
          });
        }
        continue;
      }
    }

    // Standalone node declaration
    if (/^[A-Za-z0-9_-]+\s*[[({]/.test(line)) {
      registerNode(parseNodeToken(line));
    }
  }

  if (nodeMap.size === 0) {
    return null;
  }

  // Assign topological layers via BFS
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const id of nodeMap.keys()) {
    inDegree.set(id, 0);
    adj.set(id, []);
  }
  for (const e of rawEdges) {
    adj.get(e.from)?.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  const layer = new Map<string, number>();
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) {
      layer.set(id, 0);
      queue.push(id);
    }
  }
  if (queue.length === 0) {
    const first = Array.from(nodeMap.keys())[0]!;
    layer.set(first, 0);
    queue.push(first);
  }

  let head = 0;
  while (head < queue.length) {
    const u = queue[head++]!;
    const uLayer = layer.get(u) ?? 0;
    for (const v of adj.get(u) ?? []) {
      if (!layer.has(v)) {
        layer.set(v, uLayer + 1);
        queue.push(v);
      }
    }
  }
  for (const id of nodeMap.keys()) {
    if (!layer.has(id)) layer.set(id, 0);
  }

  const byLayer = new Map<number, ParsedNode[]>();
  for (const node of nodeMap.values()) {
    const l = layer.get(node.id) ?? 0;
    const arr = byLayer.get(l) ?? [];
    arr.push(node);
    byLayer.set(l, arr);
  }

  const sortedLayers = Array.from(byLayer.keys()).sort((a, b) => a - b);
  const positioned = new Map<
    string,
    { id: string; label: string; shape: ParsedNode["shape"]; x: number; y: number; w: number; h: number }
  >();

  const pad = 20;
  const hGap = 24;
  const vGap = 42;
  let maxX = 0;
  let maxY = 0;

  if (direction === "TD") {
    let curY = pad;
    for (const l of sortedLayers) {
      const items = byLayer.get(l) ?? [];
      let curX = pad;
      let rowHeight = 36;
      for (const item of items) {
        const w = Math.max(82, Math.min(180, item.label.length * 7.2 + 24));
        const h = item.shape === "diamond" ? 44 : 36;
        rowHeight = Math.max(rowHeight, h);
        positioned.set(item.id, { ...item, x: curX, y: curY, w, h });
        curX += w + hGap;
        maxX = Math.max(maxX, curX - hGap + pad);
      }
      curY += rowHeight + vGap;
      maxY = Math.max(maxY, curY - vGap + pad);
    }
  } else {
    let curX = pad;
    for (const l of sortedLayers) {
      const items = byLayer.get(l) ?? [];
      let curY = pad;
      let colWidth = 96;
      for (const item of items) {
        const w = Math.max(82, Math.min(165, item.label.length * 7.0 + 22));
        const h = item.shape === "diamond" ? 44 : 36;
        colWidth = Math.max(colWidth, w);
        positioned.set(item.id, { ...item, x: curX, y: curY, w, h });
        curY += h + 26;
        maxY = Math.max(maxY, curY - 26 + pad);
      }
      curX += colWidth + 46;
      maxX = Math.max(maxX, curX - 46 + pad);
    }
  }

  const edges = rawEdges
    .map((e) => {
      const a = positioned.get(e.from);
      const b = positioned.get(e.to);
      if (!a || !b) return null;
      if (direction === "TD") {
        return {
          fromX: a.x + a.w / 2,
          fromY: a.y + a.h,
          toX: b.x + b.w / 2,
          toY: b.y,
          label: e.label,
          dashed: e.dashed,
        };
      }
      return {
        fromX: a.x + a.w,
        fromY: a.y + a.h / 2,
        toX: b.x,
        toY: b.y + b.h / 2,
        label: e.label,
        dashed: e.dashed,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  return {
    kind: "flowchart",
    width: Math.max(220, Math.ceil(maxX)),
    height: Math.max(100, Math.ceil(maxY)),
    nodes: Array.from(positioned.values()),
    edges,
  };
}

function renderSequenceDiagram(lines: string[]): MermaidDiagramSvg | null {
  const participantMap = new Map<string, string>();
  const rawMsgs: Array<{ from: string; to: string; label: string; dashed: boolean }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%")) continue;
    const pMatch = line.match(/^(?:participant|actor)\s+([A-Za-z0-9_-]+)(?:\s+as\s+(.+))?$/);
    if (pMatch) {
      participantMap.set(pMatch[1]!, (pMatch[2] ?? pMatch[1]!).trim());
      continue;
    }
    const mMatch = line.match(
      /^([A-Za-z0-9_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?)\s*(-->>|->>|-->|->)\s*([A-Za-z0-9_](?:[A-Za-z0-9_-]*[A-Za-z0-9_])?)\s*:\s*(.+)$/,
    );
    if (mMatch) {
      const from = mMatch[1]!;
      const to = mMatch[3]!;
      if (!participantMap.has(from)) participantMap.set(from, from);
      if (!participantMap.has(to)) participantMap.set(to, to);
      rawMsgs.push({
        from,
        to,
        label: mMatch[4]!.trim(),
        dashed: mMatch[2]!.startsWith("--"),
      });
    }
  }

  if (participantMap.size === 0 || rawMsgs.length === 0) {
    return null;
  }

  const colGap = 126;
  const participants = Array.from(participantMap.entries()).map(([id, label], idx) => ({
    id,
    label,
    x: 64 + idx * colGap,
  }));
  const xById = new Map(participants.map((p) => [p.id, p.x]));

  const messages = rawMsgs.map((m, idx) => ({
    fromX: xById.get(m.from) ?? 64,
    toX: xById.get(m.to) ?? 190,
    y: 66 + idx * 36,
    label: m.label,
    dashed: m.dashed,
  }));

  return {
    kind: "sequence",
    width: Math.max(240, 128 + (participants.length - 1) * colGap),
    height: 82 + messages.length * 36,
    participants,
    messages,
  };
}

/**
 * Parses supported Mermaid diagram definitions (`flowchart`, `graph`, `sequenceDiagram`)
 * into a declarative SVG layout model. Returns `null` for unsupported syntax so the UI
 * falls back gracefully to highlighted source view.
 */
export function parseMermaidDiagram(source: string): MermaidDiagramSvg | null {
  const lines = source
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;

  const header = lines[0]!;
  if (/^(?:flowchart|graph)\s+(?:LR|RL)/i.test(header)) {
    return renderFlowchart(lines.slice(1), "LR");
  }
  if (/^(?:flowchart|graph)\b/i.test(header)) {
    return renderFlowchart(lines.slice(1), "TD");
  }
  if (/^sequenceDiagram\b/i.test(header)) {
    return renderSequenceDiagram(lines.slice(1));
  }
  return null;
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
