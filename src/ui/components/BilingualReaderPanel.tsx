import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  BILINGUAL_ENGINE_CATALOG,
  BILINGUAL_TARGET_LANGUAGES,
  DEFAULT_BILINGUAL_READER_CONFIG,
  resolveBilingualTargetLanguage,
} from "../../core/bilingualReader";
import type {
  BilingualConfiguredEngineId,
  BilingualExportFormat,
  BilingualExportScope,
  BilingualPageTranslation,
  BilingualParagraphPair,
  BilingualPrivacyBlocked,
  BilingualReaderConfig,
  BilingualReaderConfigSummary,
  BilingualTranslationEngineId,
  BilingualViewMode,
  CitationAnchor,
  ReadingContextSnapshot,
  ResearchPersonaConfig,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  LanguagesIcon,
  MessageSquareIcon,
  RefreshIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SparklesIcon,
  TrashIcon,
} from "./Icons";
import { MarkdownRenderer } from "./MarkdownRenderer";
import { PrismSelect, type PrismSelectOption } from "./PrismSelect";

export interface BilingualReaderPanelProps {
  context: ReadingContextSnapshot;
  persona: ResearchPersonaConfig;
  config: BilingualReaderConfigSummary | null;
  pageData: BilingualPageTranslation | null;
  loading: boolean;
  error: string | null;
  privacyBlocked: BilingualPrivacyBlocked | null;
  initialTargetLang?: string;
  initialPageNumber?: number;
  activeRequestSig?: string | null;
  chatStreamingInBackground?: boolean;
  onClose: () => void;
  onRequestTranslatePage: (params: {
    pageNumber: number;
    targetLang: string;
    engine?: BilingualTranslationEngineId;
    forceRetranslate?: boolean;
    overrideLocalProviderId?: string;
    overrideLocalModel?: string;
  }) => void;
  onUpdateConfig: (patch: Partial<BilingualReaderConfig>) => void;
  onClearCache: (attachmentKey: string) => void;
  onExport: (params: {
    attachmentKey: string;
    paperTitle?: string;
    targetLang: string;
    format: BilingualExportFormat;
    scope: BilingualExportScope;
    currentPage: number;
  }) => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenUrl: (url: string) => void;
  onCopy: (text: string) => void;
  onExplainTerm: (selectedText: string, sourceParagraph: string, pageNumber: number) => void;
  onAskInChat: (selectedText: string, sourceParagraph: string, pageNumber: number) => void;
  onOpenTranslationSettings: () => void;
}

interface FloatingSelectionBar {
  text: string;
  sourceParagraph: string;
  top: number;
  left: number;
}

