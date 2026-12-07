import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { buildMemoryDraftFromCanvasNote } from "../core/collectionMemory";
import {
  createTranslator,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type I18nKey,
  type UiLocalePreference,
} from "../core/i18n";
import {
  applyClustersToBoard,
  CANVAS_COLOR_PALETTE,
  CANVAS_COLOR_TOKENS,
  clampZoom,
  computeEdgeGeometry,
  computeFitViewport,
  computeFrameBoundsForNodes,
  computeLiveConnectCurvePath,
  computeNodeSnap,
  createCanvasEdge,
  createCanvasHistory,
  createEmptyCanvasBoard,
  createEmptyCanvasStore,
  createFigureNode,
  createFrameNode,
  createNoteNode,
  EDGE_RELATION_DEFAULT_COLORS,
  EDGE_RELATION_DEFAULT_LABELS,
  EDGE_RELATION_OPTIONS,
  findNodesInsideFrame,
  generateCanvasUuid,
  getActiveCanvasEdges,
  getActiveCanvasNodes,
  getNodesBounds,
  getNodesInMarquee,
  getNodeSidePoint,
  getVisibleCanvasEdges,
  getVisibleCanvasNodes,
  layoutNodesGrid,
  layoutNodesTimeline,
  pushCanvasHistory,
  redoCanvasHistory,
  screenToCanvasPoint,
  searchCanvasNodes,
  undoCanvasHistory,
  type CanvasHistoryState,
  type CanvasRect,
  type CanvasSnapGuide,
  type ConcreteEdgeSide,
} from "../core/researchCanvas";
import { clampUiFontSize } from "../core/providers/catalog";
import {
  BRIDGE_CHANNEL,
  type HostToUiMessage,
  type ResearchCanvasBoard,
  type ResearchCanvasClusterPlan,
  type ResearchCanvasColorToken,
  type ResearchCanvasEdge,
  type ResearchCanvasEdgeRelation,
  type ResearchCanvasExportFormat,
  type ResearchCanvasNode,
  type ResearchCanvasPaperCandidate,
  type ResearchCanvasPrivacyBlock,
  type ResearchCanvasStore,
  type ResearchCanvasSynthesisMode,
  type ResearchCanvasViewport,
  type ThemeSnapshot,
  type UiToHostMessage,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import {
  CanvasIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CompassGapIcon,
  GitCompareIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  BookmarkIcon,
  ExternalWindowIcon,
  FileTextIcon,
  FitViewIcon,
  FolderIcon,
  PlusIcon,
  RedoIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TrashIcon,
  UndoIcon,
} from "./components/Icons";
import { MarkdownRenderer } from "./components/MarkdownRenderer";
import { PrismSelect } from "./components/PrismSelect";
import { I18nProvider } from "./i18nContext";

interface WindowWithArgs extends Window {
  arguments?: unknown[];
}

function getHostWindow(): Window | null {
  const opener = window.opener as Window | null | undefined;
  if (opener && !opener.closed && opener !== window) return opener;
  const arg0 = (window as WindowWithArgs).arguments?.[0] as Window | undefined;
  if (arg0 && !arg0.closed && arg0 !== window) return arg0;
  if (window.parent && window.parent !== window) return window.parent;
  return null;
}

const URL_PARAMS = new URLSearchParams(window.location.search);
const BRIDGE_TOKEN = URL_PARAMS.get("token") ?? undefined;

function postToHost(message: UiToHostMessage): boolean {
  try {
    const target = getHostWindow();
    if (target) {
      target.postMessage({ ...message, sourceKind: "canvas", token: BRIDGE_TOKEN }, "*");
      return true;
    }
  } catch {
    // Non-fatal
  }
  return false;
}

function applyThemeSnapshot(theme: ThemeSnapshot): void {
  const root = document.documentElement;
  root.dataset.theme = theme.colorScheme;
  root.dataset.colorScheme = theme.colorScheme;
  root.style.colorScheme = theme.colorScheme;
  root.classList.toggle("prism-dark", theme.colorScheme === "dark");
  for (const [k, v] of Object.entries(theme.vars)) {
    root.style.setProperty(k, v);
  }
}

function applyUiFontSize(size?: number): void {
  if (typeof size !== "number" || !Number.isFinite(size)) return;
  const clamped = clampUiFontSize(size);
  const root = document.documentElement;
  root.style.setProperty("--prism-ui-font-size", `${clamped}px`);
  root.style.setProperty("--prism-ui-scale", `${Number((clamped / 13).toFixed(4))}`);
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || target.isContentEditable;
}

interface DragNodesInteraction {
  mode: "nodes";
  startClientX: number;
  startClientY: number;
  originById: Map<string, { x: number; y: number }>;
  primaryId: string;
  moved: boolean;
}

interface PanInteraction {
  mode: "pan";
  startClientX: number;
  startClientY: number;
  startPanX: number;
  startPanY: number;
}

interface MarqueeInteraction {
  mode: "marquee";
  startWorldX: number;
  startWorldY: number;
  curWorldX: number;
  curWorldY: number;
}

interface ResizeInteraction {
  mode: "resize";
  nodeId: string;
  startClientX: number;
  startClientY: number;
  startWidth: number;
  startHeight: number;
}

interface ConnectInteraction {
  mode: "connect";
  fromNodeId: string;
  fromSide: ConcreteEdgeSide;
  pointerWorldX: number;
  pointerWorldY: number;
}

type CanvasInteraction =
  | DragNodesInteraction
  | PanInteraction
  | MarqueeInteraction
  | ResizeInteraction
  | ConnectInteraction;

interface PrivacyRecoveryState {
  action: "cluster" | "synthesize";
  block: ResearchCanvasPrivacyBlock;
  nodes: ResearchCanvasNode[];
  edges?: ResearchCanvasEdge[];
  offlineClusters?: ResearchCanvasClusterPlan[];
  synthMode?: ResearchCanvasSynthesisMode;
}

export function CanvasApp(): JSX.Element {
  const [localePref, setLocalePref] = useState<UiLocalePreference>("auto");
  const locale = useMemo(() => resolveUiLocale(localePref), [localePref]);
  const t = useMemo(() => createTranslator(locale), [locale]);

  const [store, setStore] = useState<ResearchCanvasStore>(() => createEmptyCanvasStore());
  const [historyByBoard, setHistoryByBoard] = useState<Record<string, CanvasHistoryState>>({});
  const [collections, setCollections] = useState<
    Array<{ key: string; name: string; path: string; itemCount: number }>
  >([]);
  const [libraryPapers, setLibraryPapers] = useState<ResearchCanvasPaperCandidate[]>([]);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryCollectionKey, setLibraryCollectionKey] = useState("");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryLoading, setLibraryLoading] = useState(false);

  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; caption: string } | null>(null);
  const [renamingBoard, setRenamingBoard] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");

  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findCursor, setFindCursor] = useState(0);

  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const [ioMenuOpen, setIoMenuOpen] = useState(false);
  const [synthMode, setSynthMode] = useState<ResearchCanvasSynthesisMode>("related_work");

  const [spacePressed, setSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [snapGuides, setSnapGuides] = useState<CanvasSnapGuide[]>([]);
  const [marqueeRect, setMarqueeRect] = useState<CanvasRect | null>(null);
  const [connectPreview, setConnectPreview] = useState<{
    fromX: number;
    fromY: number;
    fromSide: ConcreteEdgeSide;
    toX: number;
    toY: number;
    hoverTargetId: string | null;
  } | null>(null);
  const minimapDraggingRef = useRef(false);

  const [syncState, setSyncState] = useState<"idle" | "saving" | "synced" | "error">("idle");
  const [isClustering, setIsClustering] = useState(false);
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [privacyRecovery, setPrivacyRecovery] = useState<PrivacyRecoveryState | null>(null);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 1100,
    height: 720,
  });
  const interactionRef = useRef<CanvasInteraction | null>(null);
  const storeRef = useRef<ResearchCanvasStore>(store);
  storeRef.current = store;

  const activeBoard = useMemo<ResearchCanvasBoard>(() => {
    const active = store.boards.find((b) => !b.deletedAt && b.id === store.activeBoardId);
    return active ?? store.boards.find((b) => !b.deletedAt) ?? store.boards[0]!;
  }, [store]);

  const activeBoardRef = useRef<ResearchCanvasBoard>(activeBoard);
  activeBoardRef.current = activeBoard;

  const activeBoards = useMemo(
    () => store.boards.filter((b) => !b.deletedAt),
    [store.boards],
  );

  const activeNodes = useMemo(() => getActiveCanvasNodes(activeBoard), [activeBoard]);
  const activeEdges = useMemo(() => getActiveCanvasEdges(activeBoard), [activeBoard]);
  const nodeById = useMemo(
    () => new Map(activeNodes.map((n) => [n.id, n])),
    [activeNodes],
  );

  // 60fps Frustum Culling (`FR-31.2`)
  const visibleNodes = useMemo(
    () => getVisibleCanvasNodes(activeNodes, activeBoard.viewport, stageSize, 320),
    [activeNodes, activeBoard.viewport, stageSize],
  );
  const visibleEdges = useMemo(
    () => getVisibleCanvasEdges(activeEdges, nodeById, activeBoard.viewport, stageSize, 320),
    [activeEdges, nodeById, activeBoard.viewport, stageSize],
  );

  const visibleFrames = useMemo(
    () => visibleNodes.filter((n) => n.kind === "frame"),
    [visibleNodes],
  );
  const visibleCards = useMemo(
    () => visibleNodes.filter((n) => n.kind !== "frame"),
    [visibleNodes],
  );

  const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const selectedDiffPapers = useMemo(() => {
    const seen = new Set<string>();
    const papers: Array<{ itemKey: string; libraryID?: number }> = [];
    for (const id of selectedNodeIds) {
      const n = nodeById.get(id);
      if (!n || !n.itemKey || seen.has(n.itemKey)) continue;
      seen.add(n.itemKey);
      papers.push({ itemKey: n.itemKey, libraryID: n.libraryID });
    }
    return papers;
  }, [selectedNodeIds, nodeById]);
  const selectedEdge = useMemo(
    () => (selectedEdgeId ? activeEdges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [activeEdges, selectedEdgeId],
  );
  const onBoardPaperByKey = useMemo(() => {
    const map = new Map<string, ResearchCanvasNode>();
    for (const n of activeNodes) {
      if (n.kind === "paper" && n.itemKey && !map.has(n.itemKey)) {
        map.set(n.itemKey, n);
      }
    }
    return map;
  }, [activeNodes]);

  const findMatches = useMemo(
    () => (findOpen && findQuery.trim() ? searchCanvasNodes(activeNodes, findQuery) : []),
    [activeNodes, findOpen, findQuery],
  );
  const findMatchIdSet = useMemo(() => new Set(findMatches.map((m) => m.id)), [findMatches]);
  const activeFindMatch =
    findMatches.length > 0 ? findMatches[findCursor % findMatches.length] ?? null : null;

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  const persistStore = useCallback((nextStore: ResearchCanvasStore) => {
    setStore(nextStore);
    setSyncState("saving");
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:canvasSaveStore",
      store: nextStore,
    });
  }, []);

  const mutateActiveBoard = useCallback(
    (
      updater: (board: ResearchCanvasBoard, now: number) => ResearchCanvasBoard,
      opts?: { recordUndo?: boolean; save?: boolean },
    ) => {
      const now = Date.now();
      const currentStore = storeRef.current;
      const curBoard =
        currentStore.boards.find((b) => !b.deletedAt && b.id === currentStore.activeBoardId) ??
        currentStore.boards.find((b) => !b.deletedAt) ??
        currentStore.boards[0]!;

      if (opts?.recordUndo) {
        setHistoryByBoard((prev) => ({
          ...prev,
          [curBoard.id]: pushCanvasHistory(
            prev[curBoard.id] ?? createCanvasHistory(),
            curBoard,
          ),
        }));
      }

      const updatedBoard = updater(curBoard, now);
      const nextStore: ResearchCanvasStore = {
        ...currentStore,
        boards: currentStore.boards.map((b) => (b.id === curBoard.id ? updatedBoard : b)),
        updatedAt: now,
      };
      if (opts?.save === false) {
        setStore(nextStore);
      } else {
        persistStore(nextStore);
      }
    },
    [persistStore],
  );

  const setViewport = useCallback(
    (updater: (vp: ResearchCanvasViewport) => ResearchCanvasViewport, save = false) => {
      mutateActiveBoard(
        (b) => ({
          ...b,
          viewport: updater(b.viewport),
        }),
        { recordUndo: false, save },
      );
    },
    [mutateActiveBoard],
  );

  // Track stage container size for frustum culling & fit-to-view
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const syncSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Pending request maps for AI / synthesis placement
  const synthTargetNodesRef = useRef<Map<string, ResearchCanvasNode[]>>(new Map());
  const clusterRequestNodesRef = useRef<Map<string, ResearchCanvasNode[]>>(new Map());
  const synthRequestMetaRef = useRef<
    Map<string, { nodes: ResearchCanvasNode[]; edges: ResearchCanvasEdge[]; mode: ResearchCanvasSynthesisMode }>
  >(new Map());

  // Host Message Bridge
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const msg = event.data as HostToUiMessage | undefined;
      if (!msg || msg.channel !== BRIDGE_CHANNEL) return;

      switch (msg.type) {
        case "host:init": {
          applyThemeSnapshot(msg.theme);
          applyUiFontSize(msg.uiFontSize);
          setLocalePref(sanitizeUiLocalePreference(msg.uiLocale));
          break;
        }
        case "host:themeUpdated": {
          applyThemeSnapshot(msg.theme);
          break;
        }
        case "host:providersUpdated": {
          if (msg.uiLocale) setLocalePref(sanitizeUiLocalePreference(msg.uiLocale));
          if (typeof msg.uiFontSize === "number") applyUiFontSize(msg.uiFontSize);
          break;
        }
        case "host:canvasInitContext": {
          const ctx = msg.context;
          setCollections(ctx.collections);
          setLibraryPapers(ctx.recentPapers);
          if (ctx.lastSyncedAt) setSyncState("synced");

          let loadedStore = ctx.store;
          if (ctx.pendingSeedNodes && ctx.pendingSeedNodes.length > 0) {
            const now = Date.now();
            const curActive =
              loadedStore.boards.find((b) => !b.deletedAt && b.id === loadedStore.activeBoardId) ??
              loadedStore.boards.find((b) => !b.deletedAt);
            const curHasNodes = curActive ? getActiveCanvasNodes(curActive).length > 0 : false;
            const shouldCreateFresh = Boolean(ctx.pendingSeedBoardTitle && curHasNodes);

            if (shouldCreateFresh || !curActive) {
              const fresh = createEmptyCanvasBoard(ctx.pendingSeedBoardTitle || "Research Canvas", {
                now,
              });
              fresh.nodes = ctx.pendingSeedNodes;
              fresh.edges = ctx.pendingSeedEdges ?? [];
              fresh.viewport = computeFitViewport(
                fresh.nodes,
                stageRef.current?.clientWidth || 1100,
                stageRef.current?.clientHeight || 720,
              );
              loadedStore = {
                ...loadedStore,
                activeBoardId: fresh.id,
                boards: [...loadedStore.boards, fresh],
                updatedAt: now,
              };
            } else {
              const existingBounds = getNodesBounds(curActive.nodes);
              const offsetX = existingBounds ? Math.round(existingBounds.x + existingBounds.width + 80) : 0;
              const shiftedNodes = existingBounds
                ? ctx.pendingSeedNodes.map((n) => ({ ...n, x: n.x + offsetX }))
                : ctx.pendingSeedNodes;
              const nextNodes = [...curActive.nodes, ...shiftedNodes];
              const nextEdges = [...curActive.edges, ...(ctx.pendingSeedEdges ?? [])];
              const nextBoard: ResearchCanvasBoard = {
                ...curActive,
                name: !curHasNodes && ctx.pendingSeedBoardTitle ? ctx.pendingSeedBoardTitle : curActive.name,
                nodes: nextNodes,
                edges: nextEdges,
                viewport: computeFitViewport(
                  nextNodes,
                  stageRef.current?.clientWidth || 1100,
                  stageRef.current?.clientHeight || 720,
                ),
                updatedAt: now,
              };
              loadedStore = {
                ...loadedStore,
                boards: loadedStore.boards.map((b) => (b.id === curActive.id ? nextBoard : b)),
                updatedAt: now,
              };
            }
            persistStore(loadedStore);
            setSelectedNodeIds(ctx.pendingSeedNodes.map((n) => n.id));
          } else {
            setStore(loadedStore);
          }
          break;
        }
        case "host:canvasStoreSaved": {
          setSyncState(msg.ok ? "synced" : "error");
          if (!msg.ok && msg.error) {
            showToast(msg.error, true);
          }
          break;
        }
        case "host:canvasLibrarySearchResult": {
          setLibraryLoading(false);
          setLibraryPapers(msg.papers);
          break;
        }
        case "host:canvasNodesHydrated": {
          if (msg.error) {
            showToast(msg.error, true);
            break;
          }
          if (msg.nodes.length > 0) {
            const curBoard = activeBoardRef.current;
            const curActiveNodes = getActiveCanvasNodes(curBoard);
            const existingPaperKeys = new Set(
              curActiveNodes
                .filter((n) => n.kind === "paper" && n.itemKey)
                .map((n) => n.itemKey!),
            );
            const dedupedNodes = msg.nodes.filter(
              (n) => !(n.kind === "paper" && n.itemKey && existingPaperKeys.has(n.itemKey)),
            );
            if (dedupedNodes.length === 0) {
              showToast(t("canvas.alreadyOnBoard"));
              break;
            }
            const wasEmpty = curActiveNodes.length === 0;
            mutateActiveBoard(
              (b, now) => {
                const nextNodes = [...b.nodes, ...dedupedNodes];
                return {
                  ...b,
                  nodes: nextNodes,
                  edges: [...b.edges, ...(msg.edges ?? [])],
                  viewport:
                    wasEmpty && dedupedNodes.length > 1
                      ? computeFitViewport(
                          nextNodes,
                          stageRef.current?.clientWidth || 1100,
                          stageRef.current?.clientHeight || 720,
                        )
                      : b.viewport,
                  updatedAt: now,
                };
              },
              { recordUndo: true },
            );
            setSelectedNodeIds(dedupedNodes.map((n) => n.id));
            showToast(t("canvas.toastAddedCards", { count: dedupedNodes.length }));
          } else if (msg.notice) {
            showToast(msg.notice);
          }
          break;
        }
        case "host:canvasAutoClusterResult": {
          setIsClustering(false);
          const targetNodes = clusterRequestNodesRef.current.get(msg.requestId) ?? [];
          clusterRequestNodesRef.current.delete(msg.requestId);
          if (msg.privacyBlocked) {
            setPrivacyRecovery({
              action: "cluster",
              block: msg.privacyBlocked,
              nodes: targetNodes,
              offlineClusters: msg.clusters,
            });
            break;
          }
          if (!msg.ok || !msg.clusters || msg.clusters.length === 0) {
            showToast(msg.error || t("canvas.clusterFailed"), true);
            break;
          }
          setPrivacyRecovery(null);
          mutateActiveBoard(
            (b, now) => {
              const clustered = applyClustersToBoard(b, msg.clusters!, { now });
              return {
                ...clustered,
                viewport: computeFitViewport(
                  clustered.nodes,
                  stageRef.current?.clientWidth || 1100,
                  stageRef.current?.clientHeight || 720,
                ),
              };
            },
            { recordUndo: true },
          );
          showToast(
            t("canvas.toastClustered", {
              count: msg.clusters.length,
            }),
          );
          break;
        }
        case "host:canvasSynthesizeResult": {
          setIsSynthesizing(false);
          const targetNodes = synthTargetNodesRef.current.get(msg.requestId) ?? [];
          const meta = synthRequestMetaRef.current.get(msg.requestId);
          synthTargetNodesRef.current.delete(msg.requestId);
          synthRequestMetaRef.current.delete(msg.requestId);

          if (msg.privacyBlocked && meta) {
            setPrivacyRecovery({
              action: "synthesize",
              block: msg.privacyBlocked,
              nodes: meta.nodes,
              edges: meta.edges,
              synthMode: meta.mode,
            });
            break;
          }
          if (!msg.ok) {
            showToast(msg.error || t("canvas.synthFailed"), true);
            break;
          }
          setPrivacyRecovery(null);
          if (msg.draftMarkdown) {
            const bounds = getNodesBounds(targetNodes);
            const x = bounds ? Math.round(bounds.x + bounds.width + 56) : 160;
            const y = bounds ? Math.round(bounds.y) : 140;
            const note = createNoteNode({
              x,
              y,
              width: 420,
              height: 360,
              title: msg.draftTitle || t("canvas.synthNoteTitle"),
              markdown: msg.draftMarkdown,
              color: "purple",
            });
            mutateActiveBoard(
              (b, now) => ({
                ...b,
                nodes: [...b.nodes, note],
                updatedAt: now,
              }),
              { recordUndo: true },
            );
            setSelectedNodeIds([note.id]);
            showToast(t("canvas.toastSynthesizedNote"));
          } else {
            showToast(t("canvas.toastOpenedInChat"));
          }
          break;
        }
        case "host:canvasExportResult": {
          if (!msg.cancelled) {
            showToast(msg.message || (msg.ok ? t("canvas.exportSuccess") : t("canvas.exportFailed")), !msg.ok);
          }
          break;
        }
        case "host:collectionMemoryActionResult": {
          if (msg.action === "save") {
            showToast(
              msg.ok
                ? t("memory.savedToCollectionToast", {
                    count: msg.savedCount ?? 1,
                    name: msg.collectionName ?? "",
                  })
                : msg.message || t("memory.saveFailedToast"),
              !msg.ok,
            );
          }
          break;
        }
        case "host:canvasImportResult": {
          if (msg.cancelled) break;
          if (!msg.ok || !msg.board) {
            showToast(msg.message || t("canvas.importFailed"), true);
            break;
          }
          const imported = msg.board;
          imported.viewport = computeFitViewport(
            imported.nodes,
            stageRef.current?.clientWidth || 1100,
            stageRef.current?.clientHeight || 720,
          );
          const nextStore: ResearchCanvasStore = {
            ...storeRef.current,
            activeBoardId: imported.id,
            boards: [...storeRef.current.boards, imported],
            updatedAt: Date.now(),
          };
          persistStore(nextStore);
          setSelectedNodeIds([]);
          setSelectedEdgeId(null);
          showToast(msg.message || t("canvas.importSuccess"));
          break;
        }
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:ready" });
    return () => window.removeEventListener("message", onMessage);
  }, [mutateActiveBoard, persistStore, showToast, t]);

  // Debounced Zotero library search inside slide-over drawer
  useEffect(() => {
    if (!libraryOpen) return;
    setLibraryLoading(true);
    const timer = window.setTimeout(() => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:canvasSearchLibrary",
        requestId: createUuid(),
        query: libraryQuery,
        collectionKey: libraryCollectionKey || undefined,
      });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [libraryOpen, libraryQuery, libraryCollectionKey]);

  // Undo / Redo
  const currentHistory = historyByBoard[activeBoard.id] ?? createCanvasHistory();
  const canUndo = currentHistory.past.length > 0;
  const canRedo = currentHistory.future.length > 0;

  const handleUndo = useCallback(() => {
    const b = activeBoardRef.current;
    const h = historyByBoard[b.id] ?? createCanvasHistory();
    const res = undoCanvasHistory(h, b);
    if (!res) return;
    setHistoryByBoard((prev) => ({ ...prev, [b.id]: res.history }));
    const nextStore: ResearchCanvasStore = {
      ...storeRef.current,
      boards: storeRef.current.boards.map((item) => (item.id === b.id ? res.board : item)),
      updatedAt: res.board.updatedAt,
    };
    persistStore(nextStore);
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
  }, [historyByBoard, persistStore]);

  const handleRedo = useCallback(() => {
    const b = activeBoardRef.current;
    const h = historyByBoard[b.id] ?? createCanvasHistory();
    const res = redoCanvasHistory(h, b);
    if (!res) return;
    setHistoryByBoard((prev) => ({ ...prev, [b.id]: res.history }));
    const nextStore: ResearchCanvasStore = {
      ...storeRef.current,
      boards: storeRef.current.boards.map((item) => (item.id === b.id ? res.board : item)),
      updatedAt: res.board.updatedAt,
    };
    persistStore(nextStore);
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
  }, [historyByBoard, persistStore]);

  const handleFitView = useCallback(() => {
    const b = activeBoardRef.current;
    const nextVp = computeFitViewport(b.nodes, stageSize.width, stageSize.height);
    setViewport(() => nextVp, true);
  }, [setViewport, stageSize.height, stageSize.width]);

  const handleZoomBy = useCallback(
    (factor: number) => {
      const cx = stageSize.width / 2;
      const cy = stageSize.height / 2;
      setViewport((vp) => {
        const nextZoom = clampZoom(vp.zoom * factor);
        const worldX = (cx - vp.panX) / vp.zoom;
        const worldY = (cy - vp.panY) / vp.zoom;
        return {
          zoom: nextZoom,
          panX: Math.round(cx - worldX * nextZoom),
          panY: Math.round(cy - worldY * nextZoom),
        };
      });
    },
    [setViewport, stageSize.height, stageSize.width],
  );

  const handleDeleteSelection = useCallback(() => {
    if (selectedEdgeId) {
      mutateActiveBoard(
        (b, now) => ({
          ...b,
          edges: b.edges.map((e) =>
            e.id === selectedEdgeId ? { ...e, deletedAt: now, updatedAt: now } : e,
          ),
          updatedAt: now,
        }),
        { recordUndo: true },
      );
      setSelectedEdgeId(null);
      return;
    }
    if (selectedNodeIds.length === 0) return;
    const delSet = new Set(selectedNodeIds);
    mutateActiveBoard(
      (b, now) => ({
        ...b,
        nodes: b.nodes.map((n) => (delSet.has(n.id) ? { ...n, deletedAt: now, updatedAt: now } : n)),
        edges: b.edges.map((e) =>
          delSet.has(e.fromNode) || delSet.has(e.toNode)
            ? { ...e, deletedAt: now, updatedAt: now }
            : e,
        ),
        updatedAt: now,
      }),
      { recordUndo: true },
    );
    setSelectedNodeIds([]);
  }, [mutateActiveBoard, selectedEdgeId, selectedNodeIds]);

  const centerOnNode = useCallback(
    (node: ResearchCanvasNode) => {
      const cx = node.x + node.width / 2;
      const cy = node.y + node.height / 2;
      setViewport(
        (vp) => ({
          ...vp,
          panX: Math.round(stageSize.width / 2 - cx * vp.zoom),
          panY: Math.round(stageSize.height / 2 - cy * vp.zoom),
        }),
        false,
      );
      setSelectedNodeIds([node.id]);
      setSelectedEdgeId(null);
    },
    [setViewport, stageSize.height, stageSize.width],
  );

  // Close topbar menus on outside click
  useEffect(() => {
    if (!layoutMenuOpen && !ioMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.(".prism-canvas-menu-anchor")) return;
      setLayoutMenuOpen(false);
      setIoMenuOpen(false);
    };
    window.addEventListener("mousedown", onDocDown);
    return () => window.removeEventListener("mousedown", onDocDown);
  }, [ioMenuOpen, layoutMenuOpen]);

  // Auto-center active find match when cycling Quick-Find
  const activeFindMatchId = activeFindMatch?.id ?? null;
  const activeFindMatchRef = useRef<ResearchCanvasNode | null>(null);
  activeFindMatchRef.current = activeFindMatch;
  useEffect(() => {
    if (activeFindMatchId && activeFindMatchRef.current) {
      centerOnNode(activeFindMatchRef.current);
    }
  }, [activeFindMatchId, centerOnNode]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFindOpen(true);
        setFindCursor(0);
        return;
      }
      if (e.key === "Escape") {
        if (lightboxImage) {
          setLightboxImage(null);
          return;
        }
        setLayoutMenuOpen(false);
        setIoMenuOpen(false);
        setSelectedEdgeId(null);
        setEditingNodeId(null);
        setRenamingBoard(false);
        setPrivacyRecovery(null);
        setFindOpen(false);
        if (!isEditableElement(e.target)) {
          setSelectedNodeIds([]);
        }
        return;
      }
      if (isEditableElement(e.target)) return;

      if (e.code === "Space") {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelectedNodeIds(getActiveCanvasNodes(activeBoardRef.current).map((n) => n.id));
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        handleDeleteSelection();
        return;
      }
      if (e.key.toLowerCase() === "f" && !mod) {
        e.preventDefault();
        handleFitView();
        return;
      }
      if (e.key === "0" && !mod) {
        e.preventDefault();
        setViewport((vp) => ({ ...vp, zoom: 1 }), true);
        return;
      }
      if ((e.key === "=" || e.key === "+") && !mod) {
        e.preventDefault();
        handleZoomBy(1.15);
        return;
      }
      if (e.key === "-" && !mod) {
        e.preventDefault();
        handleZoomBy(1 / 1.15);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [
    handleDeleteSelection,
    handleFitView,
    handleRedo,
    handleUndo,
    handleZoomBy,
    lightboxImage,
    setViewport,
  ]);

  // ── Board Operations ───────────────────────────────────────────────────────

  const handleSelectBoard = useCallback(
    (boardId: string) => {
      if (boardId === storeRef.current.activeBoardId) return;
      persistStore({
        ...storeRef.current,
        activeBoardId: boardId,
        updatedAt: Date.now(),
      });
      setSelectedNodeIds([]);
      setSelectedEdgeId(null);
      setEditingNodeId(null);
      setPrivacyRecovery(null);
    },
    [persistStore],
  );

  const handleNewBoard = useCallback(() => {
    const idx = activeBoards.length + 1;
    const fresh = createEmptyCanvasBoard(`${t("canvas.defaultBoardName")} ${idx}`);
    persistStore({
      ...storeRef.current,
      activeBoardId: fresh.id,
      boards: [...storeRef.current.boards, fresh],
      updatedAt: fresh.createdAt,
    });
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
  }, [activeBoards.length, persistStore, t]);

  const handleCommitBoardRename = useCallback(() => {
    const trimmed = renameDraft.trim();
    setRenamingBoard(false);
    if (!trimmed || trimmed === activeBoardRef.current.name) return;
    mutateActiveBoard((b, now) => ({ ...b, name: trimmed, updatedAt: now }));
  }, [mutateActiveBoard, renameDraft]);

  const handleDeleteCurrentBoard = useCallback(() => {
    if (activeBoards.length <= 1) return;
    const now = Date.now();
    const targetId = activeBoardRef.current.id;
    const remaining = activeBoards.filter((b) => b.id !== targetId);
    const nextActiveId = remaining[0]?.id ?? targetId;
    persistStore({
      ...storeRef.current,
      activeBoardId: nextActiveId,
      boards: storeRef.current.boards.map((b) =>
        b.id === targetId ? { ...b, deletedAt: now, updatedAt: now } : b,
      ),
      updatedAt: now,
    });
    setSelectedNodeIds([]);
    setSelectedEdgeId(null);
  }, [activeBoards, persistStore]);

  // ── Creation & Node Mutation Helpers ───────────────────────────────────────

  const getViewportCenterWorld = useCallback(() => {
    const vp = activeBoardRef.current.viewport;
    return screenToCanvasPoint(stageSize.width / 2, stageSize.height / 2, vp);
  }, [stageSize.height, stageSize.width]);

  const handleAddNote = useCallback(() => {
    const center = getViewportCenterWorld();
    const note = createNoteNode({
      x: Math.round(center.x - 138 + (Math.random() - 0.5) * 40),
      y: Math.round(center.y - 94 + (Math.random() - 0.5) * 40),
      title: t("canvas.newNoteTitle"),
      markdown: t("canvas.newNotePlaceholder"),
      color: "purple",
    });
    mutateActiveBoard(
      (b, now) => ({
        ...b,
        nodes: [...b.nodes, note],
        updatedAt: now,
      }),
      { recordUndo: true },
    );
    setSelectedNodeIds([note.id]);
    setEditingNodeId(note.id);
  }, [getViewportCenterWorld, mutateActiveBoard, t]);

  const handleAddOrWrapFrame = useCallback(() => {
    const selectedCards = activeNodes.filter(
      (n) => selectedSet.has(n.id) && n.kind !== "frame",
    );
    const rect =
      selectedCards.length > 0
        ? computeFrameBoundsForNodes(selectedCards)
        : (() => {
            const c = getViewportCenterWorld();
            return { x: Math.round(c.x - 280), y: Math.round(c.y - 190), width: 560, height: 380 };
          })();
    const frame = createFrameNode({
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      frameLabel: t("canvas.newFrameLabel"),
      frameKind: "group",
      color: "blue",
    });
    mutateActiveBoard(
      (b, now) => ({
        ...b,
        nodes: [frame, ...b.nodes],
        updatedAt: now,
      }),
      { recordUndo: true },
    );
    setSelectedNodeIds([frame.id]);
  }, [activeNodes, getViewportCenterWorld, mutateActiveBoard, selectedSet, t]);

  const handleDuplicateSelection = useCallback(() => {
    if (selectedNodeIds.length === 0) return;
    const now = Date.now();
    const clones = activeNodes
      .filter((n) => selectedSet.has(n.id))
      .map((n) => ({
        ...n,
        id: generateCanvasUuid(),
        x: n.x + 32,
        y: n.y + 32,
        createdAt: now,
        updatedAt: now,
      }));
    if (clones.length === 0) return;
    mutateActiveBoard(
      (b) => ({
        ...b,
        nodes: [...b.nodes, ...clones],
        updatedAt: now,
      }),
      { recordUndo: true },
    );
    setSelectedNodeIds(clones.map((c) => c.id));
  }, [activeNodes, mutateActiveBoard, selectedNodeIds.length, selectedSet]);

  const handleColorSelection = useCallback(
    (color: ResearchCanvasColorToken) => {
      if (selectedNodeIds.length === 0) return;
      mutateActiveBoard(
        (b, now) => ({
          ...b,
          nodes: b.nodes.map((n) =>
            selectedSet.has(n.id) ? { ...n, color, updatedAt: now } : n,
          ),
          updatedAt: now,
        }),
        { recordUndo: true },
      );
    },
    [mutateActiveBoard, selectedNodeIds.length, selectedSet],
  );

  const handleAddPaperFromLibrary = useCallback(
    (paper: ResearchCanvasPaperCandidate) => {
      const existing = onBoardPaperByKey.get(paper.itemKey);
      if (existing) {
        centerOnNode(existing);
        showToast(t("canvas.focusedExistingPaper"));
        return;
      }
      const center = getViewportCenterWorld();
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:canvasHydrateItems",
        requestId: createUuid(),
        itemKeys: [paper.itemKey],
        libraryID: paper.libraryID,
        dropX: Math.round(center.x - 152 + (Math.random() - 0.5) * 60),
        dropY: Math.round(center.y - 96 + (Math.random() - 0.5) * 60),
      });
    },
    [centerOnNode, getViewportCenterWorld, onBoardPaperByKey, showToast, t],
  );

  const handleAddCollectionToCanvas = useCallback(() => {
    if (!libraryCollectionKey) return;
    const center = getViewportCenterWorld();
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:canvasHydrateItems",
      requestId: createUuid(),
      collectionKey: libraryCollectionKey,
      dropX: Math.round(center.x - 320),
      dropY: Math.round(center.y - 200),
    });
  }, [getViewportCenterWorld, libraryCollectionKey]);

  // ── Layout & AI Actions (`AI Auto-Cluster`, `Synthesize Region`) ───────────

  const handleApplyLayout = useCallback(
    (mode: "grid" | "timeline") => {
      setLayoutMenuOpen(false);
      mutateActiveBoard(
        (b, now) => {
          const nextNodes =
            mode === "grid"
              ? layoutNodesGrid(b.nodes, { now })
              : layoutNodesTimeline(b.nodes, { now });
          return {
            ...b,
            nodes: nextNodes,
            viewport: computeFitViewport(nextNodes, stageSize.width, stageSize.height),
            updatedAt: now,
          };
        },
        { recordUndo: true },
      );
    },
    [mutateActiveBoard, stageSize.height, stageSize.width],
  );

  const handleRunAutoCluster = useCallback(
    (opts?: { overrideProviderId?: string; overrideModel?: string; offlineOnly?: boolean }) => {
      const selectedCards = activeNodes.filter(
        (n) => selectedSet.has(n.id) && n.kind !== "frame",
      );
      const targetNodes =
        selectedCards.length >= 2
          ? selectedCards
          : activeNodes.filter((n) => n.kind !== "frame");
      if (targetNodes.length < 2) {
        showToast(t("canvas.needTwoCardsToCluster"), true);
        return;
      }
      setIsClustering(true);
      const reqId = createUuid();
      clusterRequestNodesRef.current.set(reqId, targetNodes);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:canvasAutoCluster",
        requestId: reqId,
        nodes: targetNodes,
        overrideProviderId: opts?.overrideProviderId,
        overrideModel: opts?.overrideModel,
        offlineOnly: opts?.offlineOnly,
      });
    },
    [activeNodes, selectedSet, showToast, t],
  );

  const handleSynthesizeSelection = useCallback(
    (
      target: "canvas_note" | "workspace_chat",
      opts?: { overrideProviderId?: string; overrideModel?: string; modeOverride?: ResearchCanvasSynthesisMode },
    ) => {
      const targetNodes = activeNodes.filter((n) => selectedSet.has(n.id));
      if (targetNodes.length === 0) return;
      // Include cards inside any selected frame automatically
      const expandedIds = new Set(targetNodes.map((n) => n.id));
      for (const n of targetNodes) {
        if (n.kind === "frame") {
          for (const inner of findNodesInsideFrame(n, activeNodes)) {
            expandedIds.add(inner.id);
          }
        }
      }
      const finalNodes = activeNodes.filter((n) => expandedIds.has(n.id));
      const finalEdges = activeEdges.filter(
        (e) => expandedIds.has(e.fromNode) && expandedIds.has(e.toNode),
      );
      const mode = opts?.modeOverride ?? synthMode;

      setIsSynthesizing(true);
      const reqId = createUuid();
      synthTargetNodesRef.current.set(reqId, finalNodes);
      synthRequestMetaRef.current.set(reqId, { nodes: finalNodes, edges: finalEdges, mode });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:canvasSynthesizeRegion",
        requestId: reqId,
        nodes: finalNodes,
        edges: finalEdges,
        mode,
        target,
        overrideProviderId: opts?.overrideProviderId,
        overrideModel: opts?.overrideModel,
      });
    },
    [activeEdges, activeNodes, selectedSet, synthMode],
  );

  // ── Export & Import (.canvas / .svg / .md) ─────────────────────────────────

  const handleExport = useCallback((format: ResearchCanvasExportFormat) => {
    setIoMenuOpen(false);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:canvasExport",
      requestId: createUuid(),
      board: activeBoardRef.current,
      format,
    });
  }, []);

  const handleImportJsonCanvas = useCallback(() => {
    setIoMenuOpen(false);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:canvasImportJsonCanvas",
      requestId: createUuid(),
    });
  }, []);

  // ── Pointer & Wheel Interactions (60fps Pan/Zoom, Drag, Lasso, Connect, Resize) ──

  const handleStageWheel = useCallback(
    (e: WheelEvent) => {
      // Allow normal vertical scroll inside scrollable card bodies unless pinching/zooming
      const target = e.target as HTMLElement | null;
      const insideCardBody = target?.closest?.(".prism-cnode-body");
      const isPinchOrZoom = e.ctrlKey || e.metaKey || e.altKey;
      if (insideCardBody && !isPinchOrZoom) {
        const scrollable = insideCardBody as HTMLElement;
        if (scrollable.scrollHeight > scrollable.clientHeight + 2) {
          return;
        }
      }

      e.preventDefault();
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;

      // Trackpad pinch (ctrlKey) or notched desktop mouse wheel (deltaX === 0 & large deltaY) -> zoom around pointer
      const isNotchedWheel = !isPinchOrZoom && e.deltaX === 0 && Math.abs(e.deltaY) >= 48 && Number.isInteger(e.deltaY);
      if (isPinchOrZoom || isNotchedWheel) {
        const factor = Math.exp(-e.deltaY * (isPinchOrZoom ? 0.0085 : 0.0018));
        setViewport((vp) => {
          const nextZoom = clampZoom(vp.zoom * factor);
          const wx = (pointerX - vp.panX) / vp.zoom;
          const wy = (pointerY - vp.panY) / vp.zoom;
          return {
            zoom: nextZoom,
            panX: Math.round(pointerX - wx * nextZoom),
            panY: Math.round(pointerY - wy * nextZoom),
          };
        });
      } else {
        setViewport((vp) => ({
          ...vp,
          panX: Math.round(vp.panX - e.deltaX),
          panY: Math.round(vp.panY - e.deltaY),
        }));
      }
    },
    [setViewport],
  );

  const handleStageMouseDown = useCallback(
    (e: MouseEvent) => {
      if (e.target !== stageRef.current && !(e.target as HTMLElement)?.classList?.contains("prism-canvas-world")) {
        return;
      }
      setLayoutMenuOpen(false);
      setIoMenuOpen(false);
      setSelectedEdgeId(null);
      setEditingNodeId(null);

      // Middle click or Space+click -> pan stage
      if (e.button === 1 || spacePressed) {
        e.preventDefault();
        setIsPanning(true);
        const vp = activeBoardRef.current.viewport;
        interactionRef.current = {
          mode: "pan",
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: vp.panX,
          startPanY: vp.panY,
        };
        return;
      }

      if (e.button !== 0) return;
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const pt = screenToCanvasPoint(
        e.clientX - rect.left,
        e.clientY - rect.top,
        activeBoardRef.current.viewport,
      );
      setSelectedNodeIds([]);
      interactionRef.current = {
        mode: "marquee",
        startWorldX: pt.x,
        startWorldY: pt.y,
        curWorldX: pt.x,
        curWorldY: pt.y,
      };
      setMarqueeRect({ x: pt.x, y: pt.y, width: 0, height: 0 });
    },
    [spacePressed],
  );

  const handleNodeMouseDown = useCallback(
    (node: ResearchCanvasNode, e: MouseEvent) => {
      if (e.button !== 0) return;
      if (isEditableElement(e.target)) return;
      if ((e.target as HTMLElement)?.closest?.("button, a, .prism-cnode-port, .prism-cnode-resize")) {
        return;
      }
      e.stopPropagation();

      if (spacePressed) {
        setIsPanning(true);
        const vp = activeBoardRef.current.viewport;
        interactionRef.current = {
          mode: "pan",
          startClientX: e.clientX,
          startClientY: e.clientY,
          startPanX: vp.panX,
          startPanY: vp.panY,
        };
        return;
      }

      setSelectedEdgeId(null);
      let nextSelection: string[];
      if (e.shiftKey) {
        nextSelection = selectedSet.has(node.id)
          ? selectedNodeIds.filter((id) => id !== node.id)
          : [...selectedNodeIds, node.id];
      } else if (selectedSet.has(node.id)) {
        nextSelection = selectedNodeIds;
      } else {
        nextSelection = [node.id];
      }
      setSelectedNodeIds(nextSelection);

      const moveIds = new Set(nextSelection);
      // Dragging a frame carries all cards inside that frame smoothly together
      const allActive = getActiveCanvasNodes(activeBoardRef.current);
      for (const id of nextSelection) {
        const n = allActive.find((item) => item.id === id);
        if (n?.kind === "frame") {
          for (const inner of findNodesInsideFrame(n, allActive)) {
            moveIds.add(inner.id);
          }
        }
      }

      const originById = new Map<string, { x: number; y: number }>();
      for (const n of allActive) {
        if (moveIds.has(n.id)) {
          originById.set(n.id, { x: n.x, y: n.y });
        }
      }

      interactionRef.current = {
        mode: "nodes",
        startClientX: e.clientX,
        startClientY: e.clientY,
        originById,
        primaryId: node.id,
        moved: false,
      };
    },
    [selectedNodeIds, selectedSet, spacePressed],
  );

  const handleResizeMouseDown = useCallback(
    (node: ResearchCanvasNode, e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      setHistoryByBoard((prev) => ({
        ...prev,
        [activeBoardRef.current.id]: pushCanvasHistory(
          prev[activeBoardRef.current.id] ?? createCanvasHistory(),
          activeBoardRef.current,
        ),
      }));
      interactionRef.current = {
        mode: "resize",
        nodeId: node.id,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startWidth: node.width,
        startHeight: node.height,
      };
    },
    [],
  );

  const handlePortMouseDown = useCallback(
    (node: ResearchCanvasNode, side: ConcreteEdgeSide, e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const startPt = getNodeSidePoint(node, side);
      interactionRef.current = {
        mode: "connect",
        fromNodeId: node.id,
        fromSide: side,
        pointerWorldX: startPt.x,
        pointerWorldY: startPt.y,
      };
      setConnectPreview({
        fromX: startPt.x,
        fromY: startPt.y,
        fromSide: side,
        toX: startPt.x,
        toY: startPt.y,
        hoverTargetId: null,
      });
    },
    [],
  );

  // Global window mousemove / mouseup listeners for silky 60fps dragging
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const active = interactionRef.current;
      if (!active) return;

      if (active.mode === "pan") {
        const dx = e.clientX - active.startClientX;
        const dy = e.clientY - active.startClientY;
        setViewport((vp) => ({
          ...vp,
          panX: Math.round(active.startPanX + dx),
          panY: Math.round(active.startPanY + dy),
        }));
        return;
      }

      if (active.mode === "marquee") {
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        const pt = screenToCanvasPoint(
          e.clientX - rect.left,
          e.clientY - rect.top,
          activeBoardRef.current.viewport,
        );
        active.curWorldX = pt.x;
        active.curWorldY = pt.y;
        const box: CanvasRect = {
          x: Math.min(active.startWorldX, pt.x),
          y: Math.min(active.startWorldY, pt.y),
          width: Math.abs(pt.x - active.startWorldX),
          height: Math.abs(pt.y - active.startWorldY),
        };
        setMarqueeRect(box);
        setSelectedNodeIds(getNodesInMarquee(activeBoardRef.current.nodes, box));
        return;
      }

      if (active.mode === "nodes") {
        const z = activeBoardRef.current.viewport.zoom;
        const rawDx = (e.clientX - active.startClientX) / z;
        const rawDy = (e.clientY - active.startClientY) / z;
        if (!active.moved && Math.hypot(rawDx, rawDy) < 3) return;
        if (!active.moved) {
          active.moved = true;
          setHistoryByBoard((prev) => ({
            ...prev,
            [activeBoardRef.current.id]: pushCanvasHistory(
              prev[activeBoardRef.current.id] ?? createCanvasHistory(),
              activeBoardRef.current,
            ),
          }));
        }

        const primaryOrigin = active.originById.get(active.primaryId);
        const primaryNode = activeBoardRef.current.nodes.find((n) => n.id === active.primaryId);
        let snapDx = rawDx;
        let snapDy = rawDy;
        if (primaryOrigin && primaryNode) {
          const others = activeBoardRef.current.nodes.filter(
            (n) => !n.deletedAt && !active.originById.has(n.id),
          );
          const snap = computeNodeSnap(
            {
              x: primaryOrigin.x + rawDx,
              y: primaryOrigin.y + rawDy,
              width: primaryNode.width,
              height: primaryNode.height,
            },
            others,
          );
          snapDx = snap.x - primaryOrigin.x;
          snapDy = snap.y - primaryOrigin.y;
          setSnapGuides(snap.guides);
        }

        mutateActiveBoard(
          (b, now) => ({
            ...b,
            nodes: b.nodes.map((n) => {
              const orig = active.originById.get(n.id);
              if (!orig) return n;
              return {
                ...n,
                x: Math.round(orig.x + snapDx),
                y: Math.round(orig.y + snapDy),
                updatedAt: now,
              };
            }),
            updatedAt: now,
          }),
          { recordUndo: false, save: false },
        );
        return;
      }

      if (active.mode === "resize") {
        const z = activeBoardRef.current.viewport.zoom;
        const nextW = Math.max(180, Math.round(active.startWidth + (e.clientX - active.startClientX) / z));
        const nextH = Math.max(110, Math.round(active.startHeight + (e.clientY - active.startClientY) / z));
        mutateActiveBoard(
          (b, now) => ({
            ...b,
            nodes: b.nodes.map((n) =>
              n.id === active.nodeId ? { ...n, width: nextW, height: nextH, updatedAt: now } : n,
            ),
            updatedAt: now,
          }),
          { recordUndo: false, save: false },
        );
        return;
      }

      if (active.mode === "connect") {
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect) return;
        const pt = screenToCanvasPoint(
          e.clientX - rect.left,
          e.clientY - rect.top,
          activeBoardRef.current.viewport,
        );
        active.pointerWorldX = pt.x;
        active.pointerWorldY = pt.y;
        const fromNode = activeBoardRef.current.nodes.find((n) => n.id === active.fromNodeId);
        if (fromNode) {
          const fromPt = getNodeSidePoint(fromNode, active.fromSide);
          const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
          const hoveredEl = under?.closest?.(".prism-cnode") as HTMLElement | null;
          const hoverId = hoveredEl?.dataset?.nodeId;
          setConnectPreview({
            fromX: fromPt.x,
            fromY: fromPt.y,
            fromSide: active.fromSide,
            toX: pt.x,
            toY: pt.y,
            hoverTargetId: hoverId && hoverId !== active.fromNodeId ? hoverId : null,
          });
        }
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      minimapDraggingRef.current = false;
      const active = interactionRef.current;
      if (!active) return;
      interactionRef.current = null;
      setIsPanning(false);
      setSnapGuides([]);
      setMarqueeRect(null);
      setConnectPreview(null);

      if (active.mode === "nodes" && active.moved) {
        persistStore(storeRef.current);
      } else if (active.mode === "resize" || active.mode === "pan") {
        persistStore(storeRef.current);
      } else if (active.mode === "connect") {
        // Resolve dropped target node under pointer
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const portEl = el?.closest?.(".prism-cnode-port") as HTMLElement | null;
        const nodeEl = el?.closest?.(".prism-cnode") as HTMLElement | null;
        const targetNodeId = nodeEl?.dataset?.nodeId;
        const targetSide = (portEl?.dataset?.side as ConcreteEdgeSide | undefined) ?? "auto";
        if (targetNodeId && targetNodeId !== active.fromNodeId) {
          const edge = createCanvasEdge({
            fromNode: active.fromNodeId,
            toNode: targetNodeId,
            fromSide: active.fromSide,
            toSide: targetSide,
            relation: "extends",
          });
          mutateActiveBoard(
            (b, now) => ({
              ...b,
              edges: [...b.edges, edge],
              updatedAt: now,
            }),
            { recordUndo: true },
          );
          setSelectedEdgeId(edge.id);
        }
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [mutateActiveBoard, persistStore, setViewport]);

  // ── Drag-and-Drop from Zotero Library / Reader / External Images (`FR-31.2`) ──

  const handleStageDragOver = useCallback((e: DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) {
      try {
        e.dataTransfer.dropEffect = "copy";
      } catch {
        // Ignore Gecko effect restrictions
      }
    }
    setDropActive(true);
  }, []);

  const handleStageDragLeave = useCallback((e: DragEvent) => {
    const cur = e.currentTarget as HTMLElement | null;
    if (cur?.contains(e.relatedTarget as Node | null)) return;
    setDropActive(false);
  }, []);

  const handleStageDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      setDropActive(false);
      const dt = e.dataTransfer;
      const stageRect = stageRef.current?.getBoundingClientRect();
      if (!dt || !stageRect) return;

      const dropWorld = screenToCanvasPoint(
        e.clientX - stageRect.left,
        e.clientY - stageRect.top,
        activeBoardRef.current.viewport,
      );

      // Handle direct browser image files right in UI for zero-latency preview
      const imageFiles: File[] = Array.from(dt.files ?? []).filter((f) =>
        f.type.toLowerCase().startsWith("image/"),
      );
      if (imageFiles.length > 0) {
        imageFiles.slice(0, 6).forEach((file, idx) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result !== "string") return;
            const fig = createFigureNode({
              x: Math.round(dropWorld.x + idx * 340),
              y: Math.round(dropWorld.y),
              caption: file.name || "Dropped Image",
              imageDataUrl: reader.result,
            });
            mutateActiveBoard(
              (b, now) => ({ ...b, nodes: [...b.nodes, fig], updatedAt: now }),
              { recordUndo: true },
            );
          };
          reader.readAsDataURL(file);
        });
        return;
      }

      const types: string[] = Array.from(dt.types ?? []).map((tVal) => String(tVal));
      const dataByType: Record<string, string> = {};
      for (const type of types) {
        try {
          const val = dt.getData(type);
          if (val) dataByType[type.toLowerCase()] = val;
        } catch {
          // Ignore unreadable Gecko custom flavors
        }
      }

      const mozFilePaths: string[] = [];
      const mozDt = dt as DataTransfer & {
        mozItemCount?: number;
        mozGetDataAt?: (type: string, index: number) => unknown;
      };
      if (typeof mozDt.mozItemCount === "number" && typeof mozDt.mozGetDataAt === "function") {
        for (let i = 0; i < mozDt.mozItemCount; i++) {
          try {
            const fileObj = mozDt.mozGetDataAt("application/x-moz-file", i) as
              | { path?: string }
              | undefined;
            if (fileObj?.path) mozFilePaths.push(fileObj.path);
          } catch {
            // Ignore
          }
        }
      }

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:canvasResolveDrop",
        requestId: createUuid(),
        snapshot: {
          types,
          dataByType,
          mozFilePaths: mozFilePaths.length > 0 ? mozFilePaths : undefined,
          hasBrowserFiles: dt.files && dt.files.length > 0,
        },
        dropX: Math.round(dropWorld.x),
        dropY: Math.round(dropWorld.y),
      });
    },
    [mutateActiveBoard],
  );

  // ── Edge Mutation Helpers ──────────────────────────────────────────────────

  const updateSelectedEdge = useCallback(
    (patch: Partial<ResearchCanvasEdge>) => {
      if (!selectedEdgeId) return;
      mutateActiveBoard(
        (b, now) => ({
          ...b,
          edges: b.edges.map((e) =>
            e.id === selectedEdgeId ? { ...e, ...patch, updatedAt: now } : e,
          ),
          updatedAt: now,
        }),
        { recordUndo: true },
      );
    },
    [mutateActiveBoard, selectedEdgeId],
  );

  const handleJumpNodeSource = useCallback((node: ResearchCanvasNode) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:canvasJumpToSource",
      itemKey: node.itemKey,
      attachmentKey: node.attachmentKey,
      libraryID: node.libraryID,
      pageNumber: node.pageNumber,
      pageIndex: node.pageIndex,
      rects: node.rects,
      quoteText: node.quoteText,
    });
  }, []);

  // ── Minimap Geometry ───────────────────────────────────────────────────────

  const minimapData = useMemo(() => {
    const bounds = getNodesBounds(activeNodes) ?? { x: 0, y: 0, width: 1200, height: 800 };
    const pad = 120;
    const minX = bounds.x - pad;
    const minY = bounds.y - pad;
    const worldW = Math.max(800, bounds.width + pad * 2);
    const worldH = Math.max(520, bounds.height + pad * 2);
    const vp = activeBoard.viewport;
    const vpWorldX = -vp.panX / vp.zoom;
    const vpWorldY = -vp.panY / vp.zoom;
    const vpWorldW = stageSize.width / vp.zoom;
    const vpWorldH = stageSize.height / vp.zoom;
    return { minX, minY, worldW, worldH, vpWorldX, vpWorldY, vpWorldW, vpWorldH };
  }, [activeBoard.viewport, activeNodes, stageSize.height, stageSize.width]);

  const panFromMinimapEvent = useCallback(
    (e: MouseEvent, persist = false) => {
      const targetEl = e.currentTarget as HTMLDivElement | null;
      if (!targetEl) return;
      const rect = targetEl.getBoundingClientRect();
      const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const targetWorldX = minimapData.minX + rx * minimapData.worldW;
      const targetWorldY = minimapData.minY + ry * minimapData.worldH;
      setViewport(
        (vp) => ({
          ...vp,
          panX: Math.round(stageSize.width / 2 - targetWorldX * vp.zoom),
          panY: Math.round(stageSize.height / 2 - targetWorldY * vp.zoom),
        }),
        persist,
      );
    },
    [minimapData, setViewport, stageSize.height, stageSize.width],
  );

  // ── Edge Geometries for Visible Edges ──────────────────────────────────────

  const renderedEdges = useMemo(() => {
    return visibleEdges
      .map((edge) => {
        const from = nodeById.get(edge.fromNode);
        const to = nodeById.get(edge.toNode);
        if (!from || !to) return null;
        return {
          edge,
          geom: computeEdgeGeometry(from, to, edge),
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [nodeById, visibleEdges]);

  const relationLabel = useCallback(
    (rel: ResearchCanvasEdgeRelation): string => {
      const key = `canvas.rel.${rel}` as I18nKey;
      return t(key);
    },
    [t],
  );

  const vp = activeBoard.viewport;
  const gridStep = Math.max(12, Math.round(24 * vp.zoom));

  return (
    <I18nProvider locale={locale}>
      <div class="prism-canvas-shell">
        {/* ── Top Studio Bar ──────────────────────────────────────────────── */}
        <header class="prism-canvas-topbar">
          <div class="prism-canvas-topbar-group">
            <span class="prism-canvas-brand">
              <span class="prism-canvas-brand-icon">
                <CanvasIcon size={14} />
              </span>
              <span>{t("canvas.title")}</span>
            </span>

            {renamingBoard ? (
              <input
                type="text"
                class="prism-canvas-board-rename-input"
                value={renameDraft}
                autoFocus
                onInput={(e) => setRenameDraft((e.target as HTMLInputElement).value)}
                onBlur={handleCommitBoardRename}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCommitBoardRename();
                  if (e.key === "Escape") setRenamingBoard(false);
                }}
              />
            ) : (
              <div class="prism-field prism-canvas-board-select">
                <PrismSelect
                  value={activeBoard.id}
                  onChange={handleSelectBoard}
                  ariaLabel={t("canvas.boardSelectAria")}
                  options={activeBoards.map((b) => ({
                    value: b.id,
                    label: b.name,
                  }))}
                />
              </div>
            )}

            <button
              type="button"
              class="prism-canvas-btn is-icon"
              title={t("canvas.renameBoard")}
              aria-label={t("canvas.renameBoard")}
              onClick={() => {
                setRenameDraft(activeBoard.name);
                setRenamingBoard(true);
              }}
            >
              <EditIcon size={13} />
            </button>

            <button
              type="button"
              class="prism-canvas-btn is-icon"
              title={t("canvas.newBoard")}
              aria-label={t("canvas.newBoard")}
              onClick={handleNewBoard}
            >
              <PlusIcon size={13} />
            </button>

            {activeBoards.length > 1 && (
              <button
                type="button"
                class="prism-canvas-btn is-icon is-danger"
                title={t("canvas.deleteBoard")}
                aria-label={t("canvas.deleteBoard")}
                onClick={handleDeleteCurrentBoard}
              >
                <TrashIcon size={13} />
              </button>
            )}

            <span
              class={`prism-canvas-sync-pill${
                syncState === "synced"
                  ? " is-synced"
                  : syncState === "saving"
                    ? " is-saving"
                    : ""
              }`}
              title={t("canvas.syncTooltip")}
            >
              <span class="prism-canvas-sync-dot" />
              <span>
                {syncState === "saving"
                  ? t("canvas.syncSaving")
                  : syncState === "synced"
                    ? t("canvas.syncSynced")
                    : t("canvas.syncReady")}
              </span>
            </span>

            {activeNodes.length > 0 && (
              <span class="prism-canvas-stats-pill">
                {t("canvas.boardStats", {
                  cards: activeNodes.filter((n) => n.kind !== "frame").length,
                  edges: activeEdges.length,
                })}
              </span>
            )}
          </div>

          <div class="prism-canvas-topbar-group">
            <button
              type="button"
              class={`prism-canvas-btn${libraryOpen ? " is-active" : ""}`}
              onClick={() => setLibraryOpen((v) => !v)}
            >
              <FolderIcon size={13} />
              <span>{t("canvas.addFromLibrary")}</span>
            </button>

            <button type="button" class="prism-canvas-btn" onClick={handleAddNote}>
              <PlusIcon size={13} />
              <span>{t("canvas.addNote")}</span>
            </button>

            <button type="button" class="prism-canvas-btn" onClick={handleAddOrWrapFrame}>
              <PlusIcon size={13} />
              <span>{t("canvas.addFrame")}</span>
            </button>

            <span class="prism-canvas-divider" />

            <button
              type="button"
              class="prism-canvas-btn is-icon"
              title={t("canvas.undo")}
              aria-label={t("canvas.undo")}
              disabled={!canUndo}
              onClick={handleUndo}
            >
              <UndoIcon size={13} />
            </button>
            <button
              type="button"
              class="prism-canvas-btn is-icon"
              title={t("canvas.redo")}
              aria-label={t("canvas.redo")}
              disabled={!canRedo}
              onClick={handleRedo}
            >
              <RedoIcon size={13} />
            </button>
          </div>

          <div class="prism-canvas-topbar-group">
            <div class="prism-canvas-menu-anchor">
              <button
                type="button"
                class="prism-canvas-btn"
                onClick={() => {
                  setIoMenuOpen(false);
                  setLayoutMenuOpen((v) => !v);
                }}
              >
                <FitViewIcon size={13} />
                <span>{t("canvas.layout")}</span>
                <ChevronDownIcon size={11} />
              </button>
              {layoutMenuOpen && (
                <div class="prism-canvas-popover-menu">
                  <button
                    type="button"
                    class="prism-canvas-menu-item"
                    onClick={() => handleApplyLayout("grid")}
                  >
                    <span>{t("canvas.layoutGrid")}</span>
                  </button>
                  <button
                    type="button"
                    class="prism-canvas-menu-item"
                    onClick={() => handleApplyLayout("timeline")}
                  >
                    <span>{t("canvas.layoutTimeline")}</span>
                  </button>
                  <button
                    type="button"
                    class="prism-canvas-menu-item"
                    onClick={() => {
                      setLayoutMenuOpen(false);
                      handleFitView();
                    }}
                  >
                    <span>{t("canvas.fitView")}</span>
                    <span class="prism-canvas-menu-hint">F</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              class="prism-canvas-btn is-primary"
              disabled={isClustering || activeNodes.filter((n) => n.kind !== "frame").length < 2}
              onClick={() => handleRunAutoCluster()}
            >
              <SparklesIcon size={13} />
              <span>{isClustering ? t("canvas.clustering") : t("canvas.aiAutoCluster")}</span>
            </button>

            <div class="prism-canvas-menu-anchor">
              <button
                type="button"
                class="prism-canvas-btn"
                onClick={() => {
                  setLayoutMenuOpen(false);
                  setIoMenuOpen((v) => !v);
                }}
              >
                <DownloadIcon size={13} />
                <span>{t("canvas.exportImport")}</span>
                <ChevronDownIcon size={11} />
              </button>
              {ioMenuOpen && (
                <div class="prism-canvas-popover-menu">
                  <button
                    type="button"
                    class="prism-canvas-menu-item"
                    onClick={() => handleExport("json_canvas")}
                  >
                    <span>{t("canvas.exportObsidian")}</span>
                    <span class="prism-canvas-menu-hint">.canvas</span>
                  </button>
                  <button
                    type="button"
                    class="prism-canvas-menu-item"
                    onClick={() => handleExport("svg")}
                  >
                    <span>{t("canvas.exportSvg")}</span>
                    <span class="prism-canvas-menu-hint">.svg</span>
                  </button>
                  <button
                    type="button"
                    class="prism-canvas-menu-item"
                    onClick={() => handleExport("markdown")}
                  >
                    <span>{t("canvas.exportMarkdown")}</span>
                    <span class="prism-canvas-menu-hint">.md</span>
                  </button>
                  <button
                    type="button"
                    class="prism-canvas-menu-item"
                    onClick={handleImportJsonCanvas}
                  >
                    <span>{t("canvas.importObsidian")}</span>
                    <span class="prism-canvas-menu-hint">.canvas</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* ── Main Workspace ──────────────────────────────────────────────── */}
        <div class="prism-canvas-workspace">
          {/* Slide-over Zotero Library Picker */}
          {libraryOpen && (
            <aside class="prism-canvas-drawer">
              <div class="prism-canvas-drawer-head">
                <span class="prism-canvas-drawer-title">{t("canvas.libraryDrawerTitle")}</span>
                <button
                  type="button"
                  class="prism-canvas-btn is-icon"
                  aria-label={t("common.close")}
                  onClick={() => setLibraryOpen(false)}
                >
                  <CloseIcon size={13} />
                </button>
              </div>
              <div class="prism-canvas-drawer-controls">
                <div class="prism-canvas-search-row">
                  <SearchIcon size={13} class="prism-canvas-search-icon" />
                  <input
                    type="text"
                    class="prism-canvas-search-input"
                    value={libraryQuery}
                    placeholder={t("canvas.librarySearchPlaceholder")}
                    onInput={(e) => setLibraryQuery((e.target as HTMLInputElement).value)}
                  />
                </div>
                <div class="prism-field">
                  <PrismSelect
                    value={libraryCollectionKey}
                    onChange={setLibraryCollectionKey}
                    ariaLabel={t("canvas.filterByCollection")}
                    options={[
                      { value: "", label: t("canvas.allCollections") },
                      ...collections.map((c) => ({
                        value: c.key,
                        label: `${c.path} (${c.itemCount})`,
                      })),
                    ]}
                  />
                </div>
                {libraryCollectionKey && (
                  <button
                    type="button"
                    class="prism-canvas-btn is-primary"
                    onClick={handleAddCollectionToCanvas}
                  >
                    <PlusIcon size={13} />
                    <span>{t("canvas.addWholeCollection")}</span>
                  </button>
                )}
              </div>
              <div class="prism-canvas-drawer-list">
                {libraryLoading ? (
                  <div class="prism-canvas-drawer-foot">{t("canvas.loadingLibrary")}</div>
                ) : libraryPapers.length === 0 ? (
                  <div class="prism-canvas-drawer-foot">{t("canvas.noLibraryMatches")}</div>
                ) : (
                  libraryPapers.map((p) => {
                    const isOnBoard = onBoardPaperByKey.has(p.itemKey);
                    return (
                      <button
                        key={p.itemKey}
                        type="button"
                        class={`prism-canvas-drawer-item${isOnBoard ? " is-on-board" : ""}`}
                        onClick={() => handleAddPaperFromLibrary(p)}
                      >
                        <span class="prism-canvas-drawer-item-title">{p.title}</span>
                        <span class="prism-canvas-drawer-item-meta">
                          <span>
                            {[p.authors[0], p.year].filter(Boolean).join(" · ") || p.venue || p.itemKey}
                          </span>
                          <span class="prism-canvas-drawer-badges">
                            {isOnBoard && (
                              <span class="prism-canvas-onboard-dot">{t("canvas.onBoardBadge")}</span>
                            )}
                            {p.hasBrief && (
                              <span class="prism-canvas-brief-dot">{t("canvas.briefBadge")}</span>
                            )}
                          </span>
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
              <div class="prism-canvas-drawer-foot">{t("canvas.dragFromZoteroTip")}</div>
            </aside>
          )}

          {/* 60fps Viewport-Culled Canvas Stage */}
          <div
            ref={stageRef}
            class={`prism-canvas-stage${isPanning ? " is-panning" : spacePressed ? " is-space-ready" : ""}${
              dropActive ? " is-drop-active" : ""
            }${connectPreview ? " is-connecting" : ""}`}
            style={{
              backgroundSize: `${gridStep}px ${gridStep}px`,
              backgroundPosition: `${Math.round(vp.panX % gridStep)}px ${Math.round(vp.panY % gridStep)}px`,
            }}
            onWheel={handleStageWheel}
            onMouseDown={handleStageMouseDown}
            onDragOver={handleStageDragOver}
            onDragLeave={handleStageDragLeave}
            onDrop={handleStageDrop}
          >
            <div
              class="prism-canvas-world"
              style={{
                transform: `translate3d(${vp.panX}px, ${vp.panY}px, 0) scale(${vp.zoom})`,
              }}
            >
              {/* Layer 1: Frames (behind edges and cards) */}
              {visibleFrames.map((frame) => (
                <div
                  key={frame.id}
                  data-node-id={frame.id}
                  data-color={frame.color ?? "blue"}
                  class={`prism-cnode is-frame${selectedSet.has(frame.id) ? " is-selected" : ""}`}
                  style={{
                    left: `${frame.x}px`,
                    top: `${frame.y}px`,
                    width: `${frame.width}px`,
                    height: `${frame.height}px`,
                    zIndex: 1,
                  }}
                  onMouseDown={(e) => handleNodeMouseDown(frame, e)}
                >
                  <div class="prism-cnode-head">
                    <input
                      type="text"
                      class="prism-cnode-frame-title"
                      value={frame.frameLabel ?? ""}
                      onInput={(e) => {
                        const val = (e.target as HTMLInputElement).value;
                        mutateActiveBoard(
                          (b, now) => ({
                            ...b,
                            nodes: b.nodes.map((n) =>
                              n.id === frame.id ? { ...n, frameLabel: val, updatedAt: now } : n,
                            ),
                            updatedAt: now,
                          }),
                          { recordUndo: false },
                        );
                      }}
                    />
                    <button
                      type="button"
                      class="prism-cnode-kind-pill"
                      title={t("canvas.cycleFrameKind")}
                      onClick={(e) => {
                        e.stopPropagation();
                        const order: Array<"group" | "cluster" | "contradiction"> = [
                          "group",
                          "cluster",
                          "contradiction",
                        ];
                        const cur = frame.frameKind ?? "group";
                        const nextKind = order[(order.indexOf(cur) + 1) % order.length] ?? "group";
                        mutateActiveBoard(
                          (b, now) => ({
                            ...b,
                            nodes: b.nodes.map((n) =>
                              n.id === frame.id
                                ? {
                                    ...n,
                                    frameKind: nextKind,
                                    color:
                                      nextKind === "contradiction"
                                        ? "rose"
                                        : nextKind === "cluster"
                                          ? "teal"
                                          : n.color === "rose"
                                            ? "blue"
                                            : n.color,
                                    updatedAt: now,
                                  }
                                : n,
                            ),
                            updatedAt: now,
                          }),
                          { recordUndo: true },
                        );
                      }}
                    >
                      {frame.frameKind === "contradiction"
                        ? t("canvas.frameContradiction")
                        : frame.frameKind === "cluster"
                          ? t("canvas.frameCluster")
                          : t("canvas.frameGroup")}
                    </button>
                  </div>
                  {frame.frameSubtitle && (
                    <div class="prism-cnode-frame-subtitle">{frame.frameSubtitle}</div>
                  )}
                  <div
                    class="prism-cnode-resize"
                    onMouseDown={(e) => handleResizeMouseDown(frame, e)}
                  />
                </div>
              ))}

              {/* Layer 2: SVG Curved Directional Edges & Snap Guides */}
              <svg class="prism-canvas-svg-layer">
                <defs>
                  {CANVAS_COLOR_TOKENS.map((tok) => (
                    <marker
                      key={tok}
                      id={`prism-arrow-${tok}`}
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="7"
                      markerHeight="7"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill={CANVAS_COLOR_PALETTE[tok].stroke} />
                    </marker>
                  ))}
                </defs>

                {renderedEdges.map(({ edge, geom }) => {
                  const tok = edge.color ?? "default";
                  const stroke =
                    selectedEdgeId === edge.id
                      ? "var(--prism-accent)"
                      : CANVAS_COLOR_PALETTE[tok].stroke;
                  return (
                    <g key={edge.id}>
                      <path
                        d={geom.pathD}
                        fill="none"
                        stroke="transparent"
                        stroke-width="14"
                        class="prism-canvas-edge-hit"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedNodeIds([]);
                          setSelectedEdgeId(edge.id);
                        }}
                      />
                      <path
                        d={geom.pathD}
                        fill="none"
                        stroke={stroke}
                        stroke-width={selectedEdgeId === edge.id ? 2.6 : 2}
                        stroke-dasharray={edge.dashed ? "6 4" : undefined}
                        marker-end={`url(#prism-arrow-${tok})`}
                      />
                    </g>
                  );
                })}

                {connectPreview && (
                  <path
                    d={computeLiveConnectCurvePath(
                      connectPreview.fromX,
                      connectPreview.fromY,
                      connectPreview.fromSide,
                      connectPreview.toX,
                      connectPreview.toY,
                    )}
                    fill="none"
                    stroke="var(--prism-accent)"
                    stroke-width="2.2"
                    stroke-dasharray="6 4"
                    marker-end="url(#prism-arrow-blue)"
                  />
                )}

                {snapGuides.map((g, idx) =>
                  g.orientation === "vertical" ? (
                    <line
                      key={`sg-${idx}`}
                      x1={g.position}
                      y1={g.from}
                      x2={g.position}
                      y2={g.to}
                      stroke="var(--prism-accent)"
                      stroke-width="1.25"
                      stroke-dasharray="4 4"
                    />
                  ) : (
                    <line
                      key={`sg-${idx}`}
                      x1={g.from}
                      y1={g.position}
                      x2={g.to}
                      y2={g.position}
                      stroke="var(--prism-accent)"
                      stroke-width="1.25"
                      stroke-dasharray="4 4"
                    />
                  ),
                )}
              </svg>

              {/* Layer 3: Edge Relation Pills */}
              {renderedEdges.map(({ edge, geom }) => (
                <div
                  key={`lbl-${edge.id}`}
                  class="prism-canvas-edge-label-wrap"
                  style={{
                    left: `${Math.round(geom.labelX)}px`,
                    top: `${Math.round(geom.labelY)}px`,
                  }}
                >
                  <button
                    type="button"
                    class={`prism-canvas-edge-pill${selectedEdgeId === edge.id ? " is-selected" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedNodeIds([]);
                      setSelectedEdgeId(edge.id);
                    }}
                  >
                    {edge.label}
                  </button>
                </div>
              ))}

              {/* Layer 4: Cards (Paper, Quote, Figure, Note) */}
              {visibleCards.map((node) => {
                const isSelected = selectedSet.has(node.id);
                const isEditing = editingNodeId === node.id;
                const isDropTarget = connectPreview?.hoverTargetId === node.id;
                const isFindMatch = findMatchIdSet.has(node.id);
                const isActiveFindMatch = activeFindMatch?.id === node.id;
                const canJump = Boolean(node.itemKey || node.attachmentKey);
                return (
                  <div
                    key={node.id}
                    data-node-id={node.id}
                    data-color={node.color ?? "default"}
                    class={`prism-cnode is-${node.kind}${isSelected ? " is-selected" : ""}${
                      isDropTarget ? " is-drop-target" : ""
                    }${isActiveFindMatch ? " is-find-active" : isFindMatch ? " is-find-match" : ""}`}
                    style={{
                      left: `${node.x}px`,
                      top: `${node.y}px`,
                      width: `${node.width}px`,
                      height: `${node.height}px`,
                      zIndex: isSelected || isActiveFindMatch ? 20 : 12,
                    }}
                    onMouseDown={(e) => handleNodeMouseDown(node, e)}
                    onDblClick={(e) => {
                      if (node.kind === "note" || node.kind === "quote" || node.kind === "figure") {
                        e.stopPropagation();
                        setEditingNodeId(node.id);
                      }
                    }}
                  >
                    {/* Card Header */}
                    <div class="prism-cnode-head">
                      <span class="prism-cnode-kind-badge">
                        {node.kind === "paper" && (
                          <>
                            <FileTextIcon size={11} />
                            <span>
                              {[t("canvas.nodePaper"), node.year, node.venue]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </>
                        )}
                        {node.kind === "quote" && (
                          <span>
                            {t("canvas.nodeQuote")}
                            {node.pageNumber ? ` · p.${node.pageNumber}` : ""}
                          </span>
                        )}
                        {node.kind === "figure" && (
                          <span>
                            {t("canvas.nodeFigure")}
                            {node.pageNumber ? ` · p.${node.pageNumber}` : ""}
                          </span>
                        )}
                        {node.kind === "note" && <span>{t("canvas.nodeNote")}</span>}
                      </span>

                      <div class="prism-cnode-head-actions">
                        {canJump && (
                          <button
                            type="button"
                            class="prism-cnode-mini-btn"
                            title={t("canvas.openInReader")}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleJumpNodeSource(node);
                            }}
                          >
                            <ExternalWindowIcon size={10} />
                            <span>
                              {node.pageNumber
                                ? t("canvas.jumpPage", { page: node.pageNumber })
                                : t("canvas.openPdf")}
                            </span>
                          </button>
                        )}
                        {node.kind === "note" && (
                          <button
                            type="button"
                            class="prism-cnode-mini-btn"
                            title={t("memory.saveToMemoryTooltip")}
                            onClick={(e) => {
                              e.stopPropagation();
                              const draft = buildMemoryDraftFromCanvasNote(node);
                              postToHost({
                                channel: BRIDGE_CHANNEL,
                                type: "ui:upsertCollectionMemoryItems",
                                collectionKey: "",
                                items: [draft],
                              });
                            }}
                          >
                            <BookmarkIcon size={10} />
                            <span>{t("memory.saveToMemoryShort")}</span>
                          </button>
                        )}
                        {(node.kind === "note" || node.kind === "quote" || node.kind === "figure") && (
                          <button
                            type="button"
                            class="prism-cnode-mini-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingNodeId(isEditing ? null : node.id);
                            }}
                          >
                            {isEditing ? <CheckIcon size={10} /> : <EditIcon size={10} />}
                            <span>{isEditing ? t("common.done") : t("common.edit")}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Card Body */}
                    <div class="prism-cnode-body">
                      {node.kind === "paper" && (
                        <>
                          <h4 class="prism-cnode-title">{node.title}</h4>
                          {node.authors && node.authors.length > 0 && (
                            <div class="prism-cnode-authors">{node.authors.join(", ")}</div>
                          )}
                          {node.tags && node.tags.length > 0 && (
                            <div class="prism-cnode-tags">
                              {node.tags.slice(0, 5).map((tag) => (
                                <span key={tag} class="prism-cnode-tag">
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                          {node.brief && (
                            <div class="prism-cnode-brief-box">
                              <button
                                type="button"
                                class="prism-cnode-brief-toggle"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  mutateActiveBoard(
                                    (b, now) => ({
                                      ...b,
                                      nodes: b.nodes.map((n) =>
                                        n.id === node.id
                                          ? {
                                              ...n,
                                              briefExpanded: !n.briefExpanded,
                                              height: !n.briefExpanded
                                                ? Math.max(n.height, 290)
                                                : Math.min(n.height, 198),
                                              updatedAt: now,
                                            }
                                          : n,
                                      ),
                                      updatedAt: now,
                                    }),
                                    { recordUndo: false },
                                  );
                                }}
                              >
                                {node.briefExpanded ? (
                                  <ChevronDownIcon size={11} />
                                ) : (
                                  <ChevronRightIcon size={11} />
                                )}
                                <span>{t("canvas.prismBrief")}</span>
                              </button>
                              {node.briefExpanded && (
                                <div style={{ marginTop: "5px" }}>
                                  <div>{node.brief.problem}</div>
                                  {node.brief.method && (
                                    <div style={{ marginTop: "4px", opacity: 0.88 }}>
                                      {node.brief.method}
                                    </div>
                                  )}
                                  {node.brief.keyResults.length > 0 && (
                                    <ul class="prism-cnode-brief-list">
                                      {node.brief.keyResults.slice(0, 3).map((kf: string, idx: number) => (
                                        <li key={idx}>{kf}</li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </>
                      )}

                      {node.kind === "quote" && (
                        <>
                          <blockquote class="prism-cnode-quote">{node.quoteText}</blockquote>
                          {isEditing ? (
                            <textarea
                              class="prism-cnode-inline-textarea"
                              placeholder={t("canvas.quoteCommentPlaceholder")}
                              value={node.comment ?? ""}
                              autoFocus
                              onInput={(e) => {
                                const val = (e.target as HTMLTextAreaElement).value;
                                mutateActiveBoard(
                                  (b, now) => ({
                                    ...b,
                                    nodes: b.nodes.map((n) =>
                                      n.id === node.id ? { ...n, comment: val, updatedAt: now } : n,
                                    ),
                                    updatedAt: now,
                                  }),
                                  { recordUndo: false },
                                );
                              }}
                              onKeyDown={(e) => {
                                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                  setEditingNodeId(null);
                                }
                              }}
                            />
                          ) : (
                            node.comment && (
                              <div class="prism-cnode-quote-comment">{node.comment}</div>
                            )
                          )}
                          {(node.authorYear || node.paperTitle) && (
                            <div class="prism-cnode-source-foot">
                              — {node.authorYear || node.paperTitle}
                            </div>
                          )}
                        </>
                      )}

                      {node.kind === "figure" && (
                        <>
                          {node.imageDataUrl && (
                            <button
                              type="button"
                              class="prism-cnode-figure-img-wrap"
                              title={t("canvas.zoomFigure")}
                              onClick={(e) => {
                                e.stopPropagation();
                                setLightboxImage({
                                  src: node.imageDataUrl!,
                                  caption: node.caption || node.paperTitle || "Figure",
                                });
                              }}
                            >
                              <img
                                src={node.imageDataUrl}
                                alt={node.caption || "Figure"}
                                class="prism-cnode-figure-img"
                                draggable={false}
                              />
                            </button>
                          )}
                          {isEditing ? (
                            <input
                              type="text"
                              class="prism-cnode-note-title-input"
                              placeholder={t("canvas.figureCaptionPlaceholder")}
                              value={node.caption ?? ""}
                              autoFocus
                              onInput={(e) => {
                                const val = (e.target as HTMLInputElement).value;
                                mutateActiveBoard(
                                  (b, now) => ({
                                    ...b,
                                    nodes: b.nodes.map((n) =>
                                      n.id === node.id ? { ...n, caption: val, updatedAt: now } : n,
                                    ),
                                    updatedAt: now,
                                  }),
                                  { recordUndo: false },
                                );
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") setEditingNodeId(null);
                              }}
                            />
                          ) : (
                            <div class="prism-cnode-figure-caption">{node.caption}</div>
                          )}
                          {(node.authorYear || node.paperTitle) && (
                            <div class="prism-cnode-source-foot">
                              {node.authorYear || node.paperTitle}
                            </div>
                          )}
                        </>
                      )}

                      {node.kind === "note" &&
                        (isEditing ? (
                          <div class="prism-cnode-note-editor">
                            <input
                              type="text"
                              class="prism-cnode-note-title-input"
                              placeholder={t("canvas.noteTitlePlaceholder")}
                              value={node.title ?? ""}
                              onInput={(e) => {
                                const val = (e.target as HTMLInputElement).value;
                                mutateActiveBoard(
                                  (b, now) => ({
                                    ...b,
                                    nodes: b.nodes.map((n) =>
                                      n.id === node.id ? { ...n, title: val, updatedAt: now } : n,
                                    ),
                                    updatedAt: now,
                                  }),
                                  { recordUndo: false },
                                );
                              }}
                            />
                            <textarea
                              class="prism-cnode-note-textarea"
                              value={node.markdown ?? ""}
                              autoFocus
                              onInput={(e) => {
                                const val = (e.target as HTMLTextAreaElement).value;
                                mutateActiveBoard(
                                  (b, now) => ({
                                    ...b,
                                    nodes: b.nodes.map((n) =>
                                      n.id === node.id
                                        ? { ...n, markdown: val, updatedAt: now }
                                        : n,
                                    ),
                                    updatedAt: now,
                                  }),
                                  { recordUndo: false },
                                );
                              }}
                              onKeyDown={(e) => {
                                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                  setEditingNodeId(null);
                                }
                              }}
                            />
                          </div>
                        ) : (
                          <div class="prism-cnode-note-md">
                            {node.title && <h4 class="prism-cnode-title">{node.title}</h4>}
                            <MarkdownRenderer
                              content={node.markdown || ""}
                              onJumpToCitation={(cit) =>
                                postToHost({
                                  channel: BRIDGE_CHANNEL,
                                  type: "ui:canvasJumpToSource",
                                  itemKey: cit.itemKey,
                                  attachmentKey: cit.attachmentKey,
                                  libraryID: cit.libraryID,
                                  pageNumber: cit.pageNumber,
                                  pageIndex: cit.pageIndex,
                                  rects: cit.rects,
                                  quoteText: cit.quoteSnippet,
                                })
                              }
                              onOpenUrl={(url) =>
                                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openUrl", url })
                              }
                              onCopy={(text) =>
                                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:copyText", text })
                              }
                            />
                          </div>
                        ))}
                    </div>

                    {/* 4 Connection Port Handles */}
                    {(["top", "right", "bottom", "left"] as const).map((side) => (
                      <div
                        key={side}
                        data-side={side}
                        class="prism-cnode-port"
                        title={t("canvas.dragToConnect")}
                        onMouseDown={(e) => handlePortMouseDown(node, side, e)}
                      />
                    ))}

                    {/* Corner Resize Handle */}
                    <div
                      class="prism-cnode-resize"
                      onMouseDown={(e) => handleResizeMouseDown(node, e)}
                    />
                  </div>
                );
              })}

              {/* Marquee Lasso Box */}
              {marqueeRect && marqueeRect.width > 3 && marqueeRect.height > 3 && (
                <div
                  class="prism-canvas-marquee"
                  style={{
                    left: `${marqueeRect.x}px`,
                    top: `${marqueeRect.y}px`,
                    width: `${marqueeRect.width}px`,
                    height: `${marqueeRect.height}px`,
                  }}
                />
              )}
            </div>

            {/* Empty Board Welcome Card */}
            {activeNodes.length === 0 && (
              <div class="prism-canvas-empty">
                <div class="prism-canvas-empty-card">
                  <span class="prism-canvas-empty-icon">
                    <CanvasIcon size={22} />
                  </span>
                  <h3 class="prism-canvas-empty-title">{t("canvas.emptyTitle")}</h3>
                  <p class="prism-canvas-empty-desc">{t("canvas.emptyDesc")}</p>
                  <div class="prism-canvas-empty-actions">
                    <button
                      type="button"
                      class="prism-canvas-btn is-primary"
                      onClick={() => setLibraryOpen(true)}
                    >
                      <FolderIcon size={13} />
                      <span>{t("canvas.addFromLibrary")}</span>
                    </button>
                    <button type="button" class="prism-canvas-btn" onClick={handleAddNote}>
                      <PlusIcon size={13} />
                      <span>{t("canvas.addNote")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-canvas-btn"
                      onClick={handleImportJsonCanvas}
                    >
                      <DownloadIcon size={13} />
                      <span>{t("canvas.importObsidian")}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Floating Edge Relation Editor */}
            {selectedEdge && (
              <div class="prism-canvas-edge-editor">
                <div class="prism-canvas-edge-editor-row">
                  {EDGE_RELATION_OPTIONS.map((rel) => (
                    <button
                      key={rel}
                      type="button"
                      class={`prism-canvas-rel-chip${selectedEdge.relation === rel ? " is-active" : ""}`}
                      onClick={() =>
                        updateSelectedEdge({
                          relation: rel,
                          label: EDGE_RELATION_DEFAULT_LABELS[rel],
                          color: EDGE_RELATION_DEFAULT_COLORS[rel],
                          dashed: rel === "inspired_by",
                        })
                      }
                    >
                      {relationLabel(rel)}
                    </button>
                  ))}
                </div>
                <div class="prism-canvas-edge-editor-row">
                  <input
                    type="text"
                    class="prism-canvas-edge-input"
                    value={selectedEdge.label}
                    placeholder={t("canvas.edgeLabelPlaceholder")}
                    onInput={(e) => {
                      const val = (e.target as HTMLInputElement).value;
                      updateSelectedEdge({ label: val });
                    }}
                  />
                  <button
                    type="button"
                    class="prism-canvas-btn"
                    title={t("canvas.reverseEdge")}
                    onClick={() =>
                      updateSelectedEdge({
                        fromNode: selectedEdge.toNode,
                        toNode: selectedEdge.fromNode,
                        fromSide: selectedEdge.toSide,
                        toSide: selectedEdge.fromSide,
                      })
                    }
                  >
                    ⇄
                  </button>
                  <button
                    type="button"
                    class="prism-canvas-btn is-danger is-icon"
                    title={t("common.delete")}
                    onClick={handleDeleteSelection}
                  >
                    <TrashIcon size={13} />
                  </button>
                  <button
                    type="button"
                    class="prism-canvas-btn is-icon"
                    title={t("common.close")}
                    onClick={() => setSelectedEdgeId(null)}
                  >
                    <CloseIcon size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* Privacy Guardrail Recovery Banner (`FR-31.3`) */}
            {privacyRecovery && (
              <div class="prism-canvas-privacy-banner">
                <div class="prism-canvas-privacy-head">
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                    <ShieldCheckIcon size={15} />
                    <span>{t("canvas.privacyBlockedTitle")}</span>
                  </span>
                  <button
                    type="button"
                    class="prism-canvas-btn is-icon"
                    onClick={() => setPrivacyRecovery(null)}
                  >
                    <CloseIcon size={12} />
                  </button>
                </div>
                <div class="prism-canvas-privacy-desc">
                  {t("canvas.privacyBlockedDesc", {
                    provider: privacyRecovery.block.providerName,
                    count: privacyRecovery.block.matches.length,
                  })}
                </div>
                <div class="prism-canvas-privacy-actions">
                  {privacyRecovery.block.localOptions.map((opt) => (
                    <button
                      key={`${opt.profileId}-${opt.model}`}
                      type="button"
                      class="prism-canvas-btn is-primary"
                      onClick={() => {
                        const rec = privacyRecovery;
                        setPrivacyRecovery(null);
                        if (rec.action === "cluster") {
                          handleRunAutoCluster({
                            overrideProviderId: opt.profileId,
                            overrideModel: opt.model,
                          });
                        } else {
                          handleSynthesizeSelection("canvas_note", {
                            overrideProviderId: opt.profileId,
                            overrideModel: opt.model,
                            modeOverride: rec.synthMode,
                          });
                        }
                      }}
                    >
                      {t("canvas.useLocalModel", { model: opt.model })}
                    </button>
                  ))}
                  {privacyRecovery.action === "cluster" && privacyRecovery.offlineClusters && (
                    <button
                      type="button"
                      class="prism-canvas-btn"
                      onClick={() => {
                        const clusters = privacyRecovery.offlineClusters!;
                        setPrivacyRecovery(null);
                        mutateActiveBoard(
                          (b, now) => {
                            const clustered = applyClustersToBoard(b, clusters, { now });
                            return {
                              ...clustered,
                              viewport: computeFitViewport(
                                clustered.nodes,
                                stageSize.width,
                                stageSize.height,
                              ),
                            };
                          },
                          { recordUndo: true },
                        );
                        showToast(t("canvas.toastClustered", { count: clusters.length }));
                      }}
                    >
                      {t("canvas.applyOfflineClusters")}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Floating Quick-Find on Canvas (`⌘F`) */}
            {findOpen && (
              <div class="prism-canvas-find-bar" role="search">
                <SearchIcon size={13} class="prism-canvas-find-icon" />
                <input
                  type="text"
                  class="prism-canvas-find-input"
                  value={findQuery}
                  autoFocus
                  placeholder={t("canvas.findOnCanvasPlaceholder")}
                  onInput={(e) => {
                    setFindQuery((e.target as HTMLInputElement).value);
                    setFindCursor(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && findMatches.length > 0) {
                      e.preventDefault();
                      setFindCursor((c) =>
                        e.shiftKey
                          ? (c - 1 + findMatches.length) % findMatches.length
                          : (c + 1) % findMatches.length,
                      );
                    } else if (e.key === "Escape") {
                      setFindOpen(false);
                    }
                  }}
                />
                {findQuery.trim() && (
                  <span class="prism-canvas-find-count">
                    {findMatches.length > 0
                      ? `${(findCursor % findMatches.length) + 1}/${findMatches.length}`
                      : "0/0"}
                  </span>
                )}
                {findMatches.length > 1 && (
                  <>
                    <button
                      type="button"
                      class="prism-canvas-btn is-icon"
                      onClick={() =>
                        setFindCursor((c) => (c - 1 + findMatches.length) % findMatches.length)
                      }
                    >
                      ‹
                    </button>
                    <button
                      type="button"
                      class="prism-canvas-btn is-icon"
                      onClick={() => setFindCursor((c) => (c + 1) % findMatches.length)}
                    >
                      ›
                    </button>
                  </>
                )}
                <button
                  type="button"
                  class="prism-canvas-btn is-icon"
                  aria-label={t("common.close")}
                  onClick={() => {
                    setFindOpen(false);
                    setFindQuery("");
                  }}
                >
                  <CloseIcon size={12} />
                </button>
              </div>
            )}

            {/* Toast Notification */}
            {toast && (
              <div class={`prism-canvas-toast${toast.isError ? " is-error" : ""}`}>
                <span>{toast.text}</span>
              </div>
            )}

            {/* Contextual Floating Selection & AI Region Synthesis Bar */}
            {selectedNodeIds.length > 0 && (
              <div class="prism-canvas-selection-bar">
                <span class="prism-canvas-selection-count">
                  {t("canvas.selectedCount", { count: selectedNodeIds.length })}
                </span>

                <span class="prism-canvas-swatches">
                  {CANVAS_COLOR_TOKENS.map((tok) => (
                    <button
                      key={tok}
                      type="button"
                      class="prism-canvas-swatch"
                      title={tok}
                      style={{ backgroundColor: CANVAS_COLOR_PALETTE[tok].stroke }}
                      onClick={() => handleColorSelection(tok)}
                    />
                  ))}
                </span>

                <span class="prism-canvas-divider" />

                <div class="prism-field prism-canvas-synth-mode">
                  <PrismSelect
                    value={synthMode}
                    onChange={(v) => setSynthMode(v as ResearchCanvasSynthesisMode)}
                    ariaLabel={t("canvas.synthModeAria")}
                    options={[
                      { value: "related_work", label: t("canvas.synthRelatedWork") },
                      { value: "research_plan", label: t("canvas.synthResearchPlan") },
                      { value: "summary", label: t("canvas.synthSummary") },
                    ]}
                  />
                </div>

                <button
                  type="button"
                  class="prism-canvas-btn is-primary"
                  disabled={isSynthesizing}
                  onClick={() => handleSynthesizeSelection("canvas_note")}
                >
                  <SparklesIcon size={12} />
                  <span>
                    {isSynthesizing ? t("canvas.synthesizing") : t("canvas.draftOnCanvas")}
                  </span>
                </button>

                <button
                  type="button"
                  class="prism-canvas-btn"
                  disabled={isSynthesizing}
                  onClick={() => handleSynthesizeSelection("workspace_chat")}
                >
                  <ExternalWindowIcon size={12} />
                  <span>{t("canvas.openInPrismChat")}</span>
                </button>

                {selectedDiffPapers.length === 2 && (
                  <button
                    type="button"
                    class="prism-canvas-btn"
                    onClick={() =>
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:launchPaperDiffFromWindow",
                        baseItemKey: selectedDiffPapers[0]!.itemKey,
                        targetItemKey: selectedDiffPapers[1]!.itemKey,
                        baseLibraryID: selectedDiffPapers[0]!.libraryID,
                        targetLibraryID: selectedDiffPapers[1]!.libraryID,
                      })
                    }
                  >
                    <GitCompareIcon size={12} />
                    <span>{t("canvas.diffTwoPapers")}</span>
                  </button>
                )}

                {selectedDiffPapers.length >= 2 && (
                  <button
                    type="button"
                    class="prism-canvas-btn"
                    onClick={() =>
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:launchResearchGapsFromWindow",
                        itemKeys: selectedDiffPapers.map((p) => p.itemKey),
                        libraryID: selectedDiffPapers[0]!.libraryID,
                        sourceLabel: activeBoard.name || `${selectedDiffPapers.length} Canvas Papers`,
                      })
                    }
                  >
                    <CompassGapIcon size={12} />
                    <span>{t("canvas.findResearchGaps")}</span>
                  </button>
                )}

                <span class="prism-canvas-divider" />

                <button
                  type="button"
                  class="prism-canvas-btn"
                  onClick={handleAddOrWrapFrame}
                >
                  {t("canvas.wrapFrame")}
                </button>

                <button
                  type="button"
                  class="prism-canvas-btn"
                  onClick={handleDuplicateSelection}
                >
                  {t("canvas.duplicate")}
                </button>

                <button
                  type="button"
                  class="prism-canvas-btn is-icon is-danger"
                  title={t("common.delete")}
                  onClick={handleDeleteSelection}
                >
                  <TrashIcon size={13} />
                </button>
              </div>
            )}

            {/* Bottom-Left Zoom & Quick-Find HUD */}
            <div class="prism-canvas-zoom-bar">
              <button
                type="button"
                class={`prism-canvas-btn is-icon${findOpen ? " is-active" : ""}`}
                title={t("canvas.findOnCanvasTooltip")}
                aria-label={t("canvas.findOnCanvasTooltip")}
                onClick={() => setFindOpen((v) => !v)}
              >
                <SearchIcon size={13} />
              </button>
              <span class="prism-canvas-divider" />
              <button
                type="button"
                class="prism-canvas-btn is-icon"
                title={t("canvas.zoomOut")}
                onClick={() => handleZoomBy(1 / 1.2)}
              >
                −
              </button>
              <button
                type="button"
                class="prism-canvas-zoom-readout"
                title={t("canvas.resetZoom")}
                onClick={() => setViewport((cur) => ({ ...cur, zoom: 1 }), true)}
              >
                {Math.round(vp.zoom * 100)}%
              </button>
              <button
                type="button"
                class="prism-canvas-btn is-icon"
                title={t("canvas.zoomIn")}
                onClick={() => handleZoomBy(1.2)}
              >
                +
              </button>
              <button
                type="button"
                class="prism-canvas-btn is-icon"
                title={t("canvas.fitView")}
                onClick={handleFitView}
              >
                <FitViewIcon size={13} />
              </button>
            </div>

            {/* Bottom-Right Interactive Minimap (click or drag to pan) */}
            {activeNodes.length > 0 && (
              <div
                class="prism-canvas-minimap"
                title={t("canvas.minimapTooltip")}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  minimapDraggingRef.current = true;
                  panFromMinimapEvent(e, false);
                }}
                onMouseMove={(e) => {
                  if (!minimapDraggingRef.current) return;
                  e.stopPropagation();
                  panFromMinimapEvent(e, false);
                }}
                onMouseUp={(e) => {
                  if (!minimapDraggingRef.current) return;
                  minimapDraggingRef.current = false;
                  panFromMinimapEvent(e, true);
                }}
              >
                <svg
                  class="prism-canvas-minimap-svg"
                  viewBox={`${minimapData.minX} ${minimapData.minY} ${minimapData.worldW} ${minimapData.worldH}`}
                  preserveAspectRatio="xMidYMid meet"
                >
                  {activeNodes.map((n) => (
                    <rect
                      key={`mm-${n.id}`}
                      x={n.x}
                      y={n.y}
                      width={n.width}
                      height={n.height}
                      rx={14}
                      fill={CANVAS_COLOR_PALETTE[n.color ?? "default"].stroke}
                      fill-opacity={n.kind === "frame" ? 0.16 : 0.72}
                    />
                  ))}
                  <rect
                    x={minimapData.vpWorldX}
                    y={minimapData.vpWorldY}
                    width={minimapData.vpWorldW}
                    height={minimapData.vpWorldH}
                    fill="var(--prism-accent)"
                    fill-opacity="0.14"
                    stroke="var(--prism-accent)"
                    stroke-width={Math.max(12, minimapData.worldW * 0.012)}
                  />
                </svg>
              </div>
            )}

            {/* Figure Lightbox Modal */}
            {lightboxImage && (
              <div
                class="prism-canvas-lightbox-backdrop"
                role="dialog"
                aria-modal="true"
                onMouseDown={(e) => {
                  if (e.target === e.currentTarget) setLightboxImage(null);
                }}
              >
                <div class="prism-canvas-lightbox-card">
                  <div class="prism-canvas-lightbox-head">
                    <span class="prism-canvas-lightbox-caption">{lightboxImage.caption}</span>
                    <button
                      type="button"
                      class="prism-canvas-btn is-icon"
                      aria-label={t("common.close")}
                      onClick={() => setLightboxImage(null)}
                    >
                      <CloseIcon size={13} />
                    </button>
                  </div>
                  <div class="prism-canvas-lightbox-body">
                    <img
                      src={lightboxImage.src}
                      alt={lightboxImage.caption}
                      class="prism-canvas-lightbox-img"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </I18nProvider>
  );
}
