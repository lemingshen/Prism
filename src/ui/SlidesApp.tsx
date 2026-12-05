/**
 * Prism Slides Studio — Flagship Standalone Presentation Component (Epic 25).
 *
 * Modular Architecture:
 * - `SlidesHomeHub`: Standalone 2-pane creation studio + In-Studio Zotero Paper Search/Picker +
 *   Interactive Plan-First Storyboard Blueprint review + Searchable Saved Decks Library
 * - `SlideCanvas`: Locked 16:9 renderer for 11 academic layouts & 6 publication themes with
 *   direct-on-canvas inline editing & clickable `[p. N]` PDF jump citations
 * - `SlidesGridSorter`: Light-Table Grid Sorter with drag-and-drop slide reordering
 * - `SlidesInspectorPanel`: Visual Layout Wireframe Picker + structured editors + PPTEval alerts
 * - `SlidesAgentPanel`: Embedded Deck Studio Agent with quick-action chips & per-turn Undo
 * - `SlidesFiguresPanel`: Extracted figure gallery + multi-signal PDF figure auto-detector
 * - `SlidesPresenterView`: Keynote-grade Presenter Mode with rehearsal timer & next-slide preview
 * - `SlidesTraceModal`: PPTEval scorecard, actionable diagnostics & full agent trace
 */

import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type ResolvedUiLocale,
} from "../core/i18n";
import {
  computeSlideQualityReport,
  resolveEffectiveSlideTheme,
  SLIDE_ACCENT_SWATCHES,
  SLIDE_PRESETS,
  SLIDE_THEME_ORDER,
} from "../core/slideDesignSkill";
import {
  BRIDGE_CHANNEL,
  type ApprovalProposal,
  type CitationAnchor,
  type HostToUiMessage,
  type PrismSlideDeck,
  type ReasoningEffort,
  type SlideAgentChatMessage,
  type SlideAgentDepth,
  type SlideAgentStepRecord,
  type SlideAgentToolActivity,
  type SlideAudienceTone,
  type SlideCropBox,
  type SlideDeckHistorySummary,
  type SlideDeckPlan,
  type SlideDeckPreset,
  type SlideExportFormat,
  type SlideFigureCandidate,
  type SlideItem,
  type SlideLayoutKind,
  type SlideQualityIssue,
  type SlidesModelRouteOption,
  type SlideSourcePaperMeta,
  type SlidesPrivacyBlocked,
  type SlidesStudioInitContext,
  type SlidesStudioProgressPhase,
  type SlideThemeId,
  type SlideVisualDensity,
  type ThemeSnapshot,
  type UiToHostMessage,
  type UiLocalePreference,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { ApprovalCard } from "./components/ApprovalCard";
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  ImageIcon,
  MessageSquareIcon,
  NoteIcon,
  PlusIcon,
  PresentationIcon,
  SparklesIcon,
  TrashIcon,
  UndoIcon,
} from "./components/Icons";
import { I18nProvider, useI18n } from "./i18nContext";
import { SlideCanvas } from "./slides/SlideCanvas";
import { SlidesAgentPanel } from "./slides/SlidesAgentPanel";
import { SlidesFiguresPanel } from "./slides/SlidesFiguresPanel";
import { SlidesGridSorter } from "./slides/SlidesGridSorter";
import { SlidesHomeHub } from "./slides/SlidesHomeHub";
import { SlidesInspectorPanel } from "./slides/SlidesInspectorPanel";
import { SlidesPresenterView } from "./slides/SlidesPresenterView";
import { SlidesTraceModal } from "./slides/SlidesTraceModal";
import {
  countNotesWords,
  getSlideSpeakingBadge,
  LAYOUT_META,
} from "./slides/slideCanvasUtils";

const MAX_UNDO_HISTORY = 40;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type SlidesBridgePayload = DistributiveOmit<UiToHostMessage, "channel" | "sourceKind" | "token">;

interface SlidesHostBridge {
  post: (msg: SlidesBridgePayload) => void;
  subscribe: (listener: (msg: HostToUiMessage) => void) => () => void;
}

function extractHostFromArgs(win: Window | null | undefined): Window | null {
  try {
    const args = (win as (Window & { arguments?: unknown[] }) | null | undefined)?.arguments;
    const first = args?.[0] as Window | null | undefined;
    if (first && !first.closed && first !== window && typeof first.postMessage === "function") {
      return first;
    }
  } catch {
    // Ignore cross-compartment access failures
  }
  return null;
}

function getHostWindow(): Window | null {
  const parentWin = window.parent && window.parent !== window ? window.parent : null;
  const fromParentArgs = extractHostFromArgs(parentWin);
  if (fromParentArgs) return fromParentArgs;
  try {
    const parentOpener = parentWin?.opener as Window | null | undefined;
    if (
      parentOpener &&
      !parentOpener.closed &&
      parentOpener !== window &&
      parentOpener !== parentWin
    ) {
      return parentOpener;
    }
  } catch {
    // Ignore
  }
  const opener = window.opener as Window | null | undefined;
  if (opener && !opener.closed && opener !== window) return opener;
  const fromOwnArgs = extractHostFromArgs(window);
  if (fromOwnArgs) return fromOwnArgs;
  return parentWin;
}

function createSlidesBridge(): SlidesHostBridge {
  const token = new URLSearchParams(window.location.search).get("token") ?? undefined;
  return {
    post(payload: SlidesBridgePayload) {
      try {
        const target = getHostWindow();
        if (target) {
          target.postMessage(
            {
              ...payload,
              channel: BRIDGE_CHANNEL,
              sourceKind: "slides",
              token,
            },
            "*",
          );
        }
      } catch {
        // Ignore detached window post failures
      }
    },
    subscribe(listener: (msg: HostToUiMessage) => void) {
      const onMessage = (ev: MessageEvent) => {
        const data = ev.data as HostToUiMessage | null | undefined;
        if (!data || data.channel !== BRIDGE_CHANNEL) return;
        listener(data);
      };
      window.addEventListener("message", onMessage);
      return () => window.removeEventListener("message", onMessage);
    },
  };
}

function applyThemeSnapshot(theme: ThemeSnapshot): void {
  const root = document.documentElement;
  root.dataset.theme = theme.colorScheme;
  root.dataset.colorScheme = theme.colorScheme;
  root.style.colorScheme = theme.colorScheme;
  for (const [k, v] of Object.entries(theme.vars)) {
    root.style.setProperty(k, v);
  }
}

function applyFontVars(fontSize: number, uiFontSize?: number): void {
  const root = document.documentElement;
  root.style.setProperty("--prism-font-size", `${Math.max(11, Math.min(20, fontSize))}px`);
  const effectiveUi =
    typeof uiFontSize === "number" && Number.isFinite(uiFontSize)
      ? Math.max(10, Math.min(18, uiFontSize))
      : 13;
  root.style.setProperty("--prism-ui-scale", (effectiveUi / 13).toFixed(4));
}

