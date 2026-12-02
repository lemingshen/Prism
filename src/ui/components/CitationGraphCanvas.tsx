/**
 * Offline-bundled HiDPI Canvas Force-Directed & Timeline Citation Graph Renderer
 * (Epic 18: FR-18.1 & FR-18.3).
 *
 * - Smooth 60fps interaction at 150 nodes / 600 edges with zero external CDN dependencies
 * - Native Zotero Light & Dark theme token aware
 * - Stable full-graph layout across interactive filters (filtering never scrambles nodes)
 * - 360ms cubic ease-out node morph animation when toggling Force ↔ Timeline
 * - 240ms smooth camera tween for Fit View, Zoom buttons, and Neighbor Focus
 * - Directional color-coded 1-hop ego-network highlight, collision-free pill labels,
 *   double-click open/import, Shift+Click multi-select, and Shift+Drag / Lasso selection
 */

import type { JSX, RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  computeCitationGraphLayout,
  type GraphLayoutResult,
  type PositionedGraphNode,
} from "../../core/citationGraphLayout";
import type {
  CitationGraphEdge,
  CitationGraphLayoutMode,
  CitationGraphNode,
} from "../../core/types";
import { useI18n } from "../i18nContext";

export interface CitationGraphCanvasHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fitToView: (animated?: boolean) => void;
  focusNode: (nodeId: string) => void;
}

interface CitationGraphCanvasProps {
  /** Full canonical graph nodes & edges (keeps layout coordinates stable while filtering) */
  allNodes: CitationGraphNode[];
  allEdges: CitationGraphEdge[];
  /** Currently visible filtered nodes & edges */
  nodes: CitationGraphNode[];
  edges: CitationGraphEdge[];
  layoutMode: CitationGraphLayoutMode;
  activeNodeId: string | null;
  selectedNodeIds: Set<string>;
  lassoMode: boolean;
  themeKey: string;
  controlRef?: RefObject<CitationGraphCanvasHandle | null>;
  onSelectNode: (nodeId: string | null, additive: boolean) => void;
  onSelectNodeSet: (nodeIds: string[], additive: boolean) => void;
  onDoubleClickNode?: (node: CitationGraphNode) => void;
  onZoomChange?: (zoomPercent: number) => void;
}

interface CanvasPalette {
  isDark: boolean;
  bg: string;
  axisBarBg: string;
  axisBand: string;
  gridDot: string;
  axisLine: string;
  axisText: string;
  axisPillBg: string;
  seedFill: string;
  seedFillLight: string;
  seedHaloOuter: string;
  seedHaloInner: string;
  inLibFill: string;
  inLibFillLight: string;
  inLibRing: string;
  missingFill: string;
  missingStroke: string;
  selectedRing: string;
  selectedHalo: string;
  edgeCite: string;
  edgeRelated: string;
  edgeFocusCites: string;
  edgeFocusCitedBy: string;
  edgeFocusRelated: string;
  labelText: string;
  labelBg: string;
  labelBorder: string;
  lassoFill: string;
  lassoStroke: string;
}

interface CameraState {
  tx: number;
  ty: number;
  scale: number;
}

function easeOutCubic(t: number): number {
  const inv = 1 - Math.max(0, Math.min(1, t));
  return 1 - inv * inv * inv;
}

function readCanvasPalette(): CanvasPalette {
  const root = document.documentElement;
  const schemeAttr = root.dataset.colorScheme;
  const isDark =
    schemeAttr === "dark" ||
    (!schemeAttr && window.matchMedia?.("(prefers-color-scheme: dark)")?.matches === true);
  const cs = window.getComputedStyle(root);
  const accent = cs?.getPropertyValue("--prism-accent").trim() || (isDark ? "#60a5fa" : "#4072e5");
  const paneBg = cs?.getPropertyValue("--prism-pane-bg").trim();
  const text = cs?.getPropertyValue("--prism-text").trim() || (isDark ? "#eef2f7" : "#111827");

  return isDark
    ? {
        isDark: true,
        bg: paneBg && paneBg !== "transparent" ? "#191b20" : "#191b20",
        axisBarBg: "rgba(25, 27, 32, 0.88)",
        axisBand: "rgba(255, 255, 255, 0.022)",
        gridDot: "rgba(148, 163, 184, 0.14)",
        axisLine: "rgba(148, 163, 184, 0.18)",
        axisText: "rgba(203, 213, 225, 0.86)",
        axisPillBg: "rgba(38, 42, 52, 0.92)",
        seedFill: accent,
        seedFillLight: "#7cb3ff",
        seedHaloOuter: "rgba(96, 165, 250, 0.16)",
        seedHaloInner: "rgba(96, 165, 250, 0.34)",
        inLibFill: "#10b981",
        inLibFillLight: "#34d399",
        inLibRing: "rgba(52, 211, 153, 0.24)",
        missingFill: "rgba(100, 116, 139, 0.56)",
        missingStroke: "rgba(148, 163, 184, 0.78)",
        selectedRing: "#f59e0b",
        selectedHalo: "rgba(245, 158, 11, 0.26)",
        edgeCite: "rgba(148, 163, 184, 0.28)",
        edgeRelated: "rgba(167, 139, 250, 0.24)",
        edgeFocusCites: "#60a5fa",
        edgeFocusCitedBy: "#fbbf24",
        edgeFocusRelated: "#a78bfa",
        labelText: text,
        labelBg: "rgba(22, 25, 32, 0.9)",
        labelBorder: "rgba(255, 255, 255, 0.12)",
        lassoFill: "rgba(96, 165, 250, 0.14)",
        lassoStroke: "rgba(96, 165, 250, 0.88)",
      }
    : {
        isDark: false,
        bg: "#f6f8fb",
        axisBarBg: "rgba(246, 248, 251, 0.92)",
        axisBand: "rgba(15, 23, 42, 0.022)",
        gridDot: "rgba(100, 116, 139, 0.18)",
        axisLine: "rgba(100, 116, 139, 0.2)",
        axisText: "rgba(51, 65, 85, 0.88)",
        axisPillBg: "rgba(255, 255, 255, 0.94)",
        seedFill: accent,
        seedFillLight: "#6f9bff",
        seedHaloOuter: "rgba(64, 114, 229, 0.11)",
        seedHaloInner: "rgba(64, 114, 229, 0.25)",
        inLibFill: "#059669",
        inLibFillLight: "#10b981",
        inLibRing: "rgba(16, 185, 129, 0.22)",
        missingFill: "rgba(148, 163, 184, 0.34)",
        missingStroke: "rgba(71, 85, 105, 0.68)",
        selectedRing: "#d97706",
        selectedHalo: "rgba(217, 119, 6, 0.22)",
        edgeCite: "rgba(100, 116, 139, 0.28)",
        edgeRelated: "rgba(99, 102, 241, 0.24)",
        edgeFocusCites: "#2563eb",
        edgeFocusCitedBy: "#d97706",
        edgeFocusRelated: "#7c3aed",
        labelText: text,
        labelBg: "rgba(255, 255, 255, 0.92)",
        labelBorder: "rgba(15, 23, 42, 0.1)",
        lassoFill: "rgba(64, 114, 229, 0.11)",
        lassoStroke: "rgba(64, 114, 229, 0.84)",
      };
}

