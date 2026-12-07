/**
 * Interactive Cross-Paper Contradiction & Consensus Radar Cards (Epic 19: FR-19.3).
 *
 * Pure Preact JSX (zero `innerHTML` interactive controls — 100% Gecko `nsTreeSanitizer` safe):
 * - Color-coded stance filter tabs (`All`, `Contradictions`, `Conditional`, `Consensus`)
 * - Collapsible Finding Theme cards with root-cause tags, synthesis summary, side-by-side
 *   paper position comparison panels, verbatim quote callouts, clickable page-jump citations,
 *   and open follow-up research questions
 * - One-click Manuscript Handoff (`Draft Related Work` / `Draft Discussion`) with inline
 *   clickable citations + Overleaf LaTeX, Obsidian/Pandoc, BibTeX, and Markdown copy buttons
 * - Full report export to Markdown (`.md`), Word (`.docx`), and Zotero Note
 */

import type { JSX } from "preact";
import { useMemo, useState } from "preact/hooks";
import { countRadarStances } from "../../core/contradictionRadar";
import type {
  AcademicCopyFormat,
  CitationAnchor,
  ContradictionDraftKind,
  ContradictionRadarExportFormat,
  ContradictionRadarReport,
  ContradictionStance,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  BookmarkIcon,
  CanvasIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CompassGapIcon,
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  NoteIcon,
  PresentationIcon,
  RadarIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from "./Icons";
import { MarkdownRenderer } from "./MarkdownRenderer";

export interface ContradictionRadarCardProps {
  report: ContradictionRadarReport;
  draftingKind?: ContradictionDraftKind | null;
  draftError?: string | null;
  onJumpToCitation: (citation: CitationAnchor) => void;
  onOpenUrl: (url: string) => void;
  onCopyText: (text: string) => void;
  onCopyAcademicFormat?: (
    format: AcademicCopyFormat,
    markdown: string,
    citations: CitationAnchor[],
    fallbackItemKeys?: string[],
  ) => void;
  onDraftParagraph?: (report: ContradictionRadarReport, kind: ContradictionDraftKind) => void;
  onExportReport?: (
    report: ContradictionRadarReport,
    format: ContradictionRadarExportFormat,
  ) => void;
  onCreateSlides?: (report: ContradictionRadarReport) => void;
  onSendToCanvas?: (report: ContradictionRadarReport) => void;
  onFindResearchGaps?: (report: ContradictionRadarReport) => void;
  onSaveToMemory?: (report: ContradictionRadarReport, themeId?: string) => void;
}

type StanceFilter = "all" | ContradictionStance;

export function ContradictionRadarCard({
  report,
  draftingKind,
  draftError,
  onJumpToCitation,
  onOpenUrl,
  onCopyText,
  onCopyAcademicFormat,
  onDraftParagraph,
  onExportReport,
  onCreateSlides,
  onSendToCanvas,
  onFindResearchGaps,
  onSaveToMemory,
}: ContradictionRadarCardProps): JSX.Element {
  const { t } = useI18n();
  const [stanceFilter, setStanceFilter] = useState<StanceFilter>("all");
  const [copiedFormat, setCopiedFormat] = useState<string | null>(null);

  // Expand contradictions & conditional divergences by default; collapse consensus if many themes
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    if (report.themes.length > 3) {
      for (const th of report.themes) {
        if (th.stance === "consensus") {
          initial.add(th.id);
        }
      }
    }
    return initial;
  });

  const counts = useMemo(() => countRadarStances(report.themes), [report.themes]);

  const totalCitations = useMemo(() => {
    let total = 0;
    for (const th of report.themes) {
      for (const p of th.positions) {
        total += p.citations.length;
      }
    }
    return total;
  }, [report.themes]);

  const visibleThemes = useMemo(() => {
    if (stanceFilter === "all") return report.themes;
    return report.themes.filter((th) => th.stance === stanceFilter);
  }, [report.themes, stanceFilter]);

  const allCollapsed =
    visibleThemes.length > 0 && visibleThemes.every((th) => collapsedIds.has(th.id));

  const toggleTheme = (themeId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(themeId)) next.delete(themeId);
      else next.add(themeId);
      return next;
    });
  };

  const toggleExpandAll = () => {
    if (allCollapsed) {
      setCollapsedIds(new Set());
    } else {
      setCollapsedIds(new Set(report.themes.map((th) => th.id)));
    }
  };

  const stanceLabel = (stance: ContradictionStance): string => {
    if (stance === "direct_contradiction") return t("radar.stanceContradiction");
    if (stance === "conditional_divergence") return t("radar.stanceConditional");
    return t("radar.stanceConsensus");
  };

  const flashCopied = (key: string) => {
    setCopiedFormat(key);
    window.setTimeout(() => {
      setCopiedFormat((curr) => (curr === key ? null : curr));
    }, 1800);
  };

  const fallbackPaperKeys = useMemo(
    () => report.papers.map((p) => p.itemKey).filter(Boolean),
    [report.papers],
  );

  return (
    <div class="prism-radar-card" data-radar-id={report.id}>
      {/* Header */}
      <div class="prism-radar-head">
        <div class="prism-radar-head-main">
          <span class="prism-radar-icon-badge" aria-hidden="true">
            <RadarIcon size={15} />
          </span>
          <div class="prism-radar-title-wrap">
            <div class="prism-radar-title">{report.title}</div>
            <div class="prism-radar-meta">
              <span>{report.scopeLabel}</span>
              <span>·</span>
              <span>
                {t("radar.statsMeta", {
                  papers: report.papers.length,
                  themes: report.themes.length,
                  citations: totalCitations,
                })}
              </span>
            </div>
          </div>
        </div>

        <div class="prism-radar-head-actions">
          <span
            class={`prism-radar-audit-pill ${report.droppedUngroundedCount > 0 ? "is-pruned" : "is-clean"}`}
            title={
              report.droppedUngroundedCount > 0
                ? t("radar.auditDroppedTooltip", { count: report.droppedUngroundedCount })
                : t("radar.auditCleanTooltip")
            }
          >
            <ShieldCheckIcon size={11} />
            <span>
              {report.droppedUngroundedCount > 0
                ? t("radar.auditDroppedBadge", { count: report.droppedUngroundedCount })
                : t("radar.auditCleanBadge")}
            </span>
          </span>
          <button
            type="button"
            class="prism-btn-mini"
            onClick={toggleExpandAll}
          >
            {allCollapsed ? t("radar.expandAll") : t("radar.collapseAll")}
          </button>
        </div>
      </div>

      {/* Filter Tabs */}
      <div class="prism-radar-tabs" role="tablist" aria-label={t("radar.filterAria")}>
        <button
          type="button"
          role="tab"
          aria-selected={stanceFilter === "all"}
          class={`prism-radar-tab ${stanceFilter === "all" ? "is-active" : ""}`}
          onClick={() => setStanceFilter("all")}
        >
          <span>{t("radar.tabAll")}</span>
          <span class="prism-radar-tab-count">{counts.total}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={stanceFilter === "direct_contradiction"}
          class={`prism-radar-tab is-contradiction ${stanceFilter === "direct_contradiction" ? "is-active" : ""}`}
          onClick={() => setStanceFilter("direct_contradiction")}
        >
          <span class="prism-radar-dot is-contradiction" />
          <span>{t("radar.tabContradictions")}</span>
          <span class="prism-radar-tab-count">{counts.direct_contradiction}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={stanceFilter === "conditional_divergence"}
          class={`prism-radar-tab is-conditional ${stanceFilter === "conditional_divergence" ? "is-active" : ""}`}
          onClick={() => setStanceFilter("conditional_divergence")}
        >
          <span class="prism-radar-dot is-conditional" />
          <span>{t("radar.tabConditional")}</span>
          <span class="prism-radar-tab-count">{counts.conditional_divergence}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={stanceFilter === "consensus"}
          class={`prism-radar-tab is-consensus ${stanceFilter === "consensus" ? "is-active" : ""}`}
          onClick={() => setStanceFilter("consensus")}
        >
          <span class="prism-radar-dot is-consensus" />
          <span>{t("radar.tabConsensus")}</span>
          <span class="prism-radar-tab-count">{counts.consensus}</span>
        </button>
      </div>

      {/* Theme Cards */}
      <div class="prism-radar-themes">
        {visibleThemes.length === 0 ? (
          <div class="prism-radar-empty-tab">{t("radar.emptyTabNotice")}</div>
        ) : (
          visibleThemes.map((theme) => {
            const isExpanded = !collapsedIds.has(theme.id);
            const stanceCls =
              theme.stance === "direct_contradiction"
                ? "is-contradiction"
                : theme.stance === "conditional_divergence"
                  ? "is-conditional"
                  : "is-consensus";

            return (
              <section
                key={theme.id}
                class={`prism-radar-theme ${stanceCls} ${isExpanded ? "is-expanded" : ""}`}
              >
                <button
                  type="button"
                  class="prism-radar-theme-head"
                  aria-expanded={isExpanded}
                  onClick={() => toggleTheme(theme.id)}
                >
                  <span class="prism-radar-chevron" aria-hidden="true">
                    {isExpanded ? <ChevronDownIcon size={13} /> : <ChevronRightIcon size={13} />}
                  </span>
                  <div class="prism-radar-theme-head-body">
                    <div class="prism-radar-theme-pills">
                      <span class={`prism-radar-stance-pill ${stanceCls}`}>
                        {stanceLabel(theme.stance)}
                      </span>
                      {theme.rootCause && (
                        <span class="prism-radar-cause-pill">{theme.rootCause}</span>
                      )}
                      <span class="prism-radar-paper-count">
                        {t("radar.positionsCount", { count: theme.positions.length })}
                      </span>
                    </div>
                    <div class="prism-radar-theme-title">{theme.theme}</div>
                  </div>
                </button>

                {isExpanded && (
                  <div class="prism-radar-theme-body">
                    <p class="prism-radar-summary">{theme.summary}</p>
                    {onSaveToMemory && (
                      <div class="prism-theme-memory-row">
                        <button
                          type="button"
                          class="prism-pin-memory-chip"
                          title={t("memory.saveThemeTooltip")}
                          onClick={() => onSaveToMemory(report, theme.id)}
                        >
                          <BookmarkIcon size={10} />
                          <span>{t("memory.saveThemeShort")}</span>
                        </button>
                      </div>
                    )}

                    {/* Side-by-Side Position Comparison Grid */}
                    <div class="prism-radar-positions-grid">
                      {theme.positions.map((pos) => (
                        <article key={pos.id} class="prism-radar-pos-card">
                          <div class="prism-radar-pos-head">
                            <div class="prism-radar-pos-paper" title={pos.paperTitle}>
                              <span class="prism-radar-pos-authors">
                                {pos.authorsYear || pos.paperTitle}
                              </span>
                              {pos.authorsYear && (
                                <span class="prism-radar-pos-title">{pos.paperTitle}</span>
                              )}
                            </div>
                            {pos.stanceLabel && (
                              <span class={`prism-radar-side-pill ${stanceCls}`}>
                                {pos.stanceLabel}
                              </span>
                            )}
                          </div>

                          <p class="prism-radar-pos-claim">{pos.claim}</p>

                          {pos.conditions && (
                            <div class="prism-radar-pos-conditions">
                              <strong>{t("radar.conditionsLabel")}: </strong>
                              <span>{pos.conditions}</span>
                            </div>
                          )}

                          {pos.citations.length > 0 && (
                            <div class="prism-radar-pos-evidence">
                              {pos.citations.map((cit, cIdx) => (
                                <div key={`${cit.id}-${cIdx}`} class="prism-radar-cit-row">
                                  <button
                                    type="button"
                                    class="prism-radar-cit-chip"
                                    title={`${cit.paperTitle ?? pos.paperTitle} — "${cit.quoteSnippet}"`}
                                    onClick={() => onJumpToCitation(cit)}
                                  >
                                    <FileTextIcon size={10} />
                                    <span>
                                      {cit.pageNumber > 0
                                        ? `p. ${cit.pageNumber}`
                                        : t("radar.abstractLabel")}
                                    </span>
                                  </button>
                                  {cit.quoteSnippet && (
                                    <span class="prism-radar-cit-quote">“{cit.quoteSnippet}”</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </article>
                      ))}
                    </div>

                    {theme.openQuestions.length > 0 && (
                      <div class="prism-radar-gaps">
                        <div class="prism-radar-gaps-head">
                          <SparklesIcon size={11} />
                          <span>{t("radar.openQuestionsTitle")}</span>
                        </div>
                        <ul class="prism-radar-gaps-list">
                          {theme.openQuestions.map((q, idx) => (
                            <li key={idx}>{q}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>

      {/* Manuscript Draft Section (if generated or error) */}
      {(report.draftParagraph || draftError) && (
        <div class="prism-radar-draft-box">
          <div class="prism-radar-draft-head">
            <div class="prism-radar-draft-title">
              <SparklesIcon size={12} />
              <span>
                {report.draftParagraph?.kind === "discussion"
                  ? t("radar.draftDiscussionTitle")
                  : t("radar.draftRelatedWorkTitle")}
              </span>
            </div>
            {report.draftParagraph && (
              <div class="prism-radar-draft-copy-bar">
                {onCopyAcademicFormat && (
                  <>
                    <button
                      type="button"
                      class="prism-btn-mini"
                      onClick={() => {
                        onCopyAcademicFormat(
                          "latex",
                          report.draftParagraph!.markdown,
                          report.draftParagraph!.citations,
                          fallbackPaperKeys,
                        );
                        flashCopied("latex");
                      }}
                    >
                      {copiedFormat === "latex" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                      <span>{t("radar.copyLatex")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-btn-mini"
                      onClick={() => {
                        onCopyAcademicFormat(
                          "obsidian",
                          report.draftParagraph!.markdown,
                          report.draftParagraph!.citations,
                          fallbackPaperKeys,
                        );
                        flashCopied("obsidian");
                      }}
                    >
                      {copiedFormat === "obsidian" ? (
                        <CheckIcon size={11} />
                      ) : (
                        <CopyIcon size={11} />
                      )}
                      <span>{t("radar.copyObsidian")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-btn-mini"
                      onClick={() => {
                        onCopyAcademicFormat(
                          "bibtex",
                          report.draftParagraph!.markdown,
                          report.draftParagraph!.citations,
                          fallbackPaperKeys,
                        );
                        flashCopied("bibtex");
                      }}
                    >
                      {copiedFormat === "bibtex" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                      <span>BibTeX</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  class="prism-btn-mini"
                  onClick={() => {
                    onCopyText(report.draftParagraph!.markdown);
                    flashCopied("md");
                  }}
                >
                  {copiedFormat === "md" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                  <span>Markdown</span>
                </button>
              </div>
            )}
          </div>

          {draftError && <div class="prism-radar-draft-err">{draftError}</div>}

          {report.draftParagraph && (
            <div class="prism-radar-draft-body">
              <MarkdownRenderer
                content={report.draftParagraph.markdown}
                citations={report.draftParagraph.citations}
                onJumpToCitation={onJumpToCitation}
                onOpenUrl={onOpenUrl}
                onCopy={onCopyText}
              />
            </div>
          )}
        </div>
      )}

      {/* Footer: Manuscript Handoff + Report Export */}
      <div class="prism-radar-footer">
        <div class="prism-radar-footer-group">
          {onDraftParagraph && (
            <>
              <button
                type="button"
                class="prism-btn-primary prism-btn-xs prism-btn-inline-icon"
                disabled={Boolean(draftingKind)}
                onClick={() => onDraftParagraph(report, "related_work")}
              >
                <SparklesIcon size={11} />
                <span>
                  {draftingKind === "related_work"
                    ? t("radar.drafting")
                    : t("radar.draftRelatedWorkBtn")}
                </span>
              </button>
              <button
                type="button"
                class="prism-btn-secondary prism-btn-xs prism-btn-inline-icon"
                disabled={Boolean(draftingKind)}
                onClick={() => onDraftParagraph(report, "discussion")}
              >
                <SparklesIcon size={11} />
                <span>
                  {draftingKind === "discussion"
                    ? t("radar.drafting")
                    : t("radar.draftDiscussionBtn")}
                </span>
              </button>
            </>
          )}
        </div>

        {(onExportReport ||
          onCreateSlides ||
          onSendToCanvas ||
          onFindResearchGaps ||
          onSaveToMemory) && (
          <div class="prism-radar-footer-group is-export">
            {onSaveToMemory && (
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={() => onSaveToMemory(report)}
              >
                <BookmarkIcon size={11} />
                <span>{t("memory.saveToMemoryBtn")}</span>
              </button>
            )}
            {onFindResearchGaps && (
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={() => onFindResearchGaps(report)}
              >
                <CompassGapIcon size={11} />
                <span>{t("researchGaps.fromRadarBtn")}</span>
              </button>
            )}
            {onSendToCanvas && (
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={() => onSendToCanvas(report)}
              >
                <CanvasIcon size={11} />
                <span>{t("canvas.sendToCanvas")}</span>
              </button>
            )}
            {onCreateSlides && (
              <button
                type="button"
                class="prism-btn-mini prism-btn-inline-icon"
                onClick={() => onCreateSlides(report)}
              >
                <PresentationIcon size={11} />
                <span>{t("slides.createFromRadarBtn")}</span>
              </button>
            )}
            {onExportReport && (
              <>
                <button
                  type="button"
                  class="prism-btn-mini prism-btn-inline-icon"
                  onClick={() => onExportReport(report, "markdown")}
                >
                  <DownloadIcon size={11} />
                  <span>.md</span>
                </button>
                <button
                  type="button"
                  class="prism-btn-mini prism-btn-inline-icon"
                  onClick={() => onExportReport(report, "docx")}
                >
                  <DownloadIcon size={11} />
                  <span>.docx</span>
                </button>
                <button
                  type="button"
                  class="prism-btn-mini prism-btn-inline-icon"
                  onClick={() => onExportReport(report, "zotero_note")}
                >
                  <NoteIcon size={11} />
                  <span>{t("radar.exportZoteroNote")}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
