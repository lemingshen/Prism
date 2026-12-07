import type {
  ContradictionRadarReport,
  PrismPaperBrief,
  ReadingPathLevel,
  ReadingPathPayload,
  ResearchCanvasBoard,
  ResearchCanvasClusterPlan,
  ResearchCanvasColorToken,
  ResearchCanvasEdge,
  ResearchCanvasEdgeRelation,
  ResearchCanvasEdgeSide,
  ResearchCanvasFrameKind,
  ResearchCanvasNode,
  ResearchCanvasNodeKind,
  ResearchCanvasStore,
  ResearchCanvasSynthesisMode,
  ResearchCanvasViewport,
} from "./types";

// ── Constants & Palette ──────────────────────────────────────────────────────

export const RESEARCH_CANVAS_SCHEMA_VERSION = 1 as const;
export const RESEARCH_CANVAS_MIN_ZOOM = 0.2;
export const RESEARCH_CANVAS_MAX_ZOOM = 2.5;
export const RESEARCH_CANVAS_DEFAULT_HISTORY_LIMIT = 60;

export const DEFAULT_NODE_DIMENSIONS: Record<
  ResearchCanvasNodeKind,
  { width: number; height: number }
> = {
  paper: { width: 304, height: 192 },
  quote: { width: 284, height: 162 },
  figure: { width: 320, height: 244 },
  note: { width: 276, height: 188 },
  frame: { width: 580, height: 400 },
};

export const CANVAS_COLOR_TOKENS: readonly ResearchCanvasColorToken[] = [
  "default",
  "blue",
  "green",
  "amber",
  "rose",
  "purple",
  "teal",
] as const;

export const CLUSTER_ROTATION_COLORS: readonly ResearchCanvasColorToken[] = [
  "blue",
  "teal",
  "purple",
  "amber",
  "green",
  "rose",
] as const;

export const EDGE_RELATION_OPTIONS: readonly ResearchCanvasEdgeRelation[] = [
  "extends",
  "refutes",
  "supports",
  "uses_dataset",
  "outperforms",
  "inspired_by",
  "custom",
] as const;

export const EDGE_RELATION_DEFAULT_LABELS: Record<ResearchCanvasEdgeRelation, string> = {
  extends: "extends",
  refutes: "refutes",
  supports: "supports",
  uses_dataset: "uses dataset",
  outperforms: "outperforms",
  inspired_by: "inspired by",
  custom: "relates to",
};

export const EDGE_RELATION_DEFAULT_COLORS: Record<
  ResearchCanvasEdgeRelation,
  ResearchCanvasColorToken
> = {
  extends: "blue",
  refutes: "rose",
  supports: "green",
  uses_dataset: "teal",
  outperforms: "amber",
  inspired_by: "purple",
  custom: "default",
};

export interface CanvasPaletteEntry {
  stroke: string;
  fillLight: string;
  fillDark: string;
  badgeTextLight: string;
  badgeTextDark: string;
  jsonCanvasColor?: string;
}

export const CANVAS_COLOR_PALETTE: Record<ResearchCanvasColorToken, CanvasPaletteEntry> = {
  default: {
    stroke: "#64748b",
    fillLight: "#ffffff",
    fillDark: "#1e222a",
    badgeTextLight: "#334155",
    badgeTextDark: "#cbd5e1",
    jsonCanvasColor: undefined,
  },
  blue: {
    stroke: "#3b82f6",
    fillLight: "#eff6ff",
    fillDark: "#17253d",
    badgeTextLight: "#1d4ed8",
    badgeTextDark: "#93c5fd",
    jsonCanvasColor: "#3b82f6",
  },
  green: {
    stroke: "#10b981",
    fillLight: "#ecfdf5",
    fillDark: "#132c24",
    badgeTextLight: "#047857",
    badgeTextDark: "#6ee7b7",
    jsonCanvasColor: "4",
  },
  amber: {
    stroke: "#f59e0b",
    fillLight: "#fffbeb",
    fillDark: "#302412",
    badgeTextLight: "#b45309",
    badgeTextDark: "#fcd34d",
    jsonCanvasColor: "2",
  },
  rose: {
    stroke: "#f43f5e",
    fillLight: "#fff1f2",
    fillDark: "#351720",
    badgeTextLight: "#be123c",
    badgeTextDark: "#fda4af",
    jsonCanvasColor: "1",
  },
  purple: {
    stroke: "#8b5cf6",
    fillLight: "#f5f3ff",
    fillDark: "#241b39",
    badgeTextLight: "#6d28d9",
    badgeTextDark: "#c4b5fd",
    jsonCanvasColor: "6",
  },
  teal: {
    stroke: "#14b8a6",
    fillLight: "#f0fdfa",
    fillDark: "#112b2b",
    badgeTextLight: "#0f766e",
    badgeTextDark: "#5eead4",
    jsonCanvasColor: "5",
  },
};

// ── UUID & Primitives ────────────────────────────────────────────────────────

let fallbackUuidCounter = 0;

