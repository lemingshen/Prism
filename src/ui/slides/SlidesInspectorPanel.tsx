/**
 * Visual Slide Inspector Panel:
 * - Visual Layout Wireframe Picker for all 11 academic layouts
 * - Per-slide PPTEval Diagnostic Alert Banner with 1-click "Fix with Agent"
 * - Structured editors for every layout (including Timeline stages, KPI Metrics,
 *   Two-Column, Highlighted Table, KaTeX Equation, Section Divider, and Figure exhibits)
 */

import type { JSX } from "preact";
import { SLIDE_LAYOUT_ORDER } from "../../core/slideDesignSkill";
import type {
  PrismSlideDeck,
  SlideChartType,
  SlideGeometryMetrics,
  SlideItem,
  SlideLayoutKind,
  SlideQualityIssue,
} from "../../core/types";
import {
  ImageIcon,
  PlusIcon,
  SparklesIcon,
  TrashIcon,
} from "../components/Icons";
import { PrismSelect } from "../components/PrismSelect";
import { useI18n } from "../i18nContext";
import { LAYOUT_META } from "./slideCanvasUtils";

export interface SlidesInspectorPanelProps {
  deck: PrismSlideDeck;
  slide: SlideItem;
  slideIndex: number;
  slideIssues: SlideQualityIssue[];
  slideGeometry?: SlideGeometryMetrics;
  onPatchSlide: (patch: Partial<SlideItem>) => void;
  onPatchDeck: (updater: (prev: PrismSlideDeck) => PrismSlideDeck) => void;
  onOpenFiguresTab: () => void;
  onFixWithAgent: (prompt: string) => void;
}

