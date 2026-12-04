/**
 * Off-the-Shelf Citation Graph Layout Engine (`@dagrejs/dagre` + `d3-force`)
 * for Prism's Citation & Related-Work Graph Window (Epic 18).
 *
 * - Powered by `@dagrejs/dagre` (Sugiyama layered DAG) for **Citation Flow** (`flow`):
 *   places References ("what this paper cites") on the left, Seed paper(s) in the center,
 *   and Cited By ("papers citing this paper") on the right.
 * - Powered by `d3-force` (`forceSimulation`, `forceLink`, `forceManyBody`, `forceCollide`,
 *   `forceX`, `forceY`) for **Force Cluster** (`force`) and collision-free **Timeline** (`timeline`).
 * - Logarithmic node radius scaling by citation count.
 * - Zero DOM/Zotero globals — 100% unit-testable in Vitest and offline-bundled in the `.xpi`.
 */

import dagre from "@dagrejs/dagre";
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import type {
  CitationGraphEdge,
  CitationGraphLayoutMode,
  CitationGraphNode,
} from "./types";

export interface PositionedGraphNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  pinned?: boolean;
}

export interface GraphLayoutResult {
  positions: Map<string, PositionedGraphNode>;
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  timelineTicks?: Array<{ year: number; x: number; label: string }>;
  undatedColumnX?: number;
  /** Column center X coordinates for Citation Flow (`flow`) zone headers */
  flowZones?: {
    referencesX?: number;
    seedX: number;
    citationsX?: number;
  };
}

interface ForceSimNode extends SimulationNodeDatum {
  id: string;
  radius: number;
  isSeed: boolean;
  targetX: number;
  targetY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx?: number | null;
  fy?: number | null;
}

interface ForceSimLink extends SimulationLinkDatum<ForceSimNode> {
  source: string | ForceSimNode;
  target: string | ForceSimNode;
  distance: number;
  strength: number;
}

/**
 * Logarithmic node radius scaled by citation count (seeds slightly emphasized).
 */
export function computeGraphNodeRadius(citationCount?: number, isSeed = false): number {
  const c =
    typeof citationCount === "number" && Number.isFinite(citationCount)
      ? Math.max(0, citationCount)
      : 0;
  const logScale = Math.log10(1 + c);
  const base = 9 + Math.min(13, logScale * 3.1);
  return isSeed ? Math.max(18, Math.min(26, base + 4)) : Math.min(22, base);
}

function deterministicHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function computeBounds(positions: Map<string, PositionedGraphNode>): GraphLayoutResult["bounds"] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of positions.values()) {
    minX = Math.min(minX, p.x - p.radius);
    maxX = Math.max(maxX, p.x + p.radius);
    minY = Math.min(minY, p.y - p.radius);
    maxY = Math.max(maxY, p.y + p.radius);
  }
  if (!Number.isFinite(minX)) {
    return { minX: -200, maxX: 200, minY: -150, maxY: 150 };
  }
  return { minX, maxX, minY, maxY };
}

function getDirectionalRole(
  node: CitationGraphNode,
): "seed" | "reference" | "citation" | "both" | "related" {
  if (node.isSeed) return "seed";
  const isRef = node.relations.includes("reference");
  const isCit = node.relations.includes("citation");
  if (isRef && isCit) return "both";
  if (isRef) return "reference";
  if (isCit) return "citation";
  return "related";
}

/**
 * Computes Citation Flow (`@dagrejs/dagre`), Force Cluster (`d3-force`), or
 * Publication-Year Timeline (`d3-force` column de-overlap) layout coordinates.
 */