export function generateCanvasUuid(): string {
  try {
    const g = globalThis as { crypto?: { randomUUID?: () => string } };
    if (g.crypto && typeof g.crypto.randomUUID === "function") {
      return g.crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  fallbackUuidCounter += 1;
  const rand = (len: number) =>
    Math.floor((Math.random() * 0.9 + 0.1) * Math.pow(16, len))
      .toString(16)
      .padStart(len, "0")
      .slice(0, len);
  const ts = Date.now().toString(16).slice(-8).padStart(8, "0");
  const seq = (fallbackUuidCounter & 0xfff).toString(16).padStart(3, "0");
  return `${ts}-${rand(4)}-4${seq}-a${rand(3)}-${rand(12)}`;
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(RESEARCH_CANVAS_MIN_ZOOM, Math.min(RESEARCH_CANVAS_MAX_ZOOM, zoom));
}

function finiteOr(val: unknown, fallback: number): number {
  const n = typeof val === "number" ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeColorToken(value: unknown): ResearchCanvasColorToken {
  if (typeof value === "string" && (CANVAS_COLOR_TOKENS as readonly string[]).includes(value)) {
    return value as ResearchCanvasColorToken;
  }
  return "default";
}

function sanitizeEdgeSide(value: unknown): ResearchCanvasEdgeSide {
  if (
    value === "auto" ||
    value === "top" ||
    value === "right" ||
    value === "bottom" ||
    value === "left"
  ) {
    return value;
  }
  return "auto";
}

function sanitizeEdgeRelation(value: unknown): ResearchCanvasEdgeRelation {
  if (
    typeof value === "string" &&
    (EDGE_RELATION_OPTIONS as readonly string[]).includes(value)
  ) {
    return value as ResearchCanvasEdgeRelation;
  }
  return "custom";
}

function sanitizeNodeKind(value: unknown): ResearchCanvasNodeKind {
  if (
    value === "paper" ||
    value === "quote" ||
    value === "figure" ||
    value === "note" ||
    value === "frame"
  ) {
    return value;
  }
  return "note";
}

function sanitizeFrameKind(value: unknown): ResearchCanvasFrameKind {
  if (value === "group" || value === "cluster" || value === "contradiction") {
    return value;
  }
  return "group";
}

// ── Factories & Sanitizers ───────────────────────────────────────────────────

export function createEmptyCanvasBoard(
  name = "Research Canvas",
  opts?: { id?: string; description?: string; collectionKey?: string; now?: number },
): ResearchCanvasBoard {
  const now = opts?.now ?? Date.now();
  return {
    id: opts?.id ?? generateCanvasUuid(),
    name: name.trim() || "Research Canvas",
    description: opts?.description,
    collectionKey: opts?.collectionKey,
    viewport: { panX: 80, panY: 80, zoom: 1 },
    nodes: [],
    edges: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function createEmptyCanvasStore(
  defaultBoardName = "Research Canvas",
  now = Date.now(),
): ResearchCanvasStore {
  const board = createEmptyCanvasBoard(defaultBoardName, { now });
  return {
    schemaVersion: RESEARCH_CANVAS_SCHEMA_VERSION,
    activeBoardId: board.id,
    boards: [board],
    updatedAt: now,
  };
}

export function createPaperNode(input: {
  id?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  itemKey: string;
  attachmentKey?: string;
  libraryID?: number;
  title: string;
  authors?: string[];
  year?: number;
  venue?: string;
  tags?: string[];
  doi?: string;
  abstractSnippet?: string;
  brief?: PrismPaperBrief | null;
  color?: ResearchCanvasColorToken;
  now?: number;
}): ResearchCanvasNode {
  const now = input.now ?? Date.now();
  return {
    id: input.id ?? generateCanvasUuid(),
    kind: "paper",
    x: Math.round(input.x),
    y: Math.round(input.y),
    width: Math.round(input.width ?? DEFAULT_NODE_DIMENSIONS.paper.width),
    height: Math.round(input.height ?? DEFAULT_NODE_DIMENSIONS.paper.height),
    color: input.color ?? "default",
    zIndex: 10,
    itemKey: input.itemKey,
    attachmentKey: input.attachmentKey,
    libraryID: input.libraryID,
    title: input.title.trim() || "Untitled Paper",
    authors: Array.isArray(input.authors) ? input.authors.filter(Boolean) : [],
    year: typeof input.year === "number" && Number.isFinite(input.year) ? input.year : undefined,
    venue: input.venue?.trim() || undefined,
    tags: Array.isArray(input.tags) ? input.tags.filter(Boolean).slice(0, 12) : [],
    doi: input.doi?.trim() || undefined,
    abstractSnippet: input.abstractSnippet?.trim() || undefined,
    brief: input.brief ?? null,
    briefExpanded: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function createQuoteNode(input: {
  id?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  quoteText: string;
  comment?: string;
  highlightColor?: string;
  itemKey?: string;
  attachmentKey?: string;
  libraryID?: number;
  annotationKey?: string;
  pageNumber?: number;
  pageIndex?: number;
  rects?: number[][];
  paperTitle?: string;
  authorYear?: string;
  color?: ResearchCanvasColorToken;
  now?: number;
}): ResearchCanvasNode {
  const now = input.now ?? Date.now();
  return {
    id: input.id ?? generateCanvasUuid(),
    kind: "quote",
    x: Math.round(input.x),
    y: Math.round(input.y),
    width: Math.round(input.width ?? DEFAULT_NODE_DIMENSIONS.quote.width),
    height: Math.round(input.height ?? DEFAULT_NODE_DIMENSIONS.quote.height),
    color: input.color ?? "amber",
    zIndex: 12,
    itemKey: input.itemKey,
    attachmentKey: input.attachmentKey,
    libraryID: input.libraryID,
    annotationKey: input.annotationKey,
    pageNumber: input.pageNumber,
    pageIndex: input.pageIndex,
    rects: input.rects,
    quoteText: input.quoteText.trim(),
    comment: input.comment?.trim() || undefined,
    highlightColor: input.highlightColor,
    paperTitle: input.paperTitle?.trim() || undefined,
    authorYear: input.authorYear?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  };
}

export function createFigureNode(input: {
  id?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  caption?: string;
  imageDataUrl?: string;
  itemKey?: string;
  attachmentKey?: string;
  libraryID?: number;
  annotationKey?: string;
  pageNumber?: number;
  pageIndex?: number;
  rects?: number[][];
  paperTitle?: string;
  authorYear?: string;
  color?: ResearchCanvasColorToken;
  now?: number;
}): ResearchCanvasNode {
  const now = input.now ?? Date.now();
  return {
    id: input.id ?? generateCanvasUuid(),
    kind: "figure",
    x: Math.round(input.x),
    y: Math.round(input.y),
    width: Math.round(input.width ?? DEFAULT_NODE_DIMENSIONS.figure.width),
    height: Math.round(input.height ?? DEFAULT_NODE_DIMENSIONS.figure.height),
    color: input.color ?? "teal",
    zIndex: 12,
    itemKey: input.itemKey,
    attachmentKey: input.attachmentKey,
    libraryID: input.libraryID,
    annotationKey: input.annotationKey,
    pageNumber: input.pageNumber,
    pageIndex: input.pageIndex,
    rects: input.rects,
    caption: input.caption?.trim() || "Figure / Equation Crop",
    imageDataUrl: input.imageDataUrl,
    paperTitle: input.paperTitle?.trim() || undefined,
    authorYear: input.authorYear?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  };
}

export function createNoteNode(input: {
  id?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  title?: string;
  markdown: string;
  color?: ResearchCanvasColorToken;
  now?: number;
}): ResearchCanvasNode {
  const now = input.now ?? Date.now();
  return {
    id: input.id ?? generateCanvasUuid(),
    kind: "note",
    x: Math.round(input.x),
    y: Math.round(input.y),
    width: Math.round(input.width ?? DEFAULT_NODE_DIMENSIONS.note.width),
    height: Math.round(input.height ?? DEFAULT_NODE_DIMENSIONS.note.height),
    color: input.color ?? "purple",
    zIndex: 14,
    title: input.title?.trim() || undefined,
    markdown: input.markdown,
    createdAt: now,
    updatedAt: now,
  };
}

export function createFrameNode(input: {
  id?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  frameLabel: string;
  frameKind?: ResearchCanvasFrameKind;
  frameSubtitle?: string;
  color?: ResearchCanvasColorToken;
  now?: number;
}): ResearchCanvasNode {
  const now = input.now ?? Date.now();
  const kind = input.frameKind ?? "group";
  return {
    id: input.id ?? generateCanvasUuid(),
    kind: "frame",
    x: Math.round(input.x),
    y: Math.round(input.y),
    width: Math.round(input.width ?? DEFAULT_NODE_DIMENSIONS.frame.width),
    height: Math.round(input.height ?? DEFAULT_NODE_DIMENSIONS.frame.height),
    color: input.color ?? (kind === "contradiction" ? "rose" : "blue"),
    zIndex: 1,
    frameLabel: input.frameLabel.trim() || "Group Frame",
    frameKind: kind,
    frameSubtitle: input.frameSubtitle?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  };
}

export function createCanvasEdge(input: {
  id?: string;
  fromNode: string;
  toNode: string;
  fromSide?: ResearchCanvasEdgeSide;
  toSide?: ResearchCanvasEdgeSide;
  relation?: ResearchCanvasEdgeRelation;
  label?: string;
  color?: ResearchCanvasColorToken;
  dashed?: boolean;
  now?: number;
}): ResearchCanvasEdge {
  const now = input.now ?? Date.now();
  const relation = input.relation ?? "extends";
  const label = (input.label ?? "").trim() || EDGE_RELATION_DEFAULT_LABELS[relation];
  return {
    id: input.id ?? generateCanvasUuid(),
    fromNode: input.fromNode,
    toNode: input.toNode,
    fromSide: input.fromSide ?? "auto",
    toSide: input.toSide ?? "auto",
    relation,
    label,
    color: input.color ?? EDGE_RELATION_DEFAULT_COLORS[relation],
    dashed: Boolean(input.dashed ?? relation === "inspired_by"),
    createdAt: now,
    updatedAt: now,
  };
}

export function sanitizeCanvasNode(raw: unknown, now = Date.now()): ResearchCanvasNode | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : generateCanvasUuid();
  const kind = sanitizeNodeKind(r.kind);
  const defaults = DEFAULT_NODE_DIMENSIONS[kind];
  const createdAt = finiteOr(r.createdAt, now);
  const updatedAt = finiteOr(r.updatedAt, createdAt);
  const deletedAt =
    typeof r.deletedAt === "number" && Number.isFinite(r.deletedAt) ? r.deletedAt : undefined;

  const rects = Array.isArray(r.rects)
    ? r.rects
        .filter((row): row is number[] => Array.isArray(row) && row.length >= 4)
        .map((row) => row.slice(0, 4).map((n) => finiteOr(n, 0)))
    : undefined;

  return {
    id,
    kind,
    x: Math.round(finiteOr(r.x, 0)),
    y: Math.round(finiteOr(r.y, 0)),
    width: Math.max(140, Math.round(finiteOr(r.width, defaults.width))),
    height: Math.max(96, Math.round(finiteOr(r.height, defaults.height))),
    color: sanitizeColorToken(r.color),
    zIndex: finiteOr(r.zIndex, kind === "frame" ? 1 : 10),
    itemKey: typeof r.itemKey === "string" && r.itemKey.trim() ? r.itemKey.trim() : undefined,
    attachmentKey:
      typeof r.attachmentKey === "string" && r.attachmentKey.trim()
        ? r.attachmentKey.trim()
        : undefined,
    libraryID:
      typeof r.libraryID === "number" && Number.isFinite(r.libraryID) ? r.libraryID : undefined,
    annotationKey:
      typeof r.annotationKey === "string" && r.annotationKey.trim()
        ? r.annotationKey.trim()
        : undefined,
    pageNumber:
      typeof r.pageNumber === "number" && Number.isFinite(r.pageNumber)
        ? Math.max(1, Math.round(r.pageNumber))
        : undefined,
    pageIndex:
      typeof r.pageIndex === "number" && Number.isFinite(r.pageIndex)
        ? Math.max(0, Math.round(r.pageIndex))
        : undefined,
    rects: rects && rects.length > 0 ? rects : undefined,
    title: typeof r.title === "string" ? r.title : undefined,
    authors: Array.isArray(r.authors)
      ? r.authors.filter((a): a is string => typeof a === "string" && Boolean(a.trim()))
      : undefined,
    year:
      typeof r.year === "number" && Number.isFinite(r.year)
        ? Math.round(r.year)
        : undefined,
    venue: typeof r.venue === "string" ? r.venue : undefined,
    tags: Array.isArray(r.tags)
      ? r.tags.filter((t): t is string => typeof t === "string" && Boolean(t.trim())).slice(0, 16)
      : undefined,
    doi: typeof r.doi === "string" ? r.doi : undefined,
    abstractSnippet: typeof r.abstractSnippet === "string" ? r.abstractSnippet : undefined,
    brief:
      r.brief && typeof r.brief === "object" ? (r.brief as PrismPaperBrief) : undefined,
    briefExpanded: typeof r.briefExpanded === "boolean" ? r.briefExpanded : undefined,
    quoteText: typeof r.quoteText === "string" ? r.quoteText : undefined,
    comment: typeof r.comment === "string" ? r.comment : undefined,
    highlightColor: typeof r.highlightColor === "string" ? r.highlightColor : undefined,
    paperTitle: typeof r.paperTitle === "string" ? r.paperTitle : undefined,
    authorYear: typeof r.authorYear === "string" ? r.authorYear : undefined,
    caption: typeof r.caption === "string" ? r.caption : undefined,
    imageDataUrl:
      typeof r.imageDataUrl === "string" && r.imageDataUrl.startsWith("data:image/")
        ? r.imageDataUrl
        : undefined,
    markdown: typeof r.markdown === "string" ? r.markdown : undefined,
    frameLabel: typeof r.frameLabel === "string" ? r.frameLabel : undefined,
    frameKind: r.frameKind ? sanitizeFrameKind(r.frameKind) : undefined,
    frameSubtitle: typeof r.frameSubtitle === "string" ? r.frameSubtitle : undefined,
    createdAt,
    updatedAt,
    deletedAt,
  };
}

export function sanitizeCanvasEdge(raw: unknown, now = Date.now()): ResearchCanvasEdge | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const fromNode = typeof r.fromNode === "string" ? r.fromNode.trim() : "";
  const toNode = typeof r.toNode === "string" ? r.toNode.trim() : "";
  if (!fromNode || !toNode || fromNode === toNode) return null;
  const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : generateCanvasUuid();
  const relation = sanitizeEdgeRelation(r.relation);
  const label =
    typeof r.label === "string" && r.label.trim()
      ? r.label.trim()
      : EDGE_RELATION_DEFAULT_LABELS[relation];
  const createdAt = finiteOr(r.createdAt, now);
  const updatedAt = finiteOr(r.updatedAt, createdAt);
  const deletedAt =
    typeof r.deletedAt === "number" && Number.isFinite(r.deletedAt) ? r.deletedAt : undefined;
  return {
    id,
    fromNode,
    toNode,
    fromSide: sanitizeEdgeSide(r.fromSide),
    toSide: sanitizeEdgeSide(r.toSide),
    relation,
    label,
    color: r.color ? sanitizeColorToken(r.color) : EDGE_RELATION_DEFAULT_COLORS[relation],
    dashed: typeof r.dashed === "boolean" ? r.dashed : relation === "inspired_by",
    createdAt,
    updatedAt,
    deletedAt,
  };
}

export function sanitizeCanvasBoard(raw: unknown, now = Date.now()): ResearchCanvasBoard | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id.trim() ? r.id.trim() : generateCanvasUuid();
  const name = typeof r.name === "string" && r.name.trim() ? r.name.trim() : "Research Canvas";
  const vpRaw = (r.viewport && typeof r.viewport === "object"
    ? r.viewport
    : {}) as Record<string, unknown>;
  const nodes: ResearchCanvasNode[] = [];
  const seenNodeIds = new Set<string>();
  if (Array.isArray(r.nodes)) {
    for (const item of r.nodes) {
      const node = sanitizeCanvasNode(item, now);
      if (node && !seenNodeIds.has(node.id)) {
        seenNodeIds.add(node.id);
        nodes.push(node);
      }
    }
  }
  const edges: ResearchCanvasEdge[] = [];
  const seenEdgeIds = new Set<string>();
  if (Array.isArray(r.edges)) {
    for (const item of r.edges) {
      const edge = sanitizeCanvasEdge(item, now);
      if (edge && !seenEdgeIds.has(edge.id)) {
        seenEdgeIds.add(edge.id);
        edges.push(edge);
      }
    }
  }
  const createdAt = finiteOr(r.createdAt, now);
  const updatedAt = finiteOr(r.updatedAt, createdAt);
  const deletedAt =
    typeof r.deletedAt === "number" && Number.isFinite(r.deletedAt) ? r.deletedAt : undefined;
  return {
    id,
    name,
    description: typeof r.description === "string" ? r.description : undefined,
    collectionKey: typeof r.collectionKey === "string" ? r.collectionKey : undefined,
    viewport: {
      panX: finiteOr(vpRaw.panX, 80),
      panY: finiteOr(vpRaw.panY, 80),
      zoom: clampZoom(finiteOr(vpRaw.zoom, 1)),
    },
    nodes,
    edges,
    createdAt,
    updatedAt,
    deletedAt,
  };
}

export function sanitizeCanvasStore(raw: unknown, now = Date.now()): ResearchCanvasStore {
  if (!raw || typeof raw !== "object") {
    return createEmptyCanvasStore("Research Canvas", now);
  }
  const r = raw as Record<string, unknown>;
  const boards: ResearchCanvasBoard[] = [];
  const seen = new Set<string>();
  if (Array.isArray(r.boards)) {
    for (const item of r.boards) {
      const board = sanitizeCanvasBoard(item, now);
      if (board && !seen.has(board.id)) {
        seen.add(board.id);
        boards.push(board);
      }
    }
  }
  const activeBoards = boards.filter((b) => !b.deletedAt);
  if (activeBoards.length === 0) {
    const fresh = createEmptyCanvasBoard("Research Canvas", { now });
    boards.push(fresh);
  }
  const requestedActive = typeof r.activeBoardId === "string" ? r.activeBoardId.trim() : "";
  const hasActive = boards.some((b) => !b.deletedAt && b.id === requestedActive);
  const activeBoardId = hasActive
    ? requestedActive
    : (boards.find((b) => !b.deletedAt)?.id ?? boards[0]?.id ?? "");
  return {
    schemaVersion: RESEARCH_CANVAS_SCHEMA_VERSION,
    activeBoardId,
    boards,
    updatedAt: finiteOr(r.updatedAt, now),
  };
}

export function getActiveCanvasNodes(board: ResearchCanvasBoard): ResearchCanvasNode[] {
  return board.nodes.filter((n) => !n.deletedAt);
}

export function getActiveCanvasEdges(board: ResearchCanvasBoard): ResearchCanvasEdge[] {
  const activeIds = new Set(board.nodes.filter((n) => !n.deletedAt).map((n) => n.id));
  return board.edges.filter(
    (e) => !e.deletedAt && activeIds.has(e.fromNode) && activeIds.has(e.toNode),
  );
}

// ── Undo / Redo History Stack ────────────────────────────────────────────────

export interface CanvasHistorySnapshot {
  nodes: ResearchCanvasNode[];
  edges: ResearchCanvasEdge[];
}

export interface CanvasHistoryState {
  past: CanvasHistorySnapshot[];
  future: CanvasHistorySnapshot[];
  maxSize: number;
}

function cloneSnapshot(board: Pick<ResearchCanvasBoard, "nodes" | "edges">): CanvasHistorySnapshot {
  return {
    nodes: board.nodes.map((n) => ({
      ...n,
      authors: n.authors ? [...n.authors] : undefined,
      tags: n.tags ? [...n.tags] : undefined,
      rects: n.rects ? n.rects.map((r) => [...r]) : undefined,
    })),
    edges: board.edges.map((e) => ({ ...e })),
  };
}

export function createCanvasHistory(
  maxSize = RESEARCH_CANVAS_DEFAULT_HISTORY_LIMIT,
): CanvasHistoryState {
  return {
    past: [],
    future: [],
    maxSize: Math.max(5, Math.min(200, maxSize)),
  };
}

export function pushCanvasHistory(
  history: CanvasHistoryState,
  beforeBoard: Pick<ResearchCanvasBoard, "nodes" | "edges">,
): CanvasHistoryState {
  const nextPast = [...history.past, cloneSnapshot(beforeBoard)];
  if (nextPast.length > history.maxSize) {
    nextPast.splice(0, nextPast.length - history.maxSize);
  }
  return {
    past: nextPast,
    future: [],
    maxSize: history.maxSize,
  };
}

export function undoCanvasHistory(
  history: CanvasHistoryState,
  currentBoard: ResearchCanvasBoard,
  now = Date.now(),
): { history: CanvasHistoryState; board: ResearchCanvasBoard } | null {
  if (history.past.length === 0) return null;
  const previous = history.past[history.past.length - 1];
  if (!previous) return null;
  const nextPast = history.past.slice(0, -1);
  const nextFuture = [cloneSnapshot(currentBoard), ...history.future].slice(0, history.maxSize);
  return {
    history: {
      past: nextPast,
      future: nextFuture,
      maxSize: history.maxSize,
    },
    board: {
      ...currentBoard,
      nodes: previous.nodes,
      edges: previous.edges,
      updatedAt: now,
    },
  };
}

export function redoCanvasHistory(
  history: CanvasHistoryState,
  currentBoard: ResearchCanvasBoard,
  now = Date.now(),
): { history: CanvasHistoryState; board: ResearchCanvasBoard } | null {
  if (history.future.length === 0) return null;
  const next = history.future[0];
  if (!next) return null;
  const nextFuture = history.future.slice(1);
  const nextPast = [...history.past, cloneSnapshot(currentBoard)].slice(-history.maxSize);
  return {
    history: {
      past: nextPast,
      future: nextFuture,
      maxSize: history.maxSize,
    },
    board: {
      ...currentBoard,
      nodes: next.nodes,
      edges: next.edges,
      updatedAt: now,
    },
  };
}

// ── Viewport Math, Frustum Culling & Geometry ────────────────────────────────

export interface CanvasRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasContainerSize {
  width: number;
  height: number;
}

export function screenToCanvasPoint(
  screenX: number,
  screenY: number,
  viewport: ResearchCanvasViewport,
): { x: number; y: number } {
  const z = clampZoom(viewport.zoom);
  return {
    x: (screenX - viewport.panX) / z,
    y: (screenY - viewport.panY) / z,
  };
}

export function canvasToScreenPoint(
  canvasX: number,
  canvasY: number,
  viewport: ResearchCanvasViewport,
): { x: number; y: number } {
  const z = clampZoom(viewport.zoom);
  return {
    x: canvasX * z + viewport.panX,
    y: canvasY * z + viewport.panY,
  };
}

export function getViewportWorldBounds(
  viewport: ResearchCanvasViewport,
  container: CanvasContainerSize,
  overscanPx = 320,
): { minX: number; minY: number; maxX: number; maxY: number } {
  const z = clampZoom(viewport.zoom);
  const padWorld = overscanPx / z;
  const minX = -viewport.panX / z - padWorld;
  const minY = -viewport.panY / z - padWorld;
  const maxX = (container.width - viewport.panX) / z + padWorld;
  const maxY = (container.height - viewport.panY) / z + padWorld;
  return { minX, minY, maxX, maxY };
}

export function getVisibleCanvasNodes(
  nodes: ResearchCanvasNode[],
  viewport: ResearchCanvasViewport,
  container: CanvasContainerSize,
  overscanPx = 320,
): ResearchCanvasNode[] {
  if (container.width <= 0 || container.height <= 0) {
    return nodes.filter((n) => !n.deletedAt);
  }
  const { minX, minY, maxX, maxY } = getViewportWorldBounds(viewport, container, overscanPx);
  return nodes.filter((n) => {
    if (n.deletedAt) return false;
    return (
      n.x + n.width >= minX &&
      n.x <= maxX &&
      n.y + n.height >= minY &&
      n.y <= maxY
    );
  });
}

export function getVisibleCanvasEdges(
  edges: ResearchCanvasEdge[],
  nodeById: Map<string, ResearchCanvasNode>,
  viewport: ResearchCanvasViewport,
  container: CanvasContainerSize,
  overscanPx = 320,
): ResearchCanvasEdge[] {
  if (container.width <= 0 || container.height <= 0) {
    return edges.filter((e) => !e.deletedAt && nodeById.has(e.fromNode) && nodeById.has(e.toNode));
  }
  const { minX, minY, maxX, maxY } = getViewportWorldBounds(viewport, container, overscanPx);
  return edges.filter((e) => {
    if (e.deletedAt) return false;
    const from = nodeById.get(e.fromNode);
    const to = nodeById.get(e.toNode);
    if (!from || !to || from.deletedAt || to.deletedAt) return false;
    const edgeMinX = Math.min(from.x, to.x);
    const edgeMaxX = Math.max(from.x + from.width, to.x + to.width);
    const edgeMinY = Math.min(from.y, to.y);
    const edgeMaxY = Math.max(from.y + from.height, to.y + to.height);
    return edgeMaxX >= minX && edgeMinX <= maxX && edgeMaxY >= minY && edgeMinY <= maxY;
  });
}

export function getNodesBounds(nodes: ResearchCanvasNode[]): CanvasRect | null {
  const active = nodes.filter((n) => !n.deletedAt);
  if (active.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of active) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
    if (n.y + n.height > maxY) maxY = n.y + n.height;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function computeFitViewport(
  nodes: ResearchCanvasNode[],
  containerWidth: number,
  containerHeight: number,
  padding = 72,
): ResearchCanvasViewport {
  const bounds = getNodesBounds(nodes);
  if (!bounds || containerWidth <= 0 || containerHeight <= 0) {
    return { panX: 80, panY: 80, zoom: 1 };
  }
  const availW = Math.max(120, containerWidth - padding * 2);
  const availH = Math.max(120, containerHeight - padding * 2);
  const zoom = clampZoom(Math.min(availW / bounds.width, availH / bounds.height, 1.15));
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  return {
    zoom,
    panX: Math.round(containerWidth / 2 - cx * zoom),
    panY: Math.round(containerHeight / 2 - cy * zoom),
  };
}

export function getNodesInMarquee(
  nodes: ResearchCanvasNode[],
  marquee: CanvasRect,
): string[] {
  const left = Math.min(marquee.x, marquee.x + marquee.width);
  const right = Math.max(marquee.x, marquee.x + marquee.width);
  const top = Math.min(marquee.y, marquee.y + marquee.height);
  const bottom = Math.max(marquee.y, marquee.y + marquee.height);
  const ids: string[] = [];
  for (const n of nodes) {
    if (n.deletedAt) continue;
    const intersects =
      n.x + n.width >= left && n.x <= right && n.y + n.height >= top && n.y <= bottom;
    if (intersects) ids.push(n.id);
  }
  return ids;
}

export function findNodesInsideFrame(
  frame: ResearchCanvasNode,
  nodes: ResearchCanvasNode[],
): ResearchCanvasNode[] {
  if (frame.kind !== "frame") return [];
  const fLeft = frame.x;
  const fRight = frame.x + frame.width;
  const fTop = frame.y;
  const fBottom = frame.y + frame.height;
  return nodes.filter((n) => {
    if (n.deletedAt || n.id === frame.id || n.kind === "frame") return false;
    const cx = n.x + n.width / 2;
    const cy = n.y + n.height / 2;
    return cx >= fLeft && cx <= fRight && cy >= fTop && cy <= fBottom;
  });
}

export function computeFrameBoundsForNodes(
  nodes: ResearchCanvasNode[],
  paddingX = 36,
  paddingTop = 58,
  paddingBottom = 34,
): CanvasRect {
  const bounds = getNodesBounds(nodes);
  if (!bounds) {
    return {
      x: 0,
      y: 0,
      width: DEFAULT_NODE_DIMENSIONS.frame.width,
      height: DEFAULT_NODE_DIMENSIONS.frame.height,
    };
  }
  return {
    x: Math.round(bounds.x - paddingX),
    y: Math.round(bounds.y - paddingTop),
    width: Math.round(bounds.width + paddingX * 2),
    height: Math.round(bounds.height + paddingTop + paddingBottom),
  };
}

// ── Alignment Snap Guides ────────────────────────────────────────────────────

export interface CanvasSnapGuide {
  orientation: "vertical" | "horizontal";
  position: number;
  from: number;
  to: number;
}

export function computeNodeSnap(
  moving: CanvasRect,
  otherNodes: ResearchCanvasNode[],
  threshold = 7,
): { x: number; y: number; guides: CanvasSnapGuide[] } {
  let snappedX = moving.x;
  let snappedY = moving.y;
  let bestDx = threshold + 1;
  let bestDy = threshold + 1;
  let vGuide: CanvasSnapGuide | null = null;
  let hGuide: CanvasSnapGuide | null = null;

  const mLeft = moving.x;
  const mCenterX = moving.x + moving.width / 2;
  const mRight = moving.x + moving.width;
  const mTop = moving.y;
  const mCenterY = moving.y + moving.height / 2;
  const mBottom = moving.y + moving.height;

  for (const o of otherNodes) {
    if (o.deletedAt) continue;
    const oLeft = o.x;
    const oCenterX = o.x + o.width / 2;
    const oRight = o.x + o.width;
    const oTop = o.y;
    const oCenterY = o.y + o.height / 2;
    const oBottom = o.y + o.height;

    const xPairs: Array<[number, number, number]> = [
      [mLeft, oLeft, oLeft],
      [mCenterX, oCenterX, oCenterX - moving.width / 2],
      [mRight, oRight, oRight - moving.width],
      [mLeft, oRight, oRight],
      [mRight, oLeft, oLeft - moving.width],
    ];
    for (const [mVal, oVal, targetX] of xPairs) {
      const dist = Math.abs(mVal - oVal);
      if (dist <= threshold && dist < bestDx) {
        bestDx = dist;
        snappedX = Math.round(targetX);
        vGuide = {
          orientation: "vertical",
          position: Math.round(oVal),
          from: Math.round(Math.min(mTop, oTop) - 24),
          to: Math.round(Math.max(mBottom, oBottom) + 24),
        };
      }
    }

    const yPairs: Array<[number, number, number]> = [
      [mTop, oTop, oTop],
      [mCenterY, oCenterY, oCenterY - moving.height / 2],
      [mBottom, oBottom, oBottom - moving.height],
      [mTop, oBottom, oBottom],
      [mBottom, oTop, oTop - moving.height],
    ];
    for (const [mVal, oVal, targetY] of yPairs) {
      const dist = Math.abs(mVal - oVal);
      if (dist <= threshold && dist < bestDy) {
        bestDy = dist;
        snappedY = Math.round(targetY);
        hGuide = {
          orientation: "horizontal",
          position: Math.round(oVal),
          from: Math.round(Math.min(mLeft, oLeft) - 24),
          to: Math.round(Math.max(mRight, oRight) + 24),
        };
      }
    }
  }

  const guides: CanvasSnapGuide[] = [];
  if (vGuide) guides.push(vGuide);
  if (hGuide) guides.push(hGuide);
  return { x: snappedX, y: snappedY, guides };
}

// ── Curved Directional Edge Geometry ─────────────────────────────────────────

export type ConcreteEdgeSide = "top" | "right" | "bottom" | "left";

export function resolveEdgeAnchorSides(
  fromNode: Pick<ResearchCanvasNode, "x" | "y" | "width" | "height">,
  toNode: Pick<ResearchCanvasNode, "x" | "y" | "width" | "height">,
  fromSide: ResearchCanvasEdgeSide,
  toSide: ResearchCanvasEdgeSide,
): { from: ConcreteEdgeSide; to: ConcreteEdgeSide } {
  const fromCx = fromNode.x + fromNode.width / 2;
  const fromCy = fromNode.y + fromNode.height / 2;
  const toCx = toNode.x + toNode.width / 2;
  const toCy = toNode.y + toNode.height / 2;
  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  let resolvedFrom: ConcreteEdgeSide;
  let resolvedTo: ConcreteEdgeSide;
  if (Math.abs(dx) >= Math.abs(dy)) {
    resolvedFrom = dx >= 0 ? "right" : "left";
    resolvedTo = dx >= 0 ? "left" : "right";
  } else {
    resolvedFrom = dy >= 0 ? "bottom" : "top";
    resolvedTo = dy >= 0 ? "top" : "bottom";
  }
  return {
    from: fromSide === "auto" ? resolvedFrom : fromSide,
    to: toSide === "auto" ? resolvedTo : toSide,
  };
}

export function getNodeSidePoint(
  node: Pick<ResearchCanvasNode, "x" | "y" | "width" | "height">,
  side: ConcreteEdgeSide,
): { x: number; y: number } {
  switch (side) {
    case "top":
      return { x: node.x + node.width / 2, y: node.y };
    case "right":
      return { x: node.x + node.width, y: node.y + node.height / 2 };
    case "bottom":
      return { x: node.x + node.width / 2, y: node.y + node.height };
    case "left":
      return { x: node.x, y: node.y + node.height / 2 };
  }
}

function sideNormal(side: ConcreteEdgeSide): { nx: number; ny: number } {
  switch (side) {
    case "top":
      return { nx: 0, ny: -1 };
    case "right":
      return { nx: 1, ny: 0 };
    case "bottom":
      return { nx: 0, ny: 1 };
    case "left":
      return { nx: -1, ny: 0 };
  }
}

export interface CanvasEdgeGeometry {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  pathD: string;
  labelX: number;
  labelY: number;
  resolvedFromSide: ConcreteEdgeSide;
  resolvedToSide: ConcreteEdgeSide;
}

export function computeEdgeGeometry(
  fromNode: Pick<ResearchCanvasNode, "x" | "y" | "width" | "height">,
  toNode: Pick<ResearchCanvasNode, "x" | "y" | "width" | "height">,
  edge: Pick<ResearchCanvasEdge, "fromSide" | "toSide">,
): CanvasEdgeGeometry {
  const { from, to } = resolveEdgeAnchorSides(fromNode, toNode, edge.fromSide, edge.toSide);
  const start = getNodeSidePoint(fromNode, from);
  const end = getNodeSidePoint(toNode, to);
  const dist = Math.hypot(end.x - start.x, end.y - start.y);
  const tangent = Math.max(48, Math.min(180, dist * 0.36));
  const n1 = sideNormal(from);
  const n2 = sideNormal(to);
  const c1x = start.x + n1.nx * tangent;
  const c1y = start.y + n1.ny * tangent;
  const c2x = end.x + n2.nx * tangent;
  const c2y = end.y + n2.ny * tangent;
  const pathD = `M ${Math.round(start.x)} ${Math.round(start.y)} C ${Math.round(c1x)} ${Math.round(c1y)}, ${Math.round(c2x)} ${Math.round(c2y)}, ${Math.round(end.x)} ${Math.round(end.y)}`;
  // Cubic Bézier midpoint at t = 0.5
  const labelX = 0.125 * start.x + 0.375 * c1x + 0.375 * c2x + 0.125 * end.x;
  const labelY = 0.125 * start.y + 0.375 * c1y + 0.375 * c2y + 0.125 * end.y;
  return {
    startX: start.x,
    startY: start.y,
    endX: end.x,
    endY: end.y,
    c1x,
    c1y,
    c2x,
    c2y,
    pathD,
    labelX,
    labelY,
    resolvedFromSide: from,
    resolvedToSide: to,
  };
}

export function computeLiveConnectCurvePath(
  fromX: number,
  fromY: number,
  fromSide: ConcreteEdgeSide,
  toX: number,
  toY: number,
): string {
  const dist = Math.hypot(toX - fromX, toY - fromY);
  const tangent = Math.max(40, Math.min(160, dist * 0.38));
  const n1 = sideNormal(fromSide);
  const c1x = fromX + n1.nx * tangent;
  const c1y = fromY + n1.ny * tangent;
  const dx = toX - fromX;
  const dy = toY - fromY;
  const c2x = Math.abs(dx) >= Math.abs(dy) ? toX - Math.sign(dx || 1) * tangent * 0.55 : toX;
  const c2y = Math.abs(dy) > Math.abs(dx) ? toY - Math.sign(dy || 1) * tangent * 0.55 : toY;
  return `M ${Math.round(fromX)} ${Math.round(fromY)} C ${Math.round(c1x)} ${Math.round(c1y)}, ${Math.round(c2x)} ${Math.round(c2y)}, ${Math.round(toX)} ${Math.round(toY)}`;
}

export function searchCanvasNodes(nodes: ResearchCanvasNode[], query: string): ResearchCanvasNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return nodes.filter((n) => {
    if (n.deletedAt) return false;
    const haystack = [
      n.title,
      n.authors?.join(" "),
      n.year ? String(n.year) : "",
      n.venue,
      n.tags?.join(" "),
      n.brief?.problem,
      n.brief?.method,
      n.brief?.keyResults?.join(" "),
      n.quoteText,
      n.comment,
      n.paperTitle,
      n.authorYear,
      n.caption,
      n.markdown,
      n.frameLabel,
      n.frameSubtitle,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

// ── Spatial Auto-Layouts (Grid, Timeline, Clusters) ──────────────────────────

export function layoutNodesGrid(
  nodes: ResearchCanvasNode[],
  opts?: {
    originX?: number;
    originY?: number;
    columns?: number;
    gapX?: number;
    gapY?: number;
    now?: number;
  },
): ResearchCanvasNode[] {
  const originX = opts?.originX ?? 80;
  const originY = opts?.originY ?? 80;
  const gapX = opts?.gapX ?? 36;
  const gapY = opts?.gapY ?? 36;
  const now = opts?.now ?? Date.now();
  const nonFrames = nodes.filter((n) => !n.deletedAt && n.kind !== "frame");
  const cols =
    opts?.columns ?? Math.max(1, Math.min(4, Math.ceil(Math.sqrt(Math.max(1, nonFrames.length)))));

  const colWidths = new Array<number>(cols).fill(310);
  const rowCount = Math.ceil(nonFrames.length / cols);
  const rowHeights = new Array<number>(rowCount).fill(190);

  nonFrames.forEach((n, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    colWidths[c] = Math.max(colWidths[c] ?? 310, n.width);
    rowHeights[r] = Math.max(rowHeights[r] ?? 190, n.height);
  });

  const colX: number[] = [];
  let cursorX = originX;
  for (let c = 0; c < cols; c++) {
    colX.push(cursorX);
    cursorX += (colWidths[c] ?? 310) + gapX;
  }
  const rowY: number[] = [];
  let cursorY = originY;
  for (let r = 0; r < rowCount; r++) {
    rowY.push(cursorY);
    cursorY += (rowHeights[r] ?? 190) + gapY;
  }

  const posById = new Map<string, { x: number; y: number }>();
  nonFrames.forEach((n, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    posById.set(n.id, { x: Math.round(colX[c] ?? originX), y: Math.round(rowY[r] ?? originY) });
  });

  return nodes.map((n) => {
    const pos = posById.get(n.id);
    if (!pos) return n;
    return { ...n, x: pos.x, y: pos.y, updatedAt: now };
  });
}

export function layoutNodesTimeline(
  nodes: ResearchCanvasNode[],
  opts?: { originX?: number; originY?: number; gapX?: number; gapY?: number; now?: number },
): ResearchCanvasNode[] {
  const originX = opts?.originX ?? 80;
  const originY = opts?.originY ?? 80;
  const gapX = opts?.gapX ?? 56;
  const gapY = opts?.gapY ?? 28;
  const now = opts?.now ?? Date.now();

  const active = nodes.filter((n) => !n.deletedAt && n.kind !== "frame");
  const paperYearByKey = new Map<string, number>();
  for (const n of active) {
    if (n.kind === "paper" && n.itemKey && typeof n.year === "number") {
      paperYearByKey.set(n.itemKey, n.year);
    }
  }

  const buckets = new Map<number, ResearchCanvasNode[]>();
  const undated: ResearchCanvasNode[] = [];
  for (const n of active) {
    const year =
      typeof n.year === "number"
        ? n.year
        : n.itemKey && paperYearByKey.has(n.itemKey)
          ? paperYearByKey.get(n.itemKey)
          : undefined;
    if (typeof year === "number" && Number.isFinite(year)) {
      const list = buckets.get(year) ?? [];
      list.push(n);
      buckets.set(year, list);
    } else {
      undated.push(n);
    }
  }

  const sortedYears = Array.from(buckets.keys()).sort((a, b) => a - b);
  const columns: ResearchCanvasNode[][] = sortedYears.map((y) => {
    const list = buckets.get(y) ?? [];
    // Papers at top of column, quotes/figures below
    return list.sort((a, b) => {
      const rank = (k: ResearchCanvasNodeKind) =>
        k === "paper" ? 0 : k === "figure" ? 1 : k === "quote" ? 2 : 3;
      return rank(a.kind) - rank(b.kind);
    });
  });
  if (undated.length > 0) columns.push(undated);

  const posById = new Map<string, { x: number; y: number }>();
  let cursorX = originX;
  for (const col of columns) {
    let maxW = 290;
    let cursorY = originY;
    for (const n of col) {
      posById.set(n.id, { x: Math.round(cursorX), y: Math.round(cursorY) });
      maxW = Math.max(maxW, n.width);
      cursorY += n.height + gapY;
    }
    cursorX += maxW + gapX;
  }

  return nodes.map((n) => {
    const pos = posById.get(n.id);
    if (!pos) return n;
    return { ...n, x: pos.x, y: pos.y, updatedAt: now };
  });
}

export function applyClustersToBoard(
  board: ResearchCanvasBoard,
  clusters: ResearchCanvasClusterPlan[],
  opts?: { originX?: number; originY?: number; now?: number },
): ResearchCanvasBoard {
  if (clusters.length === 0) return board;
  const now = opts?.now ?? Date.now();

  const clusteredNodeIds = new Set<string>();
  for (const cl of clusters) {
    for (const id of cl.nodeIds) clusteredNodeIds.add(id);
  }
  const clusteredMembers = board.nodes.filter(
    (n) => !n.deletedAt && clusteredNodeIds.has(n.id),
  );
  const subsetBounds = getNodesBounds(clusteredMembers);
  const originX = opts?.originX ?? (subsetBounds ? Math.round(subsetBounds.x) : 80);
  const originY = opts?.originY ?? (subsetBounds ? Math.round(subsetBounds.y) : 80);

  const nodeMap = new Map(board.nodes.map((n) => [n.id, n]));
  const updatedPos = new Map<string, { x: number; y: number; color: ResearchCanvasColorToken }>();
  const newFrames: ResearchCanvasNode[] = [];

  const colsPerRow = clusters.length <= 2 ? clusters.length : Math.min(3, Math.ceil(Math.sqrt(clusters.length)));
  const clusterGapX = 64;
  const clusterGapY = 64;
  const cardGapX = 24;
  const cardGapY = 24;
  const padX = 32;
  const padTop = 64;
  const padBottom = 32;

  interface ClusterBox {
    plan: ResearchCanvasClusterPlan;
    members: ResearchCanvasNode[];
    innerCols: number;
    width: number;
    height: number;
    offsets: Array<{ id: string; dx: number; dy: number }>;
  }

  const boxes: ClusterBox[] = [];
  for (const plan of clusters) {
    const members = plan.nodeIds
      .map((id) => nodeMap.get(id))
      .filter((n): n is ResearchCanvasNode => Boolean(n && !n.deletedAt && n.kind !== "frame"));
    if (members.length === 0) continue;
    const innerCols = members.length <= 2 ? members.length : Math.min(2, Math.ceil(Math.sqrt(members.length)));
    const innerRows = Math.ceil(members.length / innerCols);
    const colW = new Array<number>(innerCols).fill(290);
    const rowH = new Array<number>(innerRows).fill(185);
    members.forEach((m, i) => {
      const c = i % innerCols;
      const r = Math.floor(i / innerCols);
      colW[c] = Math.max(colW[c] ?? 290, m.width);
      rowH[r] = Math.max(rowH[r] ?? 185, m.height);
    });
    const colOffsets: number[] = [];
    let cx = padX;
    for (let c = 0; c < innerCols; c++) {
      colOffsets.push(cx);
      cx += (colW[c] ?? 290) + cardGapX;
    }
    const rowOffsets: number[] = [];
    let cy = padTop;
    for (let r = 0; r < innerRows; r++) {
      rowOffsets.push(cy);
      cy += (rowH[r] ?? 185) + cardGapY;
    }
    const totalW = cx - cardGapX + padX;
    const totalH = cy - cardGapY + padBottom;
    const offsets = members.map((m, i) => ({
      id: m.id,
      dx: colOffsets[i % innerCols] ?? padX,
      dy: rowOffsets[Math.floor(i / innerCols)] ?? padTop,
    }));
    boxes.push({
      plan,
      members,
      innerCols,
      width: totalW,
      height: totalH,
      offsets,
    });
  }

  let rowY = originY;
  for (let i = 0; i < boxes.length; i += colsPerRow) {
    const rowBoxes = boxes.slice(i, i + colsPerRow);
    let colX = originX;
    let maxRowH = 0;
    for (const box of rowBoxes) {
      const frameNode = createFrameNode({
        x: colX,
        y: rowY,
        width: box.width,
        height: box.height,
        frameLabel: box.plan.label,
        frameKind: "cluster",
        frameSubtitle: box.plan.subtitle,
        color: box.plan.color,
        now,
      });
      newFrames.push(frameNode);
      for (const off of box.offsets) {
        updatedPos.set(off.id, {
          x: Math.round(colX + off.dx),
          y: Math.round(rowY + off.dy),
          color: box.plan.color,
        });
      }
      colX += box.width + clusterGapX;
      maxRowH = Math.max(maxRowH, box.height);
    }
    rowY += maxRowH + clusterGapY;
  }

  // Tombstone prior auto-cluster frames that only wrapped the re-clustered nodes
  const nextNodes: ResearchCanvasNode[] = board.nodes.map((n) => {
    if (!n.deletedAt && n.kind === "frame" && n.frameKind === "cluster") {
      const inside = findNodesInsideFrame(n, board.nodes);
      const overlapsClustered =
        inside.length === 0 || inside.some((member) => clusteredNodeIds.has(member.id));
      if (overlapsClustered) {
        return { ...n, deletedAt: now, updatedAt: now };
      }
    }
    const pos = updatedPos.get(n.id);
    if (pos) {
      return { ...n, x: pos.x, y: pos.y, color: pos.color, updatedAt: now };
    }
    return n;
  });

  // Insert frames before cards for natural stacking order
  return {
    ...board,
    nodes: [...newFrames, ...nextNodes],
    updatedAt: now,
  };
}

// ── Local Semantic / TF-IDF Clustering & LLM Cluster Naming ──────────────────

const STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "into", "over", "under", "using",
  "based", "via", "towards", "toward", "study", "analysis", "approach", "method", "methods",
  "model", "models", "learning", "paper", "system", "framework", "new", "novel", "are",
  "was", "were", "can", "may", "our", "their", "its", "not", "all", "more", "most", "than",
  "when", "where", "which", "while", "what", "how", "have", "has", "had", "been", "being",
  "between", "across", "within", "through", "about", "after", "before", "during", "without",
]);

export function tokenizeCanvasText(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];
  const latin = lower.match(/[a-z][a-z0-9-]{2,}/g) ?? [];
  for (const tok of latin) {
    const clean = tok.replace(/^-+|-+$/g, "");
    if (clean.length >= 3 && !STOPWORDS.has(clean)) {
      tokens.push(clean);
    }
  }
  const cjkRuns = lower.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    for (let i = 0; i < run.length - 1; i++) {
      tokens.push(run.slice(i, i + 2));
    }
  }
  return tokens;
}

function getNodeClusterText(node: ResearchCanvasNode): string {
  const parts: string[] = [];
  if (node.title) parts.push(node.title);
  if (node.venue) parts.push(node.venue);
  if (node.tags && node.tags.length > 0) parts.push(node.tags.join(" "));
  if (node.brief?.problem) parts.push(node.brief.problem);
  if (node.brief?.method) parts.push(node.brief.method);
  if (node.brief?.keyResults?.length) parts.push(node.brief.keyResults.join(" "));
  if (node.abstractSnippet) parts.push(node.abstractSnippet);
  if (node.quoteText) parts.push(node.quoteText);
  if (node.caption) parts.push(node.caption);
  if (node.markdown) parts.push(node.markdown);
  return parts.join(" ");
}

function cosineDense(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    na += av * av;
    nb += bv * bv;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}

function buildTfIdfVectors(nodes: ResearchCanvasNode[]): number[][] {
  const tokenized = nodes.map((n) => tokenizeCanvasText(getNodeClusterText(n)));
  const df = new Map<string, number>();
  for (const toks of tokenized) {
    const unique = new Set(toks);
    for (const t of unique) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
  }
  const vocab = Array.from(df.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 256)
    .map(([term]) => term);
  const indexByTerm = new Map(vocab.map((t, i) => [t, i]));
  const docCount = Math.max(1, nodes.length);

  return tokenized.map((toks) => {
    const vec = new Array<number>(vocab.length).fill(0);
    if (toks.length === 0 || vocab.length === 0) return vec;
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    let norm = 0;
    for (const [term, count] of tf.entries()) {
      const idx = indexByTerm.get(term);
      if (idx === undefined) continue;
      const idf = Math.log(1 + docCount / (1 + (df.get(term) ?? 1)));
      const w = (count / toks.length) * idf;
      vec[idx] = w;
      norm += w * w;
    }
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < vec.length; i++) vec[i] = (vec[i] ?? 0) / norm;
    }
    return vec;
  });
}

function titleCaseToken(tok: string): string {
  if (!tok) return tok;
  if (/^[a-z0-9-]+$/i.test(tok) && tok.length <= 4 && tok === tok.toUpperCase()) return tok;
  return tok.charAt(0).toUpperCase() + tok.slice(1);
}

function deriveLocalClusterTitle(members: ResearchCanvasNode[], fallbackIndex: number): {
  label: string;
  subtitle: string;
} {
  const tagCounts = new Map<string, number>();
  const termCounts = new Map<string, number>();
  for (const m of members) {
    for (const tag of m.tags ?? []) {
      const clean = tag.trim();
      if (clean && !clean.startsWith("_")) {
        tagCounts.set(clean, (tagCounts.get(clean) ?? 0) + 2);
      }
    }
    for (const tok of new Set(tokenizeCanvasText(getNodeClusterText(m)))) {
      termCounts.set(tok, (termCounts.get(tok) ?? 0) + 1);
    }
  }
  const topTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 2)
    .map(([t]) => t);
  const topTerms = Array.from(termCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([t]) => titleCaseToken(t));

  const label =
    topTags.length >= 2
      ? `${topTags[0]} & ${topTags[1]}`
      : topTags.length === 1 && topTerms.length > 0
        ? `${topTags[0]} · ${topTerms[0]}`
        : topTerms.length >= 2
          ? `${topTerms[0]} & ${topTerms[1]}`
          : topTerms.length === 1
            ? `${topTerms[0]} Cluster`
            : `Theme Cluster ${fallbackIndex + 1}`;
  const years = members
    .map((m) => m.year)
    .filter((y): y is number => typeof y === "number" && Number.isFinite(y));
  const yearRange =
    years.length > 0
      ? Math.min(...years) === Math.max(...years)
        ? `${Math.min(...years)}`
        : `${Math.min(...years)}–${Math.max(...years)}`
      : "";
  const subtitle = yearRange
    ? `${members.length} items · ${yearRange}`
    : `${members.length} items`;
  return { label, subtitle };
}

export function clusterCanvasPapersLocal(
  nodes: ResearchCanvasNode[],
  semanticVectorsByItemKey?: Map<string, number[]> | Record<string, number[]>,
  desiredClusterCount?: number,
): { clusters: ResearchCanvasClusterPlan[]; usedSemanticVectors: boolean } {
  const candidates = nodes
    .filter((n) => !n.deletedAt && n.kind !== "frame")
    .sort((a, b) => a.id.localeCompare(b.id));
  if (candidates.length === 0) {
    return { clusters: [], usedSemanticVectors: false };
  }
  if (candidates.length <= 2) {
    const meta = deriveLocalClusterTitle(candidates, 0);
    return {
      clusters: [
        {
          id: "cluster-1",
          label: meta.label,
          subtitle: meta.subtitle,
          color: CLUSTER_ROTATION_COLORS[0] ?? "blue",
          nodeIds: candidates.map((n) => n.id),
        },
      ],
      usedSemanticVectors: false,
    };
  }

  const lookupVector = (itemKey?: string): number[] | undefined => {
    if (!itemKey || !semanticVectorsByItemKey) return undefined;
    if (semanticVectorsByItemKey instanceof Map) {
      return semanticVectorsByItemKey.get(itemKey);
    }
    return semanticVectorsByItemKey[itemKey];
  };

  let semanticHits = 0;
  let semanticDim = 0;
  for (const n of candidates) {
    const v = lookupVector(n.itemKey);
    if (v && v.length > 0) {
      semanticHits += 1;
      if (semanticDim === 0) semanticDim = v.length;
    }
  }
  const useSemantic =
    semanticDim > 0 && semanticHits >= Math.max(2, Math.ceil(candidates.length * 0.6));

  let vectors: number[][];
  if (useSemantic) {
    const fallbackTfIdf = buildTfIdfVectors(candidates);
    vectors = candidates.map((n, idx) => {
      const v = lookupVector(n.itemKey);
      if (v && v.length === semanticDim) {
        let norm = 0;
        for (let i = 0; i < v.length; i++) {
          const x = v[i] ?? 0;
          norm += x * x;
        }
        norm = Math.sqrt(norm);
        return norm > 0 ? v.map((x) => x / norm) : v.slice();
      }
      // Project fallback into a normalized zero-padded vector if a single node lacked embedding
      const pad = new Array<number>(semanticDim).fill(0);
      const tf = fallbackTfIdf[idx] ?? [];
      for (let i = 0; i < Math.min(semanticDim, tf.length); i++) pad[i] = tf[i] ?? 0;
      return pad;
    });
  } else {
    vectors = buildTfIdfVectors(candidates);
  }

  const k = Math.max(
    2,
    Math.min(
      6,
      candidates.length,
      desiredClusterCount ?? Math.max(2, Math.min(5, Math.round(Math.sqrt(candidates.length / 1.5)))),
    ),
  );

  // Deterministic farthest-point centroid initialization (k-means++ without RNG)
  const centroidIndices: number[] = [0];
  while (centroidIndices.length < k) {
    let bestIdx = -1;
    let bestMinDist = -1;
    for (let i = 0; i < vectors.length; i++) {
      if (centroidIndices.includes(i)) continue;
      const vi = vectors[i];
      if (!vi) continue;
      let minDist = Infinity;
      for (const cIdx of centroidIndices) {
        const vc = vectors[cIdx];
        if (!vc) continue;
        const dist = 1 - cosineDense(vi, vc);
        if (dist < minDist) minDist = dist;
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    centroidIndices.push(bestIdx);
  }

  const dim = vectors[0]?.length ?? 0;
  let centroids: number[][] = centroidIndices.map((idx) => (vectors[idx] ?? []).slice());
  const assignments = new Array<number>(candidates.length).fill(0);

  for (let iter = 0; iter < 12; iter++) {
    let changed = false;
    for (let i = 0; i < candidates.length; i++) {
      const vi = vectors[i] ?? [];
      let bestC = 0;
      let bestSim = -Infinity;
      for (let c = 0; c < centroids.length; c++) {
        const sim = cosineDense(vi, centroids[c] ?? []);
        if (sim > bestSim) {
          bestSim = sim;
          bestC = c;
        }
      }
      if (assignments[i] !== bestC) {
        assignments[i] = bestC;
        changed = true;
      }
    }
    if (!changed && iter > 0) break;

    const sums = centroids.map(() => new Array<number>(dim).fill(0));
    const counts = new Array<number>(centroids.length).fill(0);
    for (let i = 0; i < candidates.length; i++) {
      const c = assignments[i] ?? 0;
      counts[c] = (counts[c] ?? 0) + 1;
      const sumRow = sums[c];
      const vi = vectors[i];
      if (sumRow && vi) {
        for (let d = 0; d < dim; d++) sumRow[d] = (sumRow[d] ?? 0) + (vi[d] ?? 0);
      }
    }
    centroids = sums.map((sum, c) => {
      if ((counts[c] ?? 0) === 0) return centroids[c] ?? sum;
      let norm = 0;
      for (let d = 0; d < dim; d++) {
        const v = sum[d] ?? 0;
        norm += v * v;
      }
      norm = Math.sqrt(norm);
      return norm > 0 ? sum.map((x) => x / norm) : sum;
    });
  }

  const grouped = new Map<number, ResearchCanvasNode[]>();
  candidates.forEach((node, i) => {
    const c = assignments[i] ?? 0;
    const list = grouped.get(c) ?? [];
    list.push(node);
    grouped.set(c, list);
  });

  const clusters: ResearchCanvasClusterPlan[] = [];
  let idx = 0;
  for (const members of Array.from(grouped.values()).sort((a, b) => b.length - a.length)) {
    const meta = deriveLocalClusterTitle(members, idx);
    clusters.push({
      id: `cluster-${idx + 1}`,
      label: meta.label,
      subtitle: meta.subtitle,
      color: CLUSTER_ROTATION_COLORS[idx % CLUSTER_ROTATION_COLORS.length] ?? "blue",
      nodeIds: members.map((m) => m.id),
    });
    idx += 1;
  }

  return { clusters, usedSemanticVectors: useSemantic };
}

export function buildCanvasClusterLlmPrompt(
  clusters: ResearchCanvasClusterPlan[],
  nodes: ResearchCanvasNode[],
  responseLanguage?: string,
): { system: string; user: string } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const langRule =
    responseLanguage && responseLanguage !== "auto"
      ? `Write cluster labels and subtitles in ${responseLanguage}.`
      : "Match the dominant language of the paper titles and notes.";
  const system = [
    "You are an academic research organizer naming spatial clusters on a literature synthesis whiteboard.",
    langRule,
    'Return ONLY a strict JSON object: {"clusters":[{"id":"cluster-1","label":"Short 2-5 word method/theme name","subtitle":"One crisp 4-10 word scope phrase"}]}',
    "Do not invent cluster IDs or omit any cluster ID.",
  ].join("\n");

  const sections = clusters.map((c) => {
    const items = c.nodeIds
      .map((id) => byId.get(id))
      .filter((n): n is ResearchCanvasNode => Boolean(n))
      .slice(0, 12)
      .map((n) => {
        if (n.kind === "paper") {
          const briefSummary = n.brief?.problem ? ` — ${n.brief.problem}` : "";
          return `- [Paper${n.year ? ` ${n.year}` : ""}] ${n.title ?? "Untitled"}${briefSummary}`;
        }
        if (n.kind === "quote") {
          return `- [Quote] "${(n.quoteText ?? "").slice(0, 160)}"`;
        }
        if (n.kind === "figure") {
          return `- [Figure] ${n.caption ?? "Figure"}`;
        }
        return `- [Note] ${(n.title ? `${n.title}: ` : "")}${(n.markdown ?? "").slice(0, 160)}`;
      })
      .join("\n");
    return `### ${c.id} (local hint: ${c.label})\n${items}`;
  });

  return {
    system,
    user: `Name each research cluster cleanly by shared method, research question, or theme:\n\n${sections.join("\n\n")}`,
  };
}

export function parseCanvasClusterLlmLabels(
  rawText: string,
  baseClusters: ResearchCanvasClusterPlan[],
): ResearchCanvasClusterPlan[] {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1] ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) return baseClusters;

  try {
    const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as {
      clusters?: Array<{ id?: string; label?: string; subtitle?: string }>;
    };
    if (!Array.isArray(parsed.clusters)) return baseClusters;
    const byId = new Map<string, { label?: string; subtitle?: string }>();
    for (const item of parsed.clusters) {
      if (typeof item.id === "string" && item.id.trim()) {
        byId.set(item.id.trim(), {
          label: typeof item.label === "string" ? item.label.trim() : undefined,
          subtitle: typeof item.subtitle === "string" ? item.subtitle.trim() : undefined,
        });
      }
    }
    return baseClusters.map((cl) => {
      const hit = byId.get(cl.id);
      if (!hit || !hit.label) return cl;
      return {
        ...cl,
        label: hit.label.slice(0, 72),
        subtitle: hit.subtitle ? hit.subtitle.slice(0, 110) : cl.subtitle,
      };
    });
  } catch {
    return baseClusters;
  }
}