function LayoutWireframeSvg({ layout }: { layout: SlideLayoutKind }): JSX.Element {
  switch (layout) {
    case "title":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="4" y="5" width="10" height="2" rx="1" fill="currentColor" opacity="0.55" />
          <rect x="4" y="9" width="26" height="3.2" rx="1" fill="currentColor" />
          <rect x="4" y="14" width="18" height="2" rx="1" fill="currentColor" opacity="0.45" />
        </svg>
      );
    case "section":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="2" y="2" width="32" height="18" rx="2.5" fill="currentColor" opacity="0.14" />
          <rect x="6" y="7" width="8" height="1.8" rx="0.9" fill="currentColor" opacity="0.7" />
          <rect x="6" y="11" width="22" height="3.2" rx="1" fill="currentColor" />
        </svg>
      );
    case "split-figure":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="3" y="3" width="20" height="2.2" rx="0.8" fill="currentColor" />
          <rect x="3" y="7" width="15" height="12" rx="1.8" fill="currentColor" opacity="0.28" />
          <rect x="20.5" y="8" width="12" height="1.8" rx="0.8" fill="currentColor" opacity="0.75" />
          <rect x="20.5" y="12" width="10" height="1.8" rx="0.8" fill="currentColor" opacity="0.55" />
          <rect x="20.5" y="16" width="11" height="1.8" rx="0.8" fill="currentColor" opacity="0.55" />
        </svg>
      );
    case "figure-full":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="3" y="3" width="22" height="2" rx="0.8" fill="currentColor" />
          <rect x="3" y="6.8" width="30" height="12.5" rx="2" fill="currentColor" opacity="0.3" />
        </svg>
      );
    case "two-column":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="3" y="3" width="22" height="2" rx="0.8" fill="currentColor" />
          <rect x="3" y="7" width="14" height="12" rx="1.8" fill="currentColor" opacity="0.22" />
          <rect x="19" y="7" width="14" height="12" rx="1.8" fill="currentColor" opacity="0.22" />
        </svg>
      );
    case "metrics":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="3" y="3" width="20" height="2" rx="0.8" fill="currentColor" />
          <rect x="3" y="7" width="9" height="8.5" rx="1.5" fill="currentColor" opacity="0.35" />
          <rect x="13.5" y="7" width="9" height="8.5" rx="1.5" fill="currentColor" opacity="0.35" />
          <rect x="24" y="7" width="9" height="8.5" rx="1.5" fill="currentColor" opacity="0.35" />
          <rect x="3" y="17.5" width="26" height="1.6" rx="0.8" fill="currentColor" opacity="0.5" />
        </svg>
      );
    case "timeline":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="3" y="3" width="20" height="2" rx="0.8" fill="currentColor" />
          <line x1="6" y1="11" x2="30" y2="11" stroke="currentColor" stroke-width="1.2" opacity="0.4" />
          <rect x="3" y="8" width="8.5" height="9" rx="1.4" fill="currentColor" opacity="0.32" />
          <rect x="13.8" y="8" width="8.5" height="9" rx="1.4" fill="currentColor" opacity="0.32" />
          <rect x="24.5" y="8" width="8.5" height="9" rx="1.4" fill="currentColor" opacity="0.48" />
        </svg>
      );
    case "chart":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="3" y="3" width="20" height="2" rx="0.8" fill="currentColor" />
          <rect x="5" y="13" width="4.5" height="6" rx="1" fill="currentColor" opacity="0.35" />
          <rect x="12" y="10.5" width="4.5" height="8.5" rx="1" fill="currentColor" opacity="0.52" />
          <rect x="19" y="8" width="4.5" height="11" rx="1" fill="currentColor" opacity="0.72" />
          <rect x="26" y="6.2" width="4.5" height="12.8" rx="1" fill="currentColor" />
        </svg>
      );
    case "table":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="3" y="3" width="20" height="2" rx="0.8" fill="currentColor" />
          <rect x="3" y="7" width="30" height="3" rx="0.8" fill="currentColor" opacity="0.55" />
          <rect x="3" y="11" width="30" height="2.4" rx="0.6" fill="currentColor" opacity="0.2" />
          <rect x="3" y="14.4" width="30" height="2.4" rx="0.6" fill="currentColor" opacity="0.35" />
          <rect x="3" y="17.8" width="30" height="1.8" rx="0.6" fill="currentColor" opacity="0.2" />
        </svg>
      );
    case "equation":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="3" y="3" width="20" height="2" rx="0.8" fill="currentColor" />
          <rect x="3" y="7" width="30" height="7" rx="1.8" fill="currentColor" opacity="0.26" />
          <rect x="9" y="9.8" width="18" height="1.8" rx="0.8" fill="currentColor" />
          <rect x="3" y="16.2" width="24" height="1.6" rx="0.8" fill="currentColor" opacity="0.5" />
        </svg>
      );
    case "summary":
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="3" y="3" width="20" height="2" rx="0.8" fill="currentColor" />
          <rect x="3" y="7" width="2.2" height="11.5" rx="1" fill="currentColor" opacity="0.8" />
          <rect x="7" y="8" width="24" height="2" rx="0.8" fill="currentColor" opacity="0.5" />
          <rect x="7" y="11.8" width="21" height="2" rx="0.8" fill="currentColor" opacity="0.5" />
          <rect x="7" y="15.6" width="23" height="2" rx="0.8" fill="currentColor" opacity="0.5" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 36 22" width="32" height="20" aria-hidden="true">
          <rect x="3" y="3" width="22" height="2.2" rx="0.8" fill="currentColor" />
          <circle cx="4.5" cy="9.2" r="1.1" fill="currentColor" />
          <rect x="7.5" y="8.3" width="23" height="1.8" rx="0.8" fill="currentColor" opacity="0.6" />
          <circle cx="4.5" cy="13.2" r="1.1" fill="currentColor" />
          <rect x="7.5" y="12.3" width="20" height="1.8" rx="0.8" fill="currentColor" opacity="0.6" />
          <circle cx="4.5" cy="17.2" r="1.1" fill="currentColor" />
          <rect x="7.5" y="16.3" width="22" height="1.8" rx="0.8" fill="currentColor" opacity="0.6" />
        </svg>
      );
  }
}