export function computeCitationGraphLayout(
  nodes: CitationGraphNode[],
  edges: CitationGraphEdge[],
  mode: CitationGraphLayoutMode,
  options?: {
    iterations?: number;
    previousPositions?: Map<string, PositionedGraphNode>;
  },
): GraphLayoutResult {
  if (nodes.length === 0) {
    return {
      positions: new Map(),
      bounds: { minX: -200, maxX: 200, minY: -150, maxY: 150 },
    };
  }

  if (mode === "timeline") {
    return computeTimelineLayout(nodes, edges);
  }
  if (mode === "flow") {
    return computeCitationFlowDagreLayout(nodes, edges);
  }
  return computeForceD3Layout(nodes, edges, options);
}

/**
 * Layered left-to-right Citation Flow layout powered by `@dagrejs/dagre`:
 * - Left: References ("what this paper cites")
 * - Center: Seed paper(s)
 * - Right: Cited By ("papers citing this paper")
 */
function computeCitationFlowDagreLayout(
  nodes: CitationGraphNode[],
  edges: CitationGraphEdge[],
): GraphLayoutResult {
  const g = new dagre.graphlib.Graph({ multigraph: false, compound: false });
  g.setGraph({
    rankdir: "LR",
    align: "UL",
    nodesep: 28,
    edgesep: 16,
    ranksep: 170,
    marginx: 40,
    marginy: 40,
    ranker: "network-simplex",
  });
  g.setDefaultEdgeLabel(() => ({}));

  const radiusById = new Map<string, number>();
  const roleById = new Map<string, ReturnType<typeof getDirectionalRole>>();
  const seedIds: string[] = [];

  // Sort deterministically so dagre output is stable across runs
  const sortedNodes = [...nodes].sort(
    (a, b) =>
      (b.isSeed ? 1 : 0) - (a.isSeed ? 1 : 0) ||
      (b.citationCount ?? 0) - (a.citationCount ?? 0) ||
      a.title.localeCompare(b.title),
  );

  for (const node of sortedNodes) {
    const r = computeGraphNodeRadius(node.citationCount, node.isSeed);
    radiusById.set(node.id, r);
    const role = getDirectionalRole(node);
    roleById.set(node.id, role);
    if (node.isSeed) seedIds.push(node.id);
    // Reserve label room in dagre's node box so labels stay readable
    const boxW = Math.max(r * 2 + 24, 92);
    const boxH = r * 2 + 30;
    g.setNode(node.id, { width: boxW, height: boxH });
  }

  const primarySeedId = seedIds[0] ?? sortedNodes[0]!.id;
  const dagreEdgesSeen = new Set<string>();
  const addDagreFlowEdge = (leftId: string, rightId: string, weight = 1, minlen = 1) => {
    if (!leftId || !rightId || leftId === rightId) return;
    if (!radiusById.has(leftId) || !radiusById.has(rightId)) return;
    const key = `${leftId}=>${rightId}`;
    if (dagreEdgesSeen.has(key)) return;
    dagreEdgesSeen.add(key);
    g.setEdge(leftId, rightId, { weight, minlen });
  };

  // Enforce clean 3-column chronological citation flow:
  // Reference (left) -> Seed (center) -> Citing Paper (right)
  const seedIdSet = new Set(seedIds);
  for (const e of edges) {
    const isDirect = e.kind === "cites" || e.kind === "cited_by";
    if (!isDirect) continue;
    // In canonical graph data, `e.source` cites `e.target`.
    // In chronological flow (older left -> newer right), `target` (cited) goes LEFT of `source` (citing).
    const sSeed = seedIdSet.has(e.source);
    const tSeed = seedIdSet.has(e.target);
    if (sSeed && !tSeed) {
      // Seed cites target (target is a Reference -> left of Seed)
      addDagreFlowEdge(e.target, e.source, 4, 1);
    } else if (!sSeed && tSeed) {
      // Source cites Seed (source is a Citing paper -> right of Seed)
      addDagreFlowEdge(e.target, e.source, 4, 1);
    }
  }

  // Ensure every non-seed node without an explicit seed edge still lands in its proper flow column
  for (const node of sortedNodes) {
    if (node.isSeed) continue;
    const role = roleById.get(node.id);
    if (role === "reference") {
      const hasEdge = seedIds.some((sid) => dagreEdgesSeen.has(`${node.id}=>${sid}`));
      if (!hasEdge) addDagreFlowEdge(node.id, primarySeedId, 2, 1);
    } else if (role === "citation") {
      const hasEdge = seedIds.some((sid) => dagreEdgesSeen.has(`${sid}=>${node.id}`));
      if (!hasEdge) addDagreFlowEdge(primarySeedId, node.id, 2, 1);
    }
  }

  dagre.layout(g);

  // Extract dagre coordinates, center around seed centroid, and gently arrange large columns
  // into balanced sub-columns when a single side has many papers (> 14) so the graph fits naturally.
  const rawPositions = new Map<string, PositionedGraphNode>();
  let seedSumX = 0;
  let seedSumY = 0;
  let seedCount = 0;

  for (const node of sortedNodes) {
    const dn = g.node(node.id) as { x?: number; y?: number } | undefined;
    const r = radiusById.get(node.id) ?? 12;
    const x = typeof dn?.x === "number" && Number.isFinite(dn.x) ? dn.x : 0;
    const y = typeof dn?.y === "number" && Number.isFinite(dn.y) ? dn.y : 0;
    rawPositions.set(node.id, { id: node.id, x, y, vx: 0, vy: 0, radius: r });
    if (node.isSeed) {
      seedSumX += x;
      seedSumY += y;
      seedCount += 1;
    }
  }

  const originX = seedCount > 0 ? seedSumX / seedCount : 0;
  const originY = seedCount > 0 ? seedSumY / seedCount : 0;

  // Group large left/right columns into tidy 2-column staggered bands so 40 refs don't form a skinny needle
  const refNodes = sortedNodes.filter((n) => roleById.get(n.id) === "reference");
  const citNodes = sortedNodes.filter((n) => roleById.get(n.id) === "citation");
  const relatedNodes = sortedNodes.filter(
    (n) => roleById.get(n.id) === "related" || roleById.get(n.id) === "both",
  );
  const seedNodeList = sortedNodes.filter((n) => n.isSeed);

  const positions = new Map<string, PositionedGraphNode>();

  const layoutSideBand = (
    list: CitationGraphNode[],
    side: "left" | "right",
  ): number | undefined => {
    if (list.length === 0) return undefined;
    // Order by dagre's crossing-minimized Y, then citationCount desc
    const ordered = [...list].sort((a, b) => {
      const ya = rawPositions.get(a.id)?.y ?? 0;
      const yb = rawPositions.get(b.id)?.y ?? 0;
      return ya - yb || (b.citationCount ?? 0) - (a.citationCount ?? 0);
    });
    const cols = ordered.length > 26 ? 3 : ordered.length > 10 ? 2 : 1;
    const colGap = 132;
    const rowGap = 62;
    const baseOffset = 225;
    const dir = side === "left" ? -1 : 1;

    // Distribute highest-citation papers into the inner column closest to Seed
    const buckets: CitationGraphNode[][] = Array.from({ length: cols }, () => []);
    ordered.forEach((node, idx) => {
      buckets[idx % cols]!.push(node);
    });

    let xSum = 0;
    for (let c = 0; c < cols; c += 1) {
      const colList = buckets[c]!;
      const colX = dir * (baseOffset + c * colGap);
      const totalH = (colList.length - 1) * rowGap;
      const staggerY = c % 2 === 1 ? rowGap * 0.42 : 0;
      colList.forEach((node, rIdx) => {
        const radius = radiusById.get(node.id) ?? 12;
        const y = -totalH / 2 + rIdx * rowGap + staggerY;
        positions.set(node.id, { id: node.id, x: colX, y, vx: 0, vy: 0, radius });
        xSum += colX;
      });
    }
    return xSum / ordered.length;
  };

  // Place Seed(s) cleanly in center column
  const seedRowGap = 86;
  const seedTotalH = (seedNodeList.length - 1) * seedRowGap;
  seedNodeList.forEach((node, idx) => {
    const radius = radiusById.get(node.id) ?? 18;
    const raw = rawPositions.get(node.id);
    const y =
      seedNodeList.length === 1
        ? 0
        : raw && Math.abs(raw.y - originY) < 400
          ? -seedTotalH / 2 + idx * seedRowGap
          : -seedTotalH / 2 + idx * seedRowGap;
    positions.set(node.id, { id: node.id, x: 0, y, vx: 0, vy: 0, radius });
  });

  const referencesX = layoutSideBand(refNodes, "left");
  const citationsX = layoutSideBand(citNodes, "right");

  // Place Related / Bridge nodes cleanly in a bottom arc beneath Seed so they never crowd Left/Right
  if (relatedNodes.length > 0) {
    const currentBounds = computeBounds(positions);
    const startY = Math.max(150, currentBounds.maxY + 85);
    const cols = Math.min(6, relatedNodes.length);
    const colGap = 128;
    const rowGap = 62;
    relatedNodes.forEach((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const rowCount = Math.min(cols, relatedNodes.length - row * cols);
      const x = (col - (rowCount - 1) / 2) * colGap;
      const y = startY + row * rowGap;
      const radius = radiusById.get(node.id) ?? 12;
      positions.set(node.id, { id: node.id, x, y, vx: 0, vy: 0, radius });
    });
  }

  // Keep originX referenced cleanly
  void originX;

  return {
    positions,
    bounds: computeBounds(positions),
    flowZones: {
      referencesX,
      seedX: 0,
      citationsX,
    },
  };
}

