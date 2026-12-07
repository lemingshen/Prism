import type { JSX } from "preact";
import { useState } from "preact/hooks";
import { exportPaperDiffToLatex, exportPaperDiffToMarkdown } from "../../core/paperDiff";
import type {
  CitationAnchor,
  PaperDiffAnchor,
  PaperDiffPaperRef,
  PaperDiffPayload,
} from "../../core/types";
import { useI18n } from "../i18nContext";
import {
  CanvasIcon,
  CheckIcon,
  CodeIcon,
  CopyIcon,
  GitCompareIcon,
  MessageSquareIcon,
  ShieldCheckIcon,
  SwapHorizontalIcon,
} from "./Icons";
import { MathFormula } from "./MarkdownRenderer";

export interface PaperDiffCardProps {
  payload: PaperDiffPayload;
  onJumpToCitation?: (citation: CitationAnchor) => void;
  onSwapBaseTarget?: (payload: PaperDiffPayload) => void;
  onSendToCanvas?: (payload: PaperDiffPayload) => void;
  onAskFollowUp?: (prompt: string) => void;
  onCopyText?: (text: string) => void;
}

type DiffSectionTab = "all" | "method" | "equations" | "experiments" | "quant";

function anchorToCitation(anchor: PaperDiffAnchor, ref: PaperDiffPaperRef): CitationAnchor {
  return {
    id: `diff-${anchor.paper}-${anchor.itemKey}-${anchor.pageNumber}`,
    itemKey: anchor.itemKey,
    attachmentKey: anchor.attachmentKey ?? ref.attachmentKey,
    libraryID: anchor.libraryID ?? ref.libraryID,
    paperTitle: ref.title,
    authorYear: ref.authorsYear,
    pageNumber: anchor.pageNumber,
    pageIndex: Math.max(0, anchor.pageNumber - 1),
    quoteSnippet: anchor.quote || ref.title,
    label: `${anchor.paper} · p. ${anchor.pageNumber}`,
  };
}

function paperRefToCitation(paper: "A" | "B", ref: PaperDiffPaperRef): CitationAnchor {
  return {
    id: `diff-open-${paper}-${ref.itemKey}`,
    itemKey: ref.itemKey,
    attachmentKey: ref.attachmentKey,
    libraryID: ref.libraryID,
    paperTitle: ref.title,
    authorYear: ref.authorsYear,
    pageNumber: 1,
    pageIndex: 0,
    quoteSnippet: ref.title,
    label: `${paper} · p. 1`,
  };
}

