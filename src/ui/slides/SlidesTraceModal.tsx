/**
 * Upgraded PPTEval Design Quality & Agent Execution Trace Modal:
 * - Multi-dimensional PPTEval Scorecard (Overall, Content, Design, Coherence) + Talk Pacing meter
 * - Actionable Per-Slide Diagnostics with jump-to-slide & 1-click "Fix with Agent"
 * - Agent Pipeline Execution Steps, Storyboard Blueprint, Editorial Self-Critique & Reasoning
 *
 * Gecko-safe: backdrop blur lives ONLY on `.prism-slides-modal-backdrop`, never on the modal card.
 */

import type { JSX } from "preact";
import type { PrismSlideDeck, SlideDesignQualityReport } from "../../core/types";
import { CheckIcon, CloseIcon, SparklesIcon } from "../components/Icons";
import { useI18n } from "../i18nContext";

export interface SlidesTraceModalProps {
  deck: PrismSlideDeck;
  qualityReport: SlideDesignQualityReport;
  onClose: () => void;
  onJumpToSlide: (slideIndex: number) => void;
  onFixIssueWithAgent: (slideIndex: number, prompt: string) => void;
}

export function SlidesTraceModal(props: SlidesTraceModalProps): JSX.Element {
  const { deck, qualityReport, onClose, onJumpToSlide, onFixIssueWithAgent } = props;
  const { t } = useI18n();
  const issues = qualityReport.issues ?? [];

  return (
    <div
      class="prism-slides-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        class="prism-slides-trace-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t("slides.agentTraceModalTitle")}
      >
        <div class="prism-slides-trace-head">
          <div class="prism-slides-trace-head-left">
            <SparklesIcon size={15} />
            <h3>{t("slides.agentTraceModalTitle")}</h3>
            {deck.agentTrace && (
              <span class="prism-slides-trace-meta-pill">
                {deck.agentTrace.depth === "deep"
                  ? t("slides.agentDepthDeepTitle")
                  : t("slides.agentDepthFastTitle")}
                {deck.agentTrace.reasoningEffort ? ` · ${deck.agentTrace.reasoningEffort}` : ""}
                {` · ${(deck.agentTrace.totalDurationMs / 1000).toFixed(1)}s`}
              </span>
            )}
          </div>
          <button
            type="button"
            class="prism-slides-mini-icon"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            <CloseIcon size={14} />
          </button>
        </div>

        <div class="prism-slides-trace-body">
          {/* PPTEval Multi-Dimensional Scorecard */}
          <div class="prism-slides-trace-sec">
            <div class="prism-slides-section-lbl">{t("slides.qualityMetricsHeading")}</div>
            <div class="prism-slides-trace-kpis is-pptevel">
              <div class="prism-slides-trace-kpi is-accent">
                <strong>{qualityReport.score}/100</strong>
                <span>{t("slides.scoreOverallLabel")}</span>
              </div>
              <div class="prism-slides-trace-kpi">
                <strong>{qualityReport.contentScore ?? qualityReport.score}/100</strong>
                <span>{t("slides.scoreContentLabel")}</span>
              </div>
              <div class="prism-slides-trace-kpi">
                <strong>{qualityReport.designScore ?? qualityReport.score}/100</strong>
                <span>{t("slides.scoreDesignLabel")}</span>
              </div>
              <div class="prism-slides-trace-kpi">
                <strong>{qualityReport.coherenceScore ?? qualityReport.score}/100</strong>
                <span>{t("slides.scoreCoherenceLabel")}</span>
              </div>
            </div>

            <div class="prism-slides-trace-submetrics">
              <span>
                {t("slides.pacingSummaryLabel", {
                  est: qualityReport.estimatedTalkMinutes ?? 0,
                  target: qualityReport.targetTalkMinutes ?? 15,
                })}
              </span>
              <span>
                Assertion Headlines: {Math.round(qualityReport.assertionHeadlineRatio * 100)}%
              </span>
              <span>
                Citations: {Math.round(qualityReport.citationCoverageRatio * 100)}%
              </span>
              <span>Figures: {qualityReport.figureCoverageCount}</span>
            </div>
          </div>

          {/* Actionable Per-Slide Diagnostics */}
          <div class="prism-slides-trace-sec">
            <div class="prism-slides-section-head">
              <span class="prism-slides-section-lbl">
                {t("slides.diagnosticsHeading", { count: issues.length })}
              </span>
              {issues.length > 1 && (
                <button
                  type="button"
                  class="prism-preview-btn is-sm is-primary"
                  onClick={() => {
                    onClose();
                    onFixIssueWithAgent(
                      issues[0]!.slideIndex,
                      `Fix all ${issues.length} flagged quality diagnostics across the deck:\n${issues
                        .slice(0, 8)
                        .map((i) => `- ${i.message}`)
                        .join("\n")}`,
                    );
                  }}
                >
                  <SparklesIcon size={11} />
                  <span>{t("slides.fixAllIssuesBtn")}</span>
                </button>
              )}
            </div>

            {issues.length === 0 ? (
              <div class="prism-slides-trace-clean">
                <CheckIcon size={14} />
                <span>{t("slides.diagnosticsClean")}</span>
              </div>
            ) : (
              <div class="prism-slides-diag-list">
                {issues.map((issue) => (
                  <div key={issue.id} class={`prism-slides-diag-row is-${issue.severity}`}>
                    <button
                      type="button"
                      class="prism-slides-diag-jump"
                      onClick={() => {
                        onJumpToSlide(issue.slideIndex);
                        onClose();
                      }}
                    >
                      <span class="prism-slides-diag-cat">{issue.category}</span>
                      <span class="prism-slides-diag-msg">{issue.message}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-slides-audit-fix-btn"
                      onClick={() => {
                        onClose();
                        onFixIssueWithAgent(issue.slideIndex, issue.suggestedPrompt);
                      }}
                    >
                      <SparklesIcon size={10} />
                      <span>{t("slides.fixWithAgentBtn")}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Agent Execution Pipeline */}
          {deck.agentTrace && deck.agentTrace.steps.length > 0 && (
            <div class="prism-slides-trace-sec">
              <div class="prism-slides-section-lbl">{t("slides.agentStepsTitle")}</div>
              <ol class="prism-slides-agent-steps">
                {deck.agentTrace.steps.map((st) => (
                  <li key={st.phase} class={`prism-slides-agent-step is-${st.status}`}>
                    <span class="prism-slides-agent-step-icon" aria-hidden="true">
                      {st.status === "done" ? (
                        <CheckIcon size={11} />
                      ) : (
                        <span class="prism-slides-step-dot" />
                      )}
                    </span>
                    <span class="prism-slides-agent-step-label">{st.label}</span>
                    {st.detail && <span class="prism-slides-agent-step-detail">{st.detail}</span>}
                    {st.durationMs !== undefined && (
                      <span class="prism-slides-agent-step-dur">
                        {(st.durationMs / 1000).toFixed(1)}s
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {/* Narrative Storyboard Blueprint */}
          {deck.agentTrace?.plan && (
            <div class="prism-slides-trace-sec">
              <div class="prism-slides-section-lbl">
                {t("slides.agentStoryboardLabel")}
                {deck.agentTrace.visionInspectedFigures > 0 && (
                  <span class="prism-slides-trace-inline-note">
                    {" · "}
                    {t("slides.agentVisualsInspected", {
                      count: deck.agentTrace.visionInspectedFigures,
                    })}
                  </span>
                )}
              </div>
              {deck.agentTrace.plan.thesis && (
                <p class="prism-slides-trace-prose">
                  <strong>{t("slides.agentThesisLabel")}: </strong>
                  {deck.agentTrace.plan.thesis}
                </p>
              )}
              {deck.agentTrace.plan.audienceHook && (
                <p class="prism-slides-trace-prose">
                  <strong>{t("slides.agentHookLabel")}: </strong>
                  {deck.agentTrace.plan.audienceHook}
                </p>
              )}
              {deck.agentTrace.plan.keyFindings.length > 0 && (
                <>
                  <div class="prism-slides-field-lbl">{t("slides.agentFindingsLabel")}</div>
                  <ul class="prism-slides-trace-list">
                    {deck.agentTrace.plan.keyFindings.map((kf, i) => (
                      <li key={i}>{kf}</li>
                    ))}
                  </ul>
                </>
              )}
              {deck.agentTrace.plan.slideBlueprints.length > 0 && (
                <>
                  <div class="prism-slides-field-lbl">{t("slides.agentBlueprintsLabel")}</div>
                  <div class="prism-slides-trace-blueprints">
                    {deck.agentTrace.plan.slideBlueprints.map((bp) => (
                      <button
                        key={bp.slideNumber}
                        type="button"
                        class="prism-slides-trace-bp-row"
                        onClick={() => {
                          const targetIdx = Math.max(
                            0,
                            Math.min(deck.slides.length - 1, bp.slideNumber - 1),
                          );
                          onJumpToSlide(targetIdx);
                          onClose();
                        }}
                      >
                        <span class="prism-slides-trace-bp-num">{bp.slideNumber}</span>
                        <span class="prism-slides-trace-bp-layout">{bp.layout}</span>
                        <span class="prism-slides-trace-bp-goal">{bp.assertionGoal}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {/* Editorial Self-Critique */}
          {deck.agentTrace?.critiqueSummary && (
            <div class="prism-slides-trace-sec">
              <div class="prism-slides-section-lbl">{t("slides.agentCritiqueLabel")}</div>
              <p class="prism-slides-trace-prose">{deck.agentTrace.critiqueSummary}</p>
              {deck.agentTrace.strengths && deck.agentTrace.strengths.length > 0 && (
                <>
                  <div class="prism-slides-field-lbl">{t("slides.agentStrengthsLabel")}</div>
                  <ul class="prism-slides-trace-list">
                    {deck.agentTrace.strengths.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </>
              )}
              {deck.agentTrace.improvementsMade && deck.agentTrace.improvementsMade.length > 0 && (
                <>
                  <div class="prism-slides-field-lbl">{t("slides.agentImprovementsLabel")}</div>
                  <ul class="prism-slides-trace-list">
                    {deck.agentTrace.improvementsMade.map((imp, i) => (
                      <li key={i}>{imp}</li>
                    ))}
                  </ul>
                </>
              )}
              {deck.agentTrace.revisedSlideNumbers &&
                deck.agentTrace.revisedSlideNumbers.length > 0 && (
                  <div class="prism-slides-trace-revised-row">
                    <span class="prism-slides-trace-revised-lbl">
                      {t("slides.agentRevisedSlidesLabel")}:
                    </span>
                    {deck.agentTrace.revisedSlideNumbers.map((sn) => (
                      <button
                        key={sn}
                        type="button"
                        class="prism-slides-live-plan-chip is-clickable"
                        onClick={() => {
                          onJumpToSlide(Math.max(0, Math.min(deck.slides.length - 1, sn - 1)));
                          onClose();
                        }}
                      >
                        Slide {sn}
                      </button>
                    ))}
                  </div>
                )}
            </div>
          )}

          {/* Reasoning Excerpt */}
          {deck.agentTrace?.reasoningExcerpt && (
            <div class="prism-slides-trace-sec">
              <details class="prism-slides-trace-reasoning">
                <summary>{t("slides.agentReasoningExcerptLabel")}</summary>
                <div class="prism-slides-live-reasoning-body">
                  {deck.agentTrace.reasoningExcerpt}
                </div>
              </details>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
