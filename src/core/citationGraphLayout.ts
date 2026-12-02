/**
 * Pure TypeScript Deterministic Force-Directed & Publication-Year Timeline Layout Engine
 * for Prism's Citation & Related-Work Graph Window (Epic 18: FR-18.1 & FR-18.3).
 *
 * - Zero CDN / external dependencies — smooth at 150 nodes / 600 edges
 * - Logarithmic node radius scaling by citation count
 * - Force Cluster layout (Coulomb repulsion + edge springs + collision resolution)
 * - Timeline X-Axis layout (publication year X mapping + vertical barycenter & de-overlap)
 *
 * Zero DOM/Zotero globals — 100% unit-testable in Vitest.
 */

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
}

/**
 * Logarithmic node radius scaled by citation count (seeds slightly emphasized).
 */
export function computeGraphNodeRadius(citationCount?: number, isSeed = false): number {
  const c = typeof citationCount === "number" && Number.isFinite(citationCount)
    ? Math.max(0, citationCount)
    : 0;
  const logScale = Math.log10(1 + c); // 0 -> 0, 10 -> 1.04, 100 -> 2.0, 1000 -> 3.0, 10000 -> 4.0
  const base = 7.5 + Math.min(13.5, logScale * 3.3);
  return isSeed ? Math.max(15, Math.min(24, base + 3.5)) : Math.min(21, base);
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

/**
 * Computes either a Force-Directed Cluster layout or a Publication-Year Timeline layout.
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
  return computeForceLayout(nodes, edges, options);
}

function computeForceLayout(
  nodes: CitationGraphNode[],
  edges: CitationGraphEdge[],
  options?: {
    iterations?: number;
    previousPositions?: Map<string, PositionedGraphNode>;
  },
): GraphLayoutResult {
  const n = nodes.length;
  const arr: PositionedGraphNode[] = [];
  const indexById = new Map<string, number>();

  const seeds = nodes.filter((node) => node.isSeed);
  const seedAngleStep = seeds.length > 0 ? (Math.PI * 2) / seeds.length : 0;
  let seedIdx = 0;

  for (let i = 0; i < n; i += 1) {
    const node = nodes[i]!;
    const radius = computeGraphNodeRadius(node.citationCount, node.isSeed);
    const prev = options?.previousPositions?.get(node.id);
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
        const r = Math.min(120, 46 + seeds.length * 12);
        x = Math.cos(angle) * r;
        y = Math.sin(angle) * r;
      }
      seedIdx += 1;
    } else {
      // Directional initial ring: references left-ish, citations right-ish, related top/bottom
      const h1 = deterministicHash(node.id);
      const h2 = deterministicHash(`${node.id}:y`);
      let baseAngle = h1 * Math.PI * 2;
      if (node.relations.includes("reference") && !node.relations.includes("citation")) {
        baseAngle = Math.PI * 0.65 + h1 * Math.PI * 0.7; // left arc
      } else if (node.relations.includes("citation") && !node.relations.includes("reference")) {
        baseAngle = -Math.PI * 0.35 + h1 * Math.PI * 0.7; // right arc
      }
      const dist = 160 + h2 * Math.min(280, 120 + n * 1.4);
      x = Math.cos(baseAngle) * dist;
      y = Math.sin(baseAngle) * dist;
    }

    const pos: PositionedGraphNode = {
      id: node.id,
      x,
      y,
      vx: 0,
      vy: 0,
      radius,
      pinned: prev?.pinned,
    };
    arr.push(pos);
    indexById.set(node.id, i);
  }

  const edgePairs: Array<{ a: number; b: number; restLen: number; strength: number }> = [];
  for (const e of edges) {
    const a = indexById.get(e.source);
    const b = indexById.get(e.target);
    if (a === undefined || b === undefined || a === b) continue;
    const isDirect = e.kind === "cites" || e.kind === "cited_by";
    const restLen = isDirect ? 128 : 155;
    const strength = (isDirect ? 0.055 : 0.032) * Math.min(2.2, 0.75 + e.weight * 0.25);
    edgePairs.push({ a, b, restLen, strength });
  }

  const iterations = Math.min(220, Math.max(60, options?.iterations ?? 150));
  const repulsionK = Math.min(9500, 4200 + n * 32);

  for (let iter = 0; iter < iterations; iter += 1) {
    const alpha = Math.pow(1 - iter / iterations, 1.35) * 0.85 + 0.04;

    // 1. Pairwise Coulomb repulsion + soft collision push
    for (let i = 0; i < n; i += 1) {
      const pi = arr[i]!;
      for (let j = i + 1; j < n; j += 1) {
        const pj = arr[j]!;
        let dx = pj.x - pi.x;
        let dy = pj.y - pi.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 0.01) {
          dx = (deterministicHash(`${pi.id}:${pj.id}`) - 0.5) * 2;
          dy = (deterministicHash(`${pj.id}:${pi.id}`) - 0.5) * 2;
          distSq = dx * dx + dy * dy + 0.1;
        }
        const dist = Math.sqrt(distSq);
        const minDist = pi.radius + pj.radius + 20;

        let force = (repulsionK / distSq) * alpha;
        if (dist < minDist) {
          force += ((minDist - dist) / minDist) * 2.4 * alpha;
        }
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (!pi.pinned) {
          pi.vx -= fx;
          pi.vy -= fy;
        }
        if (!pj.pinned) {
          pj.vx += fx;
          pj.vy += fy;
        }
      }
    }

    // 2. Edge spring attraction
    for (let eIdx = 0; eIdx < edgePairs.length; eIdx += 1) {
      const ep = edgePairs[eIdx]!;
      const pa = arr[ep.a]!;
      const pb = arr[ep.b]!;
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const displacement = dist - ep.restLen;
      const force = displacement * ep.strength * alpha;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      if (!pa.pinned) {
        pa.vx += fx;
        pa.vy += fy;
      }
      if (!pb.pinned) {
        pb.vx -= fx;
        pb.vy -= fy;
      }
    }

    // 3. Gentle centering gravity (stronger on seeds) + velocity damping
    for (let i = 0; i < n; i += 1) {
      const p = arr[i]!;
      if (p.pinned) {
        p.vx = 0;
        p.vy = 0;
        continue;
      }
      const isSeed = nodes[i]!.isSeed;
      const gravity = (isSeed ? 0.035 : 0.012) * alpha;
      p.vx -= p.x * gravity;
      p.vy -= p.y * gravity;

      p.vx *= 0.82;
      p.vy *= 0.82;

      const maxStep = 28;
      const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      if (speed > maxStep) {
        p.vx = (p.vx / speed) * maxStep;
        p.vy = (p.vy / speed) * maxStep;
      }
      p.x += p.vx;
      p.y += p.vy;
    }
  }

  // Final deterministic overlap pass so no two circles ever visually collide
  for (let pass = 0; pass < 8; pass += 1) {
    for (let i = 0; i < n; i += 1) {
      const pi = arr[i]!;
      for (let j = i + 1; j < n; j += 1) {
        const pj = arr[j]!;
        const dx = pj.x - pi.x;
        const dy = pj.y - pi.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
        const minDist = pi.radius + pj.radius + 14;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.52;
          const nx = dx / dist;
          const ny = dy / dist;
          if (!pi.pinned) {
            pi.x -= nx * push;
            pi.y -= ny * push;
          }
          if (!pj.pinned) {
            pj.x += nx * push;
            pj.y += ny * push;
          }
        }
      }
    }
  }

  const positions = new Map<string, PositionedGraphNode>();
  for (const p of arr) {
    positions.set(p.id, p);
  }
  return {
    positions,
    bounds: computeBounds(positions),
  };
}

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
  const totalWidth = Math.min(1500, Math.max(760, yearSpan * 78));
  const leftX = -totalWidth / 2;

  const hasUndated = nodes.some((n) => typeof n.year !== "number");
  const undatedColumnX = hasUndated ? leftX + totalWidth + 110 : undefined;

  // Group nodes by year bucket for crisp vertical stacking & zero overlap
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

  const positions = new Map<string, PositionedGraphNode>();
  for (const [bucketKey, bucketNodes] of byBucket.entries()) {
    // Seeds centered vertically; high-citation nodes near center band
    bucketNodes.sort(
      (a, b) =>
        (b.isSeed ? 1 : 0) - (a.isSeed ? 1 : 0) ||
        (b.citationCount ?? 0) - (a.citationCount ?? 0) ||
        a.title.localeCompare(b.title),
    );
    const x =
      bucketKey === "undated"
        ? (undatedColumnX ?? leftX + totalWidth + 110)
        : yearSpan === 0
          ? 0
          : leftX + ((Number(bucketKey) - minYear) / yearSpan) * totalWidth;

    // Alternating spiral outward from Y = 0 so highest-impact papers stay near midline
    let nextTop = 0;
    let nextBottom = 0;
    bucketNodes.forEach((node, idx) => {
      const radius = computeGraphNodeRadius(node.citationCount, node.isSeed);
      let y: number;
      if (idx === 0) {
        y = 0;
        nextTop = -(radius + 26);
        nextBottom = radius + 26;
      } else if (idx % 2 === 1) {
        y = nextTop - radius;
        nextTop = y - radius - 22;
      } else {
        y = nextBottom + radius;
        nextBottom = y + radius + 22;
      }
      positions.set(node.id, { id: node.id, x, y, vx: 0, vy: 0, radius });
    });
  }

  // Mild Y-barycenter smoothing along edges while keeping X strictly locked to publication year
  const neighborsById = new Map<string, string[]>();
  for (const e of edges) {
    if (!positions.has(e.source) || !positions.has(e.target)) continue;
    let sList = neighborsById.get(e.source);
    if (!sList) {
      sList = [];
      neighborsById.set(e.source, sList);
    }
    sList.push(e.target);
    let tList = neighborsById.get(e.target);
    if (!tList) {
      tList = [];
      neighborsById.set(e.target, tList);
    }
    tList.push(e.source);
  }

  const allPos = Array.from(positions.values());
  for (let iter = 0; iter < 24; iter += 1) {
    for (const p of allPos) {
      const nbrs = neighborsById.get(p.id);
      if (nbrs && nbrs.length > 0) {
        let sumY = 0;
        for (const nid of nbrs) {
          sumY += positions.get(nid)!.y;
        }
        p.y = p.y * 0.78 + (sumY / nbrs.length) * 0.22;
      }
    }
    // Resolve vertical overlaps strictly within similar-X columns
    for (let i = 0; i < allPos.length; i += 1) {
      const pi = allPos[i]!;
      for (let j = i + 1; j < allPos.length; j += 1) {
        const pj = allPos[j]!;
        const dx = Math.abs(pi.x - pj.x);
        const minDx = pi.radius + pj.radius + 14;
        if (dx >= minDx) continue;
        const dy = pj.y - pi.y;
        const minDy = pi.radius + pj.radius + 18;
        if (Math.abs(dy) < minDy) {
          const sign = dy >= 0 ? 1 : -1;
          const push = (minDy - Math.abs(dy)) * 0.52;
          pi.y -= sign * push;
          pj.y += sign * push;
        }
      }
    }
  }

  // Build readable year axis ticks (up to ~10 evenly spaced integer years)
  const tickStep =
    yearSpan <= 10 ? 1 : yearSpan <= 25 ? 2 : yearSpan <= 50 ? 5 : 10;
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