// ── Region Synthesis & Contradiction Radar Seeding ───────────────────────────

function formatNodeReference(node: ResearchCanvasNode): string {
  if (node.kind === "paper") {
    const firstAuthor = node.authors?.[0]?.split(/[\s,]+/).pop() || node.authors?.[0] || "";
    const ay = firstAuthor && node.year ? `${firstAuthor} et al., ${node.year}` : node.year ? String(node.year) : "";
    return ay ? `${node.title ?? "Untitled"} (${ay})` : (node.title ?? "Untitled");
  }
  if (node.kind === "quote") {
    const src = node.authorYear || node.paperTitle || "Quote";
    const pg = node.pageNumber ? ` p.${node.pageNumber}` : "";
    return `Quote from ${src}${pg}`;
  }
  if (node.kind === "figure") {
    const pg = node.pageNumber ? ` (p.${node.pageNumber})` : "";
    return `Figure: ${node.caption ?? "Crop"}${pg}`;
  }
  if (node.kind === "frame") {
    return `Frame: ${node.frameLabel ?? "Group"}`;
  }
  return node.title ? `Note: ${node.title}` : "Sticky Note";
}

export function buildCanvasSynthesisPrompt(
  nodes: ResearchCanvasNode[],
  edges: ResearchCanvasEdge[],
  mode: ResearchCanvasSynthesisMode,
  responseLanguage?: string,
): { system: string; user: string; defaultTitle: string } {
  const activeNodes = nodes.filter((n) => !n.deletedAt);
  const nodeMap = new Map(activeNodes.map((n) => [n.id, n]));
  const activeEdges = edges.filter(
    (e) => !e.deletedAt && nodeMap.has(e.fromNode) && nodeMap.has(e.toNode),
  );

  const modeInstructions: Record<ResearchCanvasSynthesisMode, { title: string; task: string }> = {
    related_work: {
      title: "Related Work Draft",
      task: "Write a cohesive, publication-ready **Related Work** section in academic Markdown synthesizing the selected papers, quotes, figures, notes, and explicit semantic relationships. Cite authors/years and page numbers faithfully, highlight methodological lineages (extends/outperforms) and tensions (refutes), and conclude with the clear research gap.",
    },
    research_plan: {
      title: "Research Plan & Hypotheses",
      task: "Draft a structured **Research Plan & Experimental Roadmap** in Markdown grounded in the selected canvas region: (1) Problem & Gap Synthesis, (2) Testable Hypotheses, (3) Proposed Method / Architecture, (4) Datasets & Baselines (referencing the selected works), and (5) Open Risks & Validation Experiments.",
    },
    summary: {
      title: "Canvas Region Synthesis",
      task: "Produce a crisp **Executive Synthesis Note** in Markdown distilling the selected papers, highlighted quotes, figures, notes, and semantic connections into: Core Themes, Key Evidence & Quotes, Points of Agreement vs. Tension, and Suggested Next Reading / Experiments.",
    },
  };

  const spec = modeInstructions[mode];
  const langNote =
    responseLanguage && responseLanguage !== "auto"
      ? `Write the entire response in ${responseLanguage}.`
      : "Respond in the dominant language of the selected notes/papers.";

  const system = [
    "You are Prism, a scholarly synthesis assistant operating over a researcher's spatial Research Canvas region.",
    "Ground every claim strictly in the provided Paper cards, Prism Briefs, verbatim Quotes, Figures, Sticky Notes, and Semantic Edges. Never fabricate citations, numbers, or claims.",
    langNote,
    "Format cleanly in Markdown (with LaTeX `$...$` math if relevant). Keep it dense, readable, and directly editable as a canvas note.",
  ].join("\n");

  const lines: string[] = [spec.task, ""];

  const frames = activeNodes.filter((n) => n.kind === "frame");
  if (frames.length > 0) {
    lines.push("## Frames / Groupings");
    for (const f of frames) {
      lines.push(
        `- **${f.frameLabel ?? "Group"}** (${f.frameKind ?? "group"})${f.frameSubtitle ? `: ${f.frameSubtitle}` : ""}`,
      );
    }
    lines.push("");
  }

  const papers = activeNodes.filter((n) => n.kind === "paper");
  if (papers.length > 0) {
    lines.push("## Selected Papers");
    for (const p of papers) {
      const authors = p.authors?.slice(0, 4).join(", ") || "Unknown authors";
      lines.push(
        `- **${p.title ?? "Untitled"}** (${authors}${p.year ? `, ${p.year}` : ""}${p.venue ? `, ${p.venue}` : ""})`,
      );
      if (p.brief?.problem) lines.push(`  - Problem: ${p.brief.problem}`);
      if (p.brief?.method) lines.push(`  - Method: ${p.brief.method}`);
      if (p.brief?.keyResults?.length) {
        lines.push(`  - Key results: ${p.brief.keyResults.slice(0, 3).join("; ")}`);
      }
      if (p.brief?.limitations) {
        lines.push(`  - Limitations: ${p.brief.limitations}`);
      }
      if (!p.brief && p.abstractSnippet) {
        lines.push(`  - Abstract: ${p.abstractSnippet.slice(0, 320)}`);
      }
    }
    lines.push("");
  }

  const quotes = activeNodes.filter((n) => n.kind === "quote");
  if (quotes.length > 0) {
    lines.push("## Highlighted Quotes");
    for (const q of quotes) {
      const src = [q.authorYear || q.paperTitle, q.pageNumber ? `p.${q.pageNumber}` : ""]
        .filter(Boolean)
        .join(", ");
      lines.push(`- > "${q.quoteText ?? ""}"${src ? ` — *${src}*` : ""}`);
      if (q.comment) lines.push(`  - Researcher note: ${q.comment}`);
    }
    lines.push("");
  }

  const figures = activeNodes.filter((n) => n.kind === "figure");
  if (figures.length > 0) {
    lines.push("## Figures & Equation Crops");
    for (const fig of figures) {
      const src = [fig.authorYear || fig.paperTitle, fig.pageNumber ? `p.${fig.pageNumber}` : ""]
        .filter(Boolean)
        .join(", ");
      lines.push(`- **${fig.caption ?? "Figure"}**${src ? ` (${src})` : ""}`);
    }
    lines.push("");
  }

  const notes = activeNodes.filter((n) => n.kind === "note");
  if (notes.length > 0) {
    lines.push("## Researcher Notes & Hypotheses");
    for (const note of notes) {
      if (note.title) lines.push(`### ${note.title}`);
      lines.push((note.markdown ?? "").trim());
    }
    lines.push("");
  }

  if (activeEdges.length > 0) {
    lines.push("## Explicit Semantic Edges");
    for (const e of activeEdges) {
      const from = nodeMap.get(e.fromNode);
      const to = nodeMap.get(e.toNode);
      if (!from || !to) continue;
      lines.push(`- ${formatNodeReference(from)} —**[${e.label}]**→ ${formatNodeReference(to)}`);
    }
    lines.push("");
  }

  return { system, user: lines.join("\n").trim(), defaultTitle: spec.title };
}

