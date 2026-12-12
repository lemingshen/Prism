import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ActiveCollectionMemoryIndicator } from "../../core/collectionMemory";
import { createTranslator, type ResolvedUiLocale } from "../../core/i18n";
import { clampAutoCompactThresholdPct } from "../../core/providers/catalog";
import type {
  AttachedContextItem,
  PdfOcrStatusSnapshot,
  ReadingContextSnapshot,
} from "../../core/types";
import { formatTokenCount } from "../../core/uiHelpers";
import { useI18n } from "../i18nContext";
import {
  BookmarkIcon,
  ClipboardIcon,
  CloseIcon,
  FileTextIcon,
  FolderIcon,
  GitBranchIcon,
  GlobeIcon,
  HighlighterIcon,
  ImageIcon,
  LanguagesIcon,
  NoteIcon,
  QuoteIcon,
  ShieldCheckIcon,
  TagIcon,
} from "./Icons";

interface ScopeHeaderProps {
  context: ReadingContextSnapshot;
  locale?: ResolvedUiLocale;
  isSynthesisMode?: boolean;
  personaIndicator?: {
    showPersona: boolean;
    personaActive: boolean;
    personaEnabled: boolean;
    languageShortBadge: string | null;
    languageLabel: string | null;
    tooltip: string;
  };
  ocrStatus?: PdfOcrStatusSnapshot | null;
  onTogglePersonaEnabled?: () => void;
  onOpenSettings?: () => void;
  onRunOcr?: (opts?: { forceRerun?: boolean; openConfirm?: boolean }) => void;
  onClearOcrCache?: () => void;
  onExportOcrToNote?: () => void;
  onEmbedOcrTextLayer?: () => void;
  onLaunchCodeBridge?: (repoUrl?: string) => void;
  codeRepoOpen?: boolean;
  codeRepoLoading?: boolean;
  hasCodeRepoReport?: boolean;
  bilingualOpen?: boolean;
  bilingualLoading?: boolean;
  onToggleBilingualReader?: () => void;
  memoryIndicator?: ActiveCollectionMemoryIndicator;
  onOpenCollectionMemory?: () => void;
  onToggleMemoryGlobalEnabled?: () => void;
}

