/**
 * Prism Live SOTA & Pareto Benchmark Explorer — Standalone Window App (Epic 26).
 *
 * Features:
 * - Setup Hub: In-Studio Zotero Paper Search/Picker (1–40 papers), 1-click zero-LLM import
 *   from any saved Research Extraction Matrix, live-fetched Model Route selector, live
 *   batched extraction progress with cancellation, Fail-Closed Privacy Guardrail local retry,
 *   and searchable Saved Benchmarks library.
 * - Interactive Explorer: Zero-CDN interactive SVG chart across 3 modes (SOTA Timeline,
 *   Pareto Trade-Off Scatter with Log X/Y, Grouped Method Comparison Bar/Box-Plot),
 *   axis & optimization direction switching, facet filters, comparability warnings card,
 *   selected-point Provenance Verification Card with click-to-jump PDF table verification,
 *   sortable Provenance Data Table, offline SVG/PNG/CSV/Matplotlib/PGFPlots exports, and
 *   atomic Save-to-Zotero Approval Cards + Undo.
 */

import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  auditVisibleSliceComparability,
  computeGroupedComparisonStats,
  computeParetoFrontier2D,
  computeSotaTimelineFrontier,
  exportBenchmarkToCsv,
  exportBenchmarkToMatplotlibPython,
  exportBenchmarkToPgfplotsTex,
  exportBenchmarkToStandaloneSvg,
  finalizeBenchmarkDataset,
  formatBenchmarkValue,
  inferHigherIsBetter,
  parseQuantitativeValue,
  type BenchmarkChartExportSpec,
} from "../core/benchmarkExplorer";
import {
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type ResolvedUiLocale,
} from "../core/i18n";
import {
  BRIDGE_CHANNEL,
  type ApprovalProposal,
  type BenchmarkChartMode,
  type BenchmarkDataPoint,
  type BenchmarkExplorerDataset,
  type BenchmarkExportFormat,
  type BenchmarkGroupBy,
  type BenchmarkGroupedStyle,
  type BenchmarkHistorySummary,
  type BenchmarkInitContext,
  type BenchmarkPrivacyBlocked,
  type BenchmarkProgressPhase,
  type BenchmarkSourcePaperMeta,
  type CitationAnchor,
  type ExtractionHistorySummary,
  type HostToUiMessage,
  type SlidesModelRouteOption,
  type ThemeSnapshot,
  type UiLocalePreference,
  type UiToHostMessage,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { BenchmarkChartSvg } from "./benchmark/BenchmarkChartSvg";
import { ApprovalCard } from "./components/ApprovalCard";
import {
  BenchmarkIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  ExternalWindowIcon,
  EyeIcon,
  FileTextIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TableIcon,
  TrashIcon,
} from "./components/Icons";
import { PrismSelect, type PrismSelectOption } from "./components/PrismSelect";
import { I18nProvider, useI18n } from "./i18nContext";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type BenchmarkBridgePayload = DistributiveOmit<UiToHostMessage, "channel" | "sourceKind" | "token">;

interface BenchmarkHostBridge {
  post: (msg: BenchmarkBridgePayload) => void;
  subscribe: (listener: (msg: HostToUiMessage) => void) => () => void;
}

function extractHostFromArgs(win: Window | null | undefined): Window | null {
  try {
    const args = (win as (Window & { arguments?: unknown[] }) | null | undefined)?.arguments;
    const first = args?.[0] as Window | null | undefined;
    if (first && !first.closed && first !== window && typeof first.postMessage === "function") {
      return first;
    }
  } catch {
    // Ignore cross-compartment errors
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

function createBenchmarkBridge(): BenchmarkHostBridge {
  const token = new URLSearchParams(window.location.search).get("token") ?? undefined;
  return {
    post(payload: BenchmarkBridgePayload) {
      try {
        const target = getHostWindow();
        if (target) {
          target.postMessage(
            {
              ...payload,
              channel: BRIDGE_CHANNEL,
              sourceKind: "benchmark",
              token,
            },
            "*",
          );
        }
      } catch {
        // Ignore detached window failures
      }
    },
    subscribe(listener: (msg: HostToUiMessage) => void) {
      const onMessage = (ev: MessageEvent) => {
        const data = ev.data as HostToUiMessage | null | undefined;
        if (!data || data.channel !== BRIDGE_CHANNEL) return;
        listener(data);
      };
      window.addEventListener("message", onMessage);
      return () => window.removeEventListener("message", onMessage);
    },
  };
}

function applyThemeSnapshot(theme: ThemeSnapshot): void {
  const root = document.documentElement;
  root.dataset.theme = theme.colorScheme;
  root.dataset.colorScheme = theme.colorScheme;
  root.style.colorScheme = theme.colorScheme;
  for (const [k, v] of Object.entries(theme.vars)) {
    root.style.setProperty(k, v);
  }
}

function applyFontVars(fontSize: number, uiFontSize?: number): void {
  const root = document.documentElement;
  root.style.setProperty("--prism-font-size", `${Math.max(11, Math.min(20, fontSize))}px`);
  const effectiveUi =
    typeof uiFontSize === "number" && Number.isFinite(uiFontSize)
      ? Math.max(10, Math.min(18, uiFontSize))
      : 13;
  root.style.setProperty("--prism-ui-scale", (effectiveUi / 13).toFixed(4));
}

async function rasterizeSvgToPngDataUrl(svgString: string, scale = 2): Promise<string> {
  const W = 920 * scale;
  const H = 560 * scale;
  const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("SVG rasterization failed"));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas2D context unavailable");
    ctx.drawImage(img, 0, 0, W, H);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

type TableSortKey = "method" | "year" | "value" | "split" | "page";

export function BenchmarkApp(): JSX.Element {
  const [locale, setLocale] = useState<ResolvedUiLocale>("en-US");
  const bridge = useMemo(() => createBenchmarkBridge(), []);

  return (
    <I18nProvider locale={locale}>
      <BenchmarkWorkspace bridge={bridge} onLocaleChange={setLocale} />
    </I18nProvider>
  );
}

function BenchmarkWorkspace({
  bridge,
  onLocaleChange,
}: {
  bridge: BenchmarkHostBridge;
  onLocaleChange: (loc: ResolvedUiLocale) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [view, setView] = useState<"hub" | "explorer">("hub");
  const [libraryID, setLibraryID] = useState<number | undefined>(undefined);

  // Setup Hub State
  const [sourcePapers, setSourcePapers] = useState<BenchmarkSourcePaperMeta[]>([]);
  const [sourceLabel, setSourceLabel] = useState<string>("");
  const [focusHint, setFocusHint] = useState<string>("");
  const [availableModels, setAvailableModels] = useState<SlidesModelRouteOption[]>([]);
  const [selectedModelRoute, setSelectedModelRoute] = useState<string>("");
  const [savedMatrices, setSavedMatrices] = useState<ExtractionHistorySummary[]>([]);
  const [history, setHistory] = useState<BenchmarkHistorySummary[]>([]);
  const [historyFilter, setHistoryFilter] = useState<string>("");

  // In-Studio Paper Search State
  const [paperSearchQuery, setPaperSearchQuery] = useState<string>("");
  const [paperSearchResults, setPaperSearchResults] = useState<BenchmarkSourcePaperMeta[]>([]);
  const [paperSearching, setPaperSearching] = useState(false);

  // Extraction Run State
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [extractPhase, setExtractPhase] = useState<BenchmarkProgressPhase | null>(null);
  const [extractCompleted, setExtractCompleted] = useState(0);
  const [extractTotal, setExtractTotal] = useState(1);
  const [extractDetail, setExtractDetail] = useState("");
  const [extractError, setExtractError] = useState<string | null>(null);
  const [privacyBlocked, setPrivacyBlocked] = useState<BenchmarkPrivacyBlocked | null>(null);

  // Active Dataset & Explorer Controls State
  const [dataset, setDataset] = useState<BenchmarkExplorerDataset | null>(null);
  const [editingTitle, setEditingTitle] = useState<string>("");
  const [chartMode, setChartMode] = useState<BenchmarkChartMode>("sota_timeline");
  const [groupedStyle, setGroupedStyle] = useState<BenchmarkGroupedStyle>("bar");
  const [groupBy, setGroupBy] = useState<BenchmarkGroupBy>("modelFamily");
  const [selectedDatasetName, setSelectedDatasetName] = useState<string>("");
  const [selectedMetricName, setSelectedMetricName] = useState<string>("");
  const [higherIsBetterOverride, setHigherIsBetterOverride] = useState<boolean | null>(null);
  const [selectedSecondaryKey, setSelectedSecondaryKey] = useState<string>("year");
  const [secondaryHigherOverride, setSecondaryHigherOverride] = useState<boolean | null>(null);
  const [logX, setLogX] = useState(false);
  const [logY, setLogY] = useState(false);

  // Filters
  const [splitFilter, setSplitFilter] = useState<string>("__all__");
  const [venueFilter, setVenueFilter] = useState<string>("__all__");
  const [tagFilter, setTagFilter] = useState<string>("__all__");
  const [yearMin, setYearMin] = useState<string>("");
  const [yearMax, setYearMax] = useState<string>("");
  const [searchFilter, setSearchFilter] = useState<string>("");
  const [frontierOnly, setFrontierOnly] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [showExcluded, setShowExcluded] = useState(false);

  // Selection, Inline Point Edit, Data Table, Export Popover, Approval Card, Toast
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);
  const [editingPoint, setEditingPoint] = useState<{
    id: string;
    methodName: string;
    rawValue: string;
    split: string;
    modelFamily: string;
  } | null>(null);
  const [tableOpen, setTableOpen] = useState(true);
  const [sortKey, setSortKey] = useState<TableSortKey>("value");
  const [sortAsc, setSortAsc] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportTheme, setExportTheme] = useState<"light" | "dark">("light");
  const [saveProposal, setSaveProposal] = useState<ApprovalProposal | null>(null);
  const [toast, setToast] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((kind: "ok" | "error", text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr));
    }, 3600);
  }, []);

  const activateDataset = useCallback((ds: BenchmarkExplorerDataset) => {
    setDataset(ds);
    setEditingTitle(ds.title);
    const defaultDs = ds.defaultDataset ?? ds.datasets[0] ?? "";
    const defaultMet = ds.defaultMetric ?? ds.metrics[0] ?? "";
    setSelectedDatasetName(defaultDs);
    setSelectedMetricName(defaultMet);
    setHigherIsBetterOverride(null);
    const defaultSec = ds.defaultSecondaryAxis ?? ds.secondaryAxes[0]?.key ?? "year";
    setSelectedSecondaryKey(defaultSec);
    setSecondaryHigherOverride(null);
    const secMeta = ds.secondaryAxes.find((a) => a.key === defaultSec);
    setLogX(Boolean(secMeta?.suggestLogScale));
    setLogY(false);
    setChartMode(ds.defaultChartMode ?? "sota_timeline");
    setSplitFilter("__all__");
    setVenueFilter("__all__");
    setTagFilter("__all__");
    setYearMin("");
    setYearMax("");
    setSearchFilter("");
    setFrontierOnly(false);
    setShowExcluded(false);
    setSelectedPointId(ds.points[0]?.id ?? null);
    setSaveProposal(null);
    setView("explorer");
  }, []);

  // Subscribe to Host messages & send initial ui:ready
  useEffect(() => {
    const unsub = bridge.subscribe((msg) => {
      switch (msg.type) {
        case "host:init": {
          applyThemeSnapshot(msg.theme);
          applyFontVars(msg.fontSize, msg.uiFontSize);
          const pref: UiLocalePreference = sanitizeUiLocalePreference(msg.uiLocale);
          onLocaleChange(resolveUiLocale(pref, msg.zoteroLocale));
          break;
        }
        case "host:providersUpdated": {
          applyFontVars(msg.fontSize, msg.uiFontSize);
          if (msg.uiLocale) {
            const pref: UiLocalePreference = sanitizeUiLocalePreference(msg.uiLocale);
            onLocaleChange(resolveUiLocale(pref, msg.zoteroLocale));
          }
          break;
        }
        case "host:themeUpdated": {
          applyThemeSnapshot(msg.theme);
          break;
        }
        case "host:benchmarkInitContext": {
          const ctx: BenchmarkInitContext = msg.context;
          setLibraryID(ctx.libraryID);
          setSourcePapers(ctx.sourcePapers);
          setSourceLabel(ctx.sourceLabel ?? "");
          if (ctx.focusHint) setFocusHint(ctx.focusHint);
          setAvailableModels(ctx.availableModels);
          setSavedMatrices(ctx.savedMatrices);
          setHistory(ctx.history);
          if (ctx.activeProviderId && ctx.activeModel) {
            const matchKey = `${ctx.activeProviderId}::${ctx.activeModel}`;
            if (ctx.availableModels.some((m) => m.routeKey === matchKey)) {
              setSelectedModelRoute(matchKey);
            } else if (ctx.availableModels[0]) {
              setSelectedModelRoute(ctx.availableModels[0].routeKey);
            }
          } else if (ctx.availableModels[0]) {
            setSelectedModelRoute(ctx.availableModels[0].routeKey);
          }
          if (ctx.initialDataset) {
            activateDataset(ctx.initialDataset);
          }
          break;
        }
        case "host:benchmarkSourcePapersSearchResult": {
          setPaperSearching(false);
          setPaperSearchResults(msg.papers);
          break;
        }
        case "host:benchmarkProgress": {
          setExtractPhase(msg.phase);
          setExtractCompleted(msg.completed);
          setExtractTotal(Math.max(1, msg.total));
          setExtractDetail(msg.detail ?? "");
          break;
        }
        case "host:benchmarkResult": {
          setActiveRequestId(null);
          setExtractPhase(null);
          if (msg.aborted) {
            showToast("ok", t("benchmark.toast.cancelled"));
            return;
          }
          if (msg.privacyBlocked) {
            setPrivacyBlocked(msg.privacyBlocked);
            setExtractError(msg.error ?? t("benchmark.privacy.blockedTitle"));
            return;
          }
          if (!msg.ok || !msg.dataset) {
            setExtractError(msg.error ?? t("benchmark.error.extractFailed"));
            return;
          }
          setExtractError(null);
          setPrivacyBlocked(null);
          activateDataset(msg.dataset);
          bridge.post({ type: "ui:loadBenchmarkHistory" });
          showToast(
            "ok",
            t("benchmark.toast.extracted", { count: msg.dataset.points.length }),
          );
          break;
        }
        case "host:benchmarkHistoryList": {
          setHistory(msg.history);
          if (msg.loadedDataset) {
            activateDataset(msg.loadedDataset);
          }
          break;
        }
        case "host:benchmarkExportResult": {
          if (!msg.cancelled) {
            showToast(msg.ok ? "ok" : "error", msg.message);
          }
          break;
        }
        case "host:benchmarkSaveZoteroProposal": {
          if (msg.ok && msg.proposal) {
            setSaveProposal(msg.proposal);
          } else {
            showToast("error", msg.error ?? t("benchmark.error.saveZoteroFailed"));
          }
          break;
        }
        case "host:proposalUpdated": {
          setSaveProposal((curr) =>
            curr && curr.id === msg.proposal.id ? msg.proposal : curr,
          );
          if (msg.proposal.status === "committed") {
            showToast("ok", t("benchmark.toast.savedToZotero"));
          } else if (msg.proposal.status === "undone") {
            showToast("ok", t("benchmark.toast.undoneZotero"));
          }
          break;
        }
        default:
          break;
      }
    });

    bridge.post({ type: "ui:ready" });
    return unsub;
  }, [bridge, onLocaleChange, activateDataset, showToast, t]);

  // Trigger initial library search when entering Hub so picker is populated right away
  useEffect(() => {
    if (view !== "hub") return;
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => {
      setPaperSearching(true);
      bridge.post({
        type: "ui:searchBenchmarkSourcePapers",
        requestId: createUuid(),
        query: paperSearchQuery,
        libraryID,
      });
    }, 180);
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, [view, paperSearchQuery, libraryID, bridge]);

  // Close Export Popover on outside click or Escape
  useEffect(() => {
    if (!exportOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [exportOpen]);

  // ── Derived Explorer Data & Frontiers ──────────────────────────────────────

  const availableDatasets = useMemo(() => dataset?.datasets ?? [], [dataset]);

  const availableMetricsForDataset = useMemo(() => {
    if (!dataset) return [];
    const set = new Set<string>();
    for (const p of dataset.points) {
      if (!selectedDatasetName || p.dataset === selectedDatasetName) {
        set.add(p.metric);
      }
    }
    const list = Array.from(set);
    return list.length > 0 ? list : dataset.metrics;
  }, [dataset, selectedDatasetName]);

  // Keep selected metric valid when user switches dataset
  useEffect(() => {
    if (
      availableMetricsForDataset.length > 0 &&
      !availableMetricsForDataset.includes(selectedMetricName)
    ) {
      setSelectedMetricName(availableMetricsForDataset[0]!);
      setHigherIsBetterOverride(null);
    }
  }, [availableMetricsForDataset, selectedMetricName]);

  const slicePoints = useMemo(() => {
    if (!dataset) return [];
    return dataset.points.filter(
      (p) =>
        (!selectedDatasetName || p.dataset === selectedDatasetName) &&
        (!selectedMetricName || p.metric === selectedMetricName),
    );
  }, [dataset, selectedDatasetName, selectedMetricName]);

  const metricUnit = useMemo(() => {
    return slicePoints.find((p) => p.unit)?.unit ?? "";
  }, [slicePoints]);

  const effectiveHigherIsBetter = useMemo(() => {
    if (higherIsBetterOverride !== null) return higherIsBetterOverride;
    const first = slicePoints[0];
    if (first) return first.higherIsBetter;
    return inferHigherIsBetter(selectedMetricName, metricUnit);
  }, [higherIsBetterOverride, slicePoints, selectedMetricName, metricUnit]);

  const secondaryAxisMeta = useMemo(() => {
    const found = dataset?.secondaryAxes.find((a) => a.key === selectedSecondaryKey);
    return (
      found ?? {
        key: "year",
        label: t("benchmark.axis.year"),
        unit: "",
        higherIsBetter: false,
        suggestLogScale: false,
      }
    );
  }, [dataset, selectedSecondaryKey, t]);

  const effectiveSecondaryHigher =
    secondaryHigherOverride !== null ? secondaryHigherOverride : secondaryAxisMeta.higherIsBetter;

  // Facet options from current dataset/metric slice
  const splitOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of slicePoints) if (p.split) set.add(p.split);
    return Array.from(set).sort();
  }, [slicePoints]);

  const venueOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of slicePoints) if (p.venue) set.add(p.venue);
    return Array.from(set).sort();
  }, [slicePoints]);

  const tagOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of slicePoints) {
      for (const tg of p.tags ?? []) set.add(tg);
    }
    return Array.from(set).sort();
  }, [slicePoints]);

  const filteredPoints = useMemo(() => {
    const yMinNum = yearMin.trim() ? Number.parseInt(yearMin, 10) : NaN;
    const yMaxNum = yearMax.trim() ? Number.parseInt(yearMax, 10) : NaN;
    const needle = searchFilter.trim().toLowerCase();

    return slicePoints.filter((p) => {
      if (!showExcluded && p.excluded) return false;
      if (splitFilter !== "__all__" && (p.split ?? "") !== splitFilter) return false;
      if (venueFilter !== "__all__" && (p.venue ?? "") !== venueFilter) return false;
      if (tagFilter !== "__all__" && !(p.tags ?? []).includes(tagFilter)) return false;
      if (Number.isFinite(yMinNum) && (p.year === undefined || p.year < yMinNum)) return false;
      if (Number.isFinite(yMaxNum) && (p.year === undefined || p.year > yMaxNum)) return false;
      if (needle) {
        const hay = `${p.methodName} ${p.modelFamily ?? ""} ${p.paperTitle} ${p.authorsSummary} ${p.venue ?? ""} ${p.split ?? ""}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [
    slicePoints,
    showExcluded,
    splitFilter,
    venueFilter,
    tagFilter,
    yearMin,
    yearMax,
    searchFilter,
  ]);

  // Compute active frontier IDs & summary KPIs
  const frontierSummary = useMemo(() => {
    const activeNonExcluded = filteredPoints.filter((p) => !p.excluded);
    if (chartMode === "sota_timeline") {
      const sota = computeSotaTimelineFrontier(activeNonExcluded, effectiveHigherIsBetter);
      const best = sota.frontierPoints[sota.frontierPoints.length - 1]?.point ?? null;
      return {
        frontierIds: sota.frontierIds,
        frontierCount: sota.frontierPoints.length,
        bestPoint: best,
        progressDelta: sota.totalDelta,
      };
    }
    if (chartMode === "pareto_scatter") {
      const pareto = computeParetoFrontier2D(activeNonExcluded, {
        secondaryAxisKey: selectedSecondaryKey,
        xHigherIsBetter: effectiveSecondaryHigher,
        yHigherIsBetter: effectiveHigherIsBetter,
      });
      let best: BenchmarkDataPoint | null = null;
      for (const p of pareto.frontierPoints) {
        if (
          !best ||
          (effectiveHigherIsBetter ? p.y > best.value : p.y < best.value)
        ) {
          best = p.point;
        }
      }
      return {
        frontierIds: pareto.frontierIds,
        frontierCount: pareto.frontierPoints.length,
        bestPoint: best,
        progressDelta: undefined,
      };
    }
    const buckets = computeGroupedComparisonStats(
      activeNonExcluded,
      groupBy,
      effectiveHigherIsBetter,
    );
    const frontierIds = new Set<string>(buckets.map((b) => b.bestPoint.id));
    return {
      frontierIds,
      frontierCount: buckets.length,
      bestPoint: buckets[0]?.bestPoint ?? null,
      progressDelta: undefined,
    };
  }, [
    filteredPoints,
    chartMode,
    effectiveHigherIsBetter,
    selectedSecondaryKey,
    effectiveSecondaryHigher,
    groupBy,
  ]);

  // Dynamic comparability audit on visible non-excluded slice (clears mixed_splits when split filtered!)
  const { warnings: activeWarnings, mixedSplits: activeMixedSplits } = useMemo(
    () => auditVisibleSliceComparability(filteredPoints),
    [filteredPoints],
  );

  // Auto-sync selectedPointId when filters or dataset/metric change so inspector never shows a hidden point
  useEffect(() => {
    if (filteredPoints.length === 0) {
      if (selectedPointId !== null) setSelectedPointId(null);
      return;
    }
    if (!selectedPointId || !filteredPoints.some((p) => p.id === selectedPointId)) {
      setSelectedPointId(frontierSummary.bestPoint?.id ?? filteredPoints[0]!.id);
      setEditingPoint(null);
    }
  }, [filteredPoints, selectedPointId, frontierSummary.bestPoint]);

  const selectedPoint = useMemo(() => {
    if (!dataset || !selectedPointId) return null;
    return filteredPoints.find((p) => p.id === selectedPointId) ?? null;
  }, [dataset, filteredPoints, selectedPointId]);

  const uniquePapersCount = useMemo(
    () => new Set(filteredPoints.map((p) => p.itemKey)).size,
    [filteredPoints],
  );

  const sortedTablePoints = useMemo(() => {
    const arr = [...filteredPoints];
    arr.sort((a, b) => {
      let cmp: number;
      if (sortKey === "method") cmp = a.methodName.localeCompare(b.methodName);
      else if (sortKey === "year") cmp = (a.year ?? 0) - (b.year ?? 0);
      else if (sortKey === "split") cmp = (a.split ?? "").localeCompare(b.split ?? "");
      else if (sortKey === "page") cmp = (a.pageNumber ?? 0) - (b.pageNumber ?? 0);
      else cmp = a.value - b.value;
      return sortAsc ? cmp : -cmp;
    });
    return arr;
  }, [filteredPoints, sortKey, sortAsc]);

  // ── Actions ────────────────────────────────────────────────────────────────

  const handleToggleSourcePaper = useCallback((paper: BenchmarkSourcePaperMeta) => {
    setSourcePapers((prev) => {
      if (prev.some((p) => p.itemKey === paper.itemKey)) {
        return prev.filter((p) => p.itemKey !== paper.itemKey);
      }
      if (prev.length >= 40) return prev;
      return [...prev, paper];
    });
  }, []);

  const handleRunExtraction = useCallback(
    (overrideProviderId?: string, overrideModel?: string) => {
      if (sourcePapers.length === 0) return;
      const reqId = createUuid();
      setActiveRequestId(reqId);
      setExtractError(null);
      setPrivacyBlocked(null);
      setExtractPhase("resolving");
      setExtractCompleted(0);
      setExtractTotal(sourcePapers.length);
      setExtractDetail(t("benchmark.progress.resolving"));

      let provId = overrideProviderId;
      let modId = overrideModel;
      if (!provId && selectedModelRoute.includes("::")) {
        const idx = selectedModelRoute.indexOf("::");
        provId = selectedModelRoute.slice(0, idx);
        modId = selectedModelRoute.slice(idx + 2);
      }

      bridge.post({
        type: "ui:runBenchmarkExtraction",
        request: {
          requestId: reqId,
          itemKeys: sourcePapers.map((p) => p.itemKey),
          libraryID,
          focusHint: focusHint.trim() || undefined,
          sourceLabel: sourceLabel.trim() || undefined,
          overrideProviderId: provId,
          overrideModel: modId,
        },
      });
    },
    [sourcePapers, selectedModelRoute, libraryID, focusHint, sourceLabel, bridge, t],
  );

  const handleCancelExtraction = useCallback(() => {
    if (!activeRequestId) return;
    bridge.post({ type: "ui:cancelBenchmarkExtraction", requestId: activeRequestId });
  }, [activeRequestId, bridge]);

  const handleImportMatrix = useCallback(
    (matrixId: string) => {
      bridge.post({
        type: "ui:importBenchmarkMatrix",
        requestId: createUuid(),
        matrixId,
      });
    },
    [bridge],
  );

  const handleJumpToPdf = useCallback(
    (point: BenchmarkDataPoint) => {
      const pageNum = Math.max(1, point.pageNumber ?? 1);
      const citation: CitationAnchor = {
        id: `bench-cit-${point.id}`,
        itemKey: point.itemKey,
        libraryID,
        attachmentKey: point.attachmentKey,
        pageNumber: pageNum,
        pageIndex: pageNum - 1,
        quoteSnippet: point.verbatimSnippet || `${point.methodName} ${point.rawValue}`,
        paperTitle: point.paperTitle,
        authorYear: point.authorsSummary,
        label: point.tableLabel || `p. ${pageNum}`,
      };
      bridge.post({ type: "ui:jumpToCitation", citation });
    },
    [bridge, libraryID],
  );

  const handleToggleExcludePoint = useCallback(
    (pointId: string) => {
      if (!dataset) return;
      const updated: BenchmarkExplorerDataset = {
        ...dataset,
        points: dataset.points.map((p) =>
          p.id === pointId ? { ...p, excluded: !p.excluded } : p,
        ),
        updatedAt: Date.now(),
      };
      setDataset(updated);
      bridge.post({ type: "ui:saveBenchmarkLocal", dataset: updated });
    },
    [dataset, bridge],
  );

  const handleSavePointEdit = useCallback(() => {
    if (!dataset || !editingPoint) return;
    const target = dataset.points.find((p) => p.id === editingPoint.id);
    if (!target) {
      setEditingPoint(null);
      return;
    }
    const parsedVal = parseQuantitativeValue(
      editingPoint.rawValue,
      `${target.metric} ${target.unit}`,
    );
    if (!parsedVal) {
      showToast("error", t("benchmark.edit.invalidValue"));
      return;
    }
    const cleanMethod = editingPoint.methodName.trim() || target.methodName;
    const cleanSplit = editingPoint.split.trim() || undefined;
    const cleanFamily = editingPoint.modelFamily.trim() || target.modelFamily;

    const updatedRaw = dataset.points.map((p) =>
      p.id === editingPoint.id
        ? {
            ...p,
            methodName: cleanMethod,
            rawValue: parsedVal.rawValue,
            value: parsedVal.value,
            stdDev: parsedVal.stdDev,
            unit: parsedVal.unit || target.unit,
            split: cleanSplit,
            modelFamily: cleanFamily,
            unitAmbiguity: parsedVal.unitNote,
            confidence: "high" as const,
          }
        : p,
    );

    const rebuilt = finalizeBenchmarkDataset({
      id: dataset.id,
      title: dataset.title,
      subtitle: dataset.subtitle,
      sourceKind: dataset.sourceKind,
      sourceLabel: dataset.sourceLabel,
      sourcePapers: dataset.sourcePapers,
      rawPoints: updatedRaw,
      model: dataset.model,
      providerName: dataset.providerName,
      createdAt: dataset.createdAt,
    });
    setDataset(rebuilt);
    setEditingPoint(null);
    bridge.post({ type: "ui:saveBenchmarkLocal", dataset: rebuilt });
    showToast("ok", t("benchmark.toast.pointUpdated"));
  }, [dataset, editingPoint, bridge, showToast, t]);

  const handleCommitTitle = useCallback(() => {
    if (!dataset) return;
    const trimmed = editingTitle.trim();
    if (!trimmed || trimmed === dataset.title) {
      setEditingTitle(dataset.title);
      return;
    }
    const updated: BenchmarkExplorerDataset = {
      ...dataset,
      title: trimmed,
      updatedAt: Date.now(),
    };
    setDataset(updated);
    bridge.post({ type: "ui:saveBenchmarkLocal", dataset: updated });
  }, [dataset, editingTitle, bridge]);

  const buildExportSpec = useCallback((): BenchmarkChartExportSpec | null => {
    if (!dataset) return null;
    return {
      title: dataset.title,
      chartMode,
      groupedStyle,
      groupBy,
      datasetName: selectedDatasetName || dataset.datasets[0] || "Benchmark",
      metricName: selectedMetricName || dataset.metrics[0] || "Metric",
      metricUnit,
      higherIsBetter: effectiveHigherIsBetter,
      secondaryAxisKey: selectedSecondaryKey,
      secondaryAxisLabel: secondaryAxisMeta.label,
      secondaryAxisUnit: secondaryAxisMeta.unit,
      secondaryHigherIsBetter: effectiveSecondaryHigher,
      logX,
      logY,
      showLabels,
      points: filteredPoints.filter((p) => !p.excluded),
      theme: exportTheme,
    };
  }, [
    dataset,
    chartMode,
    groupedStyle,
    groupBy,
    selectedDatasetName,
    selectedMetricName,
    metricUnit,
    effectiveHigherIsBetter,
    selectedSecondaryKey,
    secondaryAxisMeta,
    effectiveSecondaryHigher,
    logX,
    logY,
    showLabels,
    filteredPoints,
    exportTheme,
  ]);

  const handleExport = useCallback(
    async (format: BenchmarkExportFormat) => {
      setExportOpen(false);
      const spec = buildExportSpec();
      if (!spec || !dataset) return;
      const base = `${spec.datasetName}-${spec.metricName}`;

      if (format === "csv") {
        const csv = exportBenchmarkToCsv(
          filteredPoints,
          dataset.secondaryAxes,
          frontierSummary.frontierIds,
        );
        bridge.post({
          type: "ui:exportBenchmark",
          requestId: createUuid(),
          format,
          filenameBase: base,
          content: csv,
        });
        return;
      }

      if (format === "matplotlib_py") {
        bridge.post({
          type: "ui:exportBenchmark",
          requestId: createUuid(),
          format,
          filenameBase: base,
          content: exportBenchmarkToMatplotlibPython(spec),
        });
        return;
      }

      if (format === "pgfplots_tex") {
        bridge.post({
          type: "ui:exportBenchmark",
          requestId: createUuid(),
          format,
          filenameBase: base,
          content: exportBenchmarkToPgfplotsTex(spec),
        });
        return;
      }

      const svg = exportBenchmarkToStandaloneSvg(spec);
      if (format === "svg") {
        bridge.post({
          type: "ui:exportBenchmark",
          requestId: createUuid(),
          format,
          filenameBase: base,
          content: svg,
        });
        return;
      }

      // High-DPI PNG rasterization via offscreen Canvas
      try {
        const pngDataUrl = await rasterizeSvgToPngDataUrl(svg, 2);
        bridge.post({
          type: "ui:exportBenchmark",
          requestId: createUuid(),
          format: "png",
          filenameBase: base,
          pngDataUrl,
        });
      } catch {
        showToast("error", t("benchmark.error.pngExportFailed"));
      }
    },
    [buildExportSpec, dataset, filteredPoints, frontierSummary.frontierIds, bridge, showToast, t],
  );

  const handleCopyCode = useCallback(
    async (kind: "matplotlib" | "pgfplots") => {
      setExportOpen(false);
      const spec = buildExportSpec();
      if (!spec) return;
      const code =
        kind === "matplotlib"
          ? exportBenchmarkToMatplotlibPython(spec)
          : exportBenchmarkToPgfplotsTex(spec);
      const ok = await copyTextToClipboard(code);
      showToast(
        ok ? "ok" : "error",
        ok
          ? kind === "matplotlib"
            ? t("benchmark.toast.copiedMatplotlib")
            : t("benchmark.toast.copiedPgfplots")
          : t("benchmark.error.copyFailed"),
      );
    },
    [buildExportSpec, showToast, t],
  );

  const handleSaveToZotero = useCallback(
    (format: "svg" | "csv") => {
      setExportOpen(false);
      const spec = buildExportSpec();
      if (!spec || !dataset) return;
      const content =
        format === "svg"
          ? exportBenchmarkToStandaloneSvg(spec)
          : exportBenchmarkToCsv(
              filteredPoints,
              dataset.secondaryAxes,
              frontierSummary.frontierIds,
            );
      bridge.post({
        type: "ui:saveBenchmarkToZotero",
        requestId: createUuid(),
        format,
        content,
        title: `${spec.datasetName} - ${spec.metricName}`,
        targetItemKey: selectedPoint?.itemKey ?? dataset.sourcePaperKeys[0] ?? null,
        libraryID,
      });
    },
    [
      buildExportSpec,
      dataset,
      filteredPoints,
      frontierSummary.frontierIds,
      selectedPoint,
      libraryID,
      bridge,
    ],
  );

  // Select options (Gecko-safe PrismSelect)
  const modelSelectOptions: PrismSelectOption[] = useMemo(
    () =>
      availableModels.map((m) => ({
        value: m.routeKey,
        label: m.model,
        triggerLabel: `${m.providerName} · ${m.model}`,
        group: m.providerName,
        badge: m.isLocal ? t("benchmark.badge.local") : undefined,
      })),
    [availableModels, t],
  );

  const datasetSelectOptions: PrismSelectOption[] = useMemo(
    () => availableDatasets.map((d) => ({ value: d, label: d })),
    [availableDatasets],
  );

  const metricSelectOptions: PrismSelectOption[] = useMemo(
    () => availableMetricsForDataset.map((m) => ({ value: m, label: m })),
    [availableMetricsForDataset],
  );

  const secondarySelectOptions: PrismSelectOption[] = useMemo(
    () =>
      (dataset?.secondaryAxes ?? []).map((a) => ({
        value: a.key,
        label: a.unit ? `${a.label} (${a.unit})` : a.label,
      })),
    [dataset],
  );

  const groupByOptions: PrismSelectOption[] = useMemo(
    () => [
      { value: "modelFamily", label: t("benchmark.groupBy.family") },
      { value: "venue", label: t("benchmark.groupBy.venue") },
      { value: "split", label: t("benchmark.groupBy.split") },
    ],
    [t],
  );

  const splitSelectOptions: PrismSelectOption[] = useMemo(
    () => [
      { value: "__all__", label: t("benchmark.filter.allSplits") },
      ...splitOptions.map((s) => ({ value: s, label: s })),
    ],
    [splitOptions, t],
  );

  const venueSelectOptions: PrismSelectOption[] = useMemo(
    () => [
      { value: "__all__", label: t("benchmark.filter.allVenues") },
      ...venueOptions.map((v) => ({ value: v, label: v })),
    ],
    [venueOptions, t],
  );

  const tagSelectOptions: PrismSelectOption[] = useMemo(
    () => [
      { value: "__all__", label: t("benchmark.filter.allTags") },
      ...tagOptions.map((tg) => ({ value: tg, label: tg })),
    ],
    [tagOptions, t],
  );

  const filteredHistory = useMemo(() => {
    const q = historyFilter.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (h) =>
        h.title.toLowerCase().includes(q) ||
        (h.primaryDataset ?? "").toLowerCase().includes(q) ||
        (h.primaryMetric ?? "").toLowerCase().includes(q),
    );
  }, [history, historyFilter]);

  const hasActiveFilters =
    splitFilter !== "__all__" ||
    venueFilter !== "__all__" ||
    tagFilter !== "__all__" ||
    yearMin.trim() !== "" ||
    yearMax.trim() !== "" ||
    searchFilter.trim() !== "" ||
    frontierOnly;

  const isRunning = activeRequestId !== null;
  const progressPct = Math.max(
    6,
    Math.min(100, Math.round((extractCompleted / Math.max(1, extractTotal)) * 100)),
  );

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div class="prism-bench-shell">
      {/* Global Toast */}
      {toast && (
        <div class={`prism-bench-toast is-${toast.kind}`} role="status">
          {toast.text}
        </div>
      )}

      {/* Top Navigation Bar */}
      <header class="prism-bench-topbar">
        <div class="prism-bench-topbar-left">
          {view === "explorer" ? (
            <button
              type="button"
              class="prism-bench-ghost-btn"
              onClick={() => setView("hub")}
              title={t("benchmark.nav.backHub")}
            >
              <ChevronLeftIcon size={14} />
              <span>{t("benchmark.nav.hub")}</span>
            </button>
          ) : (
            <div class="prism-bench-brand">
              <span class="prism-bench-brand-emblem">
                <BenchmarkIcon size={15} />
              </span>
              <span>{t("benchmark.title")}</span>
            </div>
          )}

          {view === "explorer" && dataset && (
            <div class="prism-bench-title-wrap">
              <input
                type="text"
                class="prism-bench-title-input"
                value={editingTitle}
                aria-label={t("benchmark.field.datasetTitle")}
                onInput={(e) => setEditingTitle((e.target as HTMLInputElement).value)}
                onBlur={handleCommitTitle}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                }}
              />
              <span class={`prism-bench-source-pill is-${dataset.sourceKind}`}>
                {dataset.sourceKind === "matrix"
                  ? t("benchmark.source.matrix")
                  : t("benchmark.source.llm")}
              </span>
            </div>
          )}
        </div>

        {view === "explorer" && dataset && (
          <div class="prism-bench-mode-tabs" role="tablist" aria-label={t("benchmark.mode.label")}>
            <button
              type="button"
              role="tab"
              aria-selected={chartMode === "sota_timeline"}
              class={`prism-bench-mode-tab ${chartMode === "sota_timeline" ? "is-active" : ""}`}
              onClick={() => setChartMode("sota_timeline")}
            >
              {t("benchmark.mode.sota")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={chartMode === "pareto_scatter"}
              class={`prism-bench-mode-tab ${chartMode === "pareto_scatter" ? "is-active" : ""}`}
              onClick={() => setChartMode("pareto_scatter")}
            >
              {t("benchmark.mode.pareto")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={chartMode === "grouped_comparison"}
              class={`prism-bench-mode-tab ${chartMode === "grouped_comparison" ? "is-active" : ""}`}
              onClick={() => setChartMode("grouped_comparison")}
            >
              {t("benchmark.mode.grouped")}
            </button>
          </div>
        )}

        <div class="prism-bench-topbar-right">
          {view === "hub" && dataset && (
            <button
              type="button"
              class="prism-bench-secondary-btn"
              onClick={() => setView("explorer")}
            >
              <BenchmarkIcon size={13} />
              <span>{t("benchmark.nav.resumeChart")}</span>
            </button>
          )}

          {view === "explorer" && dataset && (
            <>
              <div class="prism-bench-export-wrap" ref={exportMenuRef}>
                <button
                  type="button"
                  class="prism-bench-primary-btn"
                  onClick={() => setExportOpen((o) => !o)}
                >
                  <DownloadIcon size={13} />
                  <span>{t("benchmark.export.button")}</span>
                  <ChevronDownIcon size={12} />
                </button>
                {exportOpen && (
                  <div class="prism-bench-export-menu" role="menu">
                    <div class="prism-bench-export-theme-row">
                      <span>{t("benchmark.export.figureTheme")}</span>
                      <div class="prism-bench-export-theme-pills">
                        <button
                          type="button"
                          class={exportTheme === "light" ? "is-active" : ""}
                          onClick={() => setExportTheme("light")}
                        >
                          {t("benchmark.export.themeLight")}
                        </button>
                        <button
                          type="button"
                          class={exportTheme === "dark" ? "is-active" : ""}
                          onClick={() => setExportTheme("dark")}
                        >
                          {t("benchmark.export.themeDark")}
                        </button>
                      </div>
                    </div>
                    <div class="prism-bench-export-divider" />
                    <button
                      type="button"
                      class="prism-bench-export-item"
                      onClick={() => void handleExport("svg")}
                    >
                      <DownloadIcon size={13} />
                      <span>{t("benchmark.export.svg")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-bench-export-item"
                      onClick={() => void handleExport("png")}
                    >
                      <DownloadIcon size={13} />
                      <span>{t("benchmark.export.png")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-bench-export-item"
                      onClick={() => void handleExport("csv")}
                    >
                      <TableIcon size={13} />
                      <span>{t("benchmark.export.csv")}</span>
                    </button>
                    <div class="prism-bench-export-divider" />
                    <button
                      type="button"
                      class="prism-bench-export-item"
                      onClick={() => void handleExport("matplotlib_py")}
                    >
                      <FileTextIcon size={13} />
                      <span>{t("benchmark.export.matplotlib")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-bench-export-item"
                      onClick={() => void handleExport("pgfplots_tex")}
                    >
                      <FileTextIcon size={13} />
                      <span>{t("benchmark.export.pgfplots")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-bench-export-item"
                      onClick={() => void handleCopyCode("matplotlib")}
                    >
                      <CopyIcon size={13} />
                      <span>{t("benchmark.export.copyMatplotlib")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-bench-export-item"
                      onClick={() => void handleCopyCode("pgfplots")}
                    >
                      <CopyIcon size={13} />
                      <span>{t("benchmark.export.copyPgfplots")}</span>
                    </button>
                    <div class="prism-bench-export-divider" />
                    <button
                      type="button"
                      class="prism-bench-export-item"
                      onClick={() => handleSaveToZotero("svg")}
                    >
                      <ShieldCheckIcon size={13} />
                      <span>{t("benchmark.export.saveSvgZotero")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-bench-export-item"
                      onClick={() => handleSaveToZotero("csv")}
                    >
                      <ShieldCheckIcon size={13} />
                      <span>{t("benchmark.export.saveCsvZotero")}</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                class="prism-bench-ghost-btn"
                onClick={() => setView("hub")}
              >
                <PlusIcon size={13} />
                <span>{t("benchmark.nav.new")}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Atomic Save-to-Zotero Approval Card Banner */}
      {saveProposal && (
        <div class="prism-bench-approval-banner">
          <div class="prism-bench-approval-inner">
            <ApprovalCard
              proposal={saveProposal}
              onApprove={(proposalId, selectedItemIds, proposal, selectedOccurrenceIndex) => {
                bridge.post({
                  type: "ui:approveProposal",
                  proposalId,
                  selectedItemIds,
                  selectedOccurrenceIndex,
                  proposal,
                });
              }}
              onReject={(proposalId) => {
                bridge.post({ type: "ui:rejectProposal", proposalId });
                setSaveProposal(null);
              }}
              onUndo={(proposalId) => {
                bridge.post({ type: "ui:undoProposal", proposalId });
              }}
              onPreviewAnnotation={() => {}}
            />
            {saveProposal.status !== "pending" && (
              <button
                type="button"
                class="prism-bench-approval-dismiss"
                onClick={() => setSaveProposal(null)}
                title={t("common.close")}
              >
                <CloseIcon size={13} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── HUB VIEW ── */}
      {view === "hub" && (
        <main class="prism-bench-hub">
          {/* Left Column: Multi-Paper Quantitative Extraction Builder */}
          <section class="prism-bench-hub-card">
            <div class="prism-bench-hub-header">
              <div>
                <h2 class="prism-bench-hub-title">{t("benchmark.hub.buildTitle")}</h2>
                <p class="prism-bench-hub-subtitle">{t("benchmark.hub.buildSubtitle")}</p>
              </div>
              <span class="prism-bench-count-badge">
                {sourcePapers.length} / 40
              </span>
            </div>

            {/* Selected Papers Chips */}
            <div class="prism-bench-selected-papers">
              {sourcePapers.length === 0 ? (
                <div class="prism-bench-empty-papers">{t("benchmark.hub.noPapersSelected")}</div>
              ) : (
                <>
                  <div class="prism-bench-paper-chips">
                    {sourcePapers.map((p) => (
                      <div key={p.itemKey} class="prism-bench-paper-chip">
                        <span
                          class={`prism-bench-pdf-dot ${p.hasPdf ? "" : "is-meta"}`}
                          title={p.hasPdf ? "PDF attached" : "Metadata / Abstract only"}
                        />
                        <span class="prism-bench-paper-chip-title" title={p.title}>
                          {p.title}
                        </span>
                        {p.year && <span class="prism-bench-paper-chip-year">{p.year}</span>}
                        <button
                          type="button"
                          class="prism-bench-paper-chip-rm"
                          aria-label={t("common.remove")}
                          onClick={() => handleToggleSourcePaper(p)}
                        >
                          <CloseIcon size={11} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    class="prism-bench-link-btn"
                    onClick={() => setSourcePapers([])}
                  >
                    {t("benchmark.hub.clearPapers")}
                  </button>
                </>
              )}
            </div>

            {/* In-Studio Zotero Library Paper Picker */}
            <div class="prism-bench-picker-box">
              <div class="prism-bench-search-row">
                <SearchIcon size={13} class="prism-bench-search-icon" />
                <input
                  type="text"
                  class="prism-bench-input is-search"
                  placeholder={t("benchmark.hub.searchPlaceholder")}
                  value={paperSearchQuery}
                  onInput={(e) => setPaperSearchQuery((e.target as HTMLInputElement).value)}
                />
                <button
                  type="button"
                  class="prism-bench-mini-btn"
                  title={t("benchmark.hub.refreshLibrary")}
                  onClick={() => {
                    setPaperSearching(true);
                    bridge.post({
                      type: "ui:searchBenchmarkSourcePapers",
                      requestId: createUuid(),
                      query: paperSearchQuery,
                      libraryID,
                    });
                  }}
                >
                  <RefreshIcon size={11} />
                </button>
                {paperSearchResults.length > 0 && (
                  <button
                    type="button"
                    class="prism-bench-mini-btn"
                    onClick={() => {
                      setSourcePapers((prev) => {
                        const map = new Map(prev.map((p) => [p.itemKey, p]));
                        for (const cand of paperSearchResults) {
                          if (map.size >= 40) break;
                          if (!map.has(cand.itemKey)) map.set(cand.itemKey, cand);
                        }
                        return Array.from(map.values());
                      });
                    }}
                  >
                    {t("benchmark.hub.addVisible")}
                  </button>
                )}
              </div>

              <div class="prism-bench-picker-list">
                {paperSearching && paperSearchResults.length === 0 ? (
                  <div class="prism-bench-picker-empty">{t("benchmark.hub.searching")}</div>
                ) : paperSearchResults.length === 0 ? (
                  <div class="prism-bench-picker-empty">{t("benchmark.hub.noSearchResults")}</div>
                ) : (
                  paperSearchResults.slice(0, 24).map((paper) => {
                    const added = sourcePapers.some((p) => p.itemKey === paper.itemKey);
                    return (
                      <button
                        type="button"
                        key={paper.itemKey}
                        class={`prism-bench-picker-row ${added ? "is-added" : ""}`}
                        onClick={() => handleToggleSourcePaper(paper)}
                      >
                        <div class="prism-bench-picker-row-main">
                          <span class="prism-bench-picker-row-title">{paper.title}</span>
                          <span class="prism-bench-picker-row-meta">
                            {paper.authorsSummary}
                            {paper.year ? ` · ${paper.year}` : ""}
                            {paper.venue ? ` · ${paper.venue}` : ""}
                          </span>
                        </div>
                        <span class={`prism-bench-picker-pill ${added ? "is-added" : ""}`}>
                          {added ? t("benchmark.hub.added") : `+ ${t("benchmark.hub.add")}`}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Focus Hint & Model Route */}
            <div class="prism-bench-form-grid">
              <div class="prism-field">
                <span class="prism-field-label">{t("benchmark.hub.focusHintLabel")}</span>
                <input
                  type="text"
                  class="prism-bench-input"
                  placeholder={t("benchmark.hub.focusHintPlaceholder")}
                  value={focusHint}
                  onInput={(e) => setFocusHint((e.target as HTMLInputElement).value)}
                />
              </div>

              <div class="prism-field">
                <span class="prism-field-label">{t("benchmark.hub.modelLabel")}</span>
                <PrismSelect
                  value={selectedModelRoute}
                  options={modelSelectOptions}
                  placeholder={t("benchmark.hub.modelPlaceholder")}
                  disabled={availableModels.length === 0 || isRunning}
                  onChange={setSelectedModelRoute}
                />
              </div>
            </div>

            {/* Fail-Closed Privacy Guardrail Alert */}
            {privacyBlocked && (
              <div class="prism-bench-privacy-box" role="alert">
                <div class="prism-bench-privacy-head">
                  <ShieldCheckIcon size={15} />
                  <span>{t("benchmark.privacy.blockedTitle")}</span>
                </div>
                <p class="prism-bench-privacy-desc">{extractError}</p>
                {privacyBlocked.matches.length > 0 && (
                  <ul class="prism-bench-privacy-matches">
                    {privacyBlocked.matches.slice(0, 4).map((m, idx) => (
                      <li key={idx}>
                        <strong>{m.title || m.itemKey}</strong> — {m.reason}
                      </li>
                    ))}
                  </ul>
                )}
                {privacyBlocked.localProviders.length > 0 ? (
                  <div class="prism-bench-privacy-actions">
                    {privacyBlocked.localProviders.map((lp) => (
                      <button
                        type="button"
                        key={lp.id}
                        class="prism-bench-primary-btn"
                        onClick={() => handleRunExtraction(lp.id, lp.model)}
                      >
                        {t("benchmark.privacy.retryLocal", {
                          provider: `${lp.name} (${lp.model})`,
                        })}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p class="prism-bench-privacy-hint">{t("benchmark.privacy.noLocalHint")}</p>
                )}
              </div>
            )}

            {/* Non-privacy error */}
            {extractError && !privacyBlocked && (
              <div class="prism-bench-error-box" role="alert">
                {extractError}
              </div>
            )}

            {/* Live 4-Step Phase Stepper & Progress Bar */}
            {isRunning && (
              <div class="prism-bench-progress-box">
                <div class="prism-bench-phase-stepper">
                  {(["resolving", "reading", "extracting", "normalizing"] as const).map(
                    (stepPhase, idx) => {
                      const order = ["resolving", "reading", "extracting", "normalizing", "done"];
                      const currIdx = extractPhase ? order.indexOf(extractPhase) : 0;
                      const stateCls =
                        idx < currIdx ? "is-done" : idx === currIdx ? "is-active" : "";
                      return (
                        <div key={stepPhase} class={`prism-bench-phase-step ${stateCls}`}>
                          {idx + 1}. {t(`benchmark.phase.${stepPhase}`)}
                        </div>
                      );
                    },
                  )}
                </div>
                <div class="prism-bench-progress-head">
                  <span>{extractDetail || t("benchmark.progress.extracting")}</span>
                  <span>
                    {extractPhase === "reading" || extractPhase === "extracting"
                      ? `${extractCompleted}/${extractTotal}`
                      : `${progressPct}%`}
                  </span>
                </div>
                <div class="prism-bench-progress-track">
                  <div class="prism-bench-progress-fill" style={{ width: `${progressPct}%` }} />
                </div>
              </div>
            )}

            <div class="prism-bench-hub-actions">
              {isRunning ? (
                <button
                  type="button"
                  class="prism-bench-danger-btn"
                  onClick={handleCancelExtraction}
                >
                  {t("benchmark.action.cancel")}
                </button>
              ) : (
                <button
                  type="button"
                  class="prism-bench-primary-btn is-lg"
                  disabled={sourcePapers.length === 0 || availableModels.length === 0}
                  onClick={() => handleRunExtraction()}
                >
                  <SparklesIcon size={14} />
                  <span>
                    {t("benchmark.action.extractFrontier", { count: sourcePapers.length })}
                  </span>
                </button>
              )}
            </div>
          </section>

          {/* Right Column: Instant Zero-LLM Matrix Import + Saved Benchmarks */}
          <aside class="prism-bench-hub-side">
            <section class="prism-bench-hub-card">
              <div class="prism-bench-hub-header">
                <div>
                  <h3 class="prism-bench-hub-title">{t("benchmark.hub.importMatrixTitle")}</h3>
                  <p class="prism-bench-hub-subtitle">{t("benchmark.hub.importMatrixSubtitle")}</p>
                </div>
                <span class="prism-bench-zero-llm-badge">{t("benchmark.badge.zeroLlm")}</span>
              </div>

              {savedMatrices.length === 0 ? (
                <div class="prism-bench-empty-small">{t("benchmark.hub.noSavedMatrices")}</div>
              ) : (
                <div class="prism-bench-list">
                  {savedMatrices.slice(0, 6).map((m) => (
                    <div key={m.id} class="prism-bench-list-row">
                      <div class="prism-bench-list-row-info">
                        <div class="prism-bench-list-row-title">{m.title}</div>
                        <div class="prism-bench-list-row-meta">
                          {m.paperCount} {t("benchmark.unit.papers")} · {m.columnCount}{" "}
                          {t("benchmark.unit.cols")}
                        </div>
                      </div>
                      <button
                        type="button"
                        class="prism-bench-secondary-btn"
                        onClick={() => handleImportMatrix(m.id)}
                      >
                        <BenchmarkIcon size={12} />
                        <span>{t("benchmark.action.plotNow")}</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section class="prism-bench-hub-card">
              <div class="prism-bench-hub-header">
                <h3 class="prism-bench-hub-title">{t("benchmark.hub.savedTitle")}</h3>
                <span class="prism-bench-count-badge">{history.length}</span>
              </div>

              {history.length > 3 && (
                <input
                  type="text"
                  class="prism-bench-input"
                  placeholder={t("benchmark.hub.filterHistoryPlaceholder")}
                  value={historyFilter}
                  onInput={(e) => setHistoryFilter((e.target as HTMLInputElement).value)}
                />
              )}

              {filteredHistory.length === 0 ? (
                <div class="prism-bench-empty-small">{t("benchmark.hub.noHistory")}</div>
              ) : (
                <div class="prism-bench-list">
                  {filteredHistory.map((h) => (
                    <div key={h.id} class="prism-bench-list-row is-clickable">
                      <button
                        type="button"
                        class="prism-bench-list-row-btn"
                        onClick={() =>
                          bridge.post({ type: "ui:loadBenchmarkHistory", datasetId: h.id })
                        }
                      >
                        <div class="prism-bench-list-row-title">{h.title}</div>
                        <div class="prism-bench-list-row-meta">
                          {h.pointCount} {t("benchmark.unit.points")} · {h.paperCount}{" "}
                          {t("benchmark.unit.papers")}
                          {h.primaryDataset ? ` · ${h.primaryDataset}` : ""}
                        </div>
                      </button>
                      <button
                        type="button"
                        class="prism-bench-icon-danger-btn"
                        title={t("common.delete")}
                        onClick={() =>
                          bridge.post({ type: "ui:deleteBenchmarkHistory", datasetId: h.id })
                        }
                      >
                        <TrashIcon size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </aside>
        </main>
      )}

      {/* ── INTERACTIVE EXPLORER VIEW ── */}
      {view === "explorer" && dataset && (
        <main class="prism-bench-explorer">
          {/* Left Controls Rail */}
          <aside class="prism-bench-controls">
            <div class="prism-bench-control-group">
              <div class="prism-bench-group-label">{t("benchmark.section.axes")}</div>

              <div class="prism-field">
                <span class="prism-field-label">{t("benchmark.field.dataset")}</span>
                <PrismSelect
                  value={selectedDatasetName}
                  options={datasetSelectOptions}
                  size="sm"
                  onChange={setSelectedDatasetName}
                />
              </div>

              <div class="prism-field">
                <span class="prism-field-label">{t("benchmark.field.primaryMetric")}</span>
                <PrismSelect
                  value={selectedMetricName}
                  options={metricSelectOptions}
                  size="sm"
                  onChange={(val) => {
                    setSelectedMetricName(val);
                    setHigherIsBetterOverride(null);
                  }}
                />
              </div>

              <div class="prism-bench-dir-row">
                <span class="prism-field-label">{t("benchmark.field.yGoal")}</span>
                <button
                  type="button"
                  class="prism-bench-toggle-pill"
                  onClick={() => setHigherIsBetterOverride(!effectiveHigherIsBetter)}
                >
                  {effectiveHigherIsBetter
                    ? t("benchmark.dir.higherBetter")
                    : t("benchmark.dir.lowerBetter")}
                </button>
              </div>

              {chartMode === "pareto_scatter" && (
                <>
                  <div class="prism-field">
                    <span class="prism-field-label">{t("benchmark.field.secondaryAxis")}</span>
                    <PrismSelect
                      value={selectedSecondaryKey}
                      options={secondarySelectOptions}
                      size="sm"
                      onChange={(val) => {
                        setSelectedSecondaryKey(val);
                        setSecondaryHigherOverride(null);
                        const meta = dataset.secondaryAxes.find((a) => a.key === val);
                        setLogX(Boolean(meta?.suggestLogScale));
                      }}
                    />
                  </div>
                  <div class="prism-bench-dir-row">
                    <span class="prism-field-label">{t("benchmark.field.xGoal")}</span>
                    <button
                      type="button"
                      class="prism-bench-toggle-pill"
                      onClick={() => setSecondaryHigherOverride(!effectiveSecondaryHigher)}
                    >
                      {effectiveSecondaryHigher
                        ? t("benchmark.dir.higherBetter")
                        : t("benchmark.dir.lowerBetter")}
                    </button>
                  </div>
                </>
              )}

              {chartMode === "grouped_comparison" && (
                <>
                  <div class="prism-field">
                    <span class="prism-field-label">{t("benchmark.field.groupBy")}</span>
                    <PrismSelect
                      value={groupBy}
                      options={groupByOptions}
                      size="sm"
                      onChange={(v) => setGroupBy(v as BenchmarkGroupBy)}
                    />
                  </div>
                  <div class="prism-bench-segmented-sm">
                    <button
                      type="button"
                      class={groupedStyle === "bar" ? "is-active" : ""}
                      onClick={() => setGroupedStyle("bar")}
                    >
                      {t("benchmark.grouped.bar")}
                    </button>
                    <button
                      type="button"
                      class={groupedStyle === "box" ? "is-active" : ""}
                      onClick={() => setGroupedStyle("box")}
                    >
                      {t("benchmark.grouped.box")}
                    </button>
                  </div>
                </>
              )}

              {chartMode !== "grouped_comparison" && (
                <div class="prism-bench-scale-toggles">
                  {chartMode === "pareto_scatter" && (
                    <label class="prism-bench-check">
                      <input
                        type="checkbox"
                        checked={logX}
                        onChange={(e) => setLogX((e.target as HTMLInputElement).checked)}
                      />
                      <span>{t("benchmark.scale.logX")}</span>
                    </label>
                  )}
                  <label class="prism-bench-check">
                    <input
                      type="checkbox"
                      checked={logY}
                      onChange={(e) => setLogY((e.target as HTMLInputElement).checked)}
                    />
                    <span>{t("benchmark.scale.logY")}</span>
                  </label>
                </div>
              )}
            </div>

            {/* Filters */}
            <div class="prism-bench-control-group">
              <div class="prism-bench-group-head-row">
                <span class="prism-bench-group-label">{t("benchmark.section.filters")}</span>
                {hasActiveFilters && (
                  <button
                    type="button"
                    class="prism-bench-link-btn"
                    onClick={() => {
                      setSplitFilter("__all__");
                      setVenueFilter("__all__");
                      setTagFilter("__all__");
                      setYearMin("");
                      setYearMax("");
                      setSearchFilter("");
                      setFrontierOnly(false);
                    }}
                  >
                    {t("benchmark.filter.reset")}
                  </button>
                )}
              </div>

              <input
                type="text"
                class="prism-bench-input is-sm"
                placeholder={t("benchmark.filter.searchPlaceholder")}
                value={searchFilter}
                onInput={(e) => setSearchFilter((e.target as HTMLInputElement).value)}
              />

              {splitOptions.length > 0 && (
                <div class="prism-field">
                  <span class="prism-field-label">{t("benchmark.field.split")}</span>
                  <PrismSelect
                    value={splitFilter}
                    options={splitSelectOptions}
                    size="sm"
                    onChange={setSplitFilter}
                  />
                </div>
              )}

              {venueOptions.length > 0 && (
                <div class="prism-field">
                  <span class="prism-field-label">{t("benchmark.field.venue")}</span>
                  <PrismSelect
                    value={venueFilter}
                    options={venueSelectOptions}
                    size="sm"
                    onChange={setVenueFilter}
                  />
                </div>
              )}

              {tagOptions.length > 0 && (
                <div class="prism-field">
                  <span class="prism-field-label">{t("benchmark.field.tag")}</span>
                  <PrismSelect
                    value={tagFilter}
                    options={tagSelectOptions}
                    size="sm"
                    onChange={setTagFilter}
                  />
                </div>
              )}

              <div class="prism-bench-year-range">
                <div class="prism-field">
                  <span class="prism-field-label">{t("benchmark.filter.yearFrom")}</span>
                  <input
                    type="number"
                    class="prism-bench-input is-sm"
                    placeholder="2018"
                    value={yearMin}
                    onInput={(e) => setYearMin((e.target as HTMLInputElement).value)}
                  />
                </div>
                <div class="prism-field">
                  <span class="prism-field-label">{t("benchmark.filter.yearTo")}</span>
                  <input
                    type="number"
                    class="prism-bench-input is-sm"
                    placeholder="2026"
                    value={yearMax}
                    onInput={(e) => setYearMax((e.target as HTMLInputElement).value)}
                  />
                </div>
              </div>

              <div class="prism-bench-check-col">
                {chartMode !== "grouped_comparison" && (
                  <label class="prism-bench-check">
                    <input
                      type="checkbox"
                      checked={frontierOnly}
                      onChange={(e) => setFrontierOnly((e.target as HTMLInputElement).checked)}
                    />
                    <span>{t("benchmark.filter.frontierOnly")}</span>
                  </label>
                )}
                <label class="prism-bench-check">
                  <input
                    type="checkbox"
                    checked={showLabels}
                    onChange={(e) => setShowLabels((e.target as HTMLInputElement).checked)}
                  />
                  <span>{t("benchmark.filter.showLabels")}</span>
                </label>
                <label class="prism-bench-check">
                  <input
                    type="checkbox"
                    checked={showExcluded}
                    onChange={(e) => setShowExcluded((e.target as HTMLInputElement).checked)}
                  />
                  <span>{t("benchmark.filter.showExcluded")}</span>
                </label>
              </div>
            </div>

            {/* Comparability Warnings Card (FR-26.2) with 1-click split isolation */}
            {activeWarnings.length > 0 && (
              <div class="prism-bench-warnings-card">
                <div class="prism-bench-warnings-title">
                  {t("benchmark.warnings.title", { count: activeWarnings.length })}
                </div>
                <ul class="prism-bench-warnings-list">
                  {activeWarnings.map((w) => (
                    <li key={w.id} class={`is-${w.severity}`}>
                      {w.message}
                    </li>
                  ))}
                </ul>
                {activeMixedSplits.length > 1 && (
                  <div class="prism-bench-split-quick-row">
                    {activeMixedSplits.map((sp) => (
                      <button
                        type="button"
                        key={sp}
                        class="prism-bench-split-quick-chip"
                        onClick={() => setSplitFilter(sp)}
                      >
                        {t("benchmark.warnings.isolateSplit", { split: sp })}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </aside>

          {/* Right Main Interactive Stage */}
          <section class="prism-bench-stage">
            {dataset.points.length === 0 ? (
              <div class="prism-bench-zero-card">
                <BenchmarkIcon size={28} />
                <h3 class="prism-bench-zero-title">{t("benchmark.zero.title")}</h3>
                <p class="prism-bench-zero-desc">{t("benchmark.zero.desc")}</p>
                <button
                  type="button"
                  class="prism-bench-primary-btn is-lg"
                  onClick={() => {
                    if (dataset.sourcePapers.length > 0) {
                      setSourcePapers(dataset.sourcePapers);
                    }
                    setView("hub");
                  }}
                >
                  <SparklesIcon size={14} />
                  <span>{t("benchmark.zero.extractFromPdfCta")}</span>
                </button>
              </div>
            ) : (
              <>
            {/* KPI Summary Strip */}
            <div class="prism-bench-kpi-strip">
              <div class="prism-bench-kpi-card">
                <div class="prism-bench-kpi-label">{t("benchmark.kpi.points")}</div>
                <div class="prism-bench-kpi-value">{filteredPoints.length}</div>
                <div class="prism-bench-kpi-sub">
                  {uniquePapersCount} {t("benchmark.unit.papers")}
                </div>
              </div>
              <div class="prism-bench-kpi-card is-highlight">
                <div class="prism-bench-kpi-label">
                  {chartMode === "pareto_scatter"
                    ? t("benchmark.kpi.paretoCount")
                    : chartMode === "sota_timeline"
                      ? t("benchmark.kpi.sotaCount")
                      : t("benchmark.kpi.groupsCount")}
                </div>
                <div class="prism-bench-kpi-value is-accent">{frontierSummary.frontierCount}</div>
                <div class="prism-bench-kpi-sub">{selectedDatasetName}</div>
              </div>
              <div class="prism-bench-kpi-card is-wide">
                <div class="prism-bench-kpi-label">{t("benchmark.kpi.bestResult")}</div>
                <div class="prism-bench-kpi-value">
                  {frontierSummary.bestPoint
                    ? formatBenchmarkValue(
                        frontierSummary.bestPoint.value,
                        frontierSummary.bestPoint.unit,
                      )
                    : "—"}
                </div>
                <div class="prism-bench-kpi-sub">
                  {frontierSummary.bestPoint
                    ? `${frontierSummary.bestPoint.methodName}${frontierSummary.bestPoint.year ? ` (${frontierSummary.bestPoint.year})` : ""}`
                    : t("benchmark.kpi.noData")}
                </div>
              </div>
              <div class="prism-bench-kpi-card">
                <div class="prism-bench-kpi-label">
                  {chartMode === "sota_timeline" && frontierSummary.progressDelta !== undefined
                    ? t("benchmark.kpi.sotaGain")
                    : t("benchmark.kpi.comparability")}
                </div>
                <div
                  class={`prism-bench-kpi-value ${
                    chartMode === "sota_timeline" && frontierSummary.progressDelta !== undefined
                      ? "is-ok"
                      : activeWarnings.length > 0
                        ? "is-warn"
                        : "is-ok"
                  }`}
                >
                  {chartMode === "sota_timeline" && frontierSummary.progressDelta !== undefined
                    ? `${frontierSummary.progressDelta >= 0 ? "+" : ""}${formatBenchmarkValue(frontierSummary.progressDelta, metricUnit, true)}`
                    : activeWarnings.length === 0
                      ? t("benchmark.kpi.clean")
                      : `${activeWarnings.length}`}
                </div>
                <div class="prism-bench-kpi-sub">
                  {activeWarnings.length > 0
                    ? t("benchmark.kpi.warningsActive", { count: activeWarnings.length })
                    : t("benchmark.kpi.unitsHarmonized")}
                </div>
              </div>
            </div>

            {/* Interactive SVG Chart Card */}
            <div class="prism-bench-chart-card">
              <BenchmarkChartSvg
                chartMode={chartMode}
                groupedStyle={groupedStyle}
                groupBy={groupBy}
                points={filteredPoints}
                datasetName={selectedDatasetName}
                metricName={selectedMetricName}
                metricUnit={metricUnit}
                higherIsBetter={effectiveHigherIsBetter}
                secondaryAxisKey={selectedSecondaryKey}
                secondaryAxisLabel={secondaryAxisMeta.label}
                secondaryAxisUnit={secondaryAxisMeta.unit}
                secondaryHigherIsBetter={effectiveSecondaryHigher}
                logX={logX}
                logY={logY}
                frontierOnly={frontierOnly}
                showLabels={showLabels}
                selectedPointId={selectedPointId}
                onSelectPoint={(pt) => setSelectedPointId(pt.id)}
                onJumpToPdf={handleJumpToPdf}
              />
            </div>

            {/* Selected Point Provenance Verification Card (FR-26.2) */}
            {selectedPoint && (
              <div
                class={`prism-bench-inspector ${frontierSummary.frontierIds.has(selectedPoint.id) ? "is-frontier" : ""} ${selectedPoint.excluded ? "is-excluded" : ""}`}
              >
                <div class="prism-bench-inspector-head">
                  <div class="prism-bench-inspector-title-row">
                    <span class="prism-bench-inspector-method">{selectedPoint.methodName}</span>
                    {frontierSummary.frontierIds.has(selectedPoint.id) && (
                      <span
                        class={`prism-bench-badge ${chartMode === "pareto_scatter" ? "is-pareto" : "is-frontier"}`}
                      >
                        {chartMode === "pareto_scatter"
                          ? t("benchmark.badge.pareto")
                          : t("benchmark.badge.sota")}
                      </span>
                    )}
                    <span class={`prism-bench-conf-pill is-${selectedPoint.confidence}`}>
                      {t(`benchmark.confidence.${selectedPoint.confidence}`)}
                    </span>
                    {selectedPoint.excluded && (
                      <span class="prism-bench-badge is-excluded">
                        {t("benchmark.badge.excluded")}
                      </span>
                    )}
                  </div>
                  <div class="prism-bench-inspector-actions">
                    <button
                      type="button"
                      class="prism-bench-primary-btn"
                      onClick={() => handleJumpToPdf(selectedPoint)}
                    >
                      <ExternalWindowIcon size={12} />
                      <span>
                        {selectedPoint.pageNumber
                          ? t("benchmark.action.jumpPdfPage", { page: selectedPoint.pageNumber })
                          : t("benchmark.action.jumpPdf")}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="prism-bench-secondary-btn"
                      onClick={() =>
                        setEditingPoint((curr) =>
                          curr?.id === selectedPoint.id
                            ? null
                            : {
                                id: selectedPoint.id,
                                methodName: selectedPoint.methodName,
                                rawValue: selectedPoint.rawValue,
                                split: selectedPoint.split ?? "",
                                modelFamily: selectedPoint.modelFamily ?? "",
                              },
                        )
                      }
                    >
                      <EditIcon size={12} />
                      <span>{t("benchmark.action.editPoint")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-bench-secondary-btn"
                      onClick={() => handleToggleExcludePoint(selectedPoint.id)}
                    >
                      <EyeIcon size={12} />
                      <span>
                        {selectedPoint.excluded
                          ? t("benchmark.action.restorePoint")
                          : t("benchmark.action.excludePoint")}
                      </span>
                    </button>
                  </div>
                </div>

                {editingPoint?.id === selectedPoint.id && (
                  <>
                    <div class="prism-bench-edit-grid">
                      <div class="prism-field">
                        <span class="prism-field-label">{t("benchmark.edit.method")}</span>
                        <input
                          type="text"
                          class="prism-bench-input is-sm"
                          value={editingPoint.methodName}
                          onInput={(e) =>
                            setEditingPoint({
                              ...editingPoint,
                              methodName: (e.target as HTMLInputElement).value,
                            })
                          }
                        />
                      </div>
                      <div class="prism-field">
                        <span class="prism-field-label">{t("benchmark.edit.value")}</span>
                        <input
                          type="text"
                          class="prism-bench-input is-sm"
                          value={editingPoint.rawValue}
                          onInput={(e) =>
                            setEditingPoint({
                              ...editingPoint,
                              rawValue: (e.target as HTMLInputElement).value,
                            })
                          }
                        />
                      </div>
                      <div class="prism-field">
                        <span class="prism-field-label">{t("benchmark.field.split")}</span>
                        <input
                          type="text"
                          class="prism-bench-input is-sm"
                          value={editingPoint.split}
                          onInput={(e) =>
                            setEditingPoint({
                              ...editingPoint,
                              split: (e.target as HTMLInputElement).value,
                            })
                          }
                        />
                      </div>
                      <div class="prism-field">
                        <span class="prism-field-label">{t("benchmark.groupBy.family")}</span>
                        <input
                          type="text"
                          class="prism-bench-input is-sm"
                          value={editingPoint.modelFamily}
                          onInput={(e) =>
                            setEditingPoint({
                              ...editingPoint,
                              modelFamily: (e.target as HTMLInputElement).value,
                            })
                          }
                        />
                      </div>
                    </div>
                    <div class="prism-bench-edit-actions">
                      <button
                        type="button"
                        class="prism-bench-secondary-btn"
                        onClick={() => setEditingPoint(null)}
                      >
                        {t("common.cancel")}
                      </button>
                      <button
                        type="button"
                        class="prism-bench-primary-btn"
                        onClick={handleSavePointEdit}
                      >
                        {t("benchmark.edit.save")}
                      </button>
                    </div>
                  </>
                )}

                <div class="prism-bench-inspector-grid">
                  <div>
                    <div class="prism-bench-inspector-val">
                      {formatBenchmarkValue(selectedPoint.value, selectedPoint.unit)}
                      {selectedPoint.stdDev ? ` ± ${selectedPoint.stdDev}` : ""}
                      <span class="prism-bench-inspector-raw">
                        {" "}
                        · {t("benchmark.provenance.raw")}: {selectedPoint.rawValue}
                      </span>
                    </div>
                    <div class="prism-bench-inspector-paper">
                      <strong>{selectedPoint.paperTitle}</strong> — {selectedPoint.authorsSummary}
                      {selectedPoint.year ? ` (${selectedPoint.year})` : ""}
                      {selectedPoint.venue ? ` · ${selectedPoint.venue}` : ""}
                    </div>
                    <div class="prism-bench-inspector-tags">
                      <span class="prism-bench-meta-chip">{selectedPoint.dataset}</span>
                      {selectedPoint.split && (
                        <span class="prism-bench-meta-chip">
                          {t("benchmark.field.split")}: {selectedPoint.split}
                        </span>
                      )}
                      {selectedPoint.modelFamily && (
                        <span class="prism-bench-meta-chip">{selectedPoint.modelFamily}</span>
                      )}
                      {selectedPoint.tableLabel && (
                        <span class="prism-bench-meta-chip">{selectedPoint.tableLabel}</span>
                      )}
                      {Object.entries(selectedPoint.secondaryMetrics).map(([k, v]) => (
                        <span key={k} class="prism-bench-meta-chip is-sec">
                          {k}: {formatBenchmarkValue(v.value, v.unit, true)} ({v.rawValue})
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {selectedPoint.verbatimSnippet && (
                  <blockquote class="prism-bench-quote">
                    “{selectedPoint.verbatimSnippet}”
                  </blockquote>
                )}

                {(selectedPoint.unitAmbiguity || selectedPoint.splitWarning) && (
                  <div class="prism-bench-inspector-warn">
                    {[selectedPoint.unitAmbiguity, selectedPoint.splitWarning]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                )}
              </div>
            )}

            {/* Collapsible Provenance Data Table */}
            <div class="prism-bench-table-card">
              <button
                type="button"
                class="prism-bench-table-toggle"
                onClick={() => setTableOpen((o) => !o)}
              >
                <span class="prism-bench-table-toggle-left">
                  <TableIcon size={13} />
                  <span>
                    {t("benchmark.table.title", { count: sortedTablePoints.length })}
                  </span>
                </span>
                <ChevronDownIcon
                  size={13}
                  class={tableOpen ? "prism-bench-rot-180" : ""}
                />
              </button>

              {tableOpen && (
                <div class="prism-bench-table-scroll">
                  <table class="prism-bench-table">
                    <thead>
                      <tr>
                        <th>
                          <button
                            type="button"
                            class="prism-bench-th-btn"
                            onClick={() => {
                              if (sortKey === "method") setSortAsc((a) => !a);
                              else {
                                setSortKey("method");
                                setSortAsc(true);
                              }
                            }}
                          >
                            {t("benchmark.table.colMethod")}
                            {sortKey === "method" ? (sortAsc ? " ▲" : " ▼") : ""}
                          </button>
                        </th>
                        <th>
                          <button
                            type="button"
                            class="prism-bench-th-btn"
                            onClick={() => {
                              if (sortKey === "year") setSortAsc((a) => !a);
                              else {
                                setSortKey("year");
                                setSortAsc(false);
                              }
                            }}
                          >
                            {t("benchmark.table.colYear")}
                            {sortKey === "year" ? (sortAsc ? " ▲" : " ▼") : ""}
                          </button>
                        </th>
                        <th>
                          <button
                            type="button"
                            class="prism-bench-th-btn"
                            onClick={() => {
                              if (sortKey === "split") setSortAsc((a) => !a);
                              else {
                                setSortKey("split");
                                setSortAsc(true);
                              }
                            }}
                          >
                            {t("benchmark.table.colSplit")}
                            {sortKey === "split" ? (sortAsc ? " ▲" : " ▼") : ""}
                          </button>
                        </th>
                        <th>
                          <button
                            type="button"
                            class="prism-bench-th-btn"
                            onClick={() => {
                              if (sortKey === "value") setSortAsc((a) => !a);
                              else {
                                setSortKey("value");
                                setSortAsc(!effectiveHigherIsBetter);
                              }
                            }}
                          >
                            {selectedMetricName}
                            {sortKey === "value" ? (sortAsc ? " ▲" : " ▼") : ""}
                          </button>
                        </th>
                        {selectedSecondaryKey !== "year" && (
                          <th>{secondaryAxisMeta.label}</th>
                        )}
                        <th>
                          <button
                            type="button"
                            class="prism-bench-th-btn"
                            onClick={() => {
                              if (sortKey === "page") setSortAsc((a) => !a);
                              else {
                                setSortKey("page");
                                setSortAsc(true);
                              }
                            }}
                          >
                            {t("benchmark.table.colProvenance")}
                            {sortKey === "page" ? (sortAsc ? " ▲" : " ▼") : ""}
                          </button>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedTablePoints.map((pt) => {
                        const isFront = frontierSummary.frontierIds.has(pt.id);
                        const isSel = pt.id === selectedPointId;
                        const secVal =
                          selectedSecondaryKey !== "year"
                            ? pt.secondaryMetrics[selectedSecondaryKey]
                            : undefined;
                        return (
                          <tr
                            key={pt.id}
                            class={`${isSel ? "is-selected" : ""} ${pt.excluded ? "is-excluded" : ""}`}
                            onClick={() => setSelectedPointId(pt.id)}
                          >
                            <td>
                              <div class="prism-bench-td-method">
                                <span>{pt.methodName}</span>
                                {isFront && (
                                  <span
                                    class={`prism-bench-badge is-xs ${chartMode === "pareto_scatter" ? "is-pareto" : "is-frontier"}`}
                                  >
                                    {chartMode === "pareto_scatter" ? "Pareto" : "SOTA"}
                                  </span>
                                )}
                              </div>
                              <div class="prism-bench-td-paper">{pt.authorsSummary}</div>
                            </td>
                            <td>{pt.year ?? "—"}</td>
                            <td>{pt.split ?? "—"}</td>
                            <td class="prism-bench-td-num">
                              <strong>{formatBenchmarkValue(pt.value, pt.unit)}</strong>
                              {pt.stdDev ? ` ± ${pt.stdDev}` : ""}
                            </td>
                            {selectedSecondaryKey !== "year" && (
                              <td class="prism-bench-td-num">
                                {secVal
                                  ? formatBenchmarkValue(secVal.value, secVal.unit, true)
                                  : "—"}
                              </td>
                            )}
                            <td>
                              <button
                                type="button"
                                class="prism-bench-jump-chip"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleJumpToPdf(pt);
                                }}
                              >
                                {pt.tableLabel ? `${pt.tableLabel} · ` : ""}
                                {pt.pageNumber ? `p. ${pt.pageNumber}` : "PDF"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
              </>
            )}
          </section>
        </main>
      )}
    </div>
  );
}