export function buildWorkspaceChatSynthesisPrompt(
  nodes: ResearchCanvasNode[],
  edges: ResearchCanvasEdge[],
  mode: ResearchCanvasSynthesisMode,
): string {
  const { user } = buildCanvasSynthesisPrompt(nodes, edges, mode);
  return user;
}

export function buildContradictionRadarCanvasSeed(
  report: ContradictionRadarReport,
  originX = 80,
  originY = 80,
  now = Date.now(),
): { nodes: ResearchCanvasNode[]; edges: ResearchCanvasEdge[]; boardTitle: string } {
  const nodes: ResearchCanvasNode[] = [];
  const edges: ResearchCanvasEdge[] = [];
  const paperNodeByKey = new Map<string, ResearchCanvasNode>();

  // Row 0: Paper cards across the top
  const paperGapX = 340;
  report.papers.forEach((paper, idx) => {
    const yearNum = paper.year ? Number.parseInt(paper.year, 10) : undefined;
    const node = createPaperNode({
      x: originX + idx * paperGapX,
      y: originY,
      itemKey: paper.itemKey,
      attachmentKey: paper.attachmentKey,
      libraryID: paper.libraryID ?? report.libraryID,
      title: paper.title,
      authors: paper.authorsYear ? [paper.authorsYear] : [],
      year: Number.isFinite(yearNum) ? yearNum : undefined,
      doi: paper.doi,
      color: "blue",
      now,
    });
    nodes.push(node);
    paperNodeByKey.set(paper.itemKey, node);
  });

  // Below papers: one Contradiction / Consensus frame per theme with quote cards + directional edges
  let cursorY = originY + 260;
  for (const theme of report.themes) {
    const themeColor: ResearchCanvasColorToken =
      theme.stance === "direct_contradiction"
        ? "rose"
        : theme.stance === "conditional_divergence"
          ? "amber"
          : "green";
    const positionNodes: ResearchCanvasNode[] = [];
    theme.positions.forEach((pos, pIdx) => {
      const cite = pos.citations[0];
      const qNode = createQuoteNode({
        x: originX + 36 + pIdx * 312,
        y: cursorY + 72,
        width: 288,
        height: 172,
        quoteText: cite?.quoteSnippet || pos.claim,
        comment:
          cite?.quoteSnippet && pos.claim && cite.quoteSnippet !== pos.claim
            ? `${pos.stanceLabel ? `[${pos.stanceLabel}] ` : ""}${pos.claim}`
            : pos.conditions,
        itemKey: pos.paperItemKey,
        attachmentKey: cite?.attachmentKey,
        libraryID: report.libraryID,
        pageNumber: cite?.pageNumber,
        paperTitle: pos.paperTitle,
        authorYear: pos.authorsYear,
        color: themeColor,
        now,
      });
      positionNodes.push(qNode);
      nodes.push(qNode);

      const parentPaper = paperNodeByKey.get(pos.paperItemKey);
      if (parentPaper) {
        edges.push(
          createCanvasEdge({
            fromNode: parentPaper.id,
            toNode: qNode.id,
            relation: "supports",
            label: pos.stanceLabel || "claims",
            color: themeColor,
            now,
          }),
        );
      }
    });

    if (theme.stance === "direct_contradiction" && positionNodes.length >= 2) {
      for (let i = 0; i < positionNodes.length - 1; i++) {
        const aNode = positionNodes[i];
        const bNode = positionNodes[i + 1];
        if (!aNode || !bNode) continue;
        edges.push(
          createCanvasEdge({
            fromNode: aNode.id,
            toNode: bNode.id,
            relation: "refutes",
            label: "refutes",
            color: "rose",
            now,
          }),
        );
      }
    }

    const frameRect =
      positionNodes.length > 0
        ? computeFrameBoundsForNodes(positionNodes, 32, 68, 28)
        : { x: originX, y: cursorY, width: 520, height: 220 };
    const frameNode = createFrameNode({
      x: frameRect.x,
      y: frameRect.y,
      width: frameRect.width,
      height: frameRect.height,
      frameLabel: theme.theme,
      frameKind: theme.stance === "consensus" ? "group" : "contradiction",
      frameSubtitle: theme.rootCause || theme.summary,
      color: themeColor,
      now,
    });
    // Place frame at front so it renders behind cards
    nodes.unshift(frameNode);
    cursorY = frameRect.y + frameRect.height + 56;
  }

  return {
    nodes,
    edges,
    boardTitle: report.title || `Contradiction Canvas · ${report.scopeLabel}`,
  };
}

