/**
 * Standalone Interactive Citation & Related-Work Graph Window (`graph.html`)
 * (Epic 18: FR-18.1, FR-18.2, FR-18.3).
 *
 * - Zero CDN, offline-bundled Preact + HiDPI Canvas force/timeline graph
 * - Light & Dark theme + `--prism-ui-scale` synced live from Zotero host
 * - Seed paper / collection selector (up to 10 seeds), mode toggle (Refs & Citations /
 *   Related & Co-Citation / Local Offline), search + year/citation/library/direction filters
 * - Right-hand Inspector Drawer with cached Prism Brief, abstract, connected neighbors,
 *   and 1-click Zotero actions (Open in Reader, Chat in Prism, Recenter Graph, Add to
 *   Extraction Matrix, Open DOI/PDF, Safe Import to Zotero with collection picker & Undo)
 * - Multi-select (`Shift+Click` / lasso) for Compare in Prism & Batch Import Missing Papers
 */

import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  CITATION_GRAPH_MAX_SEEDS,
  filterCitationGraph,
} from "../core/citationGraph";
import {
  createTranslator,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type UiLocalePreference,
} from "../core/i18n";
import { clampUiFontSize } from "../core/providers/catalog";
import {
  BRIDGE_CHANNEL,
  type ApprovalProposal,
  type CitationGraphCatalogSnapshot,
  type CitationGraphData,
  type CitationGraphImportNodeInput,
  type CitationGraphLayoutMode,
  type CitationGraphMode,
  type CitationGraphNode,
  type HostToUiMessage,
  type PrismPaperBrief,
  type ThemeSnapshot,
  type UiToHostMessage,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { ApprovalCard } from "./components/ApprovalCard";
import {
  CitationGraphCanvas,
  type CitationGraphCanvasHandle,
} from "./components/CitationGraphCanvas";
import {
  BookIcon,
  CanvasIcon,
  CheckIcon,
  CloseIcon,
  DownloadIcon,
  ExternalWindowIcon,
  FileTextIcon,
  FitViewIcon,
  FolderIcon,
  GitCompareIcon,
  GlobeIcon,
  LassoIcon,
  NetworkIcon,
  PlusIcon,
  RefreshIcon,
  RouteIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TableIcon,
} from "./components/Icons";
import { PrismSelect, type PrismSelectOption } from "./components/PrismSelect";
import { I18nProvider } from "./i18nContext";

interface WindowArgBox {
  wrappedJSObject?: { hostWindow?: Window };
  hostWindow?: Window;
}

interface WindowWithArgs extends Window {
  arguments?: unknown[];
  __prismHostWindow?: Window;
}

function extractHostFromArgs(win: Window | null | undefined): Window | null {
  if (!win) return null;
  try {
    const directHost = (win as WindowWithArgs).__prismHostWindow;
    if (directHost && !directHost.closed && directHost !== window && directHost !== win) {
      return directHost;
    }
    const rawArg0 = (win as WindowWithArgs).arguments?.[0];
    if (!rawArg0) return null;
    const box = rawArg0 as WindowArgBox;
    const fromWrapped = box.wrappedJSObject?.hostWindow;
    if (fromWrapped && !fromWrapped.closed && fromWrapped !== window && fromWrapped !== win) {
      return fromWrapped;
    }
    const fromDirect = box.hostWindow;
    if (fromDirect && !fromDirect.closed && fromDirect !== window && fromDirect !== win) {
      return fromDirect;
    }
    const asWin = rawArg0 as Window;
    if (
      typeof asWin.postMessage === "function" &&
      !asWin.closed &&
      asWin !== window &&
      asWin !== win
    ) {
      return asWin;
    }
  } catch {
    // Ignore cross-compartment access failures
  }
  return null;
}

function getHostWindow(): Window | null {
  const parentWin = window.parent && window.parent !== window ? window.parent : null;
  const fromParentArgs = extractHostFromArgs(parentWin);
  if (fromParentArgs) return fromParentArgs;
  try {
    const parentOpener = parentWin?.opener as Window | null | undefined;
    if (
      parentOpener &&
      !parentOpener.closed &&
      parentOpener !== window &&
      parentOpener !== parentWin
    ) {
      return parentOpener;
    }
  } catch {
    // Ignore
  }
  const opener = window.opener as Window | null | undefined;
  if (opener && !opener.closed && opener !== window) return opener;
  const fromOwnArgs = extractHostFromArgs(window);
  if (fromOwnArgs) return fromOwnArgs;
  return parentWin;
}

const URL_PARAMS = new URLSearchParams(window.location.search);
const BRIDGE_TOKEN = URL_PARAMS.get("token") ?? undefined;

function postToHost(message: UiToHostMessage): boolean {
  try {
    const target = getHostWindow();
    if (target) {
      target.postMessage(
        {
          ...message,
          sourceKind: "graph",
          token: BRIDGE_TOKEN,
        },
        "*",
      );
      return true;
    }
  } catch {
    // Ignore detached preview failure
  }
  return false;
}

function applyThemeSnapshot(theme: ThemeSnapshot): void {
  const root = document.documentElement;
  root.dataset.colorScheme = theme.colorScheme;
  root.style.colorScheme = theme.colorScheme;
  for (const [name, value] of Object.entries(theme.vars)) {
    root.style.setProperty(name, value);
  }
}

function applyUiFontSize(px: number): void {
  const clamped = clampUiFontSize(px);
  const scale = Number((clamped / 13).toFixed(4));
  document.documentElement.style.setProperty("--prism-ui-font-size", `${clamped}px`);
  document.documentElement.style.setProperty("--prism-ui-scale", String(scale));
}

function recomputeGraphStats(graph: CitationGraphData): CitationGraphData {
  let inLibraryCount = 0;
  let missingCount = 0;
  let referencesCount = 0;
  let citationsCount = 0;
  let relatedCount = 0;
  let minYear: number | undefined;
  let maxYear: number | undefined;
  let maxCitations = 0;
  for (const n of graph.nodes) {
    if (n.inLibrary) inLibraryCount += 1;
    else missingCount += 1;
    if (!n.isSeed) {
      if (n.relations.includes("reference")) referencesCount += 1;
      if (n.relations.includes("citation")) citationsCount += 1;
      if (n.relations.includes("related") || n.relations.includes("local")) {
        relatedCount += 1;
      }
    }
    if (typeof n.year === "number" && Number.isFinite(n.year)) {
      if (minYear === undefined || n.year < minYear) minYear = n.year;
      if (maxYear === undefined || n.year > maxYear) maxYear = n.year;
    }
    if (typeof n.citationCount === "number" && n.citationCount > maxCitations) {
      maxCitations = n.citationCount;
    }
  }
  return {
    ...graph,
    stats: {
      totalNodes: graph.nodes.length,
      totalEdges: graph.edges.length,
      inLibraryCount,
      missingCount,
      referencesCount,
      citationsCount,
      relatedCount,
      minYear,
      maxYear,
      maxCitations,
    },
  };
}

export function GraphApp(): JSX.Element {
  const [uiLocale, setUiLocale] = useState<UiLocalePreference>("auto");
  const [zoteroLocale, setZoteroLocale] = useState<string>("en-US");
  const [themeKey, setThemeKey] = useState<string>("light:0");

  const resolvedLocale = useMemo(
    () => resolveUiLocale(uiLocale, zoteroLocale),
    [uiLocale, zoteroLocale],
  );
  const tr = useMemo(() => createTranslator(resolvedLocale), [resolvedLocale]);

  const [catalog, setCatalog] = useState<CitationGraphCatalogSnapshot | null>(null);
  const [seedKeys, setSeedKeys] = useState<string[]>([]);
  const [graphMode, setGraphMode] = useState<CitationGraphMode>("references_citations");
  const [layoutMode, setLayoutMode] = useState<CitationGraphLayoutMode>("flow");
  const [lassoMode, setLassoMode] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);

  const [graph, setGraph] = useState<CitationGraphData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [buildProgress, setBuildProgress] = useState<{
    phase: string;
    completed: number;
    total: number;
    detail?: string;
  } | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "err"; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [libraryFilter, setLibraryFilter] = useState<"all" | "in_library" | "missing">("all");
  const [directionFilter, setDirectionFilter] = useState<
    "all" | "references" | "citations" | "related"
  >("all");
  const [minYearInput, setMinYearInput] = useState("");
  const [maxYearInput, setMaxYearInput] = useState("");
  const [minCitationsInput, setMinCitationsInput] = useState("");

  // Selection & Inspector
  const [activeNodeId, setActiveNodeId] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(() => new Set());
  const [nodeDetailsById, setNodeDetailsById] = useState<
    Record<
      string,
      {
        loading?: boolean;
        brief?: PrismPaperBrief | null;
        abstractText?: string;
        collectionNames?: string[];
      }
    >
  >({});

  // Seed Picker Modal
  const [seedModalOpen, setSeedModalOpen] = useState(false);
  const [seedDraftKeys, setSeedDraftKeys] = useState<string[]>([]);
  const [seedSearchQuery, setSeedSearchQuery] = useState("");
  const [seedCollectionFilter, setSeedCollectionFilter] = useState<string>("__all__");

  // Safe Paper Import Approval Modal
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importTargets, setImportTargets] = useState<CitationGraphImportNodeInput[]>([]);
  const [importCollectionKey, setImportCollectionKey] = useState<string>("__root__");
  const [importPreparing, setImportPreparing] = useState(false);
  const [importProposal, setImportProposal] = useState<ApprovalProposal | null>(null);
  const [importNodeIdBySpecId, setImportNodeIdBySpecId] = useState<Record<string, string>>({});
  const [importError, setImportError] = useState<string | null>(null);

  const canvasCtrlRef = useRef<CitationGraphCanvasHandle | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const activeBuildReqRef = useRef<string | null>(null);
  const activeImportReqRef = useRef<string | null>(null);
  const activeInspectReqRef = useRef<string | null>(null);
  const activeLibraryIdRef = useRef<number | undefined>(undefined);
  const trRef = useRef(tr);
  trRef.current = tr;

  const showNotice = useCallback((kind: "info" | "err", text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  }, []);

  const triggerBuildGraph = useCallback(
    (keys: string[], mode: CitationGraphMode, forceRefresh = false, libraryID?: number) => {
      const cleaned = Array.from(new Set(keys.filter(Boolean))).slice(0, CITATION_GRAPH_MAX_SEEDS);
      if (cleaned.length === 0) return;
      if (activeBuildReqRef.current) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:cancelCitationGraph",
          requestId: activeBuildReqRef.current,
        });
      }
      const reqId = createUuid();
      activeBuildReqRef.current = reqId;
      const effectiveLibId = libraryID ?? activeLibraryIdRef.current;
      setSeedKeys(cleaned);
      setGraphMode(mode);
      setIsLoading(true);
      setBuildError(null);
      setBuildProgress({ phase: "scanning_library", completed: 0, total: cleaned.length + 1 });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:buildCitationGraph",
        requestId: reqId,
        seedItemKeys: cleaned,
        mode,
        libraryID: effectiveLibId,
        forceRefresh,
      });
    },
    [],
  );

  // Bridge message listener
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostToUiMessage | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) return;

      switch (data.type) {
        case "host:init": {
          applyThemeSnapshot(data.theme);
          setThemeKey(`${data.theme.colorScheme}:${Date.now()}`);
          if (typeof data.uiFontSize === "number") {
            applyUiFontSize(data.uiFontSize);
          }
          if (data.uiLocale) setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          if (data.zoteroLocale) setZoteroLocale(data.zoteroLocale);
          break;
        }
        case "host:themeUpdated": {
          applyThemeSnapshot(data.theme);
          setThemeKey(`${data.theme.colorScheme}:${Date.now()}`);
          break;
        }
        case "host:providersUpdated": {
          if (typeof data.uiFontSize === "number") applyUiFontSize(data.uiFontSize);
          if (data.uiLocale) setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          if (data.zoteroLocale) setZoteroLocale(data.zoteroLocale);
          break;
        }
        case "host:graphCatalogLoaded": {
          setCatalog(data.catalog);
          if (typeof data.catalog.libraryID === "number") {
            activeLibraryIdRef.current = data.catalog.libraryID;
          }
          if (data.initialMode) {
            setGraphMode(data.initialMode);
          }
          if (data.initialSeedItemKeys.length > 0) {
            setSeedKeys(data.initialSeedItemKeys);
            if (data.autoBuild !== false) {
              triggerBuildGraph(
                data.initialSeedItemKeys,
                data.initialMode ?? "references_citations",
                false,
                data.catalog.libraryID,
              );
            }
          }
          break;
        }
        case "host:graphBuildProgress": {
          if (data.requestId !== activeBuildReqRef.current) break;
          setBuildProgress({
            phase: data.phase,
            completed: data.completed,
            total: data.total,
            detail: data.detail,
          });
          break;
        }
        case "host:graphBuildResult": {
          if (data.requestId !== activeBuildReqRef.current) break;
          activeBuildReqRef.current = null;
          setIsLoading(false);
          setBuildProgress(null);
          if (!data.ok || !data.graph) {
            setBuildError(data.error || trRef.current("graph.buildFailed"));
            break;
          }
          setBuildError(null);
          if (typeof data.graph.libraryID === "number") {
            activeLibraryIdRef.current = data.graph.libraryID;
          }
          setGraph(data.graph);
          setGraphMode(data.graph.mode);
          setSelectedNodeIds(new Set());
          setNodeDetailsById({});
          // Auto-focus first seed node so the Inspector Drawer is immediately useful
          const firstSeedId = data.graph.seedNodeIds[0] ?? data.graph.nodes[0]?.id ?? null;
          setActiveNodeId(firstSeedId);
          break;
        }
        case "host:graphNodeDetails": {
          setNodeDetailsById((prev) => ({
            ...prev,
            [data.nodeId]: {
              loading: false,
              brief: data.brief ?? null,
              abstractText: data.abstractText,
              collectionNames: data.collectionNames,
            },
          }));
          break;
        }
        case "host:graphImportProposal": {
          if (data.requestId !== activeImportReqRef.current) break;
          setImportPreparing(false);
          if (data.error || !data.proposal) {
            setImportError(data.error || trRef.current("graph.importPrepareFailed"));
            setImportProposal(null);
          } else {
            setImportError(null);
            setImportProposal(data.proposal);
            if (data.nodeIdBySpecId) {
              setImportNodeIdBySpecId(data.nodeIdBySpecId);
            }
          }
          break;
        }
        case "host:graphImportCommitted": {
          if (data.requestId !== activeImportReqRef.current) break;
          setImportProposal(data.proposal);
          if (data.error) {
            setImportError(data.error);
          }
          if (data.importedNodes.length > 0) {
            const byNodeId = new Map(data.importedNodes.map((it) => [it.nodeId, it]));
            const libId = activeLibraryIdRef.current;
            // Immediately flip imported nodes to In Library WITHOUT rebuilding the graph!
            setGraph((prev) => {
              if (!prev) return prev;
              const nextNodes = prev.nodes.map((n) => {
                const hit = byNodeId.get(n.id);
                if (!hit) return n;
                return {
                  ...n,
                  inLibrary: true,
                  itemKey: hit.itemKey,
                  libraryID: libId ?? n.libraryID,
                  collectionKeys: hit.collectionKeys ?? n.collectionKeys,
                  collectionNames: hit.collectionNames ?? n.collectionNames,
                };
              });
              return recomputeGraphStats({ ...prev, nodes: nextNodes });
            });
            // Clear cached details for freshly imported nodes so Inspector fetches fresh metadata cleanly
            setNodeDetailsById((prev) => {
              const next = { ...prev };
              for (const it of data.importedNodes) {
                delete next[it.nodeId];
              }
              return next;
            });
            showNotice(
              "info",
              trRef.current("graph.importSuccessNotice", { count: data.importedNodes.length }),
            );
          }
          break;
        }
        case "host:graphImportUndone": {
          if (data.requestId !== activeImportReqRef.current) break;
          setImportProposal(data.proposal);
          if (data.revertedNodeIds.length > 0) {
            const revertedSet = new Set(data.revertedNodeIds);
            setGraph((prev) => {
              if (!prev) return prev;
              const nextNodes = prev.nodes.map((n) =>
                revertedSet.has(n.id)
                  ? {
                      ...n,
                      inLibrary: false,
                      itemKey: undefined,
                      collectionKeys: undefined,
                      collectionNames: undefined,
                    }
                  : n,
              );
              return recomputeGraphStats({ ...prev, nodes: nextNodes });
            });
            showNotice("info", trRef.current("graph.importUndoneNotice"));
          }
          break;
        }
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:graphReady" });
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [triggerBuildGraph, showNotice]);

  // Keyboard shortcuts & Escape dismissal (respecting open PrismSelect menus first per GEMINI.md)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable),
      );

      if (e.key === "Escape") {
        if (document.querySelector(".prism-select-menu")) return;
        if (importModalOpen) {
          e.preventDefault();
          setImportModalOpen(false);
          return;
        }
        if (seedModalOpen) {
          e.preventDefault();
          setSeedModalOpen(false);
          return;
        }
        if (isTyping && target) {
          target.blur();
          return;
        }
        if (selectedNodeIds.size > 1) {
          e.preventDefault();
          setSelectedNodeIds(new Set());
          return;
        }
        if (activeNodeId) {
          e.preventDefault();
          setActiveNodeId(null);
          setSelectedNodeIds(new Set());
        }
        return;
      }

      if (isTyping || importModalOpen || seedModalOpen || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        canvasCtrlRef.current?.zoomIn();
      } else if (e.key === "-") {
        e.preventDefault();
        canvasCtrlRef.current?.zoomOut();
      } else if (e.key === "0" || e.key === "f" || e.key === "F") {
        e.preventDefault();
        canvasCtrlRef.current?.fitToView(true);
      } else if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        setLassoMode((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [importModalOpen, seedModalOpen, selectedNodeIds, activeNodeId]);

  const parsedMinYear = useMemo(() => {
    const n = Number(minYearInput.trim());
    return minYearInput.trim() && Number.isFinite(n) && n >= 1800 ? Math.floor(n) : null;
  }, [minYearInput]);

  const parsedMaxYear = useMemo(() => {
    const n = Number(maxYearInput.trim());
    return maxYearInput.trim() && Number.isFinite(n) && n >= 1800 ? Math.floor(n) : null;
  }, [maxYearInput]);

  const parsedMinCitations = useMemo(() => {
    const n = Number(minCitationsInput.trim());
    return minCitationsInput.trim() && Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
  }, [minCitationsInput]);

  const filtered = useMemo(() => {
    if (!graph) return { nodes: [] as CitationGraphNode[], edges: [] };
    return filterCitationGraph(graph, {
      searchQuery,
      libraryFilter,
      directionFilter,
      minYear: parsedMinYear,
      maxYear: parsedMaxYear,
      minCitations: parsedMinCitations,
    });
  }, [
    graph,
    searchQuery,
    libraryFilter,
    directionFilter,
    parsedMinYear,
    parsedMaxYear,
    parsedMinCitations,
  ]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      libraryFilter !== "all" ||
      directionFilter !== "all" ||
      parsedMinYear !== null ||
      parsedMaxYear !== null ||
      parsedMinCitations !== null,
  );

  const clearFilters = () => {
    setSearchQuery("");
    setLibraryFilter("all");
    setDirectionFilter("all");
    setMinYearInput("");
    setMaxYearInput("");
    setMinCitationsInput("");
  };

  const nodeById = useMemo(() => {
    const m = new Map<string, CitationGraphNode>();
    for (const n of graph?.nodes ?? []) m.set(n.id, n);
    return m;
  }, [graph]);

  const activeNode = activeNodeId ? nodeById.get(activeNodeId) ?? null : null;

  // Fetch cached Prism Brief & full Zotero details when inspecting an in-library node
  useEffect(() => {
    if (!activeNode || !activeNode.inLibrary || !activeNode.itemKey) return;
    if (nodeDetailsById[activeNode.id]) return;
    const reqId = createUuid();
    activeInspectReqRef.current = reqId;
    setNodeDetailsById((prev) => ({ ...prev, [activeNode.id]: { loading: true } }));
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:graphInspectNode",
      requestId: reqId,
      nodeId: activeNode.id,
      itemKey: activeNode.itemKey,
      libraryID: activeNode.libraryID ?? activeLibraryIdRef.current,
    });
  }, [activeNode, nodeDetailsById]);

  const directionCounts = useMemo(() => {
    let refs = 0;
    let cits = 0;
    let rel = 0;
    for (const n of graph?.nodes ?? []) {
      if (n.isSeed) continue;
      if (n.relations.includes("reference")) refs += 1;
      if (n.relations.includes("citation")) cits += 1;
      if (
        (n.relations.includes("related") || n.relations.includes("local")) &&
        !n.relations.includes("reference") &&
        !n.relations.includes("citation")
      ) {
        rel += 1;
      }
    }
    return { refs, cits, rel };
  }, [graph]);

  const splitNeighbors = useMemo(() => {
    const references: CitationGraphNode[] = [];
    const citedBy: CitationGraphNode[] = [];
    const related: Array<{
      node: CitationGraphNode;
      relationKind: "co_citation" | "bibliographic_coupling" | "local_similarity" | "related";
    }> = [];
    if (!activeNode || !graph) {
      return { references, citedBy, related };
    }
    const seenRefs = new Set<string>();
    const seenCitedBy = new Set<string>();
    const seenRel = new Set<string>();

    for (const e of graph.edges) {
      if (e.source === activeNode.id) {
        const target = nodeById.get(e.target);
        if (!target) continue;
        if (e.kind === "cites" || e.kind === "cited_by") {
          if (!seenRefs.has(target.id)) {
            seenRefs.add(target.id);
            references.push(target);
          }
        } else if (!seenRel.has(target.id)) {
          seenRel.add(target.id);
          related.push({ node: target, relationKind: e.kind });
        }
      } else if (e.target === activeNode.id) {
        const src = nodeById.get(e.source);
        if (!src) continue;
        if (e.kind === "cites" || e.kind === "cited_by") {
          if (!seenCitedBy.has(src.id)) {
            seenCitedBy.add(src.id);
            citedBy.push(src);
          }
        } else if (!seenRel.has(src.id)) {
          seenRel.add(src.id);
          related.push({ node: src, relationKind: e.kind });
        }
      }
    }

    const byImpact = (a: CitationGraphNode, b: CitationGraphNode) =>
      (b.inLibrary ? 1 : 0) - (a.inLibrary ? 1 : 0) ||
      (b.citationCount ?? 0) - (a.citationCount ?? 0) ||
      (b.year ?? 0) - (a.year ?? 0);

    return {
      references: references.sort(byImpact).slice(0, 60),
      citedBy: citedBy.sort(byImpact).slice(0, 60),
      related: related
        .sort((a, b) => byImpact(a.node, b.node))
        .slice(0, 30),
    };
  }, [activeNode, graph, nodeById]);

  const handleSelectNode = useCallback((nodeId: string | null, additive: boolean) => {
    if (!nodeId) {
      if (!additive) {
        setActiveNodeId(null);
        setSelectedNodeIds(new Set());
      }
      return;
    }
    setActiveNodeId(nodeId);
    if (additive) {
      setSelectedNodeIds((prev) => {
        const next = new Set(prev);
        if (next.has(nodeId)) next.delete(nodeId);
        else next.add(nodeId);
        return next;
      });
    } else {
      setSelectedNodeIds(new Set([nodeId]));
    }
  }, []);

  const handleSelectNodeSet = useCallback((ids: string[], additive: boolean) => {
    setSelectedNodeIds((prev) => {
      const next = additive ? new Set(prev) : new Set<string>();
      for (const id of ids) next.add(id);
      return next;
    });
    if (ids.length > 0) {
      setActiveNodeId(ids[0]!);
    }
  }, []);

  // Multi-select derived groups
  const selectedNodes = useMemo(
    () =>
      Array.from(selectedNodeIds)
        .map((id) => nodeById.get(id))
        .filter((n): n is CitationGraphNode => Boolean(n)),
    [selectedNodeIds, nodeById],
  );
  const primarySeedNode = useMemo(
    () => graph?.nodes.find((n) => n.isSeed && n.inLibrary && n.itemKey) ?? null,
    [graph],
  );
  const selectedInLibNodes = useMemo(
    () => selectedNodes.filter((n) => n.inLibrary && n.itemKey),
    [selectedNodes],
  );
  const selectedInLibKeys = useMemo(
    () => selectedInLibNodes.map((n) => n.itemKey!).slice(0, 15),
    [selectedInLibNodes],
  );
  const selectedMissingNodes = useMemo(
    () => selectedNodes.filter((n) => !n.inLibrary).slice(0, 10),
    [selectedNodes],
  );

  // Safe Paper Import workflow
  const prepareImportProposal = useCallback(
    (targets: CitationGraphImportNodeInput[], colKey: string) => {
      const reqId = createUuid();
      activeImportReqRef.current = reqId;
      setImportPreparing(true);
      setImportProposal(null);
      setImportError(null);
      setImportNodeIdBySpecId({});

      const colObj =
        colKey && colKey !== "__root__"
          ? catalog?.collections.find((c) => c.key === colKey)
          : undefined;
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:graphProposeImport",
        requestId: reqId,
        nodes: targets.slice(0, 10),
        collectionKey: colObj?.key,
        collectionName: colObj?.name,
        libraryID: activeLibraryIdRef.current,
      });
    },
    [catalog],
  );

  const openImportModalForNodes = useCallback(
    (targetNodes: CitationGraphNode[]) => {
      const inputs: CitationGraphImportNodeInput[] = targetNodes
        .filter((n) => !n.inLibrary)
        .slice(0, 10)
        .map((n) => ({
          nodeId: n.id,
          title: n.title,
          authors: n.authors,
          year: n.year,
          venue: n.venue,
          doi: n.doi,
          abstractText: n.abstractText,
          url: n.url,
          openAccessPdfUrl: n.openAccessPdfUrl,
        }));
      if (inputs.length === 0) return;
      const defaultCol = catalog?.activeCollectionKey || "__root__";
      setImportTargets(inputs);
      setImportCollectionKey(defaultCol);
      setImportModalOpen(true);
      prepareImportProposal(inputs, defaultCol);
    },
    [catalog, prepareImportProposal],
  );

  const handleDoubleClickNode = useCallback(
    (node: CitationGraphNode) => {
      if (node.inLibrary && node.itemKey) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:openZoteroPaper",
          itemKey: node.itemKey,
          libraryID: node.libraryID ?? activeLibraryIdRef.current,
        });
      } else {
        openImportModalForNodes([node]);
      }
    },
    [openImportModalForNodes],
  );

  const importCollectionOptions = useMemo<PrismSelectOption[]>(() => {
    const opts: PrismSelectOption[] = [
      { value: "__root__", label: tr("graph.importRootLibrary") },
    ];
    for (const c of catalog?.collections ?? []) {
      opts.push({ value: c.key, label: c.path || c.name });
    }
    return opts;
  }, [catalog, tr]);

  const seedCollectionOptions = useMemo<PrismSelectOption[]>(() => {
    const opts: PrismSelectOption[] = [
      { value: "__all__", label: tr("graph.allLibraryPapers") },
    ];
    for (const c of catalog?.collections ?? []) {
      opts.push({ value: c.key, label: `${c.path || c.name} (${c.itemCount})` });
    }
    return opts;
  }, [catalog, tr]);

  const filteredSeedCandidates = useMemo(() => {
    const list = catalog?.seedCandidates ?? [];
    const q = seedSearchQuery.trim().toLowerCase();
    return list.filter((cand) => {
      if (seedCollectionFilter !== "__all__" && !cand.collectionKeys.includes(seedCollectionFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        cand.title.toLowerCase().includes(q) ||
        cand.authors.toLowerCase().includes(q) ||
        (cand.year ? String(cand.year).includes(q) : false)
      );
    });
  }, [catalog, seedSearchQuery, seedCollectionFilter]);

  const activeDetails = activeNode ? nodeDetailsById[activeNode.id] : undefined;
  const displayAbstract = activeDetails?.abstractText || activeNode?.abstractText;
  const displayCollections =
    activeDetails?.collectionNames && activeDetails.collectionNames.length > 0
      ? activeDetails.collectionNames
      : (activeNode?.collectionNames ?? []);

  const seedSummaryLabel = useMemo(() => {
    if (seedKeys.length === 0) return tr("graph.selectSeeds");
    if (seedKeys.length === 1) {
      const seedNode = graph?.nodes.find((n) => n.itemKey === seedKeys[0] && n.isSeed);
      const seedCand = catalog?.seedCandidates.find((c) => c.itemKey === seedKeys[0]);
      const title = seedNode?.title || seedCand?.title || seedKeys[0]!;
      return title.length > 36 ? `${title.slice(0, 35)}…` : title;
    }
    return tr("graph.seedCountLabel", { count: seedKeys.length });
  }, [seedKeys, graph, catalog, tr]);

  return (
    <I18nProvider locale={resolvedLocale}>
      <div class="prism-graph-shell">
        {/* Top Toolbar */}
        <header class="prism-graph-topbar">
          <div class="prism-graph-topbar-left">
            <div class="prism-graph-brand">
              <NetworkIcon size={16} class="prism-graph-brand-icon" />
              <span class="prism-graph-brand-title">{tr("graph.headerTitle")}</span>
            </div>

            <button
              type="button"
              class="prism-graph-seed-btn"
              title={tr("graph.changeSeedsTooltip")}
              onClick={() => {
                setSeedDraftKeys([...seedKeys]);
                setSeedSearchQuery("");
                setSeedCollectionFilter("__all__");
                setSeedModalOpen(true);
              }}
            >
              <BookIcon size={13} />
              <span class="prism-graph-seed-btn-label">{seedSummaryLabel}</span>
            </button>
          </div>

          <div class="prism-graph-topbar-center">
            <div class="prism-graph-seg" role="group" aria-label={tr("graph.modeAria")}>
              <button
                type="button"
                class={`prism-graph-seg-btn ${graphMode === "references_citations" ? "is-active" : ""}`}
                disabled={isLoading}
                onClick={() => triggerBuildGraph(seedKeys, "references_citations", false)}
              >
                {tr("graph.modeRefsCitations")}
              </button>
              <button
                type="button"
                class={`prism-graph-seg-btn ${graphMode === "co_citation_related" ? "is-active" : ""}`}
                disabled={isLoading}
                onClick={() => triggerBuildGraph(seedKeys, "co_citation_related", false)}
              >
                {tr("graph.modeRelated")}
              </button>
              <button
                type="button"
                class={`prism-graph-seg-btn ${graphMode === "local_only" ? "is-active" : ""}`}
                disabled={isLoading}
                onClick={() => triggerBuildGraph(seedKeys, "local_only", false)}
              >
                {tr("graph.modeLocalOffline")}
              </button>
            </div>

            <div class="prism-graph-seg" role="group" aria-label={tr("graph.layoutAria")}>
              <button
                type="button"
                class={`prism-graph-seg-btn ${layoutMode === "flow" ? "is-active" : ""}`}
                onClick={() => setLayoutMode("flow")}
              >
                {tr("graph.layoutFlow")}
              </button>
              <button
                type="button"
                class={`prism-graph-seg-btn ${layoutMode === "force" ? "is-active" : ""}`}
                onClick={() => setLayoutMode("force")}
              >
                {tr("graph.layoutForce")}
              </button>
              <button
                type="button"
                class={`prism-graph-seg-btn ${layoutMode === "timeline" ? "is-active" : ""}`}
                onClick={() => setLayoutMode("timeline")}
              >
                {tr("graph.layoutTimeline")}
              </button>
            </div>
          </div>

          <div class="prism-graph-topbar-right">
            <button
              type="button"
              class="prism-icon-btn"
              disabled={isLoading || seedKeys.length === 0}
              title={tr("graph.refreshTooltip")}
              onClick={() => triggerBuildGraph(seedKeys, graphMode, true)}
            >
              <RefreshIcon size={14} />
            </button>
          </div>
        </header>

        {/* Filter Bar */}
        <div class="prism-graph-filterbar">
          <div class="prism-graph-search-wrap">
            <SearchIcon size={13} class="prism-graph-search-icon" />
            <input
              ref={searchInputRef}
              type="text"
              class="prism-graph-search-input"
              placeholder={tr("graph.searchPlaceholder")}
              value={searchQuery}
              onInput={(e) => setSearchQuery((e.target as HTMLInputElement).value)}
            />
            {searchQuery && (
              <button
                type="button"
                class="prism-graph-search-clear"
                aria-label={tr("common.clear")}
                onClick={() => setSearchQuery("")}
              >
                <CloseIcon size={11} />
              </button>
            )}
          </div>

          <div class="prism-graph-filter-sep" />

          <div class="prism-graph-filter-group">
            {(["all", "in_library", "missing"] as const).map((lf) => (
              <button
                key={lf}
                type="button"
                class={`prism-graph-chip-btn ${libraryFilter === lf ? "is-active" : ""}`}
                onClick={() => setLibraryFilter(lf)}
              >
                {lf === "all"
                  ? tr("common.all")
                  : lf === "in_library"
                    ? tr("graph.filterInLibrary")
                    : tr("graph.filterMissing")}
              </button>
            ))}
          </div>

          <div class="prism-graph-filter-sep" />

          <div class="prism-graph-filter-group">
            {(["all", "references", "citations", "related"] as const).map((df) => (
              <button
                key={df}
                type="button"
                class={`prism-graph-chip-btn ${directionFilter === df ? "is-active" : ""}`}
                onClick={() => setDirectionFilter(df)}
              >
                {df === "references" && <span class="prism-graph-dir-dot is-ref" />}
                {df === "citations" && <span class="prism-graph-dir-dot is-cit" />}
                {df === "related" && <span class="prism-graph-dir-dot is-rel" />}
                <span>
                  {df === "all"
                    ? tr("graph.dirAll")
                    : df === "references"
                      ? `${tr("graph.dirReferences")}${graph ? ` (${directionCounts.refs})` : ""}`
                      : df === "citations"
                        ? `${tr("graph.dirCitations")}${graph ? ` (${directionCounts.cits})` : ""}`
                        : `${tr("graph.dirRelated")}${graph ? ` (${directionCounts.rel})` : ""}`}
                </span>
              </button>
            ))}
          </div>

          <div class="prism-graph-filter-sep" />

          <div class="prism-graph-num-filters">
            {graph?.stats.minYear !== undefined &&
              graph?.stats.maxYear !== undefined &&
              graph.stats.maxYear > graph.stats.minYear && (
                <div class="prism-graph-year-slider-wrap">
                  <span class="prism-graph-filter-label">{tr("graph.yearRangeLabel")}</span>
                  <input
                    type="range"
                    class="prism-graph-year-slider"
                    min={graph.stats.minYear}
                    max={graph.stats.maxYear}
                    step={1}
                    aria-label={tr("graph.yearSliderAria")}
                    value={parsedMinYear ?? graph.stats.minYear}
                    onInput={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      setMinYearInput(val <= graph.stats.minYear! ? "" : String(val));
                    }}
                  />
                </div>
              )}
            <input
              type="number"
              class="prism-graph-num-input"
              placeholder={graph?.stats.minYear ? String(graph.stats.minYear) : tr("graph.yearFrom")}
              aria-label={tr("graph.yearFrom")}
              value={minYearInput}
              onInput={(e) => setMinYearInput((e.target as HTMLInputElement).value)}
            />
            <span class="prism-graph-num-dash">–</span>
            <input
              type="number"
              class="prism-graph-num-input"
              placeholder={graph?.stats.maxYear ? String(graph.stats.maxYear) : tr("graph.yearTo")}
              aria-label={tr("graph.yearTo")}
              value={maxYearInput}
              onInput={(e) => setMaxYearInput((e.target as HTMLInputElement).value)}
            />
            <input
              type="number"
              min={0}
              class="prism-graph-num-input is-cit"
              placeholder={tr("graph.minCitations")}
              aria-label={tr("graph.minCitations")}
              value={minCitationsInput}
              onInput={(e) => setMinCitationsInput((e.target as HTMLInputElement).value)}
            />
            {hasActiveFilters && (
              <button type="button" class="prism-btn-mini" onClick={clearFilters}>
                {tr("common.reset")}
              </button>
            )}
          </div>

          {graph && (
            <div class="prism-graph-stats-pill">
              <span>
                {tr("graph.statsSummary", {
                  visible: filtered.nodes.length,
                  total: graph.stats.totalNodes,
                  inLib: graph.stats.inLibraryCount,
                  missing: graph.stats.missingCount,
                })}
              </span>
              {graph.fromCache && <span class="prism-graph-cache-tag">{tr("graph.cachedTag")}</span>}
              {graph.mode === "local_only" && (
                <span class="prism-graph-cache-tag is-local">{tr("graph.offlineTag")}</span>
              )}
            </div>
          )}
        </div>

        {/* Notices / Privacy / Lookup Warning Banner */}
        {graph?.privacyForcedLocal && (
          <div class="prism-graph-banner is-privacy">
            <ShieldCheckIcon size={14} />
            <span>{graph.privacyReason || tr("graph.privacyForcedLocalNotice")}</span>
          </div>
        )}
        {!graph?.privacyForcedLocal &&
          graph?.warnings &&
          graph.warnings.length > 0 &&
          graph.nodes.length <= graph.seedNodeIds.length && (
            <div class="prism-graph-banner is-privacy">
              <span>{graph.warnings[0]}</span>
              {graph.mode !== "local_only" && (
                <button
                  type="button"
                  class="prism-btn-mini prism-graph-banner-btn"
                  onClick={() => triggerBuildGraph(seedKeys, "local_only", false)}
                >
                  {tr("graph.tryLocalOffline")}
                </button>
              )}
            </div>
          )}
        {notice && (
          <div class={`prism-graph-banner ${notice.kind === "err" ? "is-err" : "is-info"}`}>
            <span>{notice.text}</span>
          </div>
        )}

        {/* Main Split Workspace */}
        <div class="prism-graph-workspace">
          <div class="prism-graph-stage">
            {isLoading && (
              <div class="prism-graph-loading-overlay">
                <div class="prism-graph-loading-card">
                  <div class="prism-graph-spinner" />
                  <div class="prism-graph-loading-title">{tr("graph.buildingTitle")}</div>
                  {buildProgress?.detail && (
                    <div class="prism-graph-loading-detail">{buildProgress.detail}</div>
                  )}
                  <div class="prism-graph-loading-sub">
                    {buildProgress
                      ? `${buildProgress.completed} / ${buildProgress.total}`
                      : tr("graph.buildingHint")}
                  </div>
                </div>
              </div>
            )}

            {!isLoading && buildError && (
              <div class="prism-graph-empty">
                <div class="prism-graph-empty-title">{tr("graph.buildFailed")}</div>
                <div class="prism-graph-empty-desc">{buildError}</div>
                <div class="prism-graph-empty-actions">
                  <button
                    type="button"
                    class="prism-btn-primary prism-btn-xs"
                    onClick={() => triggerBuildGraph(seedKeys, graphMode, true)}
                  >
                    {tr("common.retry")}
                  </button>
                  {graphMode !== "local_only" && (
                    <button
                      type="button"
                      class="prism-btn-mini"
                      onClick={() => triggerBuildGraph(seedKeys, "local_only", false)}
                    >
                      {tr("graph.tryLocalOffline")}
                    </button>
                  )}
                </div>
              </div>
            )}

            {!isLoading && !buildError && (!graph || graph.nodes.length === 0) && (
              <div class="prism-graph-empty">
                <NetworkIcon size={28} />
                <div class="prism-graph-empty-title">{tr("graph.emptyTitle")}</div>
                <div class="prism-graph-empty-desc">{tr("graph.emptyDesc")}</div>
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-xs"
                  onClick={() => {
                    setSeedDraftKeys([...seedKeys]);
                    setSeedModalOpen(true);
                  }}
                >
                  {tr("graph.selectSeeds")}
                </button>
              </div>
            )}

            {graph && graph.nodes.length > 0 && (
              <CitationGraphCanvas
                allNodes={graph.nodes}
                allEdges={graph.edges}
                nodes={filtered.nodes}
                edges={filtered.edges}
                layoutMode={layoutMode}
                activeNodeId={activeNodeId}
                selectedNodeIds={selectedNodeIds}
                lassoMode={lassoMode}
                themeKey={themeKey}
                controlRef={canvasCtrlRef}
                onSelectNode={handleSelectNode}
                onSelectNodeSet={handleSelectNodeSet}
                onDoubleClickNode={handleDoubleClickNode}
                onZoomChange={setZoomPercent}
              />
            )}

            {/* Empty Filtered Results Overlay */}
            {!isLoading &&
              !buildError &&
              graph &&
              graph.nodes.length > 0 &&
              filtered.nodes.length === 0 && (
                <div class="prism-graph-empty is-filtered">
                  <div class="prism-graph-empty-title">
                    {tr("graph.noFilteredMatchesTitle")}
                  </div>
                  <div class="prism-graph-empty-desc">
                    {tr("graph.noFilteredMatchesDesc")}
                  </div>
                  <button
                    type="button"
                    class="prism-btn-primary prism-btn-xs"
                    onClick={clearFilters}
                  >
                    {tr("common.reset")}
                  </button>
                </div>
              )}

            {/* Legend (bottom-left) */}
            {graph && graph.nodes.length > 0 && (
              <div
                class={`prism-graph-legend ${layoutMode === "timeline" ? "is-above-axis" : ""}`}
              >
                <span class="prism-graph-legend-item">
                  <span class="prism-graph-dot is-seed" />
                  {tr("graph.legendSeed")}
                </span>
                <span class="prism-graph-legend-item">
                  <span class="prism-graph-dot is-inlib" />
                  {tr("graph.legendInLibrary")}
                </span>
                <span class="prism-graph-legend-item">
                  <span class="prism-graph-dot is-missing" />
                  {tr("graph.legendMissing")}
                </span>
                <span class="prism-graph-legend-sep" aria-hidden="true" />
                <span class="prism-graph-legend-item">
                  <span class="prism-graph-edge-swatch is-cites" />
                  {tr("graph.legendCites")}
                </span>
                <span class="prism-graph-legend-item">
                  <span class="prism-graph-edge-swatch is-citedby" />
                  {tr("graph.legendCitedBy")}
                </span>
                <span class="prism-graph-legend-item">
                  <span class="prism-graph-edge-swatch is-related" />
                  {tr("graph.legendRelated")}
                </span>
                <span class="prism-graph-legend-hint">{tr("graph.legendSizeHint")}</span>
              </div>
            )}

            {/* Floating Canvas Controls HUD (bottom-right) */}
            {graph && graph.nodes.length > 0 && (
              <div
                class={`prism-graph-hud ${layoutMode === "timeline" ? "is-above-axis" : ""}`}
              >
                <button
                  type="button"
                  class={`prism-graph-hud-btn ${lassoMode ? "is-active" : ""}`}
                  title={tr("graph.lassoTooltip")}
                  aria-pressed={lassoMode}
                  onClick={() => setLassoMode((v) => !v)}
                >
                  <LassoIcon size={14} />
                </button>
                <span class="prism-graph-hud-sep" />
                <button
                  type="button"
                  class="prism-graph-hud-btn"
                  title={tr("graph.zoomOut")}
                  onClick={() => canvasCtrlRef.current?.zoomOut()}
                >
                  −
                </button>
                <button
                  type="button"
                  class="prism-graph-hud-zoom"
                  title={tr("graph.fitView")}
                  onClick={() => canvasCtrlRef.current?.fitToView(true)}
                >
                  {zoomPercent}%
                </button>
                <button
                  type="button"
                  class="prism-graph-hud-btn"
                  title={tr("graph.zoomIn")}
                  onClick={() => canvasCtrlRef.current?.zoomIn()}
                >
                  +
                </button>
                <span class="prism-graph-hud-sep" />
                <button
                  type="button"
                  class="prism-graph-hud-btn"
                  title={tr("graph.fitView")}
                  onClick={() => canvasCtrlRef.current?.fitToView(true)}
                >
                  <FitViewIcon size={14} />
                </button>
              </div>
            )}

            {/* Multi-select floating action bar */}
            {selectedNodes.length >= 2 && (
              <div
                class={`prism-graph-multiselect-bar ${layoutMode === "timeline" ? "is-above-axis" : ""}`}
              >
                <span class="prism-graph-multiselect-count">
                  {tr("graph.selectedCount", { count: selectedNodes.length })}
                </span>
                {selectedInLibKeys.length >= 2 && (
                  <button
                    type="button"
                    class="prism-btn-primary prism-btn-xs"
                    onClick={() => {
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:graphOpenInChat",
                        itemKeys: selectedInLibKeys,
                        compare: true,
                        libraryID: activeLibraryIdRef.current,
                      });
                    }}
                  >
                    <SparklesIcon size={12} />
                    <span>
                      {tr("graph.compareSelected", { count: selectedInLibKeys.length })}
                    </span>
                  </button>
                )}
                {selectedInLibNodes.length === 2 &&
                  selectedInLibNodes[0]!.itemKey !== selectedInLibNodes[1]!.itemKey && (
                    <button
                      type="button"
                      class="prism-btn-mini"
                      onClick={() => {
                        postToHost({
                          channel: BRIDGE_CHANNEL,
                          type: "ui:launchPaperDiffFromWindow",
                          baseItemKey: selectedInLibNodes[0]!.itemKey!,
                          targetItemKey: selectedInLibNodes[1]!.itemKey!,
                          baseLibraryID:
                            selectedInLibNodes[0]!.libraryID ?? activeLibraryIdRef.current,
                          targetLibraryID:
                            selectedInLibNodes[1]!.libraryID ?? activeLibraryIdRef.current,
                        });
                      }}
                    >
                      <GitCompareIcon size={12} />
                      <span>{tr("graph.actionDiffTwoPapers")}</span>
                    </button>
                  )}
                {selectedInLibKeys.length >= 1 && (
                  <button
                    type="button"
                    class="prism-btn-mini"
                    onClick={() => {
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:graphAddToExtraction",
                        itemKeys: selectedInLibKeys,
                        libraryID: activeLibraryIdRef.current,
                      });
                    }}
                  >
                    <TableIcon size={12} />
                    <span>{tr("graph.addToMatrix")}</span>
                  </button>
                )}
                {selectedInLibKeys.length >= 1 && (
                  <button
                    type="button"
                    class="prism-btn-mini"
                    onClick={() => {
                      const keyByNodeId = new Map<string, string>();
                      for (const n of selectedNodes) {
                        if (n.inLibrary && n.itemKey) keyByNodeId.set(n.id, n.itemKey);
                      }
                      const graphEdges = (graph?.edges ?? [])
                        .map((e) => {
                          const fromKey = keyByNodeId.get(e.source);
                          const toKey = keyByNodeId.get(e.target);
                          if (!fromKey || !toKey || fromKey === toKey) return null;
                          return {
                            fromItemKey: fromKey,
                            toItemKey: toKey,
                            relation:
                              e.kind === "cites" || e.kind === "cited_by"
                                ? ("extends" as const)
                                : ("inspired_by" as const),
                            label:
                              e.kind === "cites"
                                ? "cites"
                                : e.kind === "cited_by"
                                  ? "cited by"
                                  : "related",
                          };
                        })
                        .filter((item): item is NonNullable<typeof item> => Boolean(item));
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:openCanvasWindow",
                        seed: {
                          source: "citation_graph",
                          itemKeys: selectedInLibKeys,
                          libraryID: activeLibraryIdRef.current,
                          graphEdges,
                        },
                      });
                    }}
                  >
                    <CanvasIcon size={12} />
                    <span>{tr("canvas.sendToCanvas")}</span>
                  </button>
                )}
                {selectedMissingNodes.length >= 1 && (
                  <button
                    type="button"
                    class="prism-btn-primary prism-btn-xs"
                    onClick={() => openImportModalForNodes(selectedMissingNodes)}
                  >
                    <DownloadIcon size={12} />
                    <span>
                      {tr("graph.batchImportMissing", { count: selectedMissingNodes.length })}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  class="prism-btn-mini"
                  onClick={() => setSelectedNodeIds(new Set())}
                >
                  {tr("common.clear")}
                </button>
              </div>
            )}
          </div>

          {/* Right-hand Inspector Drawer */}
          {activeNode && (
            <aside class="prism-graph-inspector" aria-label={tr("graph.inspectorAria")}>
              <div class="prism-graph-inspector-head">
                <div class="prism-graph-inspector-badges">
                  {activeNode.isSeed && (
                    <span class="prism-graph-pill is-seed">{tr("graph.badgeSeed")}</span>
                  )}
                  <span
                    class={`prism-graph-pill ${activeNode.inLibrary ? "is-inlib" : "is-missing"}`}
                  >
                    {activeNode.inLibrary ? tr("graph.badgeInLibrary") : tr("graph.badgeMissing")}
                  </span>
                  {activeNode.openAccessPdfUrl && (
                    <span class="prism-graph-pill is-oa">{tr("graph.oaPdfBadge")}</span>
                  )}
                </div>
                <button
                  type="button"
                  class="prism-icon-btn"
                  aria-label={tr("common.close")}
                  onClick={() => setActiveNodeId(null)}
                >
                  <CloseIcon size={13} />
                </button>
              </div>

              <div class="prism-graph-inspector-body">
                <h2 class="prism-graph-inspector-title">{activeNode.title}</h2>

                {activeNode.authors.length > 0 && (
                  <div class="prism-graph-inspector-authors">
                    {activeNode.authors.join(", ")}
                  </div>
                )}

                <div class="prism-graph-inspector-meta">
                  {activeNode.year && <span>{activeNode.year}</span>}
                  {activeNode.venue && <span>{activeNode.venue}</span>}
                  {typeof activeNode.citationCount === "number" && (
                    <span>
                      {tr("graph.citationsCount", {
                        count: activeNode.citationCount.toLocaleString(),
                      })}
                    </span>
                  )}
                </div>

                {(activeNode.doi || activeNode.arxivId) && (
                  <div class="prism-graph-inspector-ids">
                    {activeNode.doi && (
                      <span class="prism-graph-id-chip" title={activeNode.doi}>
                        DOI: {activeNode.doi}
                      </span>
                    )}
                    {activeNode.arxivId && (
                      <span class="prism-graph-id-chip">arXiv: {activeNode.arxivId}</span>
                    )}
                  </div>
                )}

                {displayCollections.length > 0 && (
                  <div class="prism-graph-inspector-cols">
                    {displayCollections.map((name, i) => (
                      <span key={`${name}-${i}`} class="prism-graph-col-pill">
                        <FolderIcon size={11} />
                        <span>{name}</span>
                      </span>
                    ))}
                  </div>
                )}

                {/* Direct Zotero Actions */}
                <div class="prism-graph-inspector-actions">
                  {activeNode.inLibrary && activeNode.itemKey ? (
                    <>
                      <button
                        type="button"
                        class="prism-btn-primary prism-btn-xs"
                        onClick={() =>
                          postToHost({
                            channel: BRIDGE_CHANNEL,
                            type: "ui:openZoteroPaper",
                            itemKey: activeNode.itemKey!,
                            libraryID: activeNode.libraryID ?? activeLibraryIdRef.current,
                          })
                        }
                      >
                        <FileTextIcon size={12} />
                        <span>{tr("graph.actionOpenReader")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-btn-mini"
                        onClick={() =>
                          postToHost({
                            channel: BRIDGE_CHANNEL,
                            type: "ui:graphOpenInChat",
                            itemKeys: [activeNode.itemKey!],
                            compare: false,
                            libraryID: activeNode.libraryID ?? activeLibraryIdRef.current,
                          })
                        }
                      >
                        <SparklesIcon size={12} />
                        <span>{tr("graph.actionChatPrism")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-btn-mini"
                        disabled={isLoading}
                        onClick={() =>
                          triggerBuildGraph(
                            [activeNode.itemKey!],
                            graphMode,
                            false,
                            activeNode.libraryID ?? activeLibraryIdRef.current,
                          )
                        }
                      >
                        <NetworkIcon size={12} />
                        <span>{tr("graph.actionRecenter")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-btn-mini"
                        onClick={() =>
                          postToHost({
                            channel: BRIDGE_CHANNEL,
                            type: "ui:graphAddToExtraction",
                            itemKeys: [activeNode.itemKey!],
                            libraryID: activeNode.libraryID ?? activeLibraryIdRef.current,
                          })
                        }
                      >
                        <TableIcon size={12} />
                        <span>{tr("graph.actionAddMatrix")}</span>
                      </button>
                      {primarySeedNode &&
                        primarySeedNode.itemKey &&
                        primarySeedNode.itemKey !== activeNode.itemKey && (
                          <button
                            type="button"
                            class="prism-btn-mini"
                            onClick={() =>
                              postToHost({
                                channel: BRIDGE_CHANNEL,
                                type: "ui:launchPaperDiffFromWindow",
                                baseItemKey: primarySeedNode.itemKey!,
                                targetItemKey: activeNode.itemKey!,
                                baseLibraryID:
                                  primarySeedNode.libraryID ?? activeLibraryIdRef.current,
                                targetLibraryID:
                                  activeNode.libraryID ?? activeLibraryIdRef.current,
                              })
                            }
                          >
                            <GitCompareIcon size={12} />
                            <span>{tr("graph.actionDiffWithSeed")}</span>
                          </button>
                        )}
                      <button
                        type="button"
                        class="prism-btn-mini"
                        onClick={() =>
                          postToHost({
                            channel: BRIDGE_CHANNEL,
                            type: "ui:launchReadingPathFromWindow",
                            itemKey: activeNode.itemKey!,
                            libraryID: activeNode.libraryID ?? activeLibraryIdRef.current,
                          })
                        }
                      >
                        <RouteIcon size={12} />
                        <span>{tr("readingPath.fromGraphBtn")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-btn-mini"
                        onClick={() =>
                          postToHost({
                            channel: BRIDGE_CHANNEL,
                            type: "ui:openCanvasWindow",
                            seed: {
                              source: "citation_graph",
                              itemKeys: [activeNode.itemKey!],
                              libraryID: activeNode.libraryID ?? activeLibraryIdRef.current,
                            },
                          })
                        }
                      >
                        <CanvasIcon size={12} />
                        <span>{tr("canvas.sendToCanvas")}</span>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        class="prism-btn-primary prism-btn-xs"
                        onClick={() => openImportModalForNodes([activeNode])}
                      >
                        <PlusIcon size={12} />
                        <span>{tr("graph.actionImportZotero")}</span>
                      </button>
                      {(activeNode.openAccessPdfUrl || activeNode.url || activeNode.doi) && (
                        <button
                          type="button"
                          class="prism-btn-mini"
                          onClick={() => {
                            const url =
                              activeNode.openAccessPdfUrl ||
                              activeNode.url ||
                              (activeNode.doi ? `https://doi.org/${activeNode.doi}` : "");
                            if (url) {
                              postToHost({
                                channel: BRIDGE_CHANNEL,
                                type: "ui:openUrl",
                                url,
                              });
                            }
                          }}
                        >
                          <ExternalWindowIcon size={12} />
                          <span>
                            {activeNode.openAccessPdfUrl
                              ? tr("graph.actionOpenPdf")
                              : tr("graph.actionOpenDoi")}
                          </span>
                        </button>
                      )}
                    </>
                  )}
                </div>

                {/* Cached Prism Brief (if in library & cached) */}
                {activeNode.inLibrary && activeDetails?.loading && (
                  <div class="prism-graph-brief-loading">{tr("graph.inspectorLoadingBrief")}</div>
                )}
                {activeDetails?.brief && (
                  <section class="prism-graph-inspector-section is-brief">
                    <div class="prism-graph-section-head">
                      <SparklesIcon size={12} />
                      <span>{tr("graph.cachedBriefTitle")}</span>
                    </div>
                    {activeDetails.brief.problem && (
                      <div class="prism-graph-brief-note">
                        <strong>{tr("brief.sectionProblem")}: </strong>
                        {activeDetails.brief.problem}
                      </div>
                    )}
                    {activeDetails.brief.method && (
                      <div class="prism-graph-brief-note">
                        <strong>{tr("brief.sectionMethod")}: </strong>
                        {activeDetails.brief.method}
                      </div>
                    )}
                    {activeDetails.brief.keyResults.length > 0 && (
                      <ul class="prism-graph-brief-list">
                        {activeDetails.brief.keyResults.slice(0, 4).map((f, idx) => (
                          <li key={idx}>{f}</li>
                        ))}
                      </ul>
                    )}
                    {activeDetails.brief.limitations && (
                      <div class="prism-graph-brief-note">
                        <strong>{tr("brief.sectionLimitations")}: </strong>
                        {activeDetails.brief.limitations}
                      </div>
                    )}
                  </section>
                )}

                {/* Abstract */}
                {displayAbstract && (
                  <section class="prism-graph-inspector-section">
                    <div class="prism-graph-section-head">
                      <GlobeIcon size={12} />
                      <span>{tr("graph.abstractTitle")}</span>
                    </div>
                    <p class="prism-graph-abstract">{displayAbstract}</p>
                  </section>
                )}

                {/* Dedicated Split Sections: References (What this paper cites) & Cited By (What cites this paper) */}
                {(activeNode.isSeed || splitNeighbors.references.length > 0) && (
                  <section class="prism-graph-inspector-section">
                    <div class="prism-graph-section-head">
                      <span class="prism-graph-dir-dot is-ref" />
                      <span>
                        {tr("graph.inspectorRefsTitle", {
                          count: splitNeighbors.references.length,
                        })}
                      </span>
                    </div>
                    {splitNeighbors.references.length === 0 ? (
                      <div class="prism-graph-neighbor-empty">{tr("graph.inspectorNoRefs")}</div>
                    ) : (
                      <div class="prism-graph-neighbor-list">
                        {splitNeighbors.references.map((nb) => (
                          <button
                            key={`ref-${nb.id}`}
                            type="button"
                            class="prism-graph-neighbor-item"
                            onClick={() => {
                              setActiveNodeId(nb.id);
                              setSelectedNodeIds(new Set([nb.id]));
                              canvasCtrlRef.current?.focusNode(nb.id);
                            }}
                          >
                            <span
                              class={`prism-graph-dot ${nb.isSeed ? "is-seed" : nb.inLibrary ? "is-inlib" : "is-missing"}`}
                            />
                            <span class="prism-graph-neighbor-text">
                              <span class="prism-graph-neighbor-title">{nb.title}</span>
                              <span class="prism-graph-neighbor-sub">
                                <span class="prism-graph-rel-tag is-cites">
                                  {tr("graph.relCites")}
                                </span>
                                <span>
                                  {nb.year ?? "—"}
                                  {typeof nb.citationCount === "number"
                                    ? ` · ${nb.citationCount.toLocaleString()} cit.`
                                    : ""}
                                </span>
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {(activeNode.isSeed || splitNeighbors.citedBy.length > 0) && (
                  <section class="prism-graph-inspector-section">
                    <div class="prism-graph-section-head">
                      <span class="prism-graph-dir-dot is-cit" />
                      <span>
                        {tr("graph.inspectorCitedByTitle", {
                          count: splitNeighbors.citedBy.length,
                        })}
                      </span>
                    </div>
                    {splitNeighbors.citedBy.length === 0 ? (
                      <div class="prism-graph-neighbor-empty">{tr("graph.inspectorNoCitedBy")}</div>
                    ) : (
                      <div class="prism-graph-neighbor-list">
                        {splitNeighbors.citedBy.map((nb) => (
                          <button
                            key={`cit-${nb.id}`}
                            type="button"
                            class="prism-graph-neighbor-item"
                            onClick={() => {
                              setActiveNodeId(nb.id);
                              setSelectedNodeIds(new Set([nb.id]));
                              canvasCtrlRef.current?.focusNode(nb.id);
                            }}
                          >
                            <span
                              class={`prism-graph-dot ${nb.isSeed ? "is-seed" : nb.inLibrary ? "is-inlib" : "is-missing"}`}
                            />
                            <span class="prism-graph-neighbor-text">
                              <span class="prism-graph-neighbor-title">{nb.title}</span>
                              <span class="prism-graph-neighbor-sub">
                                <span class="prism-graph-rel-tag is-cited_by">
                                  {tr("graph.relCitedBy")}
                                </span>
                                <span>
                                  {nb.year ?? "—"}
                                  {typeof nb.citationCount === "number"
                                    ? ` · ${nb.citationCount.toLocaleString()} cit.`
                                    : ""}
                                </span>
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                {splitNeighbors.related.length > 0 && (
                  <section class="prism-graph-inspector-section">
                    <div class="prism-graph-section-head">
                      <span class="prism-graph-dir-dot is-rel" />
                      <span>
                        {tr("graph.inspectorRelatedTitle", {
                          count: splitNeighbors.related.length,
                        })}
                      </span>
                    </div>
                    <div class="prism-graph-neighbor-list">
                      {splitNeighbors.related.map(({ node: nb, relationKind }) => {
                        const relLabel =
                          relationKind === "co_citation"
                            ? tr("graph.relCoCitation")
                            : relationKind === "bibliographic_coupling"
                              ? tr("graph.relCoupling")
                              : relationKind === "local_similarity"
                                ? tr("graph.relLocal")
                                : tr("graph.relRelated");
                        return (
                          <button
                            key={`rel-${nb.id}`}
                            type="button"
                            class="prism-graph-neighbor-item"
                            onClick={() => {
                              setActiveNodeId(nb.id);
                              setSelectedNodeIds(new Set([nb.id]));
                              canvasCtrlRef.current?.focusNode(nb.id);
                            }}
                          >
                            <span
                              class={`prism-graph-dot ${nb.isSeed ? "is-seed" : nb.inLibrary ? "is-inlib" : "is-missing"}`}
                            />
                            <span class="prism-graph-neighbor-text">
                              <span class="prism-graph-neighbor-title">{nb.title}</span>
                              <span class="prism-graph-neighbor-sub">
                                <span class={`prism-graph-rel-tag is-${relationKind}`}>
                                  {relLabel}
                                </span>
                                <span>
                                  {nb.year ?? "—"}
                                  {typeof nb.citationCount === "number"
                                    ? ` · ${nb.citationCount.toLocaleString()} cit.`
                                    : ""}
                                </span>
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}
              </div>
            </aside>
          )}
        </div>

        {/* Centered Seed Picker Modal (NFR-1 compliant) */}
        {seedModalOpen && (
          <div
            class="prism-modal-backdrop"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setSeedModalOpen(false);
            }}
          >
            <div
              class="prism-settings-modal prism-graph-modal"
              role="dialog"
              aria-modal="true"
              aria-label={tr("graph.seedModalTitle")}
            >
              <div class="prism-graph-modal-head">
                <div>
                  <h3 class="prism-graph-modal-title">{tr("graph.seedModalTitle")}</h3>
                  <div class="prism-graph-modal-sub">
                    {tr("graph.seedModalSubtitle", {
                      selected: seedDraftKeys.length,
                      max: CITATION_GRAPH_MAX_SEEDS,
                    })}
                  </div>
                </div>
                <button
                  type="button"
                  class="prism-icon-btn"
                  aria-label={tr("common.close")}
                  onClick={() => setSeedModalOpen(false)}
                >
                  <CloseIcon size={14} />
                </button>
              </div>

              <div class="prism-graph-modal-controls">
                <div class="prism-field">
                  <span class="prism-field-label">{tr("graph.collectionFilterLabel")}</span>
                  <PrismSelect
                    size="sm"
                    value={seedCollectionFilter}
                    ariaLabel={tr("graph.collectionFilterLabel")}
                    options={seedCollectionOptions}
                    onChange={(val) => setSeedCollectionFilter(val)}
                  />
                </div>
                <input
                  type="text"
                  class="prism-input"
                  placeholder={tr("graph.seedSearchPlaceholder")}
                  value={seedSearchQuery}
                  onInput={(e) => setSeedSearchQuery((e.target as HTMLInputElement).value)}
                />
                {seedCollectionFilter !== "__all__" && (
                  <button
                    type="button"
                    class="prism-btn-mini"
                    onClick={() => {
                      const topColKeys = filteredSeedCandidates
                        .slice(0, CITATION_GRAPH_MAX_SEEDS)
                        .map((c) => c.itemKey);
                      setSeedDraftKeys(topColKeys);
                    }}
                  >
                    {tr("graph.selectCollectionSeeds", {
                      count: Math.min(CITATION_GRAPH_MAX_SEEDS, filteredSeedCandidates.length),
                    })}
                  </button>
                )}
              </div>

              <div class="prism-graph-seed-list">
                {filteredSeedCandidates.slice(0, 120).map((cand) => {
                  const checked = seedDraftKeys.includes(cand.itemKey);
                  const disabled = !checked && seedDraftKeys.length >= CITATION_GRAPH_MAX_SEEDS;
                  return (
                    <button
                      key={cand.itemKey}
                      type="button"
                      class={`prism-graph-seed-row ${checked ? "is-selected" : ""}`}
                      disabled={disabled}
                      onClick={() => {
                        setSeedDraftKeys((prev) =>
                          prev.includes(cand.itemKey)
                            ? prev.filter((k) => k !== cand.itemKey)
                            : prev.length < CITATION_GRAPH_MAX_SEEDS
                              ? [...prev, cand.itemKey]
                              : prev,
                        );
                      }}
                    >
                      <span class={`prism-graph-seed-check ${checked ? "is-checked" : ""}`}>
                        {checked && <CheckIcon size={11} />}
                      </span>
                      <span class="prism-graph-seed-row-main">
                        <span class="prism-graph-seed-row-title">{cand.title}</span>
                        <span class="prism-graph-seed-row-meta">
                          {[cand.authors, cand.year ? String(cand.year) : "", cand.venue ?? ""]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div class="prism-graph-modal-foot">
                <button
                  type="button"
                  class="prism-btn-mini"
                  onClick={() => setSeedModalOpen(false)}
                >
                  {tr("common.cancel")}
                </button>
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-xs"
                  disabled={seedDraftKeys.length === 0}
                  onClick={() => {
                    setSeedModalOpen(false);
                    triggerBuildGraph(seedDraftKeys, graphMode, false);
                  }}
                >
                  {tr("graph.buildGraphBtn", { count: seedDraftKeys.length })}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Centered Safe Paper Import Approval Modal (NFR-1 & NFR-5 compliant) */}
        {importModalOpen && (
          <div
            class="prism-modal-backdrop"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setImportModalOpen(false);
            }}
          >
            <div
              class="prism-settings-modal prism-graph-modal"
              role="dialog"
              aria-modal="true"
              aria-label={tr("graph.importModalTitle")}
            >
              <div class="prism-graph-modal-head">
                <div>
                  <h3 class="prism-graph-modal-title">{tr("graph.importModalTitle")}</h3>
                  <div class="prism-graph-modal-sub">
                    {tr("graph.importModalSubtitle", { count: importTargets.length })}
                  </div>
                </div>
                <button
                  type="button"
                  class="prism-icon-btn"
                  aria-label={tr("common.close")}
                  onClick={() => setImportModalOpen(false)}
                >
                  <CloseIcon size={14} />
                </button>
              </div>

              <div class="prism-graph-modal-controls">
                <div class="prism-field">
                  <span class="prism-field-label">{tr("graph.targetCollectionLabel")}</span>
                  <PrismSelect
                    size="sm"
                    value={importCollectionKey}
                    ariaLabel={tr("graph.targetCollectionLabel")}
                    disabled={
                      importPreparing ||
                      importProposal?.status === "applying" ||
                      importProposal?.status === "committed"
                    }
                    options={importCollectionOptions}
                    onChange={(val) => {
                      setImportCollectionKey(val);
                      prepareImportProposal(importTargets, val);
                    }}
                  />
                </div>
              </div>

              <div class="prism-graph-import-body">
                {importPreparing && (
                  <div class="prism-graph-import-loading">
                    <div class="prism-graph-spinner" />
                    <span>{tr("graph.importPreparing")}</span>
                  </div>
                )}

                {!importPreparing && importError && !importProposal && (
                  <div class="prism-error-banner">{importError}</div>
                )}

                {importProposal && (
                  <ApprovalCard
                    proposal={importProposal}
                    disabled={importPreparing}
                    onApprove={(proposalId, selectedIds, prop) => {
                      const reqId = activeImportReqRef.current || createUuid();
                      activeImportReqRef.current = reqId;
                      setImportProposal({ ...prop, status: "applying" });
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:graphCommitImport",
                        requestId: reqId,
                        proposalId,
                        selectedItemIds: selectedIds,
                        proposal: prop,
                        nodeIdBySpecId: importNodeIdBySpecId,
                        libraryID: activeLibraryIdRef.current,
                      });
                    }}
                    onReject={(_proposalId, prop) => {
                      setImportProposal({ ...prop, status: "rejected" });
                      setImportModalOpen(false);
                    }}
                    onUndo={(proposalId, prop) => {
                      const reqId = activeImportReqRef.current || createUuid();
                      activeImportReqRef.current = reqId;
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:graphUndoImport",
                        requestId: reqId,
                        proposalId,
                        proposal: prop,
                        nodeIdBySpecId: importNodeIdBySpecId,
                      });
                    }}
                    onPreviewAnnotation={() => {}}
                    onOpenImportedPaper={(target) => {
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:openZoteroPaper",
                        itemKey: target.itemKey,
                        attachmentKey: target.attachmentKey,
                        libraryID: target.libraryID,
                      });
                    }}
                  />
                )}
              </div>

              <div class="prism-graph-modal-foot">
                <button
                  type="button"
                  class="prism-btn-mini"
                  onClick={() => setImportModalOpen(false)}
                >
                  {tr("common.done")}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </I18nProvider>
  );
}
