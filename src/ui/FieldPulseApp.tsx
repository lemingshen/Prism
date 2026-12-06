import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  ALL_FIELD_PULSE_SOURCES,
  DEFAULT_FIELD_PULSE_CONFIG,
  FOCUS_PRESET_WEIGHTS,
  MAX_WATCHED_COLLECTIONS,
  getEffectiveRankingWeights,
} from "../core/fieldPulse";
import {
  createTranslator,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type I18nKey,
  type UiLocalePreference,
} from "../core/i18n";
import {
  BRIDGE_CHANNEL,
  type ApprovalProposal,
  type FieldPulseAutoCheckIntervalDays,
  type FieldPulseConfig,
  type FieldPulseDigestItem,
  type FieldPulseDismissReason,
  type FieldPulseFocusPreset,
  type FieldPulseInitContext,
  type FieldPulseLookbackDays,
  type FieldPulseScanProgress,
  type FieldPulseSourceId,
  type HostToUiMessage,
  type ThemeSnapshot,
  type UiToHostMessage,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { ApprovalCard } from "./components/ApprovalCard";
import {
  BookmarkIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  DownloadIcon,
  ExternalWindowIcon,
  FieldPulseIcon,
  FolderIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShieldCheckIcon,
  SlidersIcon,
  SparklesIcon,
  ThumbUpIcon,
  TrashIcon,
  UndoIcon,
} from "./components/Icons";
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
      target.postMessage({ ...message, sourceKind: "fieldPulse", token: BRIDGE_TOKEN }, "*");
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

function applyUiFontSize(px: number): void {
  const clamped = Math.max(11, Math.min(18, Math.round(px)));
  const root = document.documentElement;
  root.style.setProperty("--prism-ui-font-size", `${clamped}px`);
  root.style.setProperty("--prism-ui-scale", String(clamped / 13));
}

type FeedViewTab = "fresh" | "cites" | "oa" | "saved" | "dismissed";
type FeedSortMode = "relevance" | "date" | "cites" | "citations";

const SOURCE_LABELS: Record<FieldPulseSourceId, string> = {
  openalex: "OpenAlex",
  arxiv: "arXiv",
  semantic_scholar: "Semantic Scholar",
  pubmed: "PubMed",
};

const DISMISS_REASON_KEY: Record<FieldPulseDismissReason, I18nKey> = {
  off_topic: "fieldPulse.reason.off_topic",
  already_know: "fieldPulse.reason.already_know",
  too_broad: "fieldPulse.reason.too_broad",
  wrong_subfield: "fieldPulse.reason.wrong_subfield",
  other: "fieldPulse.reason.other",
};

function formatRelativeAge(
  isoDate: string | undefined,
  year: number | undefined,
  tr: (key: I18nKey, vars?: Record<string, string | number>) => string,
): string {
  if (isoDate) {
    const ms = Date.parse(isoDate);
    if (Number.isFinite(ms)) {
      const days = Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));
      if (days === 0) return tr("fieldPulse.today");
      if (days < 30) return tr("fieldPulse.daysAgo", { days });
      return isoDate.slice(0, 10);
    }
    return isoDate.slice(0, 10);
  }
  return year ? String(year) : "";
}