/**
 * Builds a left-to-right 3-column Prerequisite Reading Path timeline on Research Canvas
 * (Epic 42: `FR-42.3`), placing Level 1 (Core Foundations) -> Level 2 (Direct Precursors)
 * -> Level 3 (Current Target Paper) inside labeled frames connected by directional
 * `inspired_by` and `extends` arrows.
 */
export function buildReadingPathCanvasSeed(
  payload: ReadingPathPayload,
  originX = 80,
  originY = 96,
  now = Date.now(),
): { nodes: ResearchCanvasNode[]; edges: ResearchCanvasEdge[]; boardTitle: string } {
  const cardNodes: ResearchCanvasNode[] = [];
  const frameNodes: ResearchCanvasNode[] = [];
  const edges: ResearchCanvasEdge[] = [];
  const nodeByStepId = new Map<string, ResearchCanvasNode>();

  const levelMeta: Record<
    ReadingPathLevel,
    { label: string; subtitle: string; color: ResearchCanvasColorToken }
  > = {
    1: {
      label: "Level 1 · Core Foundations",
      subtitle: "Learn these foundational concepts & landmark papers first",
      color: "teal",
    },
    2: {
      label: "Level 2 · Direct Precursors",
      subtitle: "Immediate methods & baselines extended by the target paper",
      color: "purple",
    },
    3: {
      label: "Level 3 · Target Paper",
      subtitle: payload.overview.slice(0, 140),
      color: "blue",
    },
  };

  const groups: Record<ReadingPathLevel, typeof payload.steps> = {
    1: payload.steps.filter((s) => s.level === 1),
    2: payload.steps.filter((s) => s.level === 2),
    3: payload.steps.filter((s) => s.level === 3),
  };

  const activeLevels = ([1, 2, 3] as const).filter((lvl) => groups[lvl].length > 0);
  const cardWidth = 320;
  const paperHeight = 208;
  const noteHeight = 232;
  const rowGap = 36;
  const colStride = 440;

  const colHeights = new Map<ReadingPathLevel, number>();
  let maxColHeight = 0;
  for (const lvl of activeLevels) {
    const items = groups[lvl];
    const h = items.reduce((sum, s, i) => {
      const ch = s.ownership === "in_library" && s.itemKey ? paperHeight : noteHeight;
      return sum + ch + (i > 0 ? rowGap : 0);
    }, 0);
    colHeights.set(lvl, h);
    if (h > maxColHeight) maxColHeight = h;
  }

  activeLevels.forEach((lvl, colIdx) => {
    const items = groups[lvl];
    const meta = levelMeta[lvl];
    const colX = originX + colIdx * colStride;
    const colH = colHeights.get(lvl) ?? 0;
    let cursorY = originY + Math.max(0, Math.round((maxColHeight - colH) / 2));
    const colNodes: ResearchCanvasNode[] = [];

    for (const step of items) {
      let node: ResearchCanvasNode;
      if (step.ownership === "in_library" && step.itemKey) {
        node = createPaperNode({
          x: colX,
          y: cursorY,
          width: cardWidth,
          height: paperHeight,
          itemKey: step.itemKey,
          attachmentKey: step.attachmentKey,
          libraryID: step.libraryID ?? payload.targetLibraryID,
          title: step.paperTitle,
          authors:
            step.authors && step.authors.length > 0
              ? step.authors
              : step.authorsYear
                ? [step.authorsYear]
                : [],
          year: step.year,
          venue: step.venue,
          doi: step.doi,
          abstractSnippet: step.whatToLearn || undefined,
          color: meta.color,
          now,
        });
        node.tags = [
          `Step ${step.stepNumber}`,
          lvl === 1 ? "Foundation" : lvl === 2 ? "Precursor" : "Target",
        ];
        cursorY += paperHeight + rowGap;
      } else {
        const mdLines: string[] = [];
        const metaRow = [
          step.authorsYear,
          step.venue,
          step.estimatedMinutes ? `~${step.estimatedMinutes} min` : "",
          step.ownership === "concept_only"
            ? "Concept"
            : step.openAccessPdfUrl
              ? "Missing (OA PDF)"
              : "Missing",
        ]
          .filter(Boolean)
          .join(" · ");
        if (metaRow) mdLines.push(`*${metaRow}*`);
        if (
          step.conceptTitle &&
          step.conceptTitle.toLowerCase() !== step.paperTitle.toLowerCase()
        ) {
          mdLines.push(`**Paper:** ${step.paperTitle}`);
        }
        if (step.whatToLearn) {
          mdLines.push("", `**What to learn:** ${step.whatToLearn}`);
        }
        if (step.doi) {
          mdLines.push("", `DOI: \`${step.doi}\``);
        } else if (step.arxivId) {
          mdLines.push("", `arXiv: \`${step.arxivId}\``);
        }
        if (step.openAccessPdfUrl) {
          mdLines.push(`[Open Access PDF](${step.openAccessPdfUrl})`);
        }
        node = createNoteNode({
          x: colX,
          y: cursorY,
          width: cardWidth,
          height: noteHeight,
          title: `Step ${step.stepNumber} · ${step.conceptTitle || step.paperTitle}`.slice(0, 96),
          markdown: mdLines.join("\n"),
          color: step.ownership === "missing" ? "amber" : meta.color,
          now,
        });
        cursorY += noteHeight + rowGap;
      }

      colNodes.push(node);
      cardNodes.push(node);
      nodeByStepId.set(step.id, node);
    }

    if (colNodes.length > 0) {
      const bounds = computeFrameBoundsForNodes(colNodes, 28, 68, 28);
      frameNodes.push(
        createFrameNode({
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          frameLabel: meta.label,
          frameSubtitle: meta.subtitle,
          frameKind: "group",
          color: meta.color,
          now,
        }),
      );
    }
  });

  // Directional prerequisite arrows following the topological DAG (left -> right)
  const seenEdgePairs = new Set<string>();
  for (const step of payload.steps) {
    const toNode = nodeByStepId.get(step.id);
    if (!toNode) continue;
    for (const prereqId of step.prerequisiteIds) {
      const fromNode = nodeByStepId.get(prereqId);
      const prereqStep = payload.steps.find((s) => s.id === prereqId);
      if (!fromNode || !prereqStep || fromNode.id === toNode.id) continue;
      const pairKey = `${fromNode.id}->${toNode.id}`;
      if (seenEdgePairs.has(pairKey)) continue;
      seenEdgePairs.add(pairKey);

      const relation: ResearchCanvasEdgeRelation =
        step.isTargetPaper || prereqStep.relationToNext === "extends"
          ? "extends"
          : "inspired_by";
      const sameColumn = prereqStep.level === step.level;

      edges.push(
        createCanvasEdge({
          fromNode: fromNode.id,
          toNode: toNode.id,
          fromSide: sameColumn ? "bottom" : "right",
          toSide: sameColumn ? "top" : "left",
          relation,
          label: relation === "extends" ? "extends" : "inspired by",
          color: relation === "extends" ? "blue" : "purple",
          dashed: relation === "inspired_by",
          now,
        }),
      );
    }
  }

  return {
    // Frames first so they render behind cards
    nodes: [...frameNodes, ...cardNodes],
    edges,
    boardTitle: `Reading Path: ${payload.targetTitle}`.slice(0, 72),
  };
}

