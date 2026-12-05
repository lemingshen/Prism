/**
 * Standalone Prism Slides Studio Home & Decks Hub:
 * - Left/Main Pane: Create New Presentation with In-Studio Zotero Paper Search/Picker (1–5 papers),
 *   Talk Format Presets, 6-Theme miniature 16:9 Visual Gallery, live-fetched Model & Reasoning
 *   Effort selector, Deep Agent / Fast Draft + "Review Storyboard Plan before building" toggle,
 *   and Interactive Storyboard Blueprint Editor (Gamma / Manus / Paper2Slides style).
 * - Right Pane: Searchable Saved Decks Library Gallery with Open, Duplicate & Delete.
 */

import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  resolveEffectiveSlideTheme,
  SLIDE_ACCENT_SWATCHES,
  SLIDE_AUDIENCE_TONES,
  SLIDE_LAYOUT_ORDER,
  SLIDE_PRESETS,
  SLIDE_THEME_ORDER,
  SLIDE_THEMES,
  SLIDE_VISUAL_DENSITIES,
} from "../../core/slideDesignSkill";
import type {
  PrismSlideDeck,
  ReasoningEffort,
  SlideAgentDepth,
  SlideAgentStepRecord,
  SlideAudienceTone,
  SlideBlueprintItem,
  SlideDeckHistorySummary,
  SlideDeckPlan,
  SlideDeckPreset,
  SlideFigureCandidate,
  SlideLayoutKind,
  SlidesModelRouteOption,
  SlideSourcePaperMeta,
  SlidesPrivacyBlocked,
  SlidesStudioProgressPhase,
  SlideThemeId,
  SlideVisualDensity,
} from "../../core/types";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CloseIcon,
  CopyIcon,
  FileTextIcon,
  PlusIcon,
  PresentationIcon,
  RefreshIcon,
  SearchIcon,
  SparklesIcon,
  TrashIcon,
  ZapIcon,
} from "../components/Icons";
import { PrismSelect } from "../components/PrismSelect";
import { useI18n } from "../i18nContext";
import {
  formatRelativeTime,
  getPresetShortBadge,
  LANGUAGE_OPTIONS,
  LAYOUT_META,
} from "./slideCanvasUtils";

export interface SlidesHomeHubProps {
  sourcePapers: SlideSourcePaperMeta[];
  onAddSourcePaper: (paper: SlideSourcePaperMeta) => void;
  onRemoveSourcePaper: (itemKey: string) => void;
  onRefreshZoteroSelection: () => void;
  paperSearchResults: SlideSourcePaperMeta[];
  paperSearching: boolean;
  onSearchPapers: (query: string) => void;
  preset: SlideDeckPreset;
  onPresetChange: (preset: SlideDeckPreset) => void;
  theme: SlideThemeId;
  onThemeChange: (theme: SlideThemeId) => void;
  customAccentHex?: string;
  onCustomAccentHexChange: (hex?: string) => void;
  audienceTone: SlideAudienceTone;
  onAudienceToneChange: (tone: SlideAudienceTone) => void;
  visualDensity: SlideVisualDensity;
  onVisualDensityChange: (density: SlideVisualDensity) => void;
  agentDepth: SlideAgentDepth;
  onAgentDepthChange: (depth: SlideAgentDepth) => void;
  planFirst: boolean;
  onPlanFirstChange: (val: boolean) => void;
  targetLanguage: string;
  onTargetLanguageChange: (lang: string) => void;
  customInstructions: string;
  onCustomInstructionsChange: (val: string) => void;
  availableModels: SlidesModelRouteOption[];
  selectedModelRoute: string;
  onSelectedModelRouteChange: (routeKey: string) => void;
  selectedEffort: ReasoningEffort | "auto";
  onSelectedEffortChange: (effort: ReasoningEffort | "auto") => void;
  generating: boolean;
  progressPhase: SlidesStudioProgressPhase | null;
  progressDetail: string;
  progressPercent: number;
  progressSteps: SlideAgentStepRecord[];
  liveReasoning: string;
  livePlanPreview: SlideDeckPlan | null;
  liveCritiquePreview: string;
  elapsedSec: number;
  generateError: string | null;
  privacyBlocked: SlidesPrivacyBlocked | null;
  pendingPlan: SlideDeckPlan | null;
  pendingPlanFigures: SlideFigureCandidate[];
  onUpdatePendingPlan: (plan: SlideDeckPlan) => void;
  onDiscardPendingPlan: () => void;
  onStartGenerate: (override?: { providerId: string; model: string }) => void;
  onBuildFromApprovedPlan: (override?: { providerId: string; model: string }) => void;
  onCancelGenerate: () => void;
  activeDeck: PrismSlideDeck | null;
  onBackToEditor: () => void;
  history: SlideDeckHistorySummary[];
  onOpenDeck: (deckId: string) => void;
  onDuplicateDeck: (deckId: string) => void;
  onDeleteDeck: (deckId: string) => void;
}