function formatNodeShortLabel(node: CitationGraphNode): string {
  const firstAuthor = node.authors[0]?.trim() ?? "";
  let surname = "";
  if (firstAuthor) {
    if (firstAuthor.includes(",")) {
      surname = firstAuthor.split(",")[0]!.trim();
    } else {
      const parts = firstAuthor.split(/\s+/);
      surname = parts[parts.length - 1] ?? "";
    }
  }
  const yearStr = node.year ? String(node.year) : "";
  if (surname && yearStr) return `${surname} ${yearStr}`;
  if (surname) return surname;
  const cleanTitle = node.title.trim();
  return cleanTitle.length > 20 ? `${cleanTitle.slice(0, 19)}…` : cleanTitle;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export function CitationGraphCanvas({
  allNodes,
  allEdges,
  nodes,
  edges,
  layoutMode,
  activeNodeId,
  selectedNodeIds,
  lassoMode,
  themeKey,
  controlRef,
  onSelectNode,
  onSelectNodeSet,
  onDoubleClickNode,
  onZoomChange,
}: CitationGraphCanvasProps): JSX.Element {
  const { t } = useI18n();
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [size, setSize] = useState<{ width: number; height: number }>({ width: 820, height: 560 });
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);
  const [isDraggingCanvas, setIsDraggingCanvas] = useState(false);
  const [lassoRect, setLassoRect] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  } | null>(null);

  // Camera state: screenX = worldX * scale + tx
  const cameraRef = useRef<CameraState>({ tx: 410, ty: 280, scale: 1 });
  const positionsRef = useRef<Map<string, PositionedGraphNode>>(new Map());
  const layoutRef = useRef<GraphLayoutResult | null>(null);
  const renderRafRef = useRef<number | null>(null);
  const lastGraphSignatureRef = useRef<string>("");
  const lastClickRef = useRef<{ nodeId: string; ts: number } | null>(null);
  const lastReportedZoomRef = useRef<number>(100);
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;

  // Active smooth morph / camera animation state
  const animRef = useRef<{
    startTime: number;
    duration: number;
    fromCam: CameraState;
    toCam: CameraState;
    fromPos?: Map<string, { x: number; y: number }>;
    toPos?: Map<string, PositionedGraphNode>;
  } | null>(null);

  // Pointer drag state
  const dragRef = useRef<
    | { kind: "none" }
    | { kind: "pan"; startX: number; startY: number; startTx: number; startTy: number; moved: boolean }
    | { kind: "node"; nodeId: string; startX: number; startY: number; moved: boolean }
    | { kind: "lasso"; startX: number; startY: number; additive: boolean }
  >({ kind: "none" });

  const nodeById = useMemo(() => {
    const m = new Map<string, CitationGraphNode>();
    for (const n of nodes) m.set(n.id, n);
    return m;
  }, [nodes]);

  const adjacencyMap = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const e of edges) {
      let s = m.get(e.source);
      if (!s) {
        s = new Set();
        m.set(e.source, s);
      }
      s.add(e.target);
      let tg = m.get(e.target);
      if (!tg) {
        tg = new Set();
        m.set(e.target, tg);
      }
      tg.add(e.source);
    }
    return m;
  }, [edges]);

  const prominentLabelIds = useMemo(() => {
    const sorted = [...nodes]
      .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
      .slice(0, 16);
    const set = new Set<string>();
    for (const n of nodes) {
      if (n.isSeed) set.add(n.id);
    }
    for (const n of sorted) set.add(n.id);
    return set;
  }, [nodes]);

  const reportZoomIfChanged = useCallback((scale: number) => {
    const pct = Math.round(scale * 100);
    if (pct !== lastReportedZoomRef.current) {
      lastReportedZoomRef.current = pct;
      onZoomChangeRef.current?.(pct);
    }
  }, []);

  const computeFitCamera = useCallback(
    (
      targetPositions: Map<string, PositionedGraphNode>,
      targetNodes: CitationGraphNode[],
      mode: CitationGraphLayoutMode,
    ): CameraState => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      const subset = targetNodes.length > 0 ? targetNodes : allNodes;
      for (const node of subset) {
        const p = targetPositions.get(node.id);
        if (!p) continue;
        minX = Math.min(minX, p.x - p.radius - 32);
        maxX = Math.max(maxX, p.x + p.radius + 32);
        minY = Math.min(minY, p.y - p.radius - 24);
        maxY = Math.max(maxY, p.y + p.radius + 36);
      }
      if (!Number.isFinite(minX)) {
        return { scale: 1, tx: size.width / 2, ty: size.height / 2 };
      }
      const spanW = Math.max(140, maxX - minX);
      const spanH = Math.max(140, maxY - minY);
      const padX = 56;
      const padY = mode === "timeline" ? 64 : 52;
      const availW = Math.max(140, size.width - padX * 2);
      const availH = Math.max(140, size.height - padY * 2);
      const nextScale = Math.max(0.24, Math.min(1.65, Math.min(availW / spanW, availH / spanH)));
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      return {
        scale: nextScale,
        tx: size.width / 2 - cx * nextScale,
        ty: (size.height - (mode === "timeline" ? 26 : 6)) / 2 - cy * nextScale,
      };
    },
    [allNodes, size.width, size.height],
  );

  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Step smooth animations if active
    let keepAnimating = false;
    const anim = animRef.current;
    if (anim) {
      const elapsed = performance.now() - anim.startTime;
      const rawT = anim.duration > 0 ? Math.min(1, elapsed / anim.duration) : 1;
      const k = easeOutCubic(rawT);

      cameraRef.current = {
        tx: anim.fromCam.tx + (anim.toCam.tx - anim.fromCam.tx) * k,
        ty: anim.fromCam.ty + (anim.toCam.ty - anim.fromCam.ty) * k,
        scale: anim.fromCam.scale + (anim.toCam.scale - anim.fromCam.scale) * k,
      };
      reportZoomIfChanged(cameraRef.current.scale);

      if (anim.fromPos && anim.toPos) {
        for (const [id, target] of anim.toPos.entries()) {
          const from = anim.fromPos.get(id);
          const cur = positionsRef.current.get(id);
          if (cur && from) {
            cur.x = from.x + (target.x - from.x) * k;
            cur.y = from.y + (target.y - from.y) * k;
            cur.radius = target.radius;
          } else if (cur) {
            cur.x = target.x;
            cur.y = target.y;
            cur.radius = target.radius;
          }
        }
      }

      if (rawT < 1) {
        keepAnimating = true;
      } else {
        cameraRef.current = { ...anim.toCam };
        reportZoomIfChanged(cameraRef.current.scale);
        if (anim.toPos) {
          for (const [id, target] of anim.toPos.entries()) {
            const cur = positionsRef.current.get(id);
            if (cur) {
              cur.x = target.x;
              cur.y = target.y;
              cur.radius = target.radius;
            }
          }
        }
        animRef.current = null;
      }
    }

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(100, size.width);
    const height = Math.max(100, size.height);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const palette = readCanvasPalette();
    const { tx, ty, scale } = cameraRef.current;
    const positions = positionsRef.current;
    const layout = layoutRef.current;

    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Background
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, width, height);

    // 2. Subtle dot matrix (Force) or Year Bands + Timeline Axis (Timeline)
    const axisBarH = 34;
    if (layoutMode === "timeline" && layout?.timelineTicks) {
      ctx.save();
      const ticks = layout.timelineTicks;
      // Alternating ultra-subtle year bands
      for (let i = 0; i < ticks.length - 1; i += 2) {
        const x0 = ticks[i]!.x * scale + tx;
        const x1 = ticks[i + 1]!.x * scale + tx;
        if (x1 < 0 || x0 > width) continue;
        ctx.fillStyle = palette.axisBand;
        ctx.fillRect(Math.max(0, x0), 0, Math.min(width, x1) - Math.max(0, x0), height - axisBarH);
      }

      // Dashed vertical guides
      ctx.strokeStyle = palette.axisLine;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 4]);
      for (const tick of ticks) {
        const sx = tick.x * scale + tx;
        if (sx < -40 || sx > width + 40) continue;
        ctx.beginPath();
        ctx.moveTo(sx, 26);
        ctx.lineTo(sx, height - axisBarH);
        ctx.stroke();
      }
      if (typeof layout.undatedColumnX === "number") {
        const ux = layout.undatedColumnX * scale + tx;
        if (ux >= -40 && ux <= width + 40) {
          ctx.beginPath();
          ctx.moveTo(ux, 26);
          ctx.lineTo(ux, height - axisBarH);
          ctx.stroke();
        }
      }
      ctx.setLineDash([]);

      // Subtle Older -> Newer top indicator
      ctx.font = `600 10.5px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif`;
      ctx.fillStyle = palette.axisText;
      ctx.globalAlpha = 0.65;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(`← ${t("graph.timelineOlder")}`, 14, 10);
      ctx.textAlign = "right";
      ctx.fillText(`${t("graph.timelineNewer")} →`, width - 14, 10);
      ctx.globalAlpha = 1;
      ctx.restore();
    } else {
      const spacing = Math.max(26, 42 * Math.min(1.45, Math.max(0.65, scale)));
      const offsetX = ((tx % spacing) + spacing) % spacing;
      const offsetY = ((ty % spacing) + spacing) % spacing;
      ctx.fillStyle = palette.gridDot;
      for (let gx = offsetX; gx < width; gx += spacing) {
        for (let gy = offsetY; gy < height; gy += spacing) {
          ctx.beginPath();
          ctx.arc(gx, gy, 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    const focusId = hoveredNodeId ?? activeNodeId;
    const focusNeighbors = focusId ? adjacencyMap.get(focusId) : undefined;

    // 3. Draw Curved Edges (background first, then focused ego-network edges on top)
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, scale);

    const focusedEdges: CitationGraphEdge[] = [];
    const drawEdge = (edge: CitationGraphEdge, isFocusedEdge: boolean) => {
      const pa = positions.get(edge.source);
      const pb = positions.get(edge.target);
      if (!pa || !pb) return;

      const isDirectCite = edge.kind === "cites" || edge.kind === "cited_by";
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const curveOffset = Math.min(26, dist * 0.11);
      const mx = (pa.x + pb.x) / 2 - (dy / dist) * curveOffset;
      const my = (pa.y + pb.y) / 2 + (dx / dist) * curveOffset;

      let strokeColor = isDirectCite ? palette.edgeCite : palette.edgeRelated;
      if (isFocusedEdge) {
        if (!isDirectCite) {
          strokeColor = palette.edgeFocusRelated;
        } else if (edge.source === focusId) {
          // Direct citation edges are always oriented citing -> cited
          strokeColor = palette.edgeFocusCites;
        } else {
          strokeColor = palette.edgeFocusCitedBy;
        }
      }

      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.quadraticCurveTo(mx, my, pb.x, pb.y);
      ctx.strokeStyle = strokeColor;
      ctx.lineCap = "round";
      if (isFocusedEdge) {
        ctx.lineWidth = Math.min(2.6, 1.45 + edge.weight * 0.24) / Math.max(0.75, Math.sqrt(scale));
        ctx.globalAlpha = 0.88;
      } else {
        ctx.lineWidth = Math.min(1.65, 0.82 + edge.weight * 0.14) / Math.max(0.75, Math.sqrt(scale));
        ctx.globalAlpha = focusId ? 0.1 : 0.68;
      }

      if (!isDirectCite) {
        ctx.setLineDash([4.5 / Math.max(0.6, scale), 4 / Math.max(0.6, scale)]);
      } else {
        ctx.setLineDash([]);
      }
      ctx.stroke();

      // Crisp directional arrowhead for direct citation edges
      if (isDirectCite && (isFocusedEdge || scale >= 0.85)) {
        const tAngle = Math.atan2(pb.y - my, pb.x - mx);
        const arrowTipX = pb.x - Math.cos(tAngle) * (pb.radius + 3.5);
        const arrowTipY = pb.y - Math.sin(tAngle) * (pb.radius + 3.5);
        const arrowLen = isFocusedEdge ? 7.5 : 5.2;
        ctx.setLineDash([]);
        ctx.fillStyle = strokeColor;
        ctx.beginPath();
        ctx.moveTo(arrowTipX, arrowTipY);
        ctx.lineTo(
          arrowTipX - arrowLen * Math.cos(tAngle - 0.38),
          arrowTipY - arrowLen * Math.sin(tAngle - 0.38),
        );
        ctx.lineTo(
          arrowTipX - arrowLen * Math.cos(tAngle + 0.38),
          arrowTipY - arrowLen * Math.sin(tAngle + 0.38),
        );
        ctx.closePath();
        ctx.fill();
      }
    };

    for (let i = 0; i < edges.length; i += 1) {
      const edge = edges[i]!;
      const isFocusedEdge =
        Boolean(focusId) && (edge.source === focusId || edge.target === focusId);
      if (isFocusedEdge) {
        focusedEdges.push(edge);
      } else {
        drawEdge(edge, false);
      }
    }
    for (let i = 0; i < focusedEdges.length; i += 1) {
      drawEdge(focusedEdges[i]!, true);
    }
    ctx.setLineDash([]);

    // 4. Draw Nodes (lowest priority first so active/hovered/seeds render crisp on top)
    const orderedNodes = [...nodes].sort((a, b) => {
      const rank = (n: CitationGraphNode) =>
        n.id === hoveredNodeId
          ? 5
          : n.id === activeNodeId
            ? 4
            : n.isSeed
              ? 3
              : selectedNodeIds.has(n.id)
                ? 2
                : n.inLibrary
                  ? 1
                  : 0;
      return rank(a) - rank(b);
    });

    for (let i = 0; i < orderedNodes.length; i += 1) {
      const node = orderedNodes[i]!;
      const p = positions.get(node.id);
      if (!p) continue;

      const isHovered = node.id === hoveredNodeId;
      const isActive = node.id === activeNodeId;
      const isSelected = selectedNodeIds.has(node.id);
      const isNeighbor = Boolean(focusNeighbors?.has(node.id));
      const dimmed = Boolean(focusId) && !isHovered && !isActive && !isNeighbor && !isSelected;

      ctx.globalAlpha = dimmed ? 0.18 : 1;

      // Multi-select amber halo
      if (isSelected && selectedNodeIds.size >= 2) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius + 6.5, 0, Math.PI * 2);
        ctx.fillStyle = palette.selectedHalo;
        ctx.fill();
      }

      // Outer luminous halos for Seeds and In-Library nodes
      if (node.isSeed) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius + 9, 0, Math.PI * 2);
        ctx.fillStyle = palette.seedHaloOuter;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius + 4.2, 0, Math.PI * 2);
        ctx.fillStyle = palette.seedHaloInner;
        ctx.fill();
      } else if (node.inLibrary) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius + 3.4, 0, Math.PI * 2);
        ctx.fillStyle = palette.inLibRing;
        ctx.fill();
      } else if (isHovered || isActive) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius + 4, 0, Math.PI * 2);
        ctx.fillStyle = palette.seedHaloOuter;
        ctx.fill();
      }

      // Main circle fill with subtle depth gradient
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      if (node.isSeed) {
        const grad = ctx.createRadialGradient(
          p.x - p.radius * 0.3,
          p.y - p.radius * 0.3,
          p.radius * 0.1,
          p.x,
          p.y,
          p.radius,
        );
        grad.addColorStop(0, palette.seedFillLight);
        grad.addColorStop(1, palette.seedFill);
        ctx.fillStyle = grad;
      } else if (node.inLibrary) {
        const grad = ctx.createRadialGradient(
          p.x - p.radius * 0.28,
          p.y - p.radius * 0.28,
          p.radius * 0.1,
          p.x,
          p.y,
          p.radius,
        );
        grad.addColorStop(0, palette.inLibFillLight);
        grad.addColorStop(1, palette.inLibFill);
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = palette.missingFill;
      }
      ctx.fill();

      // Ring stroke
      if (isSelected && selectedNodeIds.size >= 2) {
        ctx.lineWidth = 2.8 / Math.max(0.7, Math.sqrt(scale));
        ctx.strokeStyle = palette.selectedRing;
        ctx.setLineDash([]);
        ctx.stroke();
      } else if (isHovered || isActive) {
        ctx.lineWidth = 2.4 / Math.max(0.7, Math.sqrt(scale));
        ctx.strokeStyle = palette.isDark ? "#ffffff" : "#0f172a";
        ctx.setLineDash([]);
        ctx.stroke();
      } else if (!node.inLibrary && !node.isSeed) {
        ctx.lineWidth = 1.45 / Math.max(0.7, Math.sqrt(scale));
        ctx.strokeStyle = palette.missingStroke;
        ctx.setLineDash([3, 2.4]);
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.lineWidth = 1.4 / Math.max(0.7, Math.sqrt(scale));
        ctx.strokeStyle = palette.isDark ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0.92)";
        ctx.stroke();
      }

      // Crisp inner diamond badge on Seeds (instant visual & colorblind distinction)
      if (node.isSeed) {
        const d = Math.max(3.4, p.radius * 0.3);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - d);
        ctx.lineTo(p.x + d * 0.85, p.y);
        ctx.lineTo(p.x, p.y + d);
        ctx.lineTo(p.x - d * 0.85, p.y);
        ctx.closePath();
        ctx.fillStyle = "#ffffff";
        ctx.fill();
      }
    }

    ctx.restore();

    // 5. Screen-space collision-free pill labels (always razor-sharp regardless of zoom!)
    const showAllLabels = scale >= 1.2 || nodes.length <= 22;
    const labelFontSize = 11;
    ctx.font = `600 ${labelFontSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    // Iterate highest priority first so hovered/active/seed labels ALWAYS win space
    const labelCandidates = [...orderedNodes].reverse();
    const placedRects: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];

    for (let i = 0; i < labelCandidates.length; i += 1) {
      const node = labelCandidates[i]!;
      const p = positions.get(node.id);
      if (!p) continue;

      const isPrimary =
        node.id === hoveredNodeId || node.id === activeNodeId || node.isSeed;
      const isNeighbor = Boolean(focusNeighbors?.has(node.id));
      const isSelected = selectedNodeIds.has(node.id);
      const shouldLabel =
        isPrimary ||
        isSelected ||
        isNeighbor ||
        (showAllLabels && !focusId) ||
        (!focusId && prominentLabelIds.has(node.id) && scale >= 0.55);
      if (!shouldLabel) continue;

      const sx = p.x * scale + tx;
      const sy = p.y * scale + ty;
      const sr = p.radius * scale;
      if (sx < -80 || sx > width + 80 || sy < -40 || sy > height + 40) continue;

      const label = formatNodeShortLabel(node);
      const textW = ctx.measureText(label).width;
      const padX = 6;
      const pillW = textW + padX * 2;
      const pillH = 18;
      const x0 = sx - pillW / 2;
      const y0 = sy + sr + 5;
      const x1 = x0 + pillW;
      const y1 = y0 + pillH;

      // Avoid overlapping higher-priority labels (except hovered/active node which always draws)
      if (!isPrimary) {
        let collides = false;
        for (let rIdx = 0; rIdx < placedRects.length; rIdx += 1) {
          const r = placedRects[rIdx]!;
          if (x0 < r.x1 + 3 && x1 > r.x0 - 3 && y0 < r.y1 + 2 && y1 > r.y0 - 2) {
            collides = true;
            break;
          }
        }
        if (collides) continue;
      }

      placedRects.push({ x0, y0, x1, y1 });

      ctx.globalAlpha = isPrimary ? 0.98 : isNeighbor || isSelected ? 0.92 : 0.85;
      drawRoundedRectPath(ctx, x0, y0, pillW, pillH, 5);
      ctx.fillStyle = palette.labelBg;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = isPrimary ? palette.seedFill : palette.labelBorder;
      ctx.stroke();

      ctx.fillStyle = palette.labelText;
      ctx.fillText(label, sx, y0 + pillH / 2 + 0.5);
    }

    ctx.globalAlpha = 1;

    // 6. Sticky Frosted Timeline Bottom Axis Bar (drawn ON TOP of edges/nodes so ticks stay crystal clear)
    if (layoutMode === "timeline" && layout?.timelineTicks) {
      ctx.save();
      ctx.fillStyle = palette.axisBarBg;
      ctx.fillRect(0, height - axisBarH, width, axisBarH);
      ctx.strokeStyle = palette.axisLine;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height - axisBarH);
      ctx.lineTo(width, height - axisBarH);
      ctx.stroke();

      ctx.font = `600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      const drawAxisTick = (label: string, sx: number) => {
        if (sx < 18 || sx > width - 18) return;
        const tw = ctx.measureText(label).width + 12;
        const th = 20;
        const tyPos = height - axisBarH / 2;
        drawRoundedRectPath(ctx, sx - tw / 2, tyPos - th / 2, tw, th, 999);
        ctx.fillStyle = palette.axisPillBg;
        ctx.fill();
        ctx.strokeStyle = palette.axisLine;
        ctx.stroke();
        ctx.fillStyle = palette.axisText;
        ctx.fillText(label, sx, tyPos + 0.5);
      };

      let lastTickRight = -Infinity;
      for (const tick of layout.timelineTicks) {
        const sx = tick.x * scale + tx;
        if (sx - 24 < lastTickRight) continue;
        drawAxisTick(tick.label, sx);
        lastTickRight = sx + 24;
      }
      if (typeof layout.undatedColumnX === "number") {
        const ux = layout.undatedColumnX * scale + tx;
        if (ux - 34 >= lastTickRight) {
          drawAxisTick(t("graph.undated"), ux);
        }
      }
      ctx.restore();
    }

    // 7. Lasso marquee rectangle (screen coordinates)
    if (lassoRect) {
      const x = Math.min(lassoRect.x0, lassoRect.x1);
      const y = Math.min(lassoRect.y0, lassoRect.y1);
      const w = Math.abs(lassoRect.x1 - lassoRect.x0);
      const h = Math.abs(lassoRect.y1 - lassoRect.y0);
      ctx.fillStyle = palette.lassoFill;
      ctx.strokeStyle = palette.lassoStroke;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 3]);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.setLineDash([]);
    }

    ctx.restore();

    if (keepAnimating) {
      renderRafRef.current = window.requestAnimationFrame(() => {
        renderRafRef.current = null;
        drawFrame();
      });
    }
  }, [
    size,
    layoutMode,
    nodes,
    edges,
    hoveredNodeId,
    activeNodeId,
    selectedNodeIds,
    adjacencyMap,
    prominentLabelIds,
    lassoRect,
    t,
    reportZoomIfChanged,
  ]);

  const scheduleDraw = useCallback(() => {
    if (renderRafRef.current !== null) return;
    renderRafRef.current = window.requestAnimationFrame(() => {
      renderRafRef.current = null;
      drawFrame();
    });
  }, [drawFrame]);

  const animateCameraTo = useCallback(
    (target: CameraState, duration = 240) => {
      if (duration <= 0) {
        animRef.current = null;
        cameraRef.current = { ...target };
        reportZoomIfChanged(target.scale);
        scheduleDraw();
        return;
      }
      animRef.current = {
        startTime: performance.now(),
        duration,
        fromCam: { ...cameraRef.current },
        toCam: { ...target },
      };
      scheduleDraw();
    },
    [reportZoomIfChanged, scheduleDraw],
  );

  const fitToView = useCallback(
    (animated = true) => {
      if (positionsRef.current.size === 0) return;
      const targetCam = computeFitCamera(positionsRef.current, nodes, layoutMode);
      animateCameraTo(targetCam, animated ? 260 : 0);
    },
    [computeFitCamera, nodes, layoutMode, animateCameraTo],
  );

  const zoomBy = useCallback(
    (factor: number, anchorX?: number, anchorY?: number, animated = false) => {
      const cam = animRef.current ? animRef.current.toCam : cameraRef.current;
      const ax = anchorX ?? size.width / 2;
      const ay = anchorY ?? size.height / 2;
      const worldX = (ax - cam.tx) / cam.scale;
      const worldY = (ay - cam.ty) / cam.scale;
      const nextScale = Math.max(0.2, Math.min(4.2, cam.scale * factor));
      const targetCam: CameraState = {
        scale: nextScale,
        tx: ax - worldX * nextScale,
        ty: ay - worldY * nextScale,
      };
      animateCameraTo(targetCam, animated ? 180 : 0);
    },
    [size.width, size.height, animateCameraTo],
  );

  const focusNode = useCallback(
    (nodeId: string) => {
      const p = positionsRef.current.get(nodeId);
      if (!p) return;
      const nextScale = Math.max(cameraRef.current.scale, 1.15);
      animateCameraTo(
        {
          scale: nextScale,
          tx: size.width / 2 - p.x * nextScale,
          ty: size.height / 2 - p.y * nextScale,
        },
        260,
      );
    },
    [size.width, size.height, animateCameraTo],
  );

  // Expose imperative controls
  useEffect(() => {
    if (!controlRef) return;
    (controlRef as { current: CitationGraphCanvasHandle | null }).current = {
      zoomIn: () => zoomBy(1.28, undefined, undefined, true),
      zoomOut: () => zoomBy(1 / 1.28, undefined, undefined, true),
      fitToView: (animated = true) => fitToView(animated),
      focusNode,
    };
    return () => {
      (controlRef as { current: CitationGraphCanvasHandle | null }).current = null;
    };
  }, [controlRef, zoomBy, fitToView, focusNode]);

  // Track responsive container size via ResizeObserver
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const w = Math.max(240, Math.round(rect.width));
      const h = Math.max(220, Math.round(rect.height));
      setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // Canonical full-graph signature — stays CONSTANT while user filters nodes/edges!
  const graphSignature = useMemo(
    () => `${allNodes.map((n) => n.id).join(",")}|${allEdges.length}`,
    [allNodes, allEdges.length],
  );

  // Compute layout ONLY when the canonical graph or layoutMode changes (smooth morph on Force ↔ Timeline!)
  useEffect(() => {
    const result = computeCitationGraphLayout(allNodes, allEdges, layoutMode);
    layoutRef.current = result;

    const isSameGraphMorph =
      lastGraphSignatureRef.current === graphSignature && positionsRef.current.size > 0;
    lastGraphSignatureRef.current = graphSignature;

    if (isSameGraphMorph) {
      const fromPos = new Map<string, { x: number; y: number }>();
      for (const [id, p] of positionsRef.current.entries()) {
        fromPos.set(id, { x: p.x, y: p.y });
      }
      // Clone live positions map so animation mutates smoothly toward target positions
      const liveMap = new Map<string, PositionedGraphNode>();
      for (const [id, target] of result.positions.entries()) {
        const prev = fromPos.get(id);
        liveMap.set(id, {
          ...target,
          x: prev ? prev.x : target.x,
          y: prev ? prev.y : target.y,
        });
      }
      positionsRef.current = liveMap;
      const targetCam = computeFitCamera(result.positions, nodes, layoutMode);
      animRef.current = {
        startTime: performance.now(),
        duration: 360,
        fromCam: { ...cameraRef.current },
        toCam: targetCam,
        fromPos,
        toPos: result.positions,
      };
      scheduleDraw();
    } else {
      const cloned = new Map<string, PositionedGraphNode>();
      for (const [id, p] of result.positions.entries()) {
        cloned.set(id, { ...p });
      }
      positionsRef.current = cloned;
      animRef.current = null;
      const targetCam = computeFitCamera(cloned, nodes, layoutMode);
      cameraRef.current = targetCam;
      reportZoomIfChanged(targetCam.scale);
      scheduleDraw();
    }
  }, [graphSignature, layoutMode]);

  // Redraw when visual states, filters, theme, or canvas size change (without recomputing layout!)
  useEffect(() => {
    scheduleDraw();
  }, [
    scheduleDraw,
    themeKey,
    nodes,
    edges,
    hoveredNodeId,
    activeNodeId,
    selectedNodeIds,
    lassoRect,
    size,
  ]);

  useEffect(() => {
    return () => {
      if (renderRafRef.current !== null) {
        window.cancelAnimationFrame(renderRafRef.current);
      }
    };
  }, []);

  const hitTestNode = useCallback(
    (clientX: number, clientY: number): { node: CitationGraphNode; sx: number; sy: number } | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const { tx, ty, scale } = cameraRef.current;
      const wx = (sx - tx) / scale;
      const wy = (sy - ty) / scale;

      let best: CitationGraphNode | null = null;
      let bestDist = Infinity;
      for (const node of nodes) {
        const p = positionsRef.current.get(node.id);
        if (!p) continue;
        const dx = wx - p.x;
        const dy = wy - p.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const hitR = p.radius + Math.max(4, 5.5 / Math.max(0.6, scale));
        if (dist <= hitR && dist < bestDist) {
          bestDist = dist;
          best = node;
        }
      }
      return best ? { node: best, sx, sy } : null;
    },
    [nodes],
  );

  const handleWheel = (e: WheelEvent) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    // Proportional zoom step so trackpad pinch/smooth scroll feels fluid instead of jumpy
    const clampedDelta = Math.max(-120, Math.min(120, e.deltaY));
    const factor = Math.pow(1.0018, -clampedDelta);
    zoomBy(factor, sx, sy, false);
  };

  const handlePointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    animRef.current = null;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const hit = hitTestNode(e.clientX, e.clientY);
    if ((lassoMode || e.shiftKey) && !hit) {
      dragRef.current = { kind: "lasso", startX: sx, startY: sy, additive: e.shiftKey };
      setLassoRect({ x0: sx, y0: sy, x1: sx, y1: sy });
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure
      }
      return;
    }

    if (hit) {
      dragRef.current = {
        kind: "node",
        nodeId: hit.node.id,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      };
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      return;
    }

    dragRef.current = {
      kind: "pan",
      startX: e.clientX,
      startY: e.clientY,
      startTx: cameraRef.current.tx,
      startTy: cameraRef.current.ty,
      moved: false,
    };
    setIsDraggingCanvas(true);
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handlePointerMove = (e: PointerEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const drag = dragRef.current;

    if (drag.kind === "lasso") {
      setLassoRect({ x0: drag.startX, y0: drag.startY, x1: sx, y1: sy });
      setHoveredNodeId(null);
      setTooltipPos(null);
      return;
    }

    if (drag.kind === "node") {
      const distMoved = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (distMoved > 3) drag.moved = true;
      if (drag.moved) {
        const pos = positionsRef.current.get(drag.nodeId);
        if (pos) {
          const { tx, ty, scale } = cameraRef.current;
          if (layoutMode !== "timeline") {
            pos.x = (sx - tx) / scale;
          }
          pos.y = (sy - ty) / scale;
          pos.pinned = true;
          scheduleDraw();
        }
        setTooltipPos(null);
      }
      return;
    }

    if (drag.kind === "pan") {
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      cameraRef.current.tx = drag.startTx + dx;
      cameraRef.current.ty = drag.startTy + dy;
      setTooltipPos(null);
      scheduleDraw();
      return;
    }

    const hit = hitTestNode(e.clientX, e.clientY);
    if (hit) {
      setHoveredNodeId(hit.node.id);
      setTooltipPos({ x: sx, y: sy });
    } else {
      setHoveredNodeId((prev) => (prev === null ? null : null));
      setTooltipPos(null);
    }
  };

  const handlePointerUp = (e: PointerEvent) => {
    const canvas = canvasRef.current;
    const drag = dragRef.current;
    dragRef.current = { kind: "none" };
    setIsDraggingCanvas(false);
    if (canvas) {
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }

    if (drag.kind === "lasso" && canvas) {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const minX = Math.min(drag.startX, sx);
      const maxX = Math.max(drag.startX, sx);
      const minY = Math.min(drag.startY, sy);
      const maxY = Math.max(drag.startY, sy);
      setLassoRect(null);
      if (maxX - minX > 6 && maxY - minY > 6) {
        const { tx, ty, scale } = cameraRef.current;
        const captured: string[] = [];
        for (const node of nodes) {
          const p = positionsRef.current.get(node.id);
          if (!p) continue;
          const nx = p.x * scale + tx;
          const ny = p.y * scale + ty;
          if (nx >= minX && nx <= maxX && ny >= minY && ny <= maxY) {
            captured.push(node.id);
          }
        }
        onSelectNodeSet(captured, drag.additive);
      }
      return;
    }

    if (drag.kind === "node" && !drag.moved) {
      const additive = e.shiftKey || e.metaKey || e.ctrlKey;
      const now = Date.now();
      const prevClick = lastClickRef.current;
      if (!additive && prevClick && prevClick.nodeId === drag.nodeId && now - prevClick.ts < 340) {
        lastClickRef.current = null;
        const targetNode = nodeById.get(drag.nodeId);
        if (targetNode) {
          onDoubleClickNode?.(targetNode);
        }
        return;
      }
      lastClickRef.current = { nodeId: drag.nodeId, ts: now };
      onSelectNode(drag.nodeId, additive);
      return;
    }

    if (drag.kind === "pan" && !drag.moved && !e.shiftKey) {
      onSelectNode(null, false);
    }
  };

  const hoveredNode = hoveredNodeId ? nodeById.get(hoveredNodeId) ?? null : null;
  const cursorStyle = lassoMode
    ? "crosshair"
    : isDraggingCanvas
      ? "grabbing"
      : hoveredNode
        ? "pointer"
        : "grab";

  const clampedTooltip = useMemo(() => {
    if (!hoveredNode || !tooltipPos) return null;
    const tipW = 300;
    const tipH = 136;
    const left = Math.max(12, Math.min(size.width - tipW - 12, tooltipPos.x + 16));
    const top =
      tooltipPos.y + 16 + tipH <= size.height - 44
        ? tooltipPos.y + 16
        : Math.max(12, tooltipPos.y - tipH - 14);
    return { left, top };
  }, [hoveredNode, tooltipPos, size.width, size.height]);

  return (
    <div ref={wrapRef} class="prism-graph-canvas-wrap">
      <canvas
        ref={canvasRef}
        class="prism-graph-canvas"
        style={{ width: `${size.width}px`, height: `${size.height}px`, cursor: cursorStyle }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          if (dragRef.current.kind === "none") {
            setHoveredNodeId(null);
            setTooltipPos(null);
          }
        }}
      />

      {hoveredNode && clampedTooltip && (
        <div
          class="prism-graph-tooltip"
          style={{ left: `${clampedTooltip.left}px`, top: `${clampedTooltip.top}px` }}
          role="tooltip"
        >
          <div class="prism-graph-tooltip-badges">
            {hoveredNode.isSeed && (
              <span class="prism-graph-pill is-seed">{t("graph.badgeSeed")}</span>
            )}
            <span class={`prism-graph-pill ${hoveredNode.inLibrary ? "is-inlib" : "is-missing"}`}>
              {hoveredNode.inLibrary ? t("graph.badgeInLibrary") : t("graph.badgeMissing")}
            </span>
            {hoveredNode.openAccessPdfUrl && (
              <span class="prism-graph-pill is-oa">{t("graph.oaPdfBadge")}</span>
            )}
            {typeof hoveredNode.year === "number" && (
              <span class="prism-graph-tooltip-year">{hoveredNode.year}</span>
            )}
          </div>
          <div class="prism-graph-tooltip-title">{hoveredNode.title}</div>
          {hoveredNode.authors.length > 0 && (
            <div class="prism-graph-tooltip-meta">
              {hoveredNode.authors.slice(0, 3).join(", ")}
              {hoveredNode.authors.length > 3 ? " et al." : ""}
            </div>
          )}
          <div class="prism-graph-tooltip-foot">
            {hoveredNode.venue && <span class="prism-graph-tooltip-venue">{hoveredNode.venue}</span>}
            {typeof hoveredNode.citationCount === "number" && (
              <span>
                {t("graph.citationsCount", { count: hoveredNode.citationCount.toLocaleString() })}
              </span>
            )}
          </div>
          <div class="prism-graph-tooltip-hint">{t("graph.tooltipHint")}</div>
        </div>
      )}
    </div>
  );
}
