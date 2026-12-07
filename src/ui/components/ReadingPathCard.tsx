import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { JSX } from "preact";
import { normalizeGraphTitle } from "../../core/citationGraph";
import {
  exportReadingPathToMarkdown,
  resolveReadingPathLiveProposals,
} from "../../core/readingPath";
import type {
  ApprovalProposal,
  CitationAnchor,
  ReadingPathLevel,
  ReadingPathPayload,
  ReadingPathStep,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  CanvasIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  DownloadIcon,
  ExternalWindowIcon,
  FileTextIcon,
  RouteIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "./Icons";

type OwnershipFilter = "all" | "in_library" | "missing";

export interface ReadingPathCardProps {
  payload: ReadingPathPayload;
  proposals?: readonly ApprovalProposal[];
  proposingImport?: boolean;
  proposeImportError?: string | null;
  loadingBriefItemKeys?: Record<string, boolean>;
  briefErrorsByItemKey?: Record<string, string>;
  onOpenPaper?: (target: {
    itemKey: string;
    attachmentKey?: string;
    libraryID?: number;
  }) => void;
  onJumpToCitation?: (citation: CitationAnchor) => void;
  onOpenPrismBrief?: (itemKey: string, libraryID?: number) => void;
  onProposeImport?: (steps: ReadingPathStep[]) => void;
  onSendToCanvas?: (payload: ReadingPathPayload) => void;
  onOpenUrl?: (url: string) => void;
}

export function ReadingPathCard({
  payload,
  proposals,
  proposingImport = false,
  proposeImportError = null,
  loadingBriefItemKeys,
  briefErrorsByItemKey,
  onOpenPaper,
  onJumpToCitation,
  onOpenPrismBrief,
  onProposeImport,
  onSendToCanvas,
  onOpenUrl,
}: ReadingPathCardProps): JSX.Element {
  const { t } = useI18n();
  const [filter, setFilter] = useState<OwnershipFilter>("all");
  const [completedIds, setCompletedIds] = useState<Set<string>>(() => new Set());
  const [expandedBriefIds, setExpandedBriefIds] = useState<Set<string>>(() => new Set());
  const [copiedMd, setCopiedMd] = useState(false);

  const { livePayload, pendingStepIds, newlyImportedStepIds } = useMemo(
    () => resolveReadingPathLiveProposals(payload, proposals),
    [payload, proposals],
  );

  const prereqSteps = useMemo(
    () => livePayload.steps.filter((s) => !s.isTargetPaper),
    [livePayload.steps],
  );

  const importableMissingSteps = useMemo(
    () =>
      prereqSteps.filter(
        (s) => s.ownership === "missing" && !pendingStepIds.has(s.id),
      ),
    [prereqSteps, pendingStepIds],
  );

  // Auto-reset filter if live commits drop the filtered bucket to 0
  useEffect(() => {
    if (filter === "missing" && livePayload.missingCount === 0) {
      setFilter("all");
    } else if (filter === "in_library" && livePayload.inLibraryCount === 0) {
      setFilter("all");
    }
  }, [filter, livePayload.inLibraryCount, livePayload.missingCount]);

  const stepById = useMemo(() => {
    const map = new Map<string, ReadingPathStep>();
    for (const s of livePayload.steps) map.set(s.id, s);
    return map;
  }, [livePayload.steps]);

  const completedPrereqCount = useMemo(
    () => prereqSteps.filter((s) => completedIds.has(s.id)).length,
    [prereqSteps, completedIds],
  );

  const filteredSteps = useMemo(() => {
    if (filter === "all") return livePayload.steps;
    if (filter === "in_library") {
      return livePayload.steps.filter((s) => s.isTargetPaper || s.ownership === "in_library");
    }
    return livePayload.steps.filter((s) => s.isTargetPaper || s.ownership === "missing");
  }, [livePayload.steps, filter]);

  const groupedByLevel = useMemo(() => {
    const levels: Array<{ level: ReadingPathLevel; steps: ReadingPathStep[] }> = [];
    for (const lvl of [1, 2, 3] as const) {
      const items = filteredSteps.filter((s) => s.level === lvl);
      if (items.length > 0) levels.push({ level: lvl, steps: items });
    }
    return levels;
  }, [filteredSteps]);

  const toggleStepDone = useCallback((stepId: string) => {
    setCompletedIds((prev) => {
      const next = new Set(prev);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      return next;
    });
  }, []);

  const handleToggleBrief = useCallback(
    (step: ReadingPathStep) => {
      if (!step.itemKey) return;
      const isAlreadyOpen = expandedBriefIds.has(step.id);
      setExpandedBriefIds((prev) => {
        const next = new Set(prev);
        if (next.has(step.id)) next.delete(step.id);
        else next.add(step.id);
        return next;
      });
      if (!isAlreadyOpen && !step.briefCoreQuestion && !step.briefOneLiner && onOpenPrismBrief) {
        onOpenPrismBrief(step.itemKey, step.libraryID ?? livePayload.targetLibraryID);
      }
    },
    [expandedBriefIds, onOpenPrismBrief, livePayload.targetLibraryID],
  );

  const handleJumpTargetPage = useCallback(
    (step: ReadingPathStep) => {
      if (!onJumpToCitation || !step.citedOnPage) return;
      onJumpToCitation({
        id: `rp-cit-${step.id}`,
        itemKey: livePayload.targetItemKey,
        attachmentKey: livePayload.targetAttachmentKey,
        libraryID: livePayload.targetLibraryID,
        paperTitle: livePayload.targetTitle,
        authorYear: livePayload.targetAuthorsYear ?? "",
        pageNumber: step.citedOnPage,
        pageIndex: Math.max(0, step.citedOnPage - 1),
        quoteSnippet: step.citedQuote || step.paperTitle,
      });
    },
    [onJumpToCitation, livePayload],
  );

  const handleCopyMarkdown = useCallback(() => {
    const md = exportReadingPathToMarkdown(livePayload);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(md);
    }
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 1800);
  }, [livePayload]);

  const levelHeading = (level: ReadingPathLevel): { tag: string; title: string; subtitle: string } => {
    if (level === 1) {
      return {
        tag: t("readingPath.level1Tag"),
        title: t("readingPath.level1Title"),
        subtitle: t("readingPath.level1Sub"),
      };
    }
    if (level === 2) {
      return {
        tag: t("readingPath.level2Tag"),
        title: t("readingPath.level2Title"),
        subtitle: t("readingPath.level2Sub"),
      };
    }
    return {
      tag: t("readingPath.level3Tag"),
      title: t("readingPath.level3Title"),
      subtitle: t("readingPath.level3Sub"),
    };
  };

  return (
    <div class="prism-rp-card" role="region" aria-label={t("readingPath.cardTitle")}>
      {/* Header */}
      <div class="prism-rp-header">
        <div class="prism-rp-title-group">
          <span class="prism-rp-icon-badge" aria-hidden="true">
            <RouteIcon size={15} />
          </span>
          <div class="prism-rp-title-meta">
            <div class="prism-rp-title-row">
              {onOpenPaper && livePayload.targetItemKey ? (
                <button
                  type="button"
                  class="prism-rp-title-link"
                  title={t("readingPath.openTargetTooltip")}
                  onClick={() =>
                    onOpenPaper({
                      itemKey: livePayload.targetItemKey,
                      attachmentKey: livePayload.targetAttachmentKey,
                      libraryID: livePayload.targetLibraryID,
                    })
                  }
                >
                  {livePayload.targetTitle}
                </button>
              ) : (
                <span class="prism-rp-title">{livePayload.targetTitle}</span>
              )}
            </div>
            {(livePayload.targetAuthorsYear || livePayload.targetVenue) && (
              <div class="prism-rp-subline">
                {[livePayload.targetAuthorsYear, livePayload.targetVenue]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            )}
          </div>
        </div>

        <div class="prism-rp-pills-row">
          <span class="prism-rp-pill is-time">
            {t("readingPath.prepBudget", {
              minutes: livePayload.totalEstimatedMinutes,
              count: prereqSteps.length,
            })}
          </span>
          {prereqSteps.length > 0 && completedPrereqCount > 0 && (
            <span
              class={`prism-rp-pill ${
                completedPrereqCount === prereqSteps.length ? "is-done-all" : "is-progress"
              }`}
            >
              <CheckIcon size={10} />
              <span>
                {t("readingPath.progressDone", {
                  done: completedPrereqCount,
                  total: prereqSteps.length,
                })}
              </span>
            </span>
          )}
          {prereqSteps.length > 0 &&
            livePayload.missingCount === 0 &&
            livePayload.inLibraryCount > 0 && (
              <span class="prism-rp-pill is-done-all">
                <CheckIcon size={10} />
                <span>{t("readingPath.allInLibraryPill")}</span>
              </span>
            )}
          {livePayload.privacyProtected ? (
            <span class="prism-rp-pill is-privacy" title={t("readingPath.privacyOfflineTooltip")}>
              <ShieldCheckIcon size={11} />
              <span>{t("readingPath.privacyOfflineBadge")}</span>
            </span>
          ) : livePayload.offlineMode ? (
            <span class="prism-rp-pill is-offline" title={t("readingPath.offlineFallbackTooltip")}>
              <span>{t("readingPath.offlineFallbackBadge")}</span>
            </span>
          ) : livePayload.openAlexEnrichedCount > 0 ? (
            <span class="prism-rp-pill is-enriched">
              <span>
                {t("readingPath.openAlexBadge", { count: livePayload.openAlexEnrichedCount })}
              </span>
            </span>
          ) : null}
          {livePayload.focusAngle && (
            <span class="prism-rp-pill is-focus" title={livePayload.focusAngle}>
              {t("readingPath.focusPill", { focus: livePayload.focusAngle })}
            </span>
          )}
        </div>
      </div>

      {/* Overview Callout */}
      {livePayload.overview && <div class="prism-rp-overview">{livePayload.overview}</div>}

      {/* 3-Column Interactive KPI Filter Scoreboard */}
      <div class="prism-rp-kpi-grid" role="group" aria-label={t("readingPath.filterGroupAria")}>
        <button
          type="button"
          class={`prism-rp-kpi-tile is-all ${filter === "all" ? "is-active" : ""}`}
          aria-pressed={filter === "all"}
          onClick={() => setFilter("all")}
        >
          <span class="prism-rp-kpi-num">{prereqSteps.length}</span>
          <span class="prism-rp-kpi-label">
            <span class="prism-rp-kpi-dot is-all" aria-hidden="true" />
            <span>{t("readingPath.kpiPrereqs")}</span>
          </span>
        </button>
        <button
          type="button"
          class={`prism-rp-kpi-tile is-inlib ${filter === "in_library" ? "is-active" : ""}`}
          aria-pressed={filter === "in_library"}
          disabled={livePayload.inLibraryCount === 0}
          onClick={() => setFilter((f) => (f === "in_library" ? "all" : "in_library"))}
        >
          <span class="prism-rp-kpi-num">{livePayload.inLibraryCount}</span>
          <span class="prism-rp-kpi-label">
            <span class="prism-rp-kpi-dot is-inlib" aria-hidden="true" />
            <span>{t("readingPath.kpiInLibrary")}</span>
          </span>
        </button>
        <button
          type="button"
          class={`prism-rp-kpi-tile is-missing ${filter === "missing" ? "is-active" : ""}`}
          aria-pressed={filter === "missing"}
          disabled={livePayload.missingCount === 0}
          onClick={() => setFilter((f) => (f === "missing" ? "all" : "missing"))}
        >
          <span class="prism-rp-kpi-num">{livePayload.missingCount}</span>
          <span class="prism-rp-kpi-label">
            <span class="prism-rp-kpi-dot is-missing" aria-hidden="true" />
            <span>
              {livePayload.missingOaCount > 0
                ? t("readingPath.kpiMissingWithOa", { oa: livePayload.missingOaCount })
                : t("readingPath.kpiMissing")}
            </span>
          </span>
        </button>
      </div>

      {/* Ordered 3-Tier Learning Ladder */}
      <div class="prism-rp-ladder">
        {groupedByLevel.map((group, gIdx) => {
          const info = levelHeading(group.level);
          return (
            <div key={`lvl-${group.level}`} class={`prism-rp-tier is-level-${group.level}`}>
              <div class="prism-rp-tier-header">
                <span class={`prism-rp-tier-badge is-level-${group.level}`}>{info.tag}</span>
                <span class="prism-rp-tier-title">{info.title}</span>
                <span class="prism-rp-tier-sub">{info.subtitle}</span>
              </div>

              <div class={`prism-rp-step-list is-level-${group.level}`}>
                {group.steps.map((step) => {
                  const isDone = completedIds.has(step.id);
                  const isPendingImport = pendingStepIds.has(step.id);
                  const isNewlyImported = newlyImportedStepIds.has(step.id);
                  const isBriefOpen = expandedBriefIds.has(step.id);
                  const isBriefLoading = Boolean(
                    step.itemKey && loadingBriefItemKeys?.[step.itemKey],
                  );
                  const briefErr = step.itemKey ? briefErrorsByItemKey?.[step.itemKey] : undefined;
                  const showDistinctPaperTitle =
                    !step.isTargetPaper &&
                    Boolean(step.paperTitle) &&
                    normalizeGraphTitle(step.conceptTitle) !== normalizeGraphTitle(step.paperTitle);

                  const depSteps = step.prerequisiteIds
                    .map((depId) => stepById.get(depId))
                    .filter((d): d is ReadingPathStep => Boolean(d));

                  const extUrl =
                    step.url ||
                    step.openAccessPdfUrl ||
                    (step.doi ? `https://doi.org/${step.doi}` : undefined) ||
                    (step.arxivId ? `https://arxiv.org/abs/${step.arxivId}` : undefined);

                  return (
                    <div
                      key={step.id}
                      class={`prism-rp-step is-level-${step.level} is-own-${step.ownership} ${
                        step.isTargetPaper ? "is-target" : ""
                      } ${isDone ? "is-done" : ""}`}
                    >
                      <div class="prism-rp-step-top">
                        {!step.isTargetPaper ? (
                          <button
                            type="button"
                            class={`prism-rp-step-check ${isDone ? "is-checked" : ""}`}
                            aria-pressed={isDone}
                            title={
                              isDone
                                ? t("readingPath.markStepUnread")
                                : t("readingPath.markStepDone")
                            }
                            onClick={() => toggleStepDone(step.id)}
                          >
                            {isDone ? <CheckIcon size={11} /> : <span>{step.stepNumber}</span>}
                          </button>
                        ) : (
                          <span class="prism-rp-step-num-target" aria-hidden="true">
                            {step.stepNumber}
                          </span>
                        )}

                        <div class="prism-rp-step-heading-col">
                          <div class="prism-rp-step-title-row">
                            <span class="prism-rp-step-concept">
                              {step.isTargetPaper ? step.paperTitle : step.conceptTitle}
                            </span>
                            {step.isTargetPaper ? (
                              <span class="prism-rp-own-badge is-target">
                                {t("readingPath.badgeTargetPaper")}
                              </span>
                            ) : isNewlyImported ? (
                              <span class="prism-rp-own-badge is-inlib">
                                <CheckIcon size={10} />
                                <span>{t("readingPath.badgeImported")}</span>
                              </span>
                            ) : step.ownership === "in_library" ? (
                              <span class="prism-rp-own-badge is-inlib">
                                <CheckIcon size={10} />
                                <span>{t("readingPath.badgeInLibrary")}</span>
                              </span>
                            ) : step.ownership === "concept_only" ? (
                              <span class="prism-rp-own-badge is-concept">
                                {t("readingPath.badgeConceptOnly")}
                              </span>
                            ) : isPendingImport ? (
                              <span class="prism-rp-own-badge is-pending">
                                {t("readingPath.badgePendingImport")}
                              </span>
                            ) : (
                              <span class="prism-rp-own-badge is-missing">
                                {step.openAccessPdfUrl
                                  ? t("readingPath.badgeMissingOa")
                                  : t("readingPath.badgeMissing")}
                              </span>
                            )}
                          </div>

                          {showDistinctPaperTitle && (
                            <div class="prism-rp-step-paper-title">{step.paperTitle}</div>
                          )}

                          <div class="prism-rp-step-meta">
                            {step.authorsYear && <span>{step.authorsYear}</span>}
                            {step.venue && <span>{step.venue}</span>}
                            {typeof step.citationCount === "number" && step.citationCount > 0 && (
                              <span>
                                {t("readingPath.citationsMeta", {
                                  count: step.citationCount.toLocaleString(),
                                })}
                              </span>
                            )}
                            {typeof step.estimatedMinutes === "number" && !step.isTargetPaper && (
                              <span class="prism-rp-min-tag">~{step.estimatedMinutes}m</span>
                            )}
                            {depSteps.length > 0 && (
                              <span
                                class="prism-rp-deps-tag"
                                title={depSteps
                                  .map((d) => `#${d.stepNumber} ${d.conceptTitle}`)
                                  .join(" · ")}
                              >
                                {t("readingPath.buildsOnSteps", {
                                  steps: depSteps.map((d) => `#${d.stepNumber}`).join(", "),
                                })}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* What to learn before returning + Why needed */}
                      {step.whatToLearn && (
                        <div class="prism-rp-learn-box">
                          <div class="prism-rp-learn-head">
                            <span class="prism-rp-learn-label">
                              {step.isTargetPaper
                                ? t("readingPath.readyToReadLabel")
                                : t("readingPath.whatToLearnLabel")}
                            </span>
                            {step.citedOnPage && onJumpToCitation && !step.isTargetPaper && (
                              <button
                                type="button"
                                class={`prism-rp-page-chip ${
                                  step.citedPageVerified ? "is-verified" : ""
                                }`}
                                title={
                                  step.citedQuote
                                    ? `${t("readingPath.citedOnPageTooltip", { page: step.citedOnPage })}: "${step.citedQuote}"`
                                    : t("readingPath.citedOnPageTooltip", {
                                        page: step.citedOnPage,
                                      })
                                }
                                onClick={() => handleJumpTargetPage(step)}
                              >
                                {step.citedPageVerified && <ShieldCheckIcon size={10} />}
                                <span>p. {step.citedOnPage}</span>
                              </button>
                            )}
                          </div>
                          <p class="prism-rp-learn-text">{step.whatToLearn}</p>
                          {step.whyNeeded && !step.isTargetPaper && (
                            <p class="prism-rp-why-text">
                              <span class="prism-rp-why-prefix">
                                {t("readingPath.whyNeededPrefix")}
                              </span>{" "}
                              {step.whyNeeded}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Expandable inline Prism Brief drawer for owned Zotero papers */}
                      {step.ownership === "in_library" && isBriefOpen && (
                        <div class="prism-rp-brief-drawer">
                          {isBriefLoading ? (
                            <div class="prism-rp-brief-loading">
                              <SparklesIcon size={11} />
                              <span>{t("readingPath.loadingBrief")}</span>
                            </div>
                          ) : briefErr ? (
                            <div class="prism-rp-brief-error">{briefErr}</div>
                          ) : step.briefCoreQuestion ||
                            step.briefKeyMethod ||
                            step.briefOneLiner ? (
                            <div class="prism-rp-brief-content">
                              {step.briefCoreQuestion && (
                                <div class="prism-rp-brief-row">
                                  <strong>{t("readingPath.briefProblem")}: </strong>
                                  <span>{step.briefCoreQuestion}</span>
                                </div>
                              )}
                              {step.briefKeyMethod && (
                                <div class="prism-rp-brief-row">
                                  <strong>{t("readingPath.briefMethod")}: </strong>
                                  <span>{step.briefKeyMethod}</span>
                                </div>
                              )}
                              {!step.briefCoreQuestion &&
                                !step.briefKeyMethod &&
                                step.briefOneLiner && (
                                  <div class="prism-rp-brief-row">{step.briefOneLiner}</div>
                                )}
                              {step.briefMainFindings && step.briefMainFindings.length > 0 && (
                                <ul class="prism-rp-brief-findings">
                                  {step.briefMainFindings.slice(0, 3).map((finding, idx) => (
                                    <li key={idx}>{finding}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          ) : (
                            <div class="prism-rp-brief-loading">
                              <span>{t("readingPath.briefUnavailable")}</span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Step Action Row */}
                      {(step.ownership === "in_library" && step.itemKey) ||
                      step.ownership === "missing" ? (
                        <div class="prism-rp-step-actions">
                          {step.ownership === "in_library" && step.itemKey && (
                            <>
                              {onOpenPaper && (
                                <button
                                  type="button"
                                  class="prism-rp-action-btn is-open-pdf"
                                  onClick={() =>
                                    onOpenPaper({
                                      itemKey: step.itemKey!,
                                      attachmentKey: step.attachmentKey,
                                      libraryID: step.libraryID ?? livePayload.targetLibraryID,
                                    })
                                  }
                                >
                                  <FileTextIcon size={11} />
                                  <span>
                                    {step.hasPdf
                                      ? t("readingPath.openPdfBtn")
                                      : t("readingPath.openItemBtn")}
                                  </span>
                                </button>
                              )}
                              {onOpenPrismBrief && (
                                <button
                                  type="button"
                                  class={`prism-rp-action-btn is-brief ${
                                    isBriefOpen ? "is-active" : ""
                                  }`}
                                  disabled={isBriefLoading}
                                  onClick={() => handleToggleBrief(step)}
                                >
                                  <SparklesIcon size={11} />
                                  <span>
                                    {isBriefLoading
                                      ? t("readingPath.loadingBriefShort")
                                      : t("readingPath.openBriefBtn")}
                                  </span>
                                  {isBriefOpen ? (
                                    <ChevronUpIcon size={10} />
                                  ) : (
                                    <ChevronDownIcon size={10} />
                                  )}
                                </button>
                              )}
                            </>
                          )}

                          {step.ownership === "missing" && (
                            <>
                              {onProposeImport && !isPendingImport && (
                                <button
                                  type="button"
                                  class="prism-rp-action-btn is-import-oa"
                                  disabled={proposingImport}
                                  onClick={() => onProposeImport([step])}
                                >
                                  <DownloadIcon size={11} />
                                  <span>
                                    {step.openAccessPdfUrl
                                      ? t("readingPath.importOaPdfBtn")
                                      : t("readingPath.importPaperBtn")}
                                  </span>
                                </button>
                              )}
                              {extUrl && onOpenUrl && (
                                <button
                                  type="button"
                                  class="prism-rp-action-btn is-link"
                                  title={extUrl}
                                  onClick={() => onOpenUrl(extUrl)}
                                >
                                  <ExternalWindowIcon size={11} />
                                  <span>{t("readingPath.viewSourceBtn")}</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {gIdx < groupedByLevel.length - 1 && (
                <div class="prism-rp-tier-connector" aria-hidden="true">
                  <span class="prism-rp-tier-connector-line" />
                  <span class="prism-rp-tier-arrow">↓</span>
                  <span class="prism-rp-tier-connector-line" />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {proposeImportError && (
        <div class="prism-rp-error-banner" role="alert">
          {proposeImportError}
        </div>
      )}

      {/* Footer Handoff Bar */}
      <div class="prism-rp-footer">
        <div class="prism-rp-footer-left">
          {onSendToCanvas && (
            <button
              type="button"
              class="prism-btn-primary prism-btn-xs prism-rp-canvas-btn"
              onClick={() => onSendToCanvas(livePayload)}
            >
              <CanvasIcon size={12} />
              <span>{t("readingPath.sendToCanvasBtn")}</span>
            </button>
          )}
          {importableMissingSteps.length >= 2 && onProposeImport && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              disabled={proposingImport}
              onClick={() => onProposeImport(importableMissingSteps)}
            >
              <DownloadIcon size={11} />
              <span>
                {proposingImport
                  ? t("readingPath.stagingImport")
                  : t("readingPath.importAllMissingBtn", {
                      count: importableMissingSteps.length,
                    })}
              </span>
            </button>
          )}
        </div>

        <button
          type="button"
          class={`prism-btn-mini prism-btn-inline-icon ${copiedMd ? "is-copied" : ""}`}
          onClick={handleCopyMarkdown}
        >
          {copiedMd ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
          <span>{copiedMd ? t("common.copied") : t("readingPath.copyMdBtn")}</span>
        </button>
      </div>
    </div>
  );
}