// ── Conflict-Free Multi-Device Merge (UUID + LWW + Tombstones) ───────────────

function recordEffectiveTimestamp(rec: { updatedAt: number; deletedAt?: number }): number {
  return Math.max(rec.updatedAt || 0, rec.deletedAt || 0);
}

function pickWinningRecord<T extends { id: string; updatedAt: number; deletedAt?: number }>(
  local: T,
  remote: T,
): { winner: T; hadConflict: boolean } {
  const lt = recordEffectiveTimestamp(local);
  const rt = recordEffectiveTimestamp(remote);
  if (lt !== rt) {
    return {
      winner: lt > rt ? local : remote,
      hadConflict: JSON.stringify(local) !== JSON.stringify(remote),
    };
  }
  // Exact-timestamp deterministic tie-breaker: deletion wins, else stable JSON compare
  if (Boolean(local.deletedAt) !== Boolean(remote.deletedAt)) {
    return { winner: local.deletedAt ? local : remote, hadConflict: true };
  }
  const ls = JSON.stringify(local);
  const rs = JSON.stringify(remote);
  if (ls === rs) return { winner: local, hadConflict: false };
  return { winner: ls >= rs ? local : remote, hadConflict: true };
}

export function mergeCanvasBoards(
  local: ResearchCanvasBoard,
  remote: ResearchCanvasBoard,
): { board: ResearchCanvasBoard; conflictCount: number } {
  let conflictCount = 0;

  const nodeMap = new Map<string, ResearchCanvasNode>();
  for (const n of local.nodes) nodeMap.set(n.id, n);
  for (const rn of remote.nodes) {
    const ln = nodeMap.get(rn.id);
    if (!ln) {
      nodeMap.set(rn.id, rn);
    } else {
      const { winner, hadConflict } = pickWinningRecord(ln, rn);
      if (hadConflict) conflictCount += 1;
      nodeMap.set(rn.id, winner);
    }
  }

  const edgeMap = new Map<string, ResearchCanvasEdge>();
  for (const e of local.edges) edgeMap.set(e.id, e);
  for (const re of remote.edges) {
    const le = edgeMap.get(re.id);
    if (!le) {
      edgeMap.set(re.id, re);
    } else {
      const { winner, hadConflict } = pickWinningRecord(le, re);
      if (hadConflict) conflictCount += 1;
      edgeMap.set(re.id, winner);
    }
  }

  const metaWinner =
    recordEffectiveTimestamp(local) >= recordEffectiveTimestamp(remote) ? local : remote;

  const mergedNodes = Array.from(nodeMap.values()).sort(
    (a, b) => (a.zIndex ?? 10) - (b.zIndex ?? 10) || a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  const mergedEdges = Array.from(edgeMap.values()).sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );

  return {
    board: {
      id: local.id,
      name: metaWinner.name,
      description: metaWinner.description ?? local.description ?? remote.description,
      collectionKey: metaWinner.collectionKey ?? local.collectionKey ?? remote.collectionKey,
      // Preserve local viewport so background sync doesn't yank the active camera
      viewport: local.viewport,
      nodes: mergedNodes,
      edges: mergedEdges,
      createdAt: Math.min(local.createdAt, remote.createdAt),
      updatedAt: Math.max(local.updatedAt, remote.updatedAt),
      deletedAt:
        metaWinner.deletedAt &&
        recordEffectiveTimestamp(metaWinner) >= Math.max(local.updatedAt, remote.updatedAt)
          ? metaWinner.deletedAt
          : undefined,
    },
    conflictCount,
  };
}

