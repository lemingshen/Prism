import type { JSX } from "preact";
import { useMemo, useState } from "preact/hooks";
import {
  exportGuidedReadToMarkdown,
  getGuidedReadRoleMeta,
} from "../../core/guidedRead";
import type {
  CitationAnchor,
  GuidedReadKeyPassage,
  GuidedReadPassageRole,
  GuidedReadPayload,
  GuidedReadPriority,
  GuidedReadSectionItem,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  CheckIcon,
  CompassGapIcon,
  CopyIcon,
  HighlighterIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "./Icons";

export interface GuidedReadCardProps {
  payload: GuidedReadPayload;
  proposingHighlights?: boolean;
  proposeError?: string | null;
  hasPendingHighlightProposal?: boolean;
  hasCommittedHighlightProposal?: boolean;
  onOpenPaper?: (target: {
    itemKey: string;
    attachmentKey?: string;
    libraryID?: number;
  }) => void;
  onProposeHighlights?: (
    itemKey: string,
    libraryID: number | undefined,
    passages: Array<{
      pageNumber: number;
      quoteText: string;
      color: string;
      comment: string;
      tags?: string[];
    }>,
  ) => void;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onCopyText: (text: string) => void;
}

type SectionFilterTab = "all" | GuidedReadPriority;

function buildSectionJump(payload: GuidedReadPayload, sec: GuidedReadSectionItem): CitationAnchor {
  return {
    id: `gr-jump-${payload.id}-${sec.id}`,
    itemKey: payload.itemKey,
    attachmentKey: payload.attachmentKey,
    libraryID: payload.libraryID,
    paperTitle: payload.paperTitle,
    authorYear: payload.authorsYear,
    pageNumber: sec.pageNumber,
    pageIndex: Math.max(0, sec.pageNumber - 1),
    quoteSnippet: sec.anchorQuote || sec.heading,
    label: `${sec.heading} (p. ${sec.pageNumber})`,
  };
}

function buildPassageJump(payload: GuidedReadPayload, pass: GuidedReadKeyPassage): CitationAnchor {
  return {
    id: `gr-jump-${payload.id}-${pass.id}`,
    itemKey: payload.itemKey,
    attachmentKey: payload.attachmentKey,
    libraryID: payload.libraryID,
    paperTitle: payload.paperTitle,
    authorYear: payload.authorsYear,
    pageNumber: pass.pageNumber,
    pageIndex: Math.max(0, pass.pageNumber - 1),
    quoteSnippet: pass.quote,
    label: `${pass.label} (p. ${pass.pageNumber})`,
  };
}

export function GuidedReadCard({
  payload,
  proposingHighlights = false,
  proposeError = null,
  hasPendingHighlightProposal = false,
  hasCommittedHighlightProposal = false,
  onOpenPaper,
  onProposeHighlights,
  onJumpToCitation,
  onCopyText,
}: GuidedReadCardProps): JSX.Element {
  const { t } = useI18n();
  const [activeFilter, setActiveFilter] = useState<SectionFilterTab>("all");
  const [completedSectionIds, setCompletedSectionIds] = useState<Record<string, boolean>>({});
  const [selectedPassageIds, setSelectedPassageIds] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const kp of payload.keyPassages) {
      init[kp.id] = true;
    }
    return init;
  });
  const [copiedMd, setCopiedMd] = useState(false);

  const completedSectionCount = useMemo(
    () => payload.sections.filter((s) => Boolean(completedSectionIds[s.id])).length,
    [completedSectionIds, payload.sections],
  );

  const toggleSectionCompleted = (id: string) => {
    setCompletedSectionIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const counts = useMemo(() => {
    let mustRead = 0;
    let skim = 0;
    let skip = 0;
    for (const s of payload.sections) {
      if (s.priority === "must_read") mustRead += 1;
      else if (s.priority === "skim") skim += 1;
      else skip += 1;
    }
    return { mustRead, skim, skip };
  }, [payload.sections]);

  const visibleSections = useMemo(() => {
    if (activeFilter === "all") return payload.sections;
    return payload.sections.filter((s) => s.priority === activeFilter);
  }, [activeFilter, payload.sections]);

  const selectedPassages = useMemo(
    () => payload.keyPassages.filter((kp) => Boolean(selectedPassageIds[kp.id])),
    [payload.keyPassages, selectedPassageIds],
  );

  const roleLabel = (role: GuidedReadPassageRole): string => {
    switch (role) {
      case "core_claim":
        return t("guidedRead.roleCoreClaim");
      case "key_method":
        return t("guidedRead.roleKeyMethod");
      case "headline_result":
        return t("guidedRead.roleHeadlineResult");
      case "main_limitation":
        return t("guidedRead.roleMainLimitation");
      case "experimental_setup":
        return t("guidedRead.roleExperimentalSetup");
    }
  };

  const priorityLabel = (p: GuidedReadPriority): string => {
    if (p === "must_read") return t("guidedRead.priorityMustRead");
    if (p === "skim") return t("guidedRead.prioritySkim");
    return t("guidedRead.prioritySkip");
  };

  const togglePassage = (id: string) => {
    setSelectedPassageIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleToggleAllPassages = () => {
    const allChecked =
      payload.keyPassages.length > 0 &&
      payload.keyPassages.every((kp) => Boolean(selectedPassageIds[kp.id]));
    const next: Record<string, boolean> = {};
    if (!allChecked) {
      for (const kp of payload.keyPassages) next[kp.id] = true;
    }
    setSelectedPassageIds(next);
  };

  const handleApplyHighlights = () => {
    if (!onProposeHighlights || selectedPassages.length === 0) return;
    onProposeHighlights(
      payload.itemKey,
      payload.libraryID,
      selectedPassages.map((kp) => {
        const meta = getGuidedReadRoleMeta(kp.role);
        const label = roleLabel(kp.role);
        return {
          pageNumber: kp.pageNumber,
          quoteText: kp.quote,
          color: kp.colorHex || meta.colorHex,
          comment: kp.comment ? `[${label}] ${kp.comment}` : `[${label}]`,
          tags: ["prism-guided-read", meta.tagSlug],
        };
      }),
    );
  };

  const handleCopyMarkdown = () => {
    onCopyText(exportGuidedReadToMarkdown(payload));
    setCopiedMd(true);
    window.setTimeout(() => setCopiedMd(false), 1800);
  };

  return (
    <section class="prism-gr-card" aria-label={t("guidedRead.cardAria")}>
      {/* Header */}
      <div class="prism-gr-header">
        <div class="prism-gr-title-group">
          <span class="prism-gr-icon-badge" aria-hidden="true">
            <CompassGapIcon size={14} />
          </span>
          <div class="prism-gr-title-copy">
            {onOpenPaper ? (
              <button
                type="button"
                class="prism-gr-title-btn"
                title={t("guidedRead.openPaperTooltip")}
                onClick={() =>
                  onOpenPaper({
                    itemKey: payload.itemKey,
                    attachmentKey: payload.attachmentKey,
                    libraryID: payload.libraryID,
                  })
                }
              >
                {payload.paperTitle}
              </button>
            ) : (
              <strong class="prism-gr-title">{payload.paperTitle}</strong>
            )}
            {(payload.authorsYear || payload.venue) && (
              <div class="prism-gr-sub">
                {payload.authorsYear && <span>{payload.authorsYear}</span>}
                {payload.venue && <span>· {payload.venue}</span>}
              </div>
            )}
            <div class="prism-gr-meta-row">
              <span class="prism-gr-meta-pill is-time">
                {t("guidedRead.timeBadge", {
                  mustMin: payload.mustReadMinutes,
                  deepMin: payload.estimatedDeepReadMinutes,
                  pages: payload.totalPages,
                })}
              </span>
              {payload.totalPassagesCount > 0 && (
                <span class="prism-gr-meta-pill is-verified">
                  <ShieldCheckIcon size={10} />
                  <span>
                    {t("guidedRead.verifiedBadge", {
                      verified: payload.verifiedPassagesCount,
                      total: payload.totalPassagesCount,
                    })}
                  </span>
                </span>
              )}
              {payload.personaActive && (
                <span
                  class="prism-gr-meta-pill is-persona"
                  title={payload.personaSummary || t("guidedRead.personaPill")}
                >
                  <SparklesIcon size={10} />
                  <span>{t("guidedRead.personaPill")}</span>
                </span>
              )}
              {payload.focusAngle && (
                <span class="prism-gr-meta-pill is-focus" title={payload.focusAngle}>
                  {payload.focusAngle.length > 42
                    ? `${payload.focusAngle.slice(0, 40)}…`
                    : payload.focusAngle}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Orientation TL;DR */}
        {payload.tldr && <p class="prism-gr-tldr">{payload.tldr}</p>}

        {/* 3-Column Clickable Priority Scoreboard */}
        <div class="prism-gr-kpi-grid" role="group" aria-label={t("guidedRead.kpiAria")}>
          <button
            type="button"
            aria-pressed={activeFilter === "must_read"}
            class={`prism-gr-kpi is-must ${activeFilter === "must_read" ? "is-selected" : ""}`}
            onClick={() => setActiveFilter((p) => (p === "must_read" ? "all" : "must_read"))}
          >
            <span class="prism-gr-kpi-num">{counts.mustRead}</span>
            <span class="prism-gr-kpi-label">
              <span class="prism-gr-kpi-dot" aria-hidden="true" />
              <span>{t("guidedRead.priorityMustRead")}</span>
            </span>
          </button>
          <button
            type="button"
            aria-pressed={activeFilter === "skim"}
            class={`prism-gr-kpi is-skim ${activeFilter === "skim" ? "is-selected" : ""}`}
            onClick={() => setActiveFilter((p) => (p === "skim" ? "all" : "skim"))}
          >
            <span class="prism-gr-kpi-num">{counts.skim}</span>
            <span class="prism-gr-kpi-label">
              <span class="prism-gr-kpi-dot" aria-hidden="true" />
              <span>{t("guidedRead.prioritySkim")}</span>
            </span>
          </button>
          <button
            type="button"
            aria-pressed={activeFilter === "skip"}
            class={`prism-gr-kpi is-skip ${activeFilter === "skip" ? "is-selected" : ""}`}
            onClick={() => setActiveFilter((p) => (p === "skip" ? "all" : "skip"))}
          >
            <span class="prism-gr-kpi-num">{counts.skip}</span>
            <span class="prism-gr-kpi-label">
              <span class="prism-gr-kpi-dot" aria-hidden="true" />
              <span>{t("guidedRead.prioritySkip")}</span>
            </span>
          </button>
        </div>
      </div>

      {/* Section Reading Roadmap */}
      <div class="prism-gr-block">
        <div class="prism-gr-block-head">
          <span class="prism-gr-block-title">
            <span>{t("guidedRead.sectionRoadmapHeading")}</span>
            {completedSectionCount > 0 && (
              <span class="prism-gr-progress-pill">
                {t("guidedRead.sectionProgressPill", {
                  done: completedSectionCount,
                  total: payload.sections.length,
                })}
              </span>
            )}
          </span>
          <div class="prism-gr-tabs" role="tablist">
            {(
              [
                { key: "all", label: t("guidedRead.tabAll"), count: payload.sections.length },
                { key: "must_read", label: t("guidedRead.priorityMustRead"), count: counts.mustRead },
                { key: "skim", label: t("guidedRead.prioritySkim"), count: counts.skim },
                { key: "skip", label: t("guidedRead.prioritySkip"), count: counts.skip },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={activeFilter === tab.key}
                class={`prism-gr-tab ${activeFilter === tab.key ? "is-active" : ""}`}
                onClick={() => setActiveFilter(tab.key)}
              >
                <span>{tab.label}</span>
                <span class="prism-gr-tab-cnt">{tab.count}</span>
              </button>
            ))}
          </div>
        </div>

        <div class="prism-gr-section-list">
          {visibleSections.length === 0 ? (
            <div class="prism-gr-empty">{t("guidedRead.emptyFilter")}</div>
          ) : (
            visibleSections.map((sec) => {
              const pageLabel =
                sec.endPageNumber && sec.endPageNumber > sec.pageNumber
                  ? `p. ${sec.pageNumber}–${sec.endPageNumber}`
                  : `p. ${sec.pageNumber}`;
              const isDone = Boolean(completedSectionIds[sec.id]);
              return (
                <article
                  key={sec.id}
                  class={`prism-gr-section-row is-${sec.priority} ${isDone ? "is-done" : ""}`}
                >
                  <div class="prism-gr-sec-top">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isDone}
                      aria-label={t("guidedRead.markSectionDoneAria", { heading: sec.heading })}
                      class={`prism-gr-sec-check ${isDone ? "is-checked" : ""}`}
                      onClick={() => toggleSectionCompleted(sec.id)}
                    >
                      {isDone && <CheckIcon size={9} />}
                    </button>
                    <span class={`prism-gr-pri-pill is-${sec.priority}`}>
                      {priorityLabel(sec.priority)}
                    </span>
                    <strong class="prism-gr-sec-heading">{sec.heading}</strong>
                    <span class="prism-gr-sec-mins">~{sec.estimatedMinutes}m</span>
                    <button
                      type="button"
                      class="prism-gr-page-btn"
                      title={t("guidedRead.jumpToSectionTooltip", { page: sec.pageNumber })}
                      onClick={() => onJumpToCitation(buildSectionJump(payload, sec))}
                    >
                      {pageLabel}
                    </button>
                  </div>
                  <p class="prism-gr-sec-takeaway">{sec.takeaway}</p>
                  {sec.whyPriority && (
                    <div class="prism-gr-sec-why">
                      <SparklesIcon size={9} />
                      <span>{sec.whyPriority}</span>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>

      {/* 5 Color-Coded Key Passages */}
      {payload.keyPassages.length > 0 && (
        <div class="prism-gr-block is-passages-block">
          <div class="prism-gr-block-head">
            <span class="prism-gr-block-title">
              <HighlighterIcon size={11} />
              <span>
                {t("guidedRead.keyPassagesHeading", { count: payload.keyPassages.length })}
              </span>
            </span>
            {payload.hasPdf && onProposeHighlights && !hasPendingHighlightProposal && (
              <button
                type="button"
                class="prism-gr-select-toggle"
                onClick={handleToggleAllPassages}
              >
                {selectedPassages.length === payload.keyPassages.length
                  ? t("guidedRead.clearPassages")
                  : t("guidedRead.selectAllPassages")}
              </button>
            )}
          </div>

          <div class="prism-gr-passage-list">
            {payload.keyPassages.map((kp) => {
              const isChecked = Boolean(selectedPassageIds[kp.id]);
              const label = roleLabel(kp.role);
              return (
                <article
                  key={kp.id}
                  class={`prism-gr-passage-row is-role-${kp.role}`}
                  style={{ borderLeftColor: kp.colorHex }}
                >
                  <div class="prism-gr-pass-top">
                    {payload.hasPdf && onProposeHighlights && (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isChecked}
                        aria-label={label}
                        class={`prism-gr-check ${isChecked ? "is-checked" : ""}`}
                        onClick={() => togglePassage(kp.id)}
                      >
                        {isChecked && <CheckIcon size={9} />}
                      </button>
                    )}
                    <span class="prism-gr-role-pill">
                      <span
                        class="prism-gr-color-dot"
                        style={{ backgroundColor: kp.colorHex }}
                        aria-hidden="true"
                      />
                      <span>{label}</span>
                    </span>
                    <span
                      class={`prism-gr-match-pill ${kp.verified ? "is-ok" : "is-warn"}`}
                      title={
                        kp.verified
                          ? t("guidedRead.matchVerifiedTooltip", {
                              pct: Math.round(kp.matchConfidence * 100),
                            })
                          : t("guidedRead.matchUnverifiedTooltip")
                      }
                    >
                      {kp.verified
                        ? `${Math.round(kp.matchConfidence * 100)}%${kp.pageCorrected ? " · p.✓" : ""}`
                        : t("guidedRead.matchApproxBadge")}
                    </span>
                    <button
                      type="button"
                      class="prism-gr-page-btn"
                      title={t("guidedRead.jumpToPassageTooltip", { page: kp.pageNumber })}
                      onClick={() => onJumpToCitation(buildPassageJump(payload, kp))}
                    >
                      p. {kp.pageNumber}
                    </button>
                  </div>
                  <blockquote class="prism-gr-quote">“{kp.quote}”</blockquote>
                  {kp.comment && <div class="prism-gr-comment">{kp.comment}</div>}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {proposeError && <div class="prism-gr-error">{proposeError}</div>}

      {/* Footer */}
      <div class="prism-gr-footer">
        <div class="prism-gr-footer-left">
          {hasPendingHighlightProposal ? (
            <span class="prism-gr-staged-pill">
              <CheckIcon size={10} />
              <span>{t("guidedRead.approvalStagedPill")}</span>
            </span>
          ) : hasCommittedHighlightProposal ? (
            <>
              <span class="prism-gr-staged-pill">
                <CheckIcon size={10} />
                <span>{t("guidedRead.highlightsAppliedPill")}</span>
              </span>
              {payload.hasPdf && onProposeHighlights && selectedPassages.length > 0 && (
                <button
                  type="button"
                  class="prism-btn-mini"
                  disabled={proposingHighlights}
                  onClick={handleApplyHighlights}
                >
                  {proposingHighlights
                    ? t("guidedRead.preparingHighlights")
                    : t("guidedRead.restageHighlightsBtn")}
                </button>
              )}
            </>
          ) : payload.hasPdf && onProposeHighlights && payload.keyPassages.length > 0 ? (
            <button
              type="button"
              class="prism-btn-primary prism-btn-xs prism-btn-inline-icon"
              disabled={proposingHighlights || selectedPassages.length === 0}
              onClick={handleApplyHighlights}
            >
              <HighlighterIcon size={11} />
              <span>
                {proposingHighlights
                  ? t("guidedRead.preparingHighlights")
                  : t("guidedRead.applyHighlightsBtn", { count: selectedPassages.length })}
              </span>
            </button>
          ) : (
            !payload.hasPdf && (
              <span class="prism-gr-no-pdf-note">{t("guidedRead.noPdfHighlightNote")}</span>
            )
          )}
        </div>

        <button
          type="button"
          class="prism-btn-mini prism-btn-inline-icon"
          onClick={handleCopyMarkdown}
        >
          {copiedMd ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
          <span>{copiedMd ? t("common.copied") : t("researchGaps.copyMarkdownBtn")}</span>
        </button>
      </div>
    </section>
  );
}