function formatLastChecked(ts: number | undefined, locale: string): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleString(locale || undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function FieldPulseApp(): JSX.Element {
  const [localePref, setLocalePref] = useState<UiLocalePreference>("auto");
  const resolvedLocale = useMemo(() => resolveUiLocale(localePref), [localePref]);
  const tr = useMemo(() => createTranslator(resolvedLocale), [resolvedLocale]);

  const [initCtx, setInitCtx] = useState<FieldPulseInitContext | null>(null);
  const [config, setConfig] = useState<FieldPulseConfig>(DEFAULT_FIELD_PULSE_CONFIG);
  const [scanProgress, setScanProgress] = useState<FieldPulseScanProgress | null>(null);
  const [activeScanRequestId, setActiveScanRequestId] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  // Feed UI state
  const [viewTab, setViewTab] = useState<FeedViewTab>("fresh");
  const [sortMode, setSortMode] = useState<FeedSortMode>("relevance");
  const [collectionFilter, setCollectionFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [collectionSearch, setCollectionSearch] = useState("");
  const [expandedBreakdownIds, setExpandedBreakdownIds] = useState<Record<string, boolean>>({});
  const [expandedAbstractIds, setExpandedAbstractIds] = useState<Record<string, boolean>>({});
  const [dismissMenuPaperId, setDismissMenuPaperId] = useState<string | null>(null);
  const [selectedImportIds, setSelectedImportIds] = useState<Record<string, boolean>>({});
  const [showFingerprintPanel, setShowFingerprintPanel] = useState(false);
  const [showCustomSliders, setShowCustomSliders] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);

  // Personalization chip inputs
  const [boostInput, setBoostInput] = useState("");
  const [mutedInput, setMutedInput] = useState("");
  const [authorInput, setAuthorInput] = useState("");
  const [venueInput, setVenueInput] = useState("");

  // Inline OA Import Approval Card state
  const [importPreparing, setImportPreparing] = useState(false);
  const [importProposal, setImportProposal] = useState<ApprovalProposal | null>(null);
  const [importProposalPaperIds, setImportProposalPaperIds] = useState<string[]>([]);
  const [importError, setImportError] = useState<string | null>(null);

  const trRef = useRef(tr);
  trRef.current = tr;
  const activeScanRef = useRef<string | null>(null);
  activeScanRef.current = activeScanRequestId;
  const restoreTimerRef = useRef<number | null>(null);
  const isScanning = Boolean(activeScanRequestId) || Boolean(initCtx?.isScanning);

  const saveConfigAndSync = useCallback((nextConfig: FieldPulseConfig, rerankCached = true) => {
    setConfig(nextConfig);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:saveFieldPulseConfig",
      config: nextConfig,
      rerankCached,
    });
  }, []);

  const triggerScan = useCallback(
    (overrideConfig?: FieldPulseConfig) => {
      const cfg = overrideConfig ?? config;
      if (cfg.watchedCollectionKeys.length === 0) {
        setScanError(tr("fieldPulse.selectCollectionFirst"));
        return;
      }
      const requestId = `fp-scan-${createUuid().slice(0, 10)}`;
      setScanError(null);
      setActiveScanRequestId(requestId);
      setScanProgress({
        requestId,
        phase: "fingerprinting",
        percent: 8,
        detail: tr("fieldPulse.phase.fingerprinting"),
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runFieldPulseScan",
        requestId,
        configOverride: cfg,
      });
    },
    [config, tr],
  );

  const cancelScan = useCallback(() => {
    if (!activeScanRequestId) return;
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelFieldPulseScan",
      requestId: activeScanRequestId,
    });
    setActiveScanRequestId(null);
    setScanProgress(null);
  }, [activeScanRequestId]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostToUiMessage | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) return;

      switch (data.type) {
        case "host:init":
          if (data.theme) applyThemeSnapshot(data.theme);
          if (typeof data.uiFontSize === "number") applyUiFontSize(data.uiFontSize);
          if (data.uiLocale) setLocalePref(sanitizeUiLocalePreference(data.uiLocale));
          break;
        case "host:themeUpdated":
          applyThemeSnapshot(data.theme);
          break;
        case "host:providersUpdated":
          if (typeof data.uiFontSize === "number") applyUiFontSize(data.uiFontSize);
          if (data.uiLocale) setLocalePref(sanitizeUiLocalePreference(data.uiLocale));
          break;
        case "host:fieldPulseInitContext": {
          const ctx = data.context;
          setInitCtx(ctx);
          setConfig(ctx.config);
          if (ctx.config.personalization.focusPreset === "custom") {
            setShowCustomSliders(true);
          }
          if (
            ctx.autoScanOnOpen &&
            ctx.config.watchedCollectionKeys.length > 0 &&
            !ctx.isScanning &&
            !activeScanRef.current
          ) {
            const requestId = `fp-scan-${createUuid().slice(0, 10)}`;
            activeScanRef.current = requestId;
            setActiveScanRequestId(requestId);
            setScanError(null);
            setScanProgress({
              requestId,
              phase: "fingerprinting",
              percent: 8,
              detail: trRef.current("fieldPulse.phase.fingerprinting"),
            });
            postToHost({
              channel: BRIDGE_CHANNEL,
              type: "ui:runFieldPulseScan",
              requestId,
              configOverride: ctx.config,
            });
          }
          break;
        }
        case "host:fieldPulseScanProgress": {
          setScanProgress(data.progress);
          break;
        }
        case "host:fieldPulseScanResult": {
          activeScanRef.current = null;
          setActiveScanRequestId(null);
          setScanProgress(null);
          if (!data.ok) {
            if (!data.aborted) {
              setScanError(data.error ?? trRef.current("fieldPulse.scanFailed"));
            }
          } else {
            setScanError(null);
            setCollectionFilter("all");
            setInitCtx((prev) =>
              prev
                ? {
                    ...prev,
                    digest: data.digest ?? prev.digest,
                    tasteSummary: data.tasteSummary ?? prev.tasteSummary,
                    lastCheckedAt: data.digest?.generatedAt ?? Date.now(),
                    unreadCount: 0,
                    isScanning: false,
                  }
                : prev,
            );
            setViewTab("fresh");
          }
          break;
        }
        case "host:fieldPulseImportProposal": {
          setImportPreparing(false);
          if (data.ok && data.proposal) {
            setImportProposal(data.proposal);
            setImportProposalPaperIds(data.paperIds);
            setImportError(null);
          } else {
            setImportError(data.error ?? trRef.current("fieldPulse.importPrepFailed"));
          }
          break;
        }
        case "host:fieldPulseImportCommitted": {
          setImportProposal(data.proposal);
          if (data.error) setImportError(data.error);
          else {
            setImportError(null);
            setSelectedImportIds({});
            setInitCtx((prev) => {
              if (!prev) return prev;
              const nextDigest = prev.digest
                ? {
                    ...prev.digest,
                    items: prev.digest.items.map((item) => {
                      const key = data.importedItemKeys[item.id];
                      return key ? { ...item, importedItemKey: key, liked: true } : item;
                    }),
                  }
                : prev.digest;
              const nextBookmarks = prev.bookmarkedPapers.map((bm) => {
                const key = data.importedItemKeys[bm.item.id];
                return key
                  ? { ...bm, item: { ...bm.item, importedItemKey: key, liked: true } }
                  : bm;
              });
              return {
                ...prev,
                digest: nextDigest,
                bookmarkedPapers: nextBookmarks,
                tasteSummary: data.tasteSummary ?? prev.tasteSummary,
              };
            });
          }
          break;
        }
        case "host:fieldPulseImportUndone": {
          setImportProposal(data.proposal);
          const reverted = new Set(data.revertedPaperIds);
          setInitCtx((prev) => {
            if (!prev) return prev;
            const stripKey = (item: FieldPulseDigestItem): FieldPulseDigestItem => {
              if (!reverted.has(item.id)) return item;
              const copy = { ...item };
              delete copy.importedItemKey;
              return copy;
            };
            return {
              ...prev,
              digest: prev.digest
                ? { ...prev.digest, items: prev.digest.items.map(stripKey) }
                : prev.digest,
              bookmarkedPapers: prev.bookmarkedPapers.map((bm) => ({
                ...bm,
                item: stripKey(bm.item),
              })),
            };
          });
          break;
        }
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:ready" });
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:fieldPulseMarkViewed" });
    return () => {
      window.removeEventListener("message", onMessage);
      if (restoreTimerRef.current !== null) {
        window.clearTimeout(restoreTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    document.title = tr("fieldPulse.windowTitle");
  }, [tr]);

  useEffect(() => {
    if (!dismissMenuPaperId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDismissMenuPaperId(null);
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || !target.closest(".prism-pulse-dismiss-wrap")) {
        setDismissMenuPaperId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [dismissMenuPaperId]);

  // Collection selection handler (max 5, auto-excludes protected collections)
  const toggleWatchedCollection = (colKey: string) => {
    const col = initCtx?.collections.find((c) => c.key === colKey);
    if (!col || col.isProtected) return;
    const exists = config.watchedCollectionKeys.includes(colKey);
    let nextWatched: string[];
    if (exists) {
      nextWatched = config.watchedCollectionKeys.filter((k) => k !== colKey);
    } else {
      if (config.watchedCollectionKeys.length >= MAX_WATCHED_COLLECTIONS) return;
      nextWatched = [...config.watchedCollectionKeys, colKey];
    }
    saveConfigAndSync(
      {
        ...config,
        watchedCollectionKeys: nextWatched,
        autoCheckEnabled: nextWatched.length > 0 ? config.autoCheckEnabled : false,
      },
      false,
    );
  };

  const setLookbackDays = (days: FieldPulseLookbackDays) => {
    saveConfigAndSync({ ...config, lookbackDays: days }, false);
  };

  const toggleSource = (source: FieldPulseSourceId) => {
    const active = config.enabledSources.includes(source);
    let next = active
      ? config.enabledSources.filter((s) => s !== source)
      : [...config.enabledSources, source];
    if (next.length === 0) next = [source]; // Keep at least 1 source
    saveConfigAndSync({ ...config, enabledSources: next }, false);
  };

  const setFocusPreset = (preset: FieldPulseFocusPreset) => {
    const nextWeights =
      preset === "custom"
        ? getEffectiveRankingWeights(config.personalization)
        : { ...FOCUS_PRESET_WEIGHTS[preset] };
    if (preset === "custom") setShowCustomSliders(true);
    saveConfigAndSync({
      ...config,
      personalization: {
        ...config.personalization,
        focusPreset: preset,
        weights: nextWeights,
      },
    });
  };

  const updateWeight = (
    field: "topicSemantic" | "citationLink" | "authorVenue" | "recencyImpact",
    value: number,
  ) => {
    saveConfigAndSync({
      ...config,
      personalization: {
        ...config.personalization,
        focusPreset: "custom",
        weights: {
          ...getEffectiveRankingWeights(config.personalization),
          [field]: value,
        },
      },
    });
  };

  const addChipToPersonalization = (
    field: "boostTopics" | "mutedTopics" | "followedAuthors" | "preferredVenues",
    raw: string,
  ) => {
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (!cleaned) return;
    const current = config.personalization[field];
    if (current.some((v) => v.toLowerCase() === cleaned.toLowerCase())) return;
    saveConfigAndSync({
      ...config,
      personalization: {
        ...config.personalization,
        [field]: [...current, cleaned].slice(0, 24),
      },
    });
  };

  const removeChipFromPersonalization = (
    field: "boostTopics" | "mutedTopics" | "followedAuthors" | "preferredVenues",
    value: string,
  ) => {
    saveConfigAndSync({
      ...config,
      personalization: {
        ...config.personalization,
        [field]: config.personalization[field].filter((v) => v !== value),
      },
    });
  };

  const sendFeedback = (
    action: "like" | "unlike" | "dismiss" | "restore_dismissed" | "bookmark" | "unbookmark",
    paperId: string,
    item?: FieldPulseDigestItem,
    reason?: FieldPulseDismissReason,
  ) => {
    setDismissMenuPaperId(null);
    if (action === "restore_dismissed") {
      setRestoreNotice(tr("fieldPulse.restoredNotice"));
      if (restoreTimerRef.current !== null) {
        window.clearTimeout(restoreTimerRef.current);
      }
      restoreTimerRef.current = window.setTimeout(() => {
        setRestoreNotice(null);
      }, 4000);
    }
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:fieldPulseFeedback",
      action,
      paperId,
      item,
      reason,
    });
  };

  const handleProposeImport = (items: FieldPulseDigestItem[]) => {
    if (items.length === 0) return;
    const requestId = `fp-imp-${createUuid().slice(0, 10)}`;
    setImportPreparing(true);
    setImportError(null);
    setImportProposal(null);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:fieldPulseProposeImport",
      requestId,
      items,
    });
  };

  const digest = initCtx?.digest ?? null;
  const allDigestItems = useMemo(() => digest?.items ?? [], [digest]);
  const bookmarkedPapers = useMemo(() => initCtx?.bookmarkedPapers ?? [], [initCtx]);
  const dismissedPapers = useMemo(() => initCtx?.dismissedPapers ?? [], [initCtx]);

  // Suggestions derived from active collection fingerprints for 1-click personalization pills
  const suggestedKeywords = useMemo(() => {
    if (!digest) return [];
    const existing = new Set(
      [...config.personalization.boostTopics, ...config.personalization.mutedTopics].map((s) =>
        s.toLowerCase(),
      ),
    );
    const out: string[] = [];
    for (const fp of digest.fingerprints) {
      for (const kw of fp.topKeywords.slice(0, 6)) {
        if (!existing.has(kw.term.toLowerCase()) && !out.includes(kw.term)) {
          out.push(kw.term);
        }
      }
    }
    return out.slice(0, 6);
  }, [digest, config.personalization.boostTopics, config.personalization.mutedTopics]);

  const suggestedAuthors = useMemo(() => {
    if (!digest) return [];
    const existing = new Set(
      config.personalization.followedAuthors.map((s) => s.toLowerCase()),
    );
    const out: string[] = [];
    for (const fp of digest.fingerprints) {
      for (const a of fp.topAuthors.slice(0, 4)) {
        if (!existing.has(a.name.toLowerCase()) && !out.includes(a.name)) {
          out.push(a.name);
        }
      }
    }
    return out.slice(0, 5);
  }, [digest, config.personalization.followedAuthors]);

  const filteredCollections = useMemo(() => {
    const all = initCtx?.collections ?? [];
    const q = collectionSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (c) => c.name.toLowerCase().includes(q) || c.path.toLowerCase().includes(q),
    );
  }, [initCtx?.collections, collectionSearch]);

  const counts = useMemo(() => {
    return {
      fresh: allDigestItems.length,
      cites: allDigestItems.filter((i) => i.citesLibraryPapers.length > 0).length,
      oa: allDigestItems.filter((i) => Boolean(i.openAccessPdfUrl)).length,
      saved: bookmarkedPapers.length,
      dismissed: dismissedPapers.length,
    };
  }, [allDigestItems, bookmarkedPapers.length, dismissedPapers.length]);

  const visibleItems = useMemo((): FieldPulseDigestItem[] => {
    let base: FieldPulseDigestItem[] =
      viewTab === "saved" ? bookmarkedPapers.map((b) => b.item) : [...allDigestItems];

    if (viewTab === "cites") {
      base = base.filter((i) => i.citesLibraryPapers.length > 0);
    } else if (viewTab === "oa") {
      base = base.filter((i) => Boolean(i.openAccessPdfUrl));
    }

    if (collectionFilter !== "all" && viewTab !== "saved") {
      base = base.filter(
        (i) =>
          i.matchedCollectionKey === collectionFilter ||
          i.matchedCollectionKeys.includes(collectionFilter),
      );
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      base = base.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          (i.abstractText ?? "").toLowerCase().includes(q) ||
          i.authors.some((a) => a.toLowerCase().includes(q)) ||
          i.matchedKeywords.some((k) => k.toLowerCase().includes(q)) ||
          i.whyItMatters.toLowerCase().includes(q),
      );
    }

    base.sort((a, b) => {
      if (sortMode === "date") {
        return (Date.parse(b.publishedDate ?? "") || 0) - (Date.parse(a.publishedDate ?? "") || 0);
      }
      if (sortMode === "cites") {
        return (
          b.citesLibraryPapers.length - a.citesLibraryPapers.length ||
          b.relevanceScore - a.relevanceScore
        );
      }
      if (sortMode === "citations") {
        return (b.citationCount ?? 0) - (a.citationCount ?? 0) || b.relevanceScore - a.relevanceScore;
      }
      return b.relevanceScore - a.relevanceScore;
    });
    return base;
  }, [allDigestItems, bookmarkedPapers, viewTab, collectionFilter, searchQuery, sortMode]);

  const selectedItemsForBatch = useMemo(
    () => visibleItems.filter((i) => selectedImportIds[i.id] && !i.importedItemKey),
    [visibleItems, selectedImportIds],
  );

  const effectiveWeights = useMemo(
    () => getEffectiveRankingWeights(config.personalization),
    [config.personalization],
  );

  const cadenceOptions = useMemo(
    () => [
      { value: "3", label: tr("fieldPulse.cadence3d") },
      { value: "7", label: tr("fieldPulse.cadence7d") },
      { value: "14", label: tr("fieldPulse.cadence14d") },
    ],
    [tr],
  );

  const sortOptions = useMemo(
    () => [
      { value: "relevance", label: tr("fieldPulse.sortRelevance") },
      { value: "date", label: tr("fieldPulse.sortRecent") },
      { value: "cites", label: tr("fieldPulse.sortCitesLibrary") },
      { value: "citations", label: tr("fieldPulse.sortMostCited") },
    ],
    [tr],
  );

  const renderScoreClass = (score: number): string => {
    if (score >= 82) return "is-high";
    if (score >= 62) return "is-mid";
    return "is-low";
  };

  return (
    <I18nProvider locale={resolvedLocale}>
      <div class="prism-pulse-shell">
        {/* ── Top Header Bar ──────────────────────────────────────────────────── */}
        <header class="prism-pulse-topbar">
          <div class="prism-pulse-brand">
            <span class="prism-pulse-brand-icon" aria-hidden="true">
              <FieldPulseIcon size={16} />
            </span>
            <div class="prism-pulse-brand-copy">
              <h1 class="prism-pulse-title">{tr("fieldPulse.title")}</h1>
              <span class="prism-pulse-subtitle">{tr("fieldPulse.subtitle")}</span>
            </div>
            <span class="prism-pulse-badge is-zero-key">{tr("fieldPulse.zeroKeyBadge")}</span>
            {initCtx?.hasSemanticIndex && (
              <span
                class="prism-pulse-badge is-semantic"
                title={initCtx.semanticEmbeddingModel ?? ""}
              >
                <SparklesIcon size={11} />
                <span>{tr("fieldPulse.semanticCentroidBadge")}</span>
              </span>
            )}
          </div>

          <div class="prism-pulse-topbar-controls">
            <div
              class="prism-pulse-segmented"
              role="group"
              aria-label={tr("fieldPulse.lookbackLabel")}
            >
              {([7, 14, 30] as FieldPulseLookbackDays[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  class={`prism-pulse-seg-btn ${config.lookbackDays === d ? "is-active" : ""}`}
                  onClick={() => setLookbackDays(d)}
                >
                  {tr("fieldPulse.daysShort", { days: d })}
                </button>
              ))}
            </div>

            <div class="prism-pulse-search-wrap">
              <SearchIcon size={13} class="prism-pulse-search-icon" />
              <input
                type="search"
                class="prism-pulse-search-input"
                placeholder={tr("fieldPulse.searchDigestPlaceholder")}
                value={searchQuery}
                onInput={(e) => setSearchQuery((e.currentTarget as HTMLInputElement).value)}
              />
            </div>

            {isScanning ? (
              <button
                type="button"
                class="prism-btn-secondary prism-pulse-scan-btn"
                onClick={cancelScan}
              >
                <CloseIcon size={13} />
                <span>{tr("common.cancel")}</span>
              </button>
            ) : (
              <button
                type="button"
                class="prism-btn-primary prism-pulse-scan-btn"
                disabled={config.watchedCollectionKeys.length === 0}
                onClick={() => triggerScan()}
              >
                <RefreshIcon size={13} />
                <span>{tr("fieldPulse.scanNowBtn")}</span>
              </button>
            )}
          </div>
        </header>

        {/* ── Main 2-Pane Workspace ───────────────────────────────────────────── */}
        <div class="prism-pulse-body">
          {/* ── Left Personalization & Radar Control Rail ─────────────────────── */}
          <aside class="prism-pulse-rail">
            {/* 1. Watched Collections (1-5, auto-excluding Privacy-protected) */}
            <section class="prism-pulse-rail-card">
              <div class="prism-pulse-rail-head">
                <span class="prism-pulse-rail-title">
                  <FolderIcon size={13} />
                  <span>{tr("fieldPulse.watchedCollectionsTitle")}</span>
                </span>
                <span class="prism-pulse-count-pill">
                  {config.watchedCollectionKeys.length} / {MAX_WATCHED_COLLECTIONS}
                </span>
              </div>
              <p class="prism-pulse-rail-hint">{tr("fieldPulse.watchedCollectionsHint")}</p>

              {(initCtx?.collections.length ?? 0) > 6 && (
                <input
                  type="search"
                  class="prism-pulse-mini-input"
                  placeholder={tr("fieldPulse.filterCollectionsPlaceholder")}
                  value={collectionSearch}
                  onInput={(e) => setCollectionSearch((e.currentTarget as HTMLInputElement).value)}
                />
              )}

              <div class="prism-pulse-col-list">
                {filteredCollections.length === 0 ? (
                  <div class="prism-pulse-col-empty">{tr("fieldPulse.noCollections")}</div>
                ) : (
                  filteredCollections.map((col) => {
                    const checked = config.watchedCollectionKeys.includes(col.key);
                    const atLimit =
                      !checked && config.watchedCollectionKeys.length >= MAX_WATCHED_COLLECTIONS;
                    return (
                      <button
                        key={col.key}
                        type="button"
                        class={`prism-pulse-col-row ${checked ? "is-selected" : ""} ${col.isProtected ? "is-protected" : ""}`}
                        disabled={col.isProtected || atLimit}
                        title={col.isProtected ? tr("fieldPulse.protectedColTooltip") : col.path}
                        onClick={() => toggleWatchedCollection(col.key)}
                      >
                        <span class="prism-pulse-col-check" aria-hidden="true">
                          {col.isProtected ? (
                            <ShieldCheckIcon size={12} />
                          ) : checked ? (
                            <CheckIcon size={11} />
                          ) : null}
                        </span>
                        <span class="prism-pulse-col-name">{col.path}</span>
                        <span class="prism-pulse-col-meta">
                          {col.isProtected
                            ? tr("fieldPulse.protectedShort")
                            : tr("fieldPulse.publicCount", { count: col.publicItemCount })}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </section>

            {/* 2. Personalization Focus & Weight Sliders */}
            <section class="prism-pulse-rail-card">
              <div class="prism-pulse-rail-head">
                <span class="prism-pulse-rail-title">
                  <SlidersIcon size={13} />
                  <span>{tr("fieldPulse.personalizationTitle")}</span>
                </span>
                <button
                  type="button"
                  class="prism-pulse-inline-link"
                  onClick={() => setShowCustomSliders((v) => !v)}
                >
                  {showCustomSliders
                    ? tr("fieldPulse.hideWeights")
                    : tr("fieldPulse.tuneWeights")}
                </button>
              </div>

              <div class="prism-pulse-preset-grid">
                {(
                  [
                    { id: "balanced", label: tr("fieldPulse.preset.balanced") },
                    { id: "citation_radar", label: tr("fieldPulse.preset.citationRadar") },
                    { id: "deep_niche", label: tr("fieldPulse.preset.deepNiche") },
                    { id: "broad_discovery", label: tr("fieldPulse.preset.broadDiscovery") },
                  ] as Array<{ id: FieldPulseFocusPreset; label: string }>
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    class={`prism-pulse-preset-chip ${config.personalization.focusPreset === preset.id ? "is-active" : ""}`}
                    onClick={() => setFocusPreset(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {showCustomSliders && (
                <div class="prism-pulse-sliders">
                  {(
                    [
                      {
                        key: "topicSemantic" as const,
                        label: tr("fieldPulse.weight.topic"),
                        val: effectiveWeights.topicSemantic,
                      },
                      {
                        key: "citationLink" as const,
                        label: tr("fieldPulse.weight.citations"),
                        val: effectiveWeights.citationLink,
                      },
                      {
                        key: "authorVenue" as const,
                        label: tr("fieldPulse.weight.authorVenue"),
                        val: effectiveWeights.authorVenue,
                      },
                      {
                        key: "recencyImpact" as const,
                        label: tr("fieldPulse.weight.recency"),
                        val: effectiveWeights.recencyImpact,
                      },
                    ]
                  ).map((row) => (
                    <div key={row.key} class="prism-pulse-slider-row">
                      <div class="prism-pulse-slider-head">
                        <span>{row.label}</span>
                        <span class="prism-pulse-slider-val">{row.val}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={row.val}
                        class="prism-pulse-range"
                        onInput={(e) =>
                          updateWeight(row.key, Number((e.currentTarget as HTMLInputElement).value))
                        }
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Boost Topics (+) */}
              <div class="prism-pulse-chip-group">
                <span class="prism-pulse-chip-label">{tr("fieldPulse.boostTopicsLabel")}</span>
                <div class="prism-pulse-chip-input-row">
                  <input
                    type="text"
                    class="prism-pulse-mini-input"
                    placeholder={tr("fieldPulse.boostTopicsPlaceholder")}
                    value={boostInput}
                    onInput={(e) => setBoostInput((e.currentTarget as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addChipToPersonalization("boostTopics", boostInput);
                        setBoostInput("");
                      }
                    }}
                  />
                  <button
                    type="button"
                    class="prism-pulse-mini-add"
                    aria-label={tr("common.add")}
                    onClick={() => {
                      addChipToPersonalization("boostTopics", boostInput);
                      setBoostInput("");
                    }}
                  >
                    <PlusIcon size={12} />
                  </button>
                </div>
                {config.personalization.boostTopics.length > 0 && (
                  <div class="prism-pulse-chip-wrap">
                    {config.personalization.boostTopics.map((topic) => (
                      <span key={topic} class="prism-pulse-tag is-boost">
                        <span>+ {topic}</span>
                        <button
                          type="button"
                          class="prism-pulse-tag-rm"
                          aria-label={tr("common.remove")}
                          onClick={() => removeChipFromPersonalization("boostTopics", topic)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {suggestedKeywords.length > 0 && (
                  <div class="prism-pulse-suggestions">
                    <span class="prism-pulse-sug-label">{tr("fieldPulse.suggestedLabel")}</span>
                    {suggestedKeywords.slice(0, 4).map((kw) => (
                      <button
                        key={kw}
                        type="button"
                        class="prism-pulse-sug-btn"
                        onClick={() => addChipToPersonalization("boostTopics", kw)}
                      >
                        + {kw}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Muted Topics (-) */}
              <div class="prism-pulse-chip-group">
                <span class="prism-pulse-chip-label">{tr("fieldPulse.mutedTopicsLabel")}</span>
                <div class="prism-pulse-chip-input-row">
                  <input
                    type="text"
                    class="prism-pulse-mini-input"
                    placeholder={tr("fieldPulse.mutedTopicsPlaceholder")}
                    value={mutedInput}
                    onInput={(e) => setMutedInput((e.currentTarget as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addChipToPersonalization("mutedTopics", mutedInput);
                        setMutedInput("");
                      }
                    }}
                  />
                  <button
                    type="button"
                    class="prism-pulse-mini-add"
                    aria-label={tr("common.add")}
                    onClick={() => {
                      addChipToPersonalization("mutedTopics", mutedInput);
                      setMutedInput("");
                    }}
                  >
                    <PlusIcon size={12} />
                  </button>
                </div>
                {config.personalization.mutedTopics.length > 0 && (
                  <div class="prism-pulse-chip-wrap">
                    {config.personalization.mutedTopics.map((topic) => (
                      <span key={topic} class="prism-pulse-tag is-mute">
                        <span>− {topic}</span>
                        <button
                          type="button"
                          class="prism-pulse-tag-rm"
                          aria-label={tr("common.remove")}
                          onClick={() => removeChipFromPersonalization("mutedTopics", topic)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Followed Authors */}
              <div class="prism-pulse-chip-group">
                <span class="prism-pulse-chip-label">{tr("fieldPulse.followedAuthorsLabel")}</span>
                <div class="prism-pulse-chip-input-row">
                  <input
                    type="text"
                    class="prism-pulse-mini-input"
                    placeholder={tr("fieldPulse.followedAuthorsPlaceholder")}
                    value={authorInput}
                    onInput={(e) => setAuthorInput((e.currentTarget as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addChipToPersonalization("followedAuthors", authorInput);
                        setAuthorInput("");
                      }
                    }}
                  />
                  <button
                    type="button"
                    class="prism-pulse-mini-add"
                    aria-label={tr("common.add")}
                    onClick={() => {
                      addChipToPersonalization("followedAuthors", authorInput);
                      setAuthorInput("");
                    }}
                  >
                    <PlusIcon size={12} />
                  </button>
                </div>
                {config.personalization.followedAuthors.length > 0 && (
                  <div class="prism-pulse-chip-wrap">
                    {config.personalization.followedAuthors.map((author) => (
                      <span key={author} class="prism-pulse-tag is-author">
                        <span>{author}</span>
                        <button
                          type="button"
                          class="prism-pulse-tag-rm"
                          aria-label={tr("common.remove")}
                          onClick={() => removeChipFromPersonalization("followedAuthors", author)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {suggestedAuthors.length > 0 && (
                  <div class="prism-pulse-suggestions">
                    <span class="prism-pulse-sug-label">{tr("fieldPulse.suggestedLabel")}</span>
                    {suggestedAuthors.slice(0, 3).map((a) => (
                      <button
                        key={a}
                        type="button"
                        class="prism-pulse-sug-btn"
                        onClick={() => addChipToPersonalization("followedAuthors", a)}
                      >
                        + {a}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Preferred Venues */}
              <div class="prism-pulse-chip-group">
                <span class="prism-pulse-chip-label">{tr("fieldPulse.preferredVenuesLabel")}</span>
                <div class="prism-pulse-chip-input-row">
                  <input
                    type="text"
                    class="prism-pulse-mini-input"
                    placeholder={tr("fieldPulse.preferredVenuesPlaceholder")}
                    value={venueInput}
                    onInput={(e) => setVenueInput((e.currentTarget as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addChipToPersonalization("preferredVenues", venueInput);
                        setVenueInput("");
                      }
                    }}
                  />
                  <button
                    type="button"
                    class="prism-pulse-mini-add"
                    aria-label={tr("common.add")}
                    onClick={() => {
                      addChipToPersonalization("preferredVenues", venueInput);
                      setVenueInput("");
                    }}
                  >
                    <PlusIcon size={12} />
                  </button>
                </div>
                {config.personalization.preferredVenues.length > 0 && (
                  <div class="prism-pulse-chip-wrap">
                    {config.personalization.preferredVenues.map((venue) => (
                      <span key={venue} class="prism-pulse-tag is-venue">
                        <span>{venue}</span>
                        <button
                          type="button"
                          class="prism-pulse-tag-rm"
                          aria-label={tr("common.remove")}
                          onClick={() => removeChipFromPersonalization("preferredVenues", venue)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* 3. Zero-Key Sources, Options & Opt-In Weekly Check */}
            <section class="prism-pulse-rail-card">
              <div class="prism-pulse-rail-head">
                <span class="prism-pulse-rail-title">{tr("fieldPulse.sourcesOptionsTitle")}</span>
              </div>

              <div class="prism-pulse-source-pills">
                {ALL_FIELD_PULSE_SOURCES.map((src) => {
                  const active = config.enabledSources.includes(src);
                  return (
                    <button
                      key={src}
                      type="button"
                      class={`prism-pulse-source-toggle ${active ? "is-active" : ""}`}
                      onClick={() => toggleSource(src)}
                    >
                      {active && <CheckIcon size={10} />}
                      <span>{SOURCE_LABELS[src]}</span>
                    </button>
                  );
                })}
              </div>

              <div class="prism-pulse-toggles">
                <label class="prism-pulse-check-row">
                  <input
                    type="checkbox"
                    checked={config.personalization.preferOpenAccess}
                    onChange={(e) =>
                      saveConfigAndSync({
                        ...config,
                        personalization: {
                          ...config.personalization,
                          preferOpenAccess: (e.currentTarget as HTMLInputElement).checked,
                        },
                      })
                    }
                  />
                  <span>{tr("fieldPulse.preferOaLabel")}</span>
                </label>

                <label class="prism-pulse-check-row">
                  <input
                    type="checkbox"
                    checked={config.personalization.useResearchPersona}
                    disabled={!initCtx?.hasResearchPersona}
                    onChange={(e) =>
                      saveConfigAndSync({
                        ...config,
                        personalization: {
                          ...config.personalization,
                          useResearchPersona: (e.currentTarget as HTMLInputElement).checked,
                        },
                      })
                    }
                  />
                  <span>
                    {tr("fieldPulse.usePersonaLabel")}
                    {!initCtx?.hasResearchPersona && (
                      <em class="prism-pulse-muted-note"> ({tr("fieldPulse.notConfigured")})</em>
                    )}
                  </span>
                </label>

                <label class="prism-pulse-check-row">
                  <input
                    type="checkbox"
                    checked={config.personalization.useFastLlmSummaries}
                    disabled={!initCtx?.hasFastLlmModel}
                    onChange={(e) =>
                      saveConfigAndSync(
                        {
                          ...config,
                          personalization: {
                            ...config.personalization,
                            useFastLlmSummaries: (e.currentTarget as HTMLInputElement).checked,
                          },
                        },
                        false,
                      )
                    }
                  />
                  <span>
                    {tr("fieldPulse.fastLlmSummaryLabel")}
                    {initCtx?.fastLlmModelLabel ? (
                      <em class="prism-pulse-muted-note"> ({initCtx.fastLlmModelLabel})</em>
                    ) : (
                      <em class="prism-pulse-muted-note"> ({tr("fieldPulse.zeroLlmDefault")})</em>
                    )}
                  </span>
                </label>

                <div class="prism-pulse-divider" />

                <label class="prism-pulse-check-row">
                  <input
                    type="checkbox"
                    checked={config.autoCheckEnabled}
                    disabled={config.watchedCollectionKeys.length === 0}
                    onChange={(e) =>
                      saveConfigAndSync(
                        {
                          ...config,
                          autoCheckEnabled: (e.currentTarget as HTMLInputElement).checked,
                        },
                        false,
                      )
                    }
                  />
                  <span>{tr("fieldPulse.autoCheckLabel")}</span>
                </label>

                {config.autoCheckEnabled && (
                  <div class="prism-field prism-pulse-cadence-field">
                    <span class="prism-pulse-chip-label">{tr("fieldPulse.cadenceLabel")}</span>
                    <PrismSelect
                      value={String(config.autoCheckIntervalDays)}
                      options={cadenceOptions}
                      onChange={(val) =>
                        saveConfigAndSync(
                          {
                            ...config,
                            autoCheckIntervalDays: Number(val) as FieldPulseAutoCheckIntervalDays,
                          },
                          false,
                        )
                      }
                    />
                  </div>
                )}
              </div>
            </section>

            {/* 4. Transparent Fingerprint & Learned Taste Memory */}
            <section class="prism-pulse-rail-card">
              <button
                type="button"
                class="prism-pulse-collapse-head"
                onClick={() => setShowFingerprintPanel((v) => !v)}
              >
                <span class="prism-pulse-rail-title">
                  {showFingerprintPanel ? (
                    <ChevronDownIcon size={13} />
                  ) : (
                    <ChevronRightIcon size={13} />
                  )}
                  <span>{tr("fieldPulse.tasteInspectorTitle")}</span>
                </span>
                <span class="prism-pulse-count-pill prism-pulse-taste-pill">
                  <ThumbUpIcon size={10} />
                  <span>{initCtx?.tasteSummary.likedCount ?? 0}</span>
                  <span aria-hidden="true">·</span>
                  <CloseIcon size={10} />
                  <span>{initCtx?.tasteSummary.dismissedCount ?? 0}</span>
                </span>
              </button>

              {showFingerprintPanel && initCtx && (
                <div class="prism-pulse-inspector-body">
                  {initCtx.tasteSummary.learnedPositiveTerms.length > 0 && (
                    <div class="prism-pulse-inspector-block">
                      <span class="prism-pulse-chip-label">
                        {tr("fieldPulse.learnedPositiveTitle")}
                      </span>
                      <div class="prism-pulse-chip-wrap">
                        {initCtx.tasteSummary.learnedPositiveTerms.slice(0, 8).map((t) => (
                          <span key={t.term} class="prism-pulse-tag is-boost">
                            {t.term}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {initCtx.tasteSummary.learnedNegativeTerms.length > 0 && (
                    <div class="prism-pulse-inspector-block">
                      <span class="prism-pulse-chip-label">
                        {tr("fieldPulse.learnedNegativeTitle")}
                      </span>
                      <div class="prism-pulse-chip-wrap">
                        {initCtx.tasteSummary.learnedNegativeTerms.slice(0, 8).map((t) => (
                          <span key={t.term} class="prism-pulse-tag is-mute">
                            {t.term}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {digest && digest.fingerprints.length > 0 && (
                    <div class="prism-pulse-inspector-block">
                      <span class="prism-pulse-chip-label">
                        {tr("fieldPulse.activeQueriesTitle")}
                      </span>
                      {digest.fingerprints.map((fp) => (
                        <div key={fp.collectionKey} class="prism-pulse-fp-row">
                          <strong>{fp.collectionName}</strong>
                          <span class="prism-pulse-fp-meta">
                            {tr("fieldPulse.fpStats", {
                              publicCount: fp.publicItemsUsed,
                              seeds: fp.seedWorks.length,
                            })}
                            {fp.hasEmbeddingCentroid ? (
                              <span class="prism-pulse-fp-vec-tag">
                                · <SparklesIcon size={10} /> {tr("fieldPulse.vectorCentroidReady")}
                              </span>
                            ) : null}
                          </span>
                          {fp.publicQueries.length > 0 && (
                            <div class="prism-pulse-fp-queries">
                              {fp.publicQueries.map((q) => (
                                <code key={q} class="prism-pulse-query-code">
                                  {q}
                                </code>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {(initCtx.tasteSummary.likedCount > 0 ||
                    initCtx.tasteSummary.dismissedCount > 0) && (
                    <div class="prism-pulse-reset-row">
                      <button
                        type="button"
                        class="prism-btn-secondary prism-btn-xs"
                        onClick={() =>
                          postToHost({
                            channel: BRIDGE_CHANNEL,
                            type: "ui:fieldPulseResetFeedback",
                            scope: "all",
                          })
                        }
                      >
                        <TrashIcon size={11} />
                        <span>{tr("fieldPulse.resetTasteBtn")}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          </aside>

          {/* ── Main Digest Feed Pane ─────────────────────────────────────────── */}
          <main class="prism-pulse-main">
            {/* Live Scan Progress Banner */}
            {scanProgress && (
              <div class="prism-pulse-scan-card">
                <div class="prism-pulse-scan-beam" aria-hidden="true" />
                <div class="prism-pulse-scan-head">
                  <span class="prism-pulse-scan-orbit" aria-hidden="true">
                    <FieldPulseIcon size={15} />
                  </span>
                  <div class="prism-pulse-scan-copy">
                    <div class="prism-pulse-scan-title">
                      {scanProgress.detail ?? tr("fieldPulse.scanningTitle")}
                    </div>
                    <div class="prism-pulse-scan-bar-track">
                      <div
                        class="prism-pulse-scan-bar-fill"
                        style={{ width: `${Math.max(8, Math.min(100, scanProgress.percent))}%` }}
                      />
                    </div>
                  </div>
                  <span class="prism-pulse-scan-pct">{scanProgress.percent}%</span>
                </div>
              </div>
            )}

            {scanError && (
              <div class="prism-pulse-error-banner" role="alert">
                <span>{scanError}</span>
                <button
                  type="button"
                  class="prism-pulse-tag-rm"
                  aria-label={tr("common.close")}
                  onClick={() => setScanError(null)}
                >
                  ×
                </button>
              </div>
            )}

            {restoreNotice && (
              <div class="prism-pulse-info-banner" role="status">
                <CheckIcon size={13} />
                <span>{restoreNotice}</span>
                <button
                  type="button"
                  class="prism-pulse-tag-rm"
                  aria-label={tr("common.close")}
                  onClick={() => setRestoreNotice(null)}
                >
                  ×
                </button>
              </div>
            )}

            {/* Inline OA Import Approval Card Dock */}
            {(importPreparing || importError || importProposal) && (
              <div class="prism-pulse-approval-dock">
                {importPreparing && (
                  <div class="prism-pulse-import-prep">
                    <RefreshIcon size={13} class="prism-spin" />
                    <span>{tr("fieldPulse.preparingImport")}</span>
                  </div>
                )}
                {!importPreparing && importError && !importProposal && (
                  <div class="prism-pulse-error-banner" role="alert">
                    <span>{importError}</span>
                    <button
                      type="button"
                      class="prism-pulse-tag-rm"
                      onClick={() => setImportError(null)}
                    >
                      ×
                    </button>
                  </div>
                )}
                {importProposal && (
                  <ApprovalCard
                    proposal={importProposal}
                    onApprove={(proposalId) => {
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:fieldPulseCommitImport",
                        requestId: `fp-commit-${createUuid().slice(0, 8)}`,
                        proposalId,
                        paperIds: importProposalPaperIds,
                      });
                    }}
                    onReject={(proposalId) => {
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:fieldPulseRejectImport",
                        requestId: `fp-reject-${createUuid().slice(0, 8)}`,
                        proposalId,
                      });
                      setImportProposal(null);
                      setImportProposalPaperIds([]);
                    }}
                    onUndo={(proposalId) => {
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:fieldPulseUndoImport",
                        requestId: `fp-undo-${createUuid().slice(0, 8)}`,
                        proposalId,
                        paperIds: importProposalPaperIds,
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
            )}

            {/* Filter Tabs & Sort Bar */}
            <div class="prism-pulse-feed-bar">
              <div class="prism-pulse-tabs" role="tablist">
                {(
                  [
                    { id: "fresh" as const, label: tr("fieldPulse.tab.fresh"), count: counts.fresh },
                    { id: "cites" as const, label: tr("fieldPulse.tab.cites"), count: counts.cites },
                    { id: "oa" as const, label: tr("fieldPulse.tab.oa"), count: counts.oa },
                    { id: "saved" as const, label: tr("fieldPulse.tab.saved"), count: counts.saved },
                    {
                      id: "dismissed" as const,
                      label: tr("fieldPulse.tab.dismissed"),
                      count: counts.dismissed,
                    },
                  ]
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={viewTab === tab.id}
                    class={`prism-pulse-tab ${viewTab === tab.id ? "is-active" : ""}`}
                    onClick={() => setViewTab(tab.id)}
                  >
                    <span>{tab.label}</span>
                    <span class="prism-pulse-tab-count">{tab.count}</span>
                  </button>
                ))}
              </div>

              <div class="prism-pulse-feed-bar-right">
                {selectedItemsForBatch.length > 0 && (
                  <button
                    type="button"
                    class="prism-btn-primary prism-btn-xs"
                    onClick={() => handleProposeImport(selectedItemsForBatch)}
                  >
                    <DownloadIcon size={12} />
                    <span>
                      {tr("fieldPulse.importSelectedBtn", {
                        count: selectedItemsForBatch.length,
                      })}
                    </span>
                  </button>
                )}
                {viewTab !== "dismissed" && (
                  <div class="prism-field prism-pulse-sort-field">
                    <PrismSelect
                      value={sortMode}
                      options={sortOptions}
                      onChange={(val) => setSortMode(val as FeedSortMode)}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Per-Collection Filter Strip (when watching 2+ collections) */}
            {digest && digest.fingerprints.length >= 2 && viewTab !== "dismissed" && viewTab !== "saved" && (
              <div class="prism-pulse-col-filter-strip">
                <button
                  type="button"
                  class={`prism-pulse-col-filter-pill ${collectionFilter === "all" ? "is-active" : ""}`}
                  onClick={() => setCollectionFilter("all")}
                >
                  {tr("common.all")} ({allDigestItems.length})
                </button>
                {digest.fingerprints.map((fp) => {
                  const colCount = allDigestItems.filter(
                    (i) =>
                      i.matchedCollectionKey === fp.collectionKey ||
                      i.matchedCollectionKeys.includes(fp.collectionKey),
                  ).length;
                  return (
                    <button
                      key={fp.collectionKey}
                      type="button"
                      class={`prism-pulse-col-filter-pill ${collectionFilter === fp.collectionKey ? "is-active" : ""}`}
                      onClick={() => setCollectionFilter(fp.collectionKey)}
                    >
                      {fp.collectionName} ({colCount})
                    </button>
                  );
                })}
              </div>
            )}

            {/* Telemetry Summary Strip */}
            {digest && viewTab !== "dismissed" && (
              <div class="prism-pulse-telemetry">
                <span>
                  {tr("fieldPulse.telemetrySummary", {
                    ranked: digest.items.length,
                    deduped: digest.deduplicatedInLibrary,
                    dismissed: digest.filteredDismissed,
                  })}
                </span>
                <span class="prism-pulse-tel-dot" aria-hidden="true">
                  ·
                </span>
                <span>
                  {digest.rankingMode === "semantic_hybrid"
                    ? tr("fieldPulse.rankingSemantic")
                    : tr("fieldPulse.rankingLexical")}
                </span>
                {digest.generatedAt > 0 && (
                  <>
                    <span class="prism-pulse-tel-dot" aria-hidden="true">
                      ·
                    </span>
                    <span>
                      {tr("fieldPulse.lastCheckedLabel", {
                        time: formatLastChecked(digest.generatedAt, resolvedLocale),
                      })}
                    </span>
                  </>
                )}
                {digest.sourceStatuses.length > 0 && (
                  <div class="prism-pulse-source-status-strip">
                    {digest.sourceStatuses.map((st) => (
                      <span
                        key={st.source}
                        class={`prism-pulse-src-status ${st.ok ? "is-ok" : "is-warn"}`}
                        title={st.error ?? `${SOURCE_LABELS[st.source]}: ${st.fetchedCount}`}
                      >
                        <span class="prism-pulse-src-dot" aria-hidden="true" />
                        <span>{SOURCE_LABELS[st.source]}</span>
                        <span class="prism-pulse-src-num">
                          {st.ok ? st.fetchedCount : st.error ? "!" : "0"}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
                {(digest.excludedProtectedItems > 0 ||
                  digest.excludedProtectedCollections > 0 ||
                  digest.excludedUnpublishedItems > 0) && (
                  <span class="prism-pulse-privacy-chip">
                    <ShieldCheckIcon size={11} />
                    <span>
                      {tr("fieldPulse.privacyExcludedBadge", {
                        count:
                          digest.excludedProtectedItems + digest.excludedUnpublishedItems,
                      })}
                    </span>
                  </span>
                )}
              </div>
            )}

            {/* ── Feed Body ─────────────────────────────────────────────────── */}
            <div class="prism-pulse-feed-scroll">
              {viewTab === "dismissed" ? (
                dismissedPapers.length === 0 ? (
                  <div class="prism-pulse-empty">
                    <p>{tr("fieldPulse.emptyDismissed")}</p>
                  </div>
                ) : (
                  <div class="prism-pulse-dismissed-list">
                    {dismissedPapers.map((entry) => (
                      <div key={entry.paperId} class="prism-pulse-dismissed-row">
                        <div class="prism-pulse-dismissed-main">
                          <div class="prism-pulse-dismissed-title">{entry.title}</div>
                          <div class="prism-pulse-dismissed-meta">
                            {entry.authors.slice(0, 3).join(", ")}
                            {entry.reason && (
                              <span class="prism-pulse-reason-tag">
                                {tr(DISMISS_REASON_KEY[entry.reason])}
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          class="prism-btn-secondary prism-btn-xs"
                          onClick={() => sendFeedback("restore_dismissed", entry.paperId)}
                        >
                          <UndoIcon size={11} />
                          <span>{tr("fieldPulse.restoreBtn")}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )
              ) : !digest && viewTab !== "saved" ? (
                <div class="prism-pulse-hero-empty">
                  <div class="prism-pulse-hero-icon" aria-hidden="true">
                    <FieldPulseIcon size={28} />
                  </div>
                  <h2>{tr("fieldPulse.emptyHeroTitle")}</h2>
                  <p>{tr("fieldPulse.emptyHeroDesc")}</p>
                  <div class="prism-pulse-hero-points">
                    <span class="prism-pulse-hero-point">
                      <CheckIcon size={13} />
                      <span>{tr("fieldPulse.heroPoint1")}</span>
                    </span>
                    <span class="prism-pulse-hero-point">
                      <CheckIcon size={13} />
                      <span>{tr("fieldPulse.heroPoint2")}</span>
                    </span>
                    <span class="prism-pulse-hero-point">
                      <CheckIcon size={13} />
                      <span>{tr("fieldPulse.heroPoint3")}</span>
                    </span>
                  </div>
                  <button
                    type="button"
                    class="prism-btn-primary"
                    disabled={config.watchedCollectionKeys.length === 0 || isScanning}
                    onClick={() => triggerScan()}
                  >
                    <FieldPulseIcon size={14} />
                    <span>
                      {config.watchedCollectionKeys.length === 0
                        ? tr("fieldPulse.selectCollectionFirst")
                        : tr("fieldPulse.scanNowBtn")}
                    </span>
                  </button>
                </div>
              ) : visibleItems.length === 0 ? (
                <div class="prism-pulse-empty">
                  <p>
                    {viewTab === "saved"
                      ? tr("fieldPulse.emptySaved")
                      : tr("fieldPulse.emptyMatches")}
                  </p>
                </div>
              ) : (
                <div class="prism-pulse-card-list">
                  {visibleItems.map((item, idx) => {
                    const showBreakdown = Boolean(expandedBreakdownIds[item.id]);
                    const showAbstract = Boolean(expandedAbstractIds[item.id]);
                    const isChecked = Boolean(selectedImportIds[item.id]);
                    const isDismissOpen = dismissMenuPaperId === item.id;
                    const ageLabel = formatRelativeAge(item.publishedDate, item.year, tr);

                    return (
                      <article
                        key={item.id}
                        class={`prism-pulse-card ${item.importedItemKey ? "is-imported" : ""} ${item.citesLibraryPapers.length > 0 ? "is-citing" : ""}`}
                      >
                        <div class="prism-pulse-card-top">
                          <div class="prism-pulse-card-badges">
                            {!item.importedItemKey && (
                              <input
                                type="checkbox"
                                class="prism-pulse-select-box"
                                checked={isChecked}
                                aria-label={item.title}
                                onChange={(e) =>
                                  setSelectedImportIds((prev) => ({
                                    ...prev,
                                    [item.id]: (e.currentTarget as HTMLInputElement).checked,
                                  }))
                                }
                              />
                            )}
                            <button
                              type="button"
                              class={`prism-pulse-score-pill ${renderScoreClass(item.relevanceScore)}`}
                              title={tr("fieldPulse.scoreBreakdownTooltip")}
                              onClick={() =>
                                setExpandedBreakdownIds((prev) => ({
                                  ...prev,
                                  [item.id]: !prev[item.id],
                                }))
                              }
                            >
                              <span>{item.relevanceScore}%</span>
                              <span class="prism-pulse-score-word">
                                {tr("fieldPulse.matchWord")}
                              </span>
                            </button>
                            <span class="prism-pulse-col-badge">
                              <FolderIcon size={10} />
                              <span>{item.matchedCollectionName}</span>
                            </span>
                            {item.sources.map((src) => (
                              <span key={src} class="prism-pulse-src-badge">
                                {SOURCE_LABELS[src]}
                              </span>
                            ))}
                            {item.openAccessPdfUrl && (
                              <span class="prism-pulse-oa-badge">
                                {tr("fieldPulse.oaPdfReady")}
                              </span>
                            )}
                            {item.importedItemKey && (
                              <span class="prism-pulse-imported-badge">
                                <CheckIcon size={10} />
                                <span>{tr("fieldPulse.inZoteroBadge")}</span>
                              </span>
                            )}
                          </div>
                          {ageLabel && <span class="prism-pulse-date-badge">{ageLabel}</span>}
                        </div>

                        <h3 class="prism-pulse-card-title">
                          <a
                            href={item.url}
                            onClick={(e) => {
                              e.preventDefault();
                              postToHost({
                                channel: BRIDGE_CHANNEL,
                                type: "ui:openUrl",
                                url: item.url,
                              });
                            }}
                          >
                            {item.title}
                          </a>
                        </h3>

                        <div class="prism-pulse-card-authors">
                          {item.authors.slice(0, 5).join(", ")}
                          {item.authors.length > 5 ? " et al." : ""}
                          {item.venue ? ` · ${item.venue}` : ""}
                          {typeof item.citationCount === "number" && item.citationCount > 0
                            ? ` · ${tr("fieldPulse.citationsCount", { count: item.citationCount })}`
                            : ""}
                        </div>

                        {/* Forward Citation Highlight Strip */}
                        {item.citesLibraryPapers.length > 0 && (
                          <div class="prism-pulse-cites-strip">
                            <SparklesIcon size={12} />
                            <span>
                              {tr("fieldPulse.citesLibraryPrefix")}{" "}
                              <strong>
                                {item.citesLibraryPapers
                                  .slice(0, 2)
                                  .map((c) => `${c.title}${c.year ? ` (${c.year})` : ""}`)
                                  .join("; ")}
                              </strong>
                            </span>
                          </div>
                        )}

                        {/* Personalized "Why this matters" Takeaway */}
                        <div class="prism-pulse-why-box">
                          <span class="prism-pulse-why-tag">
                            {item.whyItMattersSource === "fast_llm"
                              ? tr("fieldPulse.whyTagLlm")
                              : tr("fieldPulse.whyTagSignal")}
                          </span>
                          <span class="prism-pulse-why-text">{item.whyItMatters}</span>
                        </div>

                        {/* Matched Keywords / Boost / Author Pills */}
                        {(item.matchedBoostTopics.length > 0 ||
                          item.matchedKeywords.length > 0 ||
                          item.matchedAuthors.length > 0) && (
                          <div class="prism-pulse-match-chips">
                            {item.matchedBoostTopics.map((bt) => (
                              <span key={`bt-${bt}`} class="prism-pulse-match-chip is-boost">
                                ★ {bt}
                              </span>
                            ))}
                            {item.matchedAuthors.slice(0, 2).map((ma) => (
                              <span key={`au-${ma}`} class="prism-pulse-match-chip is-author">
                                @ {ma}
                              </span>
                            ))}
                            {item.matchedKeywords.slice(0, 4).map((kw) => (
                              <span key={`kw-${kw}`} class="prism-pulse-match-chip">
                                {kw}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Expandable Transparent Score Breakdown */}
                        {showBreakdown && (
                          <div class="prism-pulse-breakdown">
                            <div class="prism-pulse-bd-grid">
                              {(
                                [
                                  {
                                    label: item.scoreBreakdown.usedSemanticVector
                                      ? tr("fieldPulse.bdSemanticTopic")
                                      : tr("fieldPulse.bdLexicalTopic"),
                                    val: item.scoreBreakdown.topicSemantic,
                                  },
                                  {
                                    label: tr("fieldPulse.weight.citations"),
                                    val: item.scoreBreakdown.citationLink,
                                  },
                                  {
                                    label: tr("fieldPulse.weight.authorVenue"),
                                    val: item.scoreBreakdown.authorVenue,
                                  },
                                  {
                                    label: tr("fieldPulse.weight.recency"),
                                    val: item.scoreBreakdown.recencyImpact,
                                  },
                                ]
                              ).map((m) => (
                                <div key={m.label} class="prism-pulse-bd-row">
                                  <span class="prism-pulse-bd-label">{m.label}</span>
                                  <div class="prism-pulse-bd-bar">
                                    <div
                                      class="prism-pulse-bd-fill"
                                      style={{ width: `${m.val}%` }}
                                    />
                                  </div>
                                  <span class="prism-pulse-bd-val">{m.val}</span>
                                </div>
                              ))}
                            </div>
                            {item.scoreBreakdown.tasteAdjustment !== 0 && (
                              <div class="prism-pulse-bd-taste">
                                {tr("fieldPulse.bdTasteAdjustment", {
                                  delta:
                                    item.scoreBreakdown.tasteAdjustment > 0
                                      ? `+${item.scoreBreakdown.tasteAdjustment}`
                                      : String(item.scoreBreakdown.tasteAdjustment),
                                })}
                              </div>
                            )}
                          </div>
                        )}

                        {/* Collapsible Abstract */}
                        {item.abstractText && (
                          <div class="prism-pulse-abstract-wrap">
                            <p
                              class={`prism-pulse-abstract ${showAbstract ? "is-expanded" : ""}`}
                            >
                              {item.abstractText}
                            </p>
                            {item.abstractText.length > 220 && (
                              <button
                                type="button"
                                class="prism-pulse-inline-link"
                                onClick={() =>
                                  setExpandedAbstractIds((prev) => ({
                                    ...prev,
                                    [item.id]: !prev[item.id],
                                  }))
                                }
                              >
                                {showAbstract
                                  ? tr("fieldPulse.showLess")
                                  : tr("fieldPulse.readAbstract")}
                              </button>
                            )}
                          </div>
                        )}

                        {/* Card Actions */}
                        <div class="prism-pulse-card-actions">
                          <div class="prism-pulse-card-actions-left">
                            {item.importedItemKey ? (
                              <button
                                type="button"
                                class="prism-btn-secondary prism-btn-xs"
                                onClick={() =>
                                  postToHost({
                                    channel: BRIDGE_CHANNEL,
                                    type: "ui:openZoteroPaper",
                                    itemKey: item.importedItemKey!,
                                  })
                                }
                              >
                                <ExternalWindowIcon size={12} />
                                <span>{tr("fieldPulse.openInZoteroBtn")}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                class="prism-btn-primary prism-btn-xs"
                                onClick={() => handleProposeImport([item])}
                              >
                                <DownloadIcon size={12} />
                                <span>{tr("fieldPulse.importToZoteroBtn")}</span>
                              </button>
                            )}

                            {item.openAccessPdfUrl && (
                              <button
                                type="button"
                                class="prism-btn-secondary prism-btn-xs"
                                onClick={() =>
                                  postToHost({
                                    channel: BRIDGE_CHANNEL,
                                    type: "ui:openUrl",
                                    url: item.openAccessPdfUrl!,
                                  })
                                }
                              >
                                <ExternalWindowIcon size={11} />
                                <span>PDF</span>
                              </button>
                            )}
                          </div>

                          <div class="prism-pulse-card-actions-right">
                            <button
                              type="button"
                              class={`prism-pulse-action-chip ${item.liked ? "is-active-like" : ""}`}
                              title={tr("fieldPulse.moreLikeThisTooltip")}
                              onClick={() =>
                                sendFeedback(item.liked ? "unlike" : "like", item.id, item)
                              }
                            >
                              <ThumbUpIcon size={12} filled={Boolean(item.liked)} />
                              <span>{tr("fieldPulse.moreLikeThisBtn")}</span>
                            </button>

                            <button
                              type="button"
                              class={`prism-pulse-action-chip ${item.bookmarked ? "is-active-save" : ""}`}
                              title={tr("fieldPulse.saveForLaterTooltip")}
                              onClick={() =>
                                sendFeedback(
                                  item.bookmarked ? "unbookmark" : "bookmark",
                                  item.id,
                                  item,
                                )
                              }
                            >
                              <BookmarkIcon size={12} filled={Boolean(item.bookmarked)} />
                              <span>{tr("fieldPulse.saveBtn")}</span>
                            </button>

                            <div class="prism-pulse-dismiss-wrap">
                              <button
                                type="button"
                                class="prism-pulse-action-chip is-dismiss"
                                onClick={() =>
                                  setDismissMenuPaperId((prev) =>
                                    prev === item.id ? null : item.id,
                                  )
                                }
                              >
                                <CloseIcon size={11} />
                                <span>{tr("fieldPulse.dismissBtn")}</span>
                              </button>

                              {isDismissOpen && (
                                <div
                                  class={`prism-pulse-dismiss-popover ${idx === 0 ? "is-open-down" : ""}`}
                                  role="menu"
                                >
                                  <div class="prism-pulse-dismiss-title">
                                    {tr("fieldPulse.dismissReasonPrompt")}
                                  </div>
                                  {(
                                    [
                                      "off_topic",
                                      "wrong_subfield",
                                      "too_broad",
                                      "already_know",
                                    ] as FieldPulseDismissReason[]
                                  ).map((reason) => (
                                    <button
                                      key={reason}
                                      type="button"
                                      class="prism-pulse-dismiss-opt"
                                      onClick={() =>
                                        sendFeedback("dismiss", item.id, item, reason)
                                      }
                                    >
                                      {tr(DISMISS_REASON_KEY[reason])}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </main>
        </div>
      </div>
    </I18nProvider>
  );
}