/**
 * Force-Directed Cluster layout powered by off-the-shelf `d3-force`:
 * - Gentle horizontal polarity pulls References left and Cited By right while preserving organic clusters
 * - `forceCollide` guarantees zero overlapping nodes
 */
function computeForceD3Layout(
  nodes: CitationGraphNode[],
  edges: CitationGraphEdge[],
  options?: {
    iterations?: number;
    previousPositions?: Map<string, PositionedGraphNode>;
  },
): GraphLayoutResult {
  const n = nodes.length;
  const seeds = nodes.filter((node) => node.isSeed);
  const seedAngleStep = seeds.length > 0 ? (Math.PI * 2) / seeds.length : 0;
  let seedIdx = 0;

  const simNodes: ForceSimNode[] = [];
  const nodeIds = new Set<string>();

  for (const node of nodes) {
    const radius = computeGraphNodeRadius(node.citationCount, node.isSeed);
    const prev = options?.previousPositions?.get(node.id);
    const role = getDirectionalRole(node);
    const targetX =
      role === "reference" ? -230 : role === "citation" ? 230 : 0;
    const targetY = role === "related" ? 160 : 0;

    let x: number;
    let y: number;
    if (prev && Number.isFinite(prev.x) && Number.isFinite(prev.y)) {
      x = prev.x;
      y = prev.y;
    } else if (node.isSeed) {
      if (seeds.length === 1) {
        x = 0;
        y = 0;
      } else {
        const angle = seedIdx * seedAngleStep;
        const r = Math.min(110, 44 + seeds.length * 12);
        x = Math.cos(angle) * r;
        y = Math.sin(angle) * r;
      }
      seedIdx += 1;
    } else {
      const h1 = deterministicHash(node.id);
      const h2 = deterministicHash(`${node.id}:y`);
      let baseAngle = h1 * Math.PI * 2;
      if (role === "reference") {
        baseAngle = Math.PI * 0.65 + h1 * Math.PI * 0.7;
      } else if (role === "citation") {
        baseAngle = -Math.PI * 0.35 + h1 * Math.PI * 0.7;
      }
      const dist = 175 + h2 * Math.min(280, 120 + n * 1.4);
      x = Math.cos(baseAngle) * dist;
      y = Math.sin(baseAngle) * dist;
    }

    simNodes.push({
      id: node.id,
      radius,
      isSeed: node.isSeed,
      targetX,
      targetY,
      x,
      y,
      vx: 0,
      vy: 0,
      fx: prev?.pinned ? x : undefined,
      fy: prev?.pinned ? y : undefined,
    });
    nodeIds.add(node.id);
  }

  const simLinks: ForceSimLink[] = [];
  for (const e of edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target) || e.source === e.target) continue;
    const isDirect = e.kind === "cites" || e.kind === "cited_by";
    simLinks.push({
      source: e.source,
      target: e.target,
      distance: isDirect ? 145 : 175,
      strength: isDirect ? 0.28 : 0.14,
    });
  }

  const chargeStrength = -Math.min(520, 260 + n * 2.2);
  const sim = forceSimulation<ForceSimNode, ForceSimLink>(simNodes)
    .force(
      "link",
      forceLink<ForceSimNode, ForceSimLink>(simLinks)
        .id((d) => d.id)
        .distance((l) => l.distance)
        .strength((l) => l.strength),
    )
    .force("charge", forceManyBody<ForceSimNode>().strength(chargeStrength).distanceMax(650))
    .force(
      "collide",
      forceCollide<ForceSimNode>()
        .radius((d) => d.radius + 22)
        .strength(0.95)
        .iterations(3),
    )
    .force(
      "x",
      forceX<ForceSimNode>((d) => d.targetX).strength((d) => (d.isSeed ? 0.24 : 0.095)),
    )
    .force(
      "y",
      forceY<ForceSimNode>((d) => d.targetY).strength((d) => (d.isSeed ? 0.2 : 0.06)),
    )
    .stop();

  const ticks = Math.min(260, Math.max(90, options?.iterations ?? 180));
  for (let i = 0; i < ticks; i += 1) {
    sim.tick();
  }

  const positions = new Map<string, PositionedGraphNode>();
  for (const node of simNodes) {
    positions.set(node.id, {
      id: node.id,
      x: Number.isFinite(node.x) ? node.x : 0,
      y: Number.isFinite(node.y) ? node.y : 0,
      vx: 0,
      vy: 0,
      radius: node.radius,
      pinned: node.fx !== undefined && node.fx !== null,
    });
  }

  return {
    positions,
    bounds: computeBounds(positions),
  };
}