export function SlidesInspectorPanel(props: SlidesInspectorPanelProps): JSX.Element {
  const {
    deck,
    slide,
    slideIndex,
    slideIssues,
    slideGeometry,
    onPatchSlide,
    onPatchDeck,
    onOpenFiguresTab,
    onFixWithAgent,
  } = props;
  const { t } = useI18n();

  const handleLayoutSwitch = (nextLayout: SlideLayoutKind) => {
    const patch: Partial<SlideItem> = { layout: nextLayout };
    if (nextLayout === "timeline" && (!slide.timelineSteps || slide.timelineSteps.length === 0)) {
      patch.timelineSteps = [
        { stepLabel: "01", title: "Input & Encoding", detail: "Describe stage 1" },
        { stepLabel: "02", title: "Core Mechanism", detail: "Describe stage 2" },
        { stepLabel: "03", title: "Output & Result", detail: "Describe stage 3" },
      ];
    }
    if (nextLayout === "chart" && !slide.chartData) {
      patch.chartData = {
        chartType: "bar",
        title: "Benchmark Comparison",
        yAxisLabel: "Score",
        unit: "%",
        categories: ["Baseline A", "Baseline B", "Ours"],
        series: [{ name: "Main Metric", values: [78.4, 82.1, 86.8], highlight: true }],
        caption: "Edit verified numbers from the paper below",
      };
    }
    if (nextLayout === "metrics" && (!slide.metrics || slide.metrics.length === 0)) {
      patch.metrics = [
        { value: "+4.8%", label: "Headline gain", emphasis: "positive" },
        { value: "2.4×", label: "Speedup vs. baseline", emphasis: "accent" },
      ];
    }
    if (
      (nextLayout === "split-figure" || nextLayout === "figure-full") &&
      !slide.figureRefId &&
      deck.figures[0]
    ) {
      patch.figureRefId = deck.figures[0].id;
    }
    if (nextLayout === "two-column" && !slide.leftColumnBullets && slide.bullets?.length) {
      const mid = Math.ceil(slide.bullets.length / 2);
      patch.leftColumnTitle = slide.leftColumnTitle || "Key Point A";
      patch.leftColumnBullets = slide.bullets.slice(0, mid);
      patch.rightColumnTitle = slide.rightColumnTitle || "Key Point B";
      patch.rightColumnBullets = slide.bullets.slice(mid);
    }
    onPatchSlide(patch);
  };

  const maxMetrics = slide.layout === "metrics" ? 4 : 3;

  return (
    <div class="prism-slides-inspector-body">
      {/* Live 16:9 Stage Visual Balance Telemetry */}
      {slideGeometry && (
        <div class={`prism-slides-balance-bar is-${slideGeometry.status}`}>
          <div class="prism-slides-balance-head">
            <span>{t("slides.visualBalanceLabel")}</span>
            <strong>
              {Math.round(slideGeometry.fillRatio * 100)}% ·{" "}
              {slideGeometry.status === "overflow"
                ? t("slides.balanceOverflow")
                : slideGeometry.status === "dense"
                  ? t("slides.balanceDense")
                  : slideGeometry.status === "sparse"
                    ? t("slides.balanceSparse")
                    : t("slides.balanceOptimal")}
            </strong>
          </div>
          <div class="prism-slides-balance-track">
            <div
              class="prism-slides-balance-fill"
              style={{ width: `${Math.min(100, Math.round(slideGeometry.fillRatio * 100))}%` }}
            />
          </div>
        </div>
      )}

      {/* Per-Slide PPTEval Quality Diagnostic Banner */}
      {slideIssues.length > 0 && (
        <div class="prism-slides-audit-inline">
          <div class="prism-slides-audit-inline-head">
            <span>{t("slides.slideAuditTitle", { count: slideIssues.length })}</span>
          </div>
          {slideIssues.slice(0, 3).map((issue) => (
            <div key={issue.id} class={`prism-slides-audit-inline-row is-${issue.severity}`}>
              <span class="prism-slides-audit-inline-msg">{issue.message}</span>
              <button
                type="button"
                class="prism-slides-audit-fix-btn"
                onClick={() => onFixWithAgent(issue.suggestedPrompt)}
              >
                <SparklesIcon size={10} />
                <span>{t("slides.fixWithAgentBtn")}</span>
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Visual Layout Wireframe Picker */}
      <div class="prism-field">
        <span class="prism-slides-field-lbl">{t("slides.layoutLabel")}</span>
        <div class="prism-slides-layout-grid" role="radiogroup" aria-label={t("slides.layoutLabel")}>
          {SLIDE_LAYOUT_ORDER.map((layoutId) => {
            const meta = LAYOUT_META[layoutId];
            const isActive = slide.layout === layoutId;
            return (
              <button
                key={layoutId}
                type="button"
                role="radio"
                aria-checked={isActive}
                class={`prism-slides-layout-tile${isActive ? " is-active" : ""}`}
                title={`${meta.label} — ${meta.description}`}
                onClick={() => handleLayoutSwitch(layoutId)}
              >
                <LayoutWireframeSvg layout={layoutId} />
                <span>{meta.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section Eyebrow */}
      {slide.layout !== "title" && (
        <label class="prism-field">
          <span class="prism-slides-field-lbl">{t("slides.eyebrowLabel")}</span>
          <input
            type="text"
            class="prism-slides-input"
            value={slide.eyebrow ?? ""}
            placeholder="02 · CORE METHOD"
            onInput={(e) =>
              onPatchSlide({ eyebrow: (e.target as HTMLInputElement).value || undefined })
            }
          />
        </label>
      )}

      {/* Assertion Headline */}
      <label class="prism-field">
        <span class="prism-slides-field-lbl">{t("slides.headlineLabel")}</span>
        <textarea
          class="prism-slides-textarea"
          rows={2}
          value={slide.title}
          onInput={(e) => onPatchSlide({ title: (e.target as HTMLTextAreaElement).value })}
        />
      </label>

      {/* Cover / Section / Summary Subtitle & Cover Metadata */}
      {(slide.layout === "title" || slide.layout === "section" || slide.layout === "summary") && (
        <label class="prism-field">
          <span class="prism-slides-field-lbl">{t("slides.subtitleLabel")}</span>
          <input
            type="text"
            class="prism-slides-input"
            value={slide.subtitle ?? ""}
            onInput={(e) =>
              onPatchSlide({ subtitle: (e.target as HTMLInputElement).value || undefined })
            }
          />
        </label>
      )}

      {slide.layout === "title" && slideIndex === 0 && (
        <>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.authorsLineLabel")}</span>
            <input
              type="text"
              class="prism-slides-input"
              value={deck.authorsLine ?? ""}
              onInput={(e) => {
                const val = (e.target as HTMLInputElement).value;
                onPatchDeck((prev) => ({ ...prev, authorsLine: val || undefined }));
              }}
            />
          </label>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.venueYearLabel")}</span>
            <input
              type="text"
              class="prism-slides-input"
              value={deck.venueYear ?? ""}
              placeholder="NeurIPS 2025 · Journal Club"
              onInput={(e) => {
                const val = (e.target as HTMLInputElement).value;
                onPatchDeck((prev) => ({ ...prev, venueYear: val || undefined }));
              }}
            />
          </label>
        </>
      )}

      {/* Figure Picker Shortcut & Caption for split-figure / figure-full */}
      {(slide.layout === "split-figure" || slide.layout === "figure-full") && (
        <>
          <div class="prism-field">
            <div class="prism-slides-section-head">
              <span class="prism-slides-field-lbl">{t("slides.inspectorFiguresTab")}</span>
              <button
                type="button"
                class="prism-preview-btn is-sm"
                onClick={onOpenFiguresTab}
              >
                <ImageIcon size={11} />
                <span>{t("slides.pickFigureBtn")}</span>
              </button>
            </div>
            {deck.figures.length > 0 && (
              <PrismSelect
                value={slide.figureRefId ?? "__none__"}
                options={[
                  { value: "__none__", label: t("slides.tableHighlightNone") },
                  ...deck.figures.map((f) => ({
                    value: f.id,
                    label: `${f.label} (p. ${f.pageNumber})`,
                  })),
                ]}
                onChange={(val) =>
                  onPatchSlide({ figureRefId: val === "__none__" ? undefined : val })
                }
              />
            )}
          </div>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.figureCaptionLabel")}</span>
            <input
              type="text"
              class="prism-slides-input"
              value={slide.figureCaptionOverride ?? ""}
              placeholder="Custom display caption (optional)"
              onInput={(e) =>
                onPatchSlide({
                  figureCaptionOverride: (e.target as HTMLInputElement).value || undefined,
                })
              }
            />
          </label>
        </>
      )}

      {/* Timeline / Method Pipeline Steps Editor */}
      {slide.layout === "timeline" && (
        <div class="prism-field">
          <div class="prism-slides-section-head">
            <span class="prism-slides-field-lbl">{t("slides.timelineStepsLabel")}</span>
            {(slide.timelineSteps?.length ?? 0) < 5 && (
              <button
                type="button"
                class="prism-preview-btn is-sm"
                onClick={() => {
                  const cur = slide.timelineSteps ?? [];
                  onPatchSlide({
                    timelineSteps: [
                      ...cur,
                      {
                        stepLabel: `0${cur.length + 1}`,
                        title: `Stage ${cur.length + 1}`,
                        detail: "",
                      },
                    ],
                  });
                }}
              >
                <PlusIcon size={11} />
                <span>{t("slides.addStepBtn")}</span>
              </button>
            )}
          </div>
          <div class="prism-slides-timeline-editor">
            {(slide.timelineSteps ?? []).map((step, sIdx) => (
              <div key={sIdx} class="prism-slides-step-edit-card">
                <div class="prism-slides-step-edit-top">
                  <input
                    type="text"
                    class="prism-slides-input is-step-badge"
                    value={step.stepLabel ?? `0${sIdx + 1}`}
                    placeholder="01"
                    onInput={(e) => {
                      const next = [...(slide.timelineSteps ?? [])];
                      next[sIdx] = { ...step, stepLabel: (e.target as HTMLInputElement).value };
                      onPatchSlide({ timelineSteps: next });
                    }}
                  />
                  <input
                    type="text"
                    class="prism-slides-input is-step-title"
                    value={step.title}
                    placeholder="Stage title"
                    onInput={(e) => {
                      const next = [...(slide.timelineSteps ?? [])];
                      next[sIdx] = { ...step, title: (e.target as HTMLInputElement).value };
                      onPatchSlide({ timelineSteps: next });
                    }}
                  />
                  <button
                    type="button"
                    class="prism-slides-mini-icon is-danger"
                    title={t("common.delete")}
                    onClick={() => {
                      const next = (slide.timelineSteps ?? []).filter((_, idx) => idx !== sIdx);
                      onPatchSlide({ timelineSteps: next.length > 0 ? next : undefined });
                    }}
                  >
                    <TrashIcon size={11} />
                  </button>
                </div>
                <input
                  type="text"
                  class="prism-slides-input"
                  value={step.detail ?? ""}
                  placeholder="Concise stage detail…"
                  onInput={(e) => {
                    const next = [...(slide.timelineSteps ?? [])];
                    next[sIdx] = {
                      ...step,
                      detail: (e.target as HTMLInputElement).value || undefined,
                    };
                    onPatchSlide({ timelineSteps: next });
                  }}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Two-Column Editors */}
      {slide.layout === "two-column" && (
        <>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.leftColLabel")}</span>
            <input
              type="text"
              class="prism-slides-input"
              value={slide.leftColumnTitle ?? ""}
              onInput={(e) =>
                onPatchSlide({ leftColumnTitle: (e.target as HTMLInputElement).value })
              }
            />
            <textarea
              class="prism-slides-textarea"
              rows={4}
              value={(slide.leftColumnBullets ?? []).join("\n")}
              onInput={(e) =>
                onPatchSlide({
                  leftColumnBullets: (e.target as HTMLTextAreaElement).value
                    .split(/\r?\n/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
            />
          </label>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.rightColLabel")}</span>
            <input
              type="text"
              class="prism-slides-input"
              value={slide.rightColumnTitle ?? ""}
              onInput={(e) =>
                onPatchSlide({ rightColumnTitle: (e.target as HTMLInputElement).value })
              }
            />
            <textarea
              class="prism-slides-textarea"
              rows={4}
              value={(slide.rightColumnBullets ?? []).join("\n")}
              onInput={(e) =>
                onPatchSlide({
                  rightColumnBullets: (e.target as HTMLTextAreaElement).value
                    .split(/\r?\n/)
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
            />
          </label>
        </>
      )}

      {/* Equation Editor */}
      {slide.layout === "equation" && (
        <>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.equationLatexLabel")}</span>
            <textarea
              class="prism-slides-textarea is-mono"
              rows={3}
              value={slide.equationLatex ?? ""}
              onInput={(e) =>
                onPatchSlide({ equationLatex: (e.target as HTMLTextAreaElement).value })
              }
            />
          </label>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.equationCaptionLabel")}</span>
            <input
              type="text"
              class="prism-slides-input"
              value={slide.equationCaption ?? ""}
              onInput={(e) =>
                onPatchSlide({ equationCaption: (e.target as HTMLInputElement).value })
              }
            />
          </label>
        </>
      )}

      {/* Table Data Editor */}
      {slide.layout === "table" && (
        <>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.tableDataLabel")}</span>
            <textarea
              class="prism-slides-textarea is-mono"
              rows={6}
              value={
                slide.tableData
                  ? [
                      slide.tableData.headers.join(" | "),
                      ...slide.tableData.rows.map((r) => r.join(" | ")),
                    ].join("\n")
                  : ""
              }
              onInput={(e) => {
                const lines = (e.target as HTMLTextAreaElement).value
                  .split(/\r?\n/)
                  .map((l) => l.trim())
                  .filter(Boolean);
                if (lines.length === 0) {
                  onPatchSlide({ tableData: undefined });
                  return;
                }
                const headers = lines[0]!.split("|").map((s) => s.trim());
                const rows = lines
                  .slice(1)
                  .map((l) => l.split("|").map((s) => s.trim()));
                onPatchSlide({
                  tableData: {
                    ...(slide.tableData ?? {}),
                    headers,
                    rows,
                  },
                });
              }}
            />
          </label>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.tableCaptionLabel")}</span>
            <input
              type="text"
              class="prism-slides-input"
              value={slide.tableData?.caption ?? ""}
              onInput={(e) =>
                onPatchSlide({
                  tableData: {
                    headers: slide.tableData?.headers ?? [],
                    rows: slide.tableData?.rows ?? [],
                    highlightRowIndex: slide.tableData?.highlightRowIndex,
                    caption: (e.target as HTMLInputElement).value || undefined,
                  },
                })
              }
            />
          </label>
          {slide.tableData && slide.tableData.rows.length > 0 && (
            <div class="prism-field">
              <span class="prism-slides-field-lbl">{t("slides.tableHighlightRowLabel")}</span>
              <PrismSelect
                value={
                  typeof slide.tableData.highlightRowIndex === "number"
                    ? String(slide.tableData.highlightRowIndex)
                    : "none"
                }
                options={[
                  { value: "none", label: t("slides.tableHighlightNone") },
                  ...slide.tableData.rows.map((r, rIdx) => ({
                    value: String(rIdx),
                    label: `#${rIdx + 1}: ${r[0] || "Row"}`,
                  })),
                ]}
                onChange={(val) =>
                  onPatchSlide({
                    tableData: {
                      ...slide.tableData!,
                      highlightRowIndex: val === "none" ? undefined : Number(val),
                    },
                  })
                }
              />
            </div>
          )}
        </>
      )}

      {/* Quantitative Vector Chart Editor */}
      {slide.layout === "chart" && (
        <>
          <div class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.chartTypeLabel")}</span>
            <PrismSelect
              value={slide.chartData?.chartType ?? "bar"}
              options={[
                { value: "bar", label: t("slides.chartTypeBar") },
                { value: "horizontal-bar", label: t("slides.chartTypeHBar") },
                { value: "line", label: t("slides.chartTypeLine") },
              ]}
              onChange={(val) =>
                onPatchSlide({
                  chartData: {
                    categories: slide.chartData?.categories ?? ["Baseline", "Ours"],
                    series: slide.chartData?.series ?? [
                      { name: "Metric", values: [78, 86], highlight: true },
                    ],
                    ...(slide.chartData ?? {}),
                    chartType: val as SlideChartType,
                  },
                })
              }
            />
          </div>
          <div class="prism-slides-chart-meta-row">
            <label class="prism-field is-grow">
              <span class="prism-slides-field-lbl">{t("slides.chartTitleLabel")}</span>
              <input
                type="text"
                class="prism-slides-input"
                value={slide.chartData?.title ?? ""}
                placeholder="Benchmark F1"
                onInput={(e) =>
                  onPatchSlide({
                    chartData: {
                      chartType: slide.chartData?.chartType ?? "bar",
                      categories: slide.chartData?.categories ?? [],
                      series: slide.chartData?.series ?? [],
                      ...slide.chartData,
                      title: (e.target as HTMLInputElement).value || undefined,
                    },
                  })
                }
              />
            </label>
            <label class="prism-field is-unit">
              <span class="prism-slides-field-lbl">{t("slides.chartUnitLabel")}</span>
              <input
                type="text"
                class="prism-slides-input"
                value={slide.chartData?.unit ?? ""}
                placeholder="%"
                onInput={(e) =>
                  onPatchSlide({
                    chartData: {
                      chartType: slide.chartData?.chartType ?? "bar",
                      categories: slide.chartData?.categories ?? [],
                      series: slide.chartData?.series ?? [],
                      ...slide.chartData,
                      unit: (e.target as HTMLInputElement).value || undefined,
                    },
                  })
                }
              />
            </label>
          </div>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.chartSeriesDataLabel")}</span>
            <textarea
              class="prism-slides-textarea is-mono"
              rows={5}
              value={
                slide.chartData
                  ? [
                      `Category | ${slide.chartData.series.map((s) => s.name).join(" | ")}`,
                      ...slide.chartData.categories.map(
                        (cat, cIdx) =>
                          `${cat} | ${slide.chartData!.series.map((s) => s.values[cIdx] ?? 0).join(" | ")}`,
                      ),
                    ].join("\n")
                  : ""
              }
              onInput={(e) => {
                const lines = (e.target as HTMLTextAreaElement).value
                  .split(/\r?\n/)
                  .map((l) => l.trim())
                  .filter(Boolean);
                if (lines.length < 2) return;
                const headCols = lines[0]!.split("|").map((s) => s.trim());
                const seriesNames = headCols.slice(1).filter(Boolean);
                if (seriesNames.length === 0) return;
                const categories: string[] = [];
                const seriesVals: number[][] = seriesNames.map(() => []);
                for (const rowLine of lines.slice(1)) {
                  const cols = rowLine.split("|").map((s) => s.trim());
                  if (!cols[0]) continue;
                  categories.push(cols[0]);
                  seriesNames.forEach((_, sIdx) => {
                    const num = Number(String(cols[sIdx + 1] ?? "0").replace(/[^0-9.+-]/g, ""));
                    seriesVals[sIdx]!.push(Number.isFinite(num) ? num : 0);
                  });
                }
                if (categories.length === 0) return;
                onPatchSlide({
                  chartData: {
                    chartType: slide.chartData?.chartType ?? "bar",
                    title: slide.chartData?.title,
                    yAxisLabel: slide.chartData?.yAxisLabel,
                    unit: slide.chartData?.unit,
                    caption: slide.chartData?.caption,
                    categories,
                    series: seriesNames.map((name, sIdx) => ({
                      name,
                      values: seriesVals[sIdx]!,
                      highlight: sIdx === seriesNames.length - 1,
                    })),
                  },
                });
              }}
            />
          </label>
          <label class="prism-field">
            <span class="prism-slides-field-lbl">{t("slides.chartCaptionLabel")}</span>
            <input
              type="text"
              class="prism-slides-input"
              value={slide.chartData?.caption ?? ""}
              placeholder="Source: Table 2 (p. 7)"
              onInput={(e) =>
                onPatchSlide({
                  chartData: {
                    chartType: slide.chartData?.chartType ?? "bar",
                    categories: slide.chartData?.categories ?? [],
                    series: slide.chartData?.series ?? [],
                    ...slide.chartData,
                    caption: (e.target as HTMLInputElement).value || undefined,
                  },
                })
              }
            />
          </label>
        </>
      )}

      {/* Key Points / Supporting Bullets */}
      {(slide.layout === "bullets" ||
        slide.layout === "split-figure" ||
        slide.layout === "chart" ||
        slide.layout === "equation" ||
        slide.layout === "summary" ||
        slide.layout === "metrics" ||
        slide.layout === "timeline") && (
        <label class="prism-field">
          <span class="prism-slides-field-lbl">{t("slides.bulletsLabel")}</span>
          <textarea
            class="prism-slides-textarea"
            rows={slide.layout === "metrics" || slide.layout === "timeline" ? 3 : 5}
            value={(slide.bullets ?? []).join("\n")}
            onInput={(e) =>
              onPatchSlide({
                bullets: (e.target as HTMLTextAreaElement).value
                  .split(/\r?\n/)
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
          />
        </label>
      )}

      {/* KPI Metrics Editor */}
      {slide.layout !== "title" && slide.layout !== "section" && (
        <div class="prism-field">
          <div class="prism-slides-section-head">
            <span class="prism-slides-field-lbl">{t("slides.metricsLabel")}</span>
            {(slide.metrics?.length ?? 0) < maxMetrics && (
              <button
                type="button"
                class="prism-preview-btn is-sm"
                onClick={() => {
                  const cur = slide.metrics ?? [];
                  onPatchSlide({
                    metrics: [...cur, { value: "+0.0%", label: "Metric", emphasis: "accent" }],
                  });
                }}
              >
                <PlusIcon size={11} />
                <span>{t("slides.addMetricBtn")}</span>
              </button>
            )}
          </div>
          {slide.metrics && slide.metrics.length > 0 && (
            <div class="prism-slides-metrics-editor">
              {slide.metrics.map((m, mIdx) => (
                <div key={mIdx} class="prism-slides-metric-edit-row">
                  <input
                    type="text"
                    class="prism-slides-input is-metric-val"
                    value={m.value}
                    placeholder={t("slides.metricValuePlaceholder")}
                    onInput={(e) => {
                      const next = [...(slide.metrics ?? [])];
                      next[mIdx] = { ...m, value: (e.target as HTMLInputElement).value };
                      onPatchSlide({ metrics: next });
                    }}
                  />
                  <input
                    type="text"
                    class="prism-slides-input is-metric-lbl"
                    value={m.label}
                    placeholder={t("slides.metricLabelPlaceholder")}
                    onInput={(e) => {
                      const next = [...(slide.metrics ?? [])];
                      next[mIdx] = { ...m, label: (e.target as HTMLInputElement).value };
                      onPatchSlide({ metrics: next });
                    }}
                  />
                  <button
                    type="button"
                    class="prism-slides-mini-icon is-danger"
                    title={t("common.delete")}
                    onClick={() => {
                      const next = (slide.metrics ?? []).filter((_, idx) => idx !== mIdx);
                      onPatchSlide({ metrics: next.length > 0 ? next : undefined });
                    }}
                  >
                    <TrashIcon size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bottom Takeaway Callout */}
      {slide.layout !== "title" && slide.layout !== "section" && (
        <label class="prism-field">
          <span class="prism-slides-field-lbl">{t("slides.takeawayInputLabel")}</span>
          <input
            type="text"
            class="prism-slides-input"
            value={slide.takeawayCallout ?? ""}
            onInput={(e) =>
              onPatchSlide({
                takeawayCallout: (e.target as HTMLInputElement).value || undefined,
              })
            }
          />
        </label>
      )}
    </div>
  );
}
