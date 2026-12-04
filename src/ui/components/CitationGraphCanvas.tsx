/**
 * Off-the-Shelf Cytoscape.js Citation & Related-Work Graph Canvas Renderer
 * (Epic 18 — powered by `cytoscape` + `@dagrejs/dagre` + `d3-force`).
 *
 * - Offline-bundled Canvas2D rendering via Cytoscape.js (zero CDN, zero WebGL failures in Gecko)
 * - Native Zotero Light & Dark theme token aware
 * - Three layouts: Citation Flow (`@dagrejs/dagre`), Force Cluster (`d3-force`), Timeline (`d3-force`)
 * - Always-visible color-coded directional arrows distinguishing:
 *     - Blue arrows: References ("what this paper cites")
 *     - Amber arrows: Cited By ("papers citing this paper")
 *     - Dashed violet: Related / Co-Cited
 * - Smooth animated layout morphing, camera Fit/Zoom/Focus, hover tooltip, double-click
 *   open/import, Shift+Click multi-select, and Shift+Drag / Lasso box selection
 */

import cytoscape, {
  type Core as CytoscapeCore,
  type EdgeDefinition,
  type EventObject,
  type NodeDefinition,
  type StylesheetJsonBlock,
} from "cytoscape";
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
  seedFill: string;
  seedBorder: string;
  inLibFill: string;
  inLibBorder: string;
  missingFill: string;
  missingStroke: string;
  activeBorder: string;
  selectedBorder: string;
  edgeCites: string;
  edgeCitedBy: string;
  edgeCiteOther: string;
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

interface ViewportState {
  panX: number;
  panY: number;
  zoom: number;
  width: number;
  height: number;
}