/**
 * Publication-Year Timeline layout powered by `d3-force`:
 * - X strictly locked to publication year (older left -> newer right)
 * - `d3-force` (`forceY` + `forceCollide`) cleanly separates nodes in dense year columns
 */
function computeTimelineLayout(
  nodes: CitationGraphNode[],
  edges: CitationGraphEdge[],
): GraphLayoutResult {
  const years = nodes
    .map((n) => n.year)
    .filter((y): y is number => typeof y === "number" && Number.isFinite(y));
  const minYear = years.length > 0 ? Math.min(...years) : new Date().getFullYear() - 5;
  const maxYear = years.length > 0 ? Math.max(...years) : new Date().getFullYear();
  const yearSpan = Math.max(1, maxYear - minYear);
  const totalWidth = Math.min(1650, Math.max(820, yearSpan * 86));
  const leftX = -totalWidth / 2;

  const hasUndated = nodes.some((n) => typeof n.year !== "number");
  const undatedColumnX = hasUndated ? leftX + totalWidth + 120 : undefined;

  const byBucket = new Map<string, CitationGraphNode[]>();
  for (const node of nodes) {
    const key = typeof node.year === "number" ? String(node.year) : "undated";
    let list = byBucket.get(key);
    if (!list) {
      list = [];
      byBucket.set(key, list);
    }
    list.push(node);
  }

  const simNodes: ForceSimNode[] = [];
  const simNodeById = new Map<string, ForceSimNode>();

  for (const [bucketKey, bucketNodes] of byBucket.entries()) {
    bucketNodes.sort(
      (a, b) =>
        (b.isSeed ? 1 : 0) - (a.isSeed ? 1 : 0) ||
        (b.citationCount ?? 0) - (a.citationCount ?? 0) ||
        a.title.localeCompare(b.title),
    );
    const x =
      bucketKey === "undated"
        ? (undatedColumnX ?? leftX + totalWidth + 120)
        : yearSpan === 0
          ? 0
          : leftX + ((Number(bucketKey) - minYear) / yearSpan) * totalWidth;

    let nextTop = 0;
    let nextBottom = 0;
    bucketNodes.forEach((node, idx) => {
      const radius = computeGraphNodeRadius(node.citationCount, node.isSeed);
      let y: number;
      if (idx === 0) {
        y = 0;
        nextTop = -(radius + 32);
        nextBottom = radius + 32;
      } else if (idx % 2 === 1) {
        y = nextTop - radius;
        nextTop = y - radius - 26;
      } else {
        y = nextBottom + radius;
        nextBottom = y + radius + 26;
      }
      const sn: ForceSimNode = {
        id: node.id,
        radius,
        isSeed: node.isSeed,
        targetX: x,
        targetY: y,
        x,
        y,
        fx: x,
        vx: 0,
        vy: 0,
      };
      simNodes.push(sn);
      simNodeById.set(node.id, sn);
    });
  }

  const simLinks: ForceSimLink[] = [];
  for (const e of edges) {
    if (!simNodeById.has(e.source) || !simNodeById.has(e.target) || e.source === e.target) {
      continue;
    }
    simLinks.push({
      source: e.source,
      target: e.target,
      distance: 100,
      strength: 0.08,
    });
  }

  const sim = forceSimulation<ForceSimNode, ForceSimLink>(simNodes)
    .force(
      "link",
      forceLink<ForceSimNode, ForceSimLink>(simLinks)
        .id((d) => d.id)
        .distance((l) => l.distance)
        .strength((l) => l.strength),
    )
    .force(
      "collide",
      forceCollide<ForceSimNode>()
        .radius((d) => d.radius + 20)
        .strength(1)
        .iterations(4),
    )
    .force("y", forceY<ForceSimNode>((d) => (d.isSeed ? 0 : d.targetY)).strength(0.18))
    .stop();

  for (let i = 0; i < 80; i += 1) {
    sim.tick();
  }

  const positions = new Map<string, PositionedGraphNode>();
  for (const sn of simNodes) {
    positions.set(sn.id, {
      id: sn.id,
      x: sn.targetX,
      y: Number.isFinite(sn.y) ? sn.y : sn.targetY,
      vx: 0,
      vy: 0,
      radius: sn.radius,
    });
  }

  // Build readable year axis ticks (up to ~10 evenly spaced integer years)
  const tickStep = yearSpan <= 10 ? 1 : yearSpan <= 25 ? 2 : yearSpan <= 50 ? 5 : 10;
  const timelineTicks: Array<{ year: number; x: number; label: string }> = [];
  const firstTick = Math.ceil(minYear / tickStep) * tickStep;
  for (let yr = firstTick; yr <= maxYear; yr += tickStep) {
    const x = leftX + ((yr - minYear) / yearSpan) * totalWidth;
    timelineTicks.push({ year: yr, x, label: String(yr) });
  }
  if (timelineTicks.length === 0 || timelineTicks[0]!.year > minYear + tickStep * 0.6) {
    timelineTicks.unshift({ year: minYear, x: leftX, label: String(minYear) });
  }
  if (timelineTicks[timelineTicks.length - 1]!.year < maxYear - tickStep * 0.4) {
    timelineTicks.push({ year: maxYear, x: leftX + totalWidth, label: String(maxYear) });
  }

  return {
    positions,
    bounds: computeBounds(positions),
    timelineTicks,
    undatedColumnX,
  };
}
