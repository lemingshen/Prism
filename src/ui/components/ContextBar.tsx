import type { JSX } from "preact";
import { createTranslator, type ResolvedUiLocale } from "../../core/i18n";
import type { AttachedContextItem, ReadingContextSnapshot } from "../../core/types";
import { formatTokenCount } from "../../core/uiHelpers";
import { useI18n } from "../i18nContext";
import {
  CloseIcon,
  FileTextIcon,
  FolderIcon,
  GlobeIcon,
  ImageIcon,
  NoteIcon,
  QuoteIcon,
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
  onTogglePersonaEnabled?: () => void;
  onOpenSettings?: () => void;
}

export function ScopeHeader({
  context,
  locale = "en-US",
  isSynthesisMode = false,
  personaIndicator,
  onTogglePersonaEnabled,
  onOpenSettings,
}: ScopeHeaderProps): JSX.Element {
  const tr = createTranslator(locale);
  const hasPaper = Boolean(context.title);
  const metaParts = [context.authorsSummary, context.year].filter(Boolean);
  const showPersonaPill = Boolean(personaIndicator?.showPersona);
  const showLangPill = Boolean(personaIndicator?.languageShortBadge);

  const renderPersonaBadges = () => {
    if (!showPersonaPill && !showLangPill) {
      return null;
    }
    return (
      <span class="prism-scope-badges">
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
  maxContextTokens: number;
  sessionTokens?: number;
  sessionCostUsd?: number;
  showCostEstimates?: boolean;
  canCompact: boolean;
  isCompacting: boolean;
  onCompact: () => void;
  onAbortCompact: () => void;
  onRemove: (id: string) => void;
}

export function ContextBudgetBar({
  items,
  implicitTokens = 0,
  conversationTokens,
  maxContextTokens,
  sessionTokens = 0,
  sessionCostUsd = 0,
  showCostEstimates = true,
  canCompact,
  isCompacting,
  onCompact,
  onAbortCompact,
  onRemove,
}: ContextBudgetBarProps): JSX.Element | null {
  const { t } = useI18n();
  if (
    items.length === 0 &&
    implicitTokens === 0 &&
    !canCompact &&
    !isCompacting &&
    sessionTokens === 0
  ) {
    return null;
  }

  const attachedTokens = items.reduce((sum, item) => sum + item.estimatedTokens, 0);
  const totalTokens = implicitTokens + attachedTokens + conversationTokens;
  const ratio = maxContextTokens > 0 ? totalTokens / maxContextTokens : 0;
  const progressPct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  const budgetClass = ratio > 0.85 ? "is-high" : ratio > 0.6 ? "is-medium" : "";
  const isOverBudget = maxContextTokens > 0 && totalTokens > maxContextTokens;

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

      {items.length > 0 && (
        <div class="prism-pills-row">
          {items.map((item) => (
            <span
              key={item.id}
              class={`prism-context-pill kind-${item.kind}`}
              title={item.detail ?? item.label}
            >
              {item.kind === "selection" ? (
                <QuoteIcon size={11} class="prism-pill-icon" />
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
          </div>
          <span
            class={`prism-budget-total ${budgetClass}`}
            title={t("scope.budgetTooltip")}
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