export function PaperDiffCard({
  payload,
  onJumpToCitation,
  onSwapBaseTarget,
  onSendToCanvas,
  onAskFollowUp,
  onCopyText,
}: PaperDiffCardProps): JSX.Element {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<DiffSectionTab>("all");
  const [copiedMode, setCopiedMode] = useState<"md" | "latex" | null>(null);

  const handleCopy = (mode: "md" | "latex") => {
    const content =
      mode === "latex" ? exportPaperDiffToLatex(payload) : exportPaperDiffToMarkdown(payload);
    if (onCopyText) {
      onCopyText(content);
    } else if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(content).catch(() => {});
    }
    setCopiedMode(mode);
    window.setTimeout(() => setCopiedMode((cur) => (cur === mode ? null : cur)), 1800);
  };

  const renderAnchorChips = (baseAnchor?: PaperDiffAnchor, targetAnchor?: PaperDiffAnchor) => {
    if (!baseAnchor && !targetAnchor) return null;
    return (
      <div class="prism-pd-anchors">
        {baseAnchor && (
          <button
            type="button"
            class={`prism-pd-anchor-chip is-base ${baseAnchor.verified ? "is-verified" : "is-unverified"}`}
            title={
              baseAnchor.quote
                ? `${payload.basePaper.shortLabel} · p. ${baseAnchor.pageNumber}\n“${baseAnchor.quote}”`
                : `${payload.basePaper.shortLabel} · p. ${baseAnchor.pageNumber}`
            }
            onClick={() => onJumpToCitation?.(anchorToCitation(baseAnchor, payload.basePaper))}
          >
            {baseAnchor.verified && <span class="prism-pd-anchor-dot" aria-hidden="true" />}
            <span>A · p.{baseAnchor.pageNumber}</span>
          </button>
        )}
        {targetAnchor && (
          <button
            type="button"
            class={`prism-pd-anchor-chip is-target ${targetAnchor.verified ? "is-verified" : "is-unverified"}`}
            title={
              targetAnchor.quote
                ? `${payload.targetPaper.shortLabel} · p. ${targetAnchor.pageNumber}\n“${targetAnchor.quote}”`
                : `${payload.targetPaper.shortLabel} · p. ${targetAnchor.pageNumber}`
            }
            onClick={() => onJumpToCitation?.(anchorToCitation(targetAnchor, payload.targetPaper))}
          >
            {targetAnchor.verified && <span class="prism-pd-anchor-dot" aria-hidden="true" />}
            <span>B · p.{targetAnchor.pageNumber}</span>
          </button>
        )}
      </div>
    );
  };

  const relLabel =
    payload.relationship === "outperforms"
      ? t("paperDiff.relOutperforms")
      : payload.relationship === "refutes"
        ? t("paperDiff.relRefutes")
        : payload.relationship === "replaces"
          ? t("paperDiff.relReplaces")
          : payload.relationship === "complements"
            ? t("paperDiff.relComplements")
            : t("paperDiff.relExtends");

  const rerunVerdictLabel =
    payload.experimentOverlap.fairRerunVerdict === "identical_rerun"
      ? t("paperDiff.rerunIdentical")
      : payload.experimentOverlap.fairRerunVerdict === "reported_numbers"
        ? t("paperDiff.rerunReportedOnly")
        : payload.experimentOverlap.fairRerunVerdict === "partial_rerun"
          ? t("paperDiff.rerunPartial")
          : payload.experimentOverlap.fairRerunVerdict === "different_setup"
            ? t("paperDiff.rerunDifferent")
            : t("paperDiff.rerunUnclear");

  const rerunToneClass =
    payload.experimentOverlap.fairRerunVerdict === "identical_rerun"
      ? "is-good"
      : payload.experimentOverlap.fairRerunVerdict === "different_setup"
        ? "is-warn"
        : payload.experimentOverlap.fairRerunVerdict === "reported_numbers" ||
            payload.experimentOverlap.fairRerunVerdict === "partial_rerun"
          ? "is-caution"
          : "is-neutral";

  const caveatKindLabel = (kind: PaperDiffPayload["caveats"][number]["kind"]): string => {
    switch (kind) {
      case "compute":
        return t("paperDiff.caveatCompute");
      case "memory":
        return t("paperDiff.caveatMemory");
      case "assumption":
        return t("paperDiff.caveatAssumption");
      case "data":
        return t("paperDiff.caveatData");
      case "scope":
        return t("paperDiff.caveatScope");
      default:
        return t("paperDiff.caveatOther");
    }
  };

  const baseMetaLine = [payload.basePaper.venue, payload.basePaper.year].filter(Boolean).join(" · ");
  const targetMetaLine = [payload.targetPaper.venue, payload.targetPaper.year]
    .filter(Boolean)
    .join(" · ");

  const showMethod =
    (activeTab === "all" || activeTab === "method") && payload.methodChanges.length > 0;
  const showEquations =
    (activeTab === "all" || activeTab === "equations") && payload.equationDeltas.length > 0;
  const exp = payload.experimentOverlap;
  const hasExperiments = Boolean(
    exp.sharedDatasets.length > 0 ||
      exp.newDatasetsInTarget.length > 0 ||
      exp.droppedDatasetsFromBase.length > 0 ||
      exp.metricChanges.length > 0 ||
      exp.fairRerunDetail,
  );
  const showExperiments = (activeTab === "all" || activeTab === "experiments") && hasExperiments;
  const showQuant =
    (activeTab === "all" || activeTab === "quant") &&
    (payload.quantitativeDeltas.length > 0 || payload.caveats.length > 0);

  return (
    <section class="prism-pd-card" aria-label={t("paperDiff.cardTitle")}>
      {/* Header: Base (A) -> Target (B) + Swap + Badges */}
      <div class="prism-pd-header">
        <div class="prism-pd-header-top">
          <div class="prism-pd-title-group">
            <span class="prism-pd-icon-badge" aria-hidden="true">
              <GitCompareIcon size={13} />
            </span>
            <span class="prism-pd-kicker">{t("paperDiff.cardTitle")}</span>
            <span class={`prism-pd-rel-pill is-${payload.relationship}`}>{relLabel}</span>
            {payload.totalAnchorCount > 0 && (
              <span
                class="prism-pd-grounding-pill"
                title={t("paperDiff.groundingTooltip", {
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
              <span class="prism-pd-privacy-pill">{t("paperDiff.localOnlyBadge")}</span>
            )}
          </div>
          {onSwapBaseTarget && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              title={t("paperDiff.swapTooltip")}
              onClick={() => onSwapBaseTarget(payload)}
            >
              <SwapHorizontalIcon size={11} />
              <span>{t("paperDiff.swapBtn")}</span>
            </button>
          )}
        </div>

        {/* Base A -> Target B Paper Strip */}
        <div class="prism-pd-pair-strip">
          <button
            type="button"
            class="prism-pd-paper-box is-base"
            title={`${payload.basePaper.title}\n${t("paperDiff.openPaperTooltip")}`}
            onClick={() => onJumpToCitation?.(paperRefToCitation("A", payload.basePaper))}
          >
            <span class="prism-pd-letter is-base">A</span>
            <div class="prism-pd-paper-copy">
              <span class="prism-pd-paper-role">{t("paperDiff.basePaperLabel")}</span>
              <span class="prism-pd-paper-name">{payload.basePaper.shortLabel}</span>
              {baseMetaLine && <span class="prism-pd-paper-meta">{baseMetaLine}</span>}
            </div>
          </button>
          <span class="prism-pd-pair-arrow" aria-hidden="true">
            →
          </span>
          <button
            type="button"
            class="prism-pd-paper-box is-target"
            title={`${payload.targetPaper.title}\n${t("paperDiff.openPaperTooltip")}`}
            onClick={() => onJumpToCitation?.(paperRefToCitation("B", payload.targetPaper))}
          >
            <span class="prism-pd-letter is-target">B</span>
            <div class="prism-pd-paper-copy">
              <span class="prism-pd-paper-role">{t("paperDiff.targetPaperLabel")}</span>
              <span class="prism-pd-paper-name">{payload.targetPaper.shortLabel}</span>
              {targetMetaLine && <span class="prism-pd-paper-meta">{targetMetaLine}</span>}
            </div>
          </button>
        </div>
      </div>

      {/* 1-Line Core Delta Hero */}
      <div class="prism-pd-core-delta">
        <div class="prism-pd-core-delta-label">{t("paperDiff.coreDeltaLabel")}</div>
        <div class="prism-pd-core-delta-text">{payload.coreDelta}</div>
        {payload.unchangedFoundation && (
          <div class="prism-pd-unchanged">
            <strong>{t("paperDiff.unchangedLabel")}:</strong> {payload.unchangedFoundation}
          </div>
        )}
      </div>

      {/* Section Filter Tabs */}
      <div class="prism-pd-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "all"}
          class={`prism-pd-tab ${activeTab === "all" ? "is-active" : ""}`}
          onClick={() => setActiveTab("all")}
        >
          {t("paperDiff.tabAll")}
        </button>
        {payload.methodChanges.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "method"}
            class={`prism-pd-tab ${activeTab === "method" ? "is-active" : ""}`}
            onClick={() => setActiveTab("method")}
          >
            {t("paperDiff.tabMethod")} <span class="prism-pd-tab-cnt">{payload.methodChanges.length}</span>
          </button>
        )}
        {payload.equationDeltas.length > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "equations"}
            class={`prism-pd-tab ${activeTab === "equations" ? "is-active" : ""}`}
            onClick={() => setActiveTab("equations")}
          >
            {t("paperDiff.tabEquations")} <span class="prism-pd-tab-cnt">{payload.equationDeltas.length}</span>
          </button>
        )}
        {hasExperiments && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "experiments"}
            class={`prism-pd-tab ${activeTab === "experiments" ? "is-active" : ""}`}
            onClick={() => setActiveTab("experiments")}
          >
            {t("paperDiff.tabExperiments")}
          </button>
        )}
        {(payload.quantitativeDeltas.length > 0 || payload.caveats.length > 0) && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "quant"}
            class={`prism-pd-tab ${activeTab === "quant" ? "is-active" : ""}`}
            onClick={() => setActiveTab("quant")}
          >
            {t("paperDiff.tabQuant")}{" "}
            <span class="prism-pd-tab-cnt">
              {payload.quantitativeDeltas.length + payload.caveats.length}
            </span>
          </button>
        )}
      </div>

      {/* 1. Method & Architecture Diff */}
      {showMethod && (
        <div class="prism-pd-section">
          <div class="prism-pd-section-title">{t("paperDiff.sectionMethod")}</div>
          <div class="prism-pd-method-list">
            {payload.methodChanges.map((mc) => (
              <div key={mc.id} class="prism-pd-method-item">
                <div class="prism-pd-item-head">
                  <div class="prism-pd-item-head-left">
                    <strong class="prism-pd-aspect">{mc.aspect}</strong>
                    <span class={`prism-pd-kind-badge is-${mc.kind}`}>
                      {mc.kind === "added"
                        ? t("paperDiff.kindAdded")
                        : mc.kind === "removed"
                          ? t("paperDiff.kindRemoved")
                          : mc.kind === "refined"
                            ? t("paperDiff.kindRefined")
                            : t("paperDiff.kindReplaced")}
                    </span>
                  </div>
                  {renderAnchorChips(mc.baseAnchor, mc.targetAnchor)}
                </div>
                <div class="prism-pd-diff-split">
                  <div class="prism-pd-diff-pane is-removed">
                    <span class="prism-pd-pane-tag">− A</span>
                    <span>{mc.baseApproach}</span>
                  </div>
                  <div class="prism-pd-diff-pane is-added">
                    <span class="prism-pd-pane-tag">+ B</span>
                    <span>{mc.targetApproach}</span>
                  </div>
                </div>
                {mc.whyItMatters && <div class="prism-pd-why">{mc.whyItMatters}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Equation / Objective Delta */}
      {showEquations && (
        <div class="prism-pd-section">
          <div class="prism-pd-section-title">{t("paperDiff.sectionEquations")}</div>
          <div class="prism-pd-eq-list">
            {payload.equationDeltas.map((eq) => (
              <div key={eq.id} class="prism-pd-eq-item">
                <div class="prism-pd-item-head">
                  <strong class="prism-pd-aspect">{eq.label}</strong>
                  {renderAnchorChips(eq.baseAnchor, eq.targetAnchor)}
                </div>
                <div class="prism-pd-eq-grid">
                  {eq.baseLatex && (
                    <div class="prism-pd-eq-box is-removed">
                      <span class="prism-pd-eq-label">
                        − {t("paperDiff.basePaperLabel")} (A)
                      </span>
                      <div class="prism-pd-eq-math">
                        <MathFormula latex={eq.baseLatex} display="block" />
                      </div>
                    </div>
                  )}
                  {eq.targetLatex && (
                    <div class="prism-pd-eq-box is-added">
                      <span class="prism-pd-eq-label">
                        + {t("paperDiff.targetPaperLabel")} (B)
                      </span>
                      <div class="prism-pd-eq-math">
                        <MathFormula latex={eq.targetLatex} display="block" />
                      </div>
                    </div>
                  )}
                </div>
                {eq.changedPart && (
                  <div class="prism-pd-eq-changed">
                    <strong>{t("paperDiff.changedTermLabel")}:</strong> {eq.changedPart}
                  </div>
                )}
                {eq.explanation && <div class="prism-pd-why">{eq.explanation}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. Experimental & Baseline Delta */}
      {showExperiments && (
        <div class="prism-pd-section">
          <div class="prism-pd-section-head-row">
            <div class="prism-pd-section-title">{t("paperDiff.sectionExperiments")}</div>
            {renderAnchorChips(exp.baseAnchor, exp.targetAnchor)}
          </div>
          <div class={`prism-pd-rerun-banner ${rerunToneClass}`}>
            <span class="prism-pd-rerun-badge">
              <span class="prism-pd-rerun-dot" aria-hidden="true" />
              <span>{rerunVerdictLabel}</span>
            </span>
            {exp.fairRerunDetail && <span class="prism-pd-rerun-detail">{exp.fairRerunDetail}</span>}
          </div>
          {(exp.sharedDatasets.length > 0 ||
            exp.newDatasetsInTarget.length > 0 ||
            exp.droppedDatasetsFromBase.length > 0) && (
            <div class="prism-pd-dataset-groups">
              {exp.sharedDatasets.length > 0 && (
                <div class="prism-pd-ds-row">
                  <span class="prism-pd-ds-label">{t("paperDiff.sharedDatasets")}</span>
                  <div class="prism-pd-ds-chips">
                    {exp.sharedDatasets.map((d) => (
                      <span key={`s-${d}`} class="prism-pd-ds-chip is-shared">
                        {d}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {exp.newDatasetsInTarget.length > 0 && (
                <div class="prism-pd-ds-row">
                  <span class="prism-pd-ds-label">{t("paperDiff.newDatasets")}</span>
                  <div class="prism-pd-ds-chips">
                    {exp.newDatasetsInTarget.map((d) => (
                      <span key={`n-${d}`} class="prism-pd-ds-chip is-added">
                        + {d}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {exp.droppedDatasetsFromBase.length > 0 && (
                <div class="prism-pd-ds-row">
                  <span class="prism-pd-ds-label">{t("paperDiff.droppedDatasets")}</span>
                  <div class="prism-pd-ds-chips">
                    {exp.droppedDatasetsFromBase.map((d) => (
                      <span key={`d-${d}`} class="prism-pd-ds-chip is-removed">
                        − {d}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
          {exp.metricChanges.length > 0 && (
            <ul class="prism-pd-metric-list">
              {exp.metricChanges.map((m, idx) => (
                <li key={idx}>{m}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 4. Quantitative Gains vs. Caveats */}
      {showQuant && (
        <div class="prism-pd-section">
          <div class="prism-pd-section-title">{t("paperDiff.sectionQuant")}</div>
          {payload.quantitativeDeltas.length > 0 && (
            <div class="prism-pd-quant-list">
              {payload.quantitativeDeltas.map((q) => (
                <div key={q.id} class="prism-pd-quant-row">
                  <div class="prism-pd-quant-head">
                    <div class="prism-pd-quant-metric">
                      <strong>{q.metric}</strong>
                      <span class="prism-pd-quant-bench">{q.benchmark}</span>
                    </div>
                    {renderAnchorChips(q.baseAnchor, q.targetAnchor)}
                  </div>
                  <div class="prism-pd-quant-vals">
                    <span class="prism-pd-val is-base">A: {q.baseValue}</span>
                    <span class="prism-pd-val-arrow" aria-hidden="true">
                      →
                    </span>
                    <span class="prism-pd-val is-target">B: {q.targetValue}</span>
                    {q.deltaText && (
                      <span class={`prism-pd-delta-badge is-${q.direction}`}>{q.deltaText}</span>
                    )}
                  </div>
                  {q.tradeoffOrCaveat && (
                    <div class="prism-pd-quant-caveat">{q.tradeoffOrCaveat}</div>
                  )}
                </div>
              ))}
            </div>
          )}
          {payload.caveats.length > 0 && (
            <div class="prism-pd-caveats">
              <div class="prism-pd-subhead">{t("paperDiff.caveatsTitle")}</div>
              {payload.caveats.map((c) => (
                <div key={c.id} class="prism-pd-caveat-item">
                  <div class="prism-pd-item-head">
                    <div class="prism-pd-item-head-left">
                      <span class="prism-pd-caveat-kind">{caveatKindLabel(c.kind)}</span>
                      <strong>{c.summary}</strong>
                    </div>
                    {renderAnchorChips(c.baseAnchor, c.targetAnchor)}
                  </div>
                  <div class="prism-pd-why">{c.detail}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Action Footer */}
      <div class="prism-pd-footer">
        <div class="prism-pd-footer-actions">
          <button
            type="button"
            class="prism-btn-mini prism-btn-inline-icon"
            onClick={() => handleCopy("md")}
          >
            {copiedMode === "md" ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
            <span>
              {copiedMode === "md" ? t("common.copied") : t("paperDiff.copyMarkdownBtn")}
            </span>
          </button>
          <button
            type="button"
            class="prism-btn-mini prism-btn-inline-icon"
            onClick={() => handleCopy("latex")}
          >
            {copiedMode === "latex" ? <CheckIcon size={11} /> : <CodeIcon size={11} />}
            <span>
              {copiedMode === "latex" ? t("common.copied") : t("paperDiff.copyLatexBtn")}
            </span>
          </button>
          {onSendToCanvas && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon prism-pd-canvas-btn"
              onClick={() => onSendToCanvas(payload)}
            >
              <CanvasIcon size={11} />
              <span>{t("paperDiff.sendCanvasBtn")}</span>
            </button>
          )}
          {onAskFollowUp && (
            <button
              type="button"
              class="prism-btn-mini prism-btn-inline-icon"
              onClick={() =>
                onAskFollowUp(
                  t("paperDiff.followUpSeedPrompt", {
                    base: payload.basePaper.shortLabel,
                    target: payload.targetPaper.shortLabel,
                  }),
                )
              }
            >
              <MessageSquareIcon size={11} />
              <span>{t("paperDiff.askFollowUpBtn")}</span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