export function BilingualReaderPanel({
  context,
  persona,
  config,
  pageData,
  loading,
  error,
  privacyBlocked,
  initialTargetLang,
  initialPageNumber,
  activeRequestSig = null,
  chatStreamingInBackground = false,
  onClose,
  onRequestTranslatePage,
  onUpdateConfig,
  onClearCache,
  onExport,
  onJumpToCitation,
  onOpenUrl,
  onCopy,
  onExplainTerm,
  onAskInChat,
  onOpenTranslationSettings,
}: BilingualReaderPanelProps): JSX.Element {
  const { t, locale } = useI18n();
  const effectiveConfig: BilingualReaderConfig = config ?? DEFAULT_BILINGUAL_READER_CONFIG;
  const defaultResolvedLang = useMemo(
    () =>
      resolveBilingualTargetLanguage({
        explicitTargetLang: config?.targetLang,
        persona,
        uiLocale: locale,
      }),
    [config?.targetLang, persona, locale],
  );

  const [targetLang, setTargetLang] = useState<string>(
    initialTargetLang || defaultResolvedLang.code,
  );
  const [viewMode, setViewMode] = useState<BilingualViewMode>(effectiveConfig.viewMode);
  const [activeParaId, setActiveParaId] = useState<string | null>(null);
  const [manualPageOverride, setManualPageOverride] = useState<number | null>(
    initialPageNumber ?? null,
  );
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [selectionBar, setSelectionBar] = useState<FloatingSelectionBar | null>(null);
  const [autoPending, setAutoPending] = useState(false);
  const [localOverride, setLocalOverride] = useState<{
    engine: BilingualTranslationEngineId;
    providerId?: string;
    model?: string;
  } | null>(null);

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const exportWrapRef = useRef<HTMLDivElement | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const lastRequestedSigRef = useRef<string>("");

  // Sync viewMode from persisted config
  useEffect(() => {
    setViewMode(effectiveConfig.viewMode);
  }, [effectiveConfig.viewMode]);

  // Sync persisted targetLang if config finishes loading after panel mounts
  useEffect(() => {
    if (!initialTargetLang && config?.targetLang) {
      setTargetLang(config.targetLang);
    }
  }, [config?.targetLang, initialTargetLang]);

  useEffect(() => {
    if (initialTargetLang) {
      setTargetLang(initialTargetLang);
    }
  }, [initialTargetLang]);

  useEffect(() => {
    if (initialPageNumber && initialPageNumber >= 1) {
      setManualPageOverride(initialPageNumber);
    }
  }, [initialPageNumber]);

  // Reset manual page override & local privacy override when switching to a different PDF
  useEffect(() => {
    setManualPageOverride(null);
    setActiveParaId(null);
    setSelectionBar(null);
    setLocalOverride(null);
    lastRequestedSigRef.current = "";
  }, [context.attachmentKey, context.itemKey]);

  // Clear manual page override whenever the user scrolls Zotero Reader to a new page
  useEffect(() => {
    if (context.currentPage) {
      setManualPageOverride(null);
    }
  }, [context.currentPage]);

  // Dismiss floating selection micro-bar on Escape
  useEffect(() => {
    if (!selectionBar) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectionBar(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [selectionBar]);

  // Reset scroll to top when switching pages cleanly
  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
    setSelectionBar(null);
    setActiveParaId(null);
  }, [pageData?.pageNumber, context.attachmentKey]);

  // Dismiss export popover on outside click / Escape
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportWrapRef.current && !exportWrapRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportMenuOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [exportMenuOpen]);

  const activePageNumber = manualPageOverride ?? context.currentPage ?? pageData?.pageNumber ?? 1;
  const totalPages = context.totalPages ?? pageData?.totalPages ?? undefined;
  const hasPdfTarget = Boolean(
    context.attachmentKey || (context.itemKey && (context.source === "reader" || context.title)),
  );

  // Debounced (350 ms) scroll-synced auto-translation (FR-37.2)
  useEffect(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (!hasPdfTarget || !effectiveConfig.autoTranslate) {
      setAutoPending(false);
      return;
    }
    const engineToUse = localOverride?.engine ?? effectiveConfig.engine;
    const sig = `${context.attachmentKey || context.itemKey || ""}|${activePageNumber}|${targetLang}|${engineToUse}|${localOverride?.providerId || ""}`;
    if (sig === lastRequestedSigRef.current) {
      setAutoPending(false);
      return;
    }
    // If returning from Chat / Code Repo while this exact page translation is already in-flight
    // in the background OR already finished and loaded in `pageData`, adopt the signature without
    // re-firing a duplicate request or causing flicker.
    const matchesInFlight = Boolean(loading && activeRequestSig && activeRequestSig === sig);
    const matchesLoadedPage = Boolean(
      !loading &&
        !error &&
        !privacyBlocked &&
        pageData &&
        pageData.pageNumber === activePageNumber &&
        pageData.targetLang === targetLang &&
        (!context.attachmentKey || pageData.attachmentKey === context.attachmentKey) &&
        pageData.engine === engineToUse,
    );
    if (matchesInFlight || matchesLoadedPage) {
      lastRequestedSigRef.current = sig;
      setAutoPending(false);
      return;
    }
    // Immediate request if first load, 350ms debounce on rapid Reader page flips
    const delayMs = lastRequestedSigRef.current ? 350 : 40;
    setAutoPending(true);
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      lastRequestedSigRef.current = sig;
      setAutoPending(false);
      onRequestTranslatePage({
        pageNumber: activePageNumber,
        targetLang,
        engine: engineToUse,
        overrideLocalProviderId: localOverride?.providerId,
        overrideLocalModel: localOverride?.model,
      });
    }, delayMs);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      setAutoPending(false);
    };
  }, [
    hasPdfTarget,
    effectiveConfig.autoTranslate,
    effectiveConfig.engine,
    context.attachmentKey,
    context.itemKey,
    activePageNumber,
    targetLang,
    localOverride,
    loading,
    activeRequestSig,
    error,
    privacyBlocked,
    pageData,
    onRequestTranslatePage,
  ]);

  const triggerManualTranslate = useCallback(
    (forceRetranslate = false, pageOverride?: number) => {
      if (!hasPdfTarget) return;
      const targetPage = pageOverride ?? activePageNumber;
      const engineToUse = localOverride?.engine ?? effectiveConfig.engine;
      lastRequestedSigRef.current = `${context.attachmentKey || context.itemKey || ""}|${targetPage}|${targetLang}|${engineToUse}|${localOverride?.providerId || ""}`;
      onRequestTranslatePage({
        pageNumber: targetPage,
        targetLang,
        engine: engineToUse,
        forceRetranslate,
        overrideLocalProviderId: localOverride?.providerId,
        overrideLocalModel: localOverride?.model,
      });
    },
    [
      hasPdfTarget,
      activePageNumber,
      localOverride,
      effectiveConfig.engine,
      context.attachmentKey,
      context.itemKey,
      targetLang,
      onRequestTranslatePage,
    ],
  );

  const handleStepPage = useCallback(
    (delta: -1 | 1) => {
      const next = Math.max(1, activePageNumber + delta);
      if (totalPages && next > totalPages) return;
      setManualPageOverride(next);
      setActiveParaId(null);
      setSelectionBar(null);
      // Sync Zotero PDF Reader to that page as well
      if (context.itemKey || context.attachmentKey) {
        onJumpToCitation({
          id: `br-nav-${next}`,
          label: `p. ${next}`,
          itemKey: context.itemKey ?? context.attachmentKey ?? "",
          attachmentKey: context.attachmentKey ?? undefined,
          libraryID: context.libraryID ?? undefined,
          paperTitle: context.title ?? undefined,
          pageNumber: next,
          pageIndex: next - 1,
          quoteSnippet: "",
        });
      }
      if (!effectiveConfig.autoTranslate) {
        triggerManualTranslate(false, next);
      }
    },
    [
      activePageNumber,
      totalPages,
      context.itemKey,
      context.attachmentKey,
      context.libraryID,
      context.title,
      onJumpToCitation,
      effectiveConfig.autoTranslate,
      triggerManualTranslate,
    ],
  );

  const handleParagraphClick = useCallback(
    (para: BilingualParagraphPair) => {
      // Do not hijack click if user just dragged a text selection
      const sel = window.getSelection()?.toString().trim() ?? "";
      if (sel.length >= 2) return;
      setSelectionBar(null);
      setActiveParaId(para.id);
      if (!context.itemKey && !context.attachmentKey && !pageData?.itemKey) return;
      const pNum = pageData?.pageNumber ?? activePageNumber;
      onJumpToCitation({
        id: para.id,
        label: `p. ${pNum}`,
        itemKey: pageData?.itemKey ?? context.itemKey ?? pageData?.attachmentKey ?? "",
        attachmentKey: pageData?.attachmentKey ?? context.attachmentKey ?? undefined,
        libraryID: pageData?.libraryID ?? context.libraryID ?? undefined,
        paperTitle: pageData?.paperTitle ?? context.title ?? undefined,
        pageNumber: pNum,
        pageIndex: Math.max(0, pNum - 1),
        quoteSnippet: para.anchorSnippet,
      });
    },
    [
      context.itemKey,
      context.attachmentKey,
      context.libraryID,
      context.title,
      pageData,
      activePageNumber,
      onJumpToCitation,
    ],
  );

  const handleBodyMouseUp = useCallback(() => {
    const sel = window.getSelection();
    const text = sel?.toString().replace(/\s+/g, " ").trim() ?? "";
    if (!sel || sel.isCollapsed || text.length < 2 || text.length > 280) {
      setSelectionBar(null);
      return;
    }
    const anchorEl =
      sel.anchorNode instanceof HTMLElement ? sel.anchorNode : sel.anchorNode?.parentElement;
    const cardEl = anchorEl?.closest<HTMLElement>("[data-br-para-idx]");
    if (!cardEl || !bodyRef.current?.contains(cardEl)) {
      setSelectionBar(null);
      return;
    }
    const idx = Number(cardEl.getAttribute("data-br-para-idx"));
    const para = pageData?.paragraphs[idx];
    if (!para) {
      setSelectionBar(null);
      return;
    }
    try {
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      const bodyRect = bodyRef.current.getBoundingClientRect();
      const relTop = rect.top - bodyRect.top;
      const barHeight = 36;
      const top =
        relTop >= barHeight + 10
          ? relTop + bodyRef.current.scrollTop - barHeight - 6
          : rect.bottom - bodyRect.top + bodyRef.current.scrollTop + 6;
      const maxLeft = Math.max(8, bodyRect.width - 216);
      const left = Math.max(8, Math.min(maxLeft, rect.left - bodyRect.left + rect.width / 2 - 102));
      setSelectionBar({
        text,
        sourceParagraph: para.sourceText,
        top,
        left,
      });
    } catch {
      setSelectionBar(null);
    }
  }, [pageData]);

  const languageOptions = useMemo<PrismSelectOption[]>(
    () =>
      BILINGUAL_TARGET_LANGUAGES.map((l) => ({
        value: l.code,
        label: l.label,
        triggerLabel: l.shortLabel,
      })),
    [],
  );

  const engineOptions = useMemo<PrismSelectOption[]>(() => {
    return BILINGUAL_ENGINE_CATALOG.map((eng) => {
      let badge: string | undefined;
      let group: string;
      if (eng.isFreeZeroKey) {
        badge = t("bilingual.engineTagFree");
        group = t("bilingual.engineTagFree");
      } else if (eng.id === "libretranslate") {
        badge = t("bilingual.badgeLocal");
        group = t("bilingual.engineTagLocal");
      } else {
        group = t("bilingual.engineTagByok");
        if (eng.id === "deepl") badge = config?.hasDeepLKey ? "Key ✓" : "BYOK";
        else if (eng.id === "microsoft_byok") badge = config?.hasAzureKey ? "Key ✓" : "BYOK";
        else if (eng.id === "google_byok") badge = config?.hasGoogleKey ? "Key ✓" : "BYOK";
      }
      return {
        value: eng.id,
        label: eng.label,
        triggerLabel: eng.shortLabel,
        triggerBadge: "",
        badge,
        group,
      };
    });
  }, [config, t]);

  const cachedCount = pageData?.cachedPageNumbers?.length ?? 0;
  const activeAttachmentKey = pageData?.attachmentKey ?? context.attachmentKey ?? "";
  const isCurrentPageLoaded = Boolean(
    pageData && pageData.pageNumber === activePageNumber && pageData.paragraphs.length > 0,
  );
  const selectedEngineForPicker: BilingualConfiguredEngineId =
    localOverride?.engine && localOverride.engine !== "local_llm"
      ? (localOverride.engine as BilingualConfiguredEngineId)
      : effectiveConfig.engine;

  return (
    <div class="prism-br-shell">
      {/* Compact Sticky Toolbar */}
      <div class="prism-br-toolbar">
        {loading && (
          <div class="prism-br-progress-track" aria-hidden="true">
            <div class="prism-br-progress-bar" />
          </div>
        )}
        <div class="prism-br-bar-row">
          <button
            type="button"
            class="prism-btn-mini prism-btn-inline-icon"
            title={
              chatStreamingInBackground
                ? t("bilingual.chatStreamingDotTooltip")
                : t("bilingual.backToChatTooltip")
            }
            onClick={onClose}
          >
            <ArrowLeftIcon size={12} />
            <span>{t("bilingual.backToChatBtn")}</span>
            {chatStreamingInBackground && (
              <span class="prism-chat-bg-dot" aria-hidden="true" />
            )}
          </button>

          <div class="prism-br-page-nav">
            <button
              type="button"
              class="prism-icon-btn prism-br-nav-btn"
              disabled={activePageNumber <= 1}
              aria-label={t("bilingual.prevPage")}
              onClick={() => handleStepPage(-1)}
            >
              <ChevronLeftIcon size={12} />
            </button>
            <span class="prism-br-page-indicator">
              {totalPages
                ? t("bilingual.pageOfTotal", { page: activePageNumber, total: totalPages })
                : t("bilingual.pageSingle", { page: activePageNumber })}
            </span>
            <button
              type="button"
              class="prism-icon-btn prism-br-nav-btn"
              disabled={Boolean(totalPages && activePageNumber >= totalPages)}
              aria-label={t("bilingual.nextPage")}
              onClick={() => handleStepPage(1)}
            >
              <ChevronRightIcon size={12} />
            </button>
          </div>

          <div class="prism-br-mode-seg" role="radiogroup" aria-label={t("bilingual.viewModeAria")}>
            <button
              type="button"
              role="radio"
              aria-checked={viewMode === "bilingual"}
              class={`prism-br-mode-btn ${viewMode === "bilingual" ? "is-active" : ""}`}
              onClick={() => {
                setViewMode("bilingual");
                onUpdateConfig({ viewMode: "bilingual" });
              }}
            >
              {t("bilingual.modeBilingual")}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={viewMode === "translation_only"}
              class={`prism-br-mode-btn ${viewMode === "translation_only" ? "is-active" : ""}`}
              onClick={() => {
                setViewMode("translation_only");
                onUpdateConfig({ viewMode: "translation_only" });
              }}
            >
              {t("bilingual.modeClean")}
            </button>
          </div>
        </div>

        <div class="prism-br-bar-row is-controls">
          <div class="prism-field prism-br-select-wrap">
            <PrismSelect
              value={targetLang}
              options={languageOptions}
              size="sm"
              minMenuWidth={220}
              ariaLabel={t("bilingual.targetLangAria")}
              onChange={(val) => {
                setTargetLang(val);
                lastRequestedSigRef.current = "";
                onUpdateConfig({ targetLang: val });
                if (hasPdfTarget && !effectiveConfig.autoTranslate) {
                  const eng = localOverride?.engine ?? effectiveConfig.engine;
                  onRequestTranslatePage({
                    pageNumber: activePageNumber,
                    targetLang: val,
                    engine: eng,
                    overrideLocalProviderId: localOverride?.providerId,
                    overrideLocalModel: localOverride?.model,
                  });
                }
              }}
            />
          </div>

          <div class="prism-field prism-br-select-wrap is-engine">
            <PrismSelect
              value={selectedEngineForPicker}
              options={engineOptions}
              size="sm"
              minMenuWidth={248}
              ariaLabel={t("bilingual.engineAria")}
              onChange={(val) => {
                const nextEng = val as BilingualConfiguredEngineId;
                setLocalOverride(null);
                lastRequestedSigRef.current = "";
                onUpdateConfig({ engine: nextEng });
                if (hasPdfTarget && !effectiveConfig.autoTranslate) {
                  onRequestTranslatePage({
                    pageNumber: activePageNumber,
                    targetLang,
                    engine: nextEng,
                  });
                }
              }}
            />
          </div>

          <button
            type="button"
            class={`prism-br-sync-pill ${effectiveConfig.autoTranslate ? "is-auto" : "is-paused"}`}
            title={
              effectiveConfig.autoTranslate
                ? t("bilingual.autoSyncTooltipOn")
                : t("bilingual.autoSyncTooltipPaused")
            }
            onClick={() => onUpdateConfig({ autoTranslate: !effectiveConfig.autoTranslate })}
          >
            <span class="prism-br-sync-dot" />
            <span>
              {effectiveConfig.autoTranslate
                ? t("bilingual.autoSyncOn")
                : t("bilingual.autoSyncPaused")}
            </span>
          </button>

          <button
            type="button"
            class={`prism-icon-btn prism-br-tool-btn ${loading ? "is-spinning" : ""}`}
            disabled={!hasPdfTarget || loading}
            title={t("bilingual.retranslateTooltip")}
            aria-label={t("bilingual.retranslateTooltip")}
            onClick={() => triggerManualTranslate(true)}
          >
            <RefreshIcon size={13} />
          </button>

          <div ref={exportWrapRef} class="prism-br-export-wrap">
            <button
              type="button"
              class="prism-icon-btn prism-br-tool-btn"
              disabled={!activeAttachmentKey}
              title={t("bilingual.exportMenuTooltip")}
              aria-label={t("bilingual.exportMenuTooltip")}
              aria-expanded={exportMenuOpen}
              onClick={() => setExportMenuOpen((v) => !v)}
            >
              <DownloadIcon size={13} />
            </button>
            {exportMenuOpen && activeAttachmentKey && (
              <div class="prism-br-popover" role="menu">
                <button
                  type="button"
                  class="prism-popover-option"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    onExport({
                      attachmentKey: activeAttachmentKey,
                      paperTitle: pageData?.paperTitle ?? context.title ?? undefined,
                      targetLang,
                      format: "markdown",
                      scope: "current_page",
                      currentPage: activePageNumber,
                    });
                  }}
                >
                  {t("bilingual.exportCurrentMd")}
                </button>
                <button
                  type="button"
                  class="prism-popover-option"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    onExport({
                      attachmentKey: activeAttachmentKey,
                      paperTitle: pageData?.paperTitle ?? context.title ?? undefined,
                      targetLang,
                      format: "html",
                      scope: "current_page",
                      currentPage: activePageNumber,
                    });
                  }}
                >
                  {t("bilingual.exportCurrentHtml")}
                </button>
                {cachedCount > 1 && (
                  <>
                    <div class="prism-popover-sep" />
                    <button
                      type="button"
                      class="prism-popover-option"
                      role="menuitem"
                      onClick={() => {
                        setExportMenuOpen(false);
                        onExport({
                          attachmentKey: activeAttachmentKey,
                          paperTitle: pageData?.paperTitle ?? context.title ?? undefined,
                          targetLang,
                          format: "markdown",
                          scope: "all_cached",
                          currentPage: activePageNumber,
                        });
                      }}
                    >
                      {t("bilingual.exportAllCachedMd", { count: cachedCount })}
                    </button>
                    <button
                      type="button"
                      class="prism-popover-option"
                      role="menuitem"
                      onClick={() => {
                        setExportMenuOpen(false);
                        onExport({
                          attachmentKey: activeAttachmentKey,
                          paperTitle: pageData?.paperTitle ?? context.title ?? undefined,
                          targetLang,
                          format: "html",
                          scope: "all_cached",
                          currentPage: activePageNumber,
                        });
                      }}
                    >
                      {t("bilingual.exportAllCachedHtml", { count: cachedCount })}
                    </button>
                  </>
                )}
                <div class="prism-popover-sep" />
                <button
                  type="button"
                  class="prism-popover-option"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    onOpenTranslationSettings();
                  }}
                >
                  <SettingsIcon size={12} />
                  <span>{t("bilingual.configureEnginesMenu")}</span>
                </button>
                {cachedCount > 0 && (
                  <button
                    type="button"
                    class="prism-popover-option is-danger"
                    role="menuitem"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onClearCache(activeAttachmentKey);
                    }}
                  >
                    <TrashIcon size={12} />
                    <span>{t("bilingual.clearCacheMenu", { count: cachedCount })}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Status Meta Strip */}
        {hasPdfTarget && (
          <div class="prism-br-status-strip">
            {isCurrentPageLoaded && pageData ? (
              <>
                <span class={`prism-br-status-pill ${pageData.fromCache ? "is-cache" : ""}`}>
                  {pageData.fromCache
                    ? `${t("bilingual.cacheHitBadge")} · ${pageData.engineLabel}`
                    : pageData.engineLabel}
                </span>
                {pageData.fallbackUsed && (
                  <span class="prism-br-status-pill is-warn">
                    {t("bilingual.fallbackBadge", { engine: pageData.fallbackUsed })}
                  </span>
                )}
                {cachedCount > 0 && (
                  <span class="prism-br-status-meta">
                    {t("bilingual.cachedPagesCount", { count: cachedCount })}
                  </span>
                )}
              </>
            ) : !effectiveConfig.autoTranslate ? (
              <button
                type="button"
                class="prism-br-btn-primary prism-btn-inline-icon"
                disabled={loading}
                onClick={() => triggerManualTranslate(false)}
              >
                <LanguagesIcon size={12} />
                <span>{t("bilingual.translateCurrentPageBtn", { page: activePageNumber })}</span>
              </button>
            ) : null}
            <span class="prism-br-hint-right" title={t("bilingual.clickParaHint")}>
              {t("bilingual.clickParaHint")}
            </span>
          </div>
        )}
      </div>

      {/* Scrollable Synchronized Bilingual Reading Stream */}
      <div
        ref={bodyRef}
        class="prism-br-body"
        onMouseUp={handleBodyMouseUp}
        onScroll={() => setSelectionBar(null)}
      >
        {/* Floating Term Selection Micro-Bar */}
        {selectionBar && (
          <div
            class="prism-br-selection-bar"
            style={{ top: `${selectionBar.top}px`, left: `${selectionBar.left}px` }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button
              type="button"
              class="prism-br-sel-btn is-accent"
              onClick={() => {
                const sb = selectionBar;
                setSelectionBar(null);
                onExplainTerm(sb.text, sb.sourceParagraph, activePageNumber);
              }}
            >
              <SparklesIcon size={11} />
              <span>{t("bilingual.explainTermBtn")}</span>
            </button>
            <button
              type="button"
              class="prism-br-sel-btn"
              onClick={() => {
                const sb = selectionBar;
                setSelectionBar(null);
                onAskInChat(sb.text, sb.sourceParagraph, activePageNumber);
              }}
            >
              <MessageSquareIcon size={11} />
              <span>{t("bilingual.askInChatBtn")}</span>
            </button>
            <button
              type="button"
              class="prism-br-sel-btn"
              title={t("common.copy")}
              onClick={() => {
                const txt = selectionBar.text;
                setSelectionBar(null);
                onCopy(txt);
              }}
            >
              <CopyIcon size={11} />
            </button>
          </div>
        )}

        {!hasPdfTarget ? (
          <div class="prism-br-empty-state">
            <span class="prism-br-empty-icon">
              <LanguagesIcon size={22} />
            </span>
            <strong>{t("bilingual.emptyNoPdfTitle")}</strong>
            <p>{t("bilingual.emptyNoPdfDesc")}</p>
          </div>
        ) : privacyBlocked ? (
          <div class="prism-br-privacy-card" role="alert">
            <div class="prism-br-privacy-head">
              <ShieldCheckIcon size={15} />
              <strong>{t("bilingual.privacyBlockedTitle")}</strong>
            </div>
            <p class="prism-br-privacy-desc">
              {t("bilingual.privacyBlockedDesc", { engine: privacyBlocked.engineLabel })}
            </p>
            {privacyBlocked.blockedItems.length > 0 && (
              <div class="prism-br-privacy-reasons">
                {privacyBlocked.blockedItems.flatMap((it) => it.reasons).map((reason, idx) => (
                  <span key={idx} class="prism-br-privacy-chip">
                    {reason}
                  </span>
                ))}
              </div>
            )}
            <div class="prism-br-privacy-actions">
              {privacyBlocked.hasLocalLibreTranslate && (
                <button
                  type="button"
                  class="prism-btn-primary prism-btn-inline-icon"
                  onClick={() => {
                    setLocalOverride({ engine: "libretranslate" });
                    lastRequestedSigRef.current = "";
                    onRequestTranslatePage({
                      pageNumber: activePageNumber,
                      targetLang,
                      engine: "libretranslate",
                    });
                  }}
                >
                  <ShieldCheckIcon size={12} />
                  <span>{t("bilingual.useLocalLibreBtn")}</span>
                </button>
              )}
              {privacyBlocked.localProviders.map((lp) => (
                <button
                  key={lp.id}
                  type="button"
                  class="prism-btn-secondary prism-btn-inline-icon"
                  onClick={() => {
                    setLocalOverride({
                      engine: "local_llm",
                      providerId: lp.id,
                      model: lp.model,
                    });
                    lastRequestedSigRef.current = "";
                    onRequestTranslatePage({
                      pageNumber: activePageNumber,
                      targetLang,
                      engine: "local_llm",
                      overrideLocalProviderId: lp.id,
                      overrideLocalModel: lp.model,
                    });
                  }}
                >
                  <ShieldCheckIcon size={12} />
                  <span>
                    {t("bilingual.useLocalLlmBtn", { provider: `${lp.name} (${lp.model})` })}
                  </span>
                </button>
              ))}
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={onOpenTranslationSettings}
              >
                <SettingsIcon size={12} />
                <span>{t("bilingual.configureLocalEngineBtn")}</span>
              </button>
            </div>
          </div>
        ) : error ? (
          <div class="prism-br-error-card">
            <div class="prism-br-error-text">{error}</div>
            <div class="prism-br-error-actions">
              <button
                type="button"
                class="prism-br-btn-primary"
                onClick={() => triggerManualTranslate(true)}
              >
                {t("common.retry")}
              </button>
              <button
                type="button"
                class="prism-btn-mini"
                onClick={onOpenTranslationSettings}
              >
                {t("bilingual.configureEnginesMenu")}
              </button>
            </div>
          </div>
        ) : (loading || autoPending) && !isCurrentPageLoaded ? (
          <div class="prism-br-skeleton-list" aria-busy="true">
            <div class="prism-br-loading-label">
              {t("bilingual.translatingPageStatus", { page: activePageNumber })}
            </div>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} class="prism-br-skeleton-card">
                <div class="prism-br-skel-line is-short" />
                <div class="prism-br-skel-line" />
                <div class="prism-br-skel-line is-med" />
              </div>
            ))}
          </div>
        ) : isCurrentPageLoaded && pageData ? (
          <div class={`prism-br-para-list is-${viewMode}`}>
            {loading && (
              <div class="prism-br-refreshing-banner">
                {t("bilingual.translatingPageStatus", { page: activePageNumber })}
              </div>
            )}
            {pageData.paragraphs.map((para, idx) => {
              const isSelected = activeParaId === para.id;
              const isLatexEquation =
                para.kind === "equation" &&
                (para.translatedText.startsWith("$$") ||
                  para.translatedText.startsWith("\\[") ||
                  para.translatedText.startsWith("\\begin{"));
              return (
                <div
                  key={para.id}
                  data-br-para-idx={idx}
                  class={`prism-br-para-card is-${para.kind} ${isSelected ? "is-active" : ""}`}
                  onClick={() => handleParagraphClick(para)}
                >
                  <span class="prism-br-para-jump" aria-hidden="true">
                    p.{pageData.pageNumber} · #{idx + 1}
                  </span>
                  {para.kind === "equation" ? (
                    isLatexEquation ? (
                      <div class="prism-br-eq-wrap">
                        <MarkdownRenderer
                          content={para.translatedText}
                          onJumpToCitation={onJumpToCitation}
                          onOpenUrl={onOpenUrl}
                          onCopy={onCopy}
                        />
                      </div>
                    ) : (
                      <div class="prism-br-eq-plain">{para.translatedText}</div>
                    )
                  ) : (
                    <>
                      {viewMode === "bilingual" && (
                        <div class="prism-br-src-text">{para.sourceText}</div>
                      )}
                      <div class="prism-br-tgt-text">
                        <MarkdownRenderer
                          content={para.translatedText}
                          onJumpToCitation={onJumpToCitation}
                          onOpenUrl={onOpenUrl}
                          onCopy={onCopy}
                        />
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div class="prism-br-empty-state">
            <span class="prism-br-empty-icon">
              <LanguagesIcon size={20} />
            </span>
            <strong>{t("bilingual.readyToTranslateTitle", { page: activePageNumber })}</strong>
            <p>{t("bilingual.readyToTranslateDesc")}</p>
            <button
              type="button"
              class="prism-btn-primary prism-btn-inline-icon"
              onClick={() => triggerManualTranslate(false)}
            >
              <LanguagesIcon size={13} />
              <span>{t("bilingual.translateCurrentPageBtn", { page: activePageNumber })}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