export function mergeCanvasStores(
  local: ResearchCanvasStore,
  remote: ResearchCanvasStore,
): { store: ResearchCanvasStore; conflictCount: number } {
  let conflictCount = 0;
  const boardMap = new Map<string, ResearchCanvasBoard>();
  for (const b of local.boards) boardMap.set(b.id, b);
  for (const rb of remote.boards) {
    const lb = boardMap.get(rb.id);
    if (!lb) {
      boardMap.set(rb.id, rb);
    } else {
      const merged = mergeCanvasBoards(lb, rb);
      conflictCount += merged.conflictCount;
      boardMap.set(rb.id, merged.board);
    }
  }
  const boards = Array.from(boardMap.values()).sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  const hasLocalActive = boards.some((b) => !b.deletedAt && b.id === local.activeBoardId);
  const hasRemoteActive = boards.some((b) => !b.deletedAt && b.id === remote.activeBoardId);
  const firstActive = boards.find((b) => !b.deletedAt)?.id ?? boards[0]?.id ?? "";
  const activeBoardId = hasLocalActive
    ? local.activeBoardId
    : hasRemoteActive
      ? remote.activeBoardId
      : firstActive;
  return {
    store: {
      schemaVersion: RESEARCH_CANVAS_SCHEMA_VERSION,
      activeBoardId,
      boards,
      updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    },
    conflictCount,
  };
}

// ── Lossless JSON Canvas 1.0 (Obsidian .canvas) Export & Import ──────────────

export interface JsonCanvasNode1 {
  id: string;
  type: "text" | "file" | "link" | "group";
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
  /** Optional Prism extension preserving full Zotero bindings & card metadata losslessly */
  prismMeta?: Record<string, unknown>;
}

export interface JsonCanvasEdge1 {
  id: string;
  fromNode: string;
  fromSide?: ConcreteEdgeSide;
  fromEnd?: "none" | "arrow";
  toNode: string;
  toSide?: ConcreteEdgeSide;
  toEnd?: "none" | "arrow";
  color?: string;
  label?: string;
  prismMeta?: {
    relation?: ResearchCanvasEdgeRelation;
    colorToken?: ResearchCanvasColorToken;
    dashed?: boolean;
    fromSideRaw?: ResearchCanvasEdgeSide;
    toSideRaw?: ResearchCanvasEdgeSide;
  };
}

export interface JsonCanvasDocument1 {
  nodes: JsonCanvasNode1[];
  edges: JsonCanvasEdge1[];
  prismBoardMeta?: {
    schemaVersion: 1;
    boardId: string;
    name: string;
    description?: string;
    collectionKey?: string;
  };
}

export function buildZoteroSelectUri(itemKey?: string): string | undefined {
  if (!itemKey) return undefined;
  return `zotero://select/library/items/${encodeURIComponent(itemKey)}`;
}

export function buildZoteroOpenPdfUri(
  attachmentKey?: string,
  pageNumber?: number,
  annotationKey?: string,
): string | undefined {
  if (!attachmentKey) return undefined;
  const params: string[] = [];
  if (typeof pageNumber === "number" && pageNumber >= 1) {
    params.push(`page=${Math.round(pageNumber)}`);
  }
  if (annotationKey) {
    params.push(`annotation=${encodeURIComponent(annotationKey)}`);
  }
  const qs = params.length > 0 ? `?${params.join("&")}` : "";
  return `zotero://open-pdf/library/items/${encodeURIComponent(attachmentKey)}${qs}`;
}

function mapJsonCanvasColorToToken(color?: string): ResearchCanvasColorToken {
  if (!color) return "default";
  const c = color.trim().toLowerCase();
  if (c === "1" || c === "#f43f5e" || c === "#ef4444") return "rose";
  if (c === "2" || c === "3" || c === "#f59e0b" || c === "#eab308") return "amber";
  if (c === "4" || c === "#10b981" || c === "#22c55e") return "green";
  if (c === "5" || c === "#14b8a6" || c === "#06b6d4") return "teal";
  if (c === "6" || c === "#8b5cf6" || c === "#a855f7") return "purple";
  if (c === "#3b82f6" || c === "#2563eb" || c === "#60a5fa") return "blue";
  return "default";
}

function buildObsidianTextForNode(node: ResearchCanvasNode): string {
  const openPdfUri = buildZoteroOpenPdfUri(node.attachmentKey, node.pageNumber, node.annotationKey);
  const selectUri = buildZoteroSelectUri(node.itemKey);

  if (node.kind === "paper") {
    const lines: string[] = [`### ${node.title ?? "Untitled Paper"}`];
    const meta: string[] = [];
    if (node.authors && node.authors.length > 0) meta.push(node.authors.slice(0, 3).join(", "));
    if (node.year) meta.push(String(node.year));
    if (node.venue) meta.push(node.venue);
    if (meta.length > 0) lines.push(`*${meta.join(" · ")}*`);
    if (node.brief?.problem) {
      lines.push("", `**Prism Brief:** ${node.brief.problem}`);
    } else if (node.abstractSnippet) {
      lines.push("", node.abstractSnippet.slice(0, 260));
    }
    if (node.tags && node.tags.length > 0) {
      lines.push("", node.tags.map((t) => `#${t.replace(/\s+/g, "-")}`).join(" "));
    }
    const links: string[] = [];
    if (openPdfUri) links.push(`[Open PDF](${openPdfUri})`);
    if (selectUri) links.push(`[Open in Zotero](${selectUri})`);
    if (links.length > 0) lines.push("", links.join(" · "));
    return lines.join("\n");
  }

  if (node.kind === "quote") {
    const lines: string[] = [`> ${node.quoteText ?? ""}`];
    if (node.comment) lines.push("", node.comment);
    const attribution = [
      node.authorYear || node.paperTitle,
      node.pageNumber ? `p.${node.pageNumber}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const link = openPdfUri || selectUri;
    if (link) {
      lines.push("", `— [${attribution || "Open Source"}](${link})`);
    } else if (attribution) {
      lines.push("", `— *${attribution}*`);
    }
    return lines.join("\n");
  }

  if (node.kind === "figure") {
    const lines: string[] = [`**${node.caption ?? "Figure / Equation Crop"}**`];
    const attribution = [
      node.authorYear || node.paperTitle,
      node.pageNumber ? `p.${node.pageNumber}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const link = openPdfUri || selectUri;
    if (link) {
      lines.push("", `[Jump to Figure${attribution ? ` (${attribution})` : ""}](${link})`);
    } else if (attribution) {
      lines.push("", `*${attribution}*`);
    }
    return lines.join("\n");
  }

  // Note
  if (node.title) {
    return `### ${node.title}\n\n${node.markdown ?? ""}`.trim();
  }
  return node.markdown ?? "";
}

export function exportCanvasToJsonCanvas1(board: ResearchCanvasBoard): JsonCanvasDocument1 {
  const activeNodes = getActiveCanvasNodes(board);
  const nodeById = new Map(activeNodes.map((n) => [n.id, n]));
  const activeEdges = getActiveCanvasEdges(board);

  const jsonNodes: JsonCanvasNode1[] = activeNodes.map((node) => {
    const palette = CANVAS_COLOR_PALETTE[node.color ?? "default"];
    const base: JsonCanvasNode1 = {
      id: node.id,
      type: node.kind === "frame" ? "group" : "text",
      x: Math.round(node.x),
      y: Math.round(node.y),
      width: Math.round(node.width),
      height: Math.round(node.height),
    };
    if (palette.jsonCanvasColor) {
      base.color = palette.jsonCanvasColor;
    }
    if (node.kind === "frame") {
      base.label = node.frameLabel ?? "Group";
    } else {
      base.text = buildObsidianTextForNode(node);
    }
    base.prismMeta = {
      kind: node.kind,
      colorToken: node.color ?? "default",
      itemKey: node.itemKey,
      attachmentKey: node.attachmentKey,
      libraryID: node.libraryID,
      annotationKey: node.annotationKey,
      pageNumber: node.pageNumber,
      pageIndex: node.pageIndex,
      rects: node.rects,
      title: node.title,
      authors: node.authors,
      year: node.year,
      venue: node.venue,
      tags: node.tags,
      doi: node.doi,
      abstractSnippet: node.abstractSnippet,
      brief: node.brief,
      quoteText: node.quoteText,
      comment: node.comment,
      highlightColor: node.highlightColor,
      paperTitle: node.paperTitle,
      authorYear: node.authorYear,
      caption: node.caption,
      // Omit gigantic inline data URLs only if > 400KB; preserve typical crops losslessly
      imageDataUrl:
        node.imageDataUrl && node.imageDataUrl.length <= 420_000 ? node.imageDataUrl : undefined,
      markdown: node.markdown,
      frameLabel: node.frameLabel,
      frameKind: node.frameKind,
      frameSubtitle: node.frameSubtitle,
    };
    return base;
  });

  const jsonEdges: JsonCanvasEdge1[] = activeEdges.map((edge) => {
    const from = nodeById.get(edge.fromNode);
    const to = nodeById.get(edge.toNode);
    const resolved =
      from && to
        ? resolveEdgeAnchorSides(from, to, edge.fromSide, edge.toSide)
        : { from: "right" as ConcreteEdgeSide, to: "left" as ConcreteEdgeSide };
    const palette = CANVAS_COLOR_PALETTE[edge.color ?? "default"];
    const out: JsonCanvasEdge1 = {
      id: edge.id,
      fromNode: edge.fromNode,
      fromSide: resolved.from,
      fromEnd: "none",
      toNode: edge.toNode,
      toSide: resolved.to,
      toEnd: "arrow",
      label: edge.label,
      prismMeta: {
        relation: edge.relation,
        colorToken: edge.color ?? "default",
        dashed: edge.dashed,
        fromSideRaw: edge.fromSide,
        toSideRaw: edge.toSide,
      },
    };
    if (palette.jsonCanvasColor) {
      out.color = palette.jsonCanvasColor;
    }
    return out;
  });

  return {
    nodes: jsonNodes,
    edges: jsonEdges,
    prismBoardMeta: {
      schemaVersion: RESEARCH_CANVAS_SCHEMA_VERSION,
      boardId: board.id,
      name: board.name,
      description: board.description,
      collectionKey: board.collectionKey,
    },
  };
}

function inferRelationFromLabel(label?: string): ResearchCanvasEdgeRelation {
  const lower = (label ?? "").trim().toLowerCase();
  if (!lower) return "custom";
  if (lower.includes("refute") || lower.includes("contradict") || lower.includes("conflict")) {
    return "refutes";
  }
  if (lower.includes("extend") || lower.includes("build")) return "extends";
  if (lower.includes("support") || lower.includes("confirm") || lower.includes("claim")) {
    return "supports";
  }
  if (lower.includes("dataset") || lower.includes("benchmark")) return "uses_dataset";
  if (lower.includes("outperform") || lower.includes("beat") || lower.includes("improve")) {
    return "outperforms";
  }
  if (lower.includes("inspir") || lower.includes("motivat")) return "inspired_by";
  return "custom";
}

function extractZoteroLinksFromText(text: string): {
  itemKey?: string;
  attachmentKey?: string;
  pageNumber?: number;
  annotationKey?: string;
} {
  const out: {
    itemKey?: string;
    attachmentKey?: string;
    pageNumber?: number;
    annotationKey?: string;
  } = {};
  const pdfMatch = text.match(
    /zotero:\/\/open-pdf\/(?:library|groups\/\d+)\/items\/([A-Z0-9]{6,12})(?:\?([^\s)\]]+))?/i,
  );
  if (pdfMatch) {
    out.attachmentKey = pdfMatch[1];
    const qs = pdfMatch[2] ?? "";
    const pgMatch = qs.match(/(?:^|&)page=(\d+)/i);
    if (pgMatch?.[1]) out.pageNumber = Number.parseInt(pgMatch[1], 10);
    const annMatch = qs.match(/(?:^|&)annotation=([^&\s)\]]+)/i);
    if (annMatch?.[1]) out.annotationKey = decodeURIComponent(annMatch[1]);
  }
  const selectMatch = text.match(
    /zotero:\/\/select\/(?:library|groups\/\d+)\/items\/([A-Z0-9]{6,12})/i,
  );
  if (selectMatch) {
    out.itemKey = selectMatch[1];
  }
  return out;
}