export function ScopeHeader({
  context,
  locale = "en-US",
  isSynthesisMode = false,
  personaIndicator,
  ocrStatus = null,
  onTogglePersonaEnabled,
  onOpenSettings,
  onRunOcr,
  onClearOcrCache,
  onExportOcrToNote,
  onEmbedOcrTextLayer,
  onLaunchCodeBridge,
  codeRepoOpen = false,
  codeRepoLoading = false,
  hasCodeRepoReport = false,
  bilingualOpen = false,
  bilingualLoading = false,
  onToggleBilingualReader,
  memoryIndicator,
  onOpenCollectionMemory,
  onToggleMemoryGlobalEnabled,
}: ScopeHeaderProps): JSX.Element {
  const tr = createTranslator(locale);
  const [ocrMenuOpen, setOcrMenuOpen] = useState(false);
  const ocrWrapRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!ocrMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (ocrWrapRef.current && !ocrWrapRef.current.contains(e.target as Node)) {
        setOcrMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOcrMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [ocrMenuOpen]);

  const hasPaper = Boolean(context.title);
  const metaParts = [context.authorsSummary, context.year].filter(Boolean);
  const showPersonaPill = Boolean(personaIndicator?.showPersona);
  const showLangPill = Boolean(personaIndicator?.languageShortBadge);
  const showOcrBadge = Boolean(
    hasPaper && ocrStatus && ocrStatus.itemKey === context.itemKey && ocrStatus.cachedPageCount > 0,
  );
  const detectedCodeRepo = hasPaper ? (context.detectedCodeRepo ?? null) : null;
  const showCodeRepoPill = Boolean(
    onLaunchCodeBridge && (detectedCodeRepo || codeRepoOpen || codeRepoLoading || hasCodeRepoReport),
  );
  const showBilingualPill = Boolean(
    hasPaper &&
      onToggleBilingualReader &&
      context.readerType !== "snapshot" &&
      (context.source === "reader" || Boolean(context.attachmentKey)),
  );
  const showMemoryPill = Boolean(memoryIndicator?.showPill && onOpenCollectionMemory);

  const renderPersonaBadges = () => {
    if (
      !showPersonaPill &&
      !showLangPill &&
      !showOcrBadge &&
      !showCodeRepoPill &&
      !showBilingualPill &&
      !showMemoryPill
    ) {
      return null;
    }
    const ocrModelLabel = ocrStatus?.providerName
      ? `${ocrStatus.providerName} · ${ocrStatus.model ?? ""}`
      : (ocrStatus?.model ?? "Vision OCR");
    const ocrTooltip = ocrStatus
      ? tr("ocr.badgeTooltip", {
          model: ocrModelLabel,
          done: ocrStatus.cachedPageCount,
          total: ocrStatus.totalPages,
        })
      : "";
    return (
      <span class="prism-scope-badges">
        {showBilingualPill && onToggleBilingualReader && (
          <button
            type="button"
            class={`prism-bilingual-pill ${bilingualOpen ? "is-active" : ""} ${bilingualLoading && !bilingualOpen ? "is-running" : ""}`}
            title={tr("bilingual.contextPillTooltip")}
            aria-pressed={bilingualOpen}
            onClick={onToggleBilingualReader}
          >
            <LanguagesIcon size={10} />
            <span>{tr("bilingual.contextPill")}</span>
            {bilingualLoading && !bilingualOpen && (
              <span class="prism-pill-bg-dot" aria-hidden="true" />
            )}
          </button>
        )}
        {showCodeRepoPill && onLaunchCodeBridge && (
          <button
            type="button"
            class={`prism-code-repo-pill ${codeRepoOpen ? "is-active" : ""} ${codeRepoLoading && !codeRepoOpen ? "is-running" : ""}`}
            title={
              codeRepoLoading && !codeRepoOpen
                ? tr("codeBridge.panelRunningInBgTooltip")
                : detectedCodeRepo
                  ? tr("codeBridge.detectedPillTooltip", { repo: detectedCodeRepo.label })
                  : tr("codeBridge.commandLabel")
            }
            aria-pressed={codeRepoOpen}
            onClick={() => onLaunchCodeBridge(detectedCodeRepo?.url)}
          >
            <GitBranchIcon size={10} />
            <span>{tr("codeBridge.detectedPill")}</span>
            {codeRepoLoading && !codeRepoOpen && (
              <span class="prism-pill-bg-dot" aria-hidden="true" />
            )}
          </button>
        )}
        {showOcrBadge && ocrStatus && (
          <span ref={ocrWrapRef} class="prism-ocr-badge-wrap">
            <button
              type="button"
              class={`prism-ocr-badge ${ocrStatus.isComplete ? "is-complete" : "is-partial"}`}
              title={ocrTooltip}
              aria-expanded={ocrMenuOpen}
              aria-haspopup="menu"
              onClick={() => setOcrMenuOpen((v) => !v)}
            >
              <span>
                {ocrStatus.isComplete
                  ? "OCR"
                  : `OCR ${ocrStatus.cachedPageCount}/${ocrStatus.totalPages}`}
              </span>
            </button>
            {ocrMenuOpen && (
              <div class="prism-ocr-menu" role="menu">
                <div class="prism-ocr-menu-meta">
                  <div class="prism-ocr-menu-model">{ocrModelLabel}</div>
                  <div class="prism-ocr-menu-pages">
                    {tr("ocr.menuPagesCached", {
                      done: ocrStatus.cachedPageCount,
                      total: ocrStatus.totalPages,
                    })}
                    {(ocrStatus.embeddedPageCount ?? 0) > 0
                      ? ` · ${tr("ocr.menuPagesSelectable", {
                          count: ocrStatus.embeddedPageCount ?? 0,
                        })}`
                      : ""}
                  </div>
                </div>
                <div class="prism-popover-sep" />
                {!ocrStatus.isComplete && onRunOcr && (
                  <button
                    type="button"
                    class="prism-popover-option"
                    role="menuitem"
                    onClick={() => {
                      setOcrMenuOpen(false);
                      onRunOcr({ forceRerun: false, openConfirm: false });
                    }}
                  >
                    <span class="prism-popover-opt-name">{tr("ocr.resume")}</span>
                  </button>
                )}
                {onEmbedOcrTextLayer && (
                  <button
                    type="button"
                    class="prism-popover-option"
                    role="menuitem"
                    onClick={() => {
                      setOcrMenuOpen(false);
                      onEmbedOcrTextLayer();
                    }}
                  >
                    <span class="prism-popover-opt-name">
                      {(ocrStatus.embeddedPageCount ?? 0) > 0
                        ? tr("ocr.reembedTextLayerAction")
                        : tr("ocr.embedTextLayerAction")}
                    </span>
                  </button>
                )}
                {onRunOcr && (
                  <button
                    type="button"
                    class="prism-popover-option"
                    role="menuitem"
                    onClick={() => {
                      setOcrMenuOpen(false);
                      onRunOcr({ forceRerun: true, openConfirm: true });
                    }}
                  >
                    <span class="prism-popover-opt-name">{tr("ocr.rerunAction")}</span>
                  </button>
                )}
                {onExportOcrToNote && (
                  <button
                    type="button"
                    class="prism-popover-option"
                    role="menuitem"
                    onClick={() => {
                      setOcrMenuOpen(false);
                      onExportOcrToNote();
                    }}
                  >
                    <span class="prism-popover-opt-name">{tr("ocr.exportNoteAction")}</span>
                  </button>
                )}
                {onClearOcrCache && (
                  <button
                    type="button"
                    class="prism-popover-option is-danger"
                    role="menuitem"
                    onClick={() => {
                      setOcrMenuOpen(false);
                      onClearOcrCache();
                    }}
                  >
                    <span class="prism-popover-opt-name">{tr("ocr.clearCacheAction")}</span>
                  </button>
                )}
              </div>
            )}
          </span>
        )}
        {showMemoryPill && memoryIndicator && onOpenCollectionMemory && (
          <span
            class={`prism-memory-pill-group ${
              !memoryIndicator.globalEnabled ||
              (memoryIndicator.totalItemCount > 0 && !memoryIndicator.anyHubEnabled)
                ? "is-paused"
                : memoryIndicator.isInjecting
                  ? "is-active"
                  : ""
            }`}
          >
            <button
              type="button"
              class="prism-memory-pill-main"
              title={
                memoryIndicator.isInjecting
                  ? tr("memory.pillActiveTooltip", {
                      name: memoryIndicator.primaryCollectionName ?? "",
                      count: memoryIndicator.totalItemCount,
                    })
                  : !memoryIndicator.globalEnabled
                    ? tr("memory.pillPausedTooltip")
                    : tr("memory.pillEmptyTooltip", {
                        name: memoryIndicator.primaryCollectionName ?? "",
                      })
              }
              onClick={onOpenCollectionMemory}
            >
              <BookmarkIcon size={10} />
              <span>{tr("memory.contextPill")}</span>
              {memoryIndicator.totalItemCount > 0 && (
                <span class="prism-memory-pill-count">{memoryIndicator.totalItemCount}</span>
              )}
            </button>
            {memoryIndicator.totalItemCount > 0 && onToggleMemoryGlobalEnabled && (
              <button
                type="button"
                class="prism-memory-pill-toggle"
                title={
                  memoryIndicator.globalEnabled
                    ? tr("memory.pauseTooltip")
                    : tr("memory.resumeTooltip")
                }
                aria-label={
                  memoryIndicator.globalEnabled
                    ? tr("memory.pauseTooltip")
                    : tr("memory.resumeTooltip")
                }
                aria-pressed={memoryIndicator.globalEnabled}
                onClick={onToggleMemoryGlobalEnabled}
              >
                <span class="prism-memory-pill-dot" aria-hidden="true" />
              </button>
            )}
          </span>
        )}
        {showPersonaPill && personaIndicator && (
          <button
            type="button"
            class={`prism-persona-badge ${
              !personaIndicator.personaEnabled
                ? "is-paused"
                : personaIndicator.personaActive
                  ? "is-active"
                  : ""
            }`}
            title={personaIndicator.tooltip}
            aria-pressed={personaIndicator.personaEnabled}
            onClick={onTogglePersonaEnabled}
          >
            <span class="prism-persona-dot" aria-hidden="true" />
            <span>
              {personaIndicator.personaEnabled ? tr("scope.persona") : tr("scope.personaOff")}
            </span>
          </button>
        )}
        {showLangPill && personaIndicator?.languageShortBadge && (
          <button
            type="button"
            class="prism-lang-badge"
            title={tr("scope.preferredLangTooltip", {
              lang: personaIndicator.languageLabel ?? personaIndicator.languageShortBadge,
            })}
            onClick={onOpenSettings}
          >
            {personaIndicator.languageShortBadge}
          </button>
        )}
      </span>
    );
  };

  return (
    <div class="prism-context-strip" data-tour-id="context-bar">
      <div class="prism-active-target">
        {hasPaper ? (
          <div class="prism-target-compact">
            <FileTextIcon size={13} class="prism-target-icon" />
            <div class="prism-target-text-col">
              <span class="prism-target-title" title={context.title ?? undefined}>
                {context.title}
              </span>
              {metaParts.length > 0 && (
                <span class="prism-target-subtitle">{metaParts.join(" · ")}</span>
              )}
            </div>
            {renderPersonaBadges()}
            {isSynthesisMode ? (
              <span class="prism-synthesis-badge" title={tr("welcome.synthesisTitle")}>
                {tr("scope.synthesis")}
              </span>
            ) : context.source === "reader" && context.readerType === "epub" ? (
              <span
                class="prism-page-badge"
                title={
                  context.sectionLabel ? `EPUB · ${context.sectionLabel}` : tr("scope.epubReader")
                }
              >
                {context.currentPage
                  ? `EPUB · ${context.currentPage}${context.totalPages ? `/${context.totalPages}` : ""}`
                  : "EPUB"}
              </span>
            ) : context.source === "reader" && context.readerType === "snapshot" ? (
              <span
                class="prism-page-badge"
                title={
                  context.sectionLabel
                    ? `${tr("scope.webSnapshot")} · ${context.sectionLabel}`
                    : tr("scope.webSnapshot")
                }
              >
                {tr("scope.webBadge")}
              </span>
            ) : context.currentPage ? (
              <span class="prism-page-badge">
                p.{context.currentPage}
                {context.totalPages ? `/${context.totalPages}` : ""}
              </span>
            ) : (
              <span class="prism-source-badge">
                {context.source === "reader" ? "PDF" : tr("scope.itemBadge")}
              </span>
            )}
          </div>
        ) : context.collectionName ? (
          <div class="prism-target-compact">
            <FolderIcon size={13} class="prism-target-icon" />
            <span class="prism-target-title" title={context.collectionName}>
              {context.collectionName}
            </span>
            {renderPersonaBadges()}
          </div>
        ) : (
          <div class="prism-target-compact">
            <div class="prism-target-empty">{tr("scope.emptyHint")}</div>
            {renderPersonaBadges()}
          </div>
        )}
      </div>
    </div>
  );
}

