import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { buildMemoryDraftsFromExtractionMatrix } from "../core/collectionMemory";
import {
  buildCustomSelectionLabel,
  DEFAULT_EXTRACTION_COLUMNS,
  exportExtractionTableToMarkdown,
  EXTRACTION_COLUMN_PRESETS,
  filterExtractionHistorySummaries,
  filterExtractionPapers,
  filterExtractionTableRows,
  MAX_EXTRACTION_PAPERS,
  selectAllVisiblePapers,
  togglePaperSelection,
  type ExtractionColumnPresetId,
} from "../core/extraction";
import {
  createTranslator,
  formatRelativeTime,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type UiLocalePreference,
} from "../core/i18n";
import {
  clampFontSize,
  clampUiFontSize,
  formatCompactModelName,
  isLocalEndpointUrl,
} from "../core/providers/catalog";
import {
  collectActiveModelsForRouting,
  encodeTaskRouteValue,
  materializeSummaryWithModel,
  parseTaskRouteValue,
  resolveProviderForTask,
} from "../core/providers/routing";
import {
  BRIDGE_CHANNEL,
  type CitationAnchor,
  type ContradictionRadarMatrixHint,
  type ExtractionCatalogSnapshot,
  type ExtractionCell,
  type ExtractionColumn,
  type ExtractionExportFormat,
  type ExtractionHistorySummary,
  type ExtractionPaperItem,
  type ExtractionRow,
  type ExtractionTableState,
  type HostToUiMessage,
  type PrivacyBlockedEvent,
  type ProviderProfileSummary,
  type TaskRoutingConfig,
  type ThemeSnapshot,
  type UiToHostMessage,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import {
  BenchmarkIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CloseIcon,
  CompassGapIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  BookmarkIcon,
  ExternalWindowIcon,
  FileTextIcon,
  HistoryIcon,
  NoteIcon,
  PinIcon,
  PlusIcon,
  PresentationIcon,
  QuoteIcon,
  RadarIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SlidersIcon,
  SparklesIcon,
  StopIcon,
  TableIcon,
  TrashIcon,
  ZapIcon,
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
    // Ignore cross-compartment argument access failures
  }
  return null;
}

function getHostWindow(): Window | null {
  const parentWin = window.parent && window.parent !== window ? window.parent : null;
  const fromParentArgs = extractHostFromArgs(parentWin);
  if (fromParentArgs) {
    return fromParentArgs;
  }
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
    // Ignore cross-compartment opener access failures
  }
  const opener = window.opener as Window | null | undefined;
  if (opener && !opener.closed && opener !== window) {
    return opener;
  }
  const fromOwnArgs = extractHostFromArgs(window);
  if (fromOwnArgs) {
    return fromOwnArgs;
  }
  if (parentWin) {
    return parentWin;
  }
  return null;
}

const URL_PARAMS = new URLSearchParams(window.location.search);
const BRIDGE_TOKEN = URL_PARAMS.get("token") ?? undefined;
const IS_VIEWER_MODE = URL_PARAMS.get("slot") === "extractionViewer";