function readCanvasPalette(): CanvasPalette {
  const root = document.documentElement;
  const schemeAttr = root.dataset.colorScheme;
  const isDark =
    schemeAttr === "dark" ||
    (!schemeAttr && window.matchMedia?.("(prefers-color-scheme: dark)")?.matches === true);
  const cs = window.getComputedStyle(root);
  const accent = cs?.getPropertyValue("--prism-accent").trim() || (isDark ? "#60a5fa" : "#4072e5");
  const text = cs?.getPropertyValue("--prism-text").trim() || (isDark ? "#eef2f7" : "#111827");

  return isDark
    ? {
        isDark: true,
        bg: "#191b20",
        seedFill: accent,
        seedBorder: "#bfdbfe",
        inLibFill: "#10b981",
        inLibBorder: "rgba(167, 243, 208, 0.72)",
        missingFill: "#475569",
        missingStroke: "#94a3b8",
        activeBorder: "#ffffff",
        selectedBorder: "#f59e0b",
        edgeCites: "rgba(96, 165, 250, 0.56)",
        edgeCitedBy: "rgba(251, 191, 36, 0.58)",
        edgeCiteOther: "rgba(148, 163, 184, 0.25)",
        edgeRelated: "rgba(167, 139, 250, 0.34)",
        edgeFocusCites: "#60a5fa",
        edgeFocusCitedBy: "#fbbf24",
        edgeFocusRelated: "#a78bfa",
        labelText: text,
        labelBg: "#161920",
        labelBorder: "rgba(255, 255, 255, 0.16)",
        lassoFill: "rgba(96, 165, 250, 0.16)",
        lassoStroke: "rgba(96, 165, 250, 0.9)",
      }
    : {
        isDark: false,
        bg: "#f6f8fb",
        seedFill: accent,
        seedBorder: "#1d4ed8",
        inLibFill: "#059669",
        inLibBorder: "#ffffff",
        missingFill: "#cbd5e1",
        missingStroke: "#64748b",
        activeBorder: "#0f172a",
        selectedBorder: "#d97706",
        edgeCites: "rgba(37, 99, 235, 0.5)",
        edgeCitedBy: "rgba(217, 119, 6, 0.54)",
        edgeCiteOther: "rgba(100, 116, 139, 0.24)",
        edgeRelated: "rgba(124, 58, 237, 0.3)",
        edgeFocusCites: "#2563eb",
        edgeFocusCitedBy: "#d97706",
        edgeFocusRelated: "#7c3aed",
        labelText: text,
        labelBg: "#ffffff",
        labelBorder: "rgba(15, 23, 42, 0.14)",
        lassoFill: "rgba(64, 114, 229, 0.12)",
        lassoStroke: "rgba(64, 114, 229, 0.88)",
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

function buildCytoscapeStylesheet(p: CanvasPalette): StylesheetJsonBlock[] {
  return [
    {
      selector: "core",
      style: {
        "selection-box-color": p.lassoFill,
        "selection-box-border-color": p.lassoStroke,
        "selection-box-border-width": 1.5,
        "selection-box-opacity": 0.9,
        "active-bg-opacity": 0,
      } as Record<string, unknown>,
    },
    {
      selector: "node",
      style: {
        width: "data(diameter)",
        height: "data(diameter)",
        "background-color": p.missingFill,
        "border-width": 1.6,
        "border-color": p.missingStroke,
        "border-style": "dashed",
        label: "",
        color: p.labelText,
        "font-family": '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif',
        "font-size": 10.5,
        "font-weight": 600,
        "text-valign": "bottom",
        "text-halign": "center",
        "text-margin-y": 5,
        "text-background-color": p.labelBg,
        "text-background-opacity": 0.9,
        "text-background-shape": "roundrectangle",
        "text-background-padding": "3px",
        "text-border-width": 0.8,
        "text-border-color": p.labelBorder,
        "text-border-opacity": 0.9,
        "overlay-opacity": 0,
        "z-index": 10,
      },
    },
    {
      selector: 'node[kind = "inlib"]',
      style: {
        "background-color": p.inLibFill,
        "border-color": p.inLibBorder,
        "border-style": "solid",
        "border-width": 2,
        "z-index": 15,
      },
    },
    {
      selector: 'node[kind = "seed"]',
      style: {
        shape: "diamond",
        "background-color": p.seedFill,
        "border-color": p.seedBorder,
        "border-style": "solid",
        "border-width": 3,
        label: "data(label)",
        "font-weight": 700,
        "text-border-color": p.seedFill,
        "z-index": 30,
      },
    },
    {
      selector: "node.is-prominent",
      style: {
        label: "data(label)",
      },
    },
    {
      selector: "node.show-all-labels",
      style: {
        label: "data(label)",
      },
    },
    {
      selector: "node.is-neighbor",
      style: {
        label: "data(label)",
        "z-index": 24,
      },
    },
    {
      selector: "node.is-selected",
      style: {
        "border-color": p.selectedBorder,
        "border-style": "solid",
        "border-width": 3.2,
        label: "data(label)",
        "z-index": 28,
      },
    },
    {
      selector: "node.is-active, node.is-hovered",
      style: {
        "border-color": p.activeBorder,
        "border-style": "solid",
        "border-width": 3,
        label: "data(label)",
        "text-border-color": p.seedFill,
        "z-index": 40,
      },
    },
    {
      selector: "edge",
      style: {
        "curve-style": "bezier",
        "control-point-step-size": 24,
        width: 1.35,
        "line-color": p.edgeCiteOther,
        "target-arrow-color": p.edgeCiteOther,
        "target-arrow-shape": "triangle",
        "arrow-scale": 0.78,
        opacity: 0.78,
        "z-index": 2,
      },
    },
    {
      selector: 'edge[role = "cites"]',
      style: {
        "line-color": p.edgeCites,
        "target-arrow-color": p.edgeCites,
        "target-arrow-shape": "triangle",
        width: 1.65,
        opacity: 0.84,
        "z-index": 5,
      },
    },
    {
      selector: 'edge[role = "cited_by"]',
      style: {
        "line-color": p.edgeCitedBy,
        "target-arrow-color": p.edgeCitedBy,
        "target-arrow-shape": "triangle",
        width: 1.65,
        opacity: 0.86,
        "z-index": 6,
      },
    },
    {
      selector: 'edge[role = "related"]',
      style: {
        "line-color": p.edgeRelated,
        "line-style": "dashed",
        "line-dash-pattern": [5, 4],
        "target-arrow-shape": "none",
        width: 1.2,
        opacity: 0.68,
        "z-index": 1,
      },
    },
    {
      selector: "edge.focus-cites",
      style: {
        "line-color": p.edgeFocusCites,
        "target-arrow-color": p.edgeFocusCites,
        "target-arrow-shape": "triangle",
        width: 2.5,
        "arrow-scale": 0.95,
        opacity: 0.96,
        "z-index": 22,
      },
    },
    {
      selector: "edge.focus-cited-by",
      style: {
        "line-color": p.edgeFocusCitedBy,
        "target-arrow-color": p.edgeFocusCitedBy,
        "target-arrow-shape": "triangle",
        width: 2.5,
        "arrow-scale": 0.95,
        opacity: 0.96,
        "z-index": 23,
      },
    },
    {
      selector: "edge.focus-related",
      style: {
        "line-color": p.edgeFocusRelated,
        "line-style": "dashed",
        "target-arrow-shape": "none",
        width: 2.1,
        opacity: 0.92,
        "z-index": 21,
      },
    },
    {
      selector: "node.is-dimmed",
      style: {
        opacity: 0.16,
        label: "",
      },
    },
    {
      selector: "edge.is-dimmed",
      style: {
        opacity: 0.09,
      },
    },
    {
      selector: ".is-filtered-out",
      style: {
        display: "none",
      },
    },
  ];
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
  const cyContainerRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<CytoscapeCore | null>(null);
  const layoutRef = useRef<GraphLayoutResult | null>(null);
  const positionsRef = useRef<Map<string, PositionedGraphNode>>(new Map());
  const lastGraphSignatureRef = useRef<string>("");
  const lastLayoutModeRef = useRef<CitationGraphLayoutMode>(layoutMode);
  const lastTapRef = useRef<{ nodeId: string; ts: number } | null>(null);
  const lastReportedZoomRef = useRef<number>(100);
  const showAllLabelsRef = useRef<boolean>(false);
  const overlayRafRef = useRef<number | null>(null);
  const boxDraftRef = useRef<string[]>([]);

  const onSelectNodeRef = useRef(onSelectNode);
  onSelectNodeRef.current = onSelectNode;
  const onSelectNodeSetRef = useRef(onSelectNodeSet);
  onSelectNodeSetRef.current = onSelectNodeSet;
  const onDoubleClickNodeRef = useRef(onDoubleClickNode);
  onDoubleClickNodeRef.current = onDoubleClickNode;
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;

  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);
  const [viewport, setViewport] = useState<ViewportState>({
    panX: 0,
    panY: 0,
    zoom: 1,
    width: 820,
    height: 560,
  });

  const allNodeById = useMemo(() => {
    const m = new Map<string, CitationGraphNode>();
    for (const n of allNodes) m.set(n.id, n);
    return m;
  }, [allNodes]);
  const allNodeByIdRef = useRef(allNodeById);
  allNodeByIdRef.current = allNodeById;

  const seedIdSet = useMemo(() => {
    const s = new Set<string>();
    for (const n of allNodes) {
      if (n.isSeed) s.add(n.id);
    }
    return s;
  }, [allNodes]);

  const prominentLabelIds = useMemo(() => {
    const set = new Set<string>();
    for (const n of allNodes) {
      if (n.isSeed) set.add(n.id);
    }
    const topRefs = allNodes
      .filter((n) => !n.isSeed && n.relations.includes("reference"))
      .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
      .slice(0, 8);
    const topCits = allNodes
      .filter((n) => !n.isSeed && n.relations.includes("citation"))
      .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
      .slice(0, 8);
    for (const n of [...topRefs, ...topCits]) set.add(n.id);
    if (allNodes.length <= 24) {
      for (const n of allNodes) set.add(n.id);
    }
    return set;
  }, [allNodes]);

  const visibleNodeIdSet = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);
  const visibleNodeIdSetRef = useRef(visibleNodeIdSet);
  visibleNodeIdSetRef.current = visibleNodeIdSet;
  const visibleEdgeIdSet = useMemo(() => new Set(edges.map((e) => e.id)), [edges]);

  const scheduleOverlaySync = useCallback(() => {
    if (overlayRafRef.current !== null) return;
    overlayRafRef.current = window.requestAnimationFrame(() => {
      overlayRafRef.current = null;
      const cy = cyRef.current;
      const wrap = wrapRef.current;
      if (!cy || !wrap) return;
      const pan = cy.pan();
      const zoom = cy.zoom();
      const rect = wrap.getBoundingClientRect();
      setViewport({
        panX: pan.x,
        panY: pan.y,
        zoom,
        width: Math.max(100, rect.width),
        height: Math.max(100, rect.height),
      });

      const pct = Math.round(zoom * 100);
      if (pct !== lastReportedZoomRef.current) {
        lastReportedZoomRef.current = pct;
        onZoomChangeRef.current?.(pct);
      }

      const wantAll = zoom >= 1.05;
      if (wantAll !== showAllLabelsRef.current) {
        showAllLabelsRef.current = wantAll;
        cy.batch(() => {
          if (wantAll) {
            cy.nodes().addClass("show-all-labels");
          } else {
            cy.nodes().removeClass("show-all-labels");
          }
        });
      }
    });
  }, []);

  // Initialize single Cytoscape instance cleanly on mount
  useEffect(() => {
    const container = cyContainerRef.current;
    if (!container) return;

    const palette = readCanvasPalette();
    const cy = cytoscape({
      container,
      elements: [],
      style: buildCytoscapeStylesheet(palette),
      layout: { name: "preset" },
      minZoom: 0.2,
      maxZoom: 3.0,
      boxSelectionEnabled: true,
      selectionType: "additive",
      autoungrabify: false,
      pixelRatio: Math.min(2, window.devicePixelRatio || 1),
    });

    cyRef.current = cy;

    cy.on("pan zoom resize", () => {
      scheduleOverlaySync();
    });

    cy.on("tap", "node", (evt: EventObject) => {
      const nodeId = evt.target.id();
      const orig = evt.originalEvent as MouseEvent | undefined;
      const additive = Boolean(orig && (orig.shiftKey || orig.metaKey || orig.ctrlKey));
      const now = Date.now();
      const prevTap = lastTapRef.current;
      cy.nodes().unselect();
      if (!additive && prevTap && prevTap.nodeId === nodeId && now - prevTap.ts < 320) {
        lastTapRef.current = null;
        const nodeObj = allNodeByIdRef.current.get(nodeId);
        if (nodeObj) onDoubleClickNodeRef.current?.(nodeObj);
        return;
      }
      lastTapRef.current = { nodeId, ts: now };
      onSelectNodeRef.current(nodeId, additive);
    });

    cy.on("tap", (evt: EventObject) => {
      if (evt.target === cy) {
        const orig = evt.originalEvent as MouseEvent | undefined;
        const additive = Boolean(orig && (orig.shiftKey || orig.metaKey || orig.ctrlKey));
        cy.nodes().unselect();
        onSelectNodeRef.current(null, additive);
      }
    });

    cy.on("boxstart", () => {
      boxDraftRef.current = [];
    });

    cy.on("boxselect", "node", (evt: EventObject) => {
      if (!evt.target.hasClass("is-filtered-out")) {
        boxDraftRef.current.push(evt.target.id());
      }
    });

    cy.on("boxend", () => {
      window.setTimeout(() => {
        const currentCy = cyRef.current;
        if (!currentCy) return;
        const boxedIds = Array.from(new Set(boxDraftRef.current));
        boxDraftRef.current = [];
        if (boxedIds.length > 0) {
          onSelectNodeSetRef.current(boxedIds, false);
        }
        // Clear Cytoscape's internal selection so React `selectedNodeIds` remains single source of truth
        currentCy.nodes().unselect();
      }, 0);
    });

    cy.on("mouseover", "node", (evt: EventObject) => {
      const nodeId = evt.target.id();
      setHoveredNodeId(nodeId);
      const rp = evt.target.renderedPosition();
      setTooltipPos({ x: rp.x, y: rp.y });
    });

    cy.on("mouseout", "node", () => {
      setHoveredNodeId(null);
      setTooltipPos(null);
    });

    cy.on("drag", "node", (evt: EventObject) => {
      const nodeId = evt.target.id();
      const pos = evt.target.position();
      const existing = positionsRef.current.get(nodeId);
      if (existing) {
        existing.x = pos.x;
        existing.y = pos.y;
        existing.pinned = true;
      }
    });

    const ro =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(() => {
            cy.resize();
            scheduleOverlaySync();
          })
        : null;
    if (ro && wrapRef.current) {
      ro.observe(wrapRef.current);
    }

    return () => {
      if (overlayRafRef.current !== null) {
        window.cancelAnimationFrame(overlayRafRef.current);
        overlayRafRef.current = null;
      }
      ro?.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, [scheduleOverlaySync]);

  // Sync Cytoscape stylesheet on Zotero Light / Dark theme switches
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const palette = readCanvasPalette();
    cy.style(buildCytoscapeStylesheet(palette));
  }, [themeKey]);

  // Toggle lasso box-selection vs canvas drag-pan
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.userPanningEnabled(!lassoMode);
    cy.boxSelectionEnabled(true);
  }, [lassoMode]);

  // Sync elements & compute layout via `@dagrejs/dagre` (flow) / `d3-force` (force & timeline)
  const graphSignature = useMemo(
    () =>
      `${allNodes.map((n) => `${n.id}:${n.inLibrary ? 1 : 0}:${n.isSeed ? 1 : 0}`).join(",")}|${allEdges.length}`,
    [allNodes, allEdges],
  );

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;

    const isNewGraph = lastGraphSignatureRef.current !== graphSignature;
    const isLayoutSwitch = !isNewGraph && lastLayoutModeRef.current !== layoutMode;
    lastGraphSignatureRef.current = graphSignature;
    lastLayoutModeRef.current = layoutMode;

    const computed = computeCitationGraphLayout(allNodes, allEdges, layoutMode, {
      iterations: layoutMode === "force" ? 180 : undefined,
    });
    layoutRef.current = computed;
    positionsRef.current = computed.positions;

    if (isNewGraph || cy.nodes().length !== allNodes.length) {
      const nodeDefs: NodeDefinition[] = allNodes.map((node) => {
        const pos = computed.positions.get(node.id);
        const radius = pos?.radius ?? 12;
        const kind = node.isSeed ? "seed" : node.inLibrary ? "inlib" : "missing";
        const classes: string[] = [];
        if (prominentLabelIds.has(node.id)) classes.push("is-prominent");
        if (showAllLabelsRef.current) classes.push("show-all-labels");
        return {
          group: "nodes",
          data: {
            id: node.id,
            label: formatNodeShortLabel(node),
            diameter: Math.round(radius * 2),
            kind,
          },
          position: { x: pos?.x ?? 0, y: pos?.y ?? 0 },
          classes: classes.join(" "),
        };
      });

      const edgeDefs: EdgeDefinition[] = [];
      for (const edge of allEdges) {
        if (!allNodeById.has(edge.source) || !allNodeById.has(edge.target)) continue;
        const isDirect = edge.kind === "cites" || edge.kind === "cited_by";
        let role: "cites" | "cited_by" | "cite_other" | "related" = "related";
        if (isDirect) {
          const srcSeed = seedIdSet.has(edge.source);
          const tgtSeed = seedIdSet.has(edge.target);
          if (srcSeed && !tgtSeed) role = "cites";
          else if (!srcSeed && tgtSeed) role = "cited_by";
          else role = "cite_other";
        }
        edgeDefs.push({
          group: "edges",
          data: {
            id: edge.id,
            source: edge.source,
            target: edge.target,
            kind: edge.kind,
            role,
            weight: edge.weight,
          },
        });
      }

      cy.batch(() => {
        cy.elements().remove();
        cy.add([...nodeDefs, ...edgeDefs]);
      });

      cy.resize();
      const visibleEles = cy.nodes().filter((n) => visibleNodeIdSetRef.current.has(n.id()));
      cy.fit(visibleEles.length > 0 ? visibleEles : cy.elements(), 54);
      if (cy.zoom() > 1.35) {
        cy.zoom({
          level: 1.35,
          renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
        });
      }
      scheduleOverlaySync();
      return;
    }

    if (isLayoutSwitch) {
      cy.nodes().forEach((ele) => {
        const targetPos = computed.positions.get(ele.id());
        if (!targetPos) return;
        ele.stop(true, false);
        ele.animate(
          { position: { x: targetPos.x, y: targetPos.y } },
          { duration: 280, easing: "ease-out-cubic" },
        );
      });
      window.setTimeout(() => {
        const currentCy = cyRef.current;
        if (!currentCy) return;
        const vis = currentCy.nodes().filter((n) => !n.hasClass("is-filtered-out"));
        currentCy.animate(
          {
            fit: {
              eles: vis.length > 0 ? vis : currentCy.elements(),
              padding: 56,
            },
          },
          {
            duration: 240,
            easing: "ease-out-cubic",
            complete: () => scheduleOverlaySync(),
          },
        );
      }, 295);
    }
  }, [
    allNodes,
    allEdges,
    allNodeById,
    seedIdSet,
    prominentLabelIds,
    graphSignature,
    layoutMode,
    scheduleOverlaySync,
  ]);

  // Apply filter visibility cleanly without recomputing positions
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.nodes().forEach((n) => {
        if (visibleNodeIdSet.has(n.id())) n.removeClass("is-filtered-out");
        else n.addClass("is-filtered-out");
      });
      cy.edges().forEach((e) => {
        if (visibleEdgeIdSet.has(e.id())) e.removeClass("is-filtered-out");
        else e.addClass("is-filtered-out");
      });
    });
  }, [visibleNodeIdSet, visibleEdgeIdSet]);

  // Apply active / selected / hover ego-network directional highlighting
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const focusId = hoveredNodeId ?? activeNodeId;

    cy.batch(() => {
      cy.elements().removeClass(
        "is-active is-hovered is-selected is-neighbor is-dimmed focus-cites focus-cited-by focus-related",
      );

      for (const sid of selectedNodeIds) {
        const el = cy.getElementById(sid);
        if (el.nonempty()) el.addClass("is-selected");
      }
      if (activeNodeId) {
        const el = cy.getElementById(activeNodeId);
        if (el.nonempty()) el.addClass("is-active");
      }
      if (hoveredNodeId) {
        const el = cy.getElementById(hoveredNodeId);
        if (el.nonempty()) el.addClass("is-hovered");
      }

      if (focusId) {
        const focusEl = cy.getElementById(focusId);
        if (focusEl.nonempty() && !focusEl.hasClass("is-filtered-out")) {
          const connectedEdges = focusEl.connectedEdges().filter((e) => !e.hasClass("is-filtered-out"));
          const neighborNodes = connectedEdges
            .connectedNodes()
            .filter((n) => n.id() !== focusId && !n.hasClass("is-filtered-out"));

          neighborNodes.addClass("is-neighbor");

          connectedEdges.forEach((edge) => {
            const role = String(edge.data("role") ?? "");
            if (role === "related") {
              edge.addClass("focus-related");
            } else if (edge.source().id() === focusId) {
              // Direct citation edges are always oriented citing -> cited
              edge.addClass("focus-cites");
            } else {
              edge.addClass("focus-cited-by");
            }
          });

          const keepIds = new Set<string>([focusId, ...selectedNodeIds]);
          neighborNodes.forEach((n) => {
            keepIds.add(n.id());
          });
          const keepEdgeIds = new Set<string>();
          connectedEdges.forEach((e) => {
            keepEdgeIds.add(e.id());
          });

          cy.nodes().forEach((n) => {
            if (!keepIds.has(n.id())) n.addClass("is-dimmed");
          });
          cy.edges().forEach((e) => {
            if (!keepEdgeIds.has(e.id())) e.addClass("is-dimmed");
          });
        }
      }
    });
  }, [activeNodeId, hoveredNodeId, selectedNodeIds, visibleNodeIdSet, visibleEdgeIdSet]);

  // Expose imperative camera controls to GraphApp HUD
  useEffect(() => {
    if (!controlRef) return;
    controlRef.current = {
      zoomIn: () => {
        const cy = cyRef.current;
        if (!cy) return;
        const next = Math.min(3.0, cy.zoom() * 1.24);
        cy.animate(
          { zoom: { level: next, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } } },
          { duration: 200, easing: "ease-out-cubic" },
        );
      },
      zoomOut: () => {
        const cy = cyRef.current;
        if (!cy) return;
        const next = Math.max(0.2, cy.zoom() * 0.8);
        cy.animate(
          { zoom: { level: next, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } } },
          { duration: 200, easing: "ease-out-cubic" },
        );
      },
      fitToView: (animated = true) => {
        const cy = cyRef.current;
        if (!cy) return;
        const vis = cy.nodes().filter((n) => !n.hasClass("is-filtered-out"));
        const target = vis.length > 0 ? vis : cy.elements();
        if (animated) {
          cy.animate({ fit: { eles: target, padding: 54 } }, { duration: 260, easing: "ease-out-cubic" });
        } else {
          cy.fit(target, 54);
          scheduleOverlaySync();
        }
      },
      focusNode: (nodeId: string) => {
        const cy = cyRef.current;
        if (!cy) return;
        const el = cy.getElementById(nodeId);
        if (el.empty()) return;
        const targetZoom = Math.max(cy.zoom(), 1.05);
        cy.animate(
          { center: { eles: el }, zoom: targetZoom },
          { duration: 240, easing: "ease-out-cubic" },
        );
      },
    };
  }, [controlRef, scheduleOverlaySync]);

  const hoveredNode = hoveredNodeId ? allNodeById.get(hoveredNodeId) ?? null : null;
  const layout = layoutRef.current;

  const hoverDirectionTag = useMemo(() => {
    if (!hoveredNode || hoveredNode.isSeed) return null;
    const isRef = hoveredNode.relations.includes("reference");
    const isCit = hoveredNode.relations.includes("citation");
    if (isRef && isCit) return `${t("graph.tooltipRelRef")} · ${t("graph.tooltipRelCitedBy")}`;
    if (isRef) return t("graph.tooltipRelRef");
    if (isCit) return t("graph.tooltipRelCitedBy");
    return t("graph.tooltipRelRelated");
  }, [hoveredNode, t]);

  return (
    <div
      ref={wrapRef}
      class={`prism-graph-canvas-wrap ${lassoMode ? "is-lasso" : ""}`}
      data-layout-mode={layoutMode}
    >
      {/* Subtle Background Grid */}
      <div class="prism-graph-bg-pattern" aria-hidden="true" />

      {/* Cytoscape.js Mount Container */}
      <div ref={cyContainerRef} class="prism-graph-cy-container" />

      {/* Citation Flow Directional Column Headers (Left: References | Center: Seed | Right: Cited By) */}
      {layoutMode === "flow" && layout?.flowZones && (
        <div class="prism-graph-flow-zones" aria-hidden="true">
          {typeof layout.flowZones.referencesX === "number" && (
            <div
              class="prism-graph-flow-pill is-refs"
              style={{
                left: `${Math.max(108, Math.min(viewport.width - 108, layout.flowZones.referencesX * viewport.zoom + viewport.panX))}px`,
              }}
            >
              <span>← {t("graph.zoneReferences")}</span>
            </div>
          )}
          <div
            class="prism-graph-flow-pill is-seed"
            style={{
              left: `${Math.max(70, Math.min(viewport.width - 70, layout.flowZones.seedX * viewport.zoom + viewport.panX))}px`,
            }}
          >
            <span>◆ {t("graph.zoneSeed")}</span>
          </div>
          {typeof layout.flowZones.citationsX === "number" && (
            <div
              class="prism-graph-flow-pill is-cits"
              style={{
                left: `${Math.max(108, Math.min(viewport.width - 108, layout.flowZones.citationsX * viewport.zoom + viewport.panX))}px`,
              }}
            >
              <span>{t("graph.zoneCitedBy")} →</span>
            </div>
          )}
        </div>
      )}

      {/* Timeline Year Guides & Sticky Bottom Axis */}
      {layoutMode === "timeline" && layout?.timelineTicks && (
        <>
          <div class="prism-graph-timeline-guides" aria-hidden="true">
            <span class="prism-graph-timeline-dir is-older">← {t("graph.timelineOlder")}</span>
            <span class="prism-graph-timeline-dir is-newer">{t("graph.timelineNewer")} →</span>
            {layout.timelineTicks.map((tick) => {
              const sx = tick.x * viewport.zoom + viewport.panX;
              if (sx < -20 || sx > viewport.width + 20) return null;
              return (
                <div
                  key={tick.year}
                  class="prism-graph-timeline-line"
                  style={{ left: `${sx}px` }}
                />
              );
            })}
          </div>
          <div class="prism-graph-timeline-axis" aria-hidden="true">
            {layout.timelineTicks.map((tick) => {
              const sx = tick.x * viewport.zoom + viewport.panX;
              if (sx < 14 || sx > viewport.width - 14) return null;
              return (
                <span
                  key={tick.year}
                  class="prism-graph-timeline-tick"
                  style={{ left: `${sx}px` }}
                >
                  {tick.label}
                </span>
              );
            })}
            {typeof layout.undatedColumnX === "number" &&
              (() => {
                const ux = layout.undatedColumnX * viewport.zoom + viewport.panX;
                if (ux < 18 || ux > viewport.width - 18) return null;
                return (
                  <span class="prism-graph-timeline-tick" style={{ left: `${ux}px` }}>
                    {t("graph.undated")}
                  </span>
                );
              })()}
          </div>
        </>
      )}

      {/* Hover Tooltip */}
      {hoveredNode && tooltipPos && (
        <div
          class="prism-graph-tooltip"
          style={{
            left: `${Math.min(Math.max(12, tooltipPos.x + 16), Math.max(12, viewport.width - 304))}px`,
            top: `${Math.min(Math.max(12, tooltipPos.y - 12), Math.max(12, viewport.height - 134))}px`,
          }}
        >
          <div class="prism-graph-tooltip-title">{hoveredNode.title}</div>
          <div class="prism-graph-tooltip-meta">
            {hoveredNode.authors.length > 0 && (
              <span>{hoveredNode.authors.slice(0, 2).join(", ")}</span>
            )}
            {hoveredNode.year && <span>{hoveredNode.year}</span>}
            {hoveredNode.venue && <span>{hoveredNode.venue}</span>}
            {typeof hoveredNode.citationCount === "number" && (
              <span>
                {t("graph.citationsCount", {
                  count: hoveredNode.citationCount.toLocaleString(),
                })}
              </span>
            )}
          </div>
          <div class="prism-graph-tooltip-badges">
            {hoveredNode.isSeed && (
              <span class="prism-graph-pill is-seed">{t("graph.badgeSeed")}</span>
            )}
            {hoverDirectionTag && (
              <span
                class={`prism-graph-pill ${
                  hoveredNode.relations.includes("reference") &&
                  !hoveredNode.relations.includes("citation")
                    ? "is-ref"
                    : hoveredNode.relations.includes("citation") &&
                        !hoveredNode.relations.includes("reference")
                      ? "is-cit"
                      : "is-related"
                }`}
              >
                {hoverDirectionTag}
              </span>
            )}
            <span
              class={`prism-graph-pill ${hoveredNode.inLibrary ? "is-inlib" : "is-missing"}`}
            >
              {hoveredNode.inLibrary ? t("graph.badgeInLibrary") : t("graph.badgeMissing")}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