interface ContextBudgetBarProps {
  items: AttachedContextItem[];
  implicitTokens?: number;
  conversationTokens: number;
  /** Optional authoritative single-turn context total (synchronized with auto-compact). */
  effectiveTotalTokens?: number;
  maxContextTokens: number;
  autoCompactThresholdPct?: number;
  sessionTokens?: number;
  sessionCostUsd?: number;
  showCostEstimates?: boolean;
  canCompact: boolean;
  isCompacting: boolean;
  onCompact: () => void;
  onAbortCompact: () => void;
  onRemove: (id: string) => void;
  /** Number of currently selected PDF annotations in Zotero Reader not yet attached (FR-49.2) */
  selectedAnnotationsCount?: number;
  selectedAnnotationsTooltip?: string;
  onAttachSelectedAnnotations?: () => void;
}

export function ContextBudgetBar({
  items,
  implicitTokens = 0,
  conversationTokens,
  effectiveTotalTokens,
  maxContextTokens,
  autoCompactThresholdPct,
  sessionTokens = 0,
  sessionCostUsd = 0,
  showCostEstimates = true,
  canCompact,
  isCompacting,
  onCompact,
  onAbortCompact,
  onRemove,
  selectedAnnotationsCount = 0,
  selectedAnnotationsTooltip,
  onAttachSelectedAnnotations,
}: ContextBudgetBarProps): JSX.Element | null {
  const { t } = useI18n();
  if (
    items.length === 0 &&
    selectedAnnotationsCount === 0 &&
    implicitTokens === 0 &&
    !canCompact &&
    !isCompacting &&
    sessionTokens === 0
  ) {
    return null;
  }

  const attachedTokens = items.reduce((sum, item) => sum + item.estimatedTokens, 0);
  const totalTokens =
    typeof effectiveTotalTokens === "number" && Number.isFinite(effectiveTotalTokens)
      ? Math.max(0, Math.round(effectiveTotalTokens))
      : implicitTokens + attachedTokens + conversationTokens;
  const ratio = maxContextTokens > 0 ? totalTokens / maxContextTokens : 0;
  const progressPct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  const thresholdPct =
    typeof autoCompactThresholdPct === "number"
      ? clampAutoCompactThresholdPct(autoCompactThresholdPct)
      : undefined;
  const thresholdRatio = typeof thresholdPct === "number" ? thresholdPct / 100 : undefined;
  const highMark = typeof thresholdRatio === "number" ? Math.min(0.85, thresholdRatio) : 0.85;
  const mediumMark =
    typeof thresholdRatio === "number" ? Math.min(0.6, thresholdRatio * 0.75) : 0.6;
  const budgetClass = ratio >= highMark ? "is-high" : ratio >= mediumMark ? "is-medium" : "";
  const isOverBudget = maxContextTokens > 0 && totalTokens > maxContextTokens;
  const budgetTooltip =
    typeof thresholdPct === "number" && maxContextTokens > 0
      ? t("scope.budgetAutoCompactTooltip", {
          pct: thresholdPct,
          tokens: formatTokenCount(Math.round(maxContextTokens * (thresholdPct / 100))),
        })
      : t("scope.budgetTooltip");

  const costLabel =
    showCostEstimates && sessionCostUsd > 0
      ? `$${sessionCostUsd < 0.01 ? sessionCostUsd.toFixed(4) : sessionCostUsd.toFixed(3)}`
      : null;

  return (
    <div class="prism-budget-wrap">
      {isOverBudget && (
        <div class="prism-budget-warn">
          <span>
            {t("scope.budgetOverCap", {
              total: formatTokenCount(totalTokens),
              cap: formatTokenCount(maxContextTokens),
            })}
          </span>
          {canCompact && !isCompacting && (
            <button type="button" class="prism-inline-link" onClick={onCompact}>
              {t("scope.compact")}
            </button>
          )}
        </div>
      )}

      {(items.length > 0 || (selectedAnnotationsCount > 0 && Boolean(onAttachSelectedAnnotations))) && (
        <div class="prism-pills-row">
          {selectedAnnotationsCount > 0 && onAttachSelectedAnnotations && (
            <button
              type="button"
              class="prism-selected-ann-pill"
              title={
                selectedAnnotationsTooltip ||
                t("contextBridge.selectedAnnotationsTooltip", {
                  count: selectedAnnotationsCount,
                })
              }
              onClick={onAttachSelectedAnnotations}
            >
              <HighlighterIcon size={11} class="prism-pill-icon" />
              <span class="prism-pill-label">
                {selectedAnnotationsCount === 1
                  ? t("contextBridge.selectedAnnotationSingle")
                  : t("contextBridge.selectedAnnotationsPlural", {
                      count: selectedAnnotationsCount,
                    })}
              </span>
              <span class="prism-selected-ann-action">{t("contextBridge.attachAction")}</span>
            </button>
          )}
          {items.map((item) => (
            <span
              key={item.id}
              class={`prism-context-pill kind-${item.kind} ${
                item.secretsRedacted ? "is-redacted" : ""
              }`}
              title={item.detail ?? item.label}
            >
              {item.kind === "selection" && item.annotationColor ? (
                <span
                  class="prism-ann-color-dot"
                  style={{ backgroundColor: item.annotationColor }}
                  aria-hidden="true"
                />
              ) : item.kind === "selection" ? (
                <QuoteIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "clipboard" ? (
                <ClipboardIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "collection" ? (
                <FolderIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "tag" ? (
                <TagIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "note" ? (
                <NoteIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "snapshot" ? (
                <GlobeIcon size={11} class="prism-pill-icon" />
              ) : item.kind === "media" ? (
                <ImageIcon size={11} class="prism-pill-icon" />
              ) : (
                <FileTextIcon size={11} class="prism-pill-icon" />
              )}
              <span class="prism-pill-label">{item.label}</span>
              {item.secretsRedacted && (
                <span
                  class="prism-pill-redacted-badge"
                  title={t("clipboard.redactedTooltip")}
                  aria-label={t("clipboard.redactedBadge")}
                >
                  <ShieldCheckIcon size={10} />
                </span>
              )}
              {item.estimatedTokens > 0 && (
                <span class="prism-pill-tokens">~{formatTokenCount(item.estimatedTokens)}</span>
              )}
              {item.removable && (
                <button
                  type="button"
                  class="prism-pill-remove"
                  aria-label={t("composer.removeItem", { name: item.label })}
                  onClick={() => onRemove(item.id)}
                >
                  <CloseIcon size={10} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      <div class="prism-budget-status-row">
        <div class="prism-budget-meter-group">
          <div class="prism-budget-track" aria-hidden="true">
            <div
              class={`prism-budget-fill ${budgetClass}`}
              style={{ width: `${progressPct}%` }}
            />
            {typeof thresholdPct === "number" && (
              <span
                class="prism-budget-threshold-mark"
                style={{ left: `${thresholdPct}%` }}
              />
            )}
          </div>
          <span
            class={`prism-budget-total ${budgetClass}`}
            title={budgetTooltip}
          >
            {formatTokenCount(totalTokens)}/{formatTokenCount(maxContextTokens)}
          </span>
          {showCostEstimates && sessionTokens > 0 && (
            <span
              class="prism-session-spend"
              title={
                costLabel
                  ? t("scope.sessionSpendCostTooltip", { tokens: sessionTokens, cost: costLabel })
                  : t("scope.sessionSpendTooltip", { tokens: sessionTokens })
              }
            >
              · {costLabel ?? `${formatTokenCount(sessionTokens)} tok`}
            </span>
          )}
        </div>

        <div class="prism-budget-right">
          {isCompacting ? (
            <>
              <span class="prism-compacting-status" role="status" aria-live="polite">
                {t("scope.compacting")}
              </span>
              <button
                type="button"
                class="prism-compact-btn is-cancelling"
                title={t("scope.cancelCompactTooltip")}
                onClick={onAbortCompact}
              >
                {t("common.cancel")}
              </button>
            </>
          ) : (
            canCompact && (
              <button
                type="button"
                class="prism-compact-btn"
                title={t("scope.compactTooltip")}
                onClick={onCompact}
              >
                {t("scope.compact")}
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
}
