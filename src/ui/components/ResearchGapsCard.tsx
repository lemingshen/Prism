import type { JSX } from "preact";
import { useMemo, useState } from "preact/hooks";
import { exportResearchGapsToMarkdown } from "../../core/researchGaps";
import type {
  AcademicCopyFormat,
  CitationAnchor,
  ResearchGapEvidenceAnchor,
  ResearchGapPaperRef,
  ResearchGapResolutionClaim,
  ResearchGapStatus,
  ResearchGapsExportFormat,
  ResearchGapsPayload,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  BookmarkIcon,
  CanvasIcon,
  CheckIcon,
  CompassGapIcon,
  CopyIcon,
  DownloadIcon,
  MessageSquareIcon,
  NoteIcon,
  RefreshIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "./Icons";
import { MarkdownRenderer } from "./MarkdownRenderer";

export interface ResearchGapsCardProps {
  payload: ResearchGapsPayload;
  draftingProposal?: boolean;
  draftError?: string | null;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenUrl: (url: string) => void;
  onCopyText: (text: string) => void;
  onCopyAcademicFormat?: (
    format: AcademicCopyFormat,
    markdown: string,
    citations?: CitationAnchor[],
    fallbackItemKeys?: string[],
  ) => void;
  onDraftProposal?: (payload: ResearchGapsPayload) => void;
  onExportReport?: (payload: ResearchGapsPayload, format: ResearchGapsExportFormat) => void;
  onSendToCanvas?: (payload: ResearchGapsPayload) => void;
  onSaveToMemory?: (payload: ResearchGapsPayload, themeId?: string) => void;
  onAskFollowUp?: (prompt: string) => void;
}

type GapFilterTab = "all" | ResearchGapStatus;
type DraftCopyKey = "latex" | "obsidian" | "bibtex" | "raw";

function buildCitationFromAnchor(
  anchor: ResearchGapEvidenceAnchor | ResearchGapResolutionClaim,
  refByKey: Map<string, ResearchGapPaperRef>,
  prefix: string,
): CitationAnchor {
  const ref = refByKey.get(anchor.itemKey);
  return {
    id: `${prefix}-${anchor.itemKey}-${anchor.pageNumber}`,
    itemKey: anchor.itemKey,
    attachmentKey: anchor.attachmentKey ?? ref?.attachmentKey,
    libraryID: anchor.libraryID ?? ref?.libraryID,
    paperTitle: ref?.title ?? anchor.paperShortLabel,
    authorYear: ref?.authorsYear ?? anchor.paperShortLabel,
    pageNumber: anchor.pageNumber,
    pageIndex: Math.max(0, anchor.pageNumber - 1),
    quoteSnippet: anchor.quote || ref?.title || anchor.paperShortLabel,
    label: `${anchor.paperShortLabel} · p. ${anchor.pageNumber}`,
  };
}

function buildCitationFromPaper(paper: ResearchGapPaperRef): CitationAnchor {
  return {
    id: `gap-paper-${paper.itemKey}`,
    itemKey: paper.itemKey,
    attachmentKey: paper.attachmentKey,
    libraryID: paper.libraryID,
    paperTitle: paper.title,
    authorYear: paper.authorsYear || paper.shortLabel,
    pageNumber: 1,
    pageIndex: 0,
    quoteSnippet: paper.title,
    label: paper.shortLabel,
  };
}

export function ResearchGapsCard({
  payload,
  draftingProposal = false,
  draftError = null,
  onJumpToCitation,
  onOpenUrl,
  onCopyText,
  onCopyAcademicFormat,
  onDraftProposal,
  onExportReport,
  onSendToCanvas,
  onSaveToMemory,
  onAskFollowUp,
}: ResearchGapsCardProps): JSX.Element {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<GapFilterTab>("all");
  const [showCorpus, setShowCorpus] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    payload.themes.slice(0, 2).forEach((th) => {
      initial[th.id] = true;
    });
    return initial;
  });
  const [checkedSteps, setCheckedSteps] = useState<Record<string, boolean>>({});
  const [copiedMd, setCopiedMd] = useState(false);
  const [copiedDraftKey, setCopiedDraftKey] = useState<DraftCopyKey | null>(null);

  const refByKey = useMemo(() => {
    const map = new Map<string, ResearchGapPaperRef>();
    for (const p of payload.papers) map.set(p.itemKey, p);
    return map;
  }, [payload.papers]);

  const visibleThemes = useMemo(
    () =>
      activeTab === "all"
        ? payload.themes
        : payload.themes.filter((th) => th.status === activeTab),
    [activeTab, payload.themes],
  );

  const allExpanded =
    visibleThemes.length > 0 && visibleThemes.every((th) => Boolean(expandedIds[th.id]));

  const toggleAll = () => {
    if (allExpanded) {
      setExpandedIds({});
    } else {
      const next: Record<string, boolean> = {};
      for (const th of payload.themes) next[th.id] = true;
      setExpandedIds(next);
    }
  };

  const toggleTheme = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleKpiFilter = (status: ResearchGapStatus) => {
    setActiveTab((prev) => (prev === status ? "all" : status));
  };

  const handleCopyMarkdown = () => {
    const { markdown } = exportResearchGapsToMarkdown(payload);
    onCopyText(markdown);
    setCopiedMd(true);
    window.setTimeout(() => setCopiedMd(false), 1800);
  };

  const flashDraftCopied = (key: DraftCopyKey) => {
    setCopiedDraftKey(key);
    window.setTimeout(() => {
      setCopiedDraftKey((cur) => (cur === key ? null : cur));
    }, 1600);
  };

  const statusLabel = (s: ResearchGapStatus): string => {
    if (s === "still_open") return t("researchGaps.statusStillOpen");
    if (s === "partially_addressed") return t("researchGaps.statusPartial");
    return t("researchGaps.statusSolved");
  };

  const noveltyLabel = (n: ResearchGapsPayload["themes"][number]["novelty"]): string => {
    if (n === "high") return t("researchGaps.noveltyHigh");
    if (n === "low") return t("researchGaps.noveltyLow");
    return t("researchGaps.noveltyMedium");
  };

  const targetPaperCount = payload.papers.filter((p) => !p.isLibraryNeighbor).length;
  const fallbackItemKeys = useMemo(
    () => payload.papers.map((p) => p.itemKey),
    [payload.papers],
  );

  return (
    <section class="prism-rg-card" aria-label={t("researchGaps.cardTitle")}>
      {/* Header */}
      <div class="prism-rg-header">
        <div class="prism-rg-header-top">
          <div class="prism-rg-title-group">
            <span class="prism-rg-icon-badge" aria-hidden="true">
              <CompassGapIcon size={14} />
            </span>
            <div class="prism-rg-title-copy">
              <strong class="prism-rg-title">{payload.title}</strong>
              <div class="prism-rg-meta-row">
                <button
                  type="button"
                  class={`prism-rg-meta-pill is-interactive ${showCorpus ? "is-open" : ""}`}
                  aria-expanded={showCorpus}
                  title={t("researchGaps.corpusToggleTitle")}
                  onClick={() => setShowCorpus((prev) => !prev)}
                >
                  <span>
                    {t("researchGaps.papersAnalyzed", { count: targetPaperCount })}
                    {payload.yearSpan ? ` · ${payload.yearSpan}` : ""}
                  </span>
                  <span class="prism-rg-pill-caret" aria-hidden="true">
                    {showCorpus ? "▾" : "▸"}
                  </span>
                </button>
                {payload.libraryNeighborCount > 0 && (
                  <button
                    type="button"
                    class="prism-rg-meta-pill is-neighbor is-interactive"
                    aria-expanded={showCorpus}
                    title={t("researchGaps.neighborsCheckedTooltip", {
                      count: payload.libraryNeighborCount,
                    })}
                    onClick={() => setShowCorpus((prev) => !prev)}
                  >
                    {t("researchGaps.neighborsCheckedBadge", {
                      count: payload.libraryNeighborCount,
                    })}
                  </button>
                )}
                {payload.totalAnchorCount > 0 && (
                  <span
                    class="prism-rg-meta-pill is-grounding"
                    title={t("researchGaps.groundingTooltip", {
                      verified: payload.verifiedAnchorCount,
                      total: payload.totalAnchorCount,
                    })}
                  >
                    <ShieldCheckIcon size={10} />
                    <span>
                      {payload.verifiedAnchorCount}/{payload.totalAnchorCount}
                    </span>
                  </span>
                )}
                {payload.privacyLocalOnly && (
                  <span class="prism-rg-meta-pill is-privacy">
                    {t("researchGaps.localOnlyBadge")}
                  </span>
                )}
              </div>
              {payload.focusQuery && (
                <div class="prism-rg-focus-line">
                  <span class="prism-rg-focus-kicker">{t("researchGaps.focusAngleLabel")}:</span>{" "}
                  <span>{payload.focusQuery}</span>
                </div>
              )}
            </div>
          </div>

          {payload.themes.length > 0 && (
            <button type="button" class="prism-btn-mini prism-rg-expand-btn" onClick={toggleAll}>
              {allExpanded ? t("researchGaps.collapseAll") : t("researchGaps.expandAll")}
            </button>
          )}
        </div>

        {/* Expandable Chronological Corpus & Library Neighbors Strip */}
        {showCorpus && payload.papers.length > 0 && (
          <div class="prism-rg-corpus-strip" role="region" aria-label={t("researchGaps.corpusToggleTitle")}>
            {payload.papers.map((paper) => (
              <button
                key={paper.itemKey}
                type="button"
                class={`prism-rg-corpus-chip ${paper.isLibraryNeighbor ? "is-neighbor" : ""}`}
                title={`${paper.title}${paper.venue ? ` · ${paper.venue}` : ""}`}
                onClick={() => onJumpToCitation(buildCitationFromPaper(paper))}
              >
                {paper.year && <span class="prism-rg-corpus-year">{paper.year}</span>}
                <span class="prism-rg-corpus-label">{paper.shortLabel}</span>
                {paper.isLibraryNeighbor && (
                  <span class="prism-rg-corpus-nb">{t("researchGaps.libraryNeighborTag")}</span>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Clickable 3-Column KPI Scoreboard */}
        <div class="prism-rg-kpi-grid" role="group" aria-label={t("researchGaps.kpiAria")}>
          <button
            type="button"
            aria-pressed={activeTab === "still_open"}
            class={`prism-rg-kpi is-open ${activeTab === "still_open" ? "is-selected" : ""}`}
            onClick={() => toggleKpiFilter("still_open")}
          >
            <span class="prism-rg-kpi-num">{payload.stillOpenCount}</span>
            <span class="prism-rg-kpi-label">
              <span class="prism-rg-kpi-dot" aria-hidden="true" />
              <span>{t("researchGaps.kpiStillOpen")}</span>
            </span>
          </button>
          <button
            type="button"
            aria-pressed={activeTab === "partially_addressed"}
            class={`prism-rg-kpi is-partial ${activeTab === "partially_addressed" ? "is-selected" : ""}`}
            onClick={() => toggleKpiFilter("partially_addressed")}
          >
            <span class="prism-rg-kpi-num">{payload.partiallyAddressedCount}</span>
            <span class="prism-rg-kpi-label">
              <span class="prism-rg-kpi-dot" aria-hidden="true" />
              <span>{t("researchGaps.kpiPartial")}</span>
            </span>
          </button>
          <button
            type="button"
            aria-pressed={activeTab === "already_solved"}
            class={`prism-rg-kpi is-solved ${activeTab === "already_solved" ? "is-selected" : ""}`}
            onClick={() => toggleKpiFilter("already_solved")}
          >
            <span class="prism-rg-kpi-num">{payload.alreadySolvedCount}</span>
            <span class="prism-rg-kpi-label">
              <span class="prism-rg-kpi-dot" aria-hidden="true" />
              <span>{t("researchGaps.kpiSolved")}</span>
            </span>
          </button>
        </div>

        {/* Segmented Filter Bar */}
        <div class="prism-rg-tabs" role="tablist">
          {(
            [
              { key: "all", label: t("researchGaps.tabAll"), count: payload.themes.length },
              {
                key: "still_open",
                label: t("researchGaps.tabStillOpen"),
                count: payload.stillOpenCount,
              },
              {
                key: "partially_addressed",
                label: t("researchGaps.tabPartial"),
                count: payload.partiallyAddressedCount,
              },
              {
                key: "already_solved",
                label: t("researchGaps.tabSolved"),
                count: payload.alreadySolvedCount,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              class={`prism-rg-tab ${activeTab === tab.key ? "is-active" : ""}`}
              onClick={() => setActiveTab(tab.key)}
            >
              <span>{tab.label}</span>
              <span class="prism-rg-tab-cnt">{tab.count}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Themes Accordion */}
      <div class="prism-rg-themes">
        {visibleThemes.length === 0 ? (
          <div class="prism-rg-empty">{t("researchGaps.emptyTabNotice")}</div>
        ) : (
          visibleThemes.map((theme) => {
            const isOpen = Boolean(expandedIds[theme.id]);
            const toneCls =
              theme.status === "still_open"
                ? "is-open"
                : theme.status === "partially_addressed"
                  ? "is-partial"
                  : "is-solved";
            const doneStepsCount = theme.validationChecklist.reduce(
              (acc, _, idx) => acc + (checkedSteps[`${theme.id}:${idx}`] ? 1 : 0),
              0,
            );
            return (
              <article
                key={theme.id}
                class={`prism-rg-theme ${toneCls} ${isOpen ? "is-expanded" : ""}`}
              >
                <button
                  type="button"
                  class="prism-rg-theme-head"
                  aria-expanded={isOpen}
                  onClick={() => toggleTheme(theme.id)}
                >
                  <div class="prism-rg-theme-head-copy">
                    <div class="prism-rg-theme-badges">
                      <span class={`prism-rg-status-pill ${toneCls}`}>
                        <span class="prism-rg-status-dot" aria-hidden="true" />
                        <span>{statusLabel(theme.status)}</span>
                      </span>
                      {theme.status !== "already_solved" && (
                        <span class={`prism-rg-novelty-pill is-${theme.novelty}`}>
                          {noveltyLabel(theme.novelty)}
                        </span>
                      )}
                      {theme.limitationEvidence.length > 0 && (
                        <span class="prism-rg-ev-count">
                          {t("researchGaps.evidenceCount", {
                            count: theme.limitationEvidence.length,
                          })}
                        </span>
                      )}
                    </div>
                    <div class="prism-rg-theme-title">{theme.title}</div>
                  </div>
                  <span class={`prism-rg-chevron ${isOpen ? "is-open" : ""}`} aria-hidden="true">
                    {isOpen ? "▾" : "▸"}
                  </span>
                </button>

                {isOpen && (
                  <div class="prism-rg-theme-body">
                    <p class="prism-rg-summary">{theme.summary}</p>
                    {onSaveToMemory && (
                      <div class="prism-theme-memory-row">
                        <button
                          type="button"
                          class="prism-pin-memory-chip"
                          title={t("memory.saveThemeTooltip")}
                          onClick={() => onSaveToMemory(payload, theme.id)}
                        >
                          <BookmarkIcon size={10} />
                          <span>{t("memory.saveThemeShort")}</span>
                        </button>
                      </div>
                    )}

                    {theme.remainingSubGap && (
                      <div class="prism-rg-subgap-box">
                        <strong>{t("researchGaps.remainingSubGapLabel")}:</strong>{" "}
                        <span>{theme.remainingSubGap}</span>
                      </div>
                    )}

                    {/* Phase 1: Verbatim Limitation Evidence */}
                    {theme.limitationEvidence.length > 0 && (
                      <div class="prism-rg-subblock">
                        <div class="prism-rg-subblock-title">
                          {t("researchGaps.limitationsSectionTitle")}
                        </div>
                        <div class="prism-rg-ev-list">
                          {theme.limitationEvidence.map((ev, eIdx) => {
                            const showYearPill = Boolean(
                              ev.year && !ev.paperShortLabel.includes(ev.year),
                            );
                            return (
                              <div
                                key={`${ev.itemKey}-${ev.pageNumber}-${eIdx}`}
                                class="prism-rg-ev-item"
                              >
                                <div class="prism-rg-ev-head">
                                  <div class="prism-rg-res-paper-wrap">
                                    <span class="prism-rg-ev-paper">{ev.paperShortLabel}</span>
                                    {showYearPill && (
                                      <span class="prism-rg-year-tag">{ev.year}</span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    class={`prism-rg-jump-chip ${ev.verified ? "is-verified" : "is-unverified"}`}
                                    title={`${ev.paperShortLabel} · p. ${ev.pageNumber}\n“${ev.quote}”`}
                                    onClick={() =>
                                      onJumpToCitation(
                                        buildCitationFromAnchor(ev, refByKey, "gap-lim"),
                                      )
                                    }
                                  >
                                    {ev.verified && (
                                      <span class="prism-rg-chip-dot" aria-hidden="true" />
                                    )}
                                    <span>p.{ev.pageNumber}</span>
                                  </button>
                                </div>
                                {ev.quote && <div class="prism-rg-quote">“{ev.quote}”</div>}
                                {ev.note && <div class="prism-rg-ev-note">{ev.note}</div>}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Phase 2: Temporal Resolution Cross-Check */}
                    {theme.resolutions.length > 0 && (
                      <div class="prism-rg-subblock">
                        <div class="prism-rg-subblock-title">
                          {t("researchGaps.resolutionsSectionTitle")}
                        </div>
                        <div class="prism-rg-res-list">
                          {theme.resolutions.map((res, rIdx) => {
                            const showYearPill = Boolean(
                              res.year && !res.paperShortLabel.includes(res.year),
                            );
                            return (
                              <div
                                key={`${res.itemKey}-${res.pageNumber}-${rIdx}`}
                                class="prism-rg-res-item"
                              >
                                <div class="prism-rg-ev-head">
                                  <div class="prism-rg-res-paper-wrap">
                                    <span class="prism-rg-ev-paper">{res.paperShortLabel}</span>
                                    {showYearPill && (
                                      <span class="prism-rg-year-tag">{res.year}</span>
                                    )}
                                    {res.isLibraryNeighbor && (
                                      <span class="prism-rg-neighbor-tag">
                                        {t("researchGaps.libraryNeighborTag")}
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    class={`prism-rg-jump-chip is-resolution ${res.verified ? "is-verified" : "is-unverified"}`}
                                    title={`${res.paperShortLabel} · p. ${res.pageNumber}\n“${res.quote}”`}
                                    onClick={() =>
                                      onJumpToCitation(
                                        buildCitationFromAnchor(res, refByKey, "gap-res"),
                                      )
                                    }
                                  >
                                    {res.verified && (
                                      <span class="prism-rg-chip-dot" aria-hidden="true" />
                                    )}
                                    <span>p.{res.pageNumber}</span>
                                  </button>
                                </div>
                                <div class="prism-rg-res-how">{res.howAddressed}</div>
                                {res.quote && <div class="prism-rg-quote is-res">“{res.quote}”</div>}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Hypothesis & Validation Planner */}
                    {(theme.candidateHypotheses.length > 0 ||
                      theme.validationChecklist.length > 0) && (
                      <div class="prism-rg-planner">
                        {theme.candidateHypotheses.length > 0 && (
                          <div class="prism-rg-subblock">
                            <div class="prism-rg-subblock-title is-planner">
                              <SparklesIcon size={10} />
                              <span>{t("researchGaps.hypothesesTitle")}</span>
                            </div>
                            <ol class="prism-rg-hypo-list">
                              {theme.candidateHypotheses.map((h, hIdx) => (
                                <li key={hIdx}>{h}</li>
                              ))}
                            </ol>
                          </div>
                        )}

                        {theme.validationChecklist.length > 0 && (
                          <div class="prism-rg-subblock">
                            <div class="prism-rg-subblock-title-row">
                              <span class="prism-rg-subblock-title is-planner">
                                {t("researchGaps.validationChecklistTitle")}
                              </span>
                              <span
                                class={`prism-rg-check-progress ${doneStepsCount === theme.validationChecklist.length ? "is-complete" : ""}`}
                              >
                                {doneStepsCount}/{theme.validationChecklist.length}
                              </span>
                            </div>
                            <div class="prism-rg-checklist">
                              {theme.validationChecklist.map((step, sIdx) => {
                                const stepKey = `${theme.id}:${sIdx}`;
                                const isDone = Boolean(checkedSteps[stepKey]);
                                return (
                                  <button
                                    key={stepKey}
                                    type="button"
                                    role="checkbox"
                                    aria-checked={isDone}
                                    class={`prism-rg-check-row ${isDone ? "is-checked" : ""}`}
                                    onClick={() =>
                                      setCheckedSteps((prev) => ({
                                        ...prev,
                                        [stepKey]: !prev[stepKey],
                                      }))
                                    }
                                  >
                                    <span class="prism-rg-check-box" aria-hidden="true">
                                      {isDone && <CheckIcon size={9} />}
                                    </span>
                                    <span class="prism-rg-check-text">{step}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>

      {/* Grounded Grant / Proposal Motivation Draft */}
      {(payload.proposalDraft || draftError) && (
        <div class="prism-rg-draft-box">
          <div class="prism-rg-draft-head">
            <div class="prism-rg-draft-title-wrap">
              <div class="prism-rg-draft-title">
                <SparklesIcon size={12} />
                <span>{t("researchGaps.proposalDraftTitle")}</span>
              </div>
              {payload.proposalDraft?.model && (
                <span class="prism-rg-draft-model">{payload.proposalDraft.model}</span>
              )}
            </div>
            {payload.proposalDraft && (
              <div class="prism-rg-draft-copy-bar">
                {onCopyAcademicFormat && (
                  <>
                    <button
                      type="button"
                      class={`prism-btn-mini ${copiedDraftKey === "latex" ? "is-copied" : ""}`}
                      onClick={() => {
                        onCopyAcademicFormat(
                          "latex",
                          payload.proposalDraft!.markdown,
                          payload.proposalDraft!.citations,
                          fallbackItemKeys,
                        );
                        flashDraftCopied("latex");
                      }}
                    >
                      {copiedDraftKey === "latex" ? "✓ LaTeX" : "LaTeX"}
                    </button>
                    <button
                      type="button"
                      class={`prism-btn-mini ${copiedDraftKey === "obsidian" ? "is-copied" : ""}`}
                      onClick={() => {
                        onCopyAcademicFormat(
                          "obsidian",
                          payload.proposalDraft!.markdown,
                          payload.proposalDraft!.citations,
                          fallbackItemKeys,
                        );
                        flashDraftCopied("obsidian");
                      }}
                    >
                      {copiedDraftKey === "obsidian" ? "✓ Obsidian" : "Obsidian"}
                    </button>
                    <button
                      type="button"
                      class={`prism-btn-mini ${copiedDraftKey === "bibtex" ? "is-copied" : ""}`}
                      onClick={() => {
                        onCopyAcademicFormat(
                          "bibtex",
                          payload.proposalDraft!.markdown,
                          payload.proposalDraft!.citations,
                          fallbackItemKeys,
                        );
                        flashDraftCopied("bibtex");
                      }}
                    >
                      {copiedDraftKey === "bibtex" ? "✓ BibTeX" : "BibTeX"}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  class={`prism-btn-mini ${copiedDraftKey === "raw" ? "is-copied" : ""}`}
                  onClick={() => {
                    onCopyText(payload.proposalDraft!.markdown);
                    flashDraftCopied("raw");
                  }}
                >
                  {copiedDraftKey === "raw" ? t("common.copied") : t("common.copy")}
                </button>
              </div>
            )}
          </div>
          {draftError ? (
            <div class="prism-rg-draft-err">{draftError}</div>
          ) : (
            payload.proposalDraft && (
              <div class="prism-rg-draft-body">
                <MarkdownRenderer
                  content={payload.proposalDraft.markdown}
                  citations={payload.proposalDraft.citations}
                  onJumpToCitation={onJumpToCitation}
                  onOpenUrl={onOpenUrl}
                  onCopy={onCopyText}
                />
              </div>
            )
          )}
        </div>
      )}

      {/* Action Footer */}
      <div class="prism-rg-footer">
        <div class="prism-rg-footer-row">
          {onDraftProposal && (
            <button
              type="button"
              class="prism-btn-primary prism-btn-xs prism-btn-inline-icon"
              disabled={draftingProposal}
              onClick={() => onDraftProposal(payload)}
            >
              {payload.proposalDraft && !draftingProposal ? (
                <RefreshIcon size={11} />
              ) : (
                <SparklesIcon size={11} />
              )}
              <span>
                {draftingProposal
                  ? t("researchGaps.draftingProposal")
                  : payload.proposalDraft
                    ? t("researchGaps.regenerateProposalBtn")
                    : t("researchGaps.draftProposalBtn")}
              </span>
            </button>
          )}
          {onSendToCanvas && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon prism-rg-canvas-btn"
              onClick={() => onSendToCanvas(payload)}
            >
              <CanvasIcon size={11} />
              <span>{t("researchGaps.sendCanvasBtn")}</span>
            </button>
          )}
          {onSaveToMemory && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              onClick={() => onSaveToMemory(payload)}
            >
              <BookmarkIcon size={11} />
              <span>{t("memory.saveToMemoryBtn")}</span>
            </button>
          )}
          {onAskFollowUp && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              onClick={() =>
                onAskFollowUp(
                  t("researchGaps.followUpSeedPrompt", {
                    scope: payload.scopeLabel,
                  }),
                )
              }
            >
              <MessageSquareIcon size={11} />
              <span>{t("researchGaps.askFollowUpBtn")}</span>
            </button>
          )}
        </div>

        <div class="prism-rg-footer-row is-exports">
          <button
            type="button"
            class="prism-btn-mini prism-btn-inline-icon"
            onClick={handleCopyMarkdown}
          >
            {copiedMd ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            <span>{copiedMd ? t("common.copied") : t("researchGaps.copyMarkdownBtn")}</span>
          </button>
          {onExportReport && (
            <>
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={() => onExportReport(payload, "markdown")}
              >
                <DownloadIcon size={11} />
                <span>.md</span>
              </button>
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={() => onExportReport(payload, "docx")}
              >
                <DownloadIcon size={11} />
                <span>.docx</span>
              </button>
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={() => onExportReport(payload, "zotero_note")}
              >
                <NoteIcon size={11} />
                <span>{t("researchGaps.exportZoteroNote")}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