function postToHost(message: UiToHostMessage): boolean {
  try {
    const target = getHostWindow();
    if (target) {
      target.postMessage(
        {
          ...message,
          sourceKind: IS_VIEWER_MODE ? "extractionViewer" : "extraction",
          token: BRIDGE_TOKEN,
        },
        "*",
      );
      return true;
    }
  } catch {
    // Ignore postMessage failure in detached preview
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

function isNotReportedValue(raw: string): boolean {
  const norm = raw.trim().toLowerCase();
  return (
    norm === "not reported" ||
    norm === "n/a" ||
    norm === "na" ||
    norm === "none reported" ||
    norm === "not specified" ||
    norm === "—" ||
    norm === "-"
  );
}

function formatShortAuthor(authorsSummary: string): string {
  const trimmed = authorsSummary.trim();
  if (!trimmed) return "";
  const parts = trimmed.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length <= 1) return trimmed;
  return `${parts[0]} et al.`;
}

const MODEL_ROUTE_STORAGE_KEY = "prism.extraction.modelRoute";
const VIEWER_ZOOM_STORAGE_KEY = "prism.extraction.viewerZoom";

function clampViewerZoom(val: number): number {
  return Math.round(Math.max(0.85, Math.min(1.3, val)) * 100) / 100;
}

function readSavedViewerZoom(): number {
  try {
    const raw = Number(window.localStorage?.getItem(VIEWER_ZOOM_STORAGE_KEY));
    return Number.isFinite(raw) && raw > 0 ? clampViewerZoom(raw) : 1;
  } catch {
    return 1;
  }
}

function saveViewerZoom(zoom: number): void {
  try {
    window.localStorage?.setItem(VIEWER_ZOOM_STORAGE_KEY, String(clampViewerZoom(zoom)));
  } catch {
    // Ignore storage unavailability in restricted chrome:// contexts
  }
}

function readSavedModelRoute(): string {
  try {
    return window.localStorage?.getItem(MODEL_ROUTE_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveModelRoute(route: string): void {
  try {
    if (route) {
      window.localStorage?.setItem(MODEL_ROUTE_STORAGE_KEY, route);
    } else {
      window.localStorage?.removeItem(MODEL_ROUTE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability in restricted chrome:// contexts
  }
}

export function ExtractionApp(): JSX.Element {
  const [platform, setPlatform] = useState<"mac" | "win" | "linux">("mac");
  const [fontSize, setFontSize] = useState<number>(13);
  const [uiFontSize, setUiFontSize] = useState<number>(13);
  const [uiLocale, setUiLocale] = useState<UiLocalePreference>("auto");
  const [zoteroLocale, setZoteroLocale] = useState<string>("en-US");

  const [providers, setProviders] = useState<ProviderProfileSummary[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [taskRouting, setTaskRouting] = useState<TaskRoutingConfig>({});
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, string[]>>({});
  const [selectedModelRoute, setSelectedModelRoute] = useState<string>(() => readSavedModelRoute());

  const [catalog, setCatalog] = useState<ExtractionCatalogSnapshot | null>(null);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true);
  const [sidebarView, setSidebarView] = useState<"papers" | "history">("papers");
  const [scopeId, setScopeId] = useState<string>("all");
  const [paperQuery, setPaperQuery] = useState<string>("");
  const [pickerTab, setPickerTab] = useState<"all" | "selected">("all");
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [pickerCollapsed, setPickerCollapsed] = useState<boolean>(false);
  const [pickerWidth, setPickerWidth] = useState<number>(312);
  const [resizingPicker, setResizingPicker] = useState<boolean>(false);
  const [colWidths, setColWidths] = useState<Record<string, number>>({});
  const [resizingCol, setResizingCol] = useState<boolean>(false);

  const [historySummaries, setHistorySummaries] = useState<ExtractionHistorySummary[]>([]);
  const [historyQuery, setHistoryQuery] = useState<string>("");
  const [renamingHistoryId, setRenamingHistoryId] = useState<string | null>(null);
  const [renameHistoryDraft, setRenameHistoryDraft] = useState<string>("");
  const [showClearHistoryModal, setShowClearHistoryModal] = useState<boolean>(false);

  const [columns, setColumns] = useState<ExtractionColumn[]>(() =>
    DEFAULT_EXTRACTION_COLUMNS.map((c) => ({ ...c })),
  );
  const [showColumnModal, setShowColumnModal] = useState<boolean>(false);
  const [newColName, setNewColName] = useState<string>("");
  const [newColInstruction, setNewColInstruction] = useState<string>("");

  const [table, setTable] = useState<ExtractionTableState | null>(null);
  const [matrixFilterQuery, setMatrixFilterQuery] = useState<string>("");
  const [matrixViewMode, setMatrixViewMode] = useState<"rows" | "columns">("rows");
  const [showInlineQuotes, setShowInlineQuotes] = useState<boolean>(false);
  const [expandAllCells, setExpandAllCells] = useState<boolean>(IS_VIEWER_MODE);
  const [compactDensity, setCompactDensity] = useState<boolean>(false);
  const [viewerZoom, setViewerZoom] = useState<number>(() =>
    IS_VIEWER_MODE ? readSavedViewerZoom() : 1,
  );
  const [copiedCellKey, setCopiedCellKey] = useState<string | null>(null);
  const [inspectedCell, setInspectedCell] = useState<{
    row: ExtractionRow;
    col: ExtractionColumn;
    cell: ExtractionCell;
  } | null>(null);

  const [privacyBlocked, setPrivacyBlocked] = useState<PrivacyBlockedEvent | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);

  const paperSearchRef = useRef<HTMLInputElement>(null);
  const matrixFilterRef = useRef<HTMLInputElement>(null);
  const pendingViewerLoadIdRef = useRef<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const hasSeededSelectionRef = useRef<boolean>(false);
  const pendingPresetRef = useRef<{
    selectionMode?: "selected" | "active" | "keep";
    preselectedItemKeys?: string[];
  } | null>(null);
  const selectedKeysRef = useRef<string[]>(selectedKeys);
  selectedKeysRef.current = selectedKeys;
  const tableRef = useRef<ExtractionTableState | null>(table);
  tableRef.current = table;

  const resolvedLocale = useMemo(
    () => resolveUiLocale(uiLocale, zoteroLocale),
    [uiLocale, zoteroLocale],
  );
  const tr = useMemo(() => createTranslator(resolvedLocale), [resolvedLocale]);

  useEffect(() => {
    document.documentElement.style.setProperty("--prism-font-size", `${clampFontSize(fontSize)}px`);
  }, [fontSize]);

  useEffect(() => {
    const clamped = clampUiFontSize(uiFontSize);
    const root = document.documentElement;
    root.style.setProperty("--prism-ui-font-size", `${clamped}px`);
    root.style.setProperty("--prism-ui-scale", String(clamped / 13));
  }, [uiFontSize]);

  useEffect(() => {
    if (IS_VIEWER_MODE) {
      document.documentElement.style.setProperty("--ext-viewer-zoom", String(viewerZoom));
    }
  }, [viewerZoom]);

  useEffect(() => {
    if (IS_VIEWER_MODE) {
      const baseTitle = tr("extraction.viewerWindowTitle");
      const activeTitle = table?.sourceLabel || table?.title;
      document.title = activeTitle ? `${baseTitle} · ${activeTitle}` : baseTitle;
    } else {
      document.title = tr("extraction.windowTitle");
    }
  }, [tr, table?.sourceLabel, table?.title]);

  const showNotice = useCallback((ok: boolean, message: string) => {
    setNotice({ ok, message });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, 3600);
  }, []);

  const requestCatalog = useCallback(() => {
    setCatalogLoading(true);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getExtractionCatalog" });
  }, []);

  const applyCatalogSelectionPreset = useCallback(
    (
      nextCatalog: ExtractionCatalogSnapshot,
      preset: {
        selectionMode?: "selected" | "active" | "keep";
        preselectedItemKeys?: string[];
      } | null,
    ) => {
      const validKeys = new Set(nextCatalog.papers.map((p) => p.itemKey));
      if (preset?.preselectedItemKeys && preset.preselectedItemKeys.length > 0) {
        const filtered = preset.preselectedItemKeys
          .filter((k) => validKeys.has(k))
          .slice(0, MAX_EXTRACTION_PAPERS);
        if (filtered.length > 0) {
          setSelectedKeys(filtered);
          hasSeededSelectionRef.current = true;
          return;
        }
      }
      if (preset?.selectionMode === "selected" && nextCatalog.selectedItemKeys.length > 0) {
        setSelectedKeys(nextCatalog.selectedItemKeys.slice(0, MAX_EXTRACTION_PAPERS));
        hasSeededSelectionRef.current = true;
        return;
      }
      if (preset?.selectionMode === "active" && nextCatalog.activeItemKey && validKeys.has(nextCatalog.activeItemKey)) {
        setSelectedKeys([nextCatalog.activeItemKey]);
        hasSeededSelectionRef.current = true;
        return;
      }

      if (!hasSeededSelectionRef.current) {
        hasSeededSelectionRef.current = true;
        if (nextCatalog.selectedItemKeys.length >= 2) {
          setSelectedKeys(nextCatalog.selectedItemKeys.slice(0, MAX_EXTRACTION_PAPERS));
        } else if (tableRef.current && tableRef.current.rows.length > 0) {
          const fromTable = tableRef.current.rows
            .map((r) => r.itemKey)
            .filter((k) => validKeys.has(k))
            .slice(0, MAX_EXTRACTION_PAPERS);
          if (fromTable.length > 0) {
            setSelectedKeys(fromTable);
          }
        } else if (nextCatalog.selectedItemKeys.length === 1) {
          setSelectedKeys(nextCatalog.selectedItemKeys);
        } else if (nextCatalog.activeItemKey && validKeys.has(nextCatalog.activeItemKey)) {
          setSelectedKeys([nextCatalog.activeItemKey]);
        }
        return;
      }

      // Prune deleted items from current selection
      setSelectedKeys((prev) => prev.filter((k) => validKeys.has(k)));
    },
    [],
  );

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostToUiMessage | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) {
        return;
      }

      switch (data.type) {
        case "host:init": {
          applyThemeSnapshot(data.theme);
          setPlatform(data.platform);
          setFontSize(clampFontSize(data.fontSize));
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          if (data.uiLocale) {
            setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          }
          if (data.zoteroLocale) {
            setZoteroLocale(data.zoteroLocale);
          }
          setProviders(data.providers);
          setActiveProviderId(data.activeProviderId);
          if (data.taskRouting) setTaskRouting(data.taskRouting);
          if (data.modelsByProvider) setModelsByProvider(data.modelsByProvider);
          break;
        }
        case "host:providersUpdated": {
          setFontSize(clampFontSize(data.fontSize));
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          if (data.uiLocale) {
            setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          }
          if (data.zoteroLocale) {
            setZoteroLocale(data.zoteroLocale);
          }
          setProviders(data.providers);
          setActiveProviderId(data.activeProviderId);
          if (data.taskRouting) setTaskRouting(data.taskRouting);
          if (data.modelsByProvider) setModelsByProvider(data.modelsByProvider);
          break;
        }
        case "host:themeUpdated": {
          applyThemeSnapshot(data.theme);
          break;
        }
        case "host:openExtractionPreset": {
          pendingPresetRef.current = {
            selectionMode: data.selectionMode,
            preselectedItemKeys: data.preselectedItemKeys,
          };
          break;
        }
        case "host:extractionViewerInit": {
          pendingViewerLoadIdRef.current = null;
          setPrivacyBlocked(null);
          setInspectedCell(null);
          setColWidths({});
          setHistorySummaries(data.summaries);
          setTable(data.table);
          if (data.viewMode) {
            setMatrixViewMode(data.viewMode);
          }
          if (typeof data.showInlineQuotes === "boolean") {
            setShowInlineQuotes(data.showInlineQuotes);
          }
          if (typeof data.expandAllCells === "boolean") {
            setExpandAllCells(data.expandAllCells);
          } else {
            setExpandAllCells(true);
          }
          if (typeof data.compactDensity === "boolean") {
            setCompactDensity(data.compactDensity);
          }
          if (typeof data.filterQuery === "string") {
            setMatrixFilterQuery(data.filterQuery);
          }
          break;
        }
        case "host:extractionCatalog": {
          setCatalog(data.catalog);
          setCatalogLoading(false);
          const preset = pendingPresetRef.current;
          pendingPresetRef.current = null;
          applyCatalogSelectionPreset(data.catalog, preset);
          break;
        }
        case "host:extractionUpdated": {
          const nextTable = data.table;
          if (IS_VIEWER_MODE) {
            const current = tableRef.current;
            const expectedId = pendingViewerLoadIdRef.current;
            const shouldAdopt =
              !current || current.id === nextTable.id || expectedId === nextTable.id;
            if (expectedId === nextTable.id) {
              pendingViewerLoadIdRef.current = null;
            }
            if (!shouldAdopt) {
              break;
            }
          }
          setTable(nextTable);
          setInspectedCell((curr) => {
            if (!curr) return null;
            const updatedRow = nextTable.rows.find((r) => r.itemKey === curr.row.itemKey);
            const updatedCol = nextTable.columns.find((c) => c.id === curr.col.id);
            const updatedCell =
              updatedRow && updatedCol ? updatedRow.cells[updatedCol.id] : undefined;
            if (updatedRow && updatedCol && updatedCell) {
              return { row: updatedRow, col: updatedCol, cell: updatedCell };
            }
            return null;
          });
          break;
        }
        case "host:extractionHistory": {
          setHistorySummaries(data.summaries);
          setTable((prev) => {
            if (!prev || prev.running) return prev;
            return data.summaries.some((s) => s.id === prev.id) ? prev : null;
          });
          break;
        }
        case "host:extractionExportResult": {
          if (data.message !== "Export cancelled.") {
            showNotice(data.ok, data.message);
          }
          break;
        }
        case "host:saveImageNoteResult": {
          showNotice(data.ok, data.message);
          break;
        }
        case "host:collectionMemoryActionResult": {
          if (data.action === "save") {
            showNotice(
              data.ok,
              data.ok
                ? tr("memory.savedToCollectionToast", {
                    count: data.savedCount ?? 1,
                    name: data.collectionName ?? "",
                  })
                : data.message || tr("memory.saveFailedToast"),
            );
          }
          break;
        }
        case "host:privacyBlocked": {
          if (data.blocked.operation === "extraction") {
            setPrivacyBlocked(data.blocked);
          }
          break;
        }
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:ready" });
    if (!IS_VIEWER_MODE) {
      postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getExtractionCatalog" });
    }
    return () => {
      window.removeEventListener("message", onMessage);
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, [applyCatalogSelectionPreset, showNotice]);

  // Keyboard shortcuts: Cmd/Ctrl+W closes window; Cmd/Ctrl+F focuses filter/search; Viewer zoom; Escape dismisses drawers/modals
  useEffect(() => {
    const isMac = platform === "mac";
    const onKeyDown = (event: KeyboardEvent) => {
      const accel = isMac ? event.metaKey : event.ctrlKey;
      if (accel && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "w") {
        event.preventDefault();
        postToHost({ channel: BRIDGE_CHANNEL, type: "ui:closeSidebar" });
        return;
      }
      if (IS_VIEWER_MODE && accel && !event.altKey) {
        if (event.key === "=" || event.key === "+") {
          event.preventDefault();
          setViewerZoom((prev) => {
            const next = clampViewerZoom(prev + 0.05);
            saveViewerZoom(next);
            return next;
          });
          return;
        }
        if (event.key === "-") {
          event.preventDefault();
          setViewerZoom((prev) => {
            const next = clampViewerZoom(prev - 0.05);
            saveViewerZoom(next);
            return next;
          });
          return;
        }
        if (event.key === "0") {
          event.preventDefault();
          setViewerZoom(1);
          saveViewerZoom(1);
          return;
        }
      }
      if (accel && event.key.toLowerCase() === "f") {
        event.preventDefault();
        if (IS_VIEWER_MODE || (pickerCollapsed && tableRef.current && tableRef.current.rows.length > 0)) {
          matrixFilterRef.current?.focus();
          matrixFilterRef.current?.select();
          return;
        }
        setPickerCollapsed(false);
        setTimeout(() => {
          paperSearchRef.current?.focus();
          paperSearchRef.current?.select();
        }, 20);
        return;
      }
      if (event.key === "Escape") {
        if (document.querySelector(".prism-select-menu")) {
          return;
        }
        if (inspectedCell) {
          event.preventDefault();
          setInspectedCell(null);
          return;
        }
        if (renamingHistoryId) {
          event.preventDefault();
          setRenamingHistoryId(null);
          return;
        }
        if (showClearHistoryModal) {
          event.preventDefault();
          setShowClearHistoryModal(false);
          return;
        }
        if (showColumnModal) {
          event.preventDefault();
          setShowColumnModal(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [platform, pickerCollapsed, showColumnModal, showClearHistoryModal, renamingHistoryId, inspectedCell]);

  const handleSelectModelRoute = useCallback((nextRoute: string) => {
    setSelectedModelRoute(nextRoute);
    saveModelRoute(nextRoute);
  }, []);

  const autoResolvedProvider = useMemo(() => {
    const resolved = resolveProviderForTask(
      "fast",
      providers,
      activeProviderId,
      taskRouting,
      modelsByProvider,
    );
    return resolved.profile ?? providers.find((p) => p.id === activeProviderId) ?? null;
  }, [providers, activeProviderId, taskRouting, modelsByProvider]);

  const effectiveProvider = useMemo(() => {
    if (selectedModelRoute) {
      const parsed = parseTaskRouteValue(selectedModelRoute);
      if (parsed) {
        const base = providers.find((p) => p.id === parsed.profileId);
        if (base) {
          return materializeSummaryWithModel(base, parsed.model);
        }
      }
    }
    return autoResolvedProvider;
  }, [selectedModelRoute, providers, autoResolvedProvider]);

  const localProviders = useMemo(
    () => providers.filter((p) => isLocalEndpointUrl(p.baseUrl)),
    [providers],
  );

  // Normalize saved route if a provider was removed
  const normalizedSelectedModelRoute = useMemo(() => {
    if (!selectedModelRoute) return "";
    const parsed = parseTaskRouteValue(selectedModelRoute);
    if (!parsed) return "";
    const base = providers.find((p) => p.id === parsed.profileId);
    if (!base) return "";
    return encodeTaskRouteValue(base.id, parsed.model || base.model);
  }, [selectedModelRoute, providers]);

  const providerSelectOptions = useMemo<PrismSelectOption[]>(() => {
    const autoLabel = autoResolvedProvider
      ? `${tr("extraction.autoModel")} · ${formatCompactModelName(autoResolvedProvider.model)}`
      : tr("extraction.autoModel");

    const activeModels = collectActiveModelsForRouting(
      "fast",
      providers,
      modelsByProvider,
      normalizedSelectedModelRoute,
    );

    // Group active models cleanly by provider (usable keys first, then providers with recommended fast models)
    const groupedByProvider = new Map<
      string,
      {
        providerName: string;
        hasUsableKey: boolean;
        hasRecommended: boolean;
        items: typeof activeModels;
      }
    >();
    for (const item of activeModels) {
      const existing = groupedByProvider.get(item.profileId);
      if (existing) {
        existing.items.push(item);
        if (item.recommendedForRole) existing.hasRecommended = true;
      } else {
        groupedByProvider.set(item.profileId, {
          providerName: item.providerName,
          hasUsableKey: item.hasApiKey || !item.apiKeyRequired,
          hasRecommended: item.recommendedForRole,
          items: [item],
        });
      }
    }

    const orderedModels = Array.from(groupedByProvider.values())
      .sort((a, b) => {
        const keyDiff = Number(b.hasUsableKey) - Number(a.hasUsableKey);
        if (keyDiff !== 0) return keyDiff;
        return Number(b.hasRecommended) - Number(a.hasRecommended);
      })
      .flatMap((g) => g.items);

    const modelOpts: PrismSelectOption[] = orderedModels.map((m) => {
      const compact = formatCompactModelName(m.model);
      const hasUsableKey = m.hasApiKey || !m.apiKeyRequired;
      const isLocal = isLocalEndpointUrl(m.baseUrl);
      const badge = !hasUsableKey
        ? tr("extraction.modelBadgeNoKey")
        : isLocal
          ? tr("extraction.modelBadgeLocal")
          : m.recommendedForRole
            ? tr("extraction.modelBadgeFast")
            : undefined;
      return {
        value: m.value,
        label: compact,
        triggerLabel: `${m.providerName} · ${compact}`,
        triggerBadge: "",
        description: compact !== m.model ? m.model : undefined,
        badge,
        group: m.providerName,
        searchText: `${m.providerName} ${m.model} ${compact}`,
        disabled: !hasUsableKey,
      };
    });

    return [
      {
        value: "",
        label: autoLabel,
        triggerLabel: autoLabel,
        triggerBadge: "",
        badge: autoResolvedProvider?.name,
        description: tr("extraction.modelAutoDesc"),
        searchText: `auto default fast ${autoResolvedProvider?.name ?? ""} ${autoResolvedProvider?.model ?? ""}`,
      },
      ...modelOpts,
    ];
  }, [providers, modelsByProvider, normalizedSelectedModelRoute, autoResolvedProvider, tr]);

  const papers = useMemo(() => catalog?.papers ?? [], [catalog]);
  const paperByKey = useMemo(() => {
    const map = new Map<string, ExtractionPaperItem>();
    for (const p of papers) {
      map.set(p.itemKey, p);
    }
    return map;
  }, [papers]);

  const selectedKeySet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  const selectedPapers = useMemo(
    () =>
      selectedKeys
        .map((k) => paperByKey.get(k))
        .filter((p): p is ExtractionPaperItem => Boolean(p)),
    [selectedKeys, paperByKey],
  );

  const scopeOptions = useMemo<PrismSelectOption[]>(() => {
    const opts: PrismSelectOption[] = [
      {
        value: "all",
        label: tr("extraction.scopeAllLibrary", { count: catalog?.totalLibraryCount ?? papers.length }),
      },
    ];
    if (catalog && catalog.selectedItemKeys.length > 0) {
      opts.push({
        value: "selected",
        label: tr("extraction.scopeZoteroSelected", { count: catalog.selectedItemKeys.length }),
      });
    }
    if (catalog?.activeItemKey) {
      const act = paperByKey.get(catalog.activeItemKey);
      if (act) {
        const shortTitle = act.title.length > 36 ? `${act.title.slice(0, 35).trimEnd()}…` : act.title;
        opts.push({
          value: "active",
          label: tr("extraction.scopeActivePaper", { title: shortTitle }),
        });
      }
    }
    for (const src of catalog?.sources ?? []) {
      if (src.kind === "collection") {
        opts.push({
          value: src.id,
          label: src.label,
        });
      }
    }
    return opts;
  }, [catalog, papers.length, paperByKey, tr]);

  const visiblePapers = useMemo(
    () =>
      filterExtractionPapers(papers, {
        scopeId,
        query: paperQuery,
        selectedOnly: pickerTab === "selected",
        selectedKeys: selectedKeySet,
      }),
    [papers, scopeId, paperQuery, pickerTab, selectedKeySet],
  );

  const isRunning = Boolean(table?.running);
  const filteredRows = useMemo(
    () => (table ? filterExtractionTableRows(table.rows, table.columns, matrixFilterQuery) : []),
    [table, matrixFilterQuery],
  );
  const filteredHistory = useMemo(
    () => filterExtractionHistorySummaries(historySummaries, historyQuery),
    [historySummaries, historyQuery],
  );

  const handleLoadHistoryEntry = useCallback(
    (id: string) => {
      if (isRunning) return;
      setPrivacyBlocked(null);
      setMatrixFilterQuery("");
      setInspectedCell(null);
      postToHost({ channel: BRIDGE_CHANNEL, type: "ui:loadExtractionHistory", id });
    },
    [isRunning],
  );

  const handleStartRenameHistory = useCallback((entry: ExtractionHistorySummary) => {
    setRenamingHistoryId(entry.id);
    setRenameHistoryDraft(entry.sourceLabel || entry.title);
  }, []);

  const handleCommitRenameHistory = useCallback(() => {
    if (!renamingHistoryId) return;
    const trimmed = renameHistoryDraft.trim();
    const targetId = renamingHistoryId;
    setRenamingHistoryId(null);
    if (!trimmed) return;
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:renameExtractionHistory",
      id: targetId,
      title: trimmed,
    });
  }, [renamingHistoryId, renameHistoryDraft]);

  const handleTogglePinHistory = useCallback((id: string) => {
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:togglePinExtractionHistory", id });
  }, []);

  const handleDeleteHistoryEntry = useCallback((id: string) => {
    if (renamingHistoryId === id) {
      setRenamingHistoryId(null);
    }
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:deleteExtractionHistory", id });
  }, [renamingHistoryId]);

  const handleConfirmClearHistory = useCallback(() => {
    setShowClearHistoryModal(false);
    setRenamingHistoryId(null);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:clearExtractionHistory" });
    showNotice(true, tr("extraction.historyClearedNotice"));
  }, [showNotice, tr]);

  const handleNewComparison = useCallback(() => {
    if (isRunning) return;
    setTable(null);
    setPrivacyBlocked(null);
    setMatrixFilterQuery("");
    setPickerCollapsed(false);
    setSidebarView("papers");
  }, [isRunning]);

  const handleReuseTableSetup = useCallback(() => {
    if (!table || isRunning) return;
    const validKeys = new Set(papers.map((p) => p.itemKey));
    const restoredKeys = table.rows
      .map((r) => r.itemKey)
      .filter((k) => validKeys.has(k))
      .slice(0, MAX_EXTRACTION_PAPERS);
    if (restoredKeys.length > 0) {
      setSelectedKeys(restoredKeys);
    }
    if (table.columns.length > 0) {
      setColumns(table.columns.map((c) => ({ ...c })));
    }
    setPickerCollapsed(false);
    setSidebarView("papers");
    setPickerTab("selected");
    showNotice(
      true,
      tr("extraction.reuseSetupNotice", {
        papers: restoredKeys.length,
        cols: table.columns.length,
      }),
    );
  }, [table, isRunning, papers, showNotice, tr]);

  const citedCellCount = useMemo(() => {
    if (!table) return 0;
    let count = 0;
    for (const row of table.rows) {
      for (const col of table.columns) {
        if (row.cells[col.id]?.pageNumber) count += 1;
      }
    }
    return count;
  }, [table]);

  const handleTogglePaper = useCallback(
    (itemKey: string) => {
      if (isRunning) return;
      const res = togglePaperSelection(selectedKeysRef.current, itemKey, MAX_EXTRACTION_PAPERS);
      if (res.capped) {
        showNotice(false, tr("extraction.maxPapersNotice", { max: MAX_EXTRACTION_PAPERS }));
        return;
      }
      setSelectedKeys(res.next);
    },
    [isRunning, showNotice, tr],
  );

  const handleSelectVisible = useCallback(() => {
    if (isRunning) return;
    const res = selectAllVisiblePapers(
      selectedKeysRef.current,
      visiblePapers.map((p) => p.itemKey),
      MAX_EXTRACTION_PAPERS,
    );
    setSelectedKeys(res.next);
    if (res.capped) {
      showNotice(false, tr("extraction.maxPapersNotice", { max: MAX_EXTRACTION_PAPERS }));
    }
  }, [isRunning, visiblePapers, showNotice, tr]);

  const handleImportZoteroSelection = useCallback(() => {
    if (isRunning || !catalog || catalog.selectedItemKeys.length === 0) return;
    const res = selectAllVisiblePapers(
      selectedKeysRef.current,
      catalog.selectedItemKeys,
      MAX_EXTRACTION_PAPERS,
    );
    setSelectedKeys(res.next);
    if (res.addedCount > 0) {
      showNotice(true, tr("extraction.importedSelectionNotice", { count: res.addedCount }));
    }
  }, [isRunning, catalog, showNotice, tr]);

  const handleClearSelection = useCallback(() => {
    if (isRunning) return;
    setSelectedKeys([]);
    if (pickerTab === "selected") {
      setPickerTab("all");
    }
  }, [isRunning, pickerTab]);

  const handleAddColumn = useCallback(() => {
    const name = newColName.trim();
    if (!name || columns.length >= 12) return;
    const baseId =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 24) || `col_${createUuid().slice(0, 6)}`;
    setColumns((prev) => [
      ...prev,
      {
        id: prev.some((c) => c.id === baseId) ? `${baseId}_${prev.length + 1}` : baseId,
        name,
        instruction: newColInstruction.trim() || `Extract ${name} from the paper.`,
      },
    ]);
    setNewColName("");
    setNewColInstruction("");
  }, [newColName, newColInstruction, columns.length]);

  const handleMoveColumn = useCallback((index: number, delta: -1 | 1) => {
    setColumns((prev) => {
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
  }, []);

  const handleApplyPreset = useCallback((presetId: ExtractionColumnPresetId) => {
    setColumns(EXTRACTION_COLUMN_PRESETS[presetId].map((c) => ({ ...c })));
  }, []);

  const activePresetId = useMemo<ExtractionColumnPresetId | null>(() => {
    const presetIds: ExtractionColumnPresetId[] = ["ml", "empirical", "survey"];
    for (const id of presetIds) {
      const presetCols = EXTRACTION_COLUMN_PRESETS[id];
      if (
        presetCols.length === columns.length &&
        presetCols.every((pc, idx) => pc.name === columns[idx]?.name)
      ) {
        return id;
      }
    }
    return null;
  }, [columns]);

  const handleStartResizePicker = useCallback(
    (event: MouseEvent) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = pickerWidth;
      setResizingPicker(true);

      const onMove = (moveEvent: MouseEvent) => {
        const next = Math.max(240, Math.min(460, startWidth + (moveEvent.clientX - startX)));
        setPickerWidth(next);
      };

      const onUp = () => {
        setResizingPicker(false);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [pickerWidth],
  );

  const handleStartResizeColumn = useCallback((colKey: string, event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const thEl = (event.currentTarget as HTMLElement | null)?.parentElement;
    const startX = event.clientX;
    const startWidth = thEl ? thEl.getBoundingClientRect().width : 240;
    setResizingCol(true);

    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.round(
        Math.max(150, Math.min(560, startWidth + (moveEvent.clientX - startX))),
      );
      setColWidths((prev) => ({ ...prev, [colKey]: next }));
    };

    const onUp = () => {
      setResizingCol(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, []);

  const handleRunExtraction = useCallback(
    (routeOverride?: string) => {
      if (selectedKeys.length === 0 || columns.length === 0) return;
      setPrivacyBlocked(null);
      setInspectedCell(null);
      if ((window.innerWidth || 1280) < 1360) {
        setPickerCollapsed(true);
      }
      const effectiveRoute = (routeOverride ?? normalizedSelectedModelRoute).trim();
      const parsedRoute = parseTaskRouteValue(effectiveRoute);
      const label = buildCustomSelectionLabel(selectedPapers.map((p) => p.title));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runExtraction",
        targetKind: "items",
        itemKeys: selectedKeys,
        sourceLabel: label,
        columns,
        modelRoute: effectiveRoute || undefined,
        providerId: parsedRoute?.profileId,
      });
    },
    [selectedKeys, selectedPapers, columns, normalizedSelectedModelRoute],
  );

  const handleReextractCurrentTable = useCallback(() => {
    if (!table || table.rows.length === 0 || isRunning) return;
    setPrivacyBlocked(null);
    setInspectedCell(null);
    const effectiveRoute = normalizedSelectedModelRoute.trim();
    const parsedRoute = parseTaskRouteValue(effectiveRoute);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:runExtraction",
      targetKind: "items",
      itemKeys: table.rows.map((r) => r.itemKey),
      sourceLabel: table.sourceLabel || table.title,
      columns: table.columns,
      modelRoute: effectiveRoute || undefined,
      providerId: parsedRoute?.profileId,
    });
  }, [table, isRunning, normalizedSelectedModelRoute]);

  const handleRetryRow = useCallback(
    (itemKey: string) => {
      if (!table || isRunning) return;
      setPrivacyBlocked(null);
      const effectiveRoute = normalizedSelectedModelRoute.trim();
      const parsedRoute = parseTaskRouteValue(effectiveRoute);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:retryExtractionRow",
        tableId: table.id,
        itemKey,
        modelRoute: effectiveRoute || undefined,
        providerId: parsedRoute?.profileId,
      });
    },
    [table, isRunning, normalizedSelectedModelRoute],
  );

  const handleCancelExtraction = useCallback(() => {
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:cancelExtraction" });
  }, []);

  const handleExport = useCallback((format: ExtractionExportFormat) => {
    if (!table) return;
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:exportExtractionTable",
      table,
      format,
    });
  }, [table]);

  const handleSaveAsZoteroNote = useCallback(() => {
    if (!table) return;
    const { markdown, citations } = exportExtractionTableToMarkdown(table);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:saveReplyAsNote",
      title: table.title,
      markdown,
      standalone: true,
      citations,
    });
  }, [table]);

  const handleDetectContradictions = useCallback(() => {
    const keys =
      table && table.rows.length >= 2
        ? table.rows.map((r) => r.itemKey).filter(Boolean).slice(0, 30)
        : selectedKeys.slice(0, 30);
    if (keys.length < 2) {
      showNotice(false, tr("radar.needAtLeastTwoPapers"));
      return;
    }
    const matrixHints: ContradictionRadarMatrixHint[] | undefined =
      table && table.rows.length >= 2
        ? table.rows.slice(0, 30).map((row) => ({
            itemKey: row.itemKey,
            paperTitle: row.paperTitle,
            cells: table.columns
              .map((col) => {
                const cell = row.cells[col.id];
                if (!cell?.value?.trim() || cell.value.trim() === "—") return null;
                return {
                  columnName: col.name,
                  value: cell.value.trim(),
                  pageNumber: cell.pageNumber,
                  quoteSnippet: cell.quoteSnippet,
                };
              })
              .filter((c): c is NonNullable<typeof c> => Boolean(c)),
          }))
        : undefined;

    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:launchContradictionRadarFromExtraction",
      itemKeys: keys,
      sourceLabel: table?.title || `${keys.length} selected papers`,
      matrixHints,
    });
    showNotice(true, tr("radar.launchedFromMatrixNotice", { count: keys.length }));
  }, [table, selectedKeys, showNotice, tr]);

  const handleFindResearchGaps = useCallback(() => {
    const keys =
      table && table.rows.length >= 2
        ? table.rows.map((r) => r.itemKey).filter(Boolean).slice(0, 30)
        : selectedKeys.slice(0, 30);
    if (keys.length < 2) {
      showNotice(false, tr("researchGaps.needAtLeastTwoPapers"));
      return;
    }
    const matrixHints: ContradictionRadarMatrixHint[] | undefined =
      table && table.rows.length >= 2
        ? table.rows.slice(0, 30).map((row) => ({
            itemKey: row.itemKey,
            paperTitle: row.paperTitle,
            cells: table.columns
              .map((col) => {
                const cell = row.cells[col.id];
                if (!cell?.value?.trim() || cell.value.trim() === "—") return null;
                return {
                  columnName: col.name,
                  value: cell.value.trim(),
                  pageNumber: cell.pageNumber,
                  quoteSnippet: cell.quoteSnippet,
                };
              })
              .filter((c): c is NonNullable<typeof c> => Boolean(c)),
          }))
        : undefined;

    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:launchResearchGapsFromWindow",
      itemKeys: keys,
      sourceLabel: table?.title || `${keys.length} selected papers`,
      matrixHints,
    });
    showNotice(true, tr("researchGaps.launchedFromMatrixNotice", { count: keys.length }));
  }, [table, selectedKeys, showNotice, tr]);

  const handleSaveMatrixToMemory = useCallback(() => {
    if (!table || table.rows.length === 0) return;
    const matchedCol = (catalog?.sources ?? []).find(
      (s) => s.kind === "collection" && s.id === scopeId,
    );
    const targetColKey = matchedCol?.key || "";
    const targetColName = matchedCol?.label || "";
    const drafts = buildMemoryDraftsFromExtractionMatrix({
      templateName: table.title || "Extraction Matrix",
      columns: table.columns.map((c) => ({ id: c.id, label: c.name })),
      rows: table.rows
        .filter((r) => r.status === "done")
        .map((r) => {
          const values: Record<string, string> = {};
          for (const col of table.columns) {
            const val = r.cells[col.id]?.value;
            if (val) values[col.id] = val;
          }
          return {
            itemKey: r.itemKey,
            title: r.paperTitle,
            authorsSummary: r.authorsSummary,
            year: r.year,
            values,
          };
        }),
    });
    if (drafts.length === 0) {
      showNotice(false, tr("memory.saveFailedToast"));
      return;
    }
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:upsertCollectionMemoryItems",
      collectionKey: targetColKey,
      collectionName: targetColName || undefined,
      items: drafts,
    });
  }, [table, catalog, scopeId, showNotice, tr]);

  const handleCreateSlidesFromMatrix = useCallback(() => {
    const keys =
      table && table.rows.length > 0
        ? table.rows.map((r) => r.itemKey).filter(Boolean).slice(0, 5)
        : selectedKeys.slice(0, 5);
    if (keys.length === 0) {
      showNotice(false, tr("slides.needAtLeastOnePaper"));
      return;
    }
    const seedLines: string[] = [];
    if (table && table.rows.length > 0) {
      seedLines.push(`Extraction Matrix: ${table.title}`);
      for (const row of table.rows.slice(0, 5)) {
        const summaries = table.columns
          .slice(0, 5)
          .map((col) => {
            const val = row.cells[col.id]?.value?.trim();
            return val && val !== "—" ? `${col.name}: ${val}` : "";
          })
          .filter(Boolean);
        if (summaries.length > 0) {
          seedLines.push(`- ${row.paperTitle}: ${summaries.join("; ")}`);
        }
      }
    }
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:openSlidesWindow",
      itemKeys: keys,
      seedContextSummary: seedLines.length > 0 ? seedLines.join("\n") : undefined,
    });
    showNotice(true, tr("slides.launchedFromMatrixNotice", { count: keys.length }));
  }, [table, selectedKeys, showNotice, tr]);

  const handlePlotBenchmarkFromMatrix = useCallback(() => {
    const keys =
      table && table.rows.length > 0
        ? table.rows.map((r) => r.itemKey).filter(Boolean).slice(0, 40)
        : selectedKeys.slice(0, 40);
    if (keys.length === 0) {
      showNotice(false, tr("benchmark.needAtLeastOnePaper"));
      return;
    }
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:openBenchmarkWindow",
      itemKeys: keys,
      sourceLabel: table?.title || `${keys.length} selected papers`,
      matrixSnapshot: table && table.rows.length > 0 ? table : undefined,
    });
    showNotice(true, tr("benchmark.launchedFromMatrixNotice", { count: keys.length }));
  }, [table, selectedKeys, showNotice, tr]);

  const handleJumpToCitation = useCallback((citation: CitationAnchor) => {
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:jumpToCitation", citation });
  }, []);

  const handleOpenPaperInZotero = useCallback((itemKey: string, attachmentKey?: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:openZoteroPaper",
      itemKey,
      attachmentKey,
    });
  }, []);

  const handleCopyCell = useCallback((cellKey: string, text: string) => {
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:copyText", text });
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedCellKey(cellKey);
    window.setTimeout(() => {
      setCopiedCellKey((curr) => (curr === cellKey ? null : curr));
    }, 1300);
  }, []);

  const handleOpenLargeViewer = useCallback(
    (overrideTableId?: string) => {
      const useCurrentTable = !overrideTableId || (table && table.id === overrideTableId);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openExtractionViewerWindow",
        table: useCurrentTable && table ? table : undefined,
        tableId: overrideTableId ?? table?.id,
        viewMode: matrixViewMode,
        showInlineQuotes,
        expandAllCells: true,
        compactDensity,
        filterQuery: overrideTableId ? "" : matrixFilterQuery,
      });
    },
    [table, matrixViewMode, showInlineQuotes, compactDensity, matrixFilterQuery],
  );

  const handleOpenStudioWindow = useCallback(() => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:openExtractionWindow",
      selectionMode: "keep",
    });
  }, []);

  const handleSwitchViewerMatrix = useCallback((id: string) => {
    if (!id || id === tableRef.current?.id) return;
    pendingViewerLoadIdRef.current = id;
    setPrivacyBlocked(null);
    setMatrixFilterQuery("");
    setInspectedCell(null);
    setColWidths({});
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:loadExtractionHistory", id });
  }, []);

  const handleAdjustViewerZoom = useCallback((delta: number) => {
    setViewerZoom((prev) => {
      const next = clampViewerZoom(prev + delta);
      saveViewerZoom(next);
      return next;
    });
  }, []);

  const handleResetViewerZoom = useCallback(() => {
    setViewerZoom(1);
    saveViewerZoom(1);
  }, []);

  const handleResetColWidths = useCallback(() => {
    setColWidths({});
  }, []);

  const hasCustomColWidths = useMemo(() => Object.keys(colWidths).length > 0, [colWidths]);

  const viewerHistorySelectOptions = useMemo<PrismSelectOption[]>(() => {
    const opts: PrismSelectOption[] = historySummaries.map((entry) => {
      const title = entry.sourceLabel || entry.title;
      return {
        value: entry.id,
        label: title,
        triggerLabel: title,
        description: tr("extraction.historyMeta", {
          papers: entry.paperCount,
          cols: entry.columnCount,
          cites: entry.citationCount,
        }),
        badge: formatRelativeTime(entry.updatedAt, resolvedLocale),
        searchText: `${title} ${entry.columnNames.join(" ")} ${entry.modelLabel ?? ""}`,
      };
    });
    if (table && !opts.some((o) => o.value === table.id)) {
      const activeTitle = table.sourceLabel || table.title;
      opts.unshift({
        value: table.id,
        label: activeTitle,
        triggerLabel: activeTitle,
        description: tr("extraction.historyMeta", {
          papers: table.rows.length,
          cols: table.columns.length,
          cites: citedCellCount,
        }),
      });
    }
    return opts;
  }, [historySummaries, table, citedCellCount, resolvedLocale, tr]);

  const handleSwitchLocalAndRetry = useCallback(
    (localProvider: { id: string; name: string; model: string }) => {
      const ext = privacyBlocked?.retryContext?.extractionRequest;
      const localRoute = encodeTaskRouteValue(localProvider.id, localProvider.model);
      setPrivacyBlocked(null);
      handleSelectModelRoute(localRoute);
      if (ext) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:runExtraction",
          targetKind: ext.sourceKind,
          sourceKey: ext.sourceKey,
          sourceLabel: ext.sourceLabel,
          itemKeys: ext.itemKeys,
          columns: ext.columns,
          modelRoute: localRoute,
          providerId: localProvider.id,
        });
      } else {
        handleRunExtraction(localRoute);
      }
    },
    [privacyBlocked, handleRunExtraction, handleSelectModelRoute],
  );

  const privacyBlockedDetails = useMemo(() => {
    if (!privacyBlocked) return "";
    const parts = privacyBlocked.matches.slice(0, 3).map((m) => {
      if (m.ambiguous) return m.title;
      const tags = m.matchedTags.map((tg) => `#${tg}`);
      const cols = (m.matchedCollectionNames ?? m.matchedCollectionKeys).map((c) => `[${c}]`);
      const labels = [...tags, ...cols].join(", ");
      return labels ? `"${m.title}" (${labels})` : `"${m.title}"`;
    });
    const extra = privacyBlocked.matches.length > 3 ? ` +${privacyBlocked.matches.length - 3}` : "";
    return `${parts.join("; ")}${extra}`;
  }, [privacyBlocked]);

  const privacyLocalChoices = useMemo(() => {
    if (!privacyBlocked) return [];
    if (privacyBlocked.localProviders.length > 0) return privacyBlocked.localProviders.slice(0, 3);
    return localProviders.slice(0, 3).map((p) => ({ id: p.id, name: p.name, model: p.model }));
  }, [privacyBlocked, localProviders]);

  const hasMatrix = Boolean(table && table.rows.length > 0);
  const canRun = Boolean(effectiveProvider) && selectedKeys.length > 0 && columns.length > 0;
  const progressPct =
    table && table.totalCount > 0
      ? Math.max(6, Math.round((table.completedCount / table.totalCount) * 100))
      : 10;

  const renderPaperCellHeader = (
    row: ExtractionRow,
    index: number,
    compactMode = false,
  ): JSX.Element => {
    const authorShort = formatShortAuthor(row.authorsSummary);
    const subMeta = [authorShort, row.year, row.venue].filter(Boolean);
    return (
      <div class={`prism-ext-paper-header-block ${compactMode ? "is-col-header" : ""}`}>
        <div class="prism-ext-paper-header-top">
          <span class="prism-ext-paper-idx" aria-hidden="true">
            {index + 1}
          </span>
          <button
            type="button"
            class="prism-ext-grid-paper-btn"
            title={tr("extraction.openPaperTooltip", { title: row.paperTitle })}
            onClick={() => handleOpenPaperInZotero(row.itemKey, row.attachmentKey)}
          >
            <span class="prism-ext-grid-paper-title">{row.paperTitle}</span>
            <ExternalWindowIcon size={11} class="prism-ext-grid-paper-open-icon" />
          </button>
          {!isRunning && row.status === "done" && (
            <button
              type="button"
              class="prism-ext-row-retry-icon"
              title={tr("extraction.retryRowTooltip")}
              onClick={() => handleRetryRow(row.itemKey)}
            >
              <RefreshIcon size={11} />
            </button>
          )}
        </div>
        <div class="prism-ext-grid-paper-subline">
          {row.status === "done" && (
            <span
              class="prism-ext-status-dot is-done"
              title={tr("extraction.statusDone")}
              aria-label={tr("extraction.statusDone")}
            />
          )}
          {subMeta.length > 0 && (
            <span class="prism-ext-grid-paper-meta" title={subMeta.join(" · ")}>
              {subMeta.join(" · ")}
            </span>
          )}
        </div>
        {row.status !== "done" && (
          <div class="prism-ext-grid-status-row">
            {row.status === "error" ? (
              <div class="prism-ext-row-error-box">
                <span class="prism-ext-row-error-text" title={row.error || tr("common.error")}>
                  {row.error || tr("common.error")}
                </span>
                {!isRunning && (
                  <button
                    type="button"
                    class="prism-ext-row-retry-btn"
                    title={tr("extraction.retryRowTooltip")}
                    onClick={() => handleRetryRow(row.itemKey)}
                  >
                    <RefreshIcon size={10} />
                    <span>{tr("extraction.retryRowBtn")}</span>
                  </button>
                )}
              </div>
            ) : (
              <span class={`prism-ext-status-badge status-${row.status}`}>
                {row.status === "extracting" && (
                  <span class="prism-ext-pulse-dot" aria-hidden="true" />
                )}
                <span>
                  {row.status === "extracting"
                    ? tr("extraction.statusExtracting")
                    : tr("extraction.statusQueued")}
                </span>
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderMatrixCellContent = (row: ExtractionRow, col: ExtractionColumn): JSX.Element => {
    const cell = row.cells[col.id];
    const cellKey = `${row.itemKey}:${col.id}`;
    const notReported = cell ? isNotReportedValue(cell.value) : false;
    const isSelectedCell =
      inspectedCell?.row.itemKey === row.itemKey && inspectedCell?.col.id === col.id;
    const isLongValue = Boolean(cell && !notReported && cell.value.length > 140);

    if (!cell) {
      return (
        <div class="prism-ext-cell-skeleton">
          {row.status === "extracting" ? (
            <>
              <span class="prism-ext-shimmer-line" />
              <span class="prism-ext-shimmer-line is-short" />
            </>
          ) : (
            <span class="prism-ext-not-reported-pill">—</span>
          )}
        </div>
      );
    }

    return (
      <div
        class={`prism-ext-grid-cell ${!notReported ? "is-inspectable" : ""} ${isSelectedCell ? "is-inspected" : ""}`}
        onClick={() => {
          if (!notReported) {
            setInspectedCell((curr) =>
              curr?.row.itemKey === row.itemKey && curr?.col.id === col.id
                ? null
                : { row, col, cell },
            );
          }
        }}
      >
        {notReported ? (
          <div class="prism-ext-not-reported-wrap">
            <span class="prism-ext-not-reported-pill">— {cell.value}</span>
          </div>
        ) : (
          <div
            class={`prism-ext-grid-cell-val ${!expandAllCells ? "is-clamped" : ""}`}
          >
            {cell.value}
          </div>
        )}
        {showInlineQuotes && cell.quoteSnippet && !notReported && (
          <div class="prism-ext-inline-quote">“{cell.quoteSnippet}”</div>
        )}
        {(!notReported || cell.pageNumber) && (
          <div class="prism-ext-cell-footer" onClick={(e) => e.stopPropagation()}>
            <div class="prism-ext-cell-footer-left">
              {cell.pageNumber && (
                <button
                  type="button"
                  class="prism-ext-cit-pill"
                  title={
                    cell.quoteSnippet
                      ? tr("extraction.jumpToPageQuote", {
                          page: cell.pageNumber,
                          quote: cell.quoteSnippet,
                        })
                      : tr("extraction.jumpToPage", {
                          page: cell.pageNumber,
                        })
                  }
                  onClick={() =>
                    handleJumpToCitation({
                      id: `${row.itemKey}-${col.id}`,
                      itemKey: row.itemKey,
                      attachmentKey: row.attachmentKey,
                      pageNumber: cell.pageNumber!,
                      pageIndex: Math.max(0, cell.pageNumber! - 1),
                      quoteSnippet: cell.quoteSnippet ?? cell.value,
                      paperTitle: row.paperTitle,
                      label: `p. ${cell.pageNumber}`,
                    })
                  }
                >
                  p. {cell.pageNumber}
                </button>
              )}
              {isLongValue && !expandAllCells && (
                <button
                  type="button"
                  class="prism-ext-cell-more-btn"
                  onClick={() => setInspectedCell({ row, col, cell })}
                >
                  {tr("extraction.readMoreHint")}
                </button>
              )}
            </div>
            <button
              type="button"
              class="prism-ext-cell-copy-btn"
              title={tr("common.copy")}
              onClick={() =>
                handleCopyCell(
                  cellKey,
                  cell.pageNumber ? `${cell.value} (p. ${cell.pageNumber})` : cell.value,
                )
              }
            >
              {copiedCellKey === cellKey ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <I18nProvider locale={resolvedLocale}>
      <div
        class={`prism-ext-win ${IS_VIEWER_MODE ? "is-viewer-mode" : ""} ${resizingPicker || resizingCol ? "is-resizing" : ""}`}
      >
        {/* Top Window Header (Dedicated Matrix Viewer Header vs. Studio Header) */}
        {IS_VIEWER_MODE ? (
          <header class="prism-ext-win-header prism-ext-viewer-header">
            <div class="prism-ext-win-brand prism-ext-viewer-brand">
              <span class="prism-ext-win-emblem" aria-hidden="true">
                <TableIcon size={16} />
              </span>
              <div class="prism-ext-viewer-title-wrap">
                <h1
                  class="prism-ext-win-title"
                  title={table ? table.sourceLabel || table.title : tr("extraction.viewerWindowTitle")}
                >
                  {table ? table.sourceLabel || table.title : tr("extraction.viewerWindowTitle")}
                </h1>
                {table && table.rows.length > 0 && (
                  <div class="prism-ext-stat-pills">
                    <span class="prism-ext-stat-pill">
                      {tr("extraction.statPapers", { count: table.rows.length })}
                    </span>
                    <span class="prism-ext-stat-pill">
                      {tr("extraction.statColumns", { count: table.columns.length })}
                    </span>
                    {citedCellCount > 0 && (
                      <span class="prism-ext-stat-pill is-accent">
                        {tr("extraction.statCitations", { count: citedCellCount })}
                      </span>
                    )}
                    {table.modelLabel && (
                      <span class="prism-ext-stat-pill is-model" title={table.modelLabel}>
                        <ZapIcon size={10} />
                        <span>{table.modelLabel}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div class="prism-ext-win-header-actions prism-ext-viewer-header-actions">
              {viewerHistorySelectOptions.length > 0 && (
                <div class="prism-field prism-ext-viewer-switcher-field">
                  <PrismSelect
                    size="sm"
                    class="prism-ext-viewer-switcher"
                    value={table?.id ?? ""}
                    disabled={isRunning}
                    searchable={viewerHistorySelectOptions.length >= 5}
                    searchPlaceholder={tr("extraction.viewerSwitchMatrixSearchPh")}
                    minMenuWidth={300}
                    ariaLabel={tr("extraction.viewerSwitchMatrixAria")}
                    options={viewerHistorySelectOptions}
                    onChange={(val) => handleSwitchViewerMatrix(val)}
                  />
                </div>
              )}

              <div class="prism-ext-zoom-group" role="group">
                <button
                  type="button"
                  class="prism-ext-zoom-btn"
                  disabled={viewerZoom <= 0.85}
                  title={tr("extraction.viewerZoomOutTooltip")}
                  onClick={() => handleAdjustViewerZoom(-0.05)}
                >
                  A−
                </button>
                <button
                  type="button"
                  class="prism-ext-zoom-btn is-pct"
                  title={tr("extraction.viewerZoomResetTooltip")}
                  onClick={handleResetViewerZoom}
                >
                  {Math.round(viewerZoom * 100)}%
                </button>
                <button
                  type="button"
                  class="prism-ext-zoom-btn"
                  disabled={viewerZoom >= 1.3}
                  title={tr("extraction.viewerZoomInTooltip")}
                  onClick={() => handleAdjustViewerZoom(0.05)}
                >
                  A+
                </button>
              </div>

              <button
                type="button"
                class="prism-btn-secondary prism-btn-inline-icon"
                title={tr("extraction.openStudioTooltip")}
                onClick={handleOpenStudioWindow}
              >
                <SlidersIcon size={13} />
                <span>{tr("extraction.openStudioBtn")}</span>
              </button>
            </div>
          </header>
        ) : (
          <header class="prism-ext-win-header">
            <div class="prism-ext-win-brand">
              <span class="prism-ext-win-emblem" aria-hidden="true">
                <TableIcon size={16} />
              </span>
              <div class="prism-ext-win-title-block">
                <h1 class="prism-ext-win-title">{tr("extraction.windowHeading")}</h1>
                <p class="prism-ext-win-subtitle">{tr("extraction.windowSubtitle")}</p>
              </div>
            </div>

            <div class="prism-ext-win-header-actions">
              {providers.length > 0 ? (
                <div class="prism-field prism-ext-model-field">
                  <PrismSelect
                    size="sm"
                    class="prism-ext-model-select"
                    value={normalizedSelectedModelRoute}
                    disabled={isRunning}
                    searchable={providerSelectOptions.length >= 6}
                    searchPlaceholder={tr("extraction.modelSearchPh")}
                    minMenuWidth={300}
                    ariaLabel={tr("extraction.modelAria")}
                    options={providerSelectOptions}
                    onChange={(val) => handleSelectModelRoute(val)}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon"
                  onClick={() =>
                    postToHost({
                      channel: BRIDGE_CHANNEL,
                      type: "ui:openSettings",
                      initialTab: "providers",
                    })
                  }
                >
                  <SettingsIcon size={13} />
                  <span>{tr("onboarding.openSettingsBtn")}</span>
                </button>
              )}

              {hasMatrix && !isRunning && (
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon"
                  title={tr("extraction.newComparisonTooltip")}
                  onClick={handleNewComparison}
                >
                  <PlusIcon size={13} />
                  <span>{tr("extraction.newComparisonBtn")}</span>
                </button>
              )}

              <button
                type="button"
                class={`prism-btn-secondary prism-btn-inline-icon prism-ext-refresh-btn ${catalogLoading ? "is-spinning" : ""}`}
                title={tr("extraction.refreshTooltip")}
                disabled={isRunning}
                onClick={requestCatalog}
              >
                <RefreshIcon size={13} />
                <span>{tr("extraction.refreshBtn")}</span>
              </button>

              {isRunning ? (
                <button
                  type="button"
                  class="prism-btn-danger prism-btn-inline-icon prism-ext-run-btn"
                  onClick={handleCancelExtraction}
                >
                  <StopIcon size={13} />
                  <span>
                    {tr("common.stop")} ({table?.completedCount ?? 0}/{table?.totalCount ?? 0})
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-inline-icon prism-ext-run-btn"
                  disabled={!canRun}
                  onClick={() => handleRunExtraction()}
                >
                  <SparklesIcon size={13} />
                  <span>
                    {selectedKeys.length > 0
                      ? tr("extraction.runCompareCount", { count: selectedKeys.length })
                      : tr("extraction.extract")}
                  </span>
                </button>
              )}
            </div>
          </header>
        )}

        {/* Two-Pane Studio Workspace (Full-Bleed Single Stage in Viewer Mode) */}
        <div class="prism-ext-win-body">
          {/* Left Pane: Free Multi-Paper Picker & Saved Extraction History */}
          {!IS_VIEWER_MODE && !pickerCollapsed && (
            <>
              <aside
                class="prism-ext-picker"
                style={{ width: `${pickerWidth}px`, flexBasis: `${pickerWidth}px` }}
                aria-label={tr("extraction.pickerAria")}
              >
                <div class="prism-ext-picker-head">
                  <div class="prism-ext-sidebar-switch" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={sidebarView === "papers"}
                      class={`prism-ext-sidebar-tab ${sidebarView === "papers" ? "is-active" : ""}`}
                      onClick={() => setSidebarView("papers")}
                    >
                      <FileTextIcon size={12} />
                      <span>{tr("extraction.navPapers", { count: selectedKeys.length })}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={sidebarView === "history"}
                      class={`prism-ext-sidebar-tab ${sidebarView === "history" ? "is-active" : ""}`}
                      onClick={() => setSidebarView("history")}
                    >
                      <HistoryIcon size={12} />
                      <span>{tr("extraction.navHistory", { count: historySummaries.length })}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    class="prism-icon-btn prism-ext-collapse-btn"
                    title={tr("extraction.collapsePicker")}
                    onClick={() => setPickerCollapsed(true)}
                  >
                    <ChevronLeftIcon size={14} />
                  </button>
                </div>

                {sidebarView === "papers" ? (
                  <>
                    <div class="prism-ext-picker-controls">
                      <div class="prism-field">
                        <PrismSelect
                          size="sm"
                          class="prism-ext-scope-select"
                          value={scopeId}
                          ariaLabel={tr("extraction.sourceAria")}
                          options={scopeOptions}
                          onChange={(val) => setScopeId(val)}
                        />
                      </div>

                      <div class="prism-ext-search-box">
                        <SearchIcon size={13} class="prism-ext-search-icon" />
                        <input
                          ref={paperSearchRef}
                          type="text"
                          class="prism-ext-search-input"
                          placeholder={tr("extraction.searchPapersPh")}
                          value={paperQuery}
                          onInput={(e) => setPaperQuery((e.currentTarget as HTMLInputElement).value)}
                        />
                        {paperQuery && (
                          <button
                            type="button"
                            class="prism-ext-search-clear"
                            title={tr("common.clear")}
                            onClick={() => setPaperQuery("")}
                          >
                            <CloseIcon size={11} />
                          </button>
                        )}
                      </div>

                      <div class="prism-ext-picker-bar">
                        <div class="prism-ext-seg-tabs" role="tablist">
                          <button
                            type="button"
                            role="tab"
                            aria-selected={pickerTab === "all"}
                            class={`prism-ext-seg-tab ${pickerTab === "all" ? "is-active" : ""}`}
                            onClick={() => setPickerTab("all")}
                          >
                            {tr("extraction.tabAll")}
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={pickerTab === "selected"}
                            class={`prism-ext-seg-tab ${pickerTab === "selected" ? "is-active" : ""}`}
                            onClick={() => setPickerTab("selected")}
                          >
                            {tr("extraction.tabSelected", { count: selectedKeys.length })}
                          </button>
                        </div>

                        <span
                          class={`prism-ext-count-pill ${selectedKeys.length >= 2 ? "is-ready" : ""}`}
                          title={tr("extraction.selectPapersTitle")}
                        >
                          {selectedKeys.length}/{MAX_EXTRACTION_PAPERS}
                        </span>
                      </div>

                      {((catalog && catalog.selectedItemKeys.length > 0) ||
                        (visiblePapers.length > 0 && pickerTab === "all") ||
                        selectedKeys.length > 0) && (
                        <div class="prism-ext-quick-actions">
                          {catalog && catalog.selectedItemKeys.length > 0 && (
                            <button
                              type="button"
                              class="prism-ext-quick-pill is-accent"
                              disabled={isRunning}
                              title={tr("extraction.importSelectionTooltip")}
                              onClick={handleImportZoteroSelection}
                            >
                              {tr("extraction.importSelectionBtn")}
                            </button>
                          )}
                          {visiblePapers.length > 0 && pickerTab === "all" && (
                            <button
                              type="button"
                              class="prism-ext-quick-pill"
                              disabled={isRunning}
                              onClick={handleSelectVisible}
                            >
                              {tr("extraction.selectVisible")}
                            </button>
                          )}
                          {selectedKeys.length > 0 && (
                            <button
                              type="button"
                              class="prism-ext-quick-pill is-muted"
                              disabled={isRunning}
                              onClick={handleClearSelection}
                            >
                              {tr("common.clear")}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Selected Basket Chips (visible across collections when on "All" tab) */}
                    {selectedPapers.length > 0 && pickerTab === "all" && (
                      <div
                        class="prism-ext-selected-basket"
                        aria-label={tr("extraction.selectedBasketAria")}
                      >
                        {selectedPapers.map((p) => (
                          <span key={p.itemKey} class="prism-ext-basket-chip" title={p.title}>
                            <span class="prism-ext-basket-chip-text">{p.title}</span>
                            {!isRunning && (
                              <button
                                type="button"
                                class="prism-pill-remove"
                                title={tr("composer.removeItem", { name: p.title })}
                                onClick={() => handleTogglePaper(p.itemKey)}
                              >
                                <CloseIcon size={9} />
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                    )}

                  {/* Paper Checklist */}
                  <div class="prism-ext-paper-list">
                    {catalogLoading && papers.length === 0 ? (
                      <div class="prism-ext-picker-empty">{tr("extraction.loadingLibrary")}</div>
                    ) : visiblePapers.length === 0 ? (
                      <div class="prism-ext-picker-empty">
                        {pickerTab === "selected"
                          ? tr("extraction.noSelectedPapers")
                          : tr("extraction.noMatchingPapers")}
                      </div>
                    ) : (
                      visiblePapers.map((paper) => {
                        const checked = selectedKeySet.has(paper.itemKey);
                        const authorShort = formatShortAuthor(paper.authorsSummary);
                        const metaBits = [authorShort, paper.year, paper.venue].filter(Boolean);
                        return (
                          <div
                            key={paper.itemKey}
                            role="checkbox"
                            aria-checked={checked}
                            tabIndex={0}
                            class={`prism-ext-paper-card ${checked ? "is-selected" : ""} ${isRunning ? "is-disabled" : ""}`}
                            onClick={() => handleTogglePaper(paper.itemKey)}
                            onKeyDown={(e) => {
                              if (e.key === " " || e.key === "Enter") {
                                e.preventDefault();
                                handleTogglePaper(paper.itemKey);
                              }
                            }}
                          >
                            <span
                              class={`prism-ext-checkbox ${checked ? "is-checked" : ""}`}
                              aria-hidden="true"
                            >
                              {checked && <CheckIcon size={10} />}
                            </span>
                            <div class="prism-ext-paper-card-body">
                              <div class="prism-ext-paper-card-title" title={paper.title}>
                                {paper.title}
                              </div>
                              {metaBits.length > 0 && (
                                <div
                                  class="prism-ext-paper-card-meta"
                                  title={metaBits.join(" · ")}
                                >
                                  {metaBits.join(" · ")}
                                </div>
                              )}
                              <div class="prism-ext-paper-card-badges">
                                <span
                                  class={`prism-ext-mini-badge ${paper.hasPdf ? "is-pdf" : "is-nopdf"}`}
                                >
                                  <FileTextIcon size={10} />
                                  <span>
                                    {paper.hasPdf ? "PDF" : tr("extraction.metadataOnly")}
                                  </span>
                                </span>
                                {paper.isActivePaper && (
                                  <span class="prism-ext-mini-badge is-active-paper">
                                    {tr("extraction.badgeActive")}
                                  </span>
                                )}
                                {paper.isZoteroSelected && (
                                  <span class="prism-ext-mini-badge is-zotero-sel">
                                    {tr("extraction.badgeZoteroSelected")}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* Extraction History Panel */}
                  <div class="prism-ext-picker-controls">
                    <div class="prism-ext-search-box">
                      <SearchIcon size={13} class="prism-ext-search-icon" />
                      <input
                        type="text"
                        class="prism-ext-search-input"
                        placeholder={tr("extraction.searchHistoryPh")}
                        value={historyQuery}
                        onInput={(e) =>
                          setHistoryQuery((e.currentTarget as HTMLInputElement).value)
                        }
                      />
                      {historyQuery && (
                        <button
                          type="button"
                          class="prism-ext-search-clear"
                          title={tr("common.clear")}
                          onClick={() => setHistoryQuery("")}
                        >
                          <CloseIcon size={11} />
                        </button>
                      )}
                    </div>

                    <div class="prism-ext-picker-bar">
                      <span class="prism-ext-history-count">
                        {tr("extraction.historyCountLabel", { count: historySummaries.length })}
                      </span>
                      {historySummaries.length > 0 && !isRunning && (
                        <button
                          type="button"
                          class="prism-link-btn is-muted"
                          onClick={() => setShowClearHistoryModal(true)}
                        >
                          {tr("extraction.historyClearAll")}
                        </button>
                      )}
                    </div>
                  </div>

                  <div class="prism-ext-paper-list">
                    {filteredHistory.length === 0 ? (
                      <div class="prism-ext-picker-empty">
                        {historySummaries.length === 0
                          ? tr("extraction.historyEmpty")
                          : tr("extraction.historyNoMatch")}
                      </div>
                    ) : (
                      filteredHistory.map((item) => {
                        const isActive = table?.id === item.id;
                        const isRenaming = renamingHistoryId === item.id;
                        const displayTitle = item.sourceLabel || item.title;
                        return (
                          <div
                            key={item.id}
                            class={`prism-ext-history-card ${isActive ? "is-active" : ""} ${isRunning && !isActive ? "is-disabled" : ""}`}
                            onClick={() => {
                              if (!isRenaming) handleLoadHistoryEntry(item.id);
                            }}
                          >
                            <div class="prism-ext-history-card-top">
                              {isRenaming ? (
                                <input
                                  type="text"
                                  class="prism-input prism-ext-history-rename-in"
                                  value={renameHistoryDraft}
                                  autoFocus
                                  onClick={(e) => e.stopPropagation()}
                                  onInput={(e) =>
                                    setRenameHistoryDraft(
                                      (e.currentTarget as HTMLInputElement).value,
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.preventDefault();
                                      handleCommitRenameHistory();
                                    } else if (e.key === "Escape") {
                                      e.preventDefault();
                                      setRenamingHistoryId(null);
                                    }
                                  }}
                                  onBlur={handleCommitRenameHistory}
                                />
                              ) : (
                                <div class="prism-ext-history-card-title" title={displayTitle}>
                                  {item.pinned && (
                                    <PinIcon size={10} class="prism-ext-history-pin-mark" />
                                  )}
                                  <span>{displayTitle}</span>
                                </div>
                              )}

                              {!isRenaming && !isRunning && (
                                <div
                                  class="prism-ext-history-actions"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    class={`prism-icon-btn ${item.pinned ? "is-active" : ""}`}
                                    title={
                                      item.pinned
                                        ? tr("extraction.historyUnpin")
                                        : tr("extraction.historyPin")
                                    }
                                    onClick={() => handleTogglePinHistory(item.id)}
                                  >
                                    <PinIcon size={11} />
                                  </button>
                                  <button
                                    type="button"
                                    class="prism-icon-btn"
                                    title={tr("extraction.historyRename")}
                                    onClick={() => handleStartRenameHistory(item)}
                                  >
                                    <EditIcon size={11} />
                                  </button>
                                  <button
                                    type="button"
                                    class="prism-icon-btn is-danger"
                                    title={tr("extraction.historyDelete")}
                                    onClick={() => handleDeleteHistoryEntry(item.id)}
                                  >
                                    <TrashIcon size={11} />
                                  </button>
                                </div>
                              )}
                            </div>

                            <div class="prism-ext-history-card-meta">
                              <span>
                                {tr("extraction.historyMeta", {
                                  papers: item.paperCount,
                                  cols: item.columnCount,
                                  cites: item.citationCount,
                                })}
                              </span>
                              <span>·</span>
                              <span>{formatRelativeTime(item.updatedAt, resolvedLocale)}</span>
                            </div>

                            {item.columnNames.length > 0 && (
                              <div class="prism-ext-history-col-tags">
                                {item.columnNames.slice(0, 3).map((name, i) => (
                                  <span key={`${item.id}-c-${i}`} class="prism-ext-mini-badge">
                                    {name}
                                  </span>
                                ))}
                                {item.columnNames.length > 3 && (
                                  <span class="prism-ext-mini-badge">
                                    +{item.columnNames.length - 3}
                                  </span>
                                )}
                              </div>
                            )}

                            {!isRenaming && (
                              <div
                                class="prism-ext-history-card-foot"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div class="prism-ext-history-foot-meta">
                                  {item.modelLabel && (
                                    <span
                                      class="prism-ext-history-model-pill"
                                      title={item.modelLabel}
                                    >
                                      <ZapIcon size={9} />
                                      <span>{item.modelLabel}</span>
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  class="prism-ext-history-open-btn"
                                  title={tr("extraction.openLargeViewTooltip")}
                                  onClick={() => handleOpenLargeViewer(item.id)}
                                >
                                  <ExternalWindowIcon size={11} />
                                  <span>{tr("extraction.openLargeViewBtn")}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}
              </aside>
              <div
                class="prism-ext-resizer"
                role="separator"
                aria-orientation="vertical"
                onMouseDown={handleStartResizePicker}
              />
            </>
          )}

          {/* Right Pane: Schema Bar (setup only) + Results Matrix Stage */}
          <main class="prism-ext-stage">
            {/* Active Columns Schema Strip (shown during Pre-Extraction Setup to keep Matrix stage spacious) */}
            {!IS_VIEWER_MODE && !hasMatrix && (
              <div class="prism-ext-schema-strip">
                <div class="prism-ext-schema-left">
                  {pickerCollapsed && (
                    <button
                      type="button"
                      class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                      onClick={() => setPickerCollapsed(false)}
                    >
                      <ChevronRightIcon size={12} />
                      <span>{tr("extraction.showPapersBtn", { count: selectedKeys.length })}</span>
                    </button>
                  )}
                  <span class="prism-ext-schema-label">{tr("extraction.columnsLabel")}</span>
                  <div class="prism-ext-schema-chips">
                    {columns.map((col) => (
                      <span
                        key={col.id}
                        class="prism-ext-schema-chip"
                        title={col.instruction}
                      >
                        <span>{col.name}</span>
                        {columns.length > 1 && !isRunning && (
                          <button
                            type="button"
                            class="prism-pill-remove"
                            title={tr("composer.removeItem", { name: col.name })}
                            onClick={() =>
                              setColumns((prev) => prev.filter((c) => c.id !== col.id))
                            }
                          >
                            <CloseIcon size={9} />
                          </button>
                        )}
                      </span>
                    ))}
                    {columns.length < 12 && !isRunning && (
                      <button
                        type="button"
                        class="prism-ext-schema-add-chip"
                        title={tr("extraction.colModalTitle")}
                        onClick={() => setShowColumnModal(true)}
                      >
                        <PlusIcon size={10} />
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  class="prism-ext-edit-cols-btn"
                  disabled={isRunning}
                  onClick={() => setShowColumnModal(true)}
                >
                  <SlidersIcon size={12} />
                  <span>{tr("extraction.editColumns")}</span>
                </button>
              </div>
            )}

            {/* Local-Only Privacy Guardrail Banner */}
            {privacyBlocked && (
              <div class="prism-privacy-block-banner prism-ext-privacy-banner" role="alert">
                <div class="prism-privacy-block-head">
                  <ShieldCheckIcon size={14} class="prism-privacy-block-icon" />
                  <span>{tr("privacy.bannerTitle")}</span>
                </div>
                <div class="prism-privacy-block-desc">
                  {privacyBlocked.reason === "metadata_ambiguous"
                    ? tr("privacy.bannerAmbiguousDesc", {
                        provider: privacyBlocked.providerName,
                        details: privacyBlockedDetails || privacyBlocked.providerName,
                      })
                    : tr("privacy.bannerProtectedDesc", {
                        provider: privacyBlocked.providerName,
                        details: privacyBlockedDetails || privacyBlocked.providerName,
                      })}
                </div>
                <div class="prism-privacy-block-actions">
                  {privacyLocalChoices.length > 0 ? (
                    privacyLocalChoices.map((lp) => (
                      <button
                        key={lp.id}
                        type="button"
                        class="prism-btn-primary prism-btn-xs"
                        onClick={() => handleSwitchLocalAndRetry(lp)}
                      >
                        {tr("privacy.switchAndRetry", { name: lp.name })}
                      </button>
                    ))
                  ) : (
                    <button
                      type="button"
                      class="prism-btn-primary prism-btn-xs"
                      onClick={() =>
                        postToHost({
                          channel: BRIDGE_CHANNEL,
                          type: "ui:openSettings",
                          initialTab: "providers",
                          newProviderCategory: "other",
                        })
                      }
                    >
                      {tr("privacy.configureLocal")}
                    </button>
                  )}
                  <button
                    type="button"
                    class="prism-btn-secondary prism-btn-xs"
                    onClick={() => setPrivacyBlocked(null)}
                  >
                    {tr("common.cancel")}
                  </button>
                </div>
              </div>
            )}

            {/* Live Progress Bar */}
            {isRunning && table && (
              <div class="prism-ext-progress-banner">
                <div class="prism-ext-progress-meta">
                  <span class="prism-ext-pulse-dot" aria-hidden="true" />
                  <span>
                    {tr("extraction.progressStatus", {
                      completed: table.completedCount,
                      total: table.totalCount,
                    })}
                  </span>
                </div>
                <div class="prism-index-progress-track prism-ext-progress-track">
                  <div class="prism-index-progress-fill" style={{ width: `${progressPct}%` }} />
                </div>
              </div>
            )}

            {/* Main Canvas: Matrix Table OR Pre-Extraction Welcome / Viewer Empty Stage */}
            {table && table.rows.length > 0 ? (
              <>
                <div class={`prism-ext-results-toolbar ${IS_VIEWER_MODE ? "is-viewer-bar" : ""}`}>
                  {!IS_VIEWER_MODE && (
                    <div class="prism-ext-results-top-row">
                      <div class="prism-ext-results-summary">
                        {pickerCollapsed && (
                          <button
                            type="button"
                            class="prism-ext-toggle-btn is-sidebar-restore"
                            title={tr("extraction.showPapersBtn", { count: selectedKeys.length })}
                            onClick={() => setPickerCollapsed(false)}
                          >
                            <ChevronRightIcon size={12} />
                            <span>{tr("extraction.exitFocusBtn")}</span>
                          </button>
                        )}
                        <h2 class="prism-ext-results-title" title={table.title}>
                          {table.sourceLabel || table.title}
                        </h2>
                        <div class="prism-ext-stat-pills">
                          <span class="prism-ext-stat-pill">
                            {tr("extraction.statPapers", { count: table.rows.length })}
                          </span>
                          <span class="prism-ext-stat-pill">
                            {tr("extraction.statColumns", { count: table.columns.length })}
                          </span>
                          {citedCellCount > 0 && (
                            <span class="prism-ext-stat-pill is-accent">
                              {tr("extraction.statCitations", { count: citedCellCount })}
                            </span>
                          )}
                          {table.modelLabel && (
                            <span
                              class="prism-ext-stat-pill is-model"
                              title={table.modelLabel}
                            >
                              <ZapIcon size={10} />
                              <span>{table.modelLabel}</span>
                            </span>
                          )}
                        </div>
                      </div>

                      <div class="prism-ext-results-primary-actions">
                        {!isRunning && (
                          <>
                            <button
                              type="button"
                              class="prism-ext-toggle-btn"
                              title={tr("extraction.reuseSetupTooltip")}
                              onClick={handleReuseTableSetup}
                            >
                              <SlidersIcon size={11} />
                              <span>{tr("extraction.reuseSetupBtn")}</span>
                            </button>
                            <button
                              type="button"
                              class="prism-ext-toggle-btn is-reextract"
                              title={tr("extraction.reextractTooltip")}
                              disabled={!effectiveProvider}
                              onClick={handleReextractCurrentTable}
                            >
                              <SparklesIcon size={11} />
                              <span>{tr("extraction.reextractBtn")}</span>
                            </button>
                          </>
                        )}
                        {!pickerCollapsed && (
                          <button
                            type="button"
                            class="prism-ext-toggle-btn"
                            title={tr("extraction.collapsePicker")}
                            onClick={() => setPickerCollapsed(true)}
                          >
                            <ChevronLeftIcon size={12} />
                            <span>{tr("extraction.focusMatrixBtn")}</span>
                          </button>
                        )}
                        {(!isRunning || !pickerCollapsed) && (
                          <span class="prism-ext-toolbar-sep" aria-hidden="true" />
                        )}
                        <button
                          type="button"
                          class="prism-ext-toggle-btn is-large-view"
                          title={tr("extraction.openLargeViewTooltip")}
                          onClick={() => handleOpenLargeViewer()}
                        >
                          <ExternalWindowIcon size={12} />
                          <span>{tr("extraction.openLargeViewBtn")}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div class="prism-ext-results-controls">
                    <div class="prism-ext-search-box is-compact">
                      <SearchIcon size={12} class="prism-ext-search-icon" />
                      <input
                        ref={matrixFilterRef}
                        type="text"
                        class="prism-ext-search-input"
                        placeholder={tr("extraction.filterMatrixPh")}
                        value={matrixFilterQuery}
                        onInput={(e) =>
                          setMatrixFilterQuery((e.currentTarget as HTMLInputElement).value)
                        }
                      />
                      {matrixFilterQuery && (
                        <button
                          type="button"
                          class="prism-ext-search-clear"
                          title={tr("common.clear")}
                          onClick={() => setMatrixFilterQuery("")}
                        >
                          <CloseIcon size={10} />
                        </button>
                      )}
                    </div>

                    {matrixFilterQuery.trim() && (
                      <span class="prism-ext-viewer-filter-count">
                        {tr("extraction.viewerFilteredCount", {
                          shown: filteredRows.length,
                          total: table.rows.length,
                        })}
                      </span>
                    )}

                    <div
                      class="prism-ext-view-switch"
                      role="group"
                      title={tr("extraction.viewTransposeTooltip")}
                    >
                      <button
                        type="button"
                        class={`prism-ext-view-btn ${matrixViewMode === "rows" ? "is-active" : ""}`}
                        onClick={() => setMatrixViewMode("rows")}
                      >
                        {tr("extraction.viewRows")}
                      </button>
                      <button
                        type="button"
                        class={`prism-ext-view-btn ${matrixViewMode === "columns" ? "is-active" : ""}`}
                        onClick={() => setMatrixViewMode("columns")}
                      >
                        {tr("extraction.viewSideBySide")}
                      </button>
                    </div>

                    <button
                      type="button"
                      class={`prism-ext-toggle-btn ${expandAllCells ? "is-active" : ""}`}
                      title={tr("extraction.expandCellsTooltip")}
                      onClick={() => setExpandAllCells((v) => !v)}
                    >
                      <span>{tr("extraction.expandCellsBtn")}</span>
                    </button>

                    <button
                      type="button"
                      class={`prism-ext-toggle-btn ${showInlineQuotes ? "is-active" : ""}`}
                      title={tr("extraction.showQuotesTooltip")}
                      onClick={() => setShowInlineQuotes((v) => !v)}
                    >
                      <QuoteIcon size={12} />
                      <span>{tr("extraction.showQuotes")}</span>
                    </button>

                    <button
                      type="button"
                      class={`prism-ext-toggle-btn ${compactDensity ? "is-active" : ""}`}
                      onClick={() => setCompactDensity((v) => !v)}
                    >
                      <span>
                        {compactDensity
                          ? tr("extraction.densityCompact")
                          : tr("extraction.densityComfortable")}
                      </span>
                    </button>

                    {hasCustomColWidths && (
                      <button
                        type="button"
                        class="prism-ext-toggle-btn"
                        title={tr("extraction.resetWidthsTooltip")}
                        onClick={handleResetColWidths}
                      >
                        <span>{tr("extraction.resetWidthsBtn")}</span>
                      </button>
                    )}

                    {IS_VIEWER_MODE && isRunning && (
                      <button
                        type="button"
                        class="prism-btn-danger prism-btn-xs prism-btn-inline-icon prism-ext-viewer-stop-btn"
                        onClick={handleCancelExtraction}
                      >
                        <StopIcon size={11} />
                        <span>
                          {tr("common.stop")} ({table.completedCount}/{table.totalCount})
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                <div class="prism-ext-grid-stage">
                  <div
                    class={`prism-ext-grid-frame ${compactDensity ? "is-compact" : ""} ${matrixViewMode === "columns" ? "is-transposed" : ""}`}
                  >
                    <div class="prism-ext-grid-scroller">
                      {matrixViewMode === "rows" ? (
                        <table class="prism-ext-grid-table">
                          <thead>
                            <tr>
                              <th
                                class="is-paper-col"
                                style={
                                  colWidths.__paper
                                    ? { width: `${colWidths.__paper}px`, minWidth: `${colWidths.__paper}px`, maxWidth: `${colWidths.__paper}px` }
                                    : undefined
                                }
                              >
                                <div class="prism-ext-th-title">{tr("extraction.paperCol")}</div>
                                <span
                                  class="prism-ext-col-resizer"
                                  onMouseDown={(e) => handleStartResizeColumn("__paper", e)}
                                />
                              </th>
                              {table.columns.map((col) => {
                                const customW = colWidths[col.id];
                                return (
                                  <th
                                    key={col.id}
                                    title={col.instruction}
                                    style={
                                      customW
                                        ? { width: `${customW}px`, minWidth: `${customW}px`, maxWidth: `${customW}px` }
                                        : undefined
                                    }
                                  >
                                    <div class="prism-ext-th-title">{col.name}</div>
                                    {col.instruction && (
                                      <div class="prism-ext-th-hint">{col.instruction}</div>
                                    )}
                                    <span
                                      class="prism-ext-col-resizer"
                                      onMouseDown={(e) => handleStartResizeColumn(col.id, e)}
                                    />
                                  </th>
                                );
                              })}
                            </tr>
                          </thead>
                          <tbody>
                            {filteredRows.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={table.columns.length + 1}
                                  class="prism-ext-grid-no-match"
                                >
                                  {tr("extraction.noMatrixMatch")}
                                </td>
                              </tr>
                            ) : (
                              filteredRows.map((row, rowIdx) => (
                                <tr
                                  key={row.itemKey}
                                  class={row.status === "error" ? "is-row-error" : ""}
                                >
                                  <td
                                    class="is-paper-col"
                                    style={
                                      colWidths.__paper
                                        ? { width: `${colWidths.__paper}px`, minWidth: `${colWidths.__paper}px`, maxWidth: `${colWidths.__paper}px` }
                                        : undefined
                                    }
                                  >
                                    {renderPaperCellHeader(row, rowIdx, false)}
                                  </td>
                                  {table.columns.map((col) => {
                                    const customW = colWidths[col.id];
                                    return (
                                      <td
                                        key={col.id}
                                        class="prism-ext-grid-cell-td"
                                        style={
                                          customW
                                            ? { width: `${customW}px`, minWidth: `${customW}px`, maxWidth: `${customW}px` }
                                            : undefined
                                        }
                                      >
                                        {renderMatrixCellContent(row, col)}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      ) : (
                        <table class="prism-ext-grid-table is-transposed">
                          <thead>
                            <tr>
                              <th
                                class="is-field-col"
                                style={
                                  colWidths.__field
                                    ? { width: `${colWidths.__field}px`, minWidth: `${colWidths.__field}px`, maxWidth: `${colWidths.__field}px` }
                                    : undefined
                                }
                              >
                                <div class="prism-ext-th-title">{tr("extraction.metricColumns")}</div>
                                <span
                                  class="prism-ext-col-resizer"
                                  onMouseDown={(e) => handleStartResizeColumn("__field", e)}
                                />
                              </th>
                              {filteredRows.map((row, rowIdx) => {
                                const colKey = `paper:${row.itemKey}`;
                                const customW = colWidths[colKey];
                                return (
                                  <th
                                    key={row.itemKey}
                                    class="is-paper-top-th"
                                    style={
                                      customW
                                        ? { width: `${customW}px`, minWidth: `${customW}px`, maxWidth: `${customW}px` }
                                        : undefined
                                    }
                                  >
                                    {renderPaperCellHeader(row, rowIdx, true)}
                                    <span
                                      class="prism-ext-col-resizer"
                                      onMouseDown={(e) => handleStartResizeColumn(colKey, e)}
                                    />
                                  </th>
                                );
                              })}
                            </tr>
                          </thead>
                          <tbody>
                            {filteredRows.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={Math.max(2, filteredRows.length + 1)}
                                  class="prism-ext-grid-no-match"
                                >
                                  {tr("extraction.noMatrixMatch")}
                                </td>
                              </tr>
                            ) : (
                              table.columns.map((col) => (
                                <tr key={col.id}>
                                  <td
                                    class="is-field-col"
                                    title={col.instruction}
                                    style={
                                      colWidths.__field
                                        ? { width: `${colWidths.__field}px`, minWidth: `${colWidths.__field}px`, maxWidth: `${colWidths.__field}px` }
                                        : undefined
                                    }
                                  >
                                    <div class="prism-ext-field-name">{col.name}</div>
                                    {col.instruction && (
                                      <div class="prism-ext-field-desc">{col.instruction}</div>
                                    )}
                                  </td>
                                  {filteredRows.map((row) => {
                                    const colKey = `paper:${row.itemKey}`;
                                    const customW = colWidths[colKey];
                                    return (
                                      <td
                                        key={row.itemKey}
                                        class="prism-ext-grid-cell-td"
                                        style={
                                          customW
                                            ? { width: `${customW}px`, minWidth: `${customW}px`, maxWidth: `${customW}px` }
                                            : undefined
                                        }
                                      >
                                        {renderMatrixCellContent(row, col)}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>

                  {/* Docked Non-Blocking Right Evidence Inspector Drawer */}
                  {inspectedCell && (
                    <aside
                      class="prism-ext-inspector-drawer"
                      aria-label={tr("extraction.inspectCellTitle")}
                    >
                      <div class="prism-ext-inspector-head">
                        <div class="prism-ext-inspect-head-meta">
                          <span class="prism-ext-inspect-col-badge">{inspectedCell.col.name}</span>
                          <button
                            type="button"
                            class="prism-ext-inspect-paper-link"
                            onClick={() =>
                              handleOpenPaperInZotero(
                                inspectedCell.row.itemKey,
                                inspectedCell.row.attachmentKey,
                              )
                            }
                          >
                            <span>{inspectedCell.row.paperTitle}</span>
                            <ExternalWindowIcon size={11} />
                          </button>
                          {(inspectedCell.row.authorsSummary || inspectedCell.row.year) && (
                            <div class="prism-ext-col-modal-sub">
                              {[
                                formatShortAuthor(inspectedCell.row.authorsSummary),
                                inspectedCell.row.year,
                                inspectedCell.row.venue,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          class="prism-icon-btn"
                          title={tr("common.close")}
                          onClick={() => setInspectedCell(null)}
                        >
                          <CloseIcon size={14} />
                        </button>
                      </div>

                      <div class="prism-ext-inspector-body">
                        <div class="prism-ext-inspect-value">{inspectedCell.cell.value}</div>

                        <div class="prism-ext-inspect-section">
                          <div class="prism-ext-inspect-section-label">
                            <QuoteIcon size={12} />
                            <span>{tr("extraction.supportingQuoteLabel")}</span>
                            {inspectedCell.cell.pageNumber && (
                              <span class="prism-ext-stat-pill is-accent">
                                p. {inspectedCell.cell.pageNumber}
                              </span>
                            )}
                          </div>
                          {inspectedCell.cell.quoteSnippet ? (
                            <blockquote class="prism-ext-inspect-quote">
                              “{inspectedCell.cell.quoteSnippet}”
                            </blockquote>
                          ) : (
                            <p class="prism-ext-inspect-empty-quote">
                              {tr("extraction.noQuoteRecorded")}
                            </p>
                          )}
                        </div>

                        {inspectedCell.col.instruction && (
                          <div class="prism-ext-inspect-criteria">
                            <span class="prism-ext-inspect-criteria-lbl">
                              {tr("extraction.columnPromptLabel")}:
                            </span>{" "}
                            <span>{inspectedCell.col.instruction}</span>
                          </div>
                        )}
                      </div>

                      <div class="prism-ext-inspector-foot">
                        <button
                          type="button"
                          class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                          onClick={() => {
                            const key = `inspect:${inspectedCell.row.itemKey}:${inspectedCell.col.id}`;
                            const text = inspectedCell.cell.pageNumber
                              ? `${inspectedCell.cell.value} (p. ${inspectedCell.cell.pageNumber})`
                              : inspectedCell.cell.value;
                            handleCopyCell(key, text);
                          }}
                        >
                          {copiedCellKey ===
                          `inspect:${inspectedCell.row.itemKey}:${inspectedCell.col.id}` ? (
                            <CheckIcon size={11} />
                          ) : (
                            <CopyIcon size={11} />
                          )}
                          <span>{tr("common.copy")}</span>
                        </button>
                        {inspectedCell.cell.pageNumber && (
                          <button
                            type="button"
                            class="prism-btn-primary prism-btn-xs prism-btn-inline-icon"
                            onClick={() => {
                              handleJumpToCitation({
                                id: `${inspectedCell.row.itemKey}-${inspectedCell.col.id}`,
                                itemKey: inspectedCell.row.itemKey,
                                attachmentKey: inspectedCell.row.attachmentKey,
                                pageNumber: inspectedCell.cell.pageNumber!,
                                pageIndex: Math.max(0, inspectedCell.cell.pageNumber! - 1),
                                quoteSnippet:
                                  inspectedCell.cell.quoteSnippet ?? inspectedCell.cell.value,
                                paperTitle: inspectedCell.row.paperTitle,
                                label: `p. ${inspectedCell.cell.pageNumber}`,
                              });
                            }}
                          >
                            <ExternalWindowIcon size={11} />
                            <span>
                              {tr("extraction.jumpToPdfBtn", {
                                page: inspectedCell.cell.pageNumber,
                              })}
                            </span>
                          </button>
                        )}
                      </div>
                    </aside>
                  )}
                </div>
              </>
            ) : IS_VIEWER_MODE ? (
              /* Dedicated Matrix Viewer Empty State */
              <div class="prism-ext-welcome-stage is-viewer-empty">
                <div class="prism-ext-welcome-card">
                  <span class="prism-ext-welcome-icon" aria-hidden="true">
                    <TableIcon size={24} />
                  </span>
                  <h2 class="prism-ext-welcome-title">{tr("extraction.viewerEmptyTitle")}</h2>
                  <p class="prism-ext-welcome-desc">{tr("extraction.viewerEmptyDesc")}</p>
                  <div class="prism-ext-welcome-actions">
                    <button
                      type="button"
                      class="prism-btn-primary prism-btn-inline-icon prism-ext-hero-cta"
                      onClick={handleOpenStudioWindow}
                    >
                      <SlidersIcon size={14} />
                      <span>{tr("extraction.openStudioBtn")}</span>
                    </button>
                  </div>
                </div>

                {historySummaries.length > 0 && (
                  <div class="prism-ext-recent-section">
                    <div class="prism-ext-recent-head">
                      <span class="prism-ext-recent-title">
                        <HistoryIcon size={13} />
                        <span>{tr("extraction.historyRecentTitle")}</span>
                      </span>
                    </div>
                    <div class="prism-ext-recent-grid">
                      {historySummaries.slice(0, 6).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          class="prism-ext-recent-card"
                          onClick={() => handleSwitchViewerMatrix(item.id)}
                        >
                          <div class="prism-ext-recent-card-title" title={item.sourceLabel || item.title}>
                            {item.pinned && <PinIcon size={10} class="prism-ext-history-pin-mark" />}
                            <span>{item.sourceLabel || item.title}</span>
                          </div>
                          <div class="prism-ext-recent-card-meta">
                            <span>
                              {tr("extraction.historyMeta", {
                                papers: item.paperCount,
                                cols: item.columnCount,
                                cites: item.citationCount,
                              })}
                            </span>
                            <span>·</span>
                            <span>{formatRelativeTime(item.updatedAt, resolvedLocale)}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* Polished Pre-Extraction Welcome Stage */
              <div class="prism-ext-welcome-stage">
                <div class="prism-ext-welcome-card">
                  <span class="prism-ext-welcome-icon" aria-hidden="true">
                    <TableIcon size={24} />
                  </span>
                  <h2 class="prism-ext-welcome-title">{tr("extraction.welcomeTitle")}</h2>
                  <p class="prism-ext-welcome-desc">{tr("extraction.welcomeDesc")}</p>

                  <div
                    class={`prism-ext-welcome-summary ${selectedKeys.length >= 2 ? "is-ready" : ""}`}
                  >
                    <div class="prism-ext-welcome-metric">
                      <span class="prism-ext-welcome-metric-num">{selectedKeys.length}</span>
                      <span class="prism-ext-welcome-metric-lbl">
                        {tr("extraction.metricSelectedPapers")}
                      </span>
                    </div>
                    <span class="prism-ext-welcome-times" aria-hidden="true">
                      ×
                    </span>
                    <div class="prism-ext-welcome-metric">
                      <span class="prism-ext-welcome-metric-num">{columns.length}</span>
                      <span class="prism-ext-welcome-metric-lbl">
                        {tr("extraction.metricColumns")}
                      </span>
                    </div>
                  </div>

                  {selectedPapers.length > 0 ? (
                    <div class="prism-ext-welcome-chosen">
                      {selectedPapers.slice(0, 6).map((p) => (
                        <span key={p.itemKey} class="prism-ext-welcome-paper-pill" title={p.title}>
                          <FileTextIcon size={11} class="prism-ext-welcome-pill-icon" />
                          <span class="prism-ext-welcome-pill-text">{p.title}</span>
                          {!isRunning && (
                            <button
                              type="button"
                              class="prism-pill-remove"
                              title={tr("composer.removeItem", { name: p.title })}
                              onClick={() => handleTogglePaper(p.itemKey)}
                            >
                              <CloseIcon size={9} />
                            </button>
                          )}
                        </span>
                      ))}
                      {selectedPapers.length > 6 && (
                        <span class="prism-ext-welcome-more">
                          +{selectedPapers.length - 6}
                        </span>
                      )}
                    </div>
                  ) : (
                    <p class="prism-ext-welcome-hint">{tr("extraction.pickTwoHint")}</p>
                  )}

                  {selectedPapers.length === 1 && (
                    <div class="prism-ext-welcome-nudge">{tr("extraction.pickOneMoreHint")}</div>
                  )}

                  <div class="prism-ext-welcome-actions">
                    <button
                      type="button"
                      class="prism-btn-primary prism-btn-inline-icon prism-ext-hero-cta"
                      disabled={!canRun}
                      onClick={() => handleRunExtraction()}
                    >
                      <SparklesIcon size={14} />
                      <span>
                        {selectedKeys.length > 0
                          ? tr("extraction.runCompareCount", { count: selectedKeys.length })
                          : tr("extraction.extract")}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="prism-btn-secondary prism-btn-inline-icon prism-ext-hero-secondary"
                      onClick={() => setShowColumnModal(true)}
                    >
                      <SlidersIcon size={13} />
                      <span>{tr("extraction.editColumns")}</span>
                    </button>
                  </div>

                  <div class="prism-ext-welcome-presets">
                    <span class="prism-ext-welcome-presets-lbl">
                      {tr("extraction.presetsLabel")}
                    </span>
                    <div class="prism-ext-welcome-preset-chips">
                      {(["ml", "empirical", "survey"] as ExtractionColumnPresetId[]).map(
                        (presetId) => (
                          <button
                            key={presetId}
                            type="button"
                            class={`prism-ext-preset-chip ${activePresetId === presetId ? "is-active" : ""}`}
                            onClick={() => handleApplyPreset(presetId)}
                          >
                            {presetId === "ml"
                              ? tr("extraction.presetMl")
                              : presetId === "empirical"
                                ? tr("extraction.presetEmpirical")
                                : tr("extraction.presetSurvey")}
                          </button>
                        ),
                      )}
                    </div>
                  </div>
                </div>

                {historySummaries.length > 0 && (
                  <div class="prism-ext-recent-section">
                    <div class="prism-ext-recent-head">
                      <span class="prism-ext-recent-title">
                        <HistoryIcon size={13} />
                        <span>{tr("extraction.historyRecentTitle")}</span>
                      </span>
                      <button
                        type="button"
                        class="prism-link-btn"
                        onClick={() => {
                          setPickerCollapsed(false);
                          setSidebarView("history");
                        }}
                      >
                        {tr("extraction.navHistory", { count: historySummaries.length })}
                      </button>
                    </div>
                    <div class="prism-ext-recent-grid">
                      {historySummaries.slice(0, 4).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          class="prism-ext-recent-card"
                          onClick={() => handleLoadHistoryEntry(item.id)}
                        >
                          <div class="prism-ext-recent-card-title" title={item.sourceLabel || item.title}>
                            {item.pinned && <PinIcon size={10} class="prism-ext-history-pin-mark" />}
                            <span>{item.sourceLabel || item.title}</span>
                          </div>
                          <div class="prism-ext-recent-card-meta">
                            <span>
                              {tr("extraction.historyMeta", {
                                papers: item.paperCount,
                                cols: item.columnCount,
                                cites: item.citationCount,
                              })}
                            </span>
                            <span>·</span>
                            <span>{formatRelativeTime(item.updatedAt, resolvedLocale)}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Sticky Bottom Export Bar */}
            <footer class="prism-ext-win-footer">
              <div class="prism-ext-footer-left">
                {notice ? (
                  <span class={`prism-ext-toast ${notice.ok ? "is-ok" : "is-err"}`}>
                    {notice.message}
                  </span>
                ) : (
                  <span class="prism-ext-footer-hint">
                    {table && table.rows.length > 0
                      ? tr("extraction.footerReadyHint", {
                          done: table.completedCount,
                          total: table.totalCount,
                        })
                      : IS_VIEWER_MODE
                        ? tr("extraction.viewerEmptyDesc")
                        : tr("extraction.footerIdleHint")}
                  </span>
                )}
              </div>

              <div class={`prism-ext-footer-exports ${!hasMatrix || isRunning ? "is-idle" : ""}`}>
                <span class="prism-ext-export-label">{tr("extraction.exportLabel")}</span>
                <div class="prism-ext-export-group">
                  <button
                    type="button"
                    class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                    disabled={!hasMatrix || isRunning}
                    onClick={() => handleExport("csv")}
                  >
                    <DownloadIcon size={11} />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                    disabled={!hasMatrix || isRunning}
                    onClick={() => handleExport("xlsx")}
                  >
                    <DownloadIcon size={11} />
                    <span>Excel (.xlsx)</span>
                  </button>
                  <button
                    type="button"
                    class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                    disabled={!hasMatrix || isRunning}
                    onClick={() => handleExport("markdown")}
                  >
                    <DownloadIcon size={11} />
                    <span>Markdown</span>
                  </button>
                  <button
                    type="button"
                    class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                    disabled={!hasMatrix || isRunning}
                    onClick={() => handleExport("docx")}
                  >
                    <DownloadIcon size={11} />
                    <span>Word (.docx)</span>
                  </button>
                </div>
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                  disabled={!hasMatrix || isRunning}
                  title={tr("memory.saveToMemoryTooltip")}
                  onClick={handleSaveMatrixToMemory}
                >
                  <BookmarkIcon size={11} />
                  <span>{tr("memory.saveToMemoryShort")}</span>
                </button>
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                  disabled={
                    isRunning ||
                    ((table?.rows.length ?? 0) < 2 && selectedKeys.length < 2)
                  }
                  title={tr("radar.detectFromMatrixTooltip")}
                  onClick={handleDetectContradictions}
                >
                  <RadarIcon size={11} />
                  <span>{tr("radar.detectFromMatrixBtn")}</span>
                </button>
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                  disabled={
                    isRunning ||
                    ((table?.rows.length ?? 0) < 2 && selectedKeys.length < 2)
                  }
                  title={tr("researchGaps.fromMatrixTooltip")}
                  onClick={handleFindResearchGaps}
                >
                  <CompassGapIcon size={11} />
                  <span>{tr("researchGaps.fromMatrixBtn")}</span>
                </button>
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                  disabled={
                    isRunning ||
                    ((table?.rows.length ?? 0) === 0 && selectedKeys.length === 0)
                  }
                  title={tr("slides.createFromMatrixTooltip")}
                  onClick={handleCreateSlidesFromMatrix}
                >
                  <PresentationIcon size={11} />
                  <span>{tr("slides.createFromMatrixBtn")}</span>
                </button>
                <button
                  type="button"
                  class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                  disabled={
                    isRunning ||
                    ((table?.rows.length ?? 0) === 0 && selectedKeys.length === 0)
                  }
                  title={tr("benchmark.plotFromMatrixTooltip")}
                  onClick={handlePlotBenchmarkFromMatrix}
                >
                  <BenchmarkIcon size={11} />
                  <span>{tr("benchmark.plotFromMatrixBtn")}</span>
                </button>
                <span class="prism-ext-export-sep" aria-hidden="true" />
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-xs prism-btn-inline-icon prism-ext-zotero-note-btn"
                  disabled={!hasMatrix || isRunning}
                  title={tr("extraction.zoteroNoteTooltip")}
                  onClick={handleSaveAsZoteroNote}
                >
                  <NoteIcon size={11} />
                  <span>{tr("extraction.zoteroNote")}</span>
                </button>
              </div>
            </footer>
          </main>
        </div>

        {/* Centered Column Schema Editor Modal */}
        {!IS_VIEWER_MODE && showColumnModal && (
          <div
            class="prism-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={tr("extraction.colModalTitle")}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setShowColumnModal(false);
              }
            }}
          >
            <div class="prism-ext-col-modal">
              <div class="prism-ext-col-modal-head">
                <div>
                  <h3 class="prism-ext-col-modal-title">{tr("extraction.colModalTitle")}</h3>
                  <p class="prism-ext-col-modal-sub">{tr("extraction.colModalSubtitle")}</p>
                </div>
                <button
                  type="button"
                  class="prism-icon-btn"
                  title={tr("common.close")}
                  onClick={() => setShowColumnModal(false)}
                >
                  <CloseIcon size={15} />
                </button>
              </div>

              {/* Research Presets */}
              <div class="prism-ext-preset-row">
                <span class="prism-ext-preset-label">{tr("extraction.presetsLabel")}</span>
                <div class="prism-ext-preset-pills">
                  <button
                    type="button"
                    class={`prism-ext-preset-chip ${activePresetId === "ml" ? "is-active" : ""}`}
                    onClick={() => handleApplyPreset("ml")}
                  >
                    {tr("extraction.presetMl")}
                  </button>
                  <button
                    type="button"
                    class={`prism-ext-preset-chip ${activePresetId === "empirical" ? "is-active" : ""}`}
                    onClick={() => handleApplyPreset("empirical")}
                  >
                    {tr("extraction.presetEmpirical")}
                  </button>
                  <button
                    type="button"
                    class={`prism-ext-preset-chip ${activePresetId === "survey" ? "is-active" : ""}`}
                    onClick={() => handleApplyPreset("survey")}
                  >
                    {tr("extraction.presetSurvey")}
                  </button>
                </div>
              </div>

              {/* Add Column Row */}
              <div class="prism-ext-col-add-panel">
                <input
                  type="text"
                  class="prism-input prism-ext-modal-name-in"
                  placeholder={tr("extraction.columnNamePh")}
                  value={newColName}
                  onInput={(e) => setNewColName((e.currentTarget as HTMLInputElement).value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddColumn();
                    }
                  }}
                />
                <input
                  type="text"
                  class="prism-input prism-ext-modal-inst-in"
                  placeholder={tr("extraction.columnInstPh")}
                  value={newColInstruction}
                  onInput={(e) => setNewColInstruction((e.currentTarget as HTMLInputElement).value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddColumn();
                    }
                  }}
                />
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-xs prism-btn-inline-icon"
                  disabled={!newColName.trim() || columns.length >= 12}
                  onClick={handleAddColumn}
                >
                  <PlusIcon size={12} />
                  <span>{tr("common.add")}</span>
                </button>
              </div>

              {/* Editable Column Rows */}
              <div class="prism-ext-col-modal-list">
                {columns.map((col, idx) => (
                  <div key={col.id} class="prism-ext-col-modal-row">
                    <div class="prism-ext-col-order-btns">
                      <button
                        type="button"
                        class="prism-icon-btn"
                        disabled={idx === 0}
                        title={tr("extraction.moveUp")}
                        onClick={() => handleMoveColumn(idx, -1)}
                      >
                        <ChevronUpIcon size={11} />
                      </button>
                      <button
                        type="button"
                        class="prism-icon-btn"
                        disabled={idx === columns.length - 1}
                        title={tr("extraction.moveDown")}
                        onClick={() => handleMoveColumn(idx, 1)}
                      >
                        <ChevronDownIcon size={11} />
                      </button>
                    </div>
                    <input
                      type="text"
                      class="prism-input prism-ext-modal-name-in"
                      value={col.name}
                      onInput={(e) => {
                        const nextName = (e.currentTarget as HTMLInputElement).value;
                        setColumns((prev) =>
                          prev.map((c) => (c.id === col.id ? { ...c, name: nextName } : c)),
                        );
                      }}
                    />
                    <input
                      type="text"
                      class="prism-input prism-ext-modal-inst-in"
                      value={col.instruction}
                      onInput={(e) => {
                        const nextInst = (e.currentTarget as HTMLInputElement).value;
                        setColumns((prev) =>
                          prev.map((c) => (c.id === col.id ? { ...c, instruction: nextInst } : c)),
                        );
                      }}
                    />
                    <button
                      type="button"
                      class="prism-icon-btn is-danger"
                      disabled={columns.length <= 1}
                      title={tr("extraction.deleteColumn")}
                      onClick={() => setColumns((prev) => prev.filter((c) => c.id !== col.id))}
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                ))}
              </div>

              <div class="prism-ext-col-modal-foot">
                <span class="prism-ext-col-modal-count">
                  {tr("extraction.columnsLimitHint", { count: columns.length, max: 12 })}
                </span>
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-xs"
                  onClick={() => setShowColumnModal(false)}
                >
                  {tr("common.done")}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Centered Clear History Confirmation Modal */}
        {!IS_VIEWER_MODE && showClearHistoryModal && (
          <div
            class="prism-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={tr("extraction.historyClearModalTitle")}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setShowClearHistoryModal(false);
              }
            }}
          >
            <div class="prism-modal-card">
              <h3 class="prism-modal-title">{tr("extraction.historyClearModalTitle")}</h3>
              <p class="prism-modal-desc">
                {tr("extraction.historyClearModalDesc", { count: historySummaries.length })}
              </p>
              <div class="prism-modal-actions">
                <button
                  type="button"
                  class="prism-btn-mini"
                  onClick={() => setShowClearHistoryModal(false)}
                >
                  {tr("common.cancel")}
                </button>
                <button
                  type="button"
                  class="prism-btn-mini is-danger"
                  onClick={handleConfirmClearHistory}
                >
                  {tr("extraction.historyClearConfirm")}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </I18nProvider>
  );
}