export function importCanvasFromJsonCanvas1(
  rawJson: string | JsonCanvasDocument1,
  fallbackBoardName = "Imported Canvas",
  now = Date.now(),
): ResearchCanvasBoard {
  const doc =
    typeof rawJson === "string"
      ? (JSON.parse(rawJson) as Partial<JsonCanvasDocument1>)
      : (rawJson as Partial<JsonCanvasDocument1>);
  if (!doc || typeof doc !== "object" || !Array.isArray(doc.nodes)) {
    throw new Error("Invalid JSON Canvas 1.0 document: missing nodes array.");
  }

  const boardMeta = doc.prismBoardMeta;
  const board = createEmptyCanvasBoard(
    boardMeta?.name || fallbackBoardName,
    {
      id: generateCanvasUuid(),
      description: boardMeta?.description,
      collectionKey: boardMeta?.collectionKey,
      now,
    },
  );

  const nodes: ResearchCanvasNode[] = [];
  const seenIds = new Set<string>();

  for (const rawNode of doc.nodes) {
    if (!rawNode || typeof rawNode !== "object") continue;
    const id = typeof rawNode.id === "string" && rawNode.id.trim() ? rawNode.id.trim() : generateCanvasUuid();
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const meta = (rawNode.prismMeta && typeof rawNode.prismMeta === "object"
      ? rawNode.prismMeta
      : null) as Record<string, unknown> | null;

    if (meta && typeof meta.kind === "string") {
      const restored = sanitizeCanvasNode(
        {
          ...meta,
          id,
          x: rawNode.x,
          y: rawNode.y,
          width: rawNode.width,
          height: rawNode.height,
          color: meta.colorToken ?? mapJsonCanvasColorToToken(rawNode.color),
          frameLabel: rawNode.type === "group" ? (rawNode.label ?? meta.frameLabel) : meta.frameLabel,
          createdAt: now,
          updatedAt: now,
        },
        now,
      );
      if (restored) {
        nodes.push(restored);
        continue;
      }
    }

    const color = mapJsonCanvasColorToToken(rawNode.color);
    if (rawNode.type === "group") {
      nodes.push(
        createFrameNode({
          id,
          x: finiteOr(rawNode.x, 0),
          y: finiteOr(rawNode.y, 0),
          width: finiteOr(rawNode.width, DEFAULT_NODE_DIMENSIONS.frame.width),
          height: finiteOr(rawNode.height, DEFAULT_NODE_DIMENSIONS.frame.height),
          frameLabel: rawNode.label || "Group",
          frameKind: "group",
          color,
          now,
        }),
      );
      continue;
    }

    const text =
      rawNode.type === "text"
        ? (rawNode.text ?? "")
        : rawNode.type === "link"
          ? `[${rawNode.url ?? "Link"}](${rawNode.url ?? ""})`
          : `File: \`${rawNode.file ?? ""}${rawNode.subpath ?? ""}\``;
    const links = extractZoteroLinksFromText(text);

    if (text.trimStart().startsWith(">") && (links.attachmentKey || links.itemKey)) {
      const cleanedQuote = text
        .split("\n")
        .filter((l) => l.trim().startsWith(">"))
        .map((l) => l.replace(/^\s*>\s?/, ""))
        .join("\n")
        .trim();
      nodes.push(
        createQuoteNode({
          id,
          x: finiteOr(rawNode.x, 0),
          y: finiteOr(rawNode.y, 0),
          width: finiteOr(rawNode.width, DEFAULT_NODE_DIMENSIONS.quote.width),
          height: finiteOr(rawNode.height, DEFAULT_NODE_DIMENSIONS.quote.height),
          quoteText: cleanedQuote || text.trim(),
          itemKey: links.itemKey,
          attachmentKey: links.attachmentKey,
          pageNumber: links.pageNumber,
          annotationKey: links.annotationKey,
          color: color === "default" ? "amber" : color,
          now,
        }),
      );
      continue;
    }

    const headingMatch = text.match(/^#{1,3}\s+(.+?)\r?\n([\s\S]*)$/);
    const createdNote = createNoteNode({
      id,
      x: finiteOr(rawNode.x, 0),
      y: finiteOr(rawNode.y, 0),
      width: finiteOr(rawNode.width, DEFAULT_NODE_DIMENSIONS.note.width),
      height: finiteOr(rawNode.height, DEFAULT_NODE_DIMENSIONS.note.height),
      title: headingMatch?.[1] ? headingMatch[1].trim() : undefined,
      markdown: headingMatch?.[2] !== undefined ? headingMatch[2].trim() : text,
      color,
      now,
    });
    if (links.itemKey || links.attachmentKey) {
      createdNote.itemKey = links.itemKey;
      createdNote.attachmentKey = links.attachmentKey;
      createdNote.pageNumber = links.pageNumber;
    }
    nodes.push(createdNote);
  }

  const edges: ResearchCanvasEdge[] = [];
  if (Array.isArray(doc.edges)) {
    for (const rawEdge of doc.edges) {
      if (!rawEdge || typeof rawEdge !== "object") continue;
      if (!seenIds.has(rawEdge.fromNode) || !seenIds.has(rawEdge.toNode)) continue;
      const meta = rawEdge.prismMeta;
      const relation = meta?.relation
        ? sanitizeEdgeRelation(meta.relation)
        : inferRelationFromLabel(rawEdge.label);
      const color = meta?.colorToken
        ? sanitizeColorToken(meta.colorToken)
        : rawEdge.color
          ? mapJsonCanvasColorToToken(rawEdge.color)
          : EDGE_RELATION_DEFAULT_COLORS[relation];
      edges.push(
        createCanvasEdge({
          id: rawEdge.id || generateCanvasUuid(),
          fromNode: rawEdge.fromNode,
          toNode: rawEdge.toNode,
          fromSide: meta?.fromSideRaw ?? rawEdge.fromSide ?? "auto",
          toSide: meta?.toSideRaw ?? rawEdge.toSide ?? "auto",
          relation,
          label: rawEdge.label || EDGE_RELATION_DEFAULT_LABELS[relation],
          color,
          dashed: meta?.dashed ?? relation === "inspired_by",
          now,
        }),
      );
    }
  }

  board.nodes = nodes;
  board.edges = edges;
  return board;
}

// ── Offline SVG & Markdown Outline Exporters ─────────────────────────────────

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wrapSvgLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxCharsPerLine) {
      current += ` ${w}`;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) break;
      current = w;
    }
  }
  if (lines.length < maxLines && current) lines.push(current);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
    const last = lines[maxLines - 1] ?? "";
    lines[maxLines - 1] =
      last.length > maxCharsPerLine - 1 ? `${last.slice(0, maxCharsPerLine - 1)}…` : `${last}…`;
  }
  return lines;
}

export function exportCanvasToSvg(
  board: ResearchCanvasBoard,
  opts?: { darkMode?: boolean; padding?: number },
): string {
  const activeNodes = getActiveCanvasNodes(board);
  const activeEdges = getActiveCanvasEdges(board);
  const dark = Boolean(opts?.darkMode);
  const pad = opts?.padding ?? 56;
  const bounds = getNodesBounds(activeNodes) ?? { x: 0, y: 0, width: 800, height: 500 };

  const vbX = Math.round(bounds.x - pad);
  const vbY = Math.round(bounds.y - pad);
  const vbW = Math.round(bounds.width + pad * 2);
  const vbH = Math.round(bounds.height + pad * 2);

  const bg = dark ? "#14171d" : "#f8fafc";
  const dot = dark ? "#2a303c" : "#cbd5e1";
  const textPrimary = dark ? "#f1f5f9" : "#0f172a";
  const textSecondary = dark ? "#94a3b8" : "#475569";

  const nodeById = new Map(activeNodes.map((n) => [n.id, n]));
  const frames = activeNodes.filter((n) => n.kind === "frame");
  const cards = activeNodes.filter((n) => n.kind !== "frame");

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${vbW}" height="${vbH}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">`,
    `<defs>`,
    `<pattern id="prism-grid" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" fill="${dot}"/></pattern>`,
  ];

  for (const token of CANVAS_COLOR_TOKENS) {
    const stroke = CANVAS_COLOR_PALETTE[token].stroke;
    parts.push(
      `<marker id="arrow-${token}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${stroke}"/></marker>`,
    );
  }
  parts.push(`</defs>`);
  parts.push(`<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="${bg}"/>`);
  parts.push(`<rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="url(#prism-grid)"/>`);

  // Frames
  for (const f of frames) {
    const pal = CANVAS_COLOR_PALETTE[f.color ?? "blue"];
    const fill = dark ? pal.fillDark : pal.fillLight;
    parts.push(
      `<g class="frame">`,
      `<rect x="${f.x}" y="${f.y}" width="${f.width}" height="${f.height}" rx="14" fill="${fill}" fill-opacity="0.55" stroke="${pal.stroke}" stroke-width="1.75" stroke-dasharray="6 4"/>`,
      `<text x="${f.x + 16}" y="${f.y + 26}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="14" font-weight="700" fill="${dark ? pal.badgeTextDark : pal.badgeTextLight}">${escapeXml(f.frameLabel ?? "Group")}</text>`,
    );
    if (f.frameSubtitle) {
      parts.push(
        `<text x="${f.x + 16}" y="${f.y + 44}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="11" fill="${textSecondary}">${escapeXml(f.frameSubtitle.slice(0, 72))}</text>`,
      );
    }
    parts.push(`</g>`);
  }

  // Edges
  for (const e of activeEdges) {
    const from = nodeById.get(e.fromNode);
    const to = nodeById.get(e.toNode);
    if (!from || !to) continue;
    const geom = computeEdgeGeometry(from, to, e);
    const token = e.color ?? "default";
    const pal = CANVAS_COLOR_PALETTE[token];
    const dashAttr = e.dashed ? ` stroke-dasharray="6 4"` : "";
    parts.push(
      `<g class="edge">`,
      `<path d="${geom.pathD}" fill="none" stroke="${pal.stroke}" stroke-width="2"${dashAttr} marker-end="url(#arrow-${token})"/>`,
    );
    if (e.label) {
      const lw = Math.max(46, e.label.length * 6.8 + 16);
      const lx = Math.round(geom.labelX - lw / 2);
      const ly = Math.round(geom.labelY - 11);
      parts.push(
        `<rect x="${lx}" y="${ly}" width="${Math.round(lw)}" height="22" rx="11" fill="${dark ? "#1e222a" : "#ffffff"}" stroke="${pal.stroke}" stroke-width="1"/>`,
        `<text x="${Math.round(geom.labelX)}" y="${Math.round(geom.labelY + 4)}" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="11" font-weight="600" fill="${dark ? pal.badgeTextDark : pal.badgeTextLight}">${escapeXml(e.label)}</text>`,
      );
    }
    parts.push(`</g>`);
  }

  // Cards
  for (const c of cards) {
    const pal = CANVAS_COLOR_PALETTE[c.color ?? "default"];
    const fill = dark ? pal.fillDark : pal.fillLight;
    const maxChars = Math.max(18, Math.floor((c.width - 28) / 7));
    parts.push(
      `<g class="card card-${c.kind}">`,
      `<rect x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}" rx="12" fill="${fill}" stroke="${pal.stroke}" stroke-width="1.5"/>`,
      `<text x="${c.x + 14}" y="${c.y + 22}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="10" font-weight="700" letter-spacing="0.06em" fill="${dark ? pal.badgeTextDark : pal.badgeTextLight}">${escapeXml(c.kind.toUpperCase())}${c.pageNumber ? ` · p.${c.pageNumber}` : ""}${c.year ? ` · ${c.year}` : ""}</text>`,
    );

    const heading =
      c.kind === "paper"
        ? (c.title ?? "Untitled Paper")
        : c.kind === "quote"
          ? `"${c.quoteText ?? ""}"`
          : c.kind === "figure"
            ? (c.caption ?? "Figure Crop")
            : (c.title || (c.markdown ?? "").split("\n")[0] || "Note");

    const titleLines = wrapSvgLines(heading, maxChars, 3);
    titleLines.forEach((line, idx) => {
      parts.push(
        `<text x="${c.x + 14}" y="${c.y + 44 + idx * 17}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="13" font-weight="600" fill="${textPrimary}">${escapeXml(line)}</text>`,
      );
    });

    const bodyText =
      c.kind === "paper"
        ? (c.brief?.problem || c.authors?.slice(0, 3).join(", ") || c.venue || "")
        : c.kind === "quote"
          ? (c.authorYear || c.paperTitle || "")
          : c.kind === "figure"
            ? (c.authorYear || c.paperTitle || "")
            : (c.markdown ?? "");

    if (bodyText) {
      const bodyLines = wrapSvgLines(bodyText, maxChars + 4, 3);
      const startY = c.y + 52 + titleLines.length * 17;
      bodyLines.forEach((line, idx) => {
        if (startY + idx * 15 < c.y + c.height - 10) {
          parts.push(
            `<text x="${c.x + 14}" y="${startY + idx * 15}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="11.5" fill="${textSecondary}">${escapeXml(line)}</text>`,
          );
        }
      });
    }

    parts.push(`</g>`);
  }

  parts.push(`</svg>`);
  return parts.join("\n");
}

export function exportCanvasToMarkdownOutline(board: ResearchCanvasBoard): string {
  const activeNodes = getActiveCanvasNodes(board);
  const activeEdges = getActiveCanvasEdges(board);
  const nodeById = new Map(activeNodes.map((n) => [n.id, n]));
  const frames = activeNodes.filter((n) => n.kind === "frame");
  const assignedIds = new Set<string>();

  const lines: string[] = [`# ${board.name}`, ""];
  if (board.description) {
    lines.push(board.description, "");
  }

  const renderCard = (n: ResearchCanvasNode): string[] => {
    const out: string[] = [];
    const pdfUri = buildZoteroOpenPdfUri(n.attachmentKey, n.pageNumber, n.annotationKey);
    const selectUri = buildZoteroSelectUri(n.itemKey);
    const linkSuffix = pdfUri
      ? ` ([PDF](${pdfUri}))`
      : selectUri
        ? ` ([Zotero](${selectUri}))`
        : "";

    if (n.kind === "paper") {
      const meta = [n.authors?.slice(0, 3).join(", "), n.year ? String(n.year) : "", n.venue]
        .filter(Boolean)
        .join(" · ");
      out.push(`- **${n.title ?? "Untitled Paper"}**${meta ? ` — *${meta}*` : ""}${linkSuffix}`);
      if (n.brief?.problem) out.push(`  - **Problem:** ${n.brief.problem}`);
      if (n.brief?.keyResults?.length) {
        out.push(`  - **Key results:** ${n.brief.keyResults.slice(0, 3).join("; ")}`);
      }
    } else if (n.kind === "quote") {
      const src = [n.authorYear || n.paperTitle, n.pageNumber ? `p.${n.pageNumber}` : ""]
        .filter(Boolean)
        .join(", ");
      out.push(`- > "${n.quoteText ?? ""}" — ${src || "Highlight"}${linkSuffix}`);
      if (n.comment) out.push(`  - *Note:* ${n.comment}`);
    } else if (n.kind === "figure") {
      const src = [n.authorYear || n.paperTitle, n.pageNumber ? `p.${n.pageNumber}` : ""]
        .filter(Boolean)
        .join(", ");
      out.push(`- **Figure:** ${n.caption ?? "Crop"}${src ? ` (${src})` : ""}${linkSuffix}`);
    } else if (n.kind === "note") {
      out.push(`- **${n.title || "Note"}**`);
      const body = (n.markdown ?? "").trim();
      if (body) {
        for (const l of body.split("\n")) out.push(`  ${l}`);
      }
    }
    return out;
  };

  for (const frame of frames) {
    const inside = findNodesInsideFrame(frame, activeNodes);
    lines.push(`## ${frame.frameLabel ?? "Group"}`);
    if (frame.frameSubtitle) lines.push(`*${frame.frameSubtitle}*`);
    lines.push("");
    for (const member of inside) {
      assignedIds.add(member.id);
      lines.push(...renderCard(member));
    }
    lines.push("");
  }

  const ungrouped = activeNodes.filter((n) => n.kind !== "frame" && !assignedIds.has(n.id));
  if (ungrouped.length > 0) {
    if (frames.length > 0) lines.push("## Ungrouped Cards", "");
    for (const n of ungrouped) {
      lines.push(...renderCard(n));
    }
    lines.push("");
  }

  if (activeEdges.length > 0) {
    lines.push("## Semantic Connections", "", "| Source | Relation | Target |", "| --- | --- | --- |");
    for (const e of activeEdges) {
      const from = nodeById.get(e.fromNode);
      const to = nodeById.get(e.toNode);
      if (!from || !to) continue;
      lines.push(
        `| ${formatNodeReference(from).replace(/\|/g, "\\|")} | \`${e.label}\` | ${formatNodeReference(to).replace(/\|/g, "\\|")} |`,
      );
    }
    lines.push("");
  }

  return lines.join("\n").trim() + "\n";
}