function SlidesStudioInner({
  bridge,
}: {
  bridge: SlidesHostBridge;
}): JSX.Element {
  const { t } = useI18n();

  // ── Studio Context & Launcher State ──
  const [libraryID, setLibraryID] = useState<number | undefined>(undefined);
  const [sourcePapers, setSourcePapers] = useState<SlideSourcePaperMeta[]>([]);
  const [paperSearchResults, setPaperSearchResults] = useState<SlideSourcePaperMeta[]>([]);
  const [paperSearching, setPaperSearching] = useState(false);
  const [seedContextSummary, setSeedContextSummary] = useState<string | undefined>(undefined);
  const [history, setHistory] = useState<SlideDeckHistorySummary[]>([]);
  const [availableModels, setAvailableModels] = useState<SlidesModelRouteOption[]>([]);
  const [selectedModelRoute, setSelectedModelRoute] = useState<string>("__default__");
  const [selectedEffort, setSelectedEffort] = useState<ReasoningEffort | "auto">("auto");

  const [preset, setPreset] = useState<SlideDeckPreset>("conference-talk-15m");
  const [theme, setTheme] = useState<SlideThemeId>("academic-clean");
  const [customAccentHex, setCustomAccentHex] = useState<string | undefined>(undefined);
  const [audienceTone, setAudienceTone] = useState<SlideAudienceTone>("technical-experts");
  const [visualDensity, setVisualDensity] = useState<SlideVisualDensity>("balanced");
  const [agentDepth, setAgentDepth] = useState<SlideAgentDepth>("deep");
  const [planFirst, setPlanFirst] = useState<boolean>(false);
  const [targetLanguage, setTargetLanguage] = useState<string>("auto");
  const [customInstructions, setCustomInstructions] = useState<string>("");

  // ── Plan-First Review State ──
  const [pendingPlan, setPendingPlan] = useState<SlideDeckPlan | null>(null);
  const [pendingPlanFigures, setPendingPlanFigures] = useState<SlideFigureCandidate[]>([]);

  // ── Active Deck & Global Undo/Redo State ──
  const [deck, setDeck] = useState<PrismSlideDeck | null>(null);
  const [undoStack, setUndoStack] = useState<PrismSlideDeck[]>([]);
  const [redoStack, setRedoStack] = useState<PrismSlideDeck[]>([]);
  const [activeSlideIndex, setActiveSlideIndex] = useState<number>(0);
  const [viewMode, setViewMode] = useState<"home" | "editor" | "grid" | "present">("home");
  const [leftRailMode, setLeftRailMode] = useState<"thumbs" | "outline">("thumbs");
  const [inspectorTab, setInspectorTab] = useState<"agent" | "content" | "figures">("agent");
  const [stageZoom, setStageZoom] = useState<"fit" | 85 | 100 | 115>("fit");
  const [notesCollapsed, setNotesCollapsed] = useState<boolean>(false);

  // ── Popovers & Modals ──
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [traceModalOpen, setTraceModalOpen] = useState(false);

  // ── Generation / Planning Progress State ──
  const [generating, setGenerating] = useState(false);
  const [progressPhase, setProgressPhase] = useState<SlidesStudioProgressPhase | null>(null);
  const [progressDetail, setProgressDetail] = useState<string>("");
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [progressSteps, setProgressSteps] = useState<SlideAgentStepRecord[]>([]);
  const [liveReasoning, setLiveReasoning] = useState<string>("");
  const [livePlanPreview, setLivePlanPreview] = useState<SlideDeckPlan | null>(null);
  const [liveCritiquePreview, setLiveCritiquePreview] = useState<string>("");
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [privacyBlocked, setPrivacyBlocked] = useState<SlidesPrivacyBlocked | null>(null);

  // ── Single-Slide Quick Refine Bar ──
  const [regenPrompt, setRegenPrompt] = useState("");
  const [regeneratingSlideId, setRegeneratingSlideId] = useState<string | null>(null);
  const [regenPrivacyBlocked, setRegenPrivacyBlocked] = useState<SlidesPrivacyBlocked | null>(null);

  // ── Embedded Deck Studio Agent Chat State ──
  const [agentInput, setAgentInput] = useState("");
  const [agentRunning, setAgentRunning] = useState(false);
  const [agentPhase, setAgentPhase] = useState<
    "reading" | "thinking" | "tooling" | "applying" | null
  >(null);
  const [agentDetail, setAgentDetail] = useState("");
  const [agentLiveReasoning, setAgentLiveReasoning] = useState("");
  const [agentLiveTools, setAgentLiveTools] = useState<SlideAgentToolActivity[]>([]);
  const [agentElapsedSec, setAgentElapsedSec] = useState(0);
  const [agentPrivacyBlocked, setAgentPrivacyBlocked] = useState<SlidesPrivacyBlocked | null>(null);
  const agentReqIdRef = useRef<string | null>(null);
  const agentUndoMapRef = useRef<Map<string, PrismSlideDeck>>(new Map());
  const agentPendingSnapRef = useRef<PrismSlideDeck | null>(null);

  // ── Filmstrip Drag-and-Drop State ──
  const [filmDragIdx, setFilmDragIdx] = useState<number | null>(null);
  const [filmDropIdx, setFilmDropIdx] = useState<number | null>(null);

  // ── PDF Figure Auto-Detect & Manual Crop State ──
  const [pickerPaperKey, setPickerPaperKey] = useState<string>("");
  const [pickerPage, setPickerPage] = useState<number>(1);
  const [pickerTotalPages, setPickerTotalPages] = useState<number>(1);
  const [pickerDataUrl, setPickerDataUrl] = useState<string | null>(null);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [detectedPageFigures, setDetectedPageFigures] = useState<SlideFigureCandidate[]>([]);
  const [autoDetecting, setAutoDetecting] = useState(false);
  const [cropBox, setCropBox] = useState<SlideCropBox>({ x: 0.06, y: 0.1, w: 0.88, h: 0.44 });
  const [cropLabel, setCropLabel] = useState("");
  const [cropping, setCropping] = useState(false);

  // ── Export, Save-to-Zotero Approval & Status Notice ──
  const [exporting, setExporting] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [zoteroProposal, setZoteroProposal] = useState<ApprovalProposal | null>(null);
  const [proposalBusy, setProposalBusy] = useState(false);

  const activeGenReqIdRef = useRef<string | null>(null);
  const paperSearchReqIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const lastUndoDeckRef = useRef<PrismSlideDeck | null>(null);
  const deckRef = useRef<PrismSlideDeck | null>(null);
  const activeSlideIndexRef = useRef<number>(0);

  useEffect(() => {
    deckRef.current = deck;
  }, [deck]);
  useEffect(() => {
    activeSlideIndexRef.current = activeSlideIndex;
  }, [activeSlideIndex]);

  // Resolve active studio model override from selector
  const resolveModelOverride = useCallback(
    (explicit?: { providerId: string; model: string }) => {
      if (explicit) {
        return {
          overrideProviderId: explicit.providerId,
          overrideModel: explicit.model,
          overrideReasoningEffort: selectedEffort === "auto" ? undefined : selectedEffort,
        };
      }
      if (selectedModelRoute !== "__default__") {
        const found = availableModels.find((m) => m.routeKey === selectedModelRoute);
        if (found) {
          return {
            overrideProviderId: found.providerId,
            overrideModel: found.model,
            overrideReasoningEffort: selectedEffort === "auto" ? undefined : selectedEffort,
          };
        }
      }
      return {
        overrideProviderId: undefined,
        overrideModel: undefined,
        overrideReasoningEffort: selectedEffort === "auto" ? undefined : selectedEffort,
      };
    },
    [availableModels, selectedEffort, selectedModelRoute],
  );

  // Elapsed timers
  useEffect(() => {
    if (!generating) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [generating]);

  useEffect(() => {
    if (!agentRunning) {
      setAgentElapsedSec(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      setAgentElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [agentRunning]);

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((cur) => (cur === msg ? null : cur));
    }, 4500);
  }, []);

  const scheduleDeckSave = useCallback(
    (nextDeck: PrismSlideDeck) => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        bridge.post({ type: "ui:saveSlideDeckLocal", deck: nextDeck });
      }, 450);
    },
    [bridge],
  );

  /**
   * Commits a deck mutation with automatic Undo/Redo history tracking.
   * When `coalesce` is true (e.g. typing in an input), rapid keystrokes collapse into one undo step.
   */
  const commitDeckChange = useCallback(
    (
      updater: (prev: PrismSlideDeck) => PrismSlideDeck,
      options?: { coalesce?: boolean; skipUndo?: boolean },
    ) => {
      setDeck((prev) => {
        if (!prev) return prev;
        if (!options?.skipUndo) {
          if (options?.coalesce) {
            if (!lastUndoDeckRef.current) {
              lastUndoDeckRef.current = prev;
              setUndoStack((s) => [...s.slice(-(MAX_UNDO_HISTORY - 1)), prev]);
              setRedoStack([]);
            }
            if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
            undoTimerRef.current = window.setTimeout(() => {
              lastUndoDeckRef.current = null;
            }, 900);
          } else {
            lastUndoDeckRef.current = null;
            setUndoStack((s) => [...s.slice(-(MAX_UNDO_HISTORY - 1)), prev]);
            setRedoStack([]);
          }
        }
        const updated = updater(prev);
        const withAudit: PrismSlideDeck = {
          ...updated,
          qualityReport: computeSlideQualityReport(
            updated.slides,
            updated.qualityReport?.autoPolishNotes ?? [],
            updated.preset,
          ),
          updatedAt: Date.now(),
        };
        scheduleDeckSave(withAudit);
        return withAudit;
      });
    },
    [scheduleDeckSave],
  );

  const handleGlobalUndo = useCallback(() => {
    setUndoStack((prevStack) => {
      if (prevStack.length === 0 || !deckRef.current) return prevStack;
      const target = prevStack[prevStack.length - 1]!;
      const current = deckRef.current;
      setRedoStack((r) => [...r.slice(-(MAX_UNDO_HISTORY - 1)), current]);
      setDeck(target);
      setActiveSlideIndex((idx) => Math.max(0, Math.min(target.slides.length - 1, idx)));
      scheduleDeckSave(target);
      showNotice(t("slides.undidEditNotice"));
      return prevStack.slice(0, -1);
    });
  }, [scheduleDeckSave, showNotice, t]);

  const handleGlobalRedo = useCallback(() => {
    setRedoStack((prevStack) => {
      if (prevStack.length === 0 || !deckRef.current) return prevStack;
      const target = prevStack[prevStack.length - 1]!;
      const current = deckRef.current;
      setUndoStack((u) => [...u.slice(-(MAX_UNDO_HISTORY - 1)), current]);
      setDeck(target);
      setActiveSlideIndex((idx) => Math.max(0, Math.min(target.slides.length - 1, idx)));
      scheduleDeckSave(target);
      showNotice(t("slides.redidEditNotice"));
      return prevStack.slice(0, -1);
    });
  }, [scheduleDeckSave, showNotice, t]);

  // Global keyboard shortcuts (Undo/Redo, Escape dismissal)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Gecko guardrail: let open PrismSelect menus consume Escape first
        if (document.querySelector(".prism-select-menu")) return;
        if (traceModalOpen) {
          e.preventDefault();
          setTraceModalOpen(false);
          return;
        }
        if (modelMenuOpen || themeMenuOpen || exportMenuOpen) {
          setModelMenuOpen(false);
          setThemeMenuOpen(false);
          setExportMenuOpen(false);
        }
        return;
      }

      if (viewMode !== "editor" && viewMode !== "grid") return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;
      if (isTyping) return;

      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        if (e.key.toLowerCase() === "z" && !e.shiftKey) {
          e.preventDefault();
          handleGlobalUndo();
        } else if (
          (e.key.toLowerCase() === "z" && e.shiftKey) ||
          e.key.toLowerCase() === "y"
        ) {
          e.preventDefault();
          handleGlobalRedo();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    exportMenuOpen,
    handleGlobalRedo,
    handleGlobalUndo,
    modelMenuOpen,
    themeMenuOpen,
    traceModalOpen,
    viewMode,
  ]);

  // Close popovers on outside click
  useEffect(() => {
    if (!modelMenuOpen && !themeMenuOpen && !exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".prism-slides-menu-wrap")) return;
      setModelMenuOpen(false);
      setThemeMenuOpen(false);
      setExportMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [exportMenuOpen, modelMenuOpen, themeMenuOpen]);

  // ── Host Bridge Message Listener ──
  useEffect(() => {
    const unsub = bridge.subscribe((msg: HostToUiMessage) => {
      if (msg.type === "host:slidesInitContext") {
        const ctx: SlidesStudioInitContext = msg.context;
        setLibraryID(ctx.libraryID);
        setSourcePapers(ctx.sourcePapers);
        setTargetLanguage(ctx.defaultLanguage || "auto");
        setSeedContextSummary(ctx.seedContextSummary);
        setHistory(ctx.history);
        if (ctx.availableModels) setAvailableModels(ctx.availableModels);
        if (ctx.focusHint) setCustomInstructions(ctx.focusHint);
        if (ctx.sourcePapers[0]) {
          setPickerPaperKey(ctx.sourcePapers[0].itemKey);
          setPickerTotalPages(ctx.sourcePapers[0].totalPages ?? 1);
        }
        if (ctx.initialDeck) {
          setDeck(ctx.initialDeck);
          setUndoStack([]);
          setRedoStack([]);
          setActiveSlideIndex(0);
          setViewMode("editor");
          setTheme(ctx.initialDeck.theme);
          setCustomAccentHex(ctx.initialDeck.customAccentHex);
          setPreset(ctx.initialDeck.preset);
          if (ctx.initialDeck.audienceTone) setAudienceTone(ctx.initialDeck.audienceTone);
          if (ctx.initialDeck.visualDensity) setVisualDensity(ctx.initialDeck.visualDensity);
        } else {
          setViewMode("home");
        }
      } else if (msg.type === "host:slidesSourcePapersSearchResult") {
        if (msg.requestId === paperSearchReqIdRef.current) {
          setPaperSearching(false);
          setPaperSearchResults(msg.papers);
        }
      } else if (msg.type === "host:slidesProgress") {
        if (msg.requestId === activeGenReqIdRef.current) {
          setProgressPhase(msg.phase);
          if (msg.detail !== undefined) setProgressDetail(msg.detail);
          if (typeof msg.percent === "number") setProgressPercent(msg.percent);
          if (msg.steps) setProgressSteps(msg.steps);
          if (msg.reasoningDelta) {
            setLiveReasoning((prev) => (prev + msg.reasoningDelta).slice(-4500));
          }
          if (msg.planPreview) setLivePlanPreview(msg.planPreview);
          if (msg.critiquePreview) setLiveCritiquePreview(msg.critiquePreview);
        }
      } else if (msg.type === "host:slidesPlanResult") {
        if (msg.requestId === activeGenReqIdRef.current) {
          activeGenReqIdRef.current = null;
          setGenerating(false);
          if (msg.aborted) return;
          if (msg.ok && msg.plan) {
            setPendingPlan(msg.plan);
            setPendingPlanFigures(msg.figures ?? []);
            setGenerateError(null);
            setPrivacyBlocked(null);
            showNotice(
              t("slides.planReadyNotice", { count: msg.plan.slideBlueprints.length }),
            );
          } else {
            setPrivacyBlocked(msg.privacyBlocked ?? null);
            setGenerateError(msg.error || "Failed to plan slide storyboard.");
          }
        }
      } else if (msg.type === "host:slidesDeckResult") {
        if (msg.requestId === activeGenReqIdRef.current) {
          activeGenReqIdRef.current = null;
          setGenerating(false);
          if (msg.aborted) return;
          if (msg.ok && msg.deck) {
            agentUndoMapRef.current.clear();
            setPendingPlan(null);
            setPendingPlanFigures([]);
            setDeck(msg.deck);
            setUndoStack([]);
            setRedoStack([]);
            setTheme(msg.deck.theme);
            setCustomAccentHex(msg.deck.customAccentHex);
            setPreset(msg.deck.preset);
            if (msg.deck.audienceTone) setAudienceTone(msg.deck.audienceTone);
            if (msg.deck.visualDensity) setVisualDensity(msg.deck.visualDensity);
            setActiveSlideIndex(0);
            setViewMode("editor");
            setGenerateError(null);
            setPrivacyBlocked(null);
            if (msg.deck.sourcePapers[0]) {
              setPickerPaperKey(msg.deck.sourcePapers[0].itemKey);
              setPickerTotalPages(msg.deck.sourcePapers[0].totalPages ?? 1);
            }
          } else {
            setPrivacyBlocked(msg.privacyBlocked ?? null);
            setGenerateError(msg.error || "Failed to generate slide deck.");
          }
        }
      } else if (msg.type === "host:slidesSingleRegenResult") {
        setRegeneratingSlideId(null);
        if (msg.ok && msg.slide) {
          setRegenPrompt("");
          setRegenPrivacyBlocked(null);
          commitDeckChange((prev) => ({
            ...prev,
            slides: prev.slides.map((s) => (s.id === msg.slideId ? msg.slide! : s)),
          }));
          showNotice(t("slides.slideUpdatedNotice"));
        } else if (msg.privacyBlocked) {
          setRegenPrivacyBlocked(msg.privacyBlocked);
        } else if (msg.error) {
          showNotice(msg.error);
        }
      } else if (msg.type === "host:slidesAgentEvent") {
        if (msg.requestId === agentReqIdRef.current) {
          setAgentPhase(msg.phase);
          if (msg.detail !== undefined) setAgentDetail(msg.detail);
          if (msg.reasoningDelta) {
            setAgentLiveReasoning((prev) => (prev + msg.reasoningDelta).slice(-4500));
          }
          if (msg.toolActivity) {
            const ta = msg.toolActivity;
            setAgentLiveTools((prev) => {
              const idx = prev.findIndex((item) => item.id === ta.id);
              if (idx >= 0) {
                const copy = [...prev];
                copy[idx] = ta;
                return copy;
              }
              return [...prev, ta];
            });
          }
        }
      } else if (msg.type === "host:slidesAgentResult") {
        if (msg.requestId === agentReqIdRef.current) {
          agentReqIdRef.current = null;
          setAgentRunning(false);
          setAgentPhase(null);
          setAgentDetail("");
          setAgentLiveReasoning("");
          setAgentLiveTools([]);
          const preSnap = agentPendingSnapRef.current;
          agentPendingSnapRef.current = null;
          if (msg.aborted) return;

          if (msg.ok && msg.deck) {
            setAgentPrivacyBlocked(null);
            const assistantMsgId = `smsg-${createUuid().slice(0, 8)}`;
            const hasActions = Boolean(msg.actions && msg.actions.length > 0);
            if (hasActions && preSnap) {
              agentUndoMapRef.current.set(assistantMsgId, preSnap);
              setUndoStack((s) => [...s.slice(-(MAX_UNDO_HISTORY - 1)), preSnap]);
              setRedoStack([]);
            }
            const assistantMsg: SlideAgentChatMessage = {
              id: assistantMsgId,
              role: "assistant",
              text: msg.reply?.trim() || t("slides.agentNoChangesFallback"),
              createdAt: Date.now(),
              reasoning: msg.reasoning,
              actions: msg.actions,
              toolActivities: msg.toolActivities,
              durationMs: msg.durationMs,
            };
            const mergedDeck: PrismSlideDeck = {
              ...msg.deck,
              agentMessages: [...(deckRef.current?.agentMessages ?? []), assistantMsg].slice(-40),
              updatedAt: Date.now(),
            };
            setDeck(mergedDeck);
            setTheme(mergedDeck.theme);
            setCustomAccentHex(mergedDeck.customAccentHex);
            scheduleDeckSave(mergedDeck);
            if (
              typeof msg.focusSlideIndex === "number" &&
              msg.focusSlideIndex >= 0 &&
              msg.focusSlideIndex < mergedDeck.slides.length
            ) {
              setActiveSlideIndex(msg.focusSlideIndex);
            } else {
              setActiveSlideIndex((cur) => Math.max(0, Math.min(mergedDeck.slides.length - 1, cur)));
            }
            if (hasActions) {
              showNotice(t("slides.agentAppliedNotice", { count: msg.actions!.length }));
            }
          } else if (msg.privacyBlocked) {
            setAgentPrivacyBlocked(msg.privacyBlocked);
          } else {
            const errText = msg.error || t("slides.agentErrorFallback");
            const errMsg: SlideAgentChatMessage = {
              id: `smsg-${createUuid().slice(0, 8)}`,
              role: "assistant",
              text: errText,
              createdAt: Date.now(),
              error: errText,
            };
            setDeck((prev) =>
              prev
                ? {
                    ...prev,
                    agentMessages: [...(prev.agentMessages ?? []), errMsg].slice(-40),
                  }
                : prev,
            );
          }
        }
      } else if (msg.type === "host:slidesPageRenderResult") {
        setPickerLoading(false);
        if (msg.ok && msg.dataUrl) {
          setPickerDataUrl(msg.dataUrl);
          setPickerPage(msg.pageNumber);
          setPickerTotalPages(Math.max(1, msg.totalPages));
          setDetectedPageFigures([]);
        } else if (msg.error) {
          showNotice(msg.error);
        }
      } else if (msg.type === "host:slidesAutoDetectFiguresResult") {
        setAutoDetecting(false);
        if (msg.ok) {
          if (msg.pageDataUrl) setPickerDataUrl(msg.pageDataUrl);
          setPickerPage(msg.pageNumber);
          setPickerTotalPages(Math.max(1, msg.totalPages));
          setDetectedPageFigures(msg.figures);
          if (msg.figures.length > 0) {
            commitDeckChange((prev) => {
              const existingIds = new Set(prev.figures.map((f) => f.id));
              const newlyAdded = msg.figures.filter((f) => !existingIds.has(f.id));
              return newlyAdded.length > 0
                ? { ...prev, figures: [...prev.figures, ...newlyAdded] }
                : prev;
            }, { skipUndo: true });
            showNotice(
              t("slides.autoDetectedNotice", {
                count: msg.figures.length,
                page: msg.pageNumber,
              }),
            );
          } else {
            showNotice(t("slides.autoDetectNoneNotice", { page: msg.pageNumber }));
          }
        } else if (msg.error) {
          showNotice(msg.error);
        }
      } else if (msg.type === "host:slidesFigureCropResult") {
        setCropping(false);
        if (msg.ok && msg.figure) {
          const newFig = msg.figure;
          const targetIdx = activeSlideIndexRef.current;
          commitDeckChange((prev) => {
            const nextSlides: SlideItem[] = prev.slides.map((s, idx) =>
              idx === targetIdx
                ? {
                    ...s,
                    layout: (s.layout === "figure-full"
                      ? "figure-full"
                      : "split-figure") as SlideLayoutKind,
                    figureRefId: newFig.id,
                  }
                : s,
            );
            return {
              ...prev,
              figures: [...prev.figures, newFig],
              slides: nextSlides,
            };
          });
          showNotice(t("slides.cropAppliedNotice"));
        } else if (msg.error) {
          showNotice(msg.error);
        }
      } else if (msg.type === "host:slidesHistoryList") {
        setHistory(msg.history);
        if (msg.loadedDeck) {
          agentUndoMapRef.current.clear();
          setPendingPlan(null);
          setPendingPlanFigures([]);
          setDeck(msg.loadedDeck);
          setUndoStack([]);
          setRedoStack([]);
          setTheme(msg.loadedDeck.theme);
          setCustomAccentHex(msg.loadedDeck.customAccentHex);
          setPreset(msg.loadedDeck.preset);
          if (msg.loadedDeck.audienceTone) setAudienceTone(msg.loadedDeck.audienceTone);
          if (msg.loadedDeck.visualDensity) setVisualDensity(msg.loadedDeck.visualDensity);
          setActiveSlideIndex(0);
          setViewMode("editor");
          if (msg.loadedDeck.sourcePapers[0]) {
            setPickerPaperKey(msg.loadedDeck.sourcePapers[0].itemKey);
            setPickerTotalPages(msg.loadedDeck.sourcePapers[0].totalPages ?? 1);
          }
        }
      } else if (msg.type === "host:slidesExportResult") {
        setExporting(false);
        if (!msg.cancelled && msg.message) showNotice(msg.message);
      } else if (msg.type === "host:slidesSaveZoteroProposal") {
        setExporting(false);
        if (msg.ok && msg.proposal) {
          setZoteroProposal(msg.proposal);
        } else if (msg.error) {
          showNotice(msg.error);
        }
      } else if (msg.type === "host:proposalUpdated") {
        setProposalBusy(false);
        const updatedProp = msg.proposal;
        setZoteroProposal((prev) => {
          if (!prev || prev.id !== updatedProp.id) return prev;
          return updatedProp;
        });
        if (updatedProp.status === "committed") showNotice(t("slides.savedToZoteroNotice"));
        else if (updatedProp.status === "undone") showNotice(t("slides.undoneZoteroNotice"));
      }
    });

    bridge.post({ type: "ui:ready" });
    return unsub;
  }, [bridge, commitDeckChange, scheduleDeckSave, showNotice, t]);

  // ── Derived Quality & Pacing Data ──
  const activeSlide = deck?.slides[activeSlideIndex] ?? null;

  const qualityReport = useMemo(() => {
    if (!deck) return null;
    return computeSlideQualityReport(
      deck.slides,
      deck.qualityReport?.autoPolishNotes ?? [],
      deck.preset,
    );
  }, [deck]);

  const issuesBySlideId = useMemo(() => {
    const map = new Map<string, SlideQualityIssue[]>();
    for (const iss of qualityReport?.issues ?? []) {
      const list = map.get(iss.slideId) ?? [];
      list.push(iss);
      map.set(iss.slideId, list);
    }
    return map;
  }, [qualityReport]);

  const activeSlideIssues = activeSlide ? (issuesBySlideId.get(activeSlide.id) ?? []) : [];
  const activeSlideGeometry = activeSlide
    ? qualityReport?.slideGeometries?.[activeSlideIndex]
    : undefined;

  // ── Actions ──
  const handleSearchLibraryPapers = useCallback(
    (query: string) => {
      const reqId = `sp-${createUuid().slice(0, 8)}`;
      paperSearchReqIdRef.current = reqId;
      setPaperSearching(true);
      bridge.post({
        type: "ui:searchSlideSourcePapers",
        requestId: reqId,
        query,
        libraryID,
      });
    },
    [bridge, libraryID],
  );

  const startDeckRun = useCallback(
    (opts: {
      mode: "plan" | "generate";
      override?: { providerId: string; model: string };
      approvedPlan?: SlideDeckPlan;
      cachedFigures?: SlideFigureCandidate[];
    }) => {
      if (sourcePapers.length === 0) {
        setGenerateError(t("slides.noPapersSelected"));
        return;
      }
      const reqId = `slides-${createUuid().slice(0, 8)}`;
      activeGenReqIdRef.current = reqId;
      setGenerating(true);
      setGenerateError(null);
      setPrivacyBlocked(null);
      setProgressPhase("extracting");
      setProgressDetail("");
      setProgressPercent(6);
      setProgressSteps([]);
      setLiveReasoning("");
      setLivePlanPreview(opts.approvedPlan ?? null);
      setLiveCritiquePreview("");

      const modelOv = resolveModelOverride(opts.override);
      const request = {
        requestId: reqId,
        itemKeys: sourcePapers.map((p) => p.itemKey),
        libraryID,
        preset,
        theme,
        customAccentHex,
        audienceTone,
        visualDensity,
        agentDepth,
        targetLanguage,
        customInstructions: customInstructions.trim() || undefined,
        seedContextSummary,
        approvedPlan: opts.approvedPlan,
        cachedFigures: opts.cachedFigures,
        ...modelOv,
      };

      bridge.post({
        type: opts.mode === "plan" ? "ui:planSlideDeck" : "ui:generateSlideDeck",
        request,
      });
    },
    [
      agentDepth,
      audienceTone,
      bridge,
      customAccentHex,
      customInstructions,
      libraryID,
      preset,
      resolveModelOverride,
      seedContextSummary,
      sourcePapers,
      t,
      targetLanguage,
      theme,
      visualDensity,
    ],
  );

  const handleStartLauncherRun = useCallback(
    (override?: { providerId: string; model: string }) => {
      startDeckRun({
        mode: planFirst ? "plan" : "generate",
        override,
      });
    },
    [planFirst, startDeckRun],
  );

  const handleBuildFromApprovedPlan = useCallback(
    (override?: { providerId: string; model: string }) => {
      if (!pendingPlan) return;
      startDeckRun({
        mode: "generate",
        override,
        approvedPlan: pendingPlan,
        cachedFigures: pendingPlanFigures,
      });
    },
    [pendingPlan, pendingPlanFigures, startDeckRun],
  );

  const handleCancelGenerate = useCallback(() => {
    if (activeGenReqIdRef.current) {
      bridge.post({ type: "ui:cancelSlideDeck", requestId: activeGenReqIdRef.current });
      activeGenReqIdRef.current = null;
    }
    setGenerating(false);
  }, [bridge]);

  const handlePatchActiveSlide = useCallback(
    (patch: Partial<SlideItem>, coalesce = false) => {
      const idx = activeSlideIndexRef.current;
      commitDeckChange(
        (prev) => ({
          ...prev,
          slides: prev.slides.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
        }),
        { coalesce },
      );
    },
    [commitDeckChange],
  );

  const handleReorderSlide = useCallback(
    (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      commitDeckChange((prev) => {
        if (
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= prev.slides.length ||
          toIndex >= prev.slides.length
        ) {
          return prev;
        }
        const next = [...prev.slides];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved!);
        return { ...prev, slides: next };
      });
      setActiveSlideIndex(toIndex);
    },
    [commitDeckChange],
  );

  const handleDuplicateSlide = useCallback(
    (index: number) => {
      commitDeckChange((prev) => {
        const src = prev.slides[index];
        if (!src) return prev;
        const copy: SlideItem = {
          ...src,
          id: `slide-${createUuid().slice(0, 8)}`,
          title: `${src.title} (Copy)`,
        };
        const next = [...prev.slides];
        next.splice(index + 1, 0, copy);
        return { ...prev, slides: next };
      });
      setActiveSlideIndex(index + 1);
    },
    [commitDeckChange],
  );

  const handleAddBlankSlide = useCallback(() => {
    const insertAt = deck ? Math.min(deck.slides.length, activeSlideIndex + 1) : 0;
    commitDeckChange((prev) => {
      const num = insertAt + 1;
      const blank: SlideItem = {
        id: `slide-${createUuid().slice(0, 8)}`,
        layout: "bullets",
        eyebrow: `${String(num).padStart(2, "0")} · ANALYSIS`,
        title: "State the core assertion takeaway of this slide clearly",
        bullets: ["Key empirical finding or technical detail grounded in the paper."],
        speakerNotes: "",
        citations: [],
      };
      const next = [...prev.slides];
      next.splice(insertAt, 0, blank);
      return { ...prev, slides: next };
    });
    setActiveSlideIndex(insertAt);
  }, [activeSlideIndex, commitDeckChange, deck]);

  const handleDeleteSlide = useCallback(
    (index: number) => {
      if (!deck || deck.slides.length <= 1) return;
      commitDeckChange((prev) => {
        if (prev.slides.length <= 1) return prev;
        return {
          ...prev,
          slides: prev.slides.filter((_, idx) => idx !== index),
        };
      });
      setActiveSlideIndex((cur) => Math.max(0, Math.min((deck.slides.length ?? 2) - 2, cur)));
    },
    [commitDeckChange, deck],
  );

  const handleRegenerateActiveSlide = useCallback(
    (override?: { providerId: string; model: string }) => {
      if (!deck || !activeSlide || !regenPrompt.trim()) return;
      setRegeneratingSlideId(activeSlide.id);
      setRegenPrivacyBlocked(null);
      const modelOv = resolveModelOverride(override);
      bridge.post({
        type: "ui:regenerateSingleSlide",
        request: {
          requestId: `regen-${createUuid().slice(0, 8)}`,
          deck,
          slideId: activeSlide.id,
          instruction: regenPrompt.trim(),
          libraryID,
          ...modelOv,
        },
      });
    },
    [activeSlide, bridge, deck, libraryID, regenPrompt, resolveModelOverride],
  );

  const handleSendAgentMessage = useCallback(
    (overrideMessage?: string, overrideProvider?: { providerId: string; model: string }) => {
      const currentDeck = deckRef.current;
      if (!currentDeck || agentRunning) return;
      const text = (overrideMessage ?? agentInput).trim();
      if (!text) return;

      const curSlideIdx = activeSlideIndexRef.current;
      const curSlide = currentDeck.slides[curSlideIdx];
      const priorMessages = currentDeck.agentMessages ?? [];
      const historyForLlm = priorMessages
        .filter((m) => !m.error)
        .slice(-12)
        .map((m) => ({ role: m.role, text: m.text }));

      const userMsg: SlideAgentChatMessage = {
        id: `smsg-${createUuid().slice(0, 8)}`,
        role: "user",
        text,
        createdAt: Date.now(),
        activeSlideNumber: curSlideIdx + 1,
      };
      const deckWithUserMsg: PrismSlideDeck = {
        ...currentDeck,
        agentMessages: [...priorMessages, userMsg].slice(-40),
        updatedAt: Date.now(),
      };
      agentPendingSnapRef.current = currentDeck;
      setDeck(deckWithUserMsg);
      scheduleDeckSave(deckWithUserMsg);
      if (!overrideMessage) setAgentInput("");

      const reqId = `sagent-${createUuid().slice(0, 8)}`;
      agentReqIdRef.current = reqId;
      setAgentRunning(true);
      setAgentPhase("reading");
      setAgentDetail("");
      setAgentLiveReasoning("");
      setAgentLiveTools([]);
      setAgentPrivacyBlocked(null);
      setInspectorTab("agent");

      const modelOv = resolveModelOverride(overrideProvider);
      bridge.post({
        type: "ui:slidesAgentChat",
        request: {
          requestId: reqId,
          deck: currentDeck,
          activeSlideId: curSlide?.id,
          activeSlideIndex: curSlideIdx,
          message: text,
          history: historyForLlm,
          libraryID,
          ...modelOv,
        },
      });
    },
    [agentInput, agentRunning, bridge, libraryID, resolveModelOverride, scheduleDeckSave],
  );

  const handleStopAgentChat = useCallback(() => {
    if (agentReqIdRef.current) {
      bridge.post({ type: "ui:cancelSlidesAgentChat", requestId: agentReqIdRef.current });
      agentReqIdRef.current = null;
    }
    agentPendingSnapRef.current = null;
    setAgentRunning(false);
    setAgentPhase(null);
    setAgentDetail("");
    setAgentLiveReasoning("");
    setAgentLiveTools([]);
  }, [bridge]);

  const handleUndoAgentTurn = useCallback(
    (assistantMsgId: string) => {
      const snap = agentUndoMapRef.current.get(assistantMsgId);
      if (!snap || !deckRef.current) return;
      agentUndoMapRef.current.delete(assistantMsgId);
      const updatedMessages = (deckRef.current.agentMessages ?? []).map((m) =>
        m.id === assistantMsgId ? { ...m, undone: true } : m,
      );
      const restored: PrismSlideDeck = {
        ...snap,
        agentMessages: updatedMessages,
        updatedAt: Date.now(),
      };
      setDeck(restored);
      setTheme(restored.theme);
      setCustomAccentHex(restored.customAccentHex);
      setActiveSlideIndex((cur) => Math.max(0, Math.min(restored.slides.length - 1, cur)));
      scheduleDeckSave(restored);
      showNotice(t("slides.agentUndoneNotice"));
    },
    [scheduleDeckSave, showNotice, t],
  );

  const handleClearAgentChat = useCallback(() => {
    agentUndoMapRef.current.clear();
    commitDeckChange((prev) => ({ ...prev, agentMessages: [] }), { skipUndo: true });
  }, [commitDeckChange]);

  const handleFixIssueWithAgent = useCallback(
    (slideIndex: number, prompt: string) => {
      setActiveSlideIndex(slideIndex);
      activeSlideIndexRef.current = slideIndex;
      setViewMode("editor");
      setInspectorTab("agent");
      handleSendAgentMessage(prompt);
    },
    [handleSendAgentMessage],
  );

  const handleLoadPdfPage = useCallback(
    (itemKey: string, pageNumber: number) => {
      if (!itemKey) return;
      setPickerLoading(true);
      bridge.post({
        type: "ui:renderSlidePdfPage",
        requestId: `page-${createUuid().slice(0, 8)}`,
        itemKey,
        pageNumber: Math.max(1, pageNumber),
        libraryID,
      });
    },
    [bridge, libraryID],
  );

  const handleAutoDetectPage = useCallback(
    (itemKey: string, pageNumber: number) => {
      if (!itemKey) return;
      setAutoDetecting(true);
      bridge.post({
        type: "ui:autoDetectSlidePdfFigures",
        requestId: `autodetect-${createUuid().slice(0, 8)}`,
        itemKey,
        pageNumber: Math.max(1, pageNumber),
        libraryID,
      });
    },
    [bridge, libraryID],
  );

  const handleApplyCrop = useCallback(() => {
    const targetKey = pickerPaperKey || deck?.sourcePapers[0]?.itemKey;
    if (!targetKey) return;
    setCropping(true);
    bridge.post({
      type: "ui:recropSlideFigure",
      request: {
        requestId: `crop-${createUuid().slice(0, 8)}`,
        itemKey: targetKey,
        pageNumber: pickerPage,
        libraryID,
        cropBox,
        label: cropLabel.trim() || `Page ${pickerPage} Figure`,
        caption: cropLabel.trim() || `Cropped from page ${pickerPage}`,
      },
    });
  }, [bridge, cropBox, cropLabel, deck, libraryID, pickerPage, pickerPaperKey]);

  const handleAssignFigure = useCallback(
    (fig: SlideFigureCandidate, targetLayout?: "split-figure" | "figure-full") => {
      const idx = activeSlideIndexRef.current;
      commitDeckChange((prev) => {
        const exists = prev.figures.some((f) => f.id === fig.id);
        return {
          ...prev,
          figures: exists ? prev.figures : [...prev.figures, fig],
          slides: prev.slides.map((s, i) =>
            i === idx
              ? {
                  ...s,
                  layout:
                    targetLayout ??
                    (s.layout === "figure-full" ? "figure-full" : "split-figure"),
                  figureRefId: fig.id,
                }
              : s,
          ),
        };
      });
      showNotice(t("slides.cropAppliedNotice"));
    },
    [commitDeckChange, showNotice, t],
  );

  const handleExport = useCallback(
    (format: SlideExportFormat) => {
      if (!deck) return;
      setExportMenuOpen(false);
      setExporting(true);
      bridge.post({
        type: "ui:exportSlideDeck",
        requestId: `exp-${createUuid().slice(0, 8)}`,
        deck,
        format,
      });
    },
    [bridge, deck],
  );

  const handleSaveToZotero = useCallback(
    (format: "pptx" | "marp_md") => {
      if (!deck) return;
      setExportMenuOpen(false);
      setExporting(true);
      bridge.post({
        type: "ui:saveSlideDeckToZotero",
        requestId: `zsave-${createUuid().slice(0, 8)}`,
        deck,
        format,
        targetItemKey: deck.sourcePaperKeys[0] ?? null,
        libraryID,
      });
    },
    [bridge, deck, libraryID],
  );

  const handleCitationClick = useCallback(
    (citation: CitationAnchor) => {
      bridge.post({ type: "ui:jumpToCitation", citation });
    },
    [bridge],
  );

  const activeThemeSpec = resolveEffectiveSlideTheme(
    deck?.theme ?? theme,
    deck?.customAccentHex ?? customAccentHex,
  );
  const selectedModelMeta = useMemo(
    () =>
      selectedModelRoute === "__default__"
        ? null
        : availableModels.find((m) => m.routeKey === selectedModelRoute) ?? null,
    [availableModels, selectedModelRoute],
  );

  // ── Fullscreen Presenter View Mode ──
  if (viewMode === "present" && deck) {
    return (
      <div class="prism-slides-shell is-present">
        <SlidesPresenterView
          deck={deck}
          activeSlideIndex={activeSlideIndex}
          onSlideIndexChange={setActiveSlideIndex}
          onCitationClick={handleCitationClick}
          onExit={() => setViewMode("editor")}
        />
      </div>
    );
  }

  return (
    <div class="prism-slides-shell">
      {/* ── Flagship Studio Top Toolbar ── */}
      <header class="prism-slides-topbar">
        <div class="prism-slides-brand">
          <button
            type="button"
            class={`prism-slides-home-btn${viewMode === "home" ? " is-active" : ""}`}
            title={t("slides.studioHubTooltip")}
            onClick={() => setViewMode("home")}
          >
            <PresentationIcon size={15} />
            <span class="prism-slides-brand-title">{t("slides.windowTitle")}</span>
          </button>

          {deck && viewMode !== "home" && (
            <>
              <span class="prism-slides-sep">/</span>
              <input
                type="text"
                class="prism-slides-title-input"
                value={deck.title}
                aria-label={t("slides.deckTitleAria")}
                onInput={(e) => {
                  const val = (e.target as HTMLInputElement).value;
                  commitDeckChange(
                    (prev) => ({
                      ...prev,
                      title: val,
                      slides: prev.slides.map((s, idx) =>
                        idx === 0 && s.layout === "title" ? { ...s, title: val } : s,
                      ),
                    }),
                    { coalesce: true },
                  );
                }}
              />
              {qualityReport && (
                <button
                  type="button"
                  class={`prism-slides-quality-pill is-clickable ${qualityReport.score >= 85 ? "is-great" : "is-good"}`}
                  title={t("slides.agentTraceBtnTooltip")}
                  onClick={() => setTraceModalOpen(true)}
                >
                  <SparklesIcon size={11} />
                  <span>{t("slides.qualityScore", { score: qualityReport.score })}</span>
                  {(qualityReport.issues?.length ?? 0) > 0 && (
                    <span class="prism-slides-quality-issue-cnt">
                      · {qualityReport.issues!.length}
                    </span>
                  )}
                </button>
              )}
              {qualityReport && (
                <span
                  class="prism-slides-pacing-pill"
                  title={t("slides.pacingSummaryLabel", {
                    est: qualityReport.estimatedTalkMinutes ?? 0,
                    target:
                      qualityReport.targetTalkMinutes ??
                      SLIDE_PRESETS[deck.preset]?.targetMinutes ??
                      15,
                  })}
                >
                  ~{qualityReport.estimatedTalkMinutes ?? 0}m /{" "}
                  {qualityReport.targetTalkMinutes ??
                    SLIDE_PRESETS[deck.preset]?.targetMinutes ??
                    15}
                  m
                </span>
              )}
            </>
          )}
        </div>

        {/* Center View Mode Switcher when a deck is open */}
        {deck && viewMode !== "home" && (
          <div class="prism-slides-view-switch" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "editor"}
              class={`prism-slides-view-btn${viewMode === "editor" ? " is-active" : ""}`}
              onClick={() => setViewMode("editor")}
            >
              {t("slides.viewEditorBtn")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "grid"}
              class={`prism-slides-view-btn${viewMode === "grid" ? " is-active" : ""}`}
              onClick={() => setViewMode("grid")}
            >
              {t("slides.viewGridBtn")}
            </button>
          </div>
        )}

        {/* Right Actions */}
        <div class="prism-slides-actions">
          {deck && viewMode !== "home" && (
            <>
              {/* Global Undo / Redo */}
              <div class="prism-slides-undo-group">
                <button
                  type="button"
                  class="prism-preview-btn is-sm is-icon-only"
                  disabled={undoStack.length === 0}
                  title={t("slides.undoTooltip")}
                  onClick={handleGlobalUndo}
                >
                  <UndoIcon size={12} />
                </button>
                <button
                  type="button"
                  class="prism-preview-btn is-sm is-icon-only"
                  disabled={redoStack.length === 0}
                  title={t("slides.redoTooltip")}
                  onClick={handleGlobalRedo}
                >
                  <span class="prism-slides-redo-flip">
                    <UndoIcon size={12} />
                  </span>
                </button>
              </div>

              {/* Quick Fetched Model & Reasoning Effort Switcher */}
              {availableModels.length > 0 && (
                <div class="prism-slides-menu-wrap">
                  <button
                    type="button"
                    class="prism-preview-btn is-sm prism-slides-model-btn"
                    title={t("slides.modelSwitchLabel")}
                    onClick={() => {
                      setModelMenuOpen((v) => !v);
                      setThemeMenuOpen(false);
                      setExportMenuOpen(false);
                    }}
                  >
                    <SparklesIcon size={11} />
                    <span class="prism-slides-model-btn-lbl">
                      {selectedModelMeta ? selectedModelMeta.model : t("slides.modelAutoDefault")}
                    </span>
                    {selectedEffort !== "auto" && (
                      <span class="prism-slides-model-effort-tag">{selectedEffort}</span>
                    )}
                    <ChevronDownIcon size={10} />
                  </button>
                  {modelMenuOpen && (
                    <div class="prism-slides-dropdown is-model-popover">
                      <div class="prism-slides-dropdown-title">{t("slides.studioModelLabel")}</div>
                      <div class="prism-slides-model-popover-list">
                        <button
                          type="button"
                          class={`prism-dropdown-item${selectedModelRoute === "__default__" ? " is-active" : ""}`}
                          onClick={() => {
                            setSelectedModelRoute("__default__");
                            setModelMenuOpen(false);
                          }}
                        >
                          {t("slides.modelAutoDefault")}
                        </button>
                        {availableModels.map((m) => (
                          <button
                            key={m.routeKey}
                            type="button"
                            class={`prism-dropdown-item${selectedModelRoute === m.routeKey ? " is-active" : ""}`}
                            onClick={() => {
                              setSelectedModelRoute(m.routeKey);
                              setModelMenuOpen(false);
                            }}
                          >
                            <span class="prism-slides-model-item-name">{m.model}</span>
                            <span class="prism-slides-model-item-prov">{m.providerName}</span>
                          </button>
                        ))}
                      </div>
                      <div class="prism-slides-dropdown-sep" />
                      <div class="prism-slides-dropdown-title">{t("slides.studioEffortLabel")}</div>
                      <div class="prism-slides-effort-chips">
                        {(["auto", "low", "medium", "high", "max"] as const).map((ef) => (
                          <button
                            key={ef}
                            type="button"
                            class={`prism-slides-effort-chip${selectedEffort === ef ? " is-active" : ""}`}
                            onClick={() => setSelectedEffort(ef)}
                          >
                            {ef === "auto" ? t("slides.effortAuto") : ef}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 6-Theme Visual Popover Picker + Custom Accent Swatches */}
              <div class="prism-slides-menu-wrap">
                <button
                  type="button"
                  class="prism-preview-btn is-sm"
                  title={t("slides.themeLabel")}
                  onClick={() => {
                    setThemeMenuOpen((v) => !v);
                    setModelMenuOpen(false);
                    setExportMenuOpen(false);
                  }}
                >
                  <span
                    class="prism-slides-swatch"
                    style={{
                      background: `#${activeThemeSpec.heroCanvasHex}`,
                      borderColor: `#${activeThemeSpec.accentHex}`,
                    }}
                  />
                  <span>{activeThemeSpec.name}</span>
                  <ChevronDownIcon size={10} />
                </button>
                {themeMenuOpen && (
                  <div class="prism-slides-dropdown is-theme-popover">
                    <div class="prism-slides-dropdown-title">{t("slides.themeLabel")}</div>
                    {SLIDE_THEME_ORDER.map((tid) => {
                      const spec = resolveEffectiveSlideTheme(tid, deck.customAccentHex);
                      const active = deck.theme === tid;
                      return (
                        <button
                          key={tid}
                          type="button"
                          class={`prism-slides-theme-option${active ? " is-active" : ""}`}
                          onClick={() => {
                            setTheme(tid);
                            setThemeMenuOpen(false);
                            commitDeckChange((prev) => ({ ...prev, theme: tid }));
                          }}
                        >
                          <span
                            class="prism-slides-swatch is-lg"
                            style={{
                              background: `#${spec.heroCanvasHex}`,
                              borderColor: `#${spec.accentHex}`,
                            }}
                          />
                          <div class="prism-slides-theme-option-txt">
                            <strong>{spec.name}</strong>
                            <span>{spec.tagline}</span>
                          </div>
                        </button>
                      );
                    })}
                    <div class="prism-slides-dropdown-sep" />
                    <div class="prism-slides-dropdown-title">{t("slides.customAccentLabel")}</div>
                    <div class="prism-slides-accent-row is-popover">
                      {SLIDE_ACCENT_SWATCHES.map((sw) => {
                        const active = (deck.customAccentHex ?? null) === sw.hex;
                        return (
                          <button
                            key={sw.id}
                            type="button"
                            class={`prism-slides-accent-dot${active ? " is-active" : ""}${sw.hex === null ? " is-default" : ""}`}
                            title={sw.name}
                            style={sw.hex ? { background: `#${sw.hex}` } : undefined}
                            onClick={() => {
                              const nextHex = sw.hex ?? undefined;
                              setCustomAccentHex(nextHex);
                              commitDeckChange((prev) => ({ ...prev, customAccentHex: nextHex }));
                            }}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Present Mode */}
              <button
                type="button"
                class="prism-preview-btn is-sm"
                onClick={() => setViewMode("present")}
              >
                <PresentationIcon size={12} />
                <span>{t("slides.presentBtn")}</span>
              </button>

              {/* Unified Export + Save to Zotero Popover */}
              <div class="prism-slides-menu-wrap">
                <button
                  type="button"
                  class="prism-preview-btn is-sm is-primary"
                  disabled={exporting}
                  onClick={() => {
                    setExportMenuOpen((v) => !v);
                    setModelMenuOpen(false);
                    setThemeMenuOpen(false);
                  }}
                >
                  <DownloadIcon size={12} />
                  <span>{exporting ? "…" : t("slides.exportBtn")}</span>
                  <ChevronDownIcon size={10} />
                </button>
                {exportMenuOpen && (
                  <div class="prism-slides-dropdown">
                    <button
                      type="button"
                      class="prism-dropdown-item"
                      onClick={() => handleExport("pptx")}
                    >
                      {t("slides.exportPptx")}
                    </button>
                    <button
                      type="button"
                      class="prism-dropdown-item"
                      onClick={() => handleExport("beamer_zip")}
                    >
                      {t("slides.exportBeamerZip")}
                    </button>
                    <button
                      type="button"
                      class="prism-dropdown-item"
                      onClick={() => handleExport("beamer_tex")}
                    >
                      {t("slides.exportBeamerTex")}
                    </button>
                    <button
                      type="button"
                      class="prism-dropdown-item"
                      onClick={() => handleExport("marp_md")}
                    >
                      {t("slides.exportMarpMd")}
                    </button>
                    <button
                      type="button"
                      class="prism-dropdown-item"
                      onClick={() => handleExport("speaker_script_md")}
                    >
                      {t("slides.exportSpeakerScript")}
                    </button>
                    <div class="prism-slides-dropdown-sep" />
                    <div class="prism-slides-dropdown-title">{t("slides.saveToZoteroBtn")}</div>
                    <button
                      type="button"
                      class="prism-dropdown-item"
                      onClick={() => handleSaveToZotero("pptx")}
                    >
                      {t("slides.saveZoteroPptx")}
                    </button>
                    <button
                      type="button"
                      class="prism-dropdown-item"
                      onClick={() => handleSaveToZotero("marp_md")}
                    >
                      {t("slides.saveZoteroMarp")}
                    </button>
                  </div>
                )}
              </div>
            </>
          )}

          {viewMode !== "home" && (
            <button
              type="button"
              class="prism-preview-btn is-sm"
              onClick={() => setViewMode("home")}
            >
              <PlusIcon size={12} />
              <span>{t("slides.newDeckBtn")}</span>
            </button>
          )}
        </div>
      </header>

      {/* Inline Approval Banner for Save Deck to Zotero (NFR-4) */}
      {zoteroProposal && (
        <div class="prism-slides-approval-banner">
          <ApprovalCard
            proposal={zoteroProposal}
            disabled={proposalBusy}
            onApprove={(proposalId, selectedItemIds, proposal) => {
              setProposalBusy(true);
              bridge.post({
                type: "ui:approveProposal",
                proposalId,
                selectedItemIds,
                proposal,
                libraryID,
              });
            }}
            onReject={(proposalId, proposal) => {
              setProposalBusy(true);
              bridge.post({
                type: "ui:rejectProposal",
                proposalId,
                proposal,
                libraryID,
              });
            }}
            onUndo={(proposalId, proposal) => {
              setProposalBusy(true);
              bridge.post({
                type: "ui:undoProposal",
                proposalId,
                proposal,
                libraryID,
              });
            }}
            onPreviewAnnotation={() => {}}
          />
          <button
            type="button"
            class="prism-slides-approval-dismiss"
            onClick={() => setZoteroProposal(null)}
            title={t("common.close")}
          >
            <CloseIcon size={13} />
          </button>
        </div>
      )}

      {/* Status Toast */}
      {statusNotice && (
        <div class="prism-export-toast is-ok" style={{ position: "fixed", bottom: "16px", right: "18px", zIndex: 90 }}>
          {statusNotice}
        </div>
      )}

      {/* ── Main Body Views ── */}
      {viewMode === "home" || !deck ? (
        <SlidesHomeHub
          sourcePapers={sourcePapers}
          onAddSourcePaper={(paper) =>
            setSourcePapers((prev) =>
              prev.some((p) => p.itemKey === paper.itemKey) || prev.length >= 5
                ? prev
                : [...prev, paper],
            )
          }
          onRemoveSourcePaper={(itemKey) =>
            setSourcePapers((prev) => prev.filter((p) => p.itemKey !== itemKey))
          }
          onRefreshZoteroSelection={() => bridge.post({ type: "ui:ready" })}
          paperSearchResults={paperSearchResults}
          paperSearching={paperSearching}
          onSearchPapers={handleSearchLibraryPapers}
          preset={preset}
          onPresetChange={setPreset}
          theme={theme}
          onThemeChange={setTheme}
          customAccentHex={customAccentHex}
          onCustomAccentHexChange={setCustomAccentHex}
          audienceTone={audienceTone}
          onAudienceToneChange={setAudienceTone}
          visualDensity={visualDensity}
          onVisualDensityChange={setVisualDensity}
          agentDepth={agentDepth}
          onAgentDepthChange={setAgentDepth}
          planFirst={planFirst}
          onPlanFirstChange={setPlanFirst}
          targetLanguage={targetLanguage}
          onTargetLanguageChange={setTargetLanguage}
          customInstructions={customInstructions}
          onCustomInstructionsChange={setCustomInstructions}
          availableModels={availableModels}
          selectedModelRoute={selectedModelRoute}
          onSelectedModelRouteChange={setSelectedModelRoute}
          selectedEffort={selectedEffort}
          onSelectedEffortChange={setSelectedEffort}
          generating={generating}
          progressPhase={progressPhase}
          progressDetail={progressDetail}
          progressPercent={progressPercent}
          progressSteps={progressSteps}
          liveReasoning={liveReasoning}
          livePlanPreview={livePlanPreview}
          liveCritiquePreview={liveCritiquePreview}
          elapsedSec={elapsedSec}
          generateError={generateError}
          privacyBlocked={privacyBlocked}
          pendingPlan={pendingPlan}
          pendingPlanFigures={pendingPlanFigures}
          onUpdatePendingPlan={setPendingPlan}
          onDiscardPendingPlan={() => {
            setPendingPlan(null);
            setPendingPlanFigures([]);
          }}
          onStartGenerate={handleStartLauncherRun}
          onBuildFromApprovedPlan={handleBuildFromApprovedPlan}
          onCancelGenerate={handleCancelGenerate}
          activeDeck={deck}
          onBackToEditor={() => setViewMode("editor")}
          history={history}
          onOpenDeck={(deckId) => bridge.post({ type: "ui:loadSlideDeckHistory", deckId })}
          onDuplicateDeck={(deckId) =>
            bridge.post({ type: "ui:duplicateSlideDeckHistory", deckId })
          }
          onDeleteDeck={(deckId) =>
            bridge.post({ type: "ui:deleteSlideDeckHistory", deckId })
          }
        />
      ) : viewMode === "grid" ? (
        <SlidesGridSorter
          deck={deck}
          activeSlideIndex={activeSlideIndex}
          issuesBySlideId={issuesBySlideId}
          onSelectSlide={(idx, openEd) => {
            setActiveSlideIndex(idx);
            if (openEd) setViewMode("editor");
          }}
          onReorderSlide={handleReorderSlide}
          onDuplicateSlide={handleDuplicateSlide}
          onDeleteSlide={handleDeleteSlide}
          onAddSlide={handleAddBlankSlide}
        />
      ) : (
        /* ── 3-Pane Studio Editor Workspace ── */
        <div class="prism-slides-workspace">
          {/* Left Filmstrip / Outline Sidebar with Drag-and-Drop Reordering */}
          <aside class="prism-slides-filmstrip" aria-label={t("slides.filmstripAria")}>
            <div class="prism-slides-filmstrip-head">
              <div class="prism-slides-rail-switch" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftRailMode === "thumbs"}
                  class={`prism-slides-rail-btn${leftRailMode === "thumbs" ? " is-active" : ""}`}
                  onClick={() => setLeftRailMode("thumbs")}
                >
                  {t("slides.railThumbs")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftRailMode === "outline"}
                  class={`prism-slides-rail-btn${leftRailMode === "outline" ? " is-active" : ""}`}
                  onClick={() => setLeftRailMode("outline")}
                >
                  {t("slides.railOutline")}
                </button>
              </div>
              <button
                type="button"
                class="prism-preview-btn is-sm is-icon-only"
                title={t("slides.addSlideBtn")}
                onClick={handleAddBlankSlide}
              >
                <PlusIcon size={12} />
              </button>
            </div>
            {leftRailMode === "outline" ? (
              <div class="prism-slides-outline-list">
                {deck.slides.map((s, idx) => {
                  const isActive = idx === activeSlideIndex;
                  const sIssues = issuesBySlideId.get(s.id) ?? [];
                  const geom = qualityReport?.slideGeometries?.[idx];
                  const isDropTarget =
                    filmDropIdx === idx && filmDragIdx !== null && filmDragIdx !== idx;
                  return (
                    <div
                      key={s.id}
                      draggable
                      class={`prism-slides-outline-row${isActive ? " is-active" : ""}${filmDragIdx === idx ? " is-dragging" : ""}${isDropTarget ? " is-drop-target" : ""}`}
                      onDragStart={(e) => {
                        setFilmDragIdx(idx);
                        e.dataTransfer?.setData("text/plain", String(idx));
                        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (filmDropIdx !== idx) setFilmDropIdx(idx);
                      }}
                      onDragLeave={() => {
                        if (filmDropIdx === idx) setFilmDropIdx(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (filmDragIdx !== null && filmDragIdx !== idx) {
                          handleReorderSlide(filmDragIdx, idx);
                        }
                        setFilmDragIdx(null);
                        setFilmDropIdx(null);
                      }}
                      onDragEnd={() => {
                        setFilmDragIdx(null);
                        setFilmDropIdx(null);
                      }}
                      onClick={() => setActiveSlideIndex(idx)}
                    >
                      <div class="prism-slides-outline-top">
                        <span class="prism-slides-thumb-num">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span class="prism-slides-outline-layout">
                          {LAYOUT_META[s.layout]?.shortLabel ?? s.layout}
                        </span>
                        <span class="prism-slides-thumb-pace">{getSlideSpeakingBadge(s)}</span>
                        {(sIssues.length > 0 || geom?.status === "overflow") && (
                          <span
                            class={`prism-slides-thumb-dot${sIssues.some((i) => i.severity === "warn") || geom?.status === "overflow" ? " is-warn" : ""}`}
                            title={
                              sIssues.length > 0
                                ? sIssues.map((i) => i.message).join("\n")
                                : t("slides.balanceOverflow")
                            }
                          />
                        )}
                      </div>
                      <div class="prism-slides-outline-title" title={s.title}>
                        {s.title}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div class="prism-slides-filmstrip-list">
                {deck.slides.map((s, idx) => {
                  const isActive = idx === activeSlideIndex;
                  const sIssues = issuesBySlideId.get(s.id) ?? [];
                  const isDropTarget =
                    filmDropIdx === idx && filmDragIdx !== null && filmDragIdx !== idx;
                  return (
                    <div
                      key={s.id}
                      draggable
                      class={`prism-slides-thumb-wrap${isActive ? " is-active" : ""}${filmDragIdx === idx ? " is-dragging" : ""}${isDropTarget ? " is-drop-target" : ""}`}
                      onDragStart={(e) => {
                        setFilmDragIdx(idx);
                        e.dataTransfer?.setData("text/plain", String(idx));
                        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (filmDropIdx !== idx) setFilmDropIdx(idx);
                      }}
                      onDragLeave={() => {
                        if (filmDropIdx === idx) setFilmDropIdx(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (filmDragIdx !== null && filmDragIdx !== idx) {
                          handleReorderSlide(filmDragIdx, idx);
                        }
                        setFilmDragIdx(null);
                        setFilmDropIdx(null);
                      }}
                      onDragEnd={() => {
                        setFilmDragIdx(null);
                        setFilmDropIdx(null);
                      }}
                      onClick={() => setActiveSlideIndex(idx)}
                    >
                      <div class="prism-slides-thumb-top">
                        <span class="prism-slides-thumb-num">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span class="prism-slides-thumb-pace">{getSlideSpeakingBadge(s)}</span>
                        {sIssues.length > 0 && (
                          <span
                            class={`prism-slides-thumb-dot${sIssues.some((i) => i.severity === "warn") ? " is-warn" : ""}`}
                            title={sIssues.map((i) => i.message).join("\n")}
                          />
                        )}
                        <div class="prism-slides-thumb-btns" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            class="prism-slides-mini-icon"
                            disabled={idx === 0}
                            title={t("slides.moveUp")}
                            onClick={() => handleReorderSlide(idx, idx - 1)}
                          >
                            <ChevronUpIcon size={11} />
                          </button>
                          <button
                            type="button"
                            class="prism-slides-mini-icon"
                            disabled={idx === deck.slides.length - 1}
                            title={t("slides.moveDown")}
                            onClick={() => handleReorderSlide(idx, idx + 1)}
                          >
                            <ChevronDownIcon size={11} />
                          </button>
                          <button
                            type="button"
                            class="prism-slides-mini-icon"
                            title={t("slides.duplicateSlide")}
                            onClick={() => handleDuplicateSlide(idx)}
                          >
                            <CopyIcon size={11} />
                          </button>
                          <button
                            type="button"
                            class="prism-slides-mini-icon is-danger"
                            disabled={deck.slides.length <= 1}
                            title={t("common.delete")}
                            onClick={() => handleDeleteSlide(idx)}
                          >
                            <TrashIcon size={11} />
                          </button>
                        </div>
                      </div>
                      <div class="prism-slides-thumb-preview">
                        <SlideCanvas
                          slide={s}
                          deck={deck}
                          slideIndex={idx}
                          totalSlides={deck.slides.length}
                          mini
                        />
                      </div>
                      <div class="prism-slides-thumb-layout">
                        {LAYOUT_META[s.layout]?.shortLabel ?? s.layout}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>

          {/* Center 16:9 Editable Stage + Collapsible Speaker Notes & Quick Refine Dock */}
          <main class="prism-slides-center">
            <div class="prism-slides-stage-host">
              {/* Floating Stage Contextual Quick-Bar */}
              {activeSlide && (
                <div class="prism-slides-stage-floatbar">
                  <div class="prism-slides-floatbar-left">
                    <span class="prism-slides-floatbar-badge">
                      #{activeSlideIndex + 1} · {LAYOUT_META[activeSlide.layout]?.label ?? activeSlide.layout}
                    </span>
                    {activeSlideGeometry && (
                      <span
                        class={`prism-slides-floatbar-balance is-${activeSlideGeometry.status}`}
                        title={t("slides.visualBalanceLabel", {
                          pct: Math.round(activeSlideGeometry.fillRatio * 100),
                        })}
                      >
                        <span class="prism-slides-floatbar-dot" />
                        <span>
                          {activeSlideGeometry.status === "overflow"
                            ? t("slides.balanceOverflow")
                            : activeSlideGeometry.status === "dense"
                              ? t("slides.balanceDense")
                              : activeSlideGeometry.status === "sparse"
                                ? t("slides.balanceSparse")
                                : t("slides.balanceOptimal")}
                        </span>
                        <span class="is-pct">
                          {Math.round(activeSlideGeometry.fillRatio * 100)}%
                        </span>
                      </span>
                    )}
                  </div>
                  <div class="prism-slides-floatbar-actions">
                    <button
                      type="button"
                      class="prism-slides-floatbar-btn is-accent"
                      disabled={agentRunning}
                      onClick={() =>
                        handleSendAgentMessage(
                          activeSlideGeometry?.status === "overflow"
                            ? `Slide ${activeSlideIndex + 1} has high visual overflow (${Math.round(activeSlideGeometry.fillRatio * 100)}% fill). Tighten bullets, shorten the headline to ≤12 words, move nuances to speakerNotes, and keep visual fill around 65–75%.`
                            : activeSlideIssues.length > 0
                              ? activeSlideIssues[0]!.suggestedPrompt
                              : `Polish Slide ${activeSlideIndex + 1} to keynote-level executive clarity: sharpen the assertion headline, ensure visual variety and clean whitespace, and verify citations from the source paper.`,
                        )
                      }
                    >
                      <SparklesIcon size={11} />
                      <span>{t("slides.floatPolishBtn")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-slides-floatbar-btn"
                      title={t("slides.duplicateSlide")}
                      onClick={() => handleDuplicateSlide(activeSlideIndex)}
                    >
                      <CopyIcon size={11} />
                    </button>
                    <button
                      type="button"
                      class="prism-slides-floatbar-btn"
                      title={t("slides.addSlideBtn")}
                      onClick={handleAddBlankSlide}
                    >
                      <PlusIcon size={11} />
                    </button>
                    <button
                      type="button"
                      class="prism-slides-floatbar-btn is-danger"
                      disabled={deck.slides.length <= 1}
                      title={t("common.delete")}
                      onClick={() => handleDeleteSlide(activeSlideIndex)}
                    >
                      <TrashIcon size={11} />
                    </button>
                  </div>
                </div>
              )}

              {activeSlide && (
                <div
                  class={`prism-slides-stage-aspect${stageZoom !== "fit" ? ` zoom-${stageZoom}` : ""}`}
                >
                  <SlideCanvas
                    slide={activeSlide}
                    deck={deck}
                    slideIndex={activeSlideIndex}
                    totalSlides={deck.slides.length}
                    editable
                    onPatchSlide={(patch) => handlePatchActiveSlide(patch)}
                    onCitationClick={handleCitationClick}
                    onPickFigure={() => setInspectorTab("figures")}
                  />
                </div>
              )}

              <div class="prism-slides-stage-controls">
                <div class="prism-slides-nav-bar">
                  <button
                    type="button"
                    class="prism-preview-btn is-sm"
                    disabled={activeSlideIndex <= 0}
                    onClick={() => setActiveSlideIndex((i) => Math.max(0, i - 1))}
                  >
                    <ChevronLeftIcon size={12} />
                    <span>{t("slides.prevSlide")}</span>
                  </button>
                  <span class="prism-slides-nav-pos">
                    {activeSlideIndex + 1} / {deck.slides.length}
                  </span>
                  <button
                    type="button"
                    class="prism-preview-btn is-sm"
                    disabled={activeSlideIndex >= deck.slides.length - 1}
                    onClick={() =>
                      setActiveSlideIndex((i) => Math.min(deck.slides.length - 1, i + 1))
                    }
                  >
                    <span>{t("slides.nextSlide")}</span>
                    <ChevronRightIcon size={12} />
                  </button>
                </div>

                <div class="prism-slides-zoom-pills">
                  {(["fit", 85, 100, 115] as const).map((z) => (
                    <button
                      key={String(z)}
                      type="button"
                      class={`prism-slides-zoom-btn${stageZoom === z ? " is-active" : ""}`}
                      onClick={() => setStageZoom(z)}
                    >
                      {z === "fit" ? t("slides.zoomFit") : `${z}%`}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {activeSlide && (
              <div class={`prism-slides-bottom-dock${notesCollapsed ? " is-collapsed" : ""}`}>
                {/* Quick Single-Slide AI Refine Bar */}
                <div class="prism-slides-regen-row">
                  <span class="prism-slides-regen-icon">
                    <SparklesIcon size={13} />
                  </span>
                  <input
                    type="text"
                    class="prism-slides-regen-input"
                    value={regenPrompt}
                    placeholder={t("slides.regenPlaceholder", { num: activeSlideIndex + 1 })}
                    disabled={regeneratingSlideId !== null}
                    onInput={(e) => setRegenPrompt((e.target as HTMLInputElement).value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleRegenerateActiveSlide();
                      }
                    }}
                  />
                  <button
                    type="button"
                    class="prism-preview-btn is-sm is-primary"
                    disabled={!regenPrompt.trim() || regeneratingSlideId !== null}
                    onClick={() => handleRegenerateActiveSlide()}
                  >
                    {regeneratingSlideId
                      ? t("slides.regeneratingBtn")
                      : t("slides.regenerateSlideBtn")}
                  </button>
                </div>

                {regenPrivacyBlocked && (
                  <div class="prism-slides-inline-privacy">
                    <span>
                      {t("slides.privacyBlockedDesc", {
                        provider: `${regenPrivacyBlocked.providerName} (${regenPrivacyBlocked.model})`,
                      })}
                    </span>
                    {regenPrivacyBlocked.localProviders.map((lp) => (
                      <button
                        key={lp.id}
                        type="button"
                        class="prism-preview-btn is-sm is-primary"
                        onClick={() =>
                          handleRegenerateActiveSlide({ providerId: lp.id, model: lp.model })
                        }
                      >
                        {lp.name} ({lp.model})
                      </button>
                    ))}
                  </div>
                )}

                {/* Collapsible Speaker Notes & Pacing Header */}
                <div class="prism-slides-notes-wrap">
                  <div class="prism-slides-notes-head">
                    <button
                      type="button"
                      class="prism-slides-notes-toggle"
                      onClick={() => setNotesCollapsed((v) => !v)}
                    >
                      <NoteIcon size={11} />
                      <span>{t("slides.speakerNotesLabel")}</span>
                      {notesCollapsed ? (
                        <ChevronUpIcon size={11} />
                      ) : (
                        <ChevronDownIcon size={11} />
                      )}
                    </button>
                    <div class="prism-slides-notes-telemetry">
                      <span>
                        {t("slides.notesStatsLabel", {
                          words: countNotesWords(activeSlide.speakerNotes),
                          pace: getSlideSpeakingBadge(activeSlide),
                        })}
                      </span>
                      {activeSlide.speakerNotes.trim() && (
                        <button
                          type="button"
                          class="prism-slides-mini-icon"
                          title={t("slides.copyNotesBtn")}
                          onClick={() => {
                            bridge.post({ type: "ui:copyText", text: activeSlide.speakerNotes });
                            showNotice(t("slides.copiedNotesNotice"));
                          }}
                        >
                          <CopyIcon size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                  {!notesCollapsed && (
                    <textarea
                      class="prism-slides-notes-input"
                      rows={2}
                      value={activeSlide.speakerNotes}
                      placeholder={t("slides.speakerNotesPlaceholder")}
                      onInput={(e) =>
                        handlePatchActiveSlide(
                          { speakerNotes: (e.target as HTMLTextAreaElement).value },
                          true,
                        )
                      }
                    />
                  )}
                </div>
              </div>
            )}
          </main>

          {/* Right Panel: Agent / Content Inspector / Figures */}
          {activeSlide && (
            <aside
              class={`prism-slides-inspector${inspectorTab === "agent" ? " is-agent-tab" : ""}`}
            >
              <div class="prism-slides-inspector-tabs">
                <button
                  type="button"
                  class={`prism-slides-tab-btn${inspectorTab === "agent" ? " is-active" : ""}`}
                  onClick={() => setInspectorTab("agent")}
                >
                  <MessageSquareIcon size={12} />
                  <span>{t("slides.inspectorAgentTab")}</span>
                </button>
                <button
                  type="button"
                  class={`prism-slides-tab-btn${inspectorTab === "content" ? " is-active" : ""}`}
                  onClick={() => setInspectorTab("content")}
                >
                  <EditIcon size={12} />
                  <span>{t("slides.inspectorContentTab")}</span>
                  {activeSlideIssues.length > 0 && (
                    <span class="prism-slides-tab-badge">{activeSlideIssues.length}</span>
                  )}
                </button>
                <button
                  type="button"
                  class={`prism-slides-tab-btn${inspectorTab === "figures" ? " is-active" : ""}`}
                  onClick={() => setInspectorTab("figures")}
                >
                  <ImageIcon size={12} />
                  <span>
                    {t("slides.inspectorFiguresTab")} ({deck.figures.length})
                  </span>
                </button>
              </div>

              {inspectorTab === "agent" ? (
                <SlidesAgentPanel
                  deck={deck}
                  activeSlideIndex={activeSlideIndex}
                  activeSlideIssues={activeSlideIssues}
                  messages={deck.agentMessages ?? []}
                  agentInput={agentInput}
                  onAgentInputChange={setAgentInput}
                  agentRunning={agentRunning}
                  agentPhase={agentPhase}
                  agentDetail={agentDetail}
                  agentLiveReasoning={agentLiveReasoning}
                  agentLiveTools={agentLiveTools}
                  agentElapsedSec={agentElapsedSec}
                  agentPrivacyBlocked={agentPrivacyBlocked}
                  canUndoTurn={(msgId) => agentUndoMapRef.current.has(msgId)}
                  onSendMessage={handleSendAgentMessage}
                  onStopAgent={handleStopAgentChat}
                  onClearChat={handleClearAgentChat}
                  onUndoTurn={handleUndoAgentTurn}
                  onJumpToSlide={(idx) => setActiveSlideIndex(idx)}
                  onJumpToCitation={handleCitationClick}
                  onOpenUrl={(url) => bridge.post({ type: "ui:openUrl", url })}
                  onCopyText={(text) => bridge.post({ type: "ui:copyText", text })}
                />
              ) : inspectorTab === "content" ? (
                <SlidesInspectorPanel
                  deck={deck}
                  slide={activeSlide}
                  slideIndex={activeSlideIndex}
                  slideIssues={activeSlideIssues}
                  slideGeometry={activeSlideGeometry}
                  onPatchSlide={(patch) => handlePatchActiveSlide(patch)}
                  onPatchDeck={(updater) => commitDeckChange(updater, { coalesce: true })}
                  onOpenFiguresTab={() => setInspectorTab("figures")}
                  onFixWithAgent={(prompt) => handleSendAgentMessage(prompt)}
                />
              ) : (
                <SlidesFiguresPanel
                  deck={deck}
                  slide={activeSlide}
                  pickerPaperKey={pickerPaperKey}
                  onPickerPaperKeyChange={setPickerPaperKey}
                  pickerPage={pickerPage}
                  pickerTotalPages={pickerTotalPages}
                  pickerDataUrl={pickerDataUrl}
                  pickerLoading={pickerLoading}
                  detectedPageFigures={detectedPageFigures}
                  autoDetecting={autoDetecting}
                  cropBox={cropBox}
                  onCropBoxChange={setCropBox}
                  cropLabel={cropLabel}
                  onCropLabelChange={setCropLabel}
                  cropping={cropping}
                  onAssignFigure={handleAssignFigure}
                  onLoadPdfPage={handleLoadPdfPage}
                  onAutoDetectPage={handleAutoDetectPage}
                  onApplyManualCrop={handleApplyCrop}
                />
              )}
            </aside>
          )}
        </div>
      )}

      {/* Centered PPTEval Quality Audit & Agent Execution Trace Modal */}
      {traceModalOpen && deck && qualityReport && (
        <SlidesTraceModal
          deck={deck}
          qualityReport={qualityReport}
          onClose={() => setTraceModalOpen(false)}
          onJumpToSlide={(idx) => {
            setActiveSlideIndex(idx);
            setViewMode("editor");
          }}
          onFixIssueWithAgent={handleFixIssueWithAgent}
        />
      )}
    </div>
  );
}

export function SlidesApp(): JSX.Element {
  const bridge = useMemo(() => createSlidesBridge(), []);
  const [locale, setLocale] = useState<ResolvedUiLocale>("en-US");

  useEffect(() => {
    const unsub = bridge.subscribe((msg: HostToUiMessage) => {
      if (msg.type === "host:init") {
        applyThemeSnapshot(msg.theme);
        applyFontVars(msg.fontSize, msg.uiFontSize);
        const pref: UiLocalePreference = sanitizeUiLocalePreference(msg.uiLocale);
        setLocale(resolveUiLocale(pref, msg.zoteroLocale));
      } else if (msg.type === "host:themeUpdated") {
        applyThemeSnapshot(msg.theme);
      } else if (msg.type === "host:providersUpdated") {
        applyFontVars(msg.fontSize, msg.uiFontSize);
        const pref: UiLocalePreference = sanitizeUiLocalePreference(msg.uiLocale);
        setLocale(resolveUiLocale(pref, msg.zoteroLocale));
      }
    });
    return unsub;
  }, [bridge]);

  return (
    <I18nProvider locale={locale}>
      <SlidesStudioInner bridge={bridge} />
    </I18nProvider>
  );
}