export function SlidesHomeHub(props: SlidesHomeHubProps): JSX.Element {
  const {
    sourcePapers,
    onAddSourcePaper,
    onRemoveSourcePaper,
    onRefreshZoteroSelection,
    paperSearchResults,
    paperSearching,
    onSearchPapers,
    preset,
    onPresetChange,
    theme,
    onThemeChange,
    customAccentHex,
    onCustomAccentHexChange,
    audienceTone,
    onAudienceToneChange,
    visualDensity,
    onVisualDensityChange,
    agentDepth,
    onAgentDepthChange,
    planFirst,
    onPlanFirstChange,
    targetLanguage,
    onTargetLanguageChange,
    customInstructions,
    onCustomInstructionsChange,
    availableModels,
    selectedModelRoute,
    onSelectedModelRouteChange,
    selectedEffort,
    onSelectedEffortChange,
    generating,
    progressPhase,
    progressDetail,
    progressPercent,
    progressSteps,
    liveReasoning,
    livePlanPreview,
    liveCritiquePreview,
    elapsedSec,
    generateError,
    privacyBlocked,
    pendingPlan,
    pendingPlanFigures,
    onUpdatePendingPlan,
    onDiscardPendingPlan,
    onStartGenerate,
    onBuildFromApprovedPlan,
    onCancelGenerate,
    activeDeck,
    onBackToEditor,
    history,
    onOpenDeck,
    onDuplicateDeck,
    onDeleteDeck,
  } = props;
  const { t } = useI18n();

  const [paperPickerOpen, setPaperPickerOpen] = useState(false);
  const [paperQuery, setPaperQuery] = useState("");
  const [deckSearch, setDeckSearch] = useState("");
  const [reasoningExpanded, setReasoningExpanded] = useState(true);
  const searchDebounceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!paperPickerOpen) return;
    if (searchDebounceRef.current) window.clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = window.setTimeout(() => {
      onSearchPapers(paperQuery);
    }, 180);
    return () => {
      if (searchDebounceRef.current) window.clearTimeout(searchDebounceRef.current);
    };
  }, [paperPickerOpen, paperQuery, onSearchPapers]);

  const selectedKeys = new Set(sourcePapers.map((p) => p.itemKey));
  const filteredHistory = deckSearch.trim()
    ? history.filter((h) => h.title.toLowerCase().includes(deckSearch.trim().toLowerCase()))
    : history;

  const progressPhaseLabel = (phase: SlidesStudioProgressPhase | null): string => {
    switch (phase) {
      case "extracting":
        return t("slides.progressExtracting");
      case "cropping":
        return t("slides.progressCropping");
      case "planning":
        return t("slides.progressPlanning");
      case "critiquing":
        return t("slides.progressCritiquing");
      case "refining":
        return t("slides.progressRefining");
      case "auditing":
        return t("slides.progressAuditing");
      default:
        return t("slides.progressDesigning");
    }
  };

  const updateBlueprintAt = (idx: number, patch: Partial<SlideBlueprintItem>) => {
    if (!pendingPlan) return;
    const next = pendingPlan.slideBlueprints.map((bp, i) =>
      i === idx ? { ...bp, ...patch } : bp,
    );
    onUpdatePendingPlan({ ...pendingPlan, slideBlueprints: next });
  };

  const moveBlueprint = (idx: number, delta: -1 | 1) => {
    if (!pendingPlan) return;
    const target = idx + delta;
    if (target < 0 || target >= pendingPlan.slideBlueprints.length) return;
    const next = [...pendingPlan.slideBlueprints];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved!);
    onUpdatePendingPlan({
      ...pendingPlan,
      slideBlueprints: next.map((bp, i) => ({ ...bp, slideNumber: i + 1 })),
    });
  };

  const deleteBlueprint = (idx: number) => {
    if (!pendingPlan || pendingPlan.slideBlueprints.length <= 2) return;
    const next = pendingPlan.slideBlueprints
      .filter((_, i) => i !== idx)
      .map((bp, i) => ({ ...bp, slideNumber: i + 1 }));
    onUpdatePendingPlan({ ...pendingPlan, slideBlueprints: next });
  };

  const addBlueprint = () => {
    if (!pendingPlan) return;
    const nextNum = pendingPlan.slideBlueprints.length + 1;
    onUpdatePendingPlan({
      ...pendingPlan,
      slideBlueprints: [
        ...pendingPlan.slideBlueprints,
        {
          slideNumber: nextNum,
          eyebrow: `${String(nextNum).padStart(2, "0")} · ANALYSIS`,
          layout: "two-column",
          assertionGoal: "New declarative assertion slide takeaway",
        },
      ],
    });
  };

  const modelSelectOptions = [
    { value: "__default__", label: t("slides.modelAutoDefault") },
    ...availableModels.map((m) => ({
      value: m.routeKey,
      label: `${m.providerName} · ${m.model}${m.isLocal ? " (Local)" : ""}`,
    })),
  ];

  const effortOptions = [
    { value: "auto", label: t("slides.effortAuto") },
    { value: "max", label: "Max" },
    { value: "high", label: "High" },
    { value: "medium", label: "Medium" },
    { value: "low", label: "Low" },
  ];

  return (
    <div class="prism-slides-hub-wrap">
      <div class="prism-slides-hub-grid">
        {/* ── Left / Main Pane: Create New Presentation OR Review Interactive Storyboard Blueprint ── */}
        <div class="prism-slides-launcher-card">
          {pendingPlan && !generating ? (
            /* Interactive Plan-First Storyboard Review Editor */
            <div class="prism-slides-plan-review">
              <div class="prism-slides-launcher-head">
                <div class="prism-slides-launcher-badge">
                  <SparklesIcon size={13} />
                  <span>{t("slides.planReviewBadge")}</span>
                </div>
                <h1 class="prism-slides-launcher-title">{t("slides.planReviewTitle")}</h1>
                <p class="prism-slides-launcher-sub">{t("slides.planReviewSubtitle")}</p>
              </div>

              <label class="prism-field">
                <span class="prism-slides-section-lbl">{t("slides.agentThesisLabel")}</span>
                <textarea
                  class="prism-slides-textarea"
                  rows={2}
                  value={pendingPlan.thesis}
                  onInput={(e) =>
                    onUpdatePendingPlan({
                      ...pendingPlan,
                      thesis: (e.target as HTMLTextAreaElement).value,
                    })
                  }
                />
              </label>

              {pendingPlan.audienceHook && (
                <label class="prism-field">
                  <span class="prism-slides-section-lbl">{t("slides.agentHookLabel")}</span>
                  <input
                    type="text"
                    class="prism-slides-input"
                    value={pendingPlan.audienceHook}
                    onInput={(e) =>
                      onUpdatePendingPlan({
                        ...pendingPlan,
                        audienceHook: (e.target as HTMLInputElement).value,
                      })
                    }
                  />
                </label>
              )}

              <div class="prism-slides-launcher-section">
                <div class="prism-slides-section-head">
                  <span class="prism-slides-section-lbl">
                    {t("slides.planSlidesHeading", { count: pendingPlan.slideBlueprints.length })}
                  </span>
                  <button
                    type="button"
                    class="prism-preview-btn is-sm"
                    onClick={addBlueprint}
                  >
                    <PlusIcon size={11} />
                    <span>{t("slides.addSlideBtn")}</span>
                  </button>
                </div>

                <div class="prism-slides-plan-cards">
                  {pendingPlan.slideBlueprints.map((bp, idx) => (
                    <div key={`${bp.slideNumber}-${idx}`} class="prism-slides-plan-card">
                      <div class="prism-slides-plan-card-top">
                        <span class="prism-slides-trace-bp-num">{idx + 1}</span>
                        <div class="prism-slides-plan-layout-select">
                          <PrismSelect
                            value={bp.layout}
                            options={SLIDE_LAYOUT_ORDER.map((l) => ({
                              value: l,
                              label: LAYOUT_META[l].label,
                            }))}
                            onChange={(val) =>
                              updateBlueprintAt(idx, { layout: val as SlideLayoutKind })
                            }
                          />
                        </div>
                        {pendingPlanFigures.length > 0 && (
                          <div class="prism-slides-plan-fig-select">
                            <PrismSelect
                              value={bp.figureRefId ?? "__none__"}
                              options={[
                                { value: "__none__", label: t("slides.planNoFigure") },
                                ...pendingPlanFigures.map((f) => ({
                                  value: f.id,
                                  label: `${f.label} (p.${f.pageNumber})`,
                                })),
                              ]}
                              onChange={(val) =>
                                updateBlueprintAt(idx, {
                                  figureRefId: val === "__none__" ? undefined : val,
                                  layout:
                                    val !== "__none__" &&
                                    bp.layout !== "split-figure" &&
                                    bp.layout !== "figure-full"
                                      ? "split-figure"
                                      : bp.layout,
                                })
                              }
                            />
                          </div>
                        )}
                        <div class="prism-slides-plan-card-arrows">
                          <button
                            type="button"
                            class="prism-slides-mini-icon"
                            disabled={idx === 0}
                            onClick={() => moveBlueprint(idx, -1)}
                          >
                            <ChevronUpIcon size={11} />
                          </button>
                          <button
                            type="button"
                            class="prism-slides-mini-icon"
                            disabled={idx === pendingPlan.slideBlueprints.length - 1}
                            onClick={() => moveBlueprint(idx, 1)}
                          >
                            <ChevronDownIcon size={11} />
                          </button>
                          <button
                            type="button"
                            class="prism-slides-mini-icon is-danger"
                            disabled={pendingPlan.slideBlueprints.length <= 2}
                            onClick={() => deleteBlueprint(idx)}
                          >
                            <TrashIcon size={11} />
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        class="prism-slides-input"
                        value={bp.assertionGoal}
                        placeholder="Declarative assertion goal for this slide…"
                        onInput={(e) =>
                          updateBlueprintAt(idx, {
                            assertionGoal: (e.target as HTMLInputElement).value,
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>

              {generateError && <div class="prism-slides-error-box">{generateError}</div>}

              <div class="prism-slides-launcher-footer">
                <button
                  type="button"
                  class="prism-preview-btn"
                  onClick={onDiscardPendingPlan}
                >
                  {t("slides.planBackToSetupBtn")}
                </button>
                <button
                  type="button"
                  class="prism-preview-btn is-primary prism-slides-gen-btn"
                  onClick={() => onBuildFromApprovedPlan()}
                >
                  <SparklesIcon size={14} />
                  <span>{t("slides.buildFromPlanBtn")}</span>
                </button>
              </div>
            </div>
          ) : (
            /* Main Presentation Creation Studio */
            <>
              <div class="prism-slides-launcher-head">
                <div class="prism-slides-launcher-badge">
                  <SparklesIcon size={13} />
                  <span>{t("slides.sotaSkillBadge")}</span>
                </div>
                <h1 class="prism-slides-launcher-title">{t("slides.launcherTitle")}</h1>
                <p class="prism-slides-launcher-sub">{t("slides.launcherSubtitle")}</p>
              </div>

              {/* In-Studio Zotero Library Paper Picker (1–5 papers) */}
              <div class="prism-slides-launcher-section">
                <div class="prism-slides-section-head">
                  <span class="prism-slides-section-lbl">
                    {t("slides.sourcePapersLabel", { count: sourcePapers.length })}
                  </span>
                  <div class="prism-slides-paper-head-btns">
                    <button
                      type="button"
                      class={`prism-preview-btn is-sm${paperPickerOpen ? " is-primary" : ""}`}
                      disabled={sourcePapers.length >= 5 && !paperPickerOpen}
                      onClick={() => setPaperPickerOpen((v) => !v)}
                    >
                      <SearchIcon size={11} />
                      <span>{t("slides.pickPapersBtn")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-preview-btn is-sm"
                      onClick={onRefreshZoteroSelection}
                      title={t("slides.refreshPapersBtn")}
                    >
                      <RefreshIcon size={11} />
                      <span>{t("slides.refreshPapersBtn")}</span>
                    </button>
                  </div>
                </div>

                {paperPickerOpen && (
                  <div class="prism-slides-paper-picker-box">
                    <div class="prism-slides-paper-search-row">
                      <SearchIcon size={13} />
                      <input
                        type="text"
                        class="prism-slides-paper-search-input"
                        value={paperQuery}
                        autoFocus
                        placeholder={t("slides.searchLibraryPlaceholder")}
                        onInput={(e) => setPaperQuery((e.target as HTMLInputElement).value)}
                      />
                      <button
                        type="button"
                        class="prism-slides-mini-icon"
                        onClick={() => setPaperPickerOpen(false)}
                      >
                        <CloseIcon size={12} />
                      </button>
                    </div>
                    <div class="prism-slides-paper-search-list">
                      {paperSearching ? (
                        <div class="prism-slides-empty-hint">{t("slides.searchingLibrary")}</div>
                      ) : paperSearchResults.length === 0 ? (
                        <div class="prism-slides-empty-hint">{t("slides.noLibraryMatches")}</div>
                      ) : (
                        paperSearchResults.map((p) => {
                          const alreadyAdded = selectedKeys.has(p.itemKey);
                          const atMax = sourcePapers.length >= 5 && !alreadyAdded;
                          return (
                            <button
                              key={p.itemKey}
                              type="button"
                              class={`prism-slides-paper-result-row${alreadyAdded ? " is-selected" : ""}`}
                              disabled={atMax}
                              onClick={() => {
                                if (alreadyAdded) onRemoveSourcePaper(p.itemKey);
                                else onAddSourcePaper(p);
                              }}
                            >
                              <FileTextIcon size={13} />
                              <div class="prism-slides-paper-result-info">
                                <div class="prism-slides-paper-result-title">{p.title}</div>
                                <div class="prism-slides-paper-result-meta">
                                  {[p.authorsSummary, p.year, p.attachmentKey ? "PDF" : ""]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </div>
                              </div>
                              <span class="prism-slides-paper-result-action">
                                {alreadyAdded ? <CheckIcon size={12} /> : <PlusIcon size={12} />}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {sourcePapers.length === 0 ? (
                  <div class="prism-slides-empty-warn">{t("slides.noPapersSelected")}</div>
                ) : (
                  <div class="prism-slides-paper-chips">
                    {sourcePapers.map((p) => (
                      <div key={p.itemKey} class="prism-slides-paper-chip" title={p.title}>
                        <FileTextIcon size={12} />
                        <span class="prism-slides-paper-chip-title">{p.title}</span>
                        {p.year && <span class="prism-slides-paper-chip-year">{p.year}</span>}
                        <button
                          type="button"
                          class="prism-slides-paper-chip-rm"
                          title={t("common.delete")}
                          onClick={() => onRemoveSourcePaper(p.itemKey)}
                        >
                          <CloseIcon size={10} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Talk Format Preset */}
              <div class="prism-slides-launcher-section">
                <span class="prism-slides-section-lbl">{t("slides.presetLabel")}</span>
                <div class="prism-slides-preset-grid">
                  {(Object.keys(SLIDE_PRESETS) as SlideDeckPreset[]).map((pid) => {
                    const spec = SLIDE_PRESETS[pid];
                    return (
                      <button
                        key={pid}
                        type="button"
                        class={`prism-slides-preset-card${preset === pid ? " is-active" : ""}`}
                        onClick={() => onPresetChange(pid)}
                      >
                        <div class="prism-slides-preset-name">{spec.name}</div>
                        <div class="prism-slides-preset-meta">{spec.durationLabel}</div>
                        <div class="prism-slides-preset-desc">{spec.pacingGuidance}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 6-Theme Visual 16:9 Gallery + Custom Brand Accent Swatches */}
              <div class="prism-slides-launcher-section">
                <div class="prism-slides-section-head">
                  <span class="prism-slides-section-lbl">{t("slides.themeLabel")}</span>
                  <div class="prism-slides-accent-row" role="radiogroup" aria-label={t("slides.customAccentLabel")}>
                    {SLIDE_ACCENT_SWATCHES.map((sw) => {
                      const active = (customAccentHex ?? null) === sw.hex;
                      return (
                        <button
                          key={sw.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          class={`prism-slides-accent-dot${active ? " is-active" : ""}${sw.hex === null ? " is-default" : ""}`}
                          title={sw.name}
                          style={sw.hex ? { background: `#${sw.hex}` } : undefined}
                          onClick={() => onCustomAccentHexChange(sw.hex ?? undefined)}
                        />
                      );
                    })}
                  </div>
                </div>
                <div class="prism-slides-theme-grid is-six">
                  {SLIDE_THEME_ORDER.map((tid) => {
                    const spec = resolveEffectiveSlideTheme(tid, customAccentHex);
                    return (
                      <button
                        key={tid}
                        type="button"
                        class={`prism-slides-theme-card${theme === tid ? " is-active" : ""}`}
                        onClick={() => onThemeChange(tid)}
                      >
                        <div
                          class="prism-slides-theme-mini-slide"
                          style={{
                            background: `#${spec.canvasHex}`,
                            borderColor: `#${spec.borderHex}`,
                          }}
                        >
                          <div
                            class="prism-slides-theme-mini-bar"
                            style={{ background: `#${spec.accentHex}` }}
                          />
                          <div class="prism-slides-theme-mini-body">
                            <div
                              class="prism-slides-theme-mini-hero"
                              style={{ background: `#${spec.heroCanvasHex}` }}
                            >
                              <span style={{ background: `#${spec.heroInkHex}` }} />
                              <span
                                class="is-short"
                                style={{ background: `#${spec.accentHex}` }}
                              />
                            </div>
                            <div class="prism-slides-theme-mini-lines">
                              <span style={{ background: `#${spec.inkHex}` }} />
                              <span
                                class="is-med"
                                style={{ background: `#${spec.mutedHex}` }}
                              />
                              <span
                                class="is-pill"
                                style={{ background: `#${spec.highlightHex}` }}
                              />
                            </div>
                          </div>
                        </div>
                        <div class="prism-slides-theme-name">{spec.name}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Audience Tone & Visual Density Calibration Row */}
              <div class="prism-slides-launcher-row">
                <div class="prism-slides-launcher-section is-grow">
                  <span class="prism-slides-section-lbl">{t("slides.audienceToneLabel")}</span>
                  <div class="prism-field">
                    <PrismSelect
                      value={audienceTone}
                      options={(Object.keys(SLIDE_AUDIENCE_TONES) as SlideAudienceTone[]).map(
                        (tid) => ({
                          value: tid,
                          label: SLIDE_AUDIENCE_TONES[tid].name,
                        }),
                      )}
                      onChange={(val) => onAudienceToneChange(val as SlideAudienceTone)}
                    />
                  </div>
                </div>
                <div class="prism-slides-launcher-section is-grow">
                  <span class="prism-slides-section-lbl">{t("slides.visualDensityLabel")}</span>
                  <div class="prism-field">
                    <PrismSelect
                      value={visualDensity}
                      options={(Object.keys(SLIDE_VISUAL_DENSITIES) as SlideVisualDensity[]).map(
                        (did) => ({
                          value: did,
                          label: SLIDE_VISUAL_DENSITIES[did].name,
                        }),
                      )}
                      onChange={(val) => onVisualDensityChange(val as SlideVisualDensity)}
                    />
                  </div>
                </div>
              </div>

              {/* Model, Reasoning Effort & Deck Language Row */}
              <div class="prism-slides-launcher-row">
                <div class="prism-slides-launcher-section is-grow">
                  <span class="prism-slides-section-lbl">{t("slides.studioModelLabel")}</span>
                  <div class="prism-field">
                    <PrismSelect
                      value={selectedModelRoute}
                      options={modelSelectOptions}
                      onChange={onSelectedModelRouteChange}
                    />
                  </div>
                </div>
                <div class="prism-slides-launcher-section is-effort">
                  <span class="prism-slides-section-lbl">{t("slides.studioEffortLabel")}</span>
                  <div class="prism-field">
                    <PrismSelect
                      value={selectedEffort}
                      options={effortOptions}
                      onChange={(val) =>
                        onSelectedEffortChange(val as ReasoningEffort | "auto")
                      }
                    />
                  </div>
                </div>
                <div class="prism-slides-launcher-section is-lang">
                  <span class="prism-slides-section-lbl">{t("slides.languageLabel")}</span>
                  <div class="prism-field">
                    <PrismSelect
                      value={targetLanguage}
                      options={LANGUAGE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                      onChange={onTargetLanguageChange}
                    />
                  </div>
                </div>
              </div>

              {/* Agent Workflow Depth & Plan-First Approval Toggle */}
              <div class="prism-slides-launcher-section">
                <span class="prism-slides-section-lbl">{t("slides.agentDepthLabel")}</span>
                <div class="prism-slides-depth-grid">
                  <button
                    type="button"
                    class={`prism-slides-depth-card${agentDepth === "deep" ? " is-active" : ""}`}
                    onClick={() => onAgentDepthChange("deep")}
                  >
                    <div class="prism-slides-depth-head">
                      <SparklesIcon size={13} />
                      <span class="prism-slides-depth-name">
                        {t("slides.agentDepthDeepTitle")}
                      </span>
                      <span class="prism-slides-depth-badge">
                        {t("slides.agentDepthDeepBadge")}
                      </span>
                    </div>
                    <div class="prism-slides-depth-desc">{t("slides.agentDepthDeepDesc")}</div>
                  </button>
                  <button
                    type="button"
                    class={`prism-slides-depth-card${agentDepth === "fast" ? " is-active" : ""}`}
                    onClick={() => onAgentDepthChange("fast")}
                  >
                    <div class="prism-slides-depth-head">
                      <ZapIcon size={13} />
                      <span class="prism-slides-depth-name">
                        {t("slides.agentDepthFastTitle")}
                      </span>
                    </div>
                    <div class="prism-slides-depth-desc">{t("slides.agentDepthFastDesc")}</div>
                  </button>
                </div>

                <label class="prism-slides-plan-toggle">
                  <input
                    type="checkbox"
                    checked={planFirst}
                    onChange={(e) =>
                      onPlanFirstChange((e.target as HTMLInputElement).checked)
                    }
                  />
                  <span>
                    <strong>{t("slides.planFirstToggleLabel")}</strong> —{" "}
                    {t("slides.planFirstToggleDesc")}
                  </span>
                </label>
              </div>

              {/* Custom Focus Instructions */}
              <div class="prism-slides-launcher-section">
                <span class="prism-slides-section-lbl">{t("slides.customFocusLabel")}</span>
                <textarea
                  class="prism-slides-textarea"
                  rows={2}
                  value={customInstructions}
                  placeholder={t("slides.customFocusPlaceholder")}
                  onInput={(e) =>
                    onCustomInstructionsChange((e.target as HTMLTextAreaElement).value)
                  }
                />
              </div>

              {/* Privacy Guardrail Block */}
              {privacyBlocked && (
                <div class="prism-slides-error-box">
                  <strong>{t("slides.privacyBlockedTitle")}</strong>
                  <div style={{ marginTop: "4px" }}>
                    {t("slides.privacyBlockedDesc", {
                      provider: `${privacyBlocked.providerName} (${privacyBlocked.model})`,
                    })}
                  </div>
                  {privacyBlocked.localProviders.length > 0 && (
                    <div style={{ marginTop: "8px", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      {privacyBlocked.localProviders.map((lp) => (
                        <button
                          key={lp.id}
                          type="button"
                          class="prism-preview-btn is-sm is-primary"
                          onClick={() =>
                            onStartGenerate({ providerId: lp.id, model: lp.model })
                          }
                        >
                          {t("slides.retryLocalBtn", { provider: `${lp.name} (${lp.model})` })}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {generateError && !privacyBlocked && (
                <div class="prism-slides-error-box">{generateError}</div>
              )}

              {/* Live Agent Execution Timeline */}
              {generating && (
                <div class="prism-slides-progress-box is-agentic">
                  <div class="prism-slides-progress-head">
                    <span class="prism-slides-progress-phase-title">
                      <SparklesIcon size={13} />
                      <span>{progressPhaseLabel(progressPhase)}</span>
                    </span>
                    <span class="prism-slides-progress-timer">{elapsedSec}s</span>
                    <button
                      type="button"
                      class="prism-preview-btn is-sm"
                      onClick={onCancelGenerate}
                    >
                      {t("common.cancel")}
                    </button>
                  </div>
                  <div class="prism-extraction-progress-track">
                    <div
                      class="prism-extraction-progress-fill"
                      style={{ width: `${Math.max(8, progressPercent)}%` }}
                    />
                  </div>
                  {progressSteps.length > 0 ? (
                    <ol class="prism-slides-agent-steps">
                      {progressSteps.map((st) => (
                        <li key={st.phase} class={`prism-slides-agent-step is-${st.status}`}>
                          <span class="prism-slides-agent-step-icon" aria-hidden="true">
                            {st.status === "done" ? (
                              <CheckIcon size={11} />
                            ) : st.status === "active" ? (
                              <span class="prism-slides-step-pulse" />
                            ) : (
                              <span class="prism-slides-step-dot" />
                            )}
                          </span>
                          <span class="prism-slides-agent-step-label">{st.label}</span>
                          {st.detail && (
                            <span class="prism-slides-agent-step-detail">{st.detail}</span>
                          )}
                          {st.durationMs !== undefined && (
                            <span class="prism-slides-agent-step-dur">
                              {(st.durationMs / 1000).toFixed(1)}s
                            </span>
                          )}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    progressDetail && (
                      <div class="prism-slides-progress-detail">{progressDetail}</div>
                    )
                  )}

                  {livePlanPreview && (
                    <div class="prism-slides-live-plan">
                      <div class="prism-slides-live-plan-lbl">
                        {t("slides.agentStoryboardLabel")}
                      </div>
                      <div class="prism-slides-live-plan-thesis">{livePlanPreview.thesis}</div>
                      {livePlanPreview.slideBlueprints.length > 0 && (
                        <div class="prism-slides-live-plan-chips">
                          {livePlanPreview.slideBlueprints.slice(0, 8).map((bp) => (
                            <span key={bp.slideNumber} class="prism-slides-live-plan-chip">
                              {bp.slideNumber}. {bp.layout}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {liveCritiquePreview && (
                    <div class="prism-slides-live-critique">
                      <div class="prism-slides-live-plan-lbl">
                        {t("slides.agentCritiqueLabel")}
                      </div>
                      <div>{liveCritiquePreview}</div>
                    </div>
                  )}

                  {liveReasoning && (
                    <div class="prism-slides-live-reasoning">
                      <button
                        type="button"
                        class="prism-slides-live-reasoning-toggle"
                        onClick={() => setReasoningExpanded((v) => !v)}
                      >
                        {reasoningExpanded ? (
                          <ChevronDownIcon size={12} />
                        ) : (
                          <ChevronRightIcon size={12} />
                        )}
                        <span>{t("slides.agentReasoningLabel")}</span>
                      </button>
                      {reasoningExpanded && (
                        <div class="prism-slides-live-reasoning-body">
                          {liveReasoning.slice(-900)}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div class="prism-slides-launcher-footer">
                {activeDeck && !generating && (
                  <button
                    type="button"
                    class="prism-preview-btn"
                    onClick={onBackToEditor}
                  >
                    {t("slides.backToEditorBtn")}
                  </button>
                )}
                <button
                  type="button"
                  class="prism-preview-btn is-primary prism-slides-gen-btn"
                  disabled={generating || sourcePapers.length === 0}
                  onClick={() => onStartGenerate()}
                >
                  <SparklesIcon size={14} />
                  <span>
                    {planFirst ? t("slides.planStoryboardBtn") : t("slides.generateBtn")}
                  </span>
                </button>
              </div>
            </>
          )}
        </div>

        {/* ── Right Pane: Searchable Saved Decks Library Gallery ── */}
        <aside class="prism-slides-hub-library">
          <div class="prism-slides-hub-lib-head">
            <div class="prism-slides-hub-lib-title">
              <PresentationIcon size={14} />
              <span>{t("slides.savedDecksTitle")}</span>
              <span class="prism-slides-hub-lib-count">{history.length}</span>
            </div>
            {history.length > 0 && (
              <div class="prism-slides-hub-lib-search">
                <SearchIcon size={12} />
                <input
                  type="text"
                  value={deckSearch}
                  placeholder={t("slides.searchDecksPlaceholder")}
                  onInput={(e) => setDeckSearch((e.target as HTMLInputElement).value)}
                />
              </div>
            )}
          </div>

          <div class="prism-slides-hub-lib-list">
            {filteredHistory.length === 0 ? (
              <div class="prism-slides-hub-lib-empty">
                <PresentationIcon size={24} />
                <p>{t("slides.noHistoryYet")}</p>
              </div>
            ) : (
              filteredHistory.map((item) => {
                const tSpec = SLIDE_THEMES[item.theme] ?? SLIDE_THEMES["academic-clean"];
                const isOpen = activeDeck?.id === item.id;
                return (
                  <div
                    key={item.id}
                    class={`prism-slides-deck-card${isOpen ? " is-active" : ""}`}
                    onClick={() => onOpenDeck(item.id)}
                  >
                    <div
                      class="prism-slides-deck-card-banner"
                      style={{
                        background: `linear-gradient(135deg, #${tSpec.heroCanvasHex} 0%, #${tSpec.accentHex} 100%)`,
                      }}
                    >
                      <span class="prism-slides-deck-card-preset">
                        {getPresetShortBadge(item.preset)}
                      </span>
                      <span class="prism-slides-deck-card-theme">{tSpec.name}</span>
                    </div>
                    <div class="prism-slides-deck-card-body">
                      <div class="prism-slides-deck-card-title" title={item.title}>
                        {item.title}
                      </div>
                      <div class="prism-slides-deck-card-meta">
                        <span>
                          {item.slideCount} slides · {item.figureCount} figs
                        </span>
                        <span>{formatRelativeTime(item.updatedAt)}</span>
                      </div>
                    </div>
                    <div
                      class="prism-slides-deck-card-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        class="prism-slides-mini-icon"
                        title={t("slides.duplicateDeckBtn")}
                        onClick={() => onDuplicateDeck(item.id)}
                      >
                        <CopyIcon size={12} />
                      </button>
                      <button
                        type="button"
                        class="prism-slides-mini-icon is-danger"
                        title={t("common.delete")}
                        onClick={() => onDeleteDeck(item.id)}
                      >
                        <TrashIcon size={12} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
