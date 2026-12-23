import type { JSX } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  computeActiveStreamElapsedMs,
  finalizeRunningTools,
  materializeEphemeralMediaOnStore,
  upsertClarificationList,
  upsertProposalList,
  upsertToolActivity,
} from "../core/chat/activeStream";
import {
  getDistanceFromBottom,
  resolveScrollStateAfterScroll,
  shouldDisengageOnWheelUp,
  STREAMING_SCROLL_TO_BOTTOM_BUTTON_PX,
  SCROLL_TO_BOTTOM_BUTTON_PX,
} from "../core/chat/autoScroll";
import { computeEffectivePaperTokenBudget } from "../core/chat/compaction";
import {
  canAutoDrainSessionQueue,
  clearSessionQueue,
  clearStoreQueues,
  DEFAULT_SEND_WHILE_STREAMING_MODE,
  dequeueNextSessionMessage,
  enqueueSessionMessage,
  getSessionQueue,
  moveQueuedMessageUp,
  pauseSessionQueue,
  removeQueuedMessage,
  resumeSessionQueue,
  sanitizeSendWhileStreamingMode,
  summarizeQueuedAttachments,
  type ChatMessageQueuesMap,
  type QueuedChatMessage,
} from "../core/chat/messageQueue";
import { exportSessionToMarkdown } from "../core/chat/serialization";
import { filterSlashPickerCommands } from "../core/skills";
import {
  extractChatTurnNavItems,
  type ChatTurnNavItem,
} from "../core/chat/turnNavigation";
import {
  activateNodePath,
  appendCompactionCheckpoint,
  appendNode,
  attachProposalToNodeInStore,
  buildLlmHistoryFromPath,
  collectBranchSandboxFiles,
  createEmptySession,
  createEmptyStore,
  createRegenerateBranch,
  deleteSessionsFromStore,
  deleteSideQuestionThreadInStore,
  editUserMessageAsBranch,
  estimateActivePathTokens,
  extractChatOutlineItems,
  getActivePath,
  getNodeMarkdownText,
  getPathToNode,
  getSiblingInfo,
  renameSessionInStore,
  replaceClarificationInStore,
  replaceProposalInStore,
  resolveAutoCompactContextTokens,
  shouldAutoCompactBranch,
  upsertSideQuestionThreadInStore,
  sortChatSessions,
  switchBranch,
  toggleNodePinInStore,
  toggleSessionPin,
  updateNode,
  withMarkdownText,
} from "../core/chat/tree";
import type { CommandPaletteItem } from "../core/commandPalette";
import { PLUGIN_NAME } from "../core/config";
import {
  deduplicateExternalFiles,
  deduplicateMediaAttachments,
  isDuplicateSelection,
  resolveAllowedDropEffect,
} from "../core/dropParser";
import {
  createTranslator,
  getReasoningEffortHint,
  getReasoningEffortLabel,
  getLocalizedSkillDisplay,
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type UiLocalePreference,
} from "../core/i18n";
import {
  activateInChatFindMatch,
  applyInChatFindHighlights,
  clearInChatFindHighlights,
  extractSeedQueryFromSelection,
  isInChatFindAgainShortcut,
  isInChatFindShortcut,
  stepInChatMatchIndex,
} from "../core/inChatFind";
import {
  DEFAULT_RESEARCH_PERSONA,
  resolveActivePersonaForContext,
  summarizeActivePersonaTooltip,
} from "../core/persona";
import {
  buildAttachedClipboardMention,
  scrubClipboardText,
} from "../core/contextFallback";
import { shouldAutoLaunchWelcome, type TourOverlayPhase } from "../core/onboardingTour";
import {
  inferPinnedModelBadge,
  isModelRoutePinned,
  MAX_PINNED_MODELS,
  togglePinnedModelRoute,
} from "../core/pinnedModels";
import {
  buildAssistantQuoteAttachment,
  buildPromotedSideTurnsForMainChat,
  buildSideQuestionSessionTitle,
} from "../core/selectionSideQuestion";
import {
  getDefaultSynthesisStarters,
  resolveEffectivePaperStarters,
} from "../core/starterPrompts";
import { formatSpendUsd } from "../core/spendTracker";
import {
  clampAutoCompactThresholdPct,
  clampFontSize,
  clampUiFontSize,
  DEFAULT_AUTO_COMPACT_THRESHOLD_PCT,
  formatCompactModelName,
  isLocalEndpointUrl,
  resolveEffectiveContextTokens,
  resolveSelectorModelsForProfile,
} from "../core/providers/catalog";
import {
  BRIDGE_CHANNEL,
  WORKSPACE_STORE_KEY,
  type AcademicCopyFormat,
  type AnnotationSearchQuery,
  type AnnotationSearchResult,
  type ApprovalProposal,
  type AttachedContextItem,
  type BilingualExportFormat,
  type BilingualExportScope,
  type BilingualPageTranslation,
  type BilingualPrivacyBlocked,
  type BilingualReaderConfig,
  type BilingualTranslationEngineId,
  type AttachedExternalFile,
  type AttachedMentionContext,
  type AttachedQuoteItem,
  type AttachedSlashCommand,
  type ChatExportFormat,
  type ChatExportScope,
  type ChatNode,
  type ChatScope,
  type ChatSearchHitGroup,
  type ChatSearchScopeFilter,
  type ChatSearchStats,
  type ChatSession,
  type ClarificationAnswer,
  type ClarificationRequest,
  type ChatStreamRequest,
  type ChatSyncStatus,
  type CitationAnchor,
  type ContentPart,
  type ControlledAutoTagProgressPhase,
  type GeneratedFileOutput,
  type GeneratedImageOutput,
  type ContradictionDraftKind,
  type ContradictionRadarExportFormat,
  type ContradictionRadarMatrixHint,
  type ContradictionRadarReport,
  type CodeBridgeExportFormat,
  type CodeBridgePrivacyBlocked,
  type CodeBridgeProgressPhase,
  type CodeBridgeReport,
  type DeepResearchExportFormat,
  type DeepResearchExternalPaperCandidate,
  type DeepResearchLauncherPreset,
  type DeepResearchOutputFormat,
  type DeepResearchPlan,
  type DeepResearchPrivacyBlocked,
  type DeepResearchReport,
  type DeepResearchScope,
  type DeepResearchStage,
  type DeepResearchSubQuestion,
  type DeepResearchTraceStep,
  type EcosystemStateSnapshot,
  type HostToUiMessage,
  type LibraryCollectionOption,
  type MathAuditPrivacyBlocked,
  type MathAuditProgressPhase,
  type MathTableAuditExportFormat,
  type MathTableAuditReport,
  type MentionCandidate,
  type PaperChatStore,
  type PaperDiffPayload,
  type PaperDiffPrivacyBlocked,
  type PaperDiffProgressPhase,
  type PreprintUpgradeProgressPhase,
  type ReadingQueueItem,
  type GuidedReadPrivacyBlocked,
  type GuidedReadProgressPhase,
  type ReadingPathPayload,
  type ReadingPathPrivacyBlocked,
  type ReadingPathProgressPhase,
  type ReadingPathStep,
  type ReadingQueueProgressPhase,
  type ResearchGapsExportFormat,
  type ResearchGapsPayload,
  type ResearchGapsPrivacyBlocked,
  type ResearchGapsProgressPhase,
  type PaperTriageOptions,
  type PaperTriagePreflightPayload,
  type PaperTriageProgress,
  type PinnedModelBadge,
  type PinnedModelRoute,
  type PrismSkill,
  type PrivacyBlockedEvent,
  type ProviderCategory,
  type ProviderProfileSummary,
  type ReadingContextSnapshot,
  type ReasoningEffort,
  type ResearchCanvasSeedPayload,
  type CollectionMemoryDraftInput,
  type CollectionMemoryExportFormat,
  type CollectionMemoryStore,
  type DiagnosticsReportSnapshot,
  type ResearchPersonaConfig,
  type SamplingParameters,
  type SamplingPresetId,
  type SendWhileStreamingMode,
  type SettingsTabId,
  type SavedSideQuestionThread,
  type SideQuestionContinueMode,
  type SideQuestionExchangeTurn,
  type SideQuestionMode,
  type SideQuestionPrivacyBlocked,
  type SkillRibbonLayout,
  type SlashCommandCandidate,
  type SpendDashboardSnapshot,
  type StarterPromptItem,
  type StorageMode,
  type StreamStatusPhase,
  type ThemeSnapshot,
  type ToolActivityRecord,
  type ToyReproExportFormat,
  type ToyReproNotebookPayload,
  type ToyReproProgressPhase,
  type UiSourceKind,
  type UiToHostMessage,
  type VisualPreviewItem,
  type VisualPreviewPayload,
  type WebAiTargetId,
  type XRayAnalysisPayload,
  type XRayKind,
  type XRayPrivacyBlocked,
  type XRayProgressPhase,
  type XRayRunRequest,
} from "../core/types";
import { DEFAULT_WEB_AI_HANDOFF_CONFIG, getWebAiTargetLabel } from "../core/webAiHandoff";
import {
  buildVisualPreviewPayload,
  normalizeVisualPreviewGallery,
} from "../core/visualPreviewGallery";
import {
  createUuid,
  DEFAULT_TOGGLE_SHORTCUT,
  estimateTokens,
  isToggleSidebarShortcut,
  normalizeShortcutSpec,
} from "../core/uiHelpers";
import { BILINGUAL_TARGET_LANGUAGES } from "../core/bilingualReader";
import {
  buildMemoryDraftFromChatNode,
  buildMemoryDraftsFromContradictionRadar,
  buildMemoryDraftsFromMathAudit,
  buildMemoryDraftsFromResearchGaps,
  createEmptyCollectionMemoryStore,
  resolveActiveCollectionMemoryIndicator,
} from "../core/collectionMemory";
import { buildPaperDiffCanvasSeed } from "../core/paperDiff";
import { buildResearchGapsCanvasSeed } from "../core/researchGaps";
import {
  buildCodeRepoPanelNodeId,
  CODE_REPO_PANEL_SESSION_ID,
  findLatestCodeBridgeReportInStore,
  isCodeRepoPanelNodeId,
  loadCachedCodeRepoReport,
  parseCodeRepoPanelPaperKey,
  pruneEmptyAssistantNode,
  saveCachedCodeRepoReport,
  shouldAutoStartCodeRepoAnalysis,
  toggleSidebarWorkspaceMode,
  type SidebarWorkspaceMode,
} from "../core/sidebarWorkspace";
import { AnnotationSearchDrawer } from "./components/AnnotationSearchDrawer";
import { BilingualReaderPanel } from "./components/BilingualReaderPanel";
import { ChatSearchDrawer } from "./components/ChatSearchDrawer";
import { ChatTurnNavigator } from "./components/ChatTurnNavigator";
import { CodeRepoPanel } from "./components/CodeRepoPanel";
import { CollectionMemoryDrawer } from "./components/CollectionMemoryDrawer";
import {
  checkSamplingBypassedByReasoning,
  SAMPLING_PRESET_TEMPERATURES,
  samplingParametersToPresetId,
  samplingPresetToParameters,
} from "../core/sampling";
import { CommandPaletteModal } from "./components/CommandPaletteModal";
import { ComposerTuningPopover } from "./components/ComposerTuningPopover";
import { DiagnosticsReportModal } from "./components/DiagnosticsReportModal";
import {
  DeepResearchModal,
  type DeepResearchCollectionOption,
} from "./components/DeepResearchModal";
import { OCR_CONFIRMATION_PAGE_THRESHOLD } from "../core/pdfOcr";
import { ContextBudgetBar, ScopeHeader } from "./components/ContextBar";
import { PaperTriageCard } from "./components/PaperTriageCard";
import {
  SelectionActionPopover,
  type AssistantSelectionPayload,
} from "./components/SelectionActionPopover";
import { SideQuestionDrawer } from "./components/SideQuestionDrawer";
import { VisionOcrBanner } from "./components/VisionOcrBanner";
import { exportSvgElementToDataUrl } from "./components/DiagramRenderer";
import {
  ArrowDownIcon,
  BenchmarkIcon,
  BookmarkIcon,
  CanvasIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ClipboardIcon,
  CloseIcon,
  CloudCheckIcon,
  CommandIcon,
  CropIcon,
  DeepResearchIcon,
  EditIcon,
  ExternalWindowIcon,
  FieldPulseIcon,
  FileTextIcon,
  GlobeIcon,
  HighlighterIcon,
  HistoryIcon,
  LanguagesIcon,
  ListOutlineIcon,
  MoreHorizontalIcon,
  NetworkIcon,
  PinIcon,
  PlusIcon,
  PresentationIcon,
  PrismIcon,
  QueueIcon,
  RouteIcon,
  SearchIcon,
  SendIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SparklesIcon,
  StarIcon,
  StopIcon,
  StudiosGridIcon,
  TableIcon,
  CompassGapIcon,
  TrashIcon,
  ZapIcon,
} from "./components/Icons";
import { ImageLightbox, type LightboxImage } from "./components/ImageLightbox";
import { InChatFindBar } from "./components/InChatFindBar";
import {
  handledDropEvents,
  isInternalTipTapDragActive,
  MarkdownComposer,
  processExternalFiles,
  type ComposerFocusHandle,
  type DraftMediaAttachment,
  type DropZoteroPayload,
} from "./components/MarkdownComposer";
import {
  formatSkillCategoryBadge,
  matchAutoTriggerSkills,
} from "../core/skills";
import { MessageBubble } from "./components/MessageBubble";
import { QuickSkillRibbon } from "./components/QuickSkillRibbon";
import { SkillEditorModal } from "./components/SkillEditorModal";
import { WelcomeTourOverlay } from "./components/WelcomeTourOverlay";
import { I18nProvider } from "./i18nContext";

const EMPTY_CONTEXT: ReadingContextSnapshot = {
  source: "empty",
  itemKey: null,
  attachmentKey: null,
  title: null,
  authorsSummary: null,
  year: null,
  collectionName: null,
  currentPage: null,
  totalPages: null,
  estimatedPaperTokens: 0,
  selectedText: null,
};

const URL_PARAMS = new URLSearchParams(window.location.search);
const BRIDGE_SOURCE_KIND: UiSourceKind =
  URL_PARAMS.get("slot") === "library" ? "library" : "reader";
const BRIDGE_TOKEN = URL_PARAMS.get("token") ?? undefined;

function postToHost(message: UiToHostMessage): void {
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        {
          ...message,
          sourceKind: BRIDGE_SOURCE_KIND,
          token: BRIDGE_TOKEN,
        },
        "*",
      );
    }
  } catch {
    // Standalone browser preview fallback
  }
}

function applyThemeSnapshot(theme: ThemeSnapshot): void {
  const root = document.documentElement;
  root.dataset.colorScheme = theme.colorScheme;
  root.style.colorScheme = theme.colorScheme;
  for (const [name, value] of Object.entries(theme.vars)) {
    root.style.setProperty(name, value);
  }
}

function applyFontSize(fontSize: number): void {
  document.documentElement.style.setProperty("--prism-font-size", `${clampFontSize(fontSize)}px`);
}

function applyUiFontSize(uiFontSize: number): void {
  const clamped = clampUiFontSize(uiFontSize);
  const root = document.documentElement;
  root.style.setProperty("--prism-ui-font-size", `${clamped}px`);
  root.style.setProperty("--prism-ui-scale", String(clamped / 13));
}

function countSessionBranches(session: ChatSession): number {
  let branches = 0;
  if (session.rootNodeIds.length > 1) {
    branches += session.rootNodeIds.length - 1;
  }
  for (const node of Object.values(session.nodes)) {
    if (node.childrenIds.length > 1) {
      branches += node.childrenIds.length - 1;
    }
  }
  return branches;
}

function parseDataUrlToImagePart(
  dataUrl: string,
): { mimeType: string; dataBase64: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match || !match[1] || !match[2]) {
    return null;
  }
  return { mimeType: match[1], dataBase64: match[2] };
}

interface CodeRepoWorkspaceEntry {
  paperKey: string;
  repoUrl?: string;
  focusHint?: string;
  report: CodeBridgeReport | null;
  loading: boolean;
  requestId: string | null;
  progress: {
    requestId: string;
    phase: CodeBridgeProgressPhase;
    detail?: string;
  } | null;
  error: string | null;
  privacyBlocked: CodeBridgePrivacyBlocked | null;
}

const INITIAL_VISIBLE_MESSAGES = 14;
const LOAD_MORE_MESSAGES_STEP = 20;

export function App(): JSX.Element {
  const [appVersion, setAppVersion] = useState<string>("");
  const [tourPhase, setTourPhase] = useState<TourOverlayPhase>("closed");
  const autoWelcomeCheckedRef = useRef<boolean>(false);
  const [platform, setPlatform] = useState<"mac" | "win" | "linux">("mac");
  const [toggleShortcut, setToggleShortcut] = useState<string>(DEFAULT_TOGGLE_SHORTCUT);
  const [storageMode, setStorageMode] = useState<StorageMode>("attachment");
  const [fontSize, setFontSize] = useState<number>(13);
  const [uiFontSize, setUiFontSize] = useState<number>(13);
  const [maxContextTokens, setMaxContextTokens] = useState<number>(0);
  const [showCostEstimates, setShowCostEstimates] = useState<boolean>(true);
  const [autoCompactEnabled, setAutoCompactEnabled] = useState<boolean>(true);
  const [autoCompactThresholdPct, setAutoCompactThresholdPct] = useState<number>(
    DEFAULT_AUTO_COMPACT_THRESHOLD_PCT,
  );
  const [skillRibbonVisible, setSkillRibbonVisible] = useState<boolean>(true);
  const [skillRibbonLayout, setSkillRibbonLayout] = useState<SkillRibbonLayout>("scroll");
  const [editingRibbonSkill, setEditingRibbonSkill] = useState<PrismSkill | null>(null);
  const [pendingRunSkillId, setPendingRunSkillId] = useState<string | null>(null);
  const [sendWhileStreamingMode, setSendWhileStreamingMode] = useState<SendWhileStreamingMode>(
    DEFAULT_SEND_WHILE_STREAMING_MODE,
  );
  const [researchPersona, setResearchPersona] = useState<ResearchPersonaConfig>(
    DEFAULT_RESEARCH_PERSONA,
  );
  const [collectionMemory, setCollectionMemory] = useState<CollectionMemoryStore>(() =>
    createEmptyCollectionMemoryStore(0),
  );
  const [memoryDrawerOpen, setMemoryDrawerOpen] = useState<boolean>(false);
  const [memoryDrawerInitialColKey, setMemoryDrawerInitialColKey] = useState<string | null>(null);
  const [memoryDrawerInitialDrafts, setMemoryDrawerInitialDrafts] =
    useState<CollectionMemoryDraftInput[] | null>(null);
  const [libraryCollections, setLibraryCollections] = useState<LibraryCollectionOption[]>([]);
  const [uiLocale, setUiLocale] = useState<UiLocalePreference>("auto");
  const [zoteroLocale, setZoteroLocale] = useState<string>("en-US");
  const resolvedLocale = resolveUiLocale(uiLocale, zoteroLocale);
  const tr = useMemo(() => createTranslator(resolvedLocale), [resolvedLocale]);
  const trRef = useRef(tr);
  trRef.current = tr;
  useEffect(() => {
    document.title = tr("sidebar.windowTitle");
    document.documentElement.lang = resolvedLocale;
  }, [resolvedLocale, tr]);
  const [starterPrompts, setStarterPrompts] = useState<StarterPromptItem[]>([]);
  const promptRecallIndexRef = useRef<number>(-1);
  const [storeReady, setStoreReady] = useState<boolean>(false);
  const [pendingAutoSelectionSend, setPendingAutoSelectionSend] = useState<{
    selection: AttachedContextItem;
    prompt: string;
  } | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== "undefined" && typeof navigator.onLine === "boolean"
      ? !navigator.onLine
      : false,
  );
  const [pendingDeleteSession, setPendingDeleteSession] = useState<{
    id: string;
    title: string;
    nodeCount: number;
    isLastSession: boolean;
    deleteAll?: boolean;
  } | null>(null);
  const [providers, setProviders] = useState<ProviderProfileSummary[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, string[]>>({});
  const [selectedEffortByProvider, setSelectedEffortByProvider] = useState<
    Record<string, ReasoningEffort>
  >({});

  const [showProviderMenu, setShowProviderMenu] = useState(false);
  const [showEffortMenu, setShowEffortMenu] = useState(false);
  const [showSendModeMenu, setShowSendModeMenu] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showTuningMenu, setShowTuningMenu] = useState(false);
  const [samplingPreset, setSamplingPreset] = useState<SamplingPresetId>("default");
  const [singleTurnIsolated, setSingleTurnIsolated] = useState(false);
  const [diagnosticsReport, setDiagnosticsReport] = useState<DiagnosticsReportSnapshot | null>(
    null,
  );
  const [showDiagnosticsModal, setShowDiagnosticsModal] = useState(false);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [showStudiosMenu, setShowStudiosMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showWebAiMenu, setShowWebAiMenu] = useState(false);
  const [mcpOAuthPendingIds, setMcpOAuthPendingIds] = useState<Record<string, boolean>>({});
  const pendingMcpRetryByServerRef = useRef<Record<string, string>>({});
  const [messageQueues, setMessageQueues] = useState<ChatMessageQueuesMap>({});
  const messageQueuesRef = useRef<ChatMessageQueuesMap>(messageQueues);
  messageQueuesRef.current = messageQueues;
  const autoDrainInFlightRef = useRef<string | null>(null);

  const [context, setContext] = useState<ReadingContextSnapshot>(EMPTY_CONTEXT);
  const [pinnedStoreKey, setPinnedStoreKey] = useState<string | null>(null);
  const targetStoreKey = pinnedStoreKey ?? context.itemKey ?? WORKSPACE_STORE_KEY;
  const scope: ChatScope = targetStoreKey === WORKSPACE_STORE_KEY ? "library" : "paper";

  // Persisted tree-structured store for the active paper or workspace (FR-2.2 & FR-2.5)
  const [chatStore, setChatStore] = useState<PaperChatStore>(() =>
    createEmptyStore(WORKSPACE_STORE_KEY, "paper"),
  );
  const [mediaDataUrls, setMediaDataUrls] = useState<Record<string, string>>({});
  const [syncStatus, setSyncStatus] = useState<ChatSyncStatus | null>(null);
  const [noticeBanner, setNoticeBanner] = useState<{ kind: "info" | "err"; text: string } | null>(
    null,
  );

  const [showHistory, setShowHistory] = useState(false);
  const [showChatSearch, setShowChatSearch] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [chatSearchScope, setChatSearchScope] = useState<ChatSearchScopeFilter>("all");
  const [chatSearchGroups, setChatSearchGroups] = useState<ChatSearchHitGroup[]>([]);
  const [chatSearchStats, setChatSearchStats] = useState<ChatSearchStats | null>(null);
  const [chatSearchLoading, setChatSearchLoading] = useState(false);
  const [chatSearchRebuilding, setChatSearchRebuilding] = useState(false);
  const chatSearchReqRef = useRef<string | null>(null);
  const chatSearchMenuRef = useRef<HTMLDivElement>(null);
  const [pendingChatNavigation, setPendingChatNavigation] = useState<{
    storeKey: string;
    sessionId: string;
    nodeId?: string;
  } | null>(null);
  const [pendingCompareLaunch, setPendingCompareLaunch] = useState<{
    mentions: MentionCandidate[];
    totalSelected: number;
    cappedAt: number;
    suggestedPrompt: string;
  } | null>(null);
  const [pendingLibraryActionLaunch, setPendingLibraryActionLaunch] = useState<{
    actionId: string;
    label: string;
    prompt: string;
    skillId?: string;
    sendImmediately: boolean;
    targetStoreKey: string;
    mentions: MentionCandidate[];
    totalSelected: number;
    cappedAt: number;
  } | null>(null);
  const [pendingContradictionRadarLaunch, setPendingContradictionRadarLaunch] = useState<{
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    focusQuery?: string;
    sourceLabel?: string;
    matrixHints?: ContradictionRadarMatrixHint[];
    targetStoreKey: string;
    mentions: MentionCandidate[];
  } | null>(null);
  const [radarProgressByNode, setRadarProgressByNode] = useState<
    Record<
      string,
      {
        requestId: string;
        phase: "resolving" | "extracting" | "synthesizing" | "grounding" | "done";
        completed: number;
        total: number;
        detail?: string;
      }
    >
  >({});
  const [radarDraftingByNode, setRadarDraftingByNode] = useState<
    Record<string, ContradictionDraftKind | null>
  >({});
  const [radarDraftErrorByNode, setRadarDraftErrorByNode] = useState<Record<string, string | null>>(
    {},
  );
  const [xrayProgressByNode, setXRayProgressByNode] = useState<
    Record<
      string,
      {
        requestId: string;
        phase: XRayProgressPhase;
        detail?: string;
      }
    >
  >({});
  const [xrayPrivacyBlockedByNode, setXRayPrivacyBlockedByNode] = useState<
    Record<string, XRayPrivacyBlocked>
  >({});
  const [mathAuditProgressByNode, setMathAuditProgressByNode] = useState<
    Record<string, { requestId: string; phase: MathAuditProgressPhase; detail?: string }>
  >({});
  const [mathAuditPrivacyByNode, setMathAuditPrivacyByNode] = useState<
    Record<string, MathAuditPrivacyBlocked>
  >({});
  const [toyReproProgressByNode, setToyReproProgressByNode] = useState<
    Record<string, { requestId: string; phase: ToyReproProgressPhase; detail?: string }>
  >({});
  const [toyReproPrivacyByNode, setToyReproPrivacyByNode] = useState<
    Record<string, MathAuditPrivacyBlocked>
  >({});
  const [toyReproSavingNodeId, setToyReproSavingNodeId] = useState<string | null>(null);
  const [pendingMathAuditLaunch, setPendingMathAuditLaunch] = useState<{
    itemKey?: string;
    libraryID?: number;
    focusHint?: string;
  } | null>(null);
  const [pendingToyReproLaunch, setPendingToyReproLaunch] = useState<{
    itemKey?: string;
    libraryID?: number;
    focusHint?: string;
  } | null>(null);
  const [codeBridgeProgressByNode, setCodeBridgeProgressByNode] = useState<
    Record<string, { requestId: string; phase: CodeBridgeProgressPhase; detail?: string }>
  >({});
  const [codeBridgePrivacyByNode, setCodeBridgePrivacyByNode] = useState<
    Record<string, CodeBridgePrivacyBlocked>
  >({});
  const [pendingCodeBridgeLaunch, setPendingCodeBridgeLaunch] = useState<{
    itemKey?: string;
    libraryID?: number;
    repoUrl?: string;
    focusHint?: string;
  } | null>(null);
  const [paperDiffProgressByNode, setPaperDiffProgressByNode] = useState<
    Record<string, { requestId: string; phase: PaperDiffProgressPhase; detail?: string }>
  >({});
  const [paperDiffPrivacyByNode, setPaperDiffPrivacyByNode] = useState<
    Record<string, PaperDiffPrivacyBlocked>
  >({});
  const [pendingPaperDiffLaunch, setPendingPaperDiffLaunch] = useState<{
    baseItemKey: string;
    targetItemKey: string;
    baseLibraryID?: number;
    targetLibraryID?: number;
    focusHint?: string;
    targetStoreKey: string;
    mentions: AttachedMentionContext[];
  } | null>(null);
  const [researchGapsProgressByNode, setResearchGapsProgressByNode] = useState<
    Record<
      string,
      {
        requestId: string;
        phase: ResearchGapsProgressPhase;
        completed?: number;
        total?: number;
        detail?: string;
      }
    >
  >({});
  const [researchGapsPrivacyByNode, setResearchGapsPrivacyByNode] = useState<
    Record<string, ResearchGapsPrivacyBlocked>
  >({});
  const [researchGapsDraftingByNode, setResearchGapsDraftingByNode] = useState<
    Record<string, boolean>
  >({});
  const [researchGapsDraftErrorByNode, setResearchGapsDraftErrorByNode] = useState<
    Record<string, string | null>
  >({});
  const [pendingResearchGapsLaunch, setPendingResearchGapsLaunch] = useState<{
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    focusQuery?: string;
    sourceLabel?: string;
    matrixHints?: ContradictionRadarMatrixHint[];
    targetStoreKey: string;
    mentions: AttachedMentionContext[];
  } | null>(null);
  const [preprintUpgradeProgressByNode, setPreprintUpgradeProgressByNode] = useState<
    Record<
      string,
      {
        requestId: string;
        phase: PreprintUpgradeProgressPhase;
        completed?: number;
        total?: number;
        detail?: string;
      }
    >
  >({});
  const [preprintUpgradeProposingByNode, setPreprintUpgradeProposingByNode] = useState<
    Record<string, boolean>
  >({});
  const [preprintUpgradeProposeErrorByNode, setPreprintUpgradeProposeErrorByNode] = useState<
    Record<string, string | null>
  >({});
  const [pendingPreprintUpgradeLaunch, setPendingPreprintUpgradeLaunch] = useState<{
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    sourceLabel?: string;
    targetStoreKey: string;
    mentions: AttachedMentionContext[];
  } | null>(null);
  const [readingQueueProgressByNode, setReadingQueueProgressByNode] = useState<
    Record<
      string,
      {
        requestId: string;
        phase: ReadingQueueProgressPhase;
        completed?: number;
        total?: number;
        detail?: string;
      }
    >
  >({});
  const [readingQueueBriefGenByNodeItem, setReadingQueueBriefGenByNodeItem] = useState<
    Record<string, Record<string, boolean>>
  >({});
  const [readingQueueBriefErrByNodeItem, setReadingQueueBriefErrByNodeItem] = useState<
    Record<string, Record<string, string>>
  >({});
  const [pendingReadingQueueLaunch, setPendingReadingQueueLaunch] = useState<{
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    sourceLabel?: string;
    targetStoreKey: string;
    mentions: AttachedMentionContext[];
  } | null>(null);
  const [guidedReadProgressByNode, setGuidedReadProgressByNode] = useState<
    Record<
      string,
      {
        requestId: string;
        phase: GuidedReadProgressPhase;
        detail?: string;
      }
    >
  >({});
  const [guidedReadPrivacyByNode, setGuidedReadPrivacyByNode] = useState<
    Record<string, GuidedReadPrivacyBlocked>
  >({});
  const [guidedReadProposingByNode, setGuidedReadProposingByNode] = useState<
    Record<string, boolean>
  >({});
  const [guidedReadProposeErrorByNode, setGuidedReadProposeErrorByNode] = useState<
    Record<string, string>
  >({});
  const guidedReadRetryMetaRef = useRef<
    Record<
      string,
      {
        storeKey: string;
        sessionId: string;
        itemKey?: string;
        libraryID?: number;
        focusHint?: string;
      }
    >
  >({});
  const [pendingGuidedReadLaunch, setPendingGuidedReadLaunch] = useState<{
    itemKey: string;
    libraryID?: number;
    paperTitle?: string;
    focusHint?: string;
    targetStoreKey: string;
    mentions?: AttachedMentionContext[];
  } | null>(null);
  const [readingPathProgressByNode, setReadingPathProgressByNode] = useState<
    Record<
      string,
      {
        requestId: string;
        phase: ReadingPathProgressPhase;
        detail?: string;
      }
    >
  >({});
  const [readingPathPrivacyByNode, setReadingPathPrivacyByNode] = useState<
    Record<string, ReadingPathPrivacyBlocked>
  >({});
  const [readingPathProposingByNode, setReadingPathProposingByNode] = useState<
    Record<string, boolean>
  >({});
  const [readingPathProposeErrorByNode, setReadingPathProposeErrorByNode] = useState<
    Record<string, string>
  >({});
  const [readingPathBriefLoadingByNodeItem, setReadingPathBriefLoadingByNodeItem] = useState<
    Record<string, Record<string, boolean>>
  >({});
  const [readingPathBriefErrorByNodeItem, setReadingPathBriefErrorByNodeItem] = useState<
    Record<string, Record<string, string>>
  >({});
  const readingPathRetryMetaRef = useRef<
    Record<
      string,
      {
        storeKey: string;
        sessionId: string;
        itemKey?: string;
        libraryID?: number;
        focusHint?: string;
      }
    >
  >({});
  const [pendingReadingPathLaunch, setPendingReadingPathLaunch] = useState<{
    itemKey: string;
    libraryID?: number;
    paperTitle?: string;
    focusHint?: string;
    targetStoreKey: string;
    mentions?: AttachedMentionContext[];
  } | null>(null);
  const [controlledAutoTagProgressByNode, setControlledAutoTagProgressByNode] = useState<
    Record<
      string,
      {
        requestId: string;
        phase: ControlledAutoTagProgressPhase;
        completedItems?: number;
        totalItems?: number;
        detail?: string;
      }
    >
  >({});
  const [pendingControlledAutoTagLaunch, setPendingControlledAutoTagLaunch] = useState<{
    itemKeys: string[];
    libraryID?: number;
    sourceLabel?: string;
    mentions?: AttachedMentionContext[];
    userInstruction?: string;
  } | null>(null);
  const controlledAutoTagRetryRef = useRef<{
    requestId: string;
    storeKey: string;
    sessionId: string;
    nodeId: string;
    itemKeys?: string[];
    libraryID?: number;
    userInstruction?: string;
  } | null>(null);
  const [deepResearchModalOpen, setDeepResearchModalOpen] = useState(false);
  const [deepResearchPreset, setDeepResearchPreset] = useState<DeepResearchLauncherPreset | null>(
    null,
  );
  const [deepResearchCollections, setDeepResearchCollections] = useState<
    DeepResearchCollectionOption[]
  >([]);
  const [deepResearchPlanLoading, setDeepResearchPlanLoading] = useState(false);
  const [deepResearchPreparedPlan, setDeepResearchPreparedPlan] = useState<DeepResearchPlan | null>(
    null,
  );
  const [deepResearchPlanError, setDeepResearchPlanError] = useState<string | null>(null);
  const [deepResearchPlanPrivacyBlocked, setDeepResearchPlanPrivacyBlocked] =
    useState<DeepResearchPrivacyBlocked | null>(null);
  const [deepResearchProgressByNode, setDeepResearchProgressByNode] = useState<
    Record<
      string,
      {
        requestId: string;
        stage: DeepResearchStage;
        detail?: string;
        trace: DeepResearchTraceStep[];
        subQuestions: DeepResearchSubQuestion[];
        zoteroPaperCount: number;
        webPaperCount: number;
        pdfsReadCount: number;
        evidenceCount: number;
        privacyLockedToLocal: boolean;
        startedAt?: number;
        cancelling?: boolean;
      }
    >
  >({});
  const deepResearchPlanReqIdRef = useRef<string | null>(null);
  const [deepResearchPrivacyByNode, setDeepResearchPrivacyByNode] = useState<
    Record<string, DeepResearchPrivacyBlocked>
  >({});
  const [deepResearchImportPendingByNode, setDeepResearchImportPendingByNode] = useState<
    Record<string, boolean>
  >({});
  const deepResearchRetryMetaRef = useRef<
    Record<
      string,
      {
        storeKey: string;
        sessionId: string;
        topic: string;
        scope: DeepResearchScope;
        format: DeepResearchOutputFormat;
        collectionKeys: string[];
        seedItemKeys?: string[];
        libraryID?: number;
        subQuestions?: DeepResearchSubQuestion[];
      }
    >
  >({});
  const mathAuditRetryMetaRef = useRef<
    Record<
      string,
      {
        storeKey: string;
        sessionId: string;
        itemKey?: string;
        libraryID?: number;
        focusHint?: string;
      }
    >
  >({});
  const paperDiffRetryMetaRef = useRef<
    Record<
      string,
      {
        storeKey: string;
        sessionId: string;
        baseItemKey: string;
        targetItemKey: string;
        baseLibraryID?: number;
        targetLibraryID?: number;
        focusHint?: string;
        autoOrderByYear?: boolean;
      }
    >
  >({});
  const researchGapsRetryMetaRef = useRef<
    Record<
      string,
      {
        storeKey: string;
        sessionId: string;
        itemKeys?: string[];
        collectionKey?: string;
        libraryID?: number;
        focusQuery?: string;
        sourceLabel?: string;
        matrixHints?: ContradictionRadarMatrixHint[];
        overrideProviderId?: string;
        overrideModel?: string;
      }
    >
  >({});
  const toyReproRetryMetaRef = useRef<
    Record<
      string,
      {
        storeKey: string;
        sessionId: string;
        itemKey?: string;
        libraryID?: number;
        focusHint?: string;
        seedEquationLatex?: string;
      }
    >
  >({});
  const codeBridgeRetryMetaRef = useRef<
    Record<
      string,
      {
        storeKey: string;
        sessionId: string;
        itemKey?: string;
        libraryID?: number;
        repoUrl?: string;
        focusHint?: string;
      }
    >
  >({});
  const [pendingReaderXRay, setPendingReaderXRay] = useState<{
    mimeType?: string;
    dataBase64?: string;
    name?: string;
    caption?: string;
    pdfCropRef?: {
      attachmentKey: string;
      pageIndex: number;
      rect: [number, number, number, number];
    };
    selectedText?: string;
    pageNumber?: number | null;
    itemKey?: string | null;
    kindHint?: "auto" | XRayKind;
  } | null>(null);
  const xrayRequestMetaRef = useRef<
    Record<
      string,
      {
        storeKey: string;
        sessionId: string;
        nodeId: string;
        request: XRayRunRequest;
      }
    >
  >({});
  const [jumpHighlightNodeId, setJumpHighlightNodeId] = useState<string | null>(null);
  const [pinnedModels, setPinnedModels] = useState<PinnedModelRoute[]>([]);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showOutlinePopover, setShowOutlinePopover] = useState(false);
  const [outlineTab, setOutlineTab] = useState<"all" | "pinned">("all");
  const [paperTriagePreflight, setPaperTriagePreflight] =
    useState<PaperTriagePreflightPayload | null>(null);
  const [paperTriageProgress, setPaperTriageProgress] = useState<PaperTriageProgress | null>(null);
  const [sideQuestionState, setSideQuestionState] = useState<{
    threadId: string;
    sessionId: string | null;
    selectedText: string;
    highlightAnchorText?: string;
    occurrenceIndex?: number;
    parentAssistantText: string;
    sourceNodeId: string;
    mode: SideQuestionMode;
    turns: SideQuestionExchangeTurn[];
    createdAt: number;
    activeRequestId: string | null;
    streamingText: string;
    streamingReasoning: string;
    isReasoningStreaming: boolean;
    streamingStatusPhase: StreamStatusPhase | null;
    streamingToolActivities: ToolActivityRecord[];
    streamingProposals: ApprovalProposal[];
    streamingClarifications: ClarificationRequest[];
    streamingImages: GeneratedImageOutput[];
    streamingFiles: GeneratedFileOutput[];
    privacyBlocked: SideQuestionPrivacyBlocked | null;
  } | null>(null);
  const sideQuestionReqRef = useRef<string | null>(null);
  const [showAnnotations, setShowAnnotations] = useState(false);
  const [annotationResults, setAnnotationResults] = useState<AnnotationSearchResult[]>([]);
  const [annotationTags, setAnnotationTags] = useState<string[]>([]);
  const [annotationLoading, setAnnotationLoading] = useState(false);
  const [annotationRefreshToken, setAnnotationRefreshToken] = useState(0);
  const annotationSearchReqRef = useRef<string | null>(null);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const [attachedSelections, setAttachedSelections] = useState<AttachedContextItem[]>([]);
  const [attachedMentions, setAttachedMentions] = useState<AttachedMentionContext[]>([]);
  const [activeSlashCommands, setActiveSlashCommands] = useState<SlashCommandCandidate[]>([]);
  const activeSlashCommandsRef = useRef<SlashCommandCandidate[]>([]);
  activeSlashCommandsRef.current = activeSlashCommands;
  const dismissedAutoSkillIdsRef = useRef<Set<string>>(new Set());
  const autoTriggerTimerRef = useRef<number | null>(null);
  const [ecosystemState, setEcosystemState] = useState<EcosystemStateSnapshot | null>(null);
  const ecosystemSkillsRef = useRef<PrismSkill[]>([]);
  ecosystemSkillsRef.current = ecosystemState?.skills ?? [];
  const [mentionResults, setMentionResults] = useState<MentionCandidate[]>([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const mentionRequestIdRef = useRef<string | null>(null);
  const [includeActivePaper, setIncludeActivePaper] = useState(true);
  const [hasInputText, setHasInputText] = useState(false);
  const pendingComposerTextRef = useRef<string>("");
  const [draftImages, setDraftImages] = useState<DraftMediaAttachment[]>([]);
  const [draftFiles, setDraftFiles] = useState<AttachedExternalFile[]>([]);
  const [isSidebarDragOver, setIsSidebarDragOver] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [lightboxGallery, setLightboxGallery] = useState<{
    items: LightboxImage[];
    activeIndex: number;
  } | null>(null);
  const [showInChatFind, setShowInChatFind] = useState(false);
  const [inChatFindQuery, setInChatFindQuery] = useState("");
  const [inChatFindCaseSensitive, setInChatFindCaseSensitive] = useState(false);
  const [inChatFindActiveIndex, setInChatFindActiveIndex] = useState(-1);
  const [inChatFindTotal, setInChatFindTotal] = useState(0);
  const [inChatFindFocusToken, setInChatFindFocusToken] = useState(0);
  const [streamingRequestId, setStreamingRequestId] = useState<string | null>(null);
  const [reasoningActiveNodeId, setReasoningActiveNodeId] = useState<string | null>(null);
  const [streamPhaseByNode, setStreamPhaseByNode] = useState<
    Record<string, StreamStatusPhase | null>
  >({});
  const [reattachedElapsedByNode, setReattachedElapsedByNode] = useState<Record<string, number>>({});
  const [compactingRequestId, setCompactingRequestId] = useState<string | null>(null);
  const [compactError, setCompactError] = useState<string | null>(null);
  const [spendDashboard, setSpendDashboard] = useState<SpendDashboardSnapshot | null>(null);
  const [dismissedSpendAlertKey, setDismissedSpendAlertKey] = useState<string | null>(null);
  const [ocrStatus, setOcrStatus] = useState<import("../core/types").PdfOcrStatusSnapshot | null>(null);
  const [ocrConfirmOpen, setOcrConfirmOpen] = useState(false);
  const [ocrForceRerun, setOcrForceRerun] = useState(false);
  const [dismissedOcrKey, setDismissedOcrKey] = useState<string | null>(null);
  const [privacyBlocked, setPrivacyBlocked] = useState<PrivacyBlockedEvent | null>(null);
  const [sidebarMode, setSidebarMode] = useState<SidebarWorkspaceMode>("chat");
  const bilingualOpen = sidebarMode === "bilingual";
  const codeRepoOpen = sidebarMode === "code_repo";
  const [bilingualPageData, setBilingualPageData] = useState<BilingualPageTranslation | null>(null);
  const [bilingualLoading, setBilingualLoading] = useState(false);
  const [bilingualActiveSig, setBilingualActiveSig] = useState<string | null>(null);
  const [bilingualError, setBilingualError] = useState<string | null>(null);
  const [bilingualPrivacyBlocked, setBilingualPrivacyBlocked] =
    useState<BilingualPrivacyBlocked | null>(null);
  const [bilingualInitialTargetLang, setBilingualInitialTargetLang] = useState<string | undefined>(
    undefined,
  );
  const [bilingualInitialPage, setBilingualInitialPage] = useState<number | undefined>(undefined);
  const bilingualReqIdRef = useRef<string | null>(null);
  const bilingualActiveSigRef = useRef<string>("");
  const [codeRepoByPaper, setCodeRepoByPaper] = useState<Record<string, CodeRepoWorkspaceEntry>>(
    {},
  );
  const codeRepoByPaperRef = useRef<Record<string, CodeRepoWorkspaceEntry>>({});
  codeRepoByPaperRef.current = codeRepoByPaper;

  const lastDispatchedChatRef = useRef<{
    storeKey: string;
    sessionId: string;
    assistantNodeId: string;
    request: ChatStreamRequest;
  } | null>(null);

  const storeRef = useRef<PaperChatStore>(chatStore);
  storeRef.current = chatStore;
  const mediaDataUrlsRef = useRef<Record<string, string>>(mediaDataUrls);
  mediaDataUrlsRef.current = mediaDataUrls;

  const loadedStoreKeyRef = useRef<string | null>(null);
  const hostInitializedRef = useRef<boolean>(false);

  const activeStreamTargetRef = useRef<{
    requestId: string;
    storeKey: string;
    sessionId: string;
    assistantNodeId: string;
  } | null>(null);
  const storeDirtyRef = useRef<boolean>(false);
  const requestedMediaAssetsRef = useRef<Set<string>>(new Set());
  const pendingStreamDeltasRef = useRef<{
    requestId: string;
    storeKey: string;
    sessionId: string;
    assistantNodeId: string;
    textDelta: string;
    reasoningDelta: string;
    rafId: number | null;
  } | null>(null);
  const [visibleMessageLimit, setVisibleMessageLimit] = useState<number>(INITIAL_VISIBLE_MESSAGES);
  const pendingPrependScrollRef = useRef<{
    prevScrollHeight: number;
    prevScrollTop: number;
  } | null>(null);
  const hiddenMessageCountRef = useRef<number>(0);
  const prevChatTurnNavItemsRef = useRef<ChatTurnNavItem[]>([]);
  const compactTargetRef = useRef<{
    requestId: string;
    storeKey: string;
    sessionId: string;
    afterNodeId: string | null;
    tokensBefore: number;
    isAuto?: boolean;
    pendingSend?: {
      item: QueuedChatMessage;
      totalContextBeforeSend: number;
    };
  } | null>(null);
  const lastAutoCompactLeafRef = useRef<string | null>(null);
  const effectiveMaxContextRef = useRef<number>(128_000);
  const commitAndDispatchQueuedMessageRef = useRef<
    ((item: QueuedChatMessage, options?: { abortActiveStream?: boolean; skipAutoCompact?: boolean }) => boolean) | null
  >(null);
  const restorePendingSendRef = useRef<((item: QueuedChatMessage) => void) | null>(null);

  const composerFocusRef = useRef<ComposerFocusHandle | null>(null);
  const contextItemKeyRef = useRef<string | undefined>(context.itemKey);
  contextItemKeyRef.current = context.itemKey;

  const getComposerText = useCallback((): string => {
    if (composerFocusRef.current) {
      return composerFocusRef.current.getMarkdown();
    }
    return pendingComposerTextRef.current;
  }, []);

  const hasComposerContent = useCallback((): boolean => {
    if (composerFocusRef.current) {
      return composerFocusRef.current.hasContent();
    }
    return pendingComposerTextRef.current.trim().length > 0;
  }, []);

  const setComposerText = useCallback(
    (next: string, options?: { focusEnd?: boolean }) => {
      pendingComposerTextRef.current = next;
      if (composerFocusRef.current) {
        composerFocusRef.current.setMarkdown(next, options);
      } else {
        setHasInputText(next.trim().length > 0);
      }
    },
    [],
  );

  const fillComposerIfEmpty = useCallback(
    (prompt: string) => {
      if (!hasComposerContent()) {
        setComposerText(prompt);
      }
    },
    [hasComposerContent, setComposerText],
  );
  const composerDropHandlerRef = useRef<((dt: DataTransfer | null) => boolean) | null>(null);
  const globalDragDepthRef = useRef<number>(0);
  const externalFileInputRef = useRef<HTMLInputElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const chatScrollRef = useRef<HTMLElement>(null);
  const autoFollowRef = useRef<boolean>(true);
  const lastScrollTopRef = useRef<number>(0);
  const isUserPointerScrollingRef = useRef<boolean>(false);
  const autoScrollRafRef = useRef<number | null>(null);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const jumpHighlightTimerRef = useRef<number | null>(null);
  const inChatFindMarksRef = useRef<HTMLElement[]>([]);
  const inChatFindPrevFocusRef = useRef<HTMLElement | null>(null);
  const inChatFindActiveIndexRef = useRef<number>(-1);
  inChatFindActiveIndexRef.current = inChatFindActiveIndex;
  const inChatFindLastTriggerRef = useRef<{
    query: string;
    caseSensitive: boolean;
    sessionId: string;
  }>({ query: "", caseSensitive: false, sessionId: "" });
  const openInChatFindRef = useRef<() => void>(() => {});
  const annotationsBtnRef = useRef<HTMLButtonElement>(null);
  const annotationsMenuRef = useRef<HTMLDivElement>(null);
  const historyBtnRef = useRef<HTMLButtonElement>(null);
  const historyMenuRef = useRef<HTMLElement>(null);
  const studiosWrapRef = useRef<HTMLDivElement>(null);
  const exportWrapRef = useRef<HTMLDivElement>(null);
  const webAiWrapRef = useRef<HTMLDivElement>(null);
  const outlineWrapRef = useRef<HTMLDivElement>(null);
  const sendModeWrapRef = useRef<HTMLDivElement>(null);
  const attachMenuWrapRef = useRef<HTMLDivElement>(null);

  const isStreaming = streamingRequestId !== null;
  const isStreamingRef = useRef<boolean>(isStreaming);
  isStreamingRef.current = isStreaming;
  const isCompacting = compactingRequestId !== null;

  const scrollToBottomImmediate = useCallback(() => {
    const container = chatScrollRef.current;
    if (!container) return;
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
    if (Math.abs(container.scrollTop - maxTop) > 0.5) {
      container.scrollTop = maxTop;
    }
    lastScrollTopRef.current = container.scrollTop;
  }, []);

  const scheduleScrollToBottom = useCallback(() => {
    if (autoScrollRafRef.current !== null) return;
    autoScrollRafRef.current = window.requestAnimationFrame(() => {
      autoScrollRafRef.current = null;
      if (autoFollowRef.current && !isUserPointerScrollingRef.current) {
        scrollToBottomImmediate();
      }
    });
  }, [scrollToBottomImmediate]);

  const engageAutoFollow = useCallback(
    (smooth = false) => {
      autoFollowRef.current = true;
      setShowScrollToBottom(false);
      const container = chatScrollRef.current;
      if (!container) return;
      if (smooth && !isStreamingRef.current) {
        container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
        lastScrollTopRef.current = container.scrollTop;
      } else {
        scrollToBottomImmediate();
        scheduleScrollToBottom();
      }
    },
    [scheduleScrollToBottom, scrollToBottomImmediate],
  );

  const showTransientNotice = useCallback((kind: "info" | "err", text: string) => {
    setNoticeBanner({ kind, text });
    setTimeout(() => {
      setNoticeBanner((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  }, []);

  /**
   * Commits a `PaperChatStore` to the Zotero host (which writes local cache immediately
   * and debounces synced Zotero Attachment/Note persistence per FR-2.4).
   * Converts any newly streamed `ephemeralImages` into persistent `media_ref` entries
   * so raw base64 blobs NEVER enter persisted JSON.
   */
  const persistStore = useCallback(
    (
      store: PaperChatStore,
      immediate = false,
      extraPendingMedia: Array<{
        assetId: string;
        mimeType: string;
        dataBase64: string;
        caption?: string;
        provider?: string;
        model?: string;
      }> = [],
      options?: { localOnly?: boolean },
    ) => {
      const {
        store: storeToSave,
        pendingMedia,
        newDataUrls,
        mutated,
      } = materializeEphemeralMediaOnStore(store, extraPendingMedia);

      if (mutated) {
        setChatStore(storeToSave);
        mediaDataUrlsRef.current = { ...mediaDataUrlsRef.current, ...newDataUrls };
        setMediaDataUrls((prev) => ({ ...prev, ...newDataUrls }));
      }

      const willFlushImmediately = !options?.localOnly && (immediate || pendingMedia.length > 0);
      storeDirtyRef.current = !willFlushImmediately;

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:saveChatStore",
        store: storeToSave,
        pendingMedia: pendingMedia.length > 0 ? pendingMedia : undefined,
        immediate: willFlushImmediately,
        localOnly: options?.localOnly,
      });
    },
    [],
  );

  const flushPendingStreamDeltas = useCallback(() => {
    const pending = pendingStreamDeltasRef.current;
    if (!pending) return;
    if (pending.rafId !== null) {
      window.cancelAnimationFrame(pending.rafId);
      pending.rafId = null;
    }
    const { storeKey, sessionId, assistantNodeId, textDelta, reasoningDelta } = pending;
    pendingStreamDeltasRef.current = null;
    if (!textDelta && !reasoningDelta) return;

    storeDirtyRef.current = true;
    setChatStore((prev) => {
      if (prev.paperItemKey !== storeKey) return prev;
      const sess = prev.sessions[sessionId];
      if (!sess) return prev;
      const nextSess = updateNode(
        sess,
        assistantNodeId,
        (n) => {
          const prevText = getNodeMarkdownText(n);
          return {
            ...n,
            parts: textDelta ? withMarkdownText(n.parts, prevText + textDelta) : n.parts,
            reasoning: reasoningDelta ? (n.reasoning ?? "") + reasoningDelta : n.reasoning,
            updatedAt: Date.now(),
          };
        },
        false,
      );
      return {
        ...prev,
        sessions: { ...prev.sessions, [sessionId]: nextSess },
      };
    });
  }, []);

  const chatProviders = useMemo(
    () => providers.filter((p) => !p.capabilities.isEmbeddingModel),
    [providers],
  );

  const activeProvider = useMemo(
    () =>
      chatProviders.find((p) => p.id === activeProviderId) ??
      chatProviders[0] ??
      providers.find((p) => p.id === activeProviderId) ??
      providers[0] ??
      null,
    [chatProviders, providers, activeProviderId],
  );

  const localProviders = useMemo(
    () => chatProviders.filter((p) => isLocalEndpointUrl(p.baseUrl)),
    [chatProviders],
  );

  const activeIsLocal = Boolean(activeProvider && isLocalEndpointUrl(activeProvider.baseUrl));

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const supportedEfforts = activeProvider?.capabilities.reasoningEfforts ?? [];

  const activeReasoningEffort: ReasoningEffort | undefined = useMemo(() => {
    if (!activeProvider || supportedEfforts.length === 0) {
      return undefined;
    }
    const chosen = selectedEffortByProvider[activeProvider.id];
    if (chosen && supportedEfforts.includes(chosen)) {
      return chosen;
    }
    return activeProvider.capabilities.defaultReasoningEffort ?? supportedEfforts[0];
  }, [activeProvider, supportedEfforts, selectedEffortByProvider]);

  const sortedSessions = useMemo(
    () => sortChatSessions(Object.values(chatStore.sessions)),
    [chatStore.sessions],
  );

  const activeSession: ChatSession | undefined = useMemo(() => {
    if (chatStore.activeSessionId && chatStore.sessions[chatStore.activeSessionId]) {
      return chatStore.sessions[chatStore.activeSessionId];
    }
    return sortedSessions[0];
  }, [chatStore, sortedSessions]);

  const activePath: ChatNode[] = useMemo(
    () => (activeSession ? getActivePath(activeSession) : []),
    [activeSession],
  );

  const openInChatFind = useCallback(() => {
    setSidebarMode("chat");
    if (!showInChatFind) {
      const activeEl = document.activeElement as HTMLElement | null;
      inChatFindPrevFocusRef.current =
        activeEl && activeEl !== document.body && activeEl !== document.documentElement
          ? activeEl
          : null;
    }
    const sel = window.getSelection?.();
    const listEl = messageListRef.current;
    if (sel && !sel.isCollapsed && listEl && sel.anchorNode && listEl.contains(sel.anchorNode)) {
      const anchorParent =
        sel.anchorNode.nodeType === 1
          ? (sel.anchorNode as HTMLElement)
          : sel.anchorNode.parentElement;
      if (!anchorParent?.closest(".prism-inline-edit-box, .ProseMirror")) {
        const seed = extractSeedQueryFromSelection(sel.toString());
        if (seed) {
          setInChatFindQuery(seed);
        }
      }
    }
    setShowInChatFind(true);
    setInChatFindFocusToken((n) => n + 1);
  }, [showInChatFind]);
  openInChatFindRef.current = openInChatFind;

  const closeInChatFind = useCallback(() => {
    clearInChatFindHighlights(messageListRef.current);
    inChatFindMarksRef.current = [];
    setShowInChatFind(false);
    setInChatFindTotal(0);
    setInChatFindActiveIndex(-1);
    const prevEl = inChatFindPrevFocusRef.current;
    inChatFindPrevFocusRef.current = null;
    setTimeout(() => {
      if (prevEl && prevEl.isConnected && !prevEl.closest(".prism-inchat-find-bar")) {
        try {
          prevEl.focus();
          return;
        } catch {
          // Fall through to composer focus
        }
      }
      composerFocusRef.current?.focus();
    }, 10);
  }, []);

  const stepInChatFind = useCallback((delta: 1 | -1) => {
    const marks = inChatFindMarksRef.current;
    if (marks.length === 0) {
      return;
    }
    const next = stepInChatMatchIndex(inChatFindActiveIndexRef.current, marks.length, delta);
    inChatFindActiveIndexRef.current = next;
    setInChatFindActiveIndex(next);
    activateInChatFindMatch(marks, next, { scroll: true, behavior: "smooth" });
  }, []);

  const inChatFindContentKey = useMemo(() => {
    if (!showInChatFind) return "";
    const sessId = activeSession?.id ?? "";
    return `${sessId}:${activePath
      .map(
        (n) =>
          `${n.id}:${n.updatedAt}:${getNodeMarkdownText(n).length}:${n.reasoning?.length ?? 0}`,
      )
      .join("|")}`;
  }, [showInChatFind, activeSession?.id, activePath]);

  useLayoutEffect(() => {
    const container = messageListRef.current;
    if (!showInChatFind || !container) {
      clearInChatFindHighlights(container);
      inChatFindMarksRef.current = [];
      setInChatFindTotal(0);
      setInChatFindActiveIndex(-1);
      return;
    }

    const runHighlight = () => {
      const marks = applyInChatFindHighlights(container, inChatFindQuery, {
        caseSensitive: inChatFindCaseSensitive,
      });
      inChatFindMarksRef.current = marks;
      setInChatFindTotal(marks.length);

      const sessionId = activeSession?.id ?? "";
      const prevTrigger = inChatFindLastTriggerRef.current;
      const queryChanged =
        prevTrigger.query !== inChatFindQuery ||
        prevTrigger.caseSensitive !== inChatFindCaseSensitive ||
        prevTrigger.sessionId !== sessionId;
      inChatFindLastTriggerRef.current = {
        query: inChatFindQuery,
        caseSensitive: inChatFindCaseSensitive,
        sessionId,
      };

      if (marks.length === 0) {
        inChatFindActiveIndexRef.current = -1;
        setInChatFindActiveIndex(-1);
        return;
      }

      const nextIdx = queryChanged
        ? 0
        : Math.max(0, Math.min(inChatFindActiveIndexRef.current, marks.length - 1));
      inChatFindActiveIndexRef.current = nextIdx;
      setInChatFindActiveIndex(nextIdx);
      activateInChatFindMatch(marks, nextIdx, {
        scroll: queryChanged,
        behavior: "auto",
      });
    };

    if (isStreaming) {
      const timer = setTimeout(runHighlight, 140);
      return () => {
        clearTimeout(timer);
        clearInChatFindHighlights(container);
        inChatFindMarksRef.current = [];
      };
    }

    runHighlight();
    return () => {
      clearInChatFindHighlights(container);
      inChatFindMarksRef.current = [];
    };
  }, [
    showInChatFind,
    inChatFindQuery,
    inChatFindCaseSensitive,
    inChatFindContentKey,
    activeSession?.id,
    isStreaming,
  ]);

  const conversationTokens = useMemo(() => estimateActivePathTokens(activePath), [activePath]);

  const canCompact = useMemo(() => {
    if (!activeSession || !activeProvider || isStreaming || isCompacting) {
      return false;
    }
    return buildLlmHistoryFromPath(activePath).length >= 2;
  }, [activeSession, activePath, activeProvider, isStreaming, isCompacting]);

  const sessionTotals = useMemo(() => {
    let tokens = 0;
    let costUsd = 0;
    for (const node of activePath) {
      if (node.usage) {
        tokens += node.usage.inputTokens + node.usage.outputTokens;
        costUsd += node.usage.estimatedCostUsd ?? 0;
      }
    }
    return { tokens, costUsd };
  }, [activePath]);

  const stopStreaming = useCallback(() => {
    flushPendingStreamDeltas();
    const active = activeStreamTargetRef.current;
    if (active) {
      postToHost({ channel: BRIDGE_CHANNEL, type: "ui:abortChat", requestId: active.requestId });
      setMessageQueues((prev) =>
        pauseSessionQueue(prev, active.storeKey, active.sessionId, "stopped"),
      );
      setChatStore((prev) => {
        if (prev.paperItemKey !== active.storeKey) return prev;
        const sess = prev.sessions[active.sessionId];
        if (!sess) return prev;
        const updatedSess = updateNode(sess, active.assistantNodeId, (n) => ({
          ...n,
          updatedAt: Date.now(),
          toolActivities: n.toolActivities?.map((act) =>
            act.status === "running"
              ? { ...act, status: "error", summary: "Cancelled by user" }
              : act,
          ),
          clarifications: n.clarifications?.map((c) =>
            c.status === "pending" ? { ...c, status: "cancelled" as const } : c,
          ),
        }));
        const { session: nextSess } = pruneEmptyAssistantNode(updatedSess, active.assistantNodeId);
        const nextStore: PaperChatStore = {
          ...prev,
          updatedAt: Date.now(),
          sessions: { ...prev.sessions, [active.sessionId]: nextSess },
        };
        persistStore(nextStore, false);
        return nextStore;
      });
      activeStreamTargetRef.current = null;
    }
    setStreamingRequestId(null);
    setReasoningActiveNodeId(null);
    setStreamPhaseByNode({});
    setReattachedElapsedByNode({});
  }, [persistStore, flushPendingStreamDeltas]);

  const abortCompacting = useCallback(() => {
    const active = compactTargetRef.current;
    if (active) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:abortCompact",
        requestId: active.requestId,
      });
      compactTargetRef.current = null;
      if (active.pendingSend) {
        restorePendingSendRef.current?.(active.pendingSend.item);
      }
    }
    setCompactingRequestId(null);
  }, []);

  useEffect(() => {
    applyFontSize(fontSize);
  }, [fontSize]);

  useEffect(() => {
    applyUiFontSize(uiFontSize);
  }, [uiFontSize]);

  // Automatically load paper-bound or workspace chat store whenever active paper / scope changes (FR-2.5).
  // Any running stream on the previous paper is kept alive in the background on the host so
  // switching tabs, collections, or windows never interrupts thinking or loses the reply.
  useEffect(() => {
    if (!hostInitializedRef.current) {
      return;
    }
    if (loadedStoreKeyRef.current === targetStoreKey) {
      return;
    }

    // Flush the previous paper's snapshot only when locally modified (never trigger synced SQLite/WebDAV
    // writes when merely browsing papers, and keep active streams localOnly so peer devices never
    // receive half-streamed drafts).
    flushPendingStreamDeltas();
    if (loadedStoreKeyRef.current && storeRef.current.paperItemKey === loadedStoreKeyRef.current) {
      abortCompacting();
      const hasActiveStreamForLeavingStore = Boolean(
        activeStreamTargetRef.current &&
          activeStreamTargetRef.current.storeKey === loadedStoreKeyRef.current,
      );
      if (storeDirtyRef.current) {
        if (hasActiveStreamForLeavingStore) {
          persistStore(storeRef.current, false, [], { localOnly: true });
        } else {
          persistStore(storeRef.current, true);
        }
        storeDirtyRef.current = false;
      }
    }

    activeStreamTargetRef.current = null;
    requestedMediaAssetsRef.current.clear();
    setStreamingRequestId(null);
    setReasoningActiveNodeId(null);
    setStreamPhaseByNode({});
    setReattachedElapsedByNode({});

    loadedStoreKeyRef.current = targetStoreKey;
    // FR-33.4: Abort and clean up any active ephemeral Side Question stream when switching papers
    if (sideQuestionReqRef.current) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:cancelSideQuestion",
        requestId: sideQuestionReqRef.current,
      });
      sideQuestionReqRef.current = null;
    }
    setSideQuestionState(null);
    setStoreReady(false);
    setRenamingSessionId(null);
    setShowExportMenu(false);
    setCompactError(null);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:loadChatStore",
      storeKey: targetStoreKey,
      scope,
    });
  }, [targetStoreKey, scope, persistStore, abortCompacting, flushPendingStreamDeltas]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostToUiMessage | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) {
        return;
      }

      switch (data.type) {
        case "host:init": {
          applyThemeSnapshot(data.theme);
          setAppVersion(data.version || "");
          setPlatform(data.platform);
          if (
            !autoWelcomeCheckedRef.current &&
            shouldAutoLaunchWelcome({
              hasCompletedTour: Boolean(data.hasCompletedTour),
              providerCount: data.providers.length,
            })
          ) {
            autoWelcomeCheckedRef.current = true;
            setTourPhase("welcome");
          } else {
            autoWelcomeCheckedRef.current = true;
          }
          setToggleShortcut(normalizeShortcutSpec(data.toggleShortcut));
          setStorageMode(data.storageMode);
          setFontSize(clampFontSize(data.fontSize));
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          setMaxContextTokens(data.maxContextTokens);
          setShowCostEstimates(Boolean(data.showCostEstimates));
          setAutoCompactEnabled(data.autoCompactEnabled !== false);
          if (typeof data.autoCompactThresholdPct === "number") {
            setAutoCompactThresholdPct(clampAutoCompactThresholdPct(data.autoCompactThresholdPct));
          }
          setSkillRibbonVisible(data.skillRibbonVisible !== false);
          if (data.skillRibbonLayout === "wrap" || data.skillRibbonLayout === "scroll") {
            setSkillRibbonLayout(data.skillRibbonLayout);
          }
          if (data.sendWhileStreamingMode !== undefined) {
            setSendWhileStreamingMode(sanitizeSendWhileStreamingMode(data.sendWhileStreamingMode));
          }
          if (data.researchPersona) {
            setResearchPersona(data.researchPersona);
          }
          if (data.collectionMemory) {
            setCollectionMemory(data.collectionMemory);
          }
          if (data.libraryCollections) {
            setLibraryCollections(data.libraryCollections);
          }
          if (data.uiLocale) {
            setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          }
          if (data.zoteroLocale) {
            setZoteroLocale(data.zoteroLocale);
          }
          if (data.starterPrompts) {
            setStarterPrompts(data.starterPrompts);
          }
          if (Array.isArray(data.pinnedModels)) {
            setPinnedModels(data.pinnedModels);
          }
          if (data.spendDashboard) {
            setSpendDashboard(data.spendDashboard);
          }
          setProviders(data.providers);
          setActiveProviderId(data.activeProviderId);
          setSelectedEffortByProvider(data.effortByProvider ?? {});
          if (data.modelsByProvider) {
            setModelsByProvider(data.modelsByProvider);
          }
          setContext(data.context);
          setIncludeActivePaper(true);
          hostInitializedRef.current = true;

          const initialKey = data.context.itemKey ?? WORKSPACE_STORE_KEY;
          loadedStoreKeyRef.current = initialKey;
          setStoreReady(false);
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:loadChatStore",
            storeKey: initialKey,
            scope: data.context.itemKey ? "paper" : "library",
          });
          break;
        }
        case "host:providersUpdated": {
          setProviders(data.providers);
          setActiveProviderId(data.activeProviderId);
          setSelectedEffortByProvider(data.effortByProvider ?? {});
          if (data.modelsByProvider) {
            setModelsByProvider(data.modelsByProvider);
          }
          setStorageMode(data.storageMode);
          setFontSize(clampFontSize(data.fontSize));
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          if (data.toggleShortcut) {
            setToggleShortcut(normalizeShortcutSpec(data.toggleShortcut));
          }
          setShowCostEstimates(Boolean(data.showCostEstimates));
          if (typeof data.autoCompactEnabled === "boolean") {
            setAutoCompactEnabled(data.autoCompactEnabled);
          }
          if (typeof data.autoCompactThresholdPct === "number") {
            setAutoCompactThresholdPct(clampAutoCompactThresholdPct(data.autoCompactThresholdPct));
          }
          if (typeof data.skillRibbonVisible === "boolean") {
            setSkillRibbonVisible(data.skillRibbonVisible);
          }
          if (data.skillRibbonLayout === "wrap" || data.skillRibbonLayout === "scroll") {
            setSkillRibbonLayout(data.skillRibbonLayout);
          }
          if (data.sendWhileStreamingMode !== undefined) {
            setSendWhileStreamingMode(sanitizeSendWhileStreamingMode(data.sendWhileStreamingMode));
          }
          if (data.researchPersona) {
            setResearchPersona(data.researchPersona);
          }
          if (data.libraryCollections) {
            setLibraryCollections(data.libraryCollections);
          }
          if (data.uiLocale) {
            setUiLocale(sanitizeUiLocalePreference(data.uiLocale));
          }
          if (data.zoteroLocale) {
            setZoteroLocale(data.zoteroLocale);
          }
          if (data.starterPrompts) {
            setStarterPrompts(data.starterPrompts);
          }
          if (Array.isArray(data.pinnedModels)) {
            setPinnedModels(data.pinnedModels);
          }
          if (data.spendDashboard) {
            setSpendDashboard(data.spendDashboard);
          }
          break;
        }
        case "host:pinnedModels": {
          setPinnedModels(data.pinnedModels ?? []);
          break;
        }
        case "host:spendDashboardUpdated": {
          setSpendDashboard(data.dashboard);
          break;
        }
        case "host:launchPluginTour": {
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowProviderMenu(false);
          setShowEffortMenu(false);
          setTourPhase(data.mode === "tour" ? "tour" : "welcome");
          break;
        }
        case "host:privacyBlocked": {
          const blocked = data.blocked;
          if (
            blocked.operation === "chat" &&
            blocked.requestId &&
            activeStreamTargetRef.current?.requestId === blocked.requestId
          ) {
            const target = activeStreamTargetRef.current;
            setChatStore((prev) => {
              if (prev.paperItemKey !== target.storeKey) return prev;
              const sess = prev.sessions[target.sessionId];
              if (!sess) return prev;
              const now = Date.now();
              const nextSess = updateNode(sess, target.assistantNodeId, (n) => ({
                ...n,
                error: tr("privacy.blockedNodeInline", { provider: blocked.providerName }),
                toolActivities: finalizeRunningTools(n.toolActivities, "error"),
                updatedAt: now,
              }));
              return {
                ...prev,
                updatedAt: now,
                sessions: { ...prev.sessions, [target.sessionId]: nextSess },
              };
            });
            activeStreamTargetRef.current = null;
            setStreamingRequestId(null);
            setReasoningActiveNodeId(null);
            setStreamPhaseByNode({});
            setReattachedElapsedByNode({});
            setMessageQueues((prev) =>
              pauseSessionQueue(prev, target.storeKey, target.sessionId, "privacy"),
            );
          }
          setPrivacyBlocked(blocked);
          break;
        }
        case "host:chatStoreLoaded": {
          if (data.store.paperItemKey !== loadedStoreKeyRef.current) {
            break;
          }
          if (pendingStreamDeltasRef.current) {
            if (pendingStreamDeltasRef.current.rafId !== null) {
              window.cancelAnimationFrame(pendingStreamDeltasRef.current.rafId);
            }
            pendingStreamDeltasRef.current = null;
          }
          storeDirtyRef.current = false;
          requestedMediaAssetsRef.current.clear();
          storeRef.current = data.store;
          setChatStore(data.store);
          setStoreReady(true);
          setStorageMode(data.storageMode);
          mediaDataUrlsRef.current = data.mediaDataUrls ?? {};
          setMediaDataUrls(data.mediaDataUrls ?? {});
          setSyncStatus({
            storeKey: data.store.paperItemKey,
            state: "saved",
            storageMode: data.storageMode,
          });
          if (data.activeStream && data.activeStream.storeKey === data.store.paperItemKey) {
            activeStreamTargetRef.current = {
              requestId: data.activeStream.requestId,
              storeKey: data.activeStream.storeKey,
              sessionId: data.activeStream.sessionId,
              assistantNodeId: data.activeStream.assistantNodeId,
            };
            setStreamingRequestId(data.activeStream.requestId);
            setReasoningActiveNodeId(
              data.activeStream.isReasoningActive ? data.activeStream.assistantNodeId : null,
            );
            setStreamPhaseByNode(
              data.activeStream.statusPhase
                ? { [data.activeStream.assistantNodeId]: data.activeStream.statusPhase }
                : {},
            );
            setReattachedElapsedByNode({
              [data.activeStream.assistantNodeId]: computeActiveStreamElapsedMs(data.activeStream),
            });
          } else {
            activeStreamTargetRef.current = null;
            setStreamingRequestId(null);
            setReasoningActiveNodeId(null);
            setStreamPhaseByNode({});
            setReattachedElapsedByNode({});
          }
          if (data.mergedConflict) {
            showTransientNotice(
              "info",
              "Merged offline chat edits from another device (all branches preserved).",
            );
          }
          break;
        }
        case "host:mediaAssetsLoaded": {
          if (data.storeKey !== loadedStoreKeyRef.current) {
            break;
          }
          if (data.mediaDataUrls && Object.keys(data.mediaDataUrls).length > 0) {
            mediaDataUrlsRef.current = { ...mediaDataUrlsRef.current, ...data.mediaDataUrls };
            setMediaDataUrls((prev) => ({ ...prev, ...data.mediaDataUrls }));
          }
          break;
        }
        case "host:chatSyncStatus": {
          if (data.status.storeKey === storeRef.current.paperItemKey) {
            setSyncStatus(data.status);
          }
          break;
        }
        case "host:chatExportResult": {
          if (data.result.message !== "Export cancelled.") {
            showTransientNotice(data.result.ok ? "info" : "err", data.result.message);
          }
          break;
        }
        case "host:streamDelta": {
          const target = activeStreamTargetRef.current;
          if (!target || target.requestId !== data.requestId) {
            break;
          }
          if (data.statusPhase !== undefined) {
            setStreamPhaseByNode((prev) =>
              prev[target.assistantNodeId] === (data.statusPhase ?? null)
                ? prev
                : { ...prev, [target.assistantNodeId]: data.statusPhase ?? null },
            );
            if (data.statusPhase === "preparing_tools" || data.statusPhase === "connecting_model") {
              setReasoningActiveNodeId((curr) => (curr === target.assistantNodeId ? null : curr));
            }
          }
          if (data.reasoningStarted || data.reasoningDelta) {
            setReasoningActiveNodeId((curr) =>
              curr === target.assistantNodeId ? curr : target.assistantNodeId,
            );
            if (data.statusPhase === undefined) {
              setStreamPhaseByNode((prev) =>
                prev[target.assistantNodeId]
                  ? { ...prev, [target.assistantNodeId]: null }
                  : prev,
              );
            }
          } else if (
            data.reasoningEnded ||
            data.textDelta ||
            data.clarification ||
            data.proposal ||
            data.toolActivity?.status === "running"
          ) {
            setReasoningActiveNodeId((curr) => (curr === target.assistantNodeId ? null : curr));
            if (
              data.statusPhase === undefined &&
              (data.textDelta ||
                data.clarification ||
                data.proposal ||
                data.toolActivity?.status === "running")
            ) {
              setStreamPhaseByNode((prev) =>
                prev[target.assistantNodeId]
                  ? { ...prev, [target.assistantNodeId]: null }
                  : prev,
              );
            }
          }

          const hasStructuralPayload = Boolean(
            data.resetReasoning !== undefined ||
              (data.removeToolActivityIds && data.removeToolActivityIds.length > 0) ||
              data.image ||
              data.audio ||
              data.file ||
              data.toolActivity ||
              data.proposal ||
              data.clarification,
          );
          if (!hasStructuralPayload && (data.textDelta || data.reasoningDelta)) {
            let pending = pendingStreamDeltasRef.current;
            if (
              pending &&
              (pending.requestId !== target.requestId ||
                pending.assistantNodeId !== target.assistantNodeId)
            ) {
              flushPendingStreamDeltas();
              pending = null;
            }
            if (!pending) {
              pending = {
                requestId: target.requestId,
                storeKey: target.storeKey,
                sessionId: target.sessionId,
                assistantNodeId: target.assistantNodeId,
                textDelta: "",
                reasoningDelta: "",
                rafId: null,
              };
              pendingStreamDeltasRef.current = pending;
            }
            if (data.textDelta) pending.textDelta += data.textDelta;
            if (data.reasoningDelta) pending.reasoningDelta += data.reasoningDelta;
            if (pending.rafId === null) {
              pending.rafId = window.requestAnimationFrame(() => {
                flushPendingStreamDeltas();
              });
            }
            break;
          }

          if (hasStructuralPayload) {
            flushPendingStreamDeltas();
            storeDirtyRef.current = true;
            setChatStore((prev) => {
              if (prev.paperItemKey !== target.storeKey) return prev;
              const sess = prev.sessions[target.sessionId];
              if (!sess) return prev;
              const nextSess = updateNode(
                sess,
                target.assistantNodeId,
                (n) => {
                  const prevText = getNodeMarkdownText(n);
                  let nextToolActivities = n.toolActivities;
                  if (
                    data.removeToolActivityIds &&
                    data.removeToolActivityIds.length > 0 &&
                    nextToolActivities
                  ) {
                    const removeSet = new Set(data.removeToolActivityIds);
                    nextToolActivities = nextToolActivities
                      .filter((act) => !removeSet.has(act.id))
                      .map((act) =>
                        act.status === "running" ? { ...act, status: "done" as const } : act,
                      );
                  }
                  if (data.toolActivity) {
                    nextToolActivities = upsertToolActivity(nextToolActivities, data.toolActivity);
                  }
                  return {
                    ...n,
                    parts: data.textDelta
                      ? withMarkdownText(n.parts, prevText + data.textDelta)
                      : n.parts,
                    reasoning:
                      data.resetReasoning !== undefined
                        ? data.resetReasoning
                        : data.reasoningDelta
                          ? (n.reasoning ?? "") + data.reasoningDelta
                          : n.reasoning,
                    ephemeralImages: data.image
                      ? [...(n.ephemeralImages ?? []), data.image]
                      : n.ephemeralImages,
                    ephemeralAudios: data.audio
                      ? [...(n.ephemeralAudios ?? []), data.audio]
                      : n.ephemeralAudios,
                    ephemeralFiles: data.file
                      ? [...(n.ephemeralFiles ?? []), data.file]
                      : n.ephemeralFiles,
                    toolActivities: nextToolActivities,
                    proposals: data.proposal
                      ? upsertProposalList(n.proposals, data.proposal)
                      : n.proposals,
                    clarifications: data.clarification
                      ? upsertClarificationList(n.clarifications, data.clarification)
                      : n.clarifications,
                    updatedAt: Date.now(),
                  };
                },
                false,
              );
              return {
                ...prev,
                sessions: { ...prev.sessions, [target.sessionId]: nextSess },
              };
            });
          }
          break;
        }
        case "host:streamDone": {
          const target = activeStreamTargetRef.current;
          if (!target || target.requestId !== data.requestId) {
            break;
          }
          flushPendingStreamDeltas();
          setChatStore((prev) => {
            if (prev.paperItemKey !== target.storeKey) return prev;
            const sess = prev.sessions[target.sessionId];
            if (!sess) return prev;
            const now = Date.now();
            const updatedSess = updateNode(sess, target.assistantNodeId, (n) => ({
              ...n,
              parts:
                typeof data.finalText === "string"
                  ? withMarkdownText(n.parts, data.finalText)
                  : n.parts,
              citations:
                data.citations && data.citations.length > 0 ? data.citations : n.citations,
              model: data.model,
              usage: data.usage ?? n.usage,
              reasoningDurationMs: data.reasoningDurationMs ?? n.reasoningDurationMs,
              toolActivities: finalizeRunningTools(
                n.toolActivities,
                data.aborted ? "error" : "done",
              ),
              clarifications: n.clarifications?.map((c) =>
                c.status === "pending" ? { ...c, status: "cancelled" as const } : c,
              ),
              updatedAt: now,
            }));
            const prunedRes = data.aborted
              ? pruneEmptyAssistantNode(updatedSess, target.assistantNodeId)
              : { session: updatedSess, pruned: false };
            const nextSess = prunedRes.session;
            const nextStore: PaperChatStore = {
              ...prev,
              updatedAt: now,
              sessions: { ...prev.sessions, [target.sessionId]: nextSess },
            };
            const {
              store: materializedStore,
              pendingMedia,
              newDataUrls,
              mutated,
            } = materializeEphemeralMediaOnStore(nextStore);
            if (mutated && Object.keys(newDataUrls).length > 0) {
              mediaDataUrlsRef.current = { ...mediaDataUrlsRef.current, ...newDataUrls };
              setMediaDataUrls((prevUrls) => ({ ...prevUrls, ...newDataUrls }));
            }
            storeDirtyRef.current = false;
            // When Host already persisted the completed stream run directly to synced storage,
            // skip the redundant second full-store write from the UI iframe — unless we pruned
            // an empty aborted assistant placeholder so synced storage stays clean too.
            if (!data.hostPersisted || prunedRes.pruned) {
              postToHost({
                channel: BRIDGE_CHANNEL,
                type: "ui:saveChatStore",
                store: materializedStore,
                pendingMedia: pendingMedia.length > 0 ? pendingMedia : undefined,
                immediate: true,
              });
            }
            return materializedStore;
          });
          if (data.aborted) {
            setMessageQueues((prev) =>
              pauseSessionQueue(prev, target.storeKey, target.sessionId, "stopped"),
            );
          }
          activeStreamTargetRef.current = null;
          setStreamingRequestId(null);
          setReasoningActiveNodeId(null);
          setStreamPhaseByNode({});
          setReattachedElapsedByNode({});
          break;
        }
        case "host:streamError": {
          const target = activeStreamTargetRef.current;
          if (!target || target.requestId !== data.requestId) {
            break;
          }
          flushPendingStreamDeltas();
          setMessageQueues((prev) =>
            pauseSessionQueue(prev, target.storeKey, target.sessionId, "error"),
          );
          setChatStore((prev) => {
            if (prev.paperItemKey !== target.storeKey) return prev;
            const sess = prev.sessions[target.sessionId];
            if (!sess) return prev;
            const now = Date.now();
            const nextSess = updateNode(sess, target.assistantNodeId, (n) => ({
              ...n,
              error: data.error,
              errorCode: data.code,
              errorAction: data.action,
              toolActivities: finalizeRunningTools(n.toolActivities, "error"),
              clarifications: n.clarifications?.map((c) =>
                c.status === "pending" ? { ...c, status: "cancelled" as const } : c,
              ),
              updatedAt: now,
            }));
            const nextStore: PaperChatStore = {
              ...prev,
              updatedAt: now,
              sessions: { ...prev.sessions, [target.sessionId]: nextSess },
            };
            const {
              store: materializedStore,
              pendingMedia,
              newDataUrls,
              mutated,
            } = materializeEphemeralMediaOnStore(nextStore);
            if (mutated && Object.keys(newDataUrls).length > 0) {
              mediaDataUrlsRef.current = { ...mediaDataUrlsRef.current, ...newDataUrls };
              setMediaDataUrls((prevUrls) => ({ ...prevUrls, ...newDataUrls }));
            }
            storeDirtyRef.current = false;
            if (!data.hostPersisted) {
              postToHost({
                channel: BRIDGE_CHANNEL,
                type: "ui:saveChatStore",
                store: materializedStore,
                pendingMedia: pendingMedia.length > 0 ? pendingMedia : undefined,
                immediate: true,
              });
            }
            return materializedStore;
          });
          activeStreamTargetRef.current = null;
          setStreamingRequestId(null);
          setReasoningActiveNodeId(null);
          setStreamPhaseByNode({});
          setReattachedElapsedByNode({});
          break;
        }
        case "host:compactResult": {
          const target = compactTargetRef.current;
          if (!target || target.requestId !== data.requestId) {
            break;
          }
          compactTargetRef.current = null;
          setCompactingRequestId(null);

          if (data.aborted) {
            if (target.pendingSend) {
              restorePendingSendRef.current?.(target.pendingSend.item);
            }
            break;
          }
          if (!data.ok || !data.summary) {
            const errText = data.error ?? tr("sidebar.noticeCompactFailed");
            setCompactError(errText);
            if (target.pendingSend) {
              if (target.pendingSend.totalContextBeforeSend < effectiveMaxContextRef.current) {
                showTransientNotice("err", errText);
                commitAndDispatchQueuedMessageRef.current?.(target.pendingSend.item, {
                  abortActiveStream: false,
                  skipAutoCompact: true,
                });
              } else {
                restorePendingSendRef.current?.(target.pendingSend.item);
              }
            }
            break;
          }

          setCompactError(null);
          const tokensAfter =
            typeof data.tokensAfter === "number" && data.tokensAfter > 0
              ? data.tokensAfter
              : estimateTokens(data.summary);
          const curStore = storeRef.current;
          if (curStore.paperItemKey === target.storeKey) {
            const sess = curStore.sessions[target.sessionId];
            if (sess) {
              const { session: nextSess } = appendCompactionCheckpoint(
                sess,
                target.afterNodeId,
                data.summary ?? "",
                {
                  tokensBefore: target.tokensBefore,
                  tokensAfter,
                  model: data.model,
                  method: data.method,
                  opaqueCompactionPayload: data.opaqueCompactionPayload,
                },
              );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: Date.now(),
                sessions: { ...curStore.sessions, [target.sessionId]: nextSess },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, false);
            }
          }
          {
            const methodLabel =
              data.method === "native-openai"
                ? "via OpenAI native compaction"
                : data.method === "native-claude"
                  ? "via Claude native compaction"
                  : "via summary checkpoint";
            showTransientNotice(
              "info",
              `${target.isAuto ? "Auto-compacted" : "Compacted"} conversation ${methodLabel}.`,
            );
          }
          if (target.pendingSend) {
            commitAndDispatchQueuedMessageRef.current?.(target.pendingSend.item, {
              abortActiveStream: false,
              skipAutoCompact: true,
            });
          }
          break;
        }
        case "host:themeUpdated": {
          applyThemeSnapshot(data.theme);
          break;
        }
        case "host:contextUpdated": {
          setContext((prev) => {
            if (prev.itemKey !== data.context.itemKey) {
              setIncludeActivePaper(true);
              setPinnedStoreKey(null);
            }
            return data.context;
          });
          break;
        }
        case "host:attachSelection": {
          const text = data.text.trim();
          if (!text) {
            break;
          }
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          const snippetLabel =
            text.length > 26 ? `“${text.slice(0, 26).trimEnd()}…”` : `“${text}”`;
          const pageSuffix = data.pageNumber ? ` (p. ${data.pageNumber})` : "";
          const selectionItem: AttachedContextItem = {
            id: createUuid(),
            kind: "selection",
            key: data.itemKey ?? undefined,
            label: `${snippetLabel}${pageSuffix}`,
            detail: text,
            text,
            pageNumber: data.pageNumber ?? undefined,
            ...(data.sourceKind ? { sourceKind: data.sourceKind } : {}),
            ...(data.annotationKey ? { annotationKey: data.annotationKey } : {}),
            ...(data.annotationColor ? { annotationColor: data.annotationColor } : {}),
            ...(data.annotationType ? { annotationType: data.annotationType } : {}),
            ...(data.comment ? { comment: data.comment } : {}),
            estimatedTokens: estimateTokens(text),
            removable: true,
          };
          setAttachedSelections((prev) => {
            if (
              (data.annotationKey &&
                prev.some((existing) => existing.annotationKey === data.annotationKey)) ||
              isDuplicateSelection(prev, { text, pageNumber: data.pageNumber ?? undefined })
            ) {
              return prev;
            }
            return [...prev, selectionItem];
          });
          if (data.sendImmediately && data.autoPrompt) {
            setPendingAutoSelectionSend({ selection: selectionItem, prompt: data.autoPrompt });
          } else {
            if (data.autoPrompt) {
              fillComposerIfEmpty(data.autoPrompt);
            }
            if (data.focusInput !== false) {
              setTimeout(() => composerFocusRef.current?.focus(), 40);
            }
          }
          break;
        }
        case "host:diagnosticsReport": {
          setDiagnosticsReport(data.report);
          setDiagnosticsLoading(false);
          break;
        }
        case "host:clipboardResult": {
          if (data.mode === "preview") break;
          const snap = data.snapshot;
          let attachedAny = false;
          if (snap.hasText && snap.text) {
            const scrubbed = scrubClipboardText(snap.text);
            const anyRedacted = Boolean(snap.secretsRedacted || scrubbed.secretsRedacted);
            const count = snap.redactedCount ?? scrubbed.redactedCount ?? (anyRedacted ? 1 : 0);
            const mention = buildAttachedClipboardMention({
              label: tr("clipboard.mentionLabel"),
              scrubbed: {
                ...scrubbed,
                secretsRedacted: anyRedacted,
                redactedCount: count,
              },
              redactedSuffix: tr("clipboard.redactedBadge"),
            });
            setSidebarMode("chat");
            setAttachedMentions((prev) => [
              ...prev.filter((m) => m.id !== mention.id),
              mention,
            ]);
            attachedAny = true;
            if (anyRedacted) {
              showTransientNotice(
                "info",
                tr("clipboard.redactedWarning", { count: Math.max(1, count) }),
              );
            }
          }
          if (snap.hasImage && snap.image) {
            const img = snap.image;
            const att: DraftMediaAttachment = {
              id: `clip-img-${createUuid().slice(0, 10)}`,
              mimeType: img.mimeType,
              dataBase64: img.dataBase64,
              dataUrl: `data:${img.mimeType};base64,${img.dataBase64}`,
              name: img.name || "clipboard-image.png",
              byteSize: img.byteSize,
            };
            setSidebarMode("chat");
            setDraftImages((prev) => {
              const unique = deduplicateMediaAttachments(prev, [att]);
              return unique.length > 0 ? [...prev, ...unique] : prev;
            });
            attachedAny = true;
          }
          if (!attachedAny) {
            showTransientNotice("info", tr("clipboard.emptyNotice"));
          } else {
            setTimeout(() => composerFocusRef.current?.focus(), 40);
          }
          break;
        }
        case "host:turnContextSource": {
          if (data.storeKey !== storeRef.current.paperItemKey) break;
          const sess = storeRef.current.sessions[data.sessionId];
          if (!sess || !sess.nodes[data.userNodeId]) break;
          const nextSess = updateNode(
            sess,
            data.userNodeId,
            (n) => ({
              ...n,
              contextSource: data.contextSource,
              updatedAt: Date.now(),
            }),
            false,
          );
          const nextStore: PaperChatStore = {
            ...storeRef.current,
            sessions: { ...storeRef.current.sessions, [data.sessionId]: nextSess },
          };
          setChatStore(nextStore);
          persistStore(nextStore, false, [], { localOnly: true });
          if (data.clipboardRedacted) {
            showTransientNotice("info", tr("clipboard.redactedWarning", { count: 1 }));
          }
          break;
        }
        case "host:attachMention": {
          setSidebarMode("chat");
          setAttachedMentions((prev) =>
            prev.some((m) => m.id === data.mention.id) ? prev : [...prev, data.mention],
          );
          if (data.focusInput !== false) {
            setTimeout(() => composerFocusRef.current?.focus(), 40);
          }
          break;
        }
        case "host:attachMedia": {
          setSidebarMode("chat");
          const att: DraftMediaAttachment = {
            id: `img-${createUuid().slice(0, 12)}`,
            mimeType: data.mimeType,
            dataBase64: data.dataBase64,
            dataUrl: `data:${data.mimeType};base64,${data.dataBase64}`,
            name: data.caption || data.name || "PDF Figure",
            byteSize: Math.round((data.dataBase64.length * 3) / 4),
            ...(data.annotationKey ? { annotationKey: data.annotationKey } : {}),
            pdfCropRef: data.pdfCropRef,
          };
          setDraftImages((prev) => {
            const unique = deduplicateMediaAttachments(prev, [att]);
            return unique.length > 0 ? [...prev, ...unique] : prev;
          });
          if (data.autoPrompt) {
            fillComposerIfEmpty(data.autoPrompt);
          }
          setTimeout(() => composerFocusRef.current?.focus(), 40);
          break;
        }
        case "host:startXRayFromReader": {
          setSidebarMode("chat");
          setPendingReaderXRay({
            mimeType: data.mimeType,
            dataBase64: data.dataBase64,
            name: data.name,
            caption: data.caption,
            pdfCropRef: data.pdfCropRef,
            selectedText: data.selectedText,
            pageNumber: data.pageNumber,
            itemKey: data.itemKey,
            kindHint: data.kindHint,
          });
          break;
        }
        case "host:xrayProgress": {
          setXRayProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:xrayResult": {
          setXRayProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setXRayPrivacyBlockedByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.privacyBlocked!,
            }));
          } else {
            setXRayPrivacyBlockedByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
          }

          const meta = xrayRequestMetaRef.current[data.nodeId];
          const targetStoreKey = meta?.storeKey ?? storeRef.current.paperItemKey;
          const targetSessionId = meta?.sessionId ?? storeRef.current.activeSessionId;
          if (
            targetSessionId &&
            storeRef.current.paperItemKey === targetStoreKey
          ) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[targetSessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const patchedSess = updateNode(
                sess,
                data.nodeId,
                (n) => ({
                  ...n,
                  ...(data.ok && data.payload
                    ? {
                        parts: [
                          { type: "markdown" as const, text: data.markdownSummary ?? "" },
                          { type: "xray_card" as const, payload: data.payload },
                        ],
                        citations: data.citations ?? n.citations,
                        model: data.modelLabel ?? n.model,
                        usage: data.usage ?? n.usage,
                        error: undefined,
                        errorAction: undefined,
                      }
                    : data.aborted
                      ? {
                          parts: [{ type: "markdown" as const, text: "" }],
                          error: trRef.current("xray.cancelledNotice"),
                        }
                      : {
                          error: data.privacyBlocked
                            ? undefined
                            : data.error || trRef.current("xray.failedGeneric"),
                          errorAction: data.privacyBlocked ? "switch-local" : undefined,
                        }),
                  updatedAt: now,
                }),
                true,
              );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: {
                  ...curStore.sessions,
                  [targetSessionId]: patchedSess,
                },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
              if (data.ok && !data.privacyBlocked) {
                delete xrayRequestMetaRef.current[data.nodeId];
              }
            }
          }
          break;
        }
        case "host:attachExternalFile": {
          setDraftFiles((prev) => {
            const unique = deduplicateExternalFiles(prev, [data.file]);
            return unique.length > 0 ? [...prev, ...unique] : prev;
          });
          if (data.notice) {
            showTransientNotice("info", data.notice);
          }
          setTimeout(() => composerFocusRef.current?.focus(), 40);
          break;
        }
        case "host:mentionResults": {
          if (data.requestId === mentionRequestIdRef.current) {
            setMentionResults(data.results);
            setMentionLoading(false);
          }
          break;
        }
        case "host:saveImageNoteResult": {
          showTransientNotice(data.ok ? "info" : "err", data.message);
          break;
        }
        case "host:downloadImageResult":
        case "host:downloadFileResult": {
          if (!data.cancelled) {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:clarificationUpdated": {
          const updated = data.clarification;
          setChatStore((prev) => {
            const { store: nextStore } = replaceClarificationInStore(prev, updated);
            return nextStore;
          });
          setSideQuestionState((prev) => {
            if (!prev) return prev;
            const inStream = prev.streamingClarifications.some((c) => c.id === updated.id);
            const inTurns = prev.turns.some((tr) =>
              tr.clarifications?.some((c) => c.id === updated.id),
            );
            if (!inStream && !inTurns) return prev;
            return {
              ...prev,
              streamingClarifications: inStream
                ? upsertClarificationList(prev.streamingClarifications, updated)
                : prev.streamingClarifications,
              turns: inTurns
                ? prev.turns.map((tr) =>
                    tr.clarifications?.some((c) => c.id === updated.id)
                      ? { ...tr, clarifications: upsertClarificationList(tr.clarifications, updated) }
                      : tr,
                  )
                : prev.turns,
            };
          });
          break;
        }
        case "host:proposalUpdated": {
          const updated = data.proposal;
          setChatStore((prev) => {
            const { store: nextStore, changed } = replaceProposalInStore(prev, updated);
            const activeTarget = activeStreamTargetRef.current;
            const belongsToActiveStream = Boolean(
              activeTarget &&
                prev.paperItemKey === activeTarget.storeKey &&
                prev.sessions[activeTarget.sessionId]?.nodes[
                  activeTarget.assistantNodeId
                ]?.proposals?.some((p) => p.id === updated.id),
            );
            if (changed && updated.status !== "applying" && !belongsToActiveStream) {
              persistStore(nextStore, false);
            }
            return nextStore;
          });
          setSideQuestionState((prev) => {
            if (!prev) return prev;
            const inStream = prev.streamingProposals.some((p) => p.id === updated.id);
            const inTurns = prev.turns.some((tr) =>
              tr.proposals?.some((p) => p.id === updated.id),
            );
            if (!inStream && !inTurns) return prev;
            return {
              ...prev,
              streamingProposals: inStream
                ? upsertProposalList(prev.streamingProposals, updated)
                : prev.streamingProposals,
              turns: inTurns
                ? prev.turns.map((tr) =>
                    tr.proposals?.some((p) => p.id === updated.id)
                      ? { ...tr, proposals: upsertProposalList(tr.proposals, updated) }
                      : tr,
                  )
                : prev.turns,
            };
          });
          if (updated.error) {
            showTransientNotice("err", updated.error);
          } else if (updated.status === "committed") {
            if (updated.kind === "create_annotations") {
              setAnnotationRefreshToken((n) => n + 1);
            }
            const count =
              updated.kind === "create_annotations"
                ? (updated.createdAnnotationKeys?.length ?? updated.items.length)
                : (updated.appliedCount ?? 1);
            const msgByKind: Record<ApprovalProposal["kind"], string> = {
              create_annotations: `Applied ${count} native PDF annotation${count === 1 ? "" : "s"} to Zotero.`,
              update_metadata: `Applied ${count} metadata update${count === 1 ? "" : "s"} to Zotero.`,
              manage_tags: `Updated tags on ${count} Zotero item${count === 1 ? "" : "s"}.`,
              assign_collections: `Updated collections for ${count} Zotero item${count === 1 ? "" : "s"}.`,
              batch_triage: `Applied ${count} Paper Triage update${count === 1 ? "" : "s"} atomically to Zotero.`,
              create_note: `Created Zotero note "${updated.noteCreate?.title ?? ""}".`,
              edit_note: `Patched note "${updated.noteEdit?.noteTitle ?? ""}" (${count} replacement${count === 1 ? "" : "s"}).`,
              import_paper: (() => {
                const attachedPdfs = (updated.paperImports ?? []).filter(
                  (p) => p.selected !== false && p.pdfImportStatus === "attached",
                ).length;
                if (attachedPdfs === count && count > 0) {
                  return `Imported ${count} paper${count === 1 ? "" : "s"} with full-text PDF${count === 1 ? "" : "s"} into Zotero.`;
                }
                if (attachedPdfs > 0) {
                  return `Imported ${count} paper${count === 1 ? "" : "s"} into Zotero (${attachedPdfs} PDF${attachedPdfs === 1 ? "" : "s"} attached).`;
                }
                return `Imported ${count} paper${count === 1 ? "" : "s"} into Zotero (metadata saved; no open-access PDF found).`;
              })(),
              attach_file: `Attached "${updated.fileAttach?.filename ?? "file"}" to Zotero.`,
              read_tool_call: `Executed read tool "${updated.readToolCall?.toolName ?? ""}".`,
              mcp_tool_call: `Executed external MCP tool "${updated.mcpToolCall?.toolName ?? ""}".`,
            };
            showTransientNotice("info", msgByKind[updated.kind]);
          } else if (updated.status === "undone") {
            if (updated.kind === "create_annotations") {
              setAnnotationRefreshToken((n) => n + 1);
            }
            showTransientNotice("info", "Reverted changes atomically in Zotero.");
          } else if (updated.status === "rejected") {
            showTransientNotice("info", "Proposal dismissed — no changes written.");
          }
          break;
        }
        case "host:proposalAttached": {
          const { storeKey: propStoreKey, sessionId: propSessionId, nodeId: propNodeId, proposal } = data;
          setChatStore((prev) => {
            if (prev.paperItemKey !== propStoreKey) return prev;
            const { store: nextStore, changed } = attachProposalToNodeInStore(
              prev,
              propSessionId,
              propNodeId,
              proposal,
            );
            if (changed && proposal.status !== "applying") {
              persistStore(nextStore, false);
            }
            return nextStore;
          });
          if (proposal.error) {
            showTransientNotice("err", proposal.error);
          } else if (proposal.status === "committed" && proposal.kind === "attach_file") {
            showTransientNotice(
              "info",
              `Attached "${proposal.fileAttach?.filename ?? "file"}" to Zotero.`,
            );
          }
          break;
        }
        case "host:annotationSearchResults": {
          if (data.requestId === annotationSearchReqRef.current) {
            setAnnotationResults(data.results);
            setAnnotationTags(
              Array.isArray(data.tags) ? [...data.tags].sort((a, b) => a.localeCompare(b)) : [],
            );
            setAnnotationLoading(false);
          }
          break;
        }
        case "host:ecosystemState": {
          setEcosystemState(data.state);
          const pendingMap: Record<string, boolean> = {};
          for (const srv of data.state.externalMcpServers ?? []) {
            if (srv.oauthStatus === "pending") {
              pendingMap[srv.id] = true;
            }
          }
          setMcpOAuthPendingIds(pendingMap);
          break;
        }
        case "host:fieldPulseStatus": {
          setEcosystemState((prev) => (prev ? { ...prev, fieldPulse: data.status } : prev));
          break;
        }
        case "host:mcpOAuthResult": {
          setMcpOAuthPendingIds((prev) => {
            if (!prev[data.serverId]) return prev;
            const next = { ...prev };
            delete next[data.serverId];
            return next;
          });
          const retryNodeId = pendingMcpRetryByServerRef.current[data.serverId];
          if (retryNodeId) {
            delete pendingMcpRetryByServerRef.current[data.serverId];
          }
          if (data.ok && retryNodeId) {
            showTransientNotice(
              "info",
              trRef.current("mcp.chatReconnectSuccessRetrying", { message: data.message }),
            );
            if (!isStreamingRef.current) {
              handleRegenerateRef.current(retryNodeId);
            }
          } else if (retryNodeId || !data.ok) {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:webAiHandoffResult": {
          showTransientNotice(data.ok ? "info" : "err", data.message);
          break;
        }
        case "host:extractionExportResult": {
          if (data.message !== "Export cancelled.") {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:academicCopyResult": {
          if (data.ok && data.text && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(data.text).catch(() => {});
          }
          showTransientNotice(data.ok ? "info" : "err", data.message);
          break;
        }
        case "host:startMultiPaperCompare": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setPinnedStoreKey(WORKSPACE_STORE_KEY);
          setPendingCompareLaunch({
            mentions: data.mentions,
            totalSelected: data.totalSelected,
            cappedAt: data.cappedAt,
            suggestedPrompt: data.suggestedPrompt,
          });
          break;
        }
        case "host:runLibraryAction": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          if (data.targetStoreKey === WORKSPACE_STORE_KEY) {
            setPinnedStoreKey(WORKSPACE_STORE_KEY);
          } else if (contextItemKeyRef.current !== data.targetStoreKey) {
            setPinnedStoreKey(data.targetStoreKey);
          } else {
            setPinnedStoreKey(null);
          }
          setPendingLibraryActionLaunch({
            actionId: data.actionId,
            label: data.label,
            prompt: data.prompt,
            skillId: data.skillId,
            sendImmediately: data.sendImmediately,
            targetStoreKey: data.targetStoreKey,
            mentions: data.mentions,
            totalSelected: data.totalSelected,
            cappedAt: data.cappedAt,
          });
          break;
        }
        case "host:runSkill": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          setPendingRunSkillId(data.skillId);
          break;
        }
        case "host:runContradictionRadarPreset": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          setPinnedStoreKey(data.targetStoreKey || WORKSPACE_STORE_KEY);
          setPendingContradictionRadarLaunch({
            itemKeys: data.itemKeys,
            collectionKey: data.collectionKey,
            libraryID: data.libraryID,
            focusQuery: data.focusQuery,
            sourceLabel: data.sourceLabel,
            matrixHints: data.matrixHints,
            targetStoreKey: data.targetStoreKey || WORKSPACE_STORE_KEY,
            mentions: data.mentions ?? [],
          });
          break;
        }
        case "host:runMathAuditPreset": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          if (data.itemKey) {
            setPinnedStoreKey(null);
          }
          setPendingMathAuditLaunch({
            itemKey: data.itemKey,
            libraryID: data.libraryID,
            focusHint: data.focusHint,
          });
          break;
        }
        case "host:runToyReproPreset": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          if (data.itemKey) {
            setPinnedStoreKey(null);
          }
          setPendingToyReproLaunch({
            itemKey: data.itemKey,
            libraryID: data.libraryID,
            focusHint: data.focusHint,
          });
          break;
        }
        case "host:runCodeBridgePreset": {
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          if (data.itemKey) {
            setPinnedStoreKey(null);
          }
          setPendingCodeBridgeLaunch({
            itemKey: data.itemKey,
            libraryID: data.libraryID,
            repoUrl: data.repoUrl,
            focusHint: data.focusHint,
          });
          break;
        }
        case "host:runPaperDiffPreset": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          setPinnedStoreKey(data.targetStoreKey || WORKSPACE_STORE_KEY);
          setPendingPaperDiffLaunch({
            baseItemKey: data.baseItemKey,
            targetItemKey: data.targetItemKey,
            baseLibraryID: data.baseLibraryID,
            targetLibraryID: data.targetLibraryID,
            focusHint: data.focusHint,
            targetStoreKey: data.targetStoreKey || WORKSPACE_STORE_KEY,
            mentions: data.mentions ?? [],
          });
          break;
        }
        case "host:runResearchGapsPreset": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          setPinnedStoreKey(data.targetStoreKey || WORKSPACE_STORE_KEY);
          setPendingResearchGapsLaunch({
            itemKeys: data.itemKeys,
            collectionKey: data.collectionKey,
            libraryID: data.libraryID,
            focusQuery: data.focusQuery,
            sourceLabel: data.sourceLabel,
            matrixHints: data.matrixHints,
            targetStoreKey: data.targetStoreKey || WORKSPACE_STORE_KEY,
            mentions: data.mentions ?? [],
          });
          break;
        }
        case "host:researchGapsProgress": {
          setResearchGapsProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              completed: data.completed,
              total: data.total,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:researchGapsResult": {
          setResearchGapsProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setResearchGapsPrivacyByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.privacyBlocked!,
            }));
          } else {
            setResearchGapsPrivacyByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const isCancelled = !data.ok && !data.privacyBlocked && data.error === "Cancelled.";
              let patchedSess: ChatSession;
              if (isCancelled) {
                const prunedRes = pruneEmptyAssistantNode(sess, data.nodeId);
                patchedSess = prunedRes.session;
              } else {
                patchedSess = updateNode(
                  sess,
                  data.nodeId,
                  (n) => ({
                    ...n,
                    ...(data.ok && data.payload
                      ? {
                          parts: [{ type: "research_gaps_card", payload: data.payload }],
                          citations: data.citations ?? n.citations,
                          model: data.modelLabel ?? n.model,
                          usage: data.usage ?? n.usage,
                          error: undefined,
                        }
                      : data.privacyBlocked
                        ? { error: undefined }
                        : {
                            error: data.error || trRef.current("researchGaps.failedGeneric"),
                          }),
                    updatedAt: now,
                  }),
                  true,
                );
              }
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: {
                  ...curStore.sessions,
                  [data.sessionId]: patchedSess,
                },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          } else if (data.ok && data.payload) {
            showTransientNotice(
              "info",
              trRef.current("researchGaps.completedBackgroundNotice", {
                title: data.payload.title,
              }),
            );
          }
          break;
        }
        case "host:researchGapsDraftResult": {
          setResearchGapsDraftingByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (!data.ok || !data.draft) {
            setResearchGapsDraftErrorByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.error || trRef.current("researchGaps.draftFailedGeneric"),
            }));
          } else {
            setResearchGapsDraftErrorByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
            if (storeRef.current.paperItemKey === data.storeKey) {
              const curStore = storeRef.current;
              const sess = curStore.sessions[data.sessionId];
              if (sess?.nodes[data.nodeId]) {
                const now = Date.now();
                const patchedSess = updateNode(
                  sess,
                  data.nodeId,
                  (n) => ({
                    ...n,
                    parts: n.parts.map((part) =>
                      part.type === "research_gaps_card"
                        ? {
                            type: "research_gaps_card" as const,
                            payload: {
                              ...part.payload,
                              proposalDraft: data.draft,
                              updatedAt: now,
                            },
                          }
                        : part,
                    ),
                    updatedAt: now,
                  }),
                  true,
                );
                const nextStore: PaperChatStore = {
                  ...curStore,
                  updatedAt: now,
                  sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
                };
                storeRef.current = nextStore;
                setChatStore(nextStore);
                persistStore(nextStore, true);
              }
            }
          }
          break;
        }
        case "host:researchGapsExportResult": {
          if (!data.cancelled) {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:runPreprintUpgradePreset": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          setPinnedStoreKey(data.targetStoreKey || WORKSPACE_STORE_KEY);
          setPendingPreprintUpgradeLaunch({
            itemKeys: data.itemKeys,
            collectionKey: data.collectionKey,
            libraryID: data.libraryID,
            sourceLabel: data.sourceLabel,
            targetStoreKey: data.targetStoreKey || WORKSPACE_STORE_KEY,
            mentions: data.mentions ?? [],
          });
          break;
        }
        case "host:preprintUpgradeProgress": {
          setPreprintUpgradeProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              completed: data.completed,
              total: data.total,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:preprintUpgradeResult": {
          setPreprintUpgradeProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const isCancelled = !data.ok && data.error === "Cancelled.";
              const patchedSess = isCancelled
                ? pruneEmptyAssistantNode(sess, data.nodeId).session
                : updateNode(
                    sess,
                    data.nodeId,
                    (n) => ({
                      ...n,
                      ...(data.ok && data.payload
                        ? {
                            parts: [{ type: "preprint_upgrade_card", payload: data.payload }],
                            error: undefined,
                          }
                        : {
                            error: data.error || trRef.current("hygiene.preprintFailedGeneric"),
                          }),
                      updatedAt: now,
                    }),
                    true,
                  );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          } else if (data.ok && data.payload) {
            showTransientNotice(
              "info",
              trRef.current("hygiene.completedBackgroundNotice", {
                title: data.payload.title,
              }),
            );
          }
          break;
        }
        case "host:preprintUpgradeProposed": {
          setPreprintUpgradeProposingByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (!data.ok || !data.proposal) {
            setPreprintUpgradeProposeErrorByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.error || trRef.current("hygiene.proposeFailedGeneric"),
            }));
          } else {
            setPreprintUpgradeProposeErrorByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
            if (storeRef.current.paperItemKey === data.storeKey) {
              const curStore = storeRef.current;
              const sess = curStore.sessions[data.sessionId];
              const existingNode = sess?.nodes[data.nodeId];
              if (sess && existingNode) {
                const now = Date.now();
                const existingIds = new Set((existingNode.proposals ?? []).map((p) => p.id));
                const nextProposals = existingIds.has(data.proposal.id)
                  ? existingNode.proposals ?? []
                  : [...(existingNode.proposals ?? []), data.proposal];
                const patchedSess = updateNode(
                  sess,
                  data.nodeId,
                  (n) => ({ ...n, proposals: nextProposals, updatedAt: now }),
                  true,
                );
                const nextStore: PaperChatStore = {
                  ...curStore,
                  updatedAt: now,
                  sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
                };
                storeRef.current = nextStore;
                setChatStore(nextStore);
                persistStore(nextStore, true);
              }
            }
          }
          break;
        }
        case "host:runReadingQueuePreset": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          setPinnedStoreKey(data.targetStoreKey || WORKSPACE_STORE_KEY);
          setPendingReadingQueueLaunch({
            itemKeys: data.itemKeys,
            collectionKey: data.collectionKey,
            libraryID: data.libraryID,
            sourceLabel: data.sourceLabel,
            targetStoreKey: data.targetStoreKey || WORKSPACE_STORE_KEY,
            mentions: data.mentions ?? [],
          });
          break;
        }
        case "host:readingQueueProgress": {
          setReadingQueueProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              completed: data.completed,
              total: data.total,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:readingQueueResult": {
          setReadingQueueProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const isCancelled = !data.ok && data.error === "Cancelled.";
              const patchedSess = isCancelled
                ? pruneEmptyAssistantNode(sess, data.nodeId).session
                : updateNode(
                    sess,
                    data.nodeId,
                    (n) => ({
                      ...n,
                      ...(data.ok && data.payload
                        ? {
                            parts: [{ type: "reading_queue_card", payload: data.payload }],
                            error: undefined,
                          }
                        : {
                            error: data.error || trRef.current("hygiene.queueFailedGeneric"),
                          }),
                      updatedAt: now,
                    }),
                    true,
                  );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          } else if (data.ok && data.payload) {
            showTransientNotice(
              "info",
              trRef.current("hygiene.completedBackgroundNotice", {
                title: data.payload.title,
              }),
            );
          }
          break;
        }
        case "host:readingQueueBriefResult": {
          setReadingQueueBriefGenByNodeItem((prev) => {
            const nodeMap = prev[data.nodeId];
            if (!nodeMap?.[data.itemKey]) return prev;
            const nextNodeMap = { ...nodeMap };
            delete nextNodeMap[data.itemKey];
            return { ...prev, [data.nodeId]: nextNodeMap };
          });
          if (!data.ok || !data.briefOneLiner) {
            setReadingQueueBriefErrByNodeItem((prev) => ({
              ...prev,
              [data.nodeId]: {
                ...(prev[data.nodeId] ?? {}),
                [data.itemKey]: data.error || trRef.current("hygiene.briefFailedGeneric"),
              },
            }));
          } else {
            setReadingQueueBriefErrByNodeItem((prev) => {
              const nodeMap = prev[data.nodeId];
              if (!nodeMap?.[data.itemKey]) return prev;
              const nextNodeMap = { ...nodeMap };
              delete nextNodeMap[data.itemKey];
              return { ...prev, [data.nodeId]: nextNodeMap };
            });
            if (storeRef.current.paperItemKey === data.storeKey) {
              const curStore = storeRef.current;
              const sess = curStore.sessions[data.sessionId];
              if (sess?.nodes[data.nodeId]) {
                const now = Date.now();
                const patchedSess = updateNode(
                  sess,
                  data.nodeId,
                  (n) => ({
                    ...n,
                    parts: n.parts.map((part) =>
                      part.type === "reading_queue_card"
                        ? {
                            type: "reading_queue_card" as const,
                            payload: {
                              ...part.payload,
                              items: part.payload.items.map((it) =>
                                it.itemKey === data.itemKey
                                  ? { ...it, hasBrief: true, briefOneLiner: data.briefOneLiner }
                                  : it,
                              ),
                              updatedAt: now,
                            },
                          }
                        : part,
                    ),
                    updatedAt: now,
                  }),
                  true,
                );
                const nextStore: PaperChatStore = {
                  ...curStore,
                  updatedAt: now,
                  sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
                };
                storeRef.current = nextStore;
                setChatStore(nextStore);
                persistStore(nextStore, true);
              }
            }
          }
          break;
        }
        case "host:runGuidedReadPreset": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          setPinnedStoreKey(data.targetStoreKey || WORKSPACE_STORE_KEY);
          setPendingGuidedReadLaunch({
            itemKey: data.itemKey,
            libraryID: data.libraryID,
            paperTitle: data.paperTitle,
            focusHint: data.focusHint,
            targetStoreKey: data.targetStoreKey,
            mentions: data.mentions,
          });
          break;
        }
        case "host:guidedReadProgress": {
          setGuidedReadProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:guidedReadResult": {
          setGuidedReadProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setGuidedReadPrivacyByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.privacyBlocked!,
            }));
          } else {
            setGuidedReadPrivacyByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            if (sess?.nodes[data.nodeId]) {
              const now = Date.now();
              const patchedSess = updateNode(
                sess,
                data.nodeId,
                (n) => ({
                  ...n,
                  ...(data.ok && data.payload
                    ? {
                        parts: [{ type: "guided_read_card" as const, payload: data.payload }],
                        citations: data.citations ?? n.citations,
                        model: data.modelLabel ?? n.model,
                        usage: data.usage ?? n.usage,
                        error: undefined,
                      }
                    : data.privacyBlocked
                      ? { error: undefined }
                      : {
                          error: data.error || trRef.current("guidedRead.failedGeneric"),
                        }),
                  updatedAt: now,
                }),
                true,
              );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          } else if (data.ok && data.payload) {
            showTransientNotice(
              "info",
              trRef.current("guidedRead.completedBackgroundNotice", {
                title: data.payload.paperTitle,
              }),
            );
          }
          break;
        }
        case "host:guidedReadHighlightsProposed": {
          setGuidedReadProposingByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (!data.ok || !data.proposal) {
            setGuidedReadProposeErrorByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.error || trRef.current("guidedRead.proposeFailedGeneric"),
            }));
          } else {
            setGuidedReadProposeErrorByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
            if (storeRef.current.paperItemKey === data.storeKey) {
              const curStore = storeRef.current;
              const sess = curStore.sessions[data.sessionId];
              if (sess?.nodes[data.nodeId]) {
                const now = Date.now();
                const patchedSess = updateNode(
                  sess,
                  data.nodeId,
                  (n) => ({
                    ...n,
                    proposals: [...(n.proposals ?? []), data.proposal!],
                    updatedAt: now,
                  }),
                  true,
                );
                const nextStore: PaperChatStore = {
                  ...curStore,
                  updatedAt: now,
                  sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
                };
                storeRef.current = nextStore;
                setChatStore(nextStore);
                persistStore(nextStore, true);
              }
            }
          }
          break;
        }
        case "host:launchReadingPath": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowSendModeMenu(false);
          setPinnedStoreKey(data.targetStoreKey || WORKSPACE_STORE_KEY);
          setPendingReadingPathLaunch({
            itemKey: data.itemKey,
            libraryID: data.libraryID,
            paperTitle: data.paperTitle,
            focusHint: data.focusHint,
            targetStoreKey: data.targetStoreKey || WORKSPACE_STORE_KEY,
            mentions: data.mentions,
          });
          break;
        }
        case "host:launchControlledAutoTag": {
          setSidebarMode("chat");
          setPendingControlledAutoTagLaunch({
            itemKeys: data.itemKeys ?? [],
            libraryID: data.libraryID,
            sourceLabel: data.sourceLabel,
            mentions: data.mentions,
            userInstruction: data.userInstruction,
          });
          break;
        }
        case "host:controlledAutoTagProgress": {
          setControlledAutoTagProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              completedItems: data.completedItems,
              totalItems: data.totalItems,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:controlledAutoTagResult": {
          setControlledAutoTagProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setPrivacyBlocked(data.privacyBlocked);
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            if (sess?.nodes[data.nodeId]) {
              const now = Date.now();
              const patchedSess = updateNode(
                sess,
                data.nodeId,
                (n) =>
                  data.ok
                    ? {
                        ...n,
                        parts: data.markdownSummary
                          ? [{ type: "markdown" as const, text: data.markdownSummary }]
                          : n.parts,
                        proposals: data.proposal ? [data.proposal] : n.proposals,
                        model: data.modelLabel ?? n.model,
                        usage: data.usage ?? n.usage,
                        error: undefined,
                        updatedAt: now,
                      }
                    : {
                        ...n,
                        error: data.privacyBlocked
                          ? undefined
                          : data.error || trRef.current("tagTaxonomy.controlledTagFailed"),
                        updatedAt: now,
                      },
                true,
              );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          }
          break;
        }
        case "host:readingPathProgress": {
          setReadingPathProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:readingPathResult": {
          setReadingPathProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setReadingPathPrivacyByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.privacyBlocked!,
            }));
          } else {
            setReadingPathPrivacyByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            if (sess?.nodes[data.nodeId]) {
              const now = Date.now();
              const patchedSess = updateNode(
                sess,
                data.nodeId,
                (n) =>
                  data.ok && data.payload
                    ? {
                        ...n,
                        parts: [{ type: "reading_path_card" as const, payload: data.payload }],
                        citations: data.citations ?? n.citations,
                        model: data.modelLabel ?? n.model,
                        usage: data.usage ?? n.usage,
                        error: undefined,
                        updatedAt: now,
                      }
                    : {
                        ...n,
                        error: data.privacyBlocked
                          ? undefined
                          : data.error || trRef.current("readingPath.failedGeneric"),
                        updatedAt: now,
                      },
                true,
              );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          } else if (data.ok && data.payload) {
            showTransientNotice(
              "info",
              trRef.current("readingPath.completedBackgroundNotice", {
                title: data.payload.targetTitle,
              }),
            );
          }
          break;
        }
        case "host:readingPathImportProposed": {
          setReadingPathProposingByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (!data.ok || !data.proposal) {
            setReadingPathProposeErrorByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.error || trRef.current("readingPath.proposeImportFailedGeneric"),
            }));
          } else {
            setReadingPathProposeErrorByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
            if (storeRef.current.paperItemKey === data.storeKey) {
              const curStore = storeRef.current;
              const sess = curStore.sessions[data.sessionId];
              if (sess?.nodes[data.nodeId]) {
                const now = Date.now();
                const patchedSess = updateNode(
                  sess,
                  data.nodeId,
                  (n) => ({
                    ...n,
                    proposals: [...(n.proposals ?? []), data.proposal!],
                    updatedAt: now,
                  }),
                  true,
                );
                const nextStore: PaperChatStore = {
                  ...curStore,
                  updatedAt: now,
                  sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
                };
                storeRef.current = nextStore;
                setChatStore(nextStore);
                persistStore(nextStore, true);
              }
            }
          }
          break;
        }
        case "host:collectionMemoryUpdated": {
          setCollectionMemory(data.store);
          break;
        }
        case "host:openCollectionMemory": {
          setMemoryDrawerInitialColKey(data.collectionKey ?? null);
          const incomingDrafts =
            data.drafts && data.drafts.length > 0
              ? data.drafts
              : data.draft
                ? [data.draft]
                : null;
          setMemoryDrawerInitialDrafts(incomingDrafts);
          setMemoryDrawerOpen(true);
          postToHost({ channel: BRIDGE_CHANNEL, type: "ui:loadCollectionMemory" });
          break;
        }
        case "host:collectionMemoryActionResult": {
          if (data.action === "save") {
            if (data.ok) {
              showTransientNotice(
                "info",
                tr("memory.savedToCollectionToast", {
                  count: data.savedCount ?? 1,
                  name: data.collectionName ?? "",
                }),
              );
            } else if (data.message) {
              showTransientNotice("info", data.message);
            }
          } else if (data.action === "export" && data.message) {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:readingPathBriefResult": {
          setReadingPathBriefLoadingByNodeItem((prev) => {
            const nodeMap = prev[data.nodeId];
            if (!nodeMap || !nodeMap[data.itemKey]) return prev;
            const nextNode = { ...nodeMap };
            delete nextNode[data.itemKey];
            return { ...prev, [data.nodeId]: nextNode };
          });
          if (!data.ok) {
            setReadingPathBriefErrorByNodeItem((prev) => ({
              ...prev,
              [data.nodeId]: {
                ...(prev[data.nodeId] ?? {}),
                [data.itemKey]: data.error || trRef.current("readingPath.briefFailedGeneric"),
              },
            }));
          } else {
            setReadingPathBriefErrorByNodeItem((prev) => {
              const nodeMap = prev[data.nodeId];
              if (!nodeMap || !nodeMap[data.itemKey]) return prev;
              const nextNode = { ...nodeMap };
              delete nextNode[data.itemKey];
              return { ...prev, [data.nodeId]: nextNode };
            });
            if (storeRef.current.paperItemKey === data.storeKey) {
              const curStore = storeRef.current;
              const sess = curStore.sessions[data.sessionId];
              if (sess?.nodes[data.nodeId]) {
                const now = Date.now();
                const patchedSess = updateNode(
                  sess,
                  data.nodeId,
                  (n) => ({
                    ...n,
                    parts: n.parts.map((part) =>
                      part.type === "reading_path_card"
                        ? {
                            type: "reading_path_card" as const,
                            payload: {
                              ...part.payload,
                              steps: part.payload.steps.map((st) =>
                                st.itemKey === data.itemKey
                                  ? {
                                      ...st,
                                      hasBrief: true,
                                      briefOneLiner: data.briefOneLiner ?? st.briefOneLiner,
                                      briefCoreQuestion:
                                        data.briefCoreQuestion ?? st.briefCoreQuestion,
                                      briefKeyMethod: data.briefKeyMethod ?? st.briefKeyMethod,
                                      briefMainFindings:
                                        data.briefMainFindings ?? st.briefMainFindings,
                                    }
                                  : st,
                              ),
                              updatedAt: now,
                            },
                          }
                        : part,
                    ),
                    updatedAt: now,
                  }),
                  true,
                );
                const nextStore: PaperChatStore = {
                  ...curStore,
                  updatedAt: now,
                  sessions: { ...curStore.sessions, [data.sessionId]: patchedSess },
                };
                storeRef.current = nextStore;
                setChatStore(nextStore);
                persistStore(nextStore, true);
              }
            }
          }
          break;
        }
        case "host:paperDiffProgress": {
          setPaperDiffProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:paperDiffResult": {
          setPaperDiffProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setPaperDiffPrivacyByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.privacyBlocked!,
            }));
          } else {
            setPaperDiffPrivacyByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const isCancelled = !data.ok && !data.privacyBlocked && data.error === "Cancelled.";
              let patchedSess: ChatSession;
              if (isCancelled) {
                const prunedRes = pruneEmptyAssistantNode(sess, data.nodeId);
                patchedSess = prunedRes.session;
              } else {
                patchedSess = updateNode(
                  sess,
                  data.nodeId,
                  (n) => ({
                    ...n,
                    ...(data.ok && data.payload
                      ? {
                          parts: [{ type: "paper_diff_card", payload: data.payload }],
                          citations: data.citations ?? n.citations,
                          model: data.modelLabel ?? n.model,
                          usage: data.usage ?? n.usage,
                          error: undefined,
                        }
                      : data.privacyBlocked
                        ? { error: undefined }
                        : {
                            error: data.error || trRef.current("paperDiff.failedGeneric"),
                          }),
                    updatedAt: now,
                  }),
                  true,
                );
              }
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: {
                  ...curStore.sessions,
                  [data.sessionId]: patchedSess,
                },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          }
          break;
        }
        case "host:mathAuditProgress": {
          setMathAuditProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:mathAuditResult": {
          setMathAuditProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setMathAuditPrivacyByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.privacyBlocked!,
            }));
          } else {
            setMathAuditPrivacyByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const patchedSess = updateNode(
                sess,
                data.nodeId,
                (n) => ({
                  ...n,
                  ...(data.ok && data.report
                    ? {
                        parts: [{ type: "markdown", text: data.markdownSummary ?? "" }],
                        mathAudit: data.report,
                        citations: data.citations ?? n.citations,
                        model: data.modelLabel ?? n.model,
                        usage: data.usage ?? n.usage,
                        error: undefined,
                      }
                    : data.privacyBlocked
                      ? { error: undefined }
                      : {
                          error: data.error || trRef.current("mathAudit.failedGeneric"),
                        }),
                  updatedAt: now,
                }),
                true,
              );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: {
                  ...curStore.sessions,
                  [data.sessionId]: patchedSess,
                },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          }
          break;
        }
        case "host:mathAuditExportResult": {
          if (!data.cancelled) {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:toyReproProgress": {
          setToyReproProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:toyReproResult": {
          setToyReproProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setToyReproPrivacyByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.privacyBlocked!,
            }));
          } else {
            setToyReproPrivacyByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
          }
          if (data.ephemeralImages && data.ephemeralImages.length > 0) {
            setMediaDataUrls((prev) => {
              const next = { ...prev };
              for (const img of data.ephemeralImages!) {
                if (img.assetId && img.dataBase64) {
                  next[img.assetId] = `data:${img.mimeType};base64,${img.dataBase64}`;
                }
              }
              return next;
            });
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const mediaRefParts: ContentPart[] = (data.ephemeralImages ?? [])
                .filter((img) => Boolean(img.assetId && img.dataBase64))
                .map((img) => ({
                  type: "media_ref" as const,
                  assetId: img.assetId!,
                  mimeType: img.mimeType,
                  caption: img.caption,
                  provider: img.provider,
                  model: img.model,
                }));
              const patchedSess = updateNode(
                sess,
                data.nodeId,
                (n) => ({
                  ...n,
                  ...(data.ok && data.payload
                    ? {
                        parts: [
                          { type: "markdown", text: data.markdownSummary ?? "" },
                          ...mediaRefParts,
                        ],
                        toyRepro: data.payload,
                        ephemeralImages: data.ephemeralImages,
                        citations: data.citations ?? n.citations,
                        model: data.modelLabel ?? n.model,
                        usage: data.usage ?? n.usage,
                        error: undefined,
                      }
                    : data.privacyBlocked
                      ? { error: undefined }
                      : {
                          error: data.error || trRef.current("toyRepro.failedGeneric"),
                        }),
                  updatedAt: now,
                }),
                true,
              );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: {
                  ...curStore.sessions,
                  [data.sessionId]: patchedSess,
                },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          }
          break;
        }
        case "host:toyReproExportResult": {
          if (!data.cancelled) {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:toyReproSaveZoteroProposal": {
          setToyReproSavingNodeId((curr) => (curr === data.nodeId ? null : curr));
          if (!data.ok || !data.proposal) {
            showTransientNotice("err", data.error || trRef.current("toyRepro.saveToZoteroFailed"));
            break;
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const attached = attachProposalToNodeInStore(
              storeRef.current,
              data.sessionId,
              data.nodeId,
              data.proposal,
            );
            storeRef.current = attached.store;
            setChatStore(attached.store);
            persistStore(attached.store, true);
          }
          break;
        }
        case "host:codeBridgeProgress": {
          if (isCodeRepoPanelNodeId(data.nodeId)) {
            const paperKey = parseCodeRepoPanelPaperKey(data.nodeId) || "__workspace__";
            setCodeRepoByPaper((prev) => {
              const cur = prev[paperKey];
              if (cur?.requestId && cur.requestId !== data.requestId) return prev;
              return {
                ...prev,
                [paperKey]: {
                  paperKey,
                  repoUrl: cur?.repoUrl,
                  focusHint: cur?.focusHint,
                  report: cur?.report ?? null,
                  loading: true,
                  requestId: data.requestId,
                  progress: {
                    requestId: data.requestId,
                    phase: data.phase,
                    detail: data.detail,
                  },
                  error: null,
                  privacyBlocked: null,
                },
              };
            });
            break;
          }
          setCodeBridgeProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:codeBridgeResult": {
          if (isCodeRepoPanelNodeId(data.nodeId)) {
            const paperKey = parseCodeRepoPanelPaperKey(data.nodeId) || "__workspace__";
            if (data.ok && data.report) {
              saveCachedCodeRepoReport(paperKey, data.report);
            }
            setCodeRepoByPaper((prev) => {
              const cur = prev[paperKey];
              if (cur?.requestId && cur.requestId !== data.requestId) return prev;
              const isCancelled = !data.ok && !data.privacyBlocked && data.error === "Cancelled.";
              return {
                ...prev,
                [paperKey]: {
                  paperKey,
                  repoUrl: data.report?.repo?.url ?? cur?.repoUrl,
                  focusHint: cur?.focusHint,
                  report: data.ok && data.report ? data.report : (cur?.report ?? null),
                  loading: false,
                  requestId: null,
                  progress: null,
                  privacyBlocked: data.privacyBlocked ?? null,
                  error:
                    data.ok || data.privacyBlocked || isCancelled
                      ? null
                      : data.error || trRef.current("codeBridge.failedGeneric"),
                },
              };
            });
            break;
          }
          setCodeBridgeProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setCodeBridgePrivacyByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.privacyBlocked!,
            }));
          } else {
            setCodeBridgePrivacyByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const isCancelled = !data.ok && !data.privacyBlocked && data.error === "Cancelled.";
              let patchedSess: ChatSession;
              if (isCancelled) {
                const prunedRes = pruneEmptyAssistantNode(sess, data.nodeId);
                patchedSess = prunedRes.session;
              } else {
                patchedSess = updateNode(
                  sess,
                  data.nodeId,
                  (n) => ({
                    ...n,
                    ...(data.ok && data.report
                      ? {
                          parts: [{ type: "markdown", text: data.markdownSummary ?? "" }],
                          codeBridge: data.report,
                          citations: data.citations ?? n.citations,
                          model: data.modelLabel ?? n.model,
                          usage: data.usage ?? n.usage,
                          error: undefined,
                        }
                      : data.privacyBlocked
                        ? { error: undefined }
                        : {
                            error: data.error || trRef.current("codeBridge.failedGeneric"),
                          }),
                    updatedAt: now,
                  }),
                  true,
                );
              }
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: {
                  ...curStore.sessions,
                  [data.sessionId]: patchedSess,
                },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          }
          break;
        }
        case "host:codeBridgeExportResult": {
          if (!data.cancelled) {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:openDeepResearchLauncher": {
          setSidebarMode("chat");
          if (data.preset?.collections && data.preset.collections.length > 0) {
            setDeepResearchCollections(data.preset.collections);
          } else {
            postToHost({
              channel: BRIDGE_CHANNEL,
              type: "ui:listDeepResearchCollections",
              libraryID: data.preset?.libraryID,
            });
          }
          setDeepResearchPreset(data.preset ?? null);
          setDeepResearchPreparedPlan(null);
          setDeepResearchPlanError(null);
          setDeepResearchPlanPrivacyBlocked(null);
          setDeepResearchPlanLoading(false);
          setDeepResearchModalOpen(true);
          break;
        }
        case "host:deepResearchCollections": {
          setDeepResearchCollections(data.collections ?? []);
          break;
        }
        case "host:deepResearchPlanReady": {
          if (
            deepResearchPlanReqIdRef.current &&
            data.requestId !== deepResearchPlanReqIdRef.current
          ) {
            break;
          }
          setDeepResearchPlanLoading(false);
          if (data.collections && data.collections.length > 0) {
            setDeepResearchCollections(data.collections);
          }
          if (data.privacyBlocked) {
            setDeepResearchPlanPrivacyBlocked(data.privacyBlocked);
            setDeepResearchPlanError(null);
            setDeepResearchPreparedPlan(null);
          } else if (data.ok && data.plan) {
            setDeepResearchPlanPrivacyBlocked(null);
            setDeepResearchPlanError(null);
            setDeepResearchPreparedPlan(data.plan);
          } else {
            setDeepResearchPlanPrivacyBlocked(null);
            setDeepResearchPreparedPlan(null);
            setDeepResearchPlanError(data.error || trRef.current("deepResearch.planFailedGeneric"));
          }
          break;
        }
        case "host:deepResearchProgress": {
          setDeepResearchProgressByNode((prev) => {
            const existing = prev[data.nodeId];
            return {
              ...prev,
              [data.nodeId]: {
                requestId: data.requestId,
                stage: data.stage,
                detail: data.detail,
                trace: data.trace,
                subQuestions: data.subQuestions,
                zoteroPaperCount: data.zoteroPaperCount,
                webPaperCount: data.webPaperCount,
                pdfsReadCount: data.pdfsReadCount,
                evidenceCount: data.evidenceCount,
                privacyLockedToLocal: data.privacyLockedToLocal,
                startedAt: existing?.startedAt ?? Date.now(),
                cancelling: existing?.cancelling,
              },
            };
          });
          break;
        }
        case "host:deepResearchResult": {
          setDeepResearchProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setDeepResearchPrivacyByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.privacyBlocked!,
            }));
          } else {
            setDeepResearchPrivacyByNode((prev) => {
              if (!prev[data.nodeId]) return prev;
              const next = { ...prev };
              delete next[data.nodeId];
              return next;
            });
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const patchedSess = updateNode(
                sess,
                data.nodeId,
                (n) => ({
                  ...n,
                  ...(data.ok && data.report
                    ? {
                        parts: [
                          {
                            type: "markdown",
                            text: data.markdownSummary ?? data.report.reportMarkdown,
                          },
                        ],
                        deepResearch: data.report,
                        citations: data.citations ?? n.citations,
                        model: data.modelLabel ?? n.model,
                        usage: data.usage ?? n.usage,
                        error: undefined,
                      }
                    : data.privacyBlocked
                      ? { error: undefined }
                      : {
                          error: data.error || trRef.current("deepResearch.failedGeneric"),
                        }),
                  updatedAt: now,
                }),
                true,
              );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: {
                  ...curStore.sessions,
                  [data.sessionId]: patchedSess,
                },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          }
          break;
        }
        case "host:deepResearchImportProposed": {
          setDeepResearchImportPendingByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (!data.ok || !data.proposal) {
            showTransientNotice(
              "err",
              data.error || trRef.current("deepResearch.importProposeFailed"),
            );
            break;
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const existingIds = new Set((existingNode.proposals ?? []).map((p) => p.id));
              if (!existingIds.has(data.proposal.id)) {
                const patchedSess = updateNode(
                  sess,
                  data.nodeId,
                  (n) => ({
                    ...n,
                    proposals: [...(n.proposals ?? []), data.proposal!],
                    updatedAt: now,
                  }),
                  true,
                );
                const nextStore: PaperChatStore = {
                  ...curStore,
                  updatedAt: now,
                  sessions: {
                    ...curStore.sessions,
                    [data.sessionId]: patchedSess,
                  },
                };
                storeRef.current = nextStore;
                setChatStore(nextStore);
                persistStore(nextStore, true);
              }
            }
          }
          showTransientNotice("info", trRef.current("deepResearch.importProposedNotice"));
          break;
        }
        case "host:deepResearchExportResult": {
          if (!data.cancelled) {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:openBilingualReader": {
          setShowStudiosMenu(false);
          setShowHistory(false);
          setShowAnnotations(false);
          setShowChatSearch(false);
          setShowExportMenu(false);
          if (data.targetLang) {
            setBilingualInitialTargetLang(data.targetLang);
          }
          if (data.pageNumber && data.pageNumber >= 1) {
            setBilingualInitialPage(data.pageNumber);
          }
          setSidebarMode("bilingual");
          break;
        }
        case "host:bilingualPageResult": {
          if (bilingualReqIdRef.current && data.requestId !== bilingualReqIdRef.current) {
            break;
          }
          bilingualReqIdRef.current = null;
          bilingualActiveSigRef.current = "";
          setBilingualActiveSig(null);
          setBilingualLoading(false);
          if (data.aborted) {
            break;
          }
          if (data.privacyBlocked) {
            setBilingualPrivacyBlocked(data.privacyBlocked);
            setBilingualError(null);
            break;
          }
          if (data.ok && data.page) {
            setBilingualPageData(data.page);
            setBilingualError(null);
            setBilingualPrivacyBlocked(null);
          } else {
            setBilingualError(data.error || "Translation failed.");
          }
          break;
        }
        case "host:bilingualExportResult": {
          if (!data.cancelled) {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:bilingualCacheCleared": {
          if (data.ok) {
            setBilingualPageData(null);
            setBilingualError(null);
            showTransientNotice("info", trRef.current("bilingual.cacheClearedNotice"));
          }
          break;
        }
        case "host:contradictionRadarProgress": {
          setRadarProgressByNode((prev) => ({
            ...prev,
            [data.nodeId]: {
              requestId: data.requestId,
              phase: data.phase,
              completed: data.completed,
              total: data.total,
              detail: data.detail,
            },
          }));
          break;
        }
        case "host:contradictionRadarResult": {
          setRadarProgressByNode((prev) => {
            if (!prev[data.nodeId]) return prev;
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (data.privacyBlocked) {
            setPrivacyBlocked({
              operation: "chat",
              requestId: data.requestId,
              providerId: data.privacyBlocked.providerId ?? "",
              providerName: data.privacyBlocked.providerName,
              reason: data.privacyBlocked.reason ?? "protected_item",
              matches: data.privacyBlocked.matches,
              localProviders: data.privacyBlocked.localProviders,
            });
          }
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode) {
              const now = Date.now();
              const patchedSess = updateNode(
                sess,
                data.nodeId,
                (n) => ({
                  ...n,
                  ...(data.ok && data.report
                    ? {
                        parts: [{ type: "markdown", text: data.markdownSummary ?? "" }],
                        contradictionRadar: data.report,
                        citations: data.citations ?? n.citations,
                        model: data.modelLabel ?? n.model,
                        usage: data.usage ?? n.usage,
                        error: undefined,
                      }
                    : {
                        error: data.error || trRef.current("radar.failedGeneric"),
                        errorAction: data.privacyBlocked ? "switch-local" : undefined,
                      }),
                  updatedAt: now,
                }),
                true,
              );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: {
                  ...curStore.sessions,
                  [data.sessionId]: patchedSess,
                },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          }
          break;
        }
        case "host:contradictionDraftResult": {
          setRadarDraftingByNode((prev) => {
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (!data.ok || !data.draft) {
            setRadarDraftErrorByNode((prev) => ({
              ...prev,
              [data.nodeId]: data.error || trRef.current("radar.draftFailed"),
            }));
            break;
          }
          setRadarDraftErrorByNode((prev) => {
            const next = { ...prev };
            delete next[data.nodeId];
            return next;
          });
          if (storeRef.current.paperItemKey === data.storeKey) {
            const curStore = storeRef.current;
            const sess = curStore.sessions[data.sessionId];
            const existingNode = sess?.nodes[data.nodeId];
            if (sess && existingNode?.contradictionRadar) {
              const now = Date.now();
              const patchedSess = updateNode(
                sess,
                data.nodeId,
                (n) => ({
                  ...n,
                  contradictionRadar: n.contradictionRadar
                    ? {
                        ...n.contradictionRadar,
                        draftParagraph: data.draft,
                        updatedAt: now,
                      }
                    : n.contradictionRadar,
                  updatedAt: now,
                }),
                true,
              );
              const nextStore: PaperChatStore = {
                ...curStore,
                updatedAt: now,
                sessions: {
                  ...curStore.sessions,
                  [data.sessionId]: patchedSess,
                },
              };
              storeRef.current = nextStore;
              setChatStore(nextStore);
              persistStore(nextStore, true);
            }
          }
          break;
        }
        case "host:contradictionExportResult": {
          if (!data.cancelled) {
            showTransientNotice(data.ok ? "info" : "err", data.message);
          }
          break;
        }
        case "host:ocrStatusUpdated": {
          const next = data.status;
          setOcrStatus(next);
          if (!next) {
            setOcrConfirmOpen(false);
            setOcrForceRerun(false);
          } else {
            if (next.jobState === "running" || next.privacyBlocked) {
              setDismissedOcrKey(null);
            }
            if (next.requestConfirm) {
              setDismissedOcrKey(null);
              if (
                next.totalPages <= OCR_CONFIRMATION_PAGE_THRESHOLD &&
                next.cachedPageCount === 0 &&
                next.resolvedVisionLabel &&
                !next.privacyBlocked
              ) {
                setOcrConfirmOpen(false);
                postToHost({
                  channel: BRIDGE_CHANNEL,
                  type: "ui:startVisionOcr",
                  itemKey: next.itemKey,
                  forceRerun: false,
                });
              } else {
                setOcrForceRerun(next.isComplete);
                setOcrConfirmOpen(true);
              }
            }
          }
          break;
        }
        case "host:ocrExportResult": {
          showTransientNotice(data.ok ? "info" : "err", data.message);
          break;
        }
        case "host:globalChatSearchResults": {
          if (data.requestId === chatSearchReqRef.current) {
            setChatSearchGroups(data.groups);
            setChatSearchStats(data.stats);
            setChatSearchLoading(false);
            setChatSearchRebuilding(false);
          }
          break;
        }
        case "host:navigateToChatNode": {
          setSidebarMode("chat");
          setShowChatSearch(false);
          setShowHistory(false);
          setPinnedStoreKey(data.storeKey);
          setPendingChatNavigation({
            storeKey: data.storeKey,
            sessionId: data.sessionId,
            nodeId: data.nodeId,
          });
          break;
        }
        case "host:focusInput": {
          setSidebarMode("chat");
          setTimeout(() => composerFocusRef.current?.focus(), 40);
          break;
        }
        case "host:openInChatFind": {
          setSidebarMode("chat");
          openInChatFindRef.current();
          break;
        }
        case "host:openPaperTriagePreflight": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowWebAiMenu(false);
          setShowOutlinePopover(false);
          setPaperTriageProgress(null);
          setPaperTriagePreflight(data.preflight);
          break;
        }
        case "host:paperTriageProgress": {
          setPaperTriageProgress(data.progress);
          break;
        }
        case "host:paperTriageComplete": {
          setPaperTriageProgress(null);
          setPaperTriagePreflight(null);
          const triageRes = data.result;
          const curStore = storeRef.current;
          const targetSess =
            (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
            Object.values(curStore.sessions)[0];
          if (targetSess) {
            const path = getActivePath(targetSess);
            const parentId = path[path.length - 1]?.id ?? null;
            const now = Date.now();
            const userPrompt = trRef.current("triage.chatUserSummary", {
              count: triageRes.reports.length,
            });
            const userAppend = appendNode(targetSess, {
              parentId,
              role: "user",
              text: userPrompt,
              now,
            });
            const assistantAppend = appendNode(userAppend.session, {
              parentId: userAppend.node.id,
              role: "assistant",
              text: triageRes.markdownSummary,
              error: triageRes.error,
              now: now + 1,
            });
            let updatedSess = assistantAppend.session;
            if (triageRes.proposal) {
              updatedSess = updateNode(updatedSess, assistantAppend.node.id, (n) => ({
                ...n,
                proposals: [triageRes.proposal!],
              }));
            }
            if (!updatedSess.title || updatedSess.title === "New chat") {
              updatedSess = {
                ...updatedSess,
                title: trRef.current("triage.sessionTitle", {
                  count: triageRes.reports.length,
                }),
              };
            }
            const nextStore: PaperChatStore = {
              ...curStore,
              updatedAt: now + 1,
              activeSessionId: updatedSess.id,
              sessions: {
                ...curStore.sessions,
                [updatedSess.id]: updatedSess,
              },
            };
            storeRef.current = nextStore;
            setChatStore(nextStore);
            persistStore(nextStore, false);
          }
          if (triageRes.error) {
            showTransientNotice("err", triageRes.error);
          } else if (triageRes.cancelled) {
            showTransientNotice("info", trRef.current("triage.noticeCancelled"));
          } else {
            showTransientNotice("info", trRef.current("triage.noticeDone"));
          }
          break;
        }
        case "host:launchHighlightsOutline": {
          setSidebarMode("chat");
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          setShowWebAiMenu(false);
          setShowOutlinePopover(false);
          setShowSendModeMenu(false);
          setPinnedStoreKey(data.targetStoreKey || WORKSPACE_STORE_KEY);
          setPendingLibraryActionLaunch({
            actionId: "builtin-action-highlights-outline",
            label: `${trRef.current("highlightsOutline.sessionPrefix")} — ${data.sourceLabel}`,
            prompt: data.prompt,
            skillId: "builtin-highlights-outline",
            sendImmediately: true,
            targetStoreKey: data.targetStoreKey || WORKSPACE_STORE_KEY,
            mentions: data.mentions ?? [],
            totalSelected: data.paperCount,
            cappedAt: data.paperCount || 20,
          });
          break;
        }
        case "host:sideQuestionDelta": {
          if (sideQuestionReqRef.current !== data.requestId) break;
          setSideQuestionState((prev) => {
            if (!prev || prev.activeRequestId !== data.requestId) return prev;
            let nextText = prev.streamingText;
            let nextReasoning = prev.streamingReasoning;
            let nextIsReasoning = prev.isReasoningStreaming;
            let nextPhase = prev.streamingStatusPhase;
            let nextTools = prev.streamingToolActivities;
            let nextProposals = prev.streamingProposals;
            let nextClarifications = prev.streamingClarifications;
            let nextImages = prev.streamingImages;
            let nextFiles = prev.streamingFiles;

            if (data.statusPhase !== undefined) {
              nextPhase = data.statusPhase;
              if (data.statusPhase === "preparing_tools" || data.statusPhase === "connecting_model") {
                nextIsReasoning = false;
              }
            }
            if (data.resetReasoning !== undefined) {
              nextReasoning = data.resetReasoning;
              nextIsReasoning = false;
            }
            if (data.removeToolActivityIds && data.removeToolActivityIds.length > 0) {
              const removeSet = new Set(data.removeToolActivityIds);
              nextTools = nextTools
                .filter((act) => !removeSet.has(act.id))
                .map((act) => (act.status === "running" ? { ...act, status: "done" } : act));
            }
            if (data.reasoningStarted) {
              nextIsReasoning = true;
              nextPhase = null;
            }
            if (data.reasoningDelta) {
              nextReasoning += data.reasoningDelta;
              nextIsReasoning = true;
              nextPhase = null;
            }
            if (data.reasoningEnded) {
              nextIsReasoning = false;
            }
            if (data.delta) {
              nextText += data.delta;
              nextIsReasoning = false;
              nextPhase = null;
            }
            if (data.toolActivity) {
              nextTools = upsertToolActivity(nextTools, data.toolActivity);
              if (data.toolActivity.status === "running") {
                nextIsReasoning = false;
                nextPhase = null;
              }
            }
            if (data.proposal) {
              nextProposals = upsertProposalList(nextProposals, data.proposal);
              nextPhase = null;
            }
            if (data.clarification) {
              nextClarifications = upsertClarificationList(nextClarifications, data.clarification);
              nextPhase = null;
            }
            if (data.image) {
              const dup = data.image.assetId
                ? nextImages.some((i) => i.assetId === data.image!.assetId)
                : false;
              if (!dup) {
                nextImages = [...nextImages, data.image];
              }
            }
            if (data.file) {
              const dup = data.file.assetId
                ? nextFiles.some((f) => f.assetId === data.file!.assetId)
                : false;
              if (!dup) {
                nextFiles = [...nextFiles, data.file];
              }
            }

            return {
              ...prev,
              streamingText: nextText,
              streamingReasoning: nextReasoning,
              isReasoningStreaming: nextIsReasoning,
              streamingStatusPhase: nextPhase,
              streamingToolActivities: nextTools,
              streamingProposals: nextProposals,
              streamingClarifications: nextClarifications,
              streamingImages: nextImages,
              streamingFiles: nextFiles,
            };
          });
          break;
        }
        case "host:sideQuestionDone": {
          if (sideQuestionReqRef.current === data.requestId) {
            sideQuestionReqRef.current = null;
          }
          setSideQuestionState((prev) => {
            if (!prev || prev.activeRequestId !== data.requestId) return prev;
            const resolvedText = (data.finalText || prev.streamingText).trim();
            const resolvedReasoning = (data.reasoning ?? prev.streamingReasoning).trim() || undefined;
            const resolvedTools = (data.toolActivities ?? prev.streamingToolActivities).map((act) =>
              act.status === "running"
                ? { ...act, status: (data.aborted ? "error" : "done") as "error" | "done" }
                : act,
            );
            const resolvedProposals =
              data.proposals && data.proposals.length > 0
                ? data.proposals
                : prev.streamingProposals;
            const resolvedClarifications =
              data.clarifications && data.clarifications.length > 0
                ? data.clarifications
                : prev.streamingClarifications;
            const resolvedImages =
              data.ephemeralImages && data.ephemeralImages.length > 0
                ? data.ephemeralImages
                : prev.streamingImages;
            const resolvedFiles =
              data.ephemeralFiles && data.ephemeralFiles.length > 0
                ? data.ephemeralFiles
                : prev.streamingFiles;
            const hasContent =
              resolvedText.length > 0 ||
              resolvedProposals.length > 0 ||
              resolvedImages.length > 0 ||
              resolvedFiles.length > 0 ||
              resolvedTools.length > 0;
            const nextTurns = hasContent
              ? [
                  ...prev.turns,
                  {
                    id: createUuid(),
                    role: "assistant" as const,
                    text: resolvedText,
                    ...(resolvedReasoning ? { reasoning: resolvedReasoning } : {}),
                    ...(data.reasoningEffort ? { reasoningEffort: data.reasoningEffort } : {}),
                    ...(typeof data.reasoningDurationMs === "number"
                      ? { reasoningDurationMs: data.reasoningDurationMs }
                      : {}),
                    ...(resolvedTools.length > 0 ? { toolActivities: resolvedTools } : {}),
                    ...(resolvedProposals.length > 0 ? { proposals: resolvedProposals } : {}),
                    ...(resolvedClarifications.length > 0
                      ? { clarifications: resolvedClarifications }
                      : {}),
                    ...(resolvedImages.length > 0 ? { ephemeralImages: resolvedImages } : {}),
                    ...(resolvedFiles.length > 0 ? { ephemeralFiles: resolvedFiles } : {}),
                    citations: data.citations,
                    model: data.model,
                    ...(data.usage ? { usage: data.usage } : {}),
                    createdAt: Date.now(),
                  },
                ]
              : prev.turns;
            return {
              ...prev,
              turns: nextTurns,
              activeRequestId: null,
              streamingText: "",
              streamingReasoning: "",
              isReasoningStreaming: false,
              streamingStatusPhase: null,
              streamingToolActivities: [],
              streamingProposals: [],
              streamingClarifications: [],
              streamingImages: [],
              streamingFiles: [],
            };
          });
          break;
        }
        case "host:sideQuestionError": {
          if (sideQuestionReqRef.current === data.requestId) {
            sideQuestionReqRef.current = null;
          }
          setSideQuestionState((prev) => {
            if (!prev || prev.activeRequestId !== data.requestId) return prev;
            const resetStream = {
              activeRequestId: null as string | null,
              streamingText: "",
              streamingReasoning: "",
              isReasoningStreaming: false,
              streamingStatusPhase: null as StreamStatusPhase | null,
              streamingToolActivities: [] as ToolActivityRecord[],
              streamingProposals: [] as ApprovalProposal[],
              streamingClarifications: [] as ClarificationRequest[],
              streamingImages: [] as GeneratedImageOutput[],
              streamingFiles: [] as GeneratedFileOutput[],
            };
            if (data.privacyBlocked) {
              return {
                ...prev,
                ...resetStream,
                privacyBlocked: data.privacyBlocked,
              };
            }
            return {
              ...prev,
              ...resetStream,
              turns: [
                ...prev.turns,
                {
                  id: createUuid(),
                  role: "assistant" as const,
                  text: "",
                  error: data.error,
                  createdAt: Date.now(),
                },
              ],
            };
          });
          break;
        }
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:ready" });

    return () => {
      window.removeEventListener("message", onMessage);
      if (sideQuestionReqRef.current) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:cancelSideQuestion",
          requestId: sideQuestionReqRef.current,
        });
        sideQuestionReqRef.current = null;
      }
      if (pendingStreamDeltasRef.current?.rafId !== null && pendingStreamDeltasRef.current) {
        window.cancelAnimationFrame(pendingStreamDeltasRef.current.rafId);
        pendingStreamDeltasRef.current = null;
      }
    };
  }, [persistStore, showTransientNotice, flushPendingStreamDeltas]);

  // On-demand lazy hydration for `media_ref` visual assets (e.g. when switching to another
  // session or sibling branch whose images were not hydrated on initial paper open).
  useEffect(() => {
    if (!storeReady || !chatStore.paperItemKey || activePath.length === 0) return;
    const missingIds: string[] = [];
    for (let i = 0; i < activePath.length; i += 1) {
      const node = activePath[i]!;
      for (let j = 0; j < node.parts.length; j += 1) {
        const part = node.parts[j]!;
        if (
          part.type === "media_ref" &&
          !mediaDataUrlsRef.current[part.assetId] &&
          !requestedMediaAssetsRef.current.has(part.assetId)
        ) {
          requestedMediaAssetsRef.current.add(part.assetId);
          missingIds.push(part.assetId);
        } else if (
          part.type === "xray_card" &&
          part.payload.imageAssetId &&
          !mediaDataUrlsRef.current[part.payload.imageAssetId] &&
          !requestedMediaAssetsRef.current.has(part.payload.imageAssetId)
        ) {
          requestedMediaAssetsRef.current.add(part.payload.imageAssetId);
          missingIds.push(part.payload.imageAssetId);
        }
      }
    }
    if (missingIds.length > 0) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:requestMediaAssets",
        storeKey: chatStore.paperItemKey,
        scope: chatStore.paperItemKey === WORKSPACE_STORE_KEY ? "library" : scope,
        assetIds: missingIds,
      });
    }
  }, [
    storeReady,
    chatStore.paperItemKey,
    scope,
    activeSession?.id,
    activeSession?.activeLeafId,
    activePath,
  ]);

  useEffect(() => {
    const isMac = platform === "mac";
    const onKeyDown = (event: KeyboardEvent) => {
      if (isToggleSidebarShortcut(event, isMac, toggleShortcut)) {
        event.preventDefault();
        event.stopPropagation();
        postToHost({ channel: BRIDGE_CHANNEL, type: "ui:toggleSidebar" });
        return;
      }
      if (isInChatFindShortcut(event, isMac)) {
        event.preventDefault();
        event.stopPropagation();
        openInChatFind();
        return;
      }
      const accelKey = isMac ? event.metaKey : event.ctrlKey;
      if (accelKey && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        event.stopPropagation();
        setShowHistory(false);
        setShowChatSearch(false);
        setShowAnnotations(false);
        setShowExportMenu(false);
        setShowWebAiMenu(false);
        setShowOutlinePopover(false);
        setShowProviderMenu(false);
        setShowEffortMenu(false);
        setShowSendModeMenu(false);
        setShowCommandPalette((v) => !v);
        return;
      }
      if (showInChatFind) {
        const again = isInChatFindAgainShortcut(event, isMac);
        if (again) {
          event.preventDefault();
          event.stopPropagation();
          stepInChatFind(again === "prev" ? -1 : 1);
          return;
        }
        if (
          event.key === "Escape" &&
          !document.querySelector(
          ".prism-select-menu, .prism-mention-picker, .prism-slash-picker, .prism-chat-nav.is-open",
        )
        ) {
          event.preventDefault();
          event.stopPropagation();
          closeInChatFind();
          return;
        }
      }
      const accel = isMac ? event.metaKey : event.ctrlKey;
      if (accel && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        event.stopPropagation();
        setSidebarMode("chat");
        setShowHistory(false);
        setShowAnnotations(false);
        setShowExportMenu(false);
        setShowChatSearch((v) => !v);
        return;
      }
      // Quick Abort (FR-13.4): Escape while streaming (only when Chat window is visible and no popover/modal/drawer is open)
      if (
        event.key === "Escape" &&
        sidebarMode === "chat" &&
        isStreaming &&
        !showInChatFind &&
        !showHistory &&
        !showChatSearch &&
        !showAnnotations &&
        !showStudiosMenu &&
        !showExportMenu &&
        !showWebAiMenu &&
        !showOutlinePopover &&
        !showProviderMenu &&
        !showEffortMenu &&
        !showSendModeMenu &&
        !showAttachMenu &&
        !showCommandPalette &&
        !sideQuestionState &&
        !pendingDeleteSession &&
        !lightboxImage &&
        !document.querySelector(
          ".prism-select-menu, .prism-mention-picker, .prism-slash-picker, .prism-chat-nav.is-open",
        )
      ) {
        event.preventDefault();
        stopStreaming();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);

    // Bubble-phase isolation: prevent editing & direction keys (ArrowLeft/Right/Up/Down,
    // Home/End/PageUp/PageDown, Backspace, etc.) inside Prism's chrome:// iframe from bubbling
    // across Gecko's chrome frame boundary into Zotero's parent XUL window (which otherwise steals
    // focus to the item list, sidenav, or PDF reader). Never calls preventDefault() so native
    // caret movement and selection inside TipTap, <input>, and <textarea> stay intact.
    const onBubbleKeyIsolation = (event: KeyboardEvent) => {
      if (event.type === "keydown" && isToggleSidebarShortcut(event, isMac, toggleShortcut)) {
        return;
      }
      event.stopPropagation();
    };
    window.addEventListener("keydown", onBubbleKeyIsolation, false);
    window.addEventListener("keypress", onBubbleKeyIsolation, false);
    window.addEventListener("keyup", onBubbleKeyIsolation, false);

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keydown", onBubbleKeyIsolation, false);
      window.removeEventListener("keypress", onBubbleKeyIsolation, false);
      window.removeEventListener("keyup", onBubbleKeyIsolation, false);
    };
  }, [
    platform,
    toggleShortcut,
    sidebarMode,
    isStreaming,
    showInChatFind,
    showHistory,
    showChatSearch,
    showAnnotations,
    showStudiosMenu,
    showExportMenu,
    showWebAiMenu,
    showOutlinePopover,
    showProviderMenu,
    showEffortMenu,
    showSendModeMenu,
    showAttachMenu,
    showCommandPalette,
    sideQuestionState,
    pendingDeleteSession,
    lightboxImage,
    openInChatFind,
    closeInChatFind,
    stepInChatFind,
    stopStreaming,
  ]);

  // Window-level drag-and-drop safety net across the entire sidebar iframe:
  // - Accepts drops anywhere over the composer box, toolbar, context bar, or chat viewport
  // - Prevents Gecko from navigating the sidebar iframe to a dropped `file://` URL
  // - Stops propagation so Zotero's parent XUL window never steals or rejects drops
  useEffect(() => {
    const onCaptureReset = () => {
      globalDragDepthRef.current = 0;
      setIsSidebarDragOver(false);
    };

    const onBubbleDragEnter = (e: DragEvent) => {
      if (isInternalTipTapDragActive()) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = resolveAllowedDropEffect(e.dataTransfer.effectAllowed);
      }
      globalDragDepthRef.current += 1;
      setIsSidebarDragOver(true);
    };

    const onBubbleDragOver = (e: DragEvent) => {
      if (isInternalTipTapDragActive()) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = resolveAllowedDropEffect(e.dataTransfer.effectAllowed);
      }
      setIsSidebarDragOver(true);
    };

    const onBubbleDragLeave = (e: DragEvent) => {
      if (isInternalTipTapDragActive()) return;
      globalDragDepthRef.current = Math.max(0, globalDragDepthRef.current - 1);
      if (globalDragDepthRef.current === 0 || !e.relatedTarget) {
        globalDragDepthRef.current = 0;
        setIsSidebarDragOver(false);
      }
    };

    const onBubbleDrop = (e: DragEvent) => {
      if (isInternalTipTapDragActive()) return;
      e.preventDefault();
      e.stopPropagation();
      globalDragDepthRef.current = 0;
      setIsSidebarDragOver(false);
      if (handledDropEvents.has(e)) return;
      handledDropEvents.add(e);
      setSidebarMode("chat");
      composerDropHandlerRef.current?.(e.dataTransfer);
    };

    window.addEventListener("drop", onCaptureReset, true);
    window.addEventListener("dragend", onCaptureReset, true);
    window.addEventListener("dragenter", onBubbleDragEnter, false);
    window.addEventListener("dragover", onBubbleDragOver, false);
    window.addEventListener("dragleave", onBubbleDragLeave, false);
    window.addEventListener("drop", onBubbleDrop, false);

    return () => {
      window.removeEventListener("drop", onCaptureReset, true);
      window.removeEventListener("dragend", onCaptureReset, true);
      window.removeEventListener("dragenter", onBubbleDragEnter, false);
      window.removeEventListener("dragover", onBubbleDragOver, false);
      window.removeEventListener("dragleave", onBubbleDragLeave, false);
      window.removeEventListener("drop", onBubbleDrop, false);
    };
  }, []);

  const hasChatMessages = Boolean(activeSession && activePath.length > 0);
  const totalPathMessages = activePath.length;
  const hiddenMessageCount =
    showInChatFind || totalPathMessages <= INITIAL_VISIBLE_MESSAGES + 2
      ? 0
      : Math.max(0, totalPathMessages - visibleMessageLimit);
  hiddenMessageCountRef.current = hiddenMessageCount;
  const visiblePath = useMemo(
    () => (hiddenMessageCount > 0 ? activePath.slice(hiddenMessageCount) : activePath),
    [activePath, hiddenMessageCount],
  );
  const activePathRef = useRef<ChatNode[]>(activePath);
  activePathRef.current = activePath;
  const lastPathNode = activePath.length > 0 ? activePath[activePath.length - 1] : null;
  const lastNodeStreamPhase = lastPathNode ? (streamPhaseByNode[lastPathNode.id] ?? null) : null;
  const lastNodeScrollSignal = lastPathNode
    ? `${lastPathNode.id}:${lastPathNode.updatedAt}:${lastPathNode.parts.length}:${lastPathNode.toolActivities?.length ?? 0}:${lastPathNode.proposals?.length ?? 0}:${lastPathNode.clarifications?.length ?? 0}:${lastPathNode.ephemeralImages?.length ?? 0}:${lastPathNode.ephemeralFiles?.length ?? 0}:${lastPathNode.error ? 1 : 0}`
    : "";
  const activeScrollScopeKey = `${chatStore.paperItemKey}:${activeSession?.id ?? ""}`;

  const handleLoadEarlierMessages = useCallback(() => {
    const container = chatScrollRef.current;
    if (container && !pendingPrependScrollRef.current) {
      pendingPrependScrollRef.current = {
        prevScrollHeight: container.scrollHeight,
        prevScrollTop: container.scrollTop,
      };
    }
    setVisibleMessageLimit((prev) => prev + LOAD_MORE_MESSAGES_STEP);
  }, []);

  // Preserve visual scroll position seamlessly when prepending earlier chat turns
  useLayoutEffect(() => {
    const saved = pendingPrependScrollRef.current;
    if (!saved) return;
    pendingPrependScrollRef.current = null;
    const container = chatScrollRef.current;
    if (!container) return;
    const delta = container.scrollHeight - saved.prevScrollHeight;
    if (delta > 0) {
      container.scrollTop = saved.prevScrollTop + delta;
      lastScrollTopRef.current = container.scrollTop;
    }
  }, [hiddenMessageCount]);

  // Track user scroll / wheel / scrollbar-drag intent so live streaming follows the bottom
  // smoothly without ever fighting a user who intentionally scrolls up to read earlier messages.
  useEffect(() => {
    const container = chatScrollRef.current;
    if (!container) return;

    const canInnerElementScrollUp = (target: EventTarget | null): boolean => {
      let el = target instanceof HTMLElement ? target : null;
      while (el && el !== container) {
        if (el.classList.contains("prism-chat-nav")) {
          return true;
        }
        if (el.scrollHeight > el.clientHeight + 1 && el.scrollTop > 0) {
          const overflowY = window.getComputedStyle(el)?.overflowY;
          if (overflowY === "auto" || overflowY === "scroll") {
            return true;
          }
        }
        el = el.parentElement;
      }
      return false;
    };

    const readMetrics = () => ({
      scrollTop: container.scrollTop,
      clientHeight: container.clientHeight,
      scrollHeight: container.scrollHeight,
    });

    const onScroll = () => {
      const metrics = readMetrics();
      const decision = resolveScrollStateAfterScroll(
        autoFollowRef.current,
        lastScrollTopRef.current,
        metrics,
        isStreamingRef.current,
      );
      lastScrollTopRef.current = metrics.scrollTop;
      autoFollowRef.current = decision.autoFollow;
      setShowScrollToBottom((prev) =>
        prev === decision.showScrollToBottom ? prev : decision.showScrollToBottom,
      );
      if (
        metrics.scrollTop < 100 &&
        hiddenMessageCountRef.current > 0 &&
        !autoFollowRef.current &&
        !pendingPrependScrollRef.current
      ) {
        handleLoadEarlierMessages();
      }
    };

    const onWheel = (event: WheelEvent) => {
      if (canInnerElementScrollUp(event.target)) {
        return;
      }
      const metrics = readMetrics();
      if (shouldDisengageOnWheelUp(event.deltaY, event.deltaX, metrics)) {
        autoFollowRef.current = false;
        const distance = getDistanceFromBottom(metrics);
        const threshold = isStreamingRef.current
          ? STREAMING_SCROLL_TO_BOTTOM_BUTTON_PX
          : SCROLL_TO_BOTTOM_BUTTON_PX;
        if (distance >= threshold) {
          setShowScrollToBottom(true);
        }
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.target !== container) return;
      const rect = container.getBoundingClientRect();
      // Clicking on the vertical scrollbar gutter pauses auto-follow while dragging
      if (event.clientX >= rect.left + container.clientWidth) {
        isUserPointerScrollingRef.current = true;
      }
    };

    const onPointerRelease = () => {
      if (!isUserPointerScrollingRef.current) return;
      isUserPointerScrollingRef.current = false;
      onScroll();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "PageUp" && event.key !== "ArrowUp" && event.key !== "Home") {
        return;
      }
      const activeTag = (event.target as HTMLElement | null)?.tagName;
      if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;
      if ((event.target as HTMLElement | null)?.isContentEditable) return;
      if (container.scrollHeight > container.clientHeight + 4) {
        autoFollowRef.current = false;
      }
    };

    lastScrollTopRef.current = container.scrollTop;
    container.addEventListener("scroll", onScroll, { passive: true });
    container.addEventListener("wheel", onWheel, { passive: true });
    container.addEventListener("pointerdown", onPointerDown, { passive: true });
    container.addEventListener("keydown", onKeyDown, { passive: true });
    window.addEventListener("pointerup", onPointerRelease, { passive: true });
    window.addEventListener("pointercancel", onPointerRelease, { passive: true });

    return () => {
      container.removeEventListener("scroll", onScroll);
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerup", onPointerRelease);
      window.removeEventListener("pointercancel", onPointerRelease);
    };
  }, []);

  // Observe both the message list (streaming text, tool/approval cards, async images, diagrams)
  // and scroll container (composer height changes) to keep bottom pinned whenever auto-follow is on.
  useEffect(() => {
    const container = chatScrollRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const ro = new ResizeObserver(() => {
      if (autoFollowRef.current && !isUserPointerScrollingRef.current) {
        scheduleScrollToBottom();
      } else {
        const metrics = {
          scrollTop: container.scrollTop,
          clientHeight: container.clientHeight,
          scrollHeight: container.scrollHeight,
        };
        const threshold = isStreamingRef.current
          ? STREAMING_SCROLL_TO_BOTTOM_BUTTON_PX
          : SCROLL_TO_BOTTOM_BUTTON_PX;
        const shouldShow = getDistanceFromBottom(metrics) >= threshold;
        setShowScrollToBottom((prev) => (prev === shouldShow ? prev : shouldShow));
      }
    });

    ro.observe(container);
    const listEl = messageListRef.current;
    if (listEl) {
      ro.observe(listEl);
    }

    return () => {
      ro.disconnect();
    };
  }, [hasChatMessages, scheduleScrollToBottom]);

  // Re-engage auto-follow whenever a new generation starts or re-attaches
  useEffect(() => {
    if (!streamingRequestId) return;
    engageAutoFollow(false);
  }, [streamingRequestId, engageAutoFollow]);

  const pendingChatNavigationRef = useRef(pendingChatNavigation);
  pendingChatNavigationRef.current = pendingChatNavigation;

  // Reset auto-follow & progressive window when switching papers or chat sessions (unless jumping to a search hit)
  useEffect(() => {
    if (pendingChatNavigationRef.current) return;
    setVisibleMessageLimit(INITIAL_VISIBLE_MESSAGES);
    engageAutoFollow(false);
  }, [activeScrollScopeKey, engageAutoFollow]);

  // Pin to bottom as streaming tokens, reasoning, tools, and cards commit.
  // During streaming, coalesce scroll pinning into requestAnimationFrame to avoid forced sync layout.
  useLayoutEffect(() => {
    if (!hasChatMessages) {
      setShowScrollToBottom(false);
      return;
    }
    if (autoFollowRef.current && !isUserPointerScrollingRef.current) {
      if (isStreaming) {
        scheduleScrollToBottom();
      } else {
        scrollToBottomImmediate();
      }
    } else {
      const container = chatScrollRef.current;
      if (!container) return;
      const distance = getDistanceFromBottom({
        scrollTop: container.scrollTop,
        clientHeight: container.clientHeight,
        scrollHeight: container.scrollHeight,
      });
      const threshold = isStreaming
        ? STREAMING_SCROLL_TO_BOTTOM_BUTTON_PX
        : SCROLL_TO_BOTTOM_BUTTON_PX;
      const shouldShow = distance >= threshold;
      setShowScrollToBottom((prev) => (prev === shouldShow ? prev : shouldShow));
    }
  }, [
    hasChatMessages,
    activePath.length,
    lastNodeScrollSignal,
    isStreaming,
    lastNodeStreamPhase,
    reasoningActiveNodeId,
    scrollToBottomImmediate,
    scheduleScrollToBottom,
  ]);

  const handleScrollToBottomClick = useCallback(() => {
    engageAutoFollow(true);
  }, [engageAutoFollow]);

  const chatTurnNavItems = useMemo(() => {
    const next = extractChatTurnNavItems(activePath, {
      imageFallback: tr("chatNav.imageTurn"),
      turnFallback: (turnIndex) => tr("chatNav.turnFallback", { index: turnIndex }),
    });
    const prev = prevChatTurnNavItemsRef.current;
    if (
      prev.length === next.length &&
      prev.every(
        (item, idx) =>
          item.id === next[idx]?.id &&
          item.turnIndex === next[idx]?.turnIndex &&
          item.label === next[idx]?.label &&
          item.fullText === next[idx]?.fullText,
      )
    ) {
      return prev;
    }
    prevChatTurnNavItemsRef.current = next;
    return next;
  }, [activePath, tr]);

  const handleJumpToTurn = useCallback((nodeId: string) => {
    const container = chatScrollRef.current;
    if (!container) return;
    autoFollowRef.current = false;

    const scrollToNode = () => {
      const c = chatScrollRef.current;
      if (!c) return;
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(nodeId)
          : nodeId.replace(/["\\]/g, "\\$&");
      const el = c.querySelector<HTMLElement>(`[data-node-id="${escaped}"]`);
      if (el) {
        const containerRect = c.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const targetTop = Math.max(0, elRect.top - containerRect.top + c.scrollTop - 12);
        c.scrollTo({ top: targetTop, behavior: "smooth" });
      }
    };

    const fullPath = activePathRef.current;
    const targetIdx = fullPath.findIndex((n) => n.id === nodeId);
    if (targetIdx >= 0 && targetIdx < hiddenMessageCountRef.current) {
      const neededLimit = Math.max(fullPath.length - targetIdx + 4, INITIAL_VISIBLE_MESSAGES);
      setVisibleMessageLimit((prev) => Math.max(prev, neededLimit));
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(scrollToNode);
      });
    } else {
      scrollToNode();
    }

    if (jumpHighlightTimerRef.current !== null) {
      window.clearTimeout(jumpHighlightTimerRef.current);
    }
    setJumpHighlightNodeId(nodeId);
    jumpHighlightTimerRef.current = window.setTimeout(() => {
      jumpHighlightTimerRef.current = null;
      setJumpHighlightNodeId((curr) => (curr === nodeId ? null : curr));
    }, 1600);
  }, []);

  useEffect(() => {
    return () => {
      if (jumpHighlightTimerRef.current !== null) {
        window.clearTimeout(jumpHighlightTimerRef.current);
      }
      if (autoScrollRafRef.current !== null) {
        window.cancelAnimationFrame(autoScrollRafRef.current);
      }
    };
  }, []);

  const effectiveMaxContext = activeProvider
    ? resolveEffectiveContextTokens(
        activeProvider.maxContextTokens,
        activeProvider.capabilities.contextWindow,
      )
    : maxContextTokens >= 2048
      ? maxContextTokens
      : 128_000;
  effectiveMaxContextRef.current = effectiveMaxContext;

  const implicitPaperTokens = useMemo(() => {
    if (!includeActivePaper || !context.title) return 0;
    const rawTokens = context.estimatedPaperTokens || 2400;
    return computeEffectivePaperTokenBudget(rawTokens, effectiveMaxContext);
  }, [includeActivePaper, context.title, context.estimatedPaperTokens, effectiveMaxContext]);

  const contextItems = useMemo<AttachedContextItem[]>(() => {
    // Only display explicit external / user-attached items (selections, @mentions, uploaded media);
    // the active paper is bound implicitly to each paper chat.
    const mentionPills: AttachedContextItem[] = attachedMentions.map((m) => ({
      id: `mention:${m.id}`,
      kind: m.kind,
      key: m.key,
      label: m.label.length > 26 ? `${m.label.slice(0, 26).trimEnd()}…` : m.label,
      detail: m.subtitle ? `${m.label} — ${m.subtitle}` : m.label,
      ...(m.secretsRedacted ? { secretsRedacted: true } : {}),
      estimatedTokens: m.estimatedTokens,
      removable: true,
    }));

    const mediaPills: AttachedContextItem[] = draftImages.map((img) => ({
      id: `media:${img.id}`,
      kind: "media",
      label: img.name.length > 22 ? `${img.name.slice(0, 22).trimEnd()}…` : img.name,
      detail: img.name,
      estimatedTokens: 850,
      removable: true,
    }));

    const filePills: AttachedContextItem[] = draftFiles.map((f) => ({
      id: `file:${f.id}`,
      kind: "file",
      label: f.name.length > 26 ? `${f.name.slice(0, 26).trimEnd()}…` : f.name,
      detail: `${f.name} (${f.kind === "pdf" ? "External PDF" : "External file"}, ${Math.max(1, Math.round(f.byteSize / 1024))} KB)`,
      estimatedTokens: f.estimatedTokens,
      removable: true,
    }));

    return [...attachedSelections, ...mentionPills, ...mediaPills, ...filePills];
  }, [attachedSelections, attachedMentions, draftImages, draftFiles]);

  const handleRemoveContextItem = (id: string) => {
    if (id === "active-paper") {
      setIncludeActivePaper(false);
      return;
    }
    if (id.startsWith("mention:")) {
      const mentionId = id.slice("mention:".length);
      setAttachedMentions((prev) => prev.filter((item) => item.id !== mentionId));
      return;
    }
    if (id.startsWith("media:")) {
      const imgId = id.slice("media:".length);
      setDraftImages((prev) => prev.filter((item) => item.id !== imgId));
      return;
    }
    if (id.startsWith("file:")) {
      const fileId = id.slice("file:".length);
      setDraftFiles((prev) => prev.filter((item) => item.id !== fileId));
      return;
    }
    setAttachedSelections((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSearchMentions = useCallback((query: string) => {
    const requestId = createUuid();
    mentionRequestIdRef.current = requestId;
    setMentionLoading(true);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:searchMentions",
      requestId,
      query,
    });
  }, []);

  const handleAttachClipboard = useCallback(() => {
    setShowAttachMenu(false);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:readClipboard",
      requestId: createUuid(),
      mode: "attach",
    });
  }, []);

  const handleAttachSelectedAnnotations = useCallback(() => {
    setShowAttachMenu(false);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:attachSelectedAnnotations",
    });
  }, []);

  const unattachedSelectedAnnotations = useMemo(() => {
    const raw = context.selectedAnnotations ?? [];
    if (raw.length === 0) return [];
    const attachedKeys = new Set([
      ...attachedSelections.map((s) => s.annotationKey),
      ...draftImages.map((img) => img.annotationKey),
    ].filter((k): k is string => Boolean(k)));
    return raw.filter((ann) => !attachedKeys.has(ann.annotationKey));
  }, [context.selectedAnnotations, attachedSelections, draftImages]);

  const selectedAnnotationsTooltip = useMemo(() => {
    if (unattachedSelectedAnnotations.length === 0) return undefined;
    const first = unattachedSelectedAnnotations[0]!;
    const snippet = (first.text || first.comment || "").replace(/\s+/g, " ").trim();
    const pagePart = first.pageNumber ? `[p. ${first.pageNumber}] ` : "";
    const trimmed = snippet.length > 90 ? `${snippet.slice(0, 90).trimEnd()}…` : snippet;
    return trimmed
      ? `${pagePart}${trimmed}`
      : tr("contextBridge.selectedAnnotationsTooltip", {
          count: unattachedSelectedAnnotations.length,
        });
  }, [unattachedSelectedAnnotations, tr]);

  const handleSelectMention = useCallback(
    (candidate: MentionCandidate) => {
      if (candidate.kind === "clipboard") {
        handleAttachClipboard();
        return;
      }
      setAttachedMentions((prev) =>
        prev.some((m) => m.id === candidate.id) ? prev : [...prev, candidate],
      );
    },
    [handleAttachClipboard],
  );

  const handleSelectSlashCommand = useCallback((cmd: SlashCommandCandidate) => {
    if (cmd.kind !== "skill" && cmd.kind !== "mcp" && cmd.kind !== "tool") return;
    setActiveSlashCommands((prev) => {
      const base =
        cmd.kind === "skill" ? prev.filter((c) => !c.autoTriggered) : prev;
      return base.some((c) => c.id === cmd.id) ? base : [...base, { ...cmd, autoTriggered: false }];
    });
  }, []);

  const handleSaveImageToNote = useCallback(
    (dataUrl: string, caption: string) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:saveImageToNote",
        dataUrl,
        caption,
        itemKey: context.itemKey,
      });
    },
    [context.itemKey],
  );

  const handleDownloadImage = useCallback((src: string, alt: string) => {
    if (src.startsWith("blob:")) {
      void fetch(src)
        .then((res) => res.blob())
        .then(
          (blob) =>
            new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () =>
                typeof reader.result === "string"
                  ? resolve(reader.result)
                  : reject(new Error("Failed to read image blob"));
              reader.onerror = () => reject(new Error("Failed to read image blob"));
              reader.readAsDataURL(blob);
            }),
        )
        .then((dataUrl) => {
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:downloadImage",
            src: dataUrl,
            filenameHint: alt,
          });
        })
        .catch(() => {
          showTransientNotice("err", "Unable to prepare image for download.");
        });
      return;
    }
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:downloadImage",
      src,
      filenameHint: alt,
    });
  }, []);

  const handleDownloadFile = useCallback(
    (file: {
      assetId?: string;
      filename: string;
      mimeType: string;
      dataUrl?: string;
      textContent?: string;
    }) => {
      const hasZoteroHost = Boolean(window.parent && window.parent !== window);
      if (hasZoteroHost) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:downloadFile",
          filename: file.filename,
          mimeType: file.mimeType,
          dataUrl: file.dataUrl,
          textContent: file.textContent,
          assetId: file.assetId,
          storeKey: storeRef.current.paperItemKey,
          scope: storeRef.current.paperItemKey === WORKSPACE_STORE_KEY ? "library" : "paper",
        });
        return;
      }
      const href =
        file.dataUrl ||
        (file.textContent !== undefined
          ? `data:${file.mimeType || "text/plain"};charset=utf-8,${encodeURIComponent(file.textContent)}`
          : "");
      if (!href) return;
      const a = document.createElement("a");
      a.href = href;
      a.download = file.filename || "prism-output.txt";
      a.click();
    },
    [],
  );

  const handleSaveFileToZotero = useCallback(
    (file: {
      nodeId: string;
      assetId?: string;
      filename: string;
      mimeType: string;
      byteSize?: number;
      dataUrl?: string;
      textContent?: string;
    }) => {
      const activeSessId = storeRef.current.activeSessionId;
      if (!activeSessId) return;
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:saveFileToZotero",
        storeKey: storeRef.current.paperItemKey,
        sessionId: activeSessId,
        nodeId: file.nodeId,
        assetId: file.assetId,
        filename: file.filename,
        mimeType: file.mimeType,
        byteSize: file.byteSize,
        dataUrl: file.dataUrl,
        textContent: file.textContent,
        itemKey: scope === "paper" ? context.itemKey : null,
        scope,
      });
    },
    [context.itemKey, scope],
  );

  const handleApproveProposal = useCallback(
    (
      proposalId: string,
      selectedItemIds: string[],
      proposal: ApprovalProposal,
      selectedOccurrenceIndex?: number | "all",
    ) => {
      const applyingProposal: ApprovalProposal = {
        ...proposal,
        status: "applying",
        error: undefined,
        updatedAt: Date.now(),
      };
      setChatStore((prev) => {
        const { store: nextStore } = replaceProposalInStore(prev, applyingProposal);
        return nextStore;
      });
      setSideQuestionState((prev) => {
        if (!prev) return prev;
        const inStream = prev.streamingProposals.some((p) => p.id === proposal.id);
        const inTurns = prev.turns.some((tr) => tr.proposals?.some((p) => p.id === proposal.id));
        if (!inStream && !inTurns) return prev;
        return {
          ...prev,
          streamingProposals: inStream
            ? upsertProposalList(prev.streamingProposals, applyingProposal)
            : prev.streamingProposals,
          turns: inTurns
            ? prev.turns.map((tr) =>
                tr.proposals?.some((p) => p.id === proposal.id)
                  ? { ...tr, proposals: upsertProposalList(tr.proposals, applyingProposal) }
                  : tr,
              )
            : prev.turns,
        };
      });
      engageAutoFollow(false);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:approveProposal",
        proposalId,
        selectedItemIds,
        selectedOccurrenceIndex,
        proposal,
        storeKey: storeRef.current.paperItemKey,
        scope,
        libraryID: context.libraryID,
      });
    },
    [scope, context.libraryID, engageAutoFollow],
  );

  const handleSaveReplyAsNote = useCallback(
    (payload: {
      title: string;
      markdown: string;
      standalone: boolean;
      citations?: import("../core/types").CitationAnchor[];
      images?: Array<{ src: string; alt?: string }>;
    }) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:saveReplyAsNote",
        title: payload.title,
        markdown: payload.markdown,
        parentItemKey: payload.standalone ? null : context.itemKey,
        standalone: payload.standalone,
        citations: payload.citations,
        images: payload.images,
        libraryID: context.libraryID,
      });
    },
    [context.itemKey, context.libraryID],
  );

  const handleRejectProposal = useCallback(
    (proposalId: string, proposal: ApprovalProposal) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:rejectProposal",
        proposalId,
        proposal,
        storeKey: storeRef.current.paperItemKey,
        scope,
        libraryID: context.libraryID,
      });
    },
    [scope, context.libraryID],
  );

  const handleSubmitClarification = useCallback(
    (clarificationId: string, answers: ClarificationAnswer[], skipped = false) => {
      engageAutoFollow(false);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:submitClarification",
        clarificationId,
        answers,
        skipped,
      });
    },
    [engageAutoFollow],
  );

  const handleUndoProposal = useCallback(
    (proposalId: string, proposal: ApprovalProposal) => {
      const applyingProposal: ApprovalProposal = {
        ...proposal,
        status: "applying",
        error: undefined,
        updatedAt: Date.now(),
      };
      setChatStore((prev) => {
        const { store: nextStore } = replaceProposalInStore(prev, applyingProposal);
        return nextStore;
      });
      setSideQuestionState((prev) => {
        if (!prev) return prev;
        const inStream = prev.streamingProposals.some((p) => p.id === proposal.id);
        const inTurns = prev.turns.some((tr) => tr.proposals?.some((p) => p.id === proposal.id));
        if (!inStream && !inTurns) return prev;
        return {
          ...prev,
          streamingProposals: inStream
            ? upsertProposalList(prev.streamingProposals, applyingProposal)
            : prev.streamingProposals,
          turns: inTurns
            ? prev.turns.map((tr) =>
                tr.proposals?.some((p) => p.id === proposal.id)
                  ? { ...tr, proposals: upsertProposalList(tr.proposals, applyingProposal) }
                  : tr,
              )
            : prev.turns,
        };
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:undoProposal",
        proposalId,
        proposal,
        storeKey: storeRef.current.paperItemKey,
        scope,
        libraryID: context.libraryID,
      });
    },
    [scope, context.libraryID],
  );

  const handleSearchAnnotations = useCallback((query: AnnotationSearchQuery) => {
    const requestId = createUuid();
    annotationSearchReqRef.current = requestId;
    setAnnotationLoading(true);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:searchAnnotations",
      requestId,
      query,
    });
  }, []);

  const handleJumpToAnnotation = useCallback((ann: AnnotationSearchResult) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:jumpToCitation",
      citation: {
        id: ann.annotationKey,
        itemKey: ann.itemKey,
        libraryID: ann.libraryID,
        attachmentKey: ann.attachmentKey,
        pageNumber: ann.pageNumber,
        pageIndex: ann.pageIndex,
        quoteSnippet: ann.text || ann.comment,
        paperTitle: ann.paperTitle,
        label: `p. ${ann.pageNumber}`,
        rects: ann.rects,
        highlightColor: ann.color,
        matchConfidence: ann.rects && ann.rects.length > 0 ? 1 : undefined,
      },
    });
  }, []);

  const handleAttachAnnotationQuote = useCallback(
    (ann: AnnotationSearchResult) => {
      const combined = [
        ann.text ? ann.text : "",
        ann.comment ? `[Note: ${ann.comment}]` : "",
      ]
        .filter(Boolean)
        .join(" ");
      if (!combined) return;
      const snippetLabel =
        combined.length > 26 ? `“${combined.slice(0, 26).trimEnd()}…”` : `“${combined}”`;
      const quoteText = `${combined} — (${ann.paperTitle}, p. ${ann.pageNumber})`;
      setAttachedSelections((prev) => {
        if (
          isDuplicateSelection(prev, {
            key: ann.annotationKey,
            text: quoteText,
            pageNumber: ann.pageNumber,
          })
        ) {
          return prev;
        }
        return [
          ...prev,
          {
            id: createUuid(),
            kind: "selection",
            key: ann.annotationKey,
            label: `${snippetLabel} (p. ${ann.pageNumber})`,
            detail: `${ann.paperTitle} · p. ${ann.pageNumber}\n${combined}`,
            text: quoteText,
            pageNumber: ann.pageNumber,
            estimatedTokens: estimateTokens(combined),
            removable: true,
          },
        ];
      });
      setSidebarMode("chat");
      setShowAnnotations(false);
      showTransientNotice("info", `Attached highlight from p. ${ann.pageNumber} to chat.`);
      setTimeout(() => composerFocusRef.current?.focus(), 40);
    },
    [showTransientNotice],
  );

  const openSettingsWindow = useCallback(
    (preset?: {
      initialTab?: SettingsTabId;
      newProviderCategory?: ProviderCategory;
      anchorId?: string;
    }) => {
      setShowProviderMenu(false);
      setShowEffortMenu(false);
      setShowSendModeMenu(false);
      setShowExportMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openSettings",
        initialTab: preset?.initialTab,
        newProviderCategory: preset?.newProviderCategory,
        anchorId: preset?.anchorId,
      });
    },
    [],
  );

  const openHistoryWindow = useCallback(
    (initialFilter?: "all" | "paper" | "workspace" | "pinned") => {
      setShowProviderMenu(false);
      setShowEffortMenu(false);
      setShowSendModeMenu(false);
      setShowExportMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openHistoryWindow",
        initialFilter,
      });
    },
    [],
  );

  // Sync Bilingual PDF Reader open state with host (accelerates Reader page polling to 350ms).
  // Deliberately keeps any in-flight page translation running in the background when switching
  // to Chat or Code Repo; only switching to a different paper cancels it below.
  useEffect(() => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setBilingualReaderOpen",
      open: bilingualOpen,
    });
    if (!bilingualOpen) {
      setBilingualInitialTargetLang(undefined);
      setBilingualInitialPage(undefined);
    }
  }, [bilingualOpen]);

  // Clear bilingual page snapshot (and cancel any stale in-flight request) when switching active paper / attachment
  useEffect(() => {
    if (bilingualReqIdRef.current) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:cancelBilingualTranslation",
        requestId: bilingualReqIdRef.current,
      });
      bilingualReqIdRef.current = null;
      bilingualActiveSigRef.current = "";
      setBilingualActiveSig(null);
      setBilingualLoading(false);
    }
    setBilingualPageData(null);
    setBilingualError(null);
    setBilingualPrivacyBlocked(null);
    setBilingualInitialPage(undefined);
  }, [context.attachmentKey, context.itemKey]);

  const openBilingualReader = useCallback(
    (opts?: { pageNumber?: number; targetLang?: string }) => {
      setShowStudiosMenu(false);
      setShowProviderMenu(false);
      setShowEffortMenu(false);
      setShowSendModeMenu(false);
      setShowExportMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      setShowOutlinePopover(false);
      if (opts?.targetLang) {
        setBilingualInitialTargetLang(opts.targetLang);
      }
      if (opts?.pageNumber && opts.pageNumber >= 1) {
        setBilingualInitialPage(opts.pageNumber);
      }
      setSidebarMode("bilingual");
    },
    [],
  );

  const toggleBilingualReader = useCallback(() => {
    setShowStudiosMenu(false);
    setShowHistory(false);
    setShowAnnotations(false);
    setShowChatSearch(false);
    setShowExportMenu(false);
    setShowOutlinePopover(false);
    setSidebarMode((prev) => toggleSidebarWorkspaceMode(prev, "bilingual"));
  }, []);

  const handleRequestBilingualPage = useCallback(
    (params: {
      pageNumber: number;
      targetLang: string;
      engine?: BilingualTranslationEngineId;
      forceRetranslate?: boolean;
      overrideLocalProviderId?: string;
      overrideLocalModel?: string;
    }) => {
      const sig = `${context.attachmentKey || context.itemKey || ""}|${params.pageNumber}|${params.targetLang}|${params.engine ?? "auto"}|${params.overrideLocalProviderId || ""}`;
      if (!params.forceRetranslate && bilingualReqIdRef.current && bilingualActiveSigRef.current === sig) {
        return;
      }
      const requestId = `br-${createUuid().slice(0, 12)}`;
      bilingualReqIdRef.current = requestId;
      bilingualActiveSigRef.current = sig;
      setBilingualActiveSig(sig);
      setBilingualLoading(true);
      setBilingualError(null);
      setBilingualPrivacyBlocked(null);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:translateBilingualPage",
        requestId,
        itemKey: context.itemKey ?? undefined,
        attachmentKey: context.attachmentKey ?? undefined,
        libraryID: context.libraryID ?? undefined,
        pageNumber: params.pageNumber,
        targetLang: params.targetLang,
        engine: params.engine,
        forceRetranslate: params.forceRetranslate,
        overrideLocalProviderId: params.overrideLocalProviderId,
        overrideLocalModel: params.overrideLocalModel,
      });
    },
    [context.attachmentKey, context.itemKey, context.libraryID],
  );

  const handleUpdateBilingualConfig = useCallback((patch: Partial<BilingualReaderConfig>) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:saveBilingualConfig",
      config: patch,
    });
  }, []);

  const handleClearBilingualCache = useCallback((attachmentKey: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:clearBilingualCache",
      attachmentKey,
    });
  }, []);

  const handleExportBilingual = useCallback(
    (params: {
      attachmentKey: string;
      paperTitle?: string;
      targetLang: string;
      format: BilingualExportFormat;
      scope: BilingualExportScope;
      currentPage: number;
    }) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:exportBilingualReading",
        requestId: `br-exp-${createUuid().slice(0, 12)}`,
        attachmentKey: params.attachmentKey,
        itemKey: context.itemKey ?? undefined,
        libraryID: context.libraryID ?? undefined,
        paperTitle: params.paperTitle,
        targetLang: params.targetLang,
        format: params.format,
        scope: params.scope,
        currentPage: params.currentPage,
      });
    },
    [context.itemKey, context.libraryID],
  );

  // Dedicated Paper <-> Code Repo Sidebar Workspace (keeps Code Repo cleanly isolated from normal Chat)
  const activePaperCodeKey = context.itemKey || "__workspace__";
  const activeCodeRepoEntry = codeRepoByPaper[activePaperCodeKey] ?? null;
  const effectiveCodeRepoReport = useMemo(() => {
    if (activeCodeRepoEntry?.report) return activeCodeRepoEntry.report;
    const fromLocal = loadCachedCodeRepoReport(activePaperCodeKey);
    if (fromLocal) return fromLocal;
    if (chatStore.paperItemKey === activePaperCodeKey || activePaperCodeKey === "__workspace__") {
      return findLatestCodeBridgeReportInStore(chatStore, context.detectedCodeRepo?.url);
    }
    return null;
  }, [
    activeCodeRepoEntry?.report,
    activePaperCodeKey,
    chatStore,
    context.detectedCodeRepo?.url,
  ]);
  const activeCodeRepoLoading = Boolean(activeCodeRepoEntry?.loading);

  const runCodeRepoPanelAnalysis = useCallback(
    (opts?: {
      itemKey?: string;
      libraryID?: number;
      repoUrl?: string;
      focusHint?: string;
      forceRefresh?: boolean;
      overrideProviderId?: string;
      overrideModel?: string;
      localCodeSnippet?: string;
    }) => {
      const effectiveProviderId = opts?.overrideProviderId ?? activeProvider?.id;
      const effectiveModel = opts?.overrideModel ?? activeProvider?.model;
      if (!effectiveProviderId) {
        showTransientNotice("err", tr("host.noActiveProviderError"));
        openSettingsWindow({ initialTab: "providers" });
        return;
      }

      const paperKey = opts?.itemKey ?? context.itemKey ?? "__workspace__";
      const existing = codeRepoByPaperRef.current[paperKey];
      const requestedRepo = (opts?.repoUrl ?? context.detectedCodeRepo?.url ?? "")
        .trim()
        .toLowerCase()
        .replace(/\/+$/, "");
      const existingRepo = (existing?.repoUrl ?? "").trim().toLowerCase().replace(/\/+$/, "");

      // Deduplicate rapid/repeated clicks when an identical Code Repo analysis is already running
      if (
        existing?.loading &&
        !opts?.forceRefresh &&
        !opts?.localCodeSnippet &&
        !opts?.overrideProviderId &&
        !opts?.focusHint &&
        (!requestedRepo || !existingRepo || requestedRepo === existingRepo)
      ) {
        return;
      }

      if (existing?.loading && existing.requestId) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:cancelCodeBridge",
          requestId: existing.requestId,
        });
      }

      const reqId = createUuid();
      const nodeId = buildCodeRepoPanelNodeId(paperKey);
      const resolvedRepoUrl =
        opts?.repoUrl ?? existing?.repoUrl ?? context.detectedCodeRepo?.url ?? undefined;
      const preservedReport =
        existing?.report ??
        loadCachedCodeRepoReport(paperKey) ??
        (storeRef.current.paperItemKey === paperKey || paperKey === "__workspace__"
          ? findLatestCodeBridgeReportInStore(storeRef.current, resolvedRepoUrl)
          : null);

      setCodeRepoByPaper((prev) => ({
        ...prev,
        [paperKey]: {
          paperKey,
          repoUrl: resolvedRepoUrl,
          focusHint: opts?.focusHint,
          report: preservedReport,
          loading: true,
          requestId: reqId,
          progress: { requestId: reqId, phase: "resolving" },
          error: null,
          privacyBlocked: null,
        },
      }));

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runCodeBridge",
        requestId: reqId,
        storeKey: paperKey,
        sessionId: CODE_REPO_PANEL_SESSION_ID,
        nodeId,
        itemKey: opts?.itemKey ?? context.itemKey ?? undefined,
        libraryID: opts?.libraryID ?? context.libraryID ?? undefined,
        repoUrl: resolvedRepoUrl,
        focusHint: opts?.focusHint,
        forceRefresh: opts?.forceRefresh,
        localCodeSnippet: opts?.localCodeSnippet,
        overrideProviderId: effectiveProviderId,
        overrideModel: effectiveModel,
      });
    },
    [
      activeProvider?.id,
      activeProvider?.model,
      context.detectedCodeRepo?.url,
      context.itemKey,
      context.libraryID,
      openSettingsWindow,
      showTransientNotice,
      tr,
    ],
  );

  const openCodeRepoPanel = useCallback(
    (opts?: {
      itemKey?: string;
      libraryID?: number;
      repoUrl?: string;
      focusHint?: string;
      forceRefresh?: boolean;
      overrideProviderId?: string;
      overrideModel?: string;
      localCodeSnippet?: string;
      autoStart?: boolean;
    }) => {
      setShowStudiosMenu(false);
      setShowProviderMenu(false);
      setShowEffortMenu(false);
      setShowSendModeMenu(false);
      setShowExportMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      setShowOutlinePopover(false);
      setSidebarMode("code_repo");

      const paperKey = opts?.itemKey ?? context.itemKey ?? "__workspace__";
      const entry = codeRepoByPaperRef.current[paperKey];
      const existingReport =
        entry?.report ??
        loadCachedCodeRepoReport(paperKey) ??
        (storeRef.current.paperItemKey === paperKey || paperKey === "__workspace__"
          ? findLatestCodeBridgeReportInStore(
              storeRef.current,
              opts?.repoUrl ?? context.detectedCodeRepo?.url,
            )
          : null);

      const shouldRun = shouldAutoStartCodeRepoAnalysis({
        autoStart: opts?.autoStart,
        forceRefresh: opts?.forceRefresh,
        focusHint: opts?.focusHint,
        localCodeSnippet: opts?.localCodeSnippet,
        overrideProviderId: opts?.overrideProviderId,
        requestedRepoUrl: opts?.repoUrl,
        existingReportUrl: existingReport?.repo?.url,
        hasExistingReport: Boolean(existingReport),
        isLoading: Boolean(entry?.loading),
        hasTargetContext: Boolean(
          opts?.repoUrl || context.detectedCodeRepo?.url || opts?.itemKey || context.itemKey,
        ),
      });
      if (shouldRun) {
        runCodeRepoPanelAnalysis(opts);
      }
    },
    [context.detectedCodeRepo?.url, context.itemKey, runCodeRepoPanelAnalysis],
  );

  const toggleCodeRepoPanel = useCallback(
    (repoUrl?: string) => {
      setShowStudiosMenu(false);
      setShowHistory(false);
      setShowAnnotations(false);
      setShowChatSearch(false);
      setShowExportMenu(false);
      setShowOutlinePopover(false);
      if (sidebarMode === "code_repo") {
        setSidebarMode("chat");
        return;
      }
      // Top bar / pill click opens the dedicated Code Repo workspace without spending tokens
      // automatically; the user can inspect the detected link or click "Analyze Repository".
      openCodeRepoPanel({
        itemKey: context.itemKey ?? undefined,
        libraryID: context.libraryID ?? undefined,
        repoUrl,
        autoStart: false,
      });
    },
    [context.itemKey, context.libraryID, openCodeRepoPanel, sidebarMode],
  );

  const cancelCodeRepoPanelRun = useCallback(() => {
    const entry = codeRepoByPaperRef.current[activePaperCodeKey];
    if (entry?.requestId) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:cancelCodeBridge",
        requestId: entry.requestId,
      });
    }
    setCodeRepoByPaper((prev) => {
      const cur = prev[activePaperCodeKey];
      if (!cur) return prev;
      return {
        ...prev,
        [activePaperCodeKey]: {
          ...cur,
          loading: false,
          requestId: null,
          progress: null,
          error: null,
        },
      };
    });
  }, [activePaperCodeKey]);

  const openExtractionWindow = useCallback(() => {
    setShowProviderMenu(false);
    setShowEffortMenu(false);
    setShowSendModeMenu(false);
    setShowExportMenu(false);
    setShowHistory(false);
    setShowChatSearch(false);
    setShowAnnotations(false);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:openExtractionWindow",
    });
  }, []);

  const openCitationGraphWindow = useCallback(
    (preset?: {
      seedItemKeys?: string[];
      collectionKey?: string;
      selectionMode?: "selected" | "active" | "collection";
    }) => {
      setShowProviderMenu(false);
      setShowEffortMenu(false);
      setShowSendModeMenu(false);
      setShowExportMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openCitationGraphWindow",
        seedItemKeys: preset?.seedItemKeys,
        collectionKey: preset?.collectionKey,
        selectionMode:
          preset?.selectionMode ??
          (context.itemKey ? "active" : context.collectionKey ? "collection" : "selected"),
      });
    },
    [context.itemKey, context.collectionKey],
  );

  const openSlidesStudioWindow = useCallback(
    (opts?: {
      itemKeys?: string[];
      libraryID?: number;
      focusHint?: string;
      seedContextSummary?: string;
      deckId?: string;
    }) => {
      setShowProviderMenu(false);
      setShowEffortMenu(false);
      setShowSendModeMenu(false);
      setShowExportMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      const mentionedItemKeys = attachedMentions
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const defaultKeys =
        mentionedItemKeys.length > 0
          ? context.itemKey && !mentionedItemKeys.includes(context.itemKey)
            ? [context.itemKey, ...mentionedItemKeys].slice(0, 5)
            : mentionedItemKeys.slice(0, 5)
          : context.itemKey
            ? [context.itemKey]
            : undefined;
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openSlidesWindow",
        itemKeys: opts?.itemKeys ?? defaultKeys,
        libraryID: opts?.libraryID ?? context.libraryID ?? undefined,
        focusHint: opts?.focusHint,
        seedContextSummary: opts?.seedContextSummary,
        deckId: opts?.deckId,
      });
    },
    [attachedMentions, context.itemKey, context.libraryID],
  );

  const openBenchmarkExplorerWindow = useCallback(
    (opts?: {
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      focusHint?: string;
      sourceLabel?: string;
      datasetId?: string;
    }) => {
      setShowProviderMenu(false);
      setShowEffortMenu(false);
      setShowSendModeMenu(false);
      setShowExportMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      const mentionedItemKeys = attachedMentions
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const mentionedCol = attachedMentions.find((m) => m.kind === "collection" && m.key);
      const defaultKeys =
        mentionedItemKeys.length > 0
          ? context.itemKey && !mentionedItemKeys.includes(context.itemKey)
            ? [context.itemKey, ...mentionedItemKeys].slice(0, 40)
            : mentionedItemKeys.slice(0, 40)
          : context.itemKey && !mentionedCol
            ? [context.itemKey]
            : undefined;
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openBenchmarkWindow",
        itemKeys: opts?.itemKeys ?? defaultKeys,
        collectionKey:
          opts?.collectionKey ??
          mentionedCol?.key ??
          (!defaultKeys ? context.collectionKey ?? undefined : undefined),
        libraryID: opts?.libraryID ?? mentionedCol?.libraryID ?? context.libraryID ?? undefined,
        focusHint: opts?.focusHint,
        sourceLabel: opts?.sourceLabel ?? mentionedCol?.label ?? context.collectionName ?? undefined,
        datasetId: opts?.datasetId,
      });
    },
    [attachedMentions, context.itemKey, context.collectionKey, context.collectionName, context.libraryID],
  );

  const openFieldPulseWindow = useCallback(
    (opts?: { collectionKey?: string; autoScan?: boolean }) => {
      setShowProviderMenu(false);
      setShowEffortMenu(false);
      setShowSendModeMenu(false);
      setShowExportMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      const mentionedCol = attachedMentions.find((m) => m.kind === "collection" && m.key);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openFieldPulseWindow",
        collectionKey: opts?.collectionKey ?? mentionedCol?.key,
        autoScan: opts?.autoScan,
      });
    },
    [attachedMentions],
  );

  const openCanvasWindow = useCallback(
    (seed?: ResearchCanvasSeedPayload) => {
      setShowProviderMenu(false);
      setShowEffortMenu(false);
      setShowSendModeMenu(false);
      setShowExportMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      let resolvedSeed = seed;
      if (!resolvedSeed) {
        const mentionedCol = attachedMentions.find((m) => m.kind === "collection" && m.key);
        const mentionedItems = attachedMentions
          .filter((m) => m.kind === "item" && m.key)
          .map((m) => m.key);
        if (mentionedCol) {
          resolvedSeed = {
            source: "collection",
            collectionKey: mentionedCol.key,
            libraryID: context.libraryID ?? undefined,
            boardTitle: mentionedCol.label,
          };
        } else if (mentionedItems.length > 0) {
          resolvedSeed = {
            source: "items",
            itemKeys: mentionedItems,
            libraryID: context.libraryID ?? undefined,
          };
        }
      }
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openCanvasWindow",
        seed: resolvedSeed,
      });
    },
    [attachedMentions, context.libraryID],
  );

  const openVisualPreviewWindow = useCallback((payload: VisualPreviewPayload) => {
    const hasZoteroHost = Boolean(window.parent && window.parent !== window);
    if (hasZoteroHost) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openVisualPreview",
        payload,
      });
      return;
    }
    const normalized = normalizeVisualPreviewGallery(payload);
    const active = normalized.items[normalized.activeIndex] ?? normalized.items[0];
    setLightboxGallery({
      items: normalized.items.map((item) => ({
        src: item.src,
        alt: item.title,
        model: item.model,
        provider: item.provider,
        rawSvg: item.rawSvg,
        kind: item.kind === "xray" ? "image" : item.kind,
      })),
      activeIndex: normalized.activeIndex,
    });
    const resolvedKind = active?.kind ?? payload.kind;
    setLightboxImage({
      src: active?.src ?? payload.src,
      alt: active?.title ?? payload.title,
      model: active?.model ?? payload.model,
      provider: active?.provider ?? payload.provider,
      rawSvg: active?.rawSvg ?? payload.rawSvg,
      kind: resolvedKind === "xray" ? "image" : resolvedKind,
    });
  }, []);

  useEffect(() => {
    if (
      !showHistory &&
      !showChatSearch &&
      !showAnnotations &&
      !showStudiosMenu &&
      !showExportMenu &&
      !showWebAiMenu &&
      !showOutlinePopover &&
      !showSendModeMenu &&
      !showAttachMenu
    ) {
      return;
    }
    const handlePointerDown = (e: MouseEvent) => {
      if (pendingDeleteSession) return;
      const target = e.target as Node | null;
      if (!target) return;

      if (
        showHistory &&
        !historyMenuRef.current?.contains(target) &&
        !historyBtnRef.current?.contains(target)
      ) {
        setRenamingSessionId(null);
        setShowHistory(false);
      }
      if (
        showChatSearch &&
        !chatSearchMenuRef.current?.contains(target) &&
        !historyBtnRef.current?.contains(target)
      ) {
        setShowChatSearch(false);
      }
      if (
        showAnnotations &&
        !annotationsMenuRef.current?.contains(target) &&
        !annotationsBtnRef.current?.contains(target) &&
        !studiosWrapRef.current?.contains(target)
      ) {
        setShowAnnotations(false);
      }
      if (showStudiosMenu && !studiosWrapRef.current?.contains(target)) {
        setShowStudiosMenu(false);
      }
      if (showExportMenu && !exportWrapRef.current?.contains(target)) {
        setShowExportMenu(false);
      }
      if (showWebAiMenu && !webAiWrapRef.current?.contains(target)) {
        setShowWebAiMenu(false);
      }
      if (
        showOutlinePopover &&
        !outlineWrapRef.current?.contains(target) &&
        !exportWrapRef.current?.contains(target)
      ) {
        setShowOutlinePopover(false);
      }
      if (showSendModeMenu && !sendModeWrapRef.current?.contains(target)) {
        setShowSendModeMenu(false);
      }
      if (showAttachMenu && !attachMenuWrapRef.current?.contains(target)) {
        setShowAttachMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || pendingDeleteSession) return;
      // Let any open inner PrismSelect dropdown dismiss first on Escape
      if (document.querySelector(".prism-select-menu")) return;
      if (showHistory && !renamingSessionId) {
        setShowHistory(false);
      }
      if (showChatSearch) {
        setShowChatSearch(false);
      }
      if (showAnnotations) {
        setShowAnnotations(false);
      }
      if (showStudiosMenu) {
        setShowStudiosMenu(false);
      }
      if (showExportMenu) {
        setShowExportMenu(false);
      }
      if (showWebAiMenu) {
        setShowWebAiMenu(false);
      }
      if (showOutlinePopover) {
        setShowOutlinePopover(false);
      }
      if (showSendModeMenu) {
        setShowSendModeMenu(false);
      }
      if (showAttachMenu) {
        setShowAttachMenu(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    showHistory,
    showChatSearch,
    showAnnotations,
    showStudiosMenu,
    showExportMenu,
    showWebAiMenu,
    showOutlinePopover,
    showSendModeMenu,
    showAttachMenu,
    pendingDeleteSession,
    renamingSessionId,
  ]);

  const handleNewSession = () => {
    setSidebarMode("chat");
    stopStreaming();
    abortCompacting();
    if (sideQuestionReqRef.current) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:cancelSideQuestion",
        requestId: sideQuestionReqRef.current,
      });
      sideQuestionReqRef.current = null;
    }
    setSideQuestionState(null);
    setCompactError(null);
    const nextSession = createEmptySession(scope);
    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: Date.now(),
      activeSessionId: nextSession.id,
      sessions: {
        ...chatStore.sessions,
        [nextSession.id]: nextSession,
      },
    };
    setChatStore(nextStore);
    persistStore(nextStore, false);
    setShowHistory(false);
    setTimeout(() => composerFocusRef.current?.focus(), 30);
  };

  const handleSelectSession = (sessionId: string) => {
    setSidebarMode("chat");
    if (sessionId === activeSession?.id) {
      setShowHistory(false);
      return;
    }
    stopStreaming();
    abortCompacting();
    if (sideQuestionReqRef.current) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:cancelSideQuestion",
        requestId: sideQuestionReqRef.current,
      });
      sideQuestionReqRef.current = null;
    }
    setSideQuestionState(null);
    setCompactError(null);
    const nextStore: PaperChatStore = {
      ...chatStore,
      activeSessionId: sessionId,
    };
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);
    setShowHistory(false);
  };

  const handleCommitRename = (sessionId: string) => {
    const trimmed = renameDraft.trim();
    setRenamingSessionId(null);
    if (!trimmed) return;
    const nextStore = renameSessionInStore(chatStore, sessionId, trimmed);
    if (nextStore === chatStore) return;
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);
  };

  const handleTogglePinSession = (sessionId: string) => {
    const nextStore = toggleSessionPin(chatStore, sessionId);
    if (nextStore === chatStore) return;
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);
  };

  const handleRequestDeleteSession = (sessionId: string) => {
    const target = chatStore.sessions[sessionId];
    if (!target) return;
    const totalSessions = Object.keys(chatStore.sessions).length;
    setPendingDeleteSession({
      id: sessionId,
      title: target.title || tr("sidebar.untitledChat"),
      nodeCount: Object.keys(target.nodes).length,
      isLastSession: totalSessions <= 1,
    });
  };

  const handleRequestDeleteAllSessions = () => {
    const allSessions = Object.values(chatStore.sessions);
    const totalNodes = allSessions.reduce((acc, s) => acc + Object.keys(s.nodes).length, 0);
    setPendingDeleteSession({
      id: "__all__",
      title: tr("sidebar.allSessionsLabel", { count: allSessions.length }),
      nodeCount: totalNodes,
      isLastSession: true,
      deleteAll: true,
    });
  };

  const handleConfirmDeleteSession = () => {
    if (!pendingDeleteSession) return;
    const { id: sessionId, deleteAll } = pendingDeleteSession;
    setPendingDeleteSession(null);

    stopStreaming();
    abortCompacting();
    setMessageQueues((prev) =>
      deleteAll
        ? clearStoreQueues(prev, chatStore.paperItemKey)
        : clearSessionQueue(prev, chatStore.paperItemKey, sessionId),
    );
    const { store: nextStore, deletedMediaAssetIds } = deleteSessionsFromStore(chatStore, {
      sessionId: deleteAll ? undefined : sessionId,
      deleteAll: Boolean(deleteAll),
      defaultScope: scope,
    });
    if (deletedMediaAssetIds.size > 0) {
      const nextMedia: Record<string, string> = {};
      for (const [assetId, url] of Object.entries(mediaDataUrlsRef.current)) {
        if (!deletedMediaAssetIds.has(assetId)) {
          nextMedia[assetId] = url;
        }
      }
      mediaDataUrlsRef.current = nextMedia;
      setMediaDataUrls(nextMedia);
    }
    storeRef.current = nextStore;
    setChatStore(nextStore);
    // Explicitly notify host to update JSON store (with tombstones) or erase Zotero attachments/notes when empty
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:deleteChatHistory",
      store: nextStore,
      deletedSessionId: sessionId,
      deleteAll: Boolean(deleteAll),
    });
  };

  const dispatchStreamForAssistantNode = useCallback(
    (
      storeAfterInsert: PaperChatStore,
      sessionId: string,
      assistantNodeId: string,
      promptPath: ChatNode[],
      quotesSnapshot: Array<{ text: string; pageNumber?: number; itemKey?: string }>,
      extraMediaDataUrls?: Record<string, string>,
      mentionsSnapshot?: AttachedMentionContext[],
      slashSnapshot?: AttachedSlashCommand[],
      filesSnapshot?: AttachedExternalFile[],
      extraPendingMedia?: Array<{
        assetId: string;
        mimeType: string;
        dataBase64: string;
        caption?: string;
        provider?: string;
        model?: string;
      }>,
      turnOptions?: {
        isolated?: boolean;
        sampling?: SamplingParameters;
      },
    ) => {
      if (!activeProvider) {
        openSettingsWindow();
        return;
      }

      setCompactError(null);
      setPrivacyBlocked(null);
      // Persist the pending user + assistant nodes (and any attached user images/PDFs) ONLY to
      // the device-local profile cache while streaming is in progress so Zotero auto-sync never
      // uploads an empty assistant placeholder mid-stream. When streaming finishes, `host:streamDone`
      // immediately flushes the completed turn (and self-heals all cached user media) to Zotero Sync.
      persistStore(storeAfterInsert, false, extraPendingMedia ?? [], { localOnly: true });

      const requestId = createUuid();
      activeStreamTargetRef.current = {
        requestId,
        storeKey: storeAfterInsert.paperItemKey,
        sessionId,
        assistantNodeId,
      };
      setStreamingRequestId(requestId);
      setReasoningActiveNodeId(null);
      setStreamPhaseByNode({ [assistantNodeId]: "preparing_context" });
      setReattachedElapsedByNode({});

      const mediaResolver = (assetId: string) => {
        const dataUrl = extraMediaDataUrls?.[assetId] ?? mediaDataUrlsRef.current[assetId];
        return dataUrl ? parseDataUrlToImagePart(dataUrl) : null;
      };

      const activeSkillIds = (slashSnapshot ?? [])
        .filter((c) => c.kind === "skill" && c.skillId)
        .map((c) => c.skillId!);
      const promptLastUserNode = [...promptPath].reverse().find((n) => n.role === "user");
      const isIsolatedTurn =
        turnOptions?.isolated === true ||
        promptLastUserNode?.isolated === true ||
        (slashSnapshot ?? []).some((c) => c.isolated === true) ||
        activeSkillIds.some((id) =>
          ecosystemSkillsRef.current.some((s) => s.id === id && s.isolated === true),
        );
      const effectiveTurnSampling =
        turnOptions?.sampling ?? samplingPresetToParameters(samplingPreset);
      const preferredToolNames = (slashSnapshot ?? [])
        .filter((c) => (c.kind === "mcp" || c.kind === "tool") && c.toolName)
        .map((c) => c.toolName!);
      const preferredMcpServerIds = (slashSnapshot ?? [])
        .filter((c) => c.kind === "mcp" && c.serverId && !c.toolName)
        .map((c) => c.serverId!);

      const allowOpaqueCompaction =
        activeProvider.category === "openai" &&
        (!activeProvider.apiStyle || activeProvider.apiStyle === "openai");

      const mergedMediaDataUrls: Record<string, string> = {
        ...mediaDataUrlsRef.current,
        ...(extraMediaDataUrls ?? {}),
      };
      const effectivePromptPath =
        isIsolatedTurn && promptLastUserNode ? [promptLastUserNode] : promptPath;
      const sandboxFiles = collectBranchSandboxFiles(
        effectivePromptPath,
        mergedMediaDataUrls,
        filesSnapshot,
      );

      const userNodeId = promptLastUserNode?.id;

      const chatRequest: ChatStreamRequest = {
        requestId,
        providerId: activeProvider.id,
        scope,
        storeKey: storeAfterInsert.paperItemKey,
        sessionId,
        userNodeId,
        assistantNodeId,
        reasoningEffort: activeReasoningEffort,
        ...(effectiveTurnSampling ? { sampling: effectiveTurnSampling } : {}),
        includeActivePaper,
        attachedQuotes: quotesSnapshot,
        attachedMentions:
          mentionsSnapshot && mentionsSnapshot.length > 0 ? mentionsSnapshot : undefined,
        attachedFiles: filesSnapshot && filesSnapshot.length > 0 ? filesSnapshot : undefined,
        sandboxFiles: sandboxFiles.length > 0 ? sandboxFiles : undefined,
        activeSkillIds: activeSkillIds.length > 0 ? activeSkillIds : undefined,
        ...(isIsolatedTurn ? { isolated: true } : {}),
        preferredToolNames: preferredToolNames.length > 0 ? preferredToolNames : undefined,
        preferredMcpServerIds:
          preferredMcpServerIds.length > 0 ? preferredMcpServerIds : undefined,
        messages: buildLlmHistoryFromPath(effectivePromptPath, mediaResolver, {
          allowOpaqueCompaction,
        }),
      };

      lastDispatchedChatRef.current = {
        storeKey: storeAfterInsert.paperItemKey,
        sessionId,
        assistantNodeId,
        request: chatRequest,
      };

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:sendChat",
        request: chatRequest,
      });
    },
    [
      activeProvider,
      activeReasoningEffort,
      includeActivePaper,
      openSettingsWindow,
      persistStore,
      samplingPreset,
      scope,
    ],
  );

  const handlePickExternalFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const result = await processExternalFiles(files);
    if (result.images.length > 0) {
      setDraftImages((prev) => {
        const unique = deduplicateMediaAttachments(prev, result.images);
        return unique.length > 0 ? [...prev, ...unique] : prev;
      });
    }
    if (result.files.length > 0) {
      setDraftFiles((prev) => {
        const unique = deduplicateExternalFiles(prev, result.files);
        return unique.length > 0 ? [...prev, ...unique] : prev;
      });
      showTransientNotice(
        "info",
        `Attached ${result.files.map((f) => f.name).join(", ")}.`,
      );
    }
    if (result.oversizedNames.length > 0) {
      showTransientNotice(
        "err",
        `Skipped oversized file${result.oversizedNames.length === 1 ? "" : "s"}: ${result.oversizedNames.join(", ")}`,
      );
    } else if (
      result.skippedNames.length > 0 &&
      result.images.length === 0 &&
      result.files.length === 0
    ) {
      showTransientNotice(
        "err",
        `Unsupported file format (${result.skippedNames.join(", ")}). Attach images, PDFs, or text/code documents.`,
      );
    }
    if (externalFileInputRef.current) {
      externalFileInputRef.current.value = "";
    }
  };

  const activeSessionQueue = useMemo(
    () => getSessionQueue(messageQueues, chatStore.paperItemKey, activeSession?.id),
    [messageQueues, chatStore.paperItemKey, activeSession?.id],
  );

  const handleChangeSendWhileStreamingMode = useCallback((mode: SendWhileStreamingMode) => {
    const sanitized = sanitizeSendWhileStreamingMode(mode);
    setSendWhileStreamingMode(sanitized);
    setShowSendModeMenu(false);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setSendWhileStreamingMode",
      mode: sanitized,
    });
  }, []);

  const clearComposerDraft = useCallback(() => {
    promptRecallIndexRef.current = -1;
    dismissedAutoSkillIdsRef.current.clear();
    if (autoTriggerTimerRef.current !== null) {
      window.clearTimeout(autoTriggerTimerRef.current);
      autoTriggerTimerRef.current = null;
    }
    setComposerText("");
    setDraftImages([]);
    setDraftFiles([]);
    setAttachedSelections([]);
    setAttachedMentions([]);
    setActiveSlashCommands([]);
  }, [setComposerText]);

  const buildComposerDraftPayload = (
    overrideText?: string,
    overrideQuotes?: AttachedQuoteItem[],
    overrides?: {
      mentions?: AttachedMentionContext[];
      slashCommands?: SlashCommandCandidate[];
      sessionId?: string;
    },
  ): QueuedChatMessage | null => {
    const resolvedSessionId = overrides?.sessionId ?? activeSession?.id;
    if (!resolvedSessionId) return null;
    const rawText = (overrideText ?? getComposerText()).trim();
    const imagesToSend = overrideText !== undefined ? [] : draftImages;
    const filesToSend = overrideText !== undefined ? [] : draftFiles;
    const selectionsSnapshot = overrideText !== undefined ? [] : attachedSelections;
    const quotesSnapshot: AttachedQuoteItem[] =
      overrideQuotes ??
      selectionsSnapshot
        .filter((item) => item.kind === "selection" && item.text)
        .map((item) => ({
          text: item.text ?? "",
          pageNumber: item.pageNumber,
          itemKey: item.sourceKind === "assistant" ? undefined : item.key,
          ...(item.sourceNodeId ? { sourceNodeId: item.sourceNodeId } : {}),
          ...(item.sourceKind ? { sourceKind: item.sourceKind } : {}),
          ...(item.annotationKey ? { annotationKey: item.annotationKey } : {}),
          ...(item.annotationColor ? { annotationColor: item.annotationColor } : {}),
          ...(item.annotationType ? { annotationType: item.annotationType } : {}),
          ...(item.comment ? { comment: item.comment } : {}),
        }));
    const mentionsSnapshot =
      overrides?.mentions ?? (overrideText !== undefined ? [] : attachedMentions);
    const baseSlashCommands: SlashCommandCandidate[] =
      overrides?.slashCommands ?? (overrideText !== undefined ? [] : activeSlashCommands);
    const slashMap = new Map<string, AttachedSlashCommand>();
    for (const c of baseSlashCommands) {
      slashMap.set(c.id, {
        id: c.id,
        kind: c.kind,
        trigger: c.trigger,
        label: c.label,
        badge: c.badge,
        skillId: c.skillId,
        toolName: c.toolName,
        serverId: c.serverId,
        serverName: c.serverName,
        ...(c.color ? { color: c.color } : {}),
        ...(c.isolated ? { isolated: true } : {}),
        ...(c.autoTriggered ? { autoTriggered: true } : {}),
      });
    }
    if (rawText && ecosystemState?.slashCommands?.length) {
      const typedTriggers = new Set(
        Array.from(rawText.matchAll(/(?:^|\s)(\/[a-zA-Z0-9_:-]{2,80})\b/g)).map((m) =>
          m[1]!.toLowerCase(),
        ),
      );
      if (typedTriggers.size > 0) {
        for (const cand of ecosystemState.slashCommands) {
          if (
            typedTriggers.has(cand.trigger.toLowerCase()) ||
            (cand.toolName && typedTriggers.has(`/${cand.toolName.toLowerCase()}`))
          ) {
            if (!slashMap.has(cand.id)) {
              slashMap.set(cand.id, {
                id: cand.id,
                kind: cand.kind,
                trigger: cand.trigger,
                label: cand.label,
                badge: cand.badge,
                skillId: cand.skillId,
                toolName: cand.toolName,
                serverId: cand.serverId,
                serverName: cand.serverName,
                ...(cand.color ? { color: cand.color } : {}),
                ...(cand.isolated ? { isolated: true } : {}),
              });
            }
          }
        }
      }
    }
    const commandsSnapshot = Array.from(slashMap.values());
    const hasClipboardMention = mentionsSnapshot.some((m) => m.kind === "clipboard");

    if (
      !rawText &&
      imagesToSend.length === 0 &&
      filesToSend.length === 0 &&
      quotesSnapshot.length === 0 &&
      commandsSnapshot.length === 0 &&
      !hasClipboardMention
    ) {
      return null;
    }

    const displayText =
      rawText ||
      (filesToSend.length > 0
        ? `Attached external file${filesToSend.length === 1 ? "" : "s"}: ${filesToSend.map((f) => `\`${f.name}\``).join(", ")}`
        : quotesSnapshot.length > 0 && imagesToSend.length === 0
          ? "Please explain the attached excerpt."
          : commandsSnapshot.length > 0
            ? `Run ${commandsSnapshot.map((c) => c.trigger).join(" ")}`
            : hasClipboardMention
              ? "Please analyze or explain the attached clipboard content."
              : "");

    return {
      id: createUuid(),
      storeKey: storeRef.current.paperItemKey,
      sessionId: resolvedSessionId,
      rawText,
      displayText,
      quotes: quotesSnapshot,
      selections: selectionsSnapshot,
      mentions: mentionsSnapshot,
      slashCommands: baseSlashCommands,
      attachedCommands: commandsSnapshot,
      images: imagesToSend,
      files: filesToSend,
      ...(singleTurnIsolated ? { isolated: true } : {}),
      ...(samplingPreset !== "default"
        ? { sampling: samplingPresetToParameters(samplingPreset) }
        : {}),
      createdAt: Date.now(),
    };
  };

  const restorePendingSendToComposer = useCallback(
    (item: QueuedChatMessage) => {
      const composerEmpty =
        !getComposerText().trim() &&
        draftImages.length === 0 &&
        draftFiles.length === 0 &&
        attachedSelections.length === 0 &&
        attachedMentions.length === 0 &&
        activeSlashCommands.length === 0;
      if (composerEmpty) {
        setComposerText(item.rawText, { focusEnd: true });
        if (item.images.length > 0) setDraftImages(item.images);
        if (item.files.length > 0) setDraftFiles(item.files);
        if (item.selections.length > 0) setAttachedSelections(item.selections);
        if (item.mentions.length > 0) setAttachedMentions(item.mentions);
        if (item.slashCommands.length > 0) setActiveSlashCommands(item.slashCommands);
        if (item.isolated) setSingleTurnIsolated(true);
        if (item.sampling) setSamplingPreset(samplingParametersToPresetId(item.sampling));
        return;
      }
      setMessageQueues((prev) => {
        const queued = enqueueSessionMessage(prev, item);
        const paused = pauseSessionQueue(queued, item.storeKey, item.sessionId, "stopped");
        messageQueuesRef.current = paused;
        return paused;
      });
    },
    [
      activeSlashCommands.length,
      attachedMentions.length,
      attachedSelections.length,
      draftFiles.length,
      draftImages.length,
      getComposerText,
      setComposerText,
    ],
  );
  restorePendingSendRef.current = restorePendingSendToComposer;

  const commitAndDispatchQueuedMessage = useCallback(
    (
      item: QueuedChatMessage,
      options?: { abortActiveStream?: boolean; skipAutoCompact?: boolean },
    ): boolean => {
      if (!activeProvider) {
        openSettingsWindow();
        return false;
      }

      let baseStore = storeRef.current;
      if (options?.abortActiveStream) {
        const active = activeStreamTargetRef.current;
        if (active) {
          postToHost({ channel: BRIDGE_CHANNEL, type: "ui:abortChat", requestId: active.requestId });
          if (baseStore.paperItemKey === active.storeKey) {
            const activeSess = baseStore.sessions[active.sessionId];
            if (activeSess) {
              const abortNow = Date.now();
              const nextActiveSess = updateNode(activeSess, active.assistantNodeId, (n) => ({
                ...n,
                updatedAt: abortNow,
                toolActivities: n.toolActivities?.map((act) =>
                  act.status === "running"
                    ? { ...act, status: "error", summary: "Cancelled by user" }
                    : act,
                ),
                clarifications: n.clarifications?.map((c) =>
                  c.status === "pending" ? { ...c, status: "cancelled" as const } : c,
                ),
              }));
              baseStore = {
                ...baseStore,
                updatedAt: abortNow,
                sessions: { ...baseStore.sessions, [active.sessionId]: nextActiveSess },
              };
            }
          }
          activeStreamTargetRef.current = null;
        }
        setStreamingRequestId(null);
        setReasoningActiveNodeId(null);
        setStreamPhaseByNode({});
        setReattachedElapsedByNode({});
      }

      const targetSession =
        baseStore.sessions[item.sessionId] ??
        (baseStore.activeSessionId ? baseStore.sessions[baseStore.activeSessionId] : undefined);
      if (!targetSession) {
        return false;
      }

      const isIsolatedTurn =
        item.isolated === true ||
        item.attachedCommands.some(
          (c) =>
            c.isolated === true ||
            (c.skillId &&
              ecosystemSkillsRef.current.some((s) => s.id === c.skillId && s.isolated === true)),
        );

      // Auto-compact runs strictly right after the user sends a new message (pre-flight before
      // dispatching to the model) — never mid-reasoning and never unsolicited while reading/idle.
      if (!isIsolatedTurn && !options?.skipAutoCompact && autoCompactEnabled && !compactTargetRef.current) {
        const preSendPath = getActivePath(targetSession);
        const lastPreSendNode = preSendPath[preSendPath.length - 1];
        const compactableHistory =
          lastPreSendNode && lastPreSendNode.kind !== "compaction"
            ? buildLlmHistoryFromPath(preSendPath, undefined, { allowOpaqueCompaction: false })
            : [];
        if (
          lastPreSendNode &&
          lastPreSendNode.kind !== "compaction" &&
          compactableHistory.length >= 2 &&
          lastAutoCompactLeafRef.current !== lastPreSendNode.id
        ) {
          const preSendConvTokens = estimateActivePathTokens(preSendPath);
          const newTurnEstimatedTokens =
            estimateTokens(item.displayText || item.rawText) +
            item.mentions.reduce((s, m) => s + m.estimatedTokens, 0) +
            item.files.reduce((s, f) => s + f.estimatedTokens, 0) +
            item.selections.reduce((s, q) => s + q.estimatedTokens, 0) +
            item.images.length * 850;
          const projectedContextTokens = resolveAutoCompactContextTokens({
            activePath: preSendPath,
            conversationTokens: preSendConvTokens,
            implicitPaperTokens,
            attachedTokens: newTurnEstimatedTokens,
          });
          const thresholdRatio = clampAutoCompactThresholdPct(autoCompactThresholdPct) / 100;
          if (
            shouldAutoCompactBranch(
              preSendPath,
              projectedContextTokens,
              effectiveMaxContext,
              thresholdRatio,
            )
          ) {
            if (options?.abortActiveStream) {
              storeRef.current = baseStore;
              setChatStore(baseStore);
            }
            lastAutoCompactLeafRef.current = lastPreSendNode.id;
            setCompactError(null);
            const compactReqId = createUuid();
            compactTargetRef.current = {
              requestId: compactReqId,
              storeKey: baseStore.paperItemKey,
              sessionId: targetSession.id,
              afterNodeId: lastPreSendNode.id,
              tokensBefore: preSendConvTokens,
              isAuto: true,
              pendingSend: {
                item,
                totalContextBeforeSend: projectedContextTokens,
              },
            };
            setCompactingRequestId(compactReqId);
            postToHost({
              channel: BRIDGE_CHANNEL,
              type: "ui:compactContext",
              request: {
                requestId: compactReqId,
                providerId: activeProvider.id,
                messages: compactableHistory,
                maxContextTokens: effectiveMaxContext,
              },
            });
            return true;
          }
        }
      }

      const userParts: ContentPart[] = [];
      if (item.displayText) {
        const fileLabelSuffix =
          item.rawText && item.files.length > 0
            ? `\n\n*Attached file${item.files.length === 1 ? "" : "s"}: ${item.files.map((f) => `\`${f.name}\``).join(", ")}*`
            : "";
        userParts.push({ type: "markdown", text: `${item.displayText}${fileLabelSuffix}` });
      }
      const newMediaDataUrls: Record<string, string> = {};
      const pendingUserMedia: Array<{
        assetId: string;
        mimeType: string;
        dataBase64: string;
        caption?: string;
      }> = [];
      for (const img of item.images) {
        userParts.push({
          type: "media_ref",
          assetId: img.id,
          mimeType: img.mimeType,
          caption: img.name,
          byteSize: img.byteSize,
        });
        if (img.pdfCropRef) {
          userParts.push({
            type: "pdf_crop_ref",
            attachmentKey: img.pdfCropRef.attachmentKey,
            pageIndex: img.pdfCropRef.pageIndex,
            rect: img.pdfCropRef.rect,
            caption: img.name,
          });
        }
        newMediaDataUrls[img.id] = img.dataUrl;
        pendingUserMedia.push({
          assetId: img.id,
          mimeType: img.mimeType,
          dataBase64: img.dataBase64,
          caption: img.name,
        });
      }
      for (const extFile of item.files) {
        const fileAssetId = extFile.id?.trim() || `file-${createUuid().slice(0, 12)}`;
        if (extFile.kind === "pdf" && extFile.dataBase64) {
          const mimeType = extFile.mimeType || "application/pdf";
          userParts.push({
            type: "file_ref",
            assetId: fileAssetId,
            name: extFile.name,
            mimeType,
            kind: "pdf",
            byteSize: extFile.byteSize,
            source: "user",
          });
          newMediaDataUrls[fileAssetId] = `data:${mimeType};base64,${extFile.dataBase64}`;
          pendingUserMedia.push({
            assetId: fileAssetId,
            mimeType,
            dataBase64: extFile.dataBase64,
            caption: extFile.name,
          });
        } else if (extFile.kind === "text") {
          const mimeType = extFile.mimeType || "text/plain";
          const rawTextContent = extFile.textContent ?? "";
          let dataBase64 = extFile.dataBase64;
          if (!dataBase64) {
            const encoded = new TextEncoder().encode(rawTextContent);
            let bin = "";
            const chunk = 0x8000;
            for (let i = 0; i < encoded.length; i += chunk) {
              bin += String.fromCharCode(...encoded.subarray(i, Math.min(i + chunk, encoded.length)));
            }
            dataBase64 = btoa(bin);
          }
          userParts.push({
            type: "file_ref",
            assetId: fileAssetId,
            name: extFile.name,
            mimeType,
            kind: "text",
            byteSize: extFile.byteSize,
            textContent: rawTextContent.slice(0, 32_000),
            source: "user",
          });
          if (dataBase64) {
            newMediaDataUrls[fileAssetId] = `data:${mimeType};base64,${dataBase64}`;
            pendingUserMedia.push({
              assetId: fileAssetId,
              mimeType,
              dataBase64,
              caption: extFile.name,
            });
          }
        } else if (extFile.kind === "binary") {
          const mimeType = extFile.mimeType || "application/octet-stream";
          userParts.push({
            type: "file_ref",
            assetId: fileAssetId,
            name: extFile.name,
            mimeType,
            kind: "binary",
            byteSize: extFile.byteSize,
            source: "user",
          });
          if (extFile.dataBase64) {
            newMediaDataUrls[fileAssetId] = `data:${mimeType};base64,${extFile.dataBase64}`;
            pendingUserMedia.push({
              assetId: fileAssetId,
              mimeType,
              dataBase64: extFile.dataBase64,
              caption: extFile.name,
            });
          }
        }
      }

      const sessionPath = getActivePath(targetSession);
      const parentId = sessionPath[sessionPath.length - 1]?.id ?? null;
      const now = Date.now();
      const { session: sessWithUser, node: userNode } = appendNode(targetSession, {
        parentId,
        role: "user",
        parts: userParts,
        attachedQuotes: item.quotes.length > 0 ? item.quotes : undefined,
        attachedMentions: item.mentions.length > 0 ? item.mentions : undefined,
        attachedCommands: item.attachedCommands.length > 0 ? item.attachedCommands : undefined,
        ...(isIsolatedTurn ? { isolated: true } : {}),
        now,
      });
      const promptPath = getPathToNode(sessWithUser, userNode.id);

      const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
        parentId: userNode.id,
        role: "assistant",
        text: "",
        model: activeProvider.model,
        reasoningEffort: activeReasoningEffort,
        ...(isIsolatedTurn ? { isolated: true } : {}),
        now: now + 1,
      });

      const nextStore: PaperChatStore = {
        ...baseStore,
        updatedAt: now + 1,
        activeSessionId: sessWithAssistant.id,
        sessions: {
          ...baseStore.sessions,
          [sessWithAssistant.id]: sessWithAssistant,
        },
      };

      if (pendingUserMedia.length > 0) {
        mediaDataUrlsRef.current = { ...mediaDataUrlsRef.current, ...newMediaDataUrls };
        setMediaDataUrls((prev) => ({ ...prev, ...newMediaDataUrls }));
      }

      storeRef.current = nextStore;
      setChatStore(nextStore);
      engageAutoFollow(false);
      dispatchStreamForAssistantNode(
        nextStore,
        sessWithAssistant.id,
        assistantNode.id,
        promptPath,
        item.quotes,
        pendingUserMedia.length > 0 ? newMediaDataUrls : undefined,
        item.mentions,
        item.attachedCommands,
        item.files,
        pendingUserMedia.length > 0 ? pendingUserMedia : undefined,
        {
          isolated: isIsolatedTurn,
          sampling: item.sampling,
        },
      );
      return true;
    },
    [
      activeProvider,
      activeReasoningEffort,
      autoCompactEnabled,
      autoCompactThresholdPct,
      dispatchStreamForAssistantNode,
      effectiveMaxContext,
      engageAutoFollow,
      implicitPaperTokens,
      openSettingsWindow,
    ],
  );
  commitAndDispatchQueuedMessageRef.current = commitAndDispatchQueuedMessage;

  const handleSend = (
    overrideText?: string,
    overrideQuotes?: Array<{ text: string; pageNumber?: number; itemKey?: string }>,
    sendOptions?: {
      forceMode?: SendWhileStreamingMode;
      forceSendNow?: boolean;
      overrideMentions?: AttachedMentionContext[];
      overrideSlashCommands?: SlashCommandCandidate[];
      overrideSessionId?: string;
    },
  ) => {
    if ((!activeSession && !sendOptions?.overrideSessionId) || isCompacting) {
      return;
    }

    // Intercept `/citation-graph` slash command to launch the Citation & Related-Work Graph Window (FR-18.1)
    const rawSubmitText = (overrideText ?? getComposerText()).trim();
    const activeCmdsForIntercept = sendOptions?.overrideSlashCommands ?? activeSlashCommands;
    const hasGraphSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/citation-graph" || c.toolName === "citation_graph",
    );
    if (hasGraphSlashChip || /^\/citation-graph(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItemKeys = mentionList
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const mentionedColKey = mentionList.find((m) => m.kind === "collection" && m.key)?.key;
      openCitationGraphWindow({
        seedItemKeys:
          mentionedItemKeys.length > 0
            ? mentionedItemKeys.slice(0, 10)
            : context.itemKey
              ? [context.itemKey]
              : undefined,
        collectionKey:
          mentionedColKey ?? (!context.itemKey ? (context.collectionKey ?? undefined) : undefined),
        selectionMode:
          mentionedItemKeys.length > 0
            ? "selected"
            : mentionedColKey
              ? "collection"
              : context.itemKey
                ? "active"
                : context.collectionKey
                  ? "collection"
                  : "selected",
      });
      return;
    }

    // Intercept `/contradictions` slash command to run Cross-Paper Contradiction & Consensus Radar (FR-19.1)
    const hasRadarSlashChip = activeCmdsForIntercept.some(
      (c) =>
        c.trigger.toLowerCase() === "/contradictions" || c.toolName === "contradiction_radar",
    );
    if (hasRadarSlashChip || /^\/contradictions(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItemKeys = mentionList
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      // If user is reading Paper A and types `/contradictions @PaperB`, pair them automatically
      const resolvedItemKeys =
        mentionedItemKeys.length === 1 &&
        context.itemKey &&
        !mentionedItemKeys.includes(context.itemKey)
          ? [context.itemKey, ...mentionedItemKeys]
          : mentionedItemKeys;
      const mentionedCol = mentionList.find((m) => m.kind === "collection" && m.key);
      const focusQuery = rawSubmitText.replace(/^\/contradictions\b\s*/i, "").trim() || undefined;
      startContradictionRadarTurn({
        itemKeys: resolvedItemKeys.length > 0 ? resolvedItemKeys : undefined,
        // Only pass collectionKey when explicitly @mentioned; otherwise let host prefer Library multi-select before active collection
        collectionKey: mentionedCol?.key,
        libraryID: mentionedCol?.libraryID ?? context.libraryID,
        focusQuery,
        sourceLabel: mentionedCol?.label,
        attachedMentionsOverride: mentionList,
      });
      return;
    }

    // Intercept `/benchmark` slash command to launch Live SOTA & Pareto Benchmark Explorer (Epic 26)
    const hasBenchmarkSlashChip = activeCmdsForIntercept.some(
      (c) =>
        c.trigger.toLowerCase() === "/benchmark" || c.toolName === "benchmark_explorer",
    );
    if (hasBenchmarkSlashChip || /^\/benchmark(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItemKeys = mentionList
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const resolvedItemKeys =
        mentionedItemKeys.length === 1 &&
        context.itemKey &&
        !mentionedItemKeys.includes(context.itemKey)
          ? [context.itemKey, ...mentionedItemKeys]
          : mentionedItemKeys;
      const mentionedCol = mentionList.find((m) => m.kind === "collection" && m.key);
      const focusHint = rawSubmitText.replace(/^\/benchmark\b\s*/i, "").trim() || undefined;
      openBenchmarkExplorerWindow({
        itemKeys: resolvedItemKeys.length > 0 ? resolvedItemKeys : undefined,
        collectionKey: mentionedCol?.key,
        libraryID: mentionedCol?.libraryID ?? context.libraryID ?? undefined,
        focusHint,
        sourceLabel: mentionedCol?.label,
      });
      return;
    }

    // Intercept `/pulse` or `/field-pulse` slash command to open Weekly Field Pulse (Epic 29)
    const hasFieldPulseSlashChip = activeCmdsForIntercept.some(
      (c) =>
        c.trigger.toLowerCase() === "/pulse" ||
        c.trigger.toLowerCase() === "/field-pulse" ||
        c.toolName === "field_pulse",
    );
    if (hasFieldPulseSlashChip || /^\/(?:pulse|field-pulse)(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedCol = mentionList.find((m) => m.kind === "collection" && m.key);
      openFieldPulseWindow({
        collectionKey: mentionedCol?.key,
        autoScan: Boolean(mentionedCol?.key),
      });
      return;
    }

    // Intercept `/canvas` slash command to open Research Canvas Whiteboard (Epic 31)
    const hasCanvasSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/canvas" || c.toolName === "research_canvas",
    );
    if (hasCanvasSlashChip || /^\/canvas(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedCol = mentionList.find((m) => m.kind === "collection" && m.key);
      const mentionedItems = mentionList
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      if (mentionedCol) {
        openCanvasWindow({
          source: "collection",
          collectionKey: mentionedCol.key,
          libraryID: context.libraryID ?? undefined,
          boardTitle: mentionedCol.label,
        });
      } else if (mentionedItems.length > 0) {
        openCanvasWindow({
          source: "items",
          itemKeys: mentionedItems,
          libraryID: context.libraryID ?? undefined,
        });
      } else {
        openCanvasWindow();
      }
      return;
    }

    // Intercept `/upgrade-preprints` slash command (Epic 40, Zero LLM!)
    const hasUpgradePreprintsSlashChip = activeCmdsForIntercept.some(
      (c) =>
        c.trigger.toLowerCase() === "/upgrade-preprints" || c.toolName === "upgrade_preprints",
    );
    if (hasUpgradePreprintsSlashChip || /^\/upgrade-preprints(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItemKeys = mentionList
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const mentionedCol = mentionList.find((m) => m.kind === "collection" && m.key);
      startPreprintUpgradeTurn({
        itemKeys: mentionedItemKeys.length > 0 ? mentionedItemKeys : undefined,
        collectionKey: mentionedCol?.key,
        libraryID: mentionedCol?.libraryID ?? context.libraryID ?? undefined,
        sourceLabel: mentionedCol?.label,
        attachedMentionsOverride: mentionList,
        overrideSessionId: sendOptions?.overrideSessionId,
      });
      return;
    }

    // Intercept `/reading-queue` slash command (Epic 40, Zero LLM!)
    const hasReadingQueueSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/reading-queue" || c.toolName === "reading_queue",
    );
    if (hasReadingQueueSlashChip || /^\/reading-queue(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItemKeys = mentionList
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const mentionedCol = mentionList.find((m) => m.kind === "collection" && m.key);
      startReadingQueueTurn({
        itemKeys: mentionedItemKeys.length > 0 ? mentionedItemKeys : undefined,
        collectionKey: mentionedCol?.key,
        libraryID: mentionedCol?.libraryID ?? context.libraryID ?? undefined,
        sourceLabel: mentionedCol?.label,
        attachedMentionsOverride: mentionList,
        overrideSessionId: sendOptions?.overrideSessionId,
      });
      return;
    }

    // Intercept `/controlled-tag` skill to run Controlled-Vocabulary Auto-Tagging (Epic 48)
    const hasControlledTagSlashChip = activeCmdsForIntercept.some(
      (c) =>
        c.trigger.toLowerCase() === "/controlled-tag" ||
        c.skillId === "builtin-controlled-tag",
    );
    if (hasControlledTagSlashChip || /^\/controlled-tag(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItemKeys = mentionList
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const userGuidance = rawSubmitText.replace(/^\/controlled-tag\b\s*/i, "").trim() || undefined;
      startControlledAutoTagTurn({
        itemKeys: mentionedItemKeys.length > 0 ? mentionedItemKeys : undefined,
        libraryID:
          mentionList.find((m) => m.kind === "item" && m.libraryID)?.libraryID ??
          context.libraryID ??
          undefined,
        userInstruction: userGuidance,
        attachedMentionsOverride: mentionList,
        overrideSessionId: sendOptions?.overrideSessionId,
      });
      return;
    }

    // Intercept `/guide-read` slash command to run Guided Paper Skim & Auto-Highlight Roadmap (Epic 41)
    const hasGuidedReadSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/guide-read" || c.toolName === "guided_read",
    );
    if (hasGuidedReadSlashChip || /^\/guide-read(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItem = mentionList.find((m) => m.kind === "item" && m.key);
      const focusQuery = rawSubmitText.replace(/^\/guide-read\b\s*/i, "").trim() || undefined;
      startGuidedReadTurn({
        itemKey: mentionedItem?.key ?? context.itemKey ?? undefined,
        libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
        paperTitle: mentionedItem?.label ?? context.title ?? undefined,
        focusHint: focusQuery,
        attachedMentionsOverride: mentionList,
        overrideSessionId: sendOptions?.overrideSessionId,
      });
      return;
    }

    // Intercept `/reading-path` slash command to run Prerequisite Reading Path Builder (Epic 42)
    const hasReadingPathSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/reading-path" || c.toolName === "reading_path",
    );
    if (hasReadingPathSlashChip || /^\/reading-path(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItem = mentionList.find((m) => m.kind === "item" && m.key);
      const focusQuery = rawSubmitText.replace(/^\/reading-path\b\s*/i, "").trim() || undefined;
      startReadingPathTurn({
        itemKey: mentionedItem?.key ?? context.itemKey ?? undefined,
        libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
        paperTitle: mentionedItem?.label ?? context.title ?? undefined,
        focusHint: focusQuery,
        attachedMentionsOverride: mentionList,
        overrideSessionId: sendOptions?.overrideSessionId,
      });
      return;
    }

    // Intercept `/research-gaps` slash command to run Verified Research Gap & Novelty Finder (Epic 39)
    const hasResearchGapsSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/research-gaps" || c.toolName === "research_gaps",
    );
    if (hasResearchGapsSlashChip || /^\/research-gaps(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItemKeys = mentionList
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const resolvedItemKeys =
        mentionedItemKeys.length === 1 &&
        context.itemKey &&
        !mentionedItemKeys.includes(context.itemKey)
          ? [context.itemKey, ...mentionedItemKeys]
          : mentionedItemKeys;
      const mentionedCol = mentionList.find((m) => m.kind === "collection" && m.key);
      const focusQuery = rawSubmitText.replace(/^\/research-gaps\b\s*/i, "").trim() || undefined;
      startResearchGapsTurn({
        itemKeys: resolvedItemKeys.length > 0 ? resolvedItemKeys : undefined,
        collectionKey: mentionedCol?.key,
        libraryID: mentionedCol?.libraryID ?? context.libraryID ?? undefined,
        focusQuery,
        sourceLabel: mentionedCol?.label,
        attachedMentionsOverride: mentionList,
        overrideSessionId: sendOptions?.overrideSessionId,
      });
      return;
    }

    // Intercept `/diff` slash command to run Visual Paper-to-Paper Diff & Delta Reader (Epic 38)
    const hasPaperDiffSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/diff" || c.toolName === "paper_diff",
    );
    if (hasPaperDiffSlashChip || /^\/diff(?:\s|$)/i.test(rawSubmitText)) {
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItems = mentionList.filter((m) => m.kind === "item" && m.key);
      let baseItemKey = "";
      let targetItemKey = "";
      let baseLibraryID: number | undefined;
      let targetLibraryID: number | undefined;
      let autoOrderByYear = false;
      if (mentionedItems.length >= 2) {
        baseItemKey = mentionedItems[0]!.key;
        baseLibraryID = mentionedItems[0]!.libraryID;
        targetItemKey = mentionedItems[1]!.key;
        targetLibraryID = mentionedItems[1]!.libraryID;
      } else if (
        mentionedItems.length === 1 &&
        context.itemKey &&
        mentionedItems[0]!.key !== context.itemKey
      ) {
        baseItemKey = context.itemKey;
        baseLibraryID = context.libraryID ?? undefined;
        targetItemKey = mentionedItems[0]!.key;
        targetLibraryID = mentionedItems[0]!.libraryID ?? context.libraryID ?? undefined;
        autoOrderByYear = true;
      }
      if (!baseItemKey || !targetItemKey || baseItemKey === targetItemKey) {
        showTransientNotice("info", tr("paperDiff.needTwoPapersHint"));
        return;
      }
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const focusHint = rawSubmitText.replace(/^\/diff\b\s*/i, "").trim() || undefined;
      startPaperDiffTurn({
        baseItemKey,
        targetItemKey,
        baseLibraryID,
        targetLibraryID,
        focusHint,
        autoOrderByYear,
        attachedMentionsOverride: mentionList,
        overrideSessionId: sendOptions?.overrideSessionId,
      });
      return;
    }

    // Intercept `/audit-numbers` slash command to run Math & Table Audit (Epic 27: FR-27.1)
    const hasMathAuditSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/audit-numbers" || c.toolName === "math_audit",
    );
    if (hasMathAuditSlashChip || /^\/audit-numbers(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItem = mentionList.find((m) => m.kind === "item" && m.key);
      const focusHint = rawSubmitText.replace(/^\/audit-numbers\b\s*/i, "").trim() || undefined;
      startMathAuditTurn({
        itemKey: mentionedItem?.key ?? context.itemKey ?? undefined,
        libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
        focusHint,
        attachedMentionsOverride: mentionList,
      });
      return;
    }

    // Intercept `/toy-repro` slash command to run One-Click Toy Reproduction Lab (.ipynb) (Epic 27: FR-27.2)
    const hasToyReproSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/toy-repro" || c.toolName === "toy_repro",
    );
    if (hasToyReproSlashChip || /^\/toy-repro(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItem = mentionList.find((m) => m.kind === "item" && m.key);
      const focusHint = rawSubmitText.replace(/^\/toy-repro\b\s*/i, "").trim() || undefined;
      startToyReproTurn({
        itemKey: mentionedItem?.key ?? context.itemKey ?? undefined,
        libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
        focusHint,
        attachedMentionsOverride: mentionList,
      });
      return;
    }

    // Intercept `/bilingual-read` manual command to open Page-Synced Bilingual PDF Companion (Epic 37)
    if (/^\/bilingual-read(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const remainder = rawSubmitText.replace(/^\/bilingual-read\b\s*/i, "").trim();
      let targetLang: string | undefined;
      let pageNumber: number | undefined;
      if (remainder) {
        const pageMatch = remainder.match(/^(?:p\.?\s*)?(\d+)$/i);
        if (pageMatch) {
          pageNumber = Number(pageMatch[1]);
        } else {
          const lowerRem = remainder.toLowerCase();
          const matchedLang = BILINGUAL_TARGET_LANGUAGES.find(
            (l) =>
              l.code.toLowerCase() === lowerRem ||
              l.label.toLowerCase().includes(lowerRem),
          );
          if (matchedLang) {
            targetLang = matchedLang.code;
          }
        }
      }
      openBilingualReader({ pageNumber, targetLang });
      return;
    }

    // Intercept `/deep-research` manual command to open Pre-Flight Scope & Plan Modal (Epic 36)
    if (/^\/deep-research(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedCols = mentionList.filter((m) => m.kind === "collection" && m.key);
      const mentionedItems = mentionList.filter((m) => m.kind === "item" && m.key);
      const topicRemainder = rawSubmitText.replace(/^\/deep-research\b\s*/i, "").trim();
      openDeepResearchLauncher({
        topic: topicRemainder || (context.title ? context.title : ""),
        scope:
          mentionedCols.length > 0 || context.collectionKey
            ? "collections_plus_web"
            : "library_plus_web",
        collectionKeys:
          mentionedCols.length > 0
            ? mentionedCols.map((c) => c.key)
            : context.collectionKey
              ? [context.collectionKey]
              : undefined,
        collectionNames:
          mentionedCols.length > 0
            ? mentionedCols.map((c) => c.label)
            : context.collectionName
              ? [context.collectionName]
              : undefined,
        seedItemKeys:
          mentionedItems.length > 0
            ? mentionedItems.map((i) => i.key)
            : context.itemKey
              ? [context.itemKey]
              : undefined,
        libraryID: context.libraryID ?? undefined,
      });
      return;
    }

    // Intercept `/code-bridge` slash command to run Paper <-> Code Repository Companion (Epic 34)
    const hasCodeBridgeSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/code-bridge" || c.toolName === "code_bridge",
    );
    if (hasCodeBridgeSlashChip || /^\/code-bridge(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      const mentionList = sendOptions?.overrideMentions ?? attachedMentions;
      const mentionedItem = mentionList.find((m) => m.kind === "item" && m.key);
      const remainder = rawSubmitText.replace(/^\/code-bridge\b\s*/i, "").trim();
      const urlMatch = remainder.match(
        /(?:https?:\/\/)?(?:www\.)?(?:github\.com|huggingface\.co)\/[^\s]+/i,
      );
      const repoUrl = urlMatch ? urlMatch[0] : undefined;
      const focusHint =
        (repoUrl ? remainder.replace(repoUrl, "").trim() : remainder) || undefined;
      openCodeRepoPanel({
        itemKey: mentionedItem?.key ?? context.itemKey ?? undefined,
        libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
        repoUrl,
        focusHint,
      });
      return;
    }

    // Intercept `/xray` slash command to launch Interactive Equation & Figure X-Ray Lens (Epic 24)
    const hasXRaySlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/xray" || c.skillId === "builtin-xray",
    );
    if (hasXRaySlashChip || /^\/xray(?:\s|$)/i.test(rawSubmitText)) {
      const promptRemainder = rawSubmitText.replace(/^\/xray\b\s*/i, "").trim();
      const targetImage = overrideText === undefined ? draftImages[0] : undefined;
      const targetQuote = attachedSelections[0];
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      startXRayLensTurn({
        image: targetImage
          ? {
              mimeType: targetImage.mimeType,
              dataBase64: targetImage.dataBase64,
              dataUrl: targetImage.dataUrl,
              name: targetImage.name,
              pdfCropRef: targetImage.pdfCropRef,
            }
          : undefined,
        selectedText: targetQuote?.text || undefined,
        userPrompt: promptRemainder || undefined,
        sourcePageNumber:
          targetImage?.pdfCropRef
            ? targetImage.pdfCropRef.pageIndex + 1
            : targetQuote?.pageNumber ?? context.currentPage ?? undefined,
        itemKey: targetQuote?.key ?? context.itemKey ?? undefined,
        kindHint: targetImage ? "auto" : "equation",
      });
      return;
    }

    // Intercept `/ocr` slash command to launch Vision OCR directly on the active PDF (FR-15.2)
    const hasOcrSlashChip = activeCmdsForIntercept.some(
      (c) => c.trigger.toLowerCase() === "/ocr" || c.toolName === "vision_ocr",
    );
    if (hasOcrSlashChip || /^\/ocr(?:\s|$)/i.test(rawSubmitText)) {
      if (overrideText === undefined) {
        clearComposerDraft();
      }
      if (!context.itemKey) {
        showTransientNotice("err", tr("ocr.noActivePaperNotice"));
        return;
      }
      setDismissedOcrKey(null);
      if (
        ocrStatus &&
        ocrStatus.itemKey === context.itemKey &&
        ocrStatus.totalPages <= OCR_CONFIRMATION_PAGE_THRESHOLD &&
        ocrStatus.cachedPageCount === 0 &&
        ocrStatus.resolvedVisionLabel &&
        !ocrStatus.privacyBlocked
      ) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:startVisionOcr",
          itemKey: context.itemKey,
          forceRerun: false,
        });
      } else if (ocrStatus && ocrStatus.itemKey === context.itemKey) {
        setOcrForceRerun(ocrStatus.isComplete);
        setOcrConfirmOpen(true);
      } else {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:getOcrStatus",
          itemKey: context.itemKey,
        });
        setOcrConfirmOpen(true);
      }
      return;
    }

    const payload = buildComposerDraftPayload(overrideText, overrideQuotes, {
      mentions: sendOptions?.overrideMentions,
      slashCommands: sendOptions?.overrideSlashCommands,
      sessionId: sendOptions?.overrideSessionId,
    });
    if (!payload) {
      return;
    }
    if (!activeProvider) {
      openSettingsWindow();
      return;
    }

    const isFromComposer = overrideText === undefined;

    if (isStreamingRef.current) {
      const effectiveMode: SendWhileStreamingMode = sendOptions?.forceSendNow
        ? "send_now"
        : (sendOptions?.forceMode ?? sendWhileStreamingMode);
      if (effectiveMode === "queue") {
        setMessageQueues((prev) => {
          const next = enqueueSessionMessage(prev, payload, { clearPause: true });
          messageQueuesRef.current = next;
          return next;
        });
        if (isFromComposer) {
          clearComposerDraft();
          setTimeout(() => composerFocusRef.current?.focus(), 0);
        }
        return;
      }

      // Send now mode: interrupt active stream cleanly and immediately dispatch this turn
      setMessageQueues((prev) => {
        const next = resumeSessionQueue(prev, payload.storeKey, payload.sessionId);
        messageQueuesRef.current = next;
        return next;
      });
      if (isFromComposer) {
        clearComposerDraft();
      }
      commitAndDispatchQueuedMessage(payload, { abortActiveStream: true });
      return;
    }

    if (isFromComposer) {
      clearComposerDraft();
    }
    commitAndDispatchQueuedMessage(payload, { abortActiveStream: false });
  };

  const handleSendQueuedItemNow = (itemId: string) => {
    if (!activeSession || isCompacting) return;
    if (!activeProvider) {
      openSettingsWindow();
      return;
    }
    const storeKey = chatStore.paperItemKey;
    const { removed, nextQueues } = removeQueuedMessage(
      messageQueuesRef.current,
      storeKey,
      activeSession.id,
      itemId,
    );
    if (!removed) return;
    const resumedQueues = resumeSessionQueue(nextQueues, storeKey, activeSession.id);
    messageQueuesRef.current = resumedQueues;
    setMessageQueues(resumedQueues);
    commitAndDispatchQueuedMessage(removed, {
      abortActiveStream: Boolean(activeStreamTargetRef.current),
    });
  };

  const handleResumeNextQueued = () => {
    if (!activeSession || isCompacting) return;
    if (!activeProvider) {
      openSettingsWindow();
      return;
    }
    const storeKey = chatStore.paperItemKey;
    const { item, nextQueues } = dequeueNextSessionMessage(
      messageQueuesRef.current,
      storeKey,
      activeSession.id,
    );
    if (!item) return;
    messageQueuesRef.current = nextQueues;
    setMessageQueues(nextQueues);
    commitAndDispatchQueuedMessage(item, {
      abortActiveStream: Boolean(activeStreamTargetRef.current),
    });
  };

  const handleEditQueuedItem = (itemId: string) => {
    if (!activeSession) return;
    const storeKey = chatStore.paperItemKey;
    const { removed, nextQueues } = removeQueuedMessage(
      messageQueuesRef.current,
      storeKey,
      activeSession.id,
      itemId,
    );
    if (!removed) return;
    let updatedQueues = nextQueues;
    const existingDraft = buildComposerDraftPayload();
    if (existingDraft) {
      updatedQueues = enqueueSessionMessage(updatedQueues, existingDraft, { clearPause: false });
      showTransientNotice("info", tr("queue.noticeDraftPreserved"));
    }
    messageQueuesRef.current = updatedQueues;
    setMessageQueues(updatedQueues);
    promptRecallIndexRef.current = -1;
    setComposerText(removed.rawText || removed.displayText, { focusEnd: true });
    setDraftImages(removed.images);
    setDraftFiles(removed.files);
    setAttachedSelections(removed.selections);
    setAttachedMentions(removed.mentions);
    setActiveSlashCommands(removed.slashCommands);
    if (removed.isolated) {
      setSingleTurnIsolated(true);
    }
    if (removed.sampling) {
      setSamplingPreset(samplingParametersToPresetId(removed.sampling));
    }
  };

  const handleMoveQueuedItemUp = (itemId: string) => {
    if (!activeSession) return;
    const storeKey = chatStore.paperItemKey;
    setMessageQueues((prev) => {
      const next = moveQueuedMessageUp(prev, storeKey, activeSession.id, itemId);
      messageQueuesRef.current = next;
      return next;
    });
  };

  const handleRemoveQueuedItem = (itemId: string) => {
    if (!activeSession) return;
    const storeKey = chatStore.paperItemKey;
    setMessageQueues((prev) => {
      const { nextQueues } = removeQueuedMessage(prev, storeKey, activeSession.id, itemId);
      messageQueuesRef.current = nextQueues;
      return nextQueues;
    });
  };

  const handleClearSessionQueue = () => {
    if (!activeSession) return;
    const storeKey = chatStore.paperItemKey;
    setMessageQueues((prev) => {
      const next = clearSessionQueue(prev, storeKey, activeSession.id);
      messageQueuesRef.current = next;
      return next;
    });
  };

  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;

  useEffect(() => {
    if (!pendingAutoSelectionSend || !storeReady || !activeSession) {
      return;
    }
    const { selection, prompt } = pendingAutoSelectionSend;
    setPendingAutoSelectionSend(null);
    if (!activeProvider) {
      fillComposerIfEmpty(prompt);
      openSettingsWindow();
      return;
    }
    if (isCompacting) {
      fillComposerIfEmpty(prompt);
      showTransientNotice(
        "info",
        prompt.trim().startsWith("/translate")
          ? tr("sidebar.noticeTranslatePending")
          : tr("sidebar.noticeActionPending"),
      );
      return;
    }
    const quoteText = (selection.text ?? selection.detail ?? "").trim();
    setAttachedSelections((prev) => prev.filter((item) => item.id !== selection.id));
    const wasStreaming = isStreamingRef.current;
    handleSendRef.current(
      prompt,
      quoteText ? [{ text: quoteText, pageNumber: selection.pageNumber }] : [],
    );
    if (wasStreaming && sendWhileStreamingMode === "queue") {
      showTransientNotice("info", tr("queue.noticeAutoQueued"));
    }
  }, [
    pendingAutoSelectionSend,
    storeReady,
    activeSession,
    activeProvider,
    isCompacting,
    sendWhileStreamingMode,
    fillComposerIfEmpty,
    openSettingsWindow,
    showTransientNotice,
    tr,
  ]);

  const collectionNameByKey = useMemo(() => {
    const map: Record<string, string> = {};
    for (const col of libraryCollections) {
      map[col.key] = col.path || col.name;
    }
    return map;
  }, [libraryCollections]);

  const activePersonaIndicator = useMemo(() => {
    const activeCollectionKeys = [
      ...(context.itemCollectionKeys ?? []),
      ...(context.collectionKey ? [context.collectionKey] : []),
    ];
    const resolved = resolveActivePersonaForContext(
      researchPersona,
      activeCollectionKeys,
      collectionNameByKey,
    );
    const tooltip = summarizeActivePersonaTooltip(
      researchPersona,
      activeCollectionKeys,
      collectionNameByKey,
    );
    return {
      showPersona: resolved.hasConfiguredInstructions,
      personaActive: resolved.hasActiveInstructions,
      personaEnabled: researchPersona.enabled,
      languageShortBadge: resolved.language.isAuto ? null : resolved.language.shortBadge,
      languageLabel: resolved.language.isAuto ? null : resolved.language.displayLabel,
      tooltip,
    };
  }, [researchPersona, context.itemCollectionKeys, context.collectionKey, collectionNameByKey]);

  const handleTogglePersonaEnabled = useCallback(() => {
    const nextPersona: ResearchPersonaConfig = {
      ...researchPersona,
      enabled: !researchPersona.enabled,
    };
    setResearchPersona(nextPersona);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:setResearchPersona",
      persona: nextPersona,
    });
    showTransientNotice(
      "info",
      nextPersona.enabled ? tr("sidebar.noticePersonaEnabled") : tr("sidebar.noticePersonaPaused"),
    );
  }, [researchPersona, showTransientNotice, tr]);

  const activeMemoryIndicator = useMemo(
    () =>
      resolveActiveCollectionMemoryIndicator(
        collectionMemory,
        context.itemCollectionKeys ?? [],
        context.collectionKey,
        collectionNameByKey,
      ),
    [collectionMemory, context.itemCollectionKeys, context.collectionKey, collectionNameByKey],
  );

  const handleOpenCollectionMemory = useCallback(
    (opts?: {
      collectionKey?: string | null;
      drafts?: CollectionMemoryDraftInput[] | null;
    }) => {
      setMemoryDrawerInitialColKey(
        opts?.collectionKey ?? activeMemoryIndicator.primaryCollectionKey ?? null,
      );
      setMemoryDrawerInitialDrafts(opts?.drafts && opts.drafts.length > 0 ? opts.drafts : null);
      setMemoryDrawerOpen(true);
      postToHost({ channel: BRIDGE_CHANNEL, type: "ui:loadCollectionMemory" });
    },
    [activeMemoryIndicator.primaryCollectionKey],
  );

  const handleToggleMemoryGlobalEnabled = useCallback(() => {
    const next = !collectionMemory.globalEnabled;
    setCollectionMemory((prev) => ({ ...prev, globalEnabled: next }));
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:toggleCollectionMemoryGlobalEnabled",
      enabled: next,
    });
    showTransientNotice(
      "info",
      next ? tr("memory.noticeGlobalEnabled") : tr("memory.noticeGlobalPaused"),
    );
  }, [collectionMemory.globalEnabled, showTransientNotice, tr]);

  const handleUpsertCollectionMemoryItems = useCallback(
    (collectionKey: string, collectionName: string | undefined, items: CollectionMemoryDraftInput[]) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:upsertCollectionMemoryItems",
        collectionKey,
        collectionName,
        libraryID: context.libraryID,
        items,
      });
    },
    [context.libraryID],
  );

  const handleDeleteCollectionMemoryItem = useCallback((collectionKey: string, itemId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:deleteCollectionMemoryItem",
      collectionKey,
      itemId,
    });
  }, []);

  const handleToggleCollectionMemoryHubEnabled = useCallback(
    (collectionKey: string, enabled: boolean, collectionName?: string) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:toggleCollectionMemoryHubEnabled",
        collectionKey,
        collectionName,
        enabled,
      });
    },
    [],
  );

  const handleUpdateCollectionMemoryHubSettings = useCallback(
    (collectionKey: string, updates: { maxPromptChars?: number; collectionName?: string }) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:updateCollectionMemoryHubSettings",
        collectionKey,
        collectionName: updates.collectionName,
        maxPromptChars: updates.maxPromptChars,
      });
    },
    [],
  );

  const handleExportCollectionMemory = useCallback(
    (collectionKey: string, format: CollectionMemoryExportFormat) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:exportCollectionMemory",
        collectionKey,
        format,
      });
    },
    [],
  );

  const handleSaveDraftsToProjectMemory = useCallback(
    (drafts: CollectionMemoryDraftInput[], explicitCollectionKey?: string | null) => {
      if (drafts.length === 0) return;
      const mentionedCol = attachedMentions.find((m) => m.kind === "collection" && m.key);
      const itemCols = context.itemCollectionKeys ?? [];
      const unambiguousKey =
        (explicitCollectionKey && explicitCollectionKey.trim()) ||
        (context.collectionKey && context.collectionKey.trim()) ||
        (mentionedCol?.key && mentionedCol.key.trim()) ||
        (itemCols.length === 1 ? itemCols[0]! : "") ||
        "";

      if (unambiguousKey) {
        const colName = collectionNameByKey[unambiguousKey] || context.collectionName || undefined;
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:upsertCollectionMemoryItems",
          collectionKey: unambiguousKey,
          collectionName: colName,
          libraryID: context.libraryID,
          items: drafts,
        });
      } else {
        handleOpenCollectionMemory({
          collectionKey: itemCols[0] ?? activeMemoryIndicator.primaryCollectionKey,
          drafts,
        });
      }
    },
    [
      attachedMentions,
      context.itemCollectionKeys,
      context.collectionKey,
      context.collectionName,
      context.libraryID,
      collectionNameByKey,
      handleOpenCollectionMemory,
      activeMemoryIndicator.primaryCollectionKey,
    ],
  );

  const handleSaveNodeToMemory = useCallback(
    (node: ChatNode) => {
      const draft = buildMemoryDraftFromChatNode(node, {
        itemKey: context.itemKey,
        libraryID: context.libraryID,
        title: context.title,
        authorsSummary: context.authorsSummary,
        year: context.year,
        collectionKeys: context.itemCollectionKeys,
      });
      handleSaveDraftsToProjectMemory([draft]);
    },
    [
      context.itemKey,
      context.libraryID,
      context.title,
      context.authorsSummary,
      context.year,
      context.itemCollectionKeys,
      handleSaveDraftsToProjectMemory,
    ],
  );

  const handleSaveRadarToMemory = useCallback(
    (report: ContradictionRadarReport, themeId?: string) => {
      const drafts = buildMemoryDraftsFromContradictionRadar(report, themeId);
      handleSaveDraftsToProjectMemory(drafts);
    },
    [handleSaveDraftsToProjectMemory],
  );

  const handleSaveResearchGapsToMemory = useCallback(
    (payload: ResearchGapsPayload, themeId?: string) => {
      const drafts = buildMemoryDraftsFromResearchGaps(payload, themeId);
      handleSaveDraftsToProjectMemory(drafts);
    },
    [handleSaveDraftsToProjectMemory],
  );

  const handleSaveMathAuditToMemory = useCallback(
    (report: MathTableAuditReport) => {
      const drafts = buildMemoryDraftsFromMathAudit(report);
      handleSaveDraftsToProjectMemory(drafts);
    },
    [handleSaveDraftsToProjectMemory],
  );

  // Execute queued "Compare Selected Papers in Prism" once Workspace store finishes loading (FR-12.1)
  useEffect(() => {
    if (!pendingCompareLaunch || !storeReady || chatStore.paperItemKey !== WORKSPACE_STORE_KEY) {
      return;
    }
    const { mentions, totalSelected, cappedAt, suggestedPrompt } = pendingCompareLaunch;
    setPendingCompareLaunch(null);

    if (isStreamingRef.current) {
      stopStreaming();
    }

    const compareTitle = `Compare ${mentions.length} Papers`;
    const now = Date.now();
    const currentSess = activeSession;
    const shouldCreateFresh = !currentSess || Object.keys(currentSess.nodes).length > 0;
    const nextSess = shouldCreateFresh
      ? createEmptySession("library", compareTitle, now)
      : { ...currentSess, title: compareTitle, updatedAt: now };

    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: now,
      activeSessionId: nextSess.id,
      sessions: {
        ...chatStore.sessions,
        [nextSess.id]: nextSess,
      },
    };
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);
    setAttachedMentions(mentions);
    setComposerText(suggestedPrompt);
    setTimeout(() => composerFocusRef.current?.focus(), 60);

    if (totalSelected > cappedAt) {
      showTransientNotice(
        "info",
        tr("sidebar.noticeCompareCapped", { capped: cappedAt, total: totalSelected }),
      );
    } else {
      showTransientNotice(
        "info",
        tr("sidebar.noticeCompareAttached", { count: mentions.length }),
      );
    }
  }, [
    pendingCompareLaunch,
    storeReady,
    chatStore,
    activeSession,
    persistStore,
    stopStreaming,
    setComposerText,
    showTransientNotice,
    tr,
  ]);

  // Execute queued Library Right-Click Action ("Prism Actions ▸") once the target paper/workspace store loads
  useEffect(() => {
    if (
      !pendingLibraryActionLaunch ||
      !storeReady ||
      chatStore.paperItemKey !== pendingLibraryActionLaunch.targetStoreKey ||
      !activeSession ||
      (Boolean(pendingLibraryActionLaunch.skillId) && !ecosystemState)
    ) {
      return;
    }
    const launch = pendingLibraryActionLaunch;
    setPendingLibraryActionLaunch(null);

    const linkedSkillCmd = launch.skillId
      ? ecosystemState?.slashCommands?.find(
          (c) => c.kind === "skill" && c.skillId === launch.skillId,
        )
      : undefined;
    const linkedCommands = linkedSkillCmd ? [linkedSkillCmd] : [];

    // Ensure single-paper Library Actions targeting the active paper include it even if previously toggled off
    if (launch.targetStoreKey !== WORKSPACE_STORE_KEY && launch.mentions.length === 0) {
      setIncludeActivePaper(true);
    }

    let targetSessionId = activeSession.id;
    let switchedToFreshWorkspaceSession = false;
    if (launch.targetStoreKey === WORKSPACE_STORE_KEY) {
      const shouldCreateFresh = Object.keys(activeSession.nodes).length > 0;
      if (shouldCreateFresh && isStreamingRef.current) {
        stopStreaming();
      }
      const now = Date.now();
      const sessionTitle =
        launch.mentions.length >= 2
          ? `${launch.label} (${launch.mentions.length})`
          : launch.label;
      const nextSess = shouldCreateFresh
        ? createEmptySession("library", sessionTitle, now)
        : { ...activeSession, title: sessionTitle, updatedAt: now };
      const nextStore: PaperChatStore = {
        ...chatStore,
        updatedAt: now,
        activeSessionId: nextSess.id,
        sessions: {
          ...chatStore.sessions,
          [nextSess.id]: nextSess,
        },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      targetSessionId = nextSess.id;
      switchedToFreshWorkspaceSession = shouldCreateFresh;
    }

    if (launch.totalSelected > launch.cappedAt) {
      showTransientNotice(
        "info",
        tr("sidebar.noticeCompareCapped", {
          capped: launch.cappedAt,
          total: launch.totalSelected,
        }),
      );
    }

    if (!activeProvider) {
      setAttachedMentions(launch.mentions);
      setActiveSlashCommands(linkedCommands);
      setAttachedSelections([]);
      setComposerText(launch.prompt);
      openSettingsWindow();
      return;
    }

    if (launch.sendImmediately && !isCompacting) {
      const wasStreaming = !switchedToFreshWorkspaceSession && isStreamingRef.current;
      handleSendRef.current(launch.prompt, [], {
        overrideMentions: launch.mentions,
        overrideSlashCommands: linkedCommands,
        overrideSessionId: targetSessionId,
      });
      if (wasStreaming && sendWhileStreamingMode === "queue") {
        showTransientNotice("info", tr("queue.noticeAutoQueued"));
      }
      return;
    }

    setAttachedMentions(launch.mentions);
    setActiveSlashCommands(linkedCommands);
    setAttachedSelections([]);
    setComposerText(launch.prompt, { focusEnd: true });
    setTimeout(() => composerFocusRef.current?.focus(), 60);
  }, [
    pendingLibraryActionLaunch,
    storeReady,
    chatStore,
    activeSession,
    activeProvider,
    ecosystemState,
    isCompacting,
    persistStore,
    stopStreaming,
    sendWhileStreamingMode,
    openSettingsWindow,
    setComposerText,
    showTransientNotice,
    tr,
  ]);

  // Execute queued global chat search jump once the target store finishes loading (FR-12.4)
  useEffect(() => {
    if (
      !pendingChatNavigation ||
      !storeReady ||
      chatStore.paperItemKey !== pendingChatNavigation.storeKey
    ) {
      return;
    }
    const { sessionId, nodeId } = pendingChatNavigation;
    setPendingChatNavigation(null);

    const targetSess = chatStore.sessions[sessionId];
    if (!targetSess) {
      showTransientNotice("err", tr("sidebar.noticeSearchUnavailable"));
      return;
    }

    const updatedSess =
      nodeId && targetSess.nodes[nodeId] ? activateNodePath(targetSess, nodeId) : targetSess;

    setChatStore((prev) => ({
      ...prev,
      activeSessionId: sessionId,
      sessions: {
        ...prev.sessions,
        [sessionId]: updatedSess,
      },
    }));

    if (nodeId) {
      autoFollowRef.current = false;
      setVisibleMessageLimit(Number.MAX_SAFE_INTEGER);
      setJumpHighlightNodeId(nodeId);
      setTimeout(() => {
        const el = document.querySelector<HTMLElement>(`[data-node-id="${nodeId}"]`);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 90);
      setTimeout(() => {
        setJumpHighlightNodeId((curr) => (curr === nodeId ? null : curr));
      }, 2800);
    }
  }, [pendingChatNavigation, storeReady, chatStore, showTransientNotice]);

  const startXRayLensTurn = useCallback(
    (opts: {
      image?: {
        mimeType: string;
        dataBase64: string;
        dataUrl?: string;
        name: string;
        pdfCropRef?: {
          attachmentKey: string;
          pageIndex: number;
          rect: [number, number, number, number];
        };
      };
      selectedText?: string;
      userPrompt?: string;
      sourcePageNumber?: number | null;
      itemKey?: string | null;
      kindHint?: "auto" | XRayKind;
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }
      setSidebarMode("chat");

      const sessionPath = getActivePath(targetSess);
      const parentId = sessionPath[sessionPath.length - 1]?.id ?? null;
      const now = Date.now();

      const resolvedPage =
        opts.sourcePageNumber ??
        (typeof opts.image?.pdfCropRef?.pageIndex === "number"
          ? opts.image.pdfCropRef.pageIndex + 1
          : null) ??
        context.currentPage ??
        null;

      const userParts: ContentPart[] = [];
      const extraPendingMedia: Array<{
        assetId: string;
        mimeType: string;
        dataBase64: string;
        caption?: string;
      }> = [];
      let imageAssetId: string | undefined;

      const userPromptText =
        opts.userPrompt?.trim() ||
        (opts.image
          ? tr("xray.defaultUserPromptCrop", {
              page: resolvedPage ? ` (p. ${resolvedPage})` : "",
            })
          : tr("xray.defaultUserPromptText"));
      userParts.push({ type: "markdown", text: userPromptText });

      if (opts.image?.dataBase64) {
        imageAssetId = createUuid();
        const dataUrl =
          opts.image.dataUrl || `data:${opts.image.mimeType};base64,${opts.image.dataBase64}`;
        mediaDataUrlsRef.current = { ...mediaDataUrlsRef.current, [imageAssetId]: dataUrl };
        setMediaDataUrls((prev) => ({ ...prev, [imageAssetId!]: dataUrl }));

        userParts.push({
          type: "media_ref",
          assetId: imageAssetId,
          mimeType: opts.image.mimeType,
          caption: opts.image.name,
        });
        if (opts.image.pdfCropRef) {
          userParts.push({
            type: "pdf_crop_ref",
            attachmentKey: opts.image.pdfCropRef.attachmentKey,
            pageIndex: opts.image.pdfCropRef.pageIndex,
            rect: opts.image.pdfCropRef.rect,
            caption: opts.image.name,
          });
        }
        extraPendingMedia.push({
          assetId: imageAssetId,
          mimeType: opts.image.mimeType,
          dataBase64: opts.image.dataBase64,
          caption: opts.image.name,
        });
      }

      const xrayCmd: AttachedSlashCommand = {
        id: "skill:builtin-xray",
        kind: "skill",
        trigger: "/xray",
        label: tr("xray.commandLabel"),
        badge: "X-Ray",
        skillId: "builtin-xray",
      };

      const { session: sessWithUser, node: userNode } = appendNode(targetSess, {
        parentId,
        role: "user",
        parts: userParts,
        attachedQuotes: opts.selectedText?.trim()
          ? [
              {
                text: opts.selectedText.trim(),
                pageNumber: resolvedPage ?? undefined,
                sourceKind: "reader",
              },
            ]
          : undefined,
        attachedCommands: [xrayCmd],
        now,
      });

      const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
        parentId: userNode.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        now: now + 1,
      });

      const nextStore: PaperChatStore = {
        ...curStore,
        updatedAt: now + 1,
        activeSessionId: targetSess.id,
        sessions: {
          ...curStore.sessions,
          [targetSess.id]: sessWithAssistant,
        },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, extraPendingMedia.length > 0, extraPendingMedia);
      engageAutoFollow(false);

      const reqId = createUuid();
      const request: XRayRunRequest = {
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        nodeId: assistantNode.id,
        kindHint: opts.kindHint ?? "auto",
        image:
          opts.image?.dataBase64
            ? {
                mimeType: opts.image.mimeType,
                dataBase64: opts.image.dataBase64,
                name: opts.image.name,
                assetId: imageAssetId,
                pdfCropRef: opts.image.pdfCropRef,
              }
            : undefined,
        selectedText: opts.selectedText?.trim() || undefined,
        userPrompt: opts.userPrompt?.trim() || undefined,
        sourcePageNumber: resolvedPage ?? undefined,
        itemKey: opts.itemKey ?? context.itemKey ?? undefined,
        libraryID: context.libraryID ?? undefined,
      };

      xrayRequestMetaRef.current[assistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        nodeId: assistantNode.id,
        request,
      };

      setXRayProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: {
          requestId: reqId,
          phase: "extracting",
        },
      }));

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runXRayAnalysis",
        request,
      });
    },
    [
      activeProvider,
      context.currentPage,
      context.itemKey,
      context.libraryID,
      engageAutoFollow,
      openSettingsWindow,
      persistStore,
      showTransientNotice,
      tr,
    ],
  );

  useEffect(() => {
    if (!pendingReaderXRay || !storeReady || !activeSession) return;
    const launch = pendingReaderXRay;
    setPendingReaderXRay(null);
    startXRayLensTurn({
      image:
        launch.dataBase64 && launch.mimeType
          ? {
              mimeType: launch.mimeType,
              dataBase64: launch.dataBase64,
              name: launch.caption || launch.name || "PDF Crop",
              pdfCropRef: launch.pdfCropRef,
            }
          : undefined,
      selectedText: launch.selectedText,
      sourcePageNumber: launch.pageNumber,
      itemKey: launch.itemKey,
      kindHint: launch.kindHint ?? "auto",
    });
  }, [activeSession, pendingReaderXRay, startXRayLensTurn, storeReady]);

  const handleCancelXRay = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelXRayAnalysis",
      requestId,
    });
    setXRayProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleRetryXRayWithLocalProvider = useCallback(
    (nodeId: string, providerId: string, model?: string) => {
      const meta = xrayRequestMetaRef.current[nodeId];
      if (!meta) return;
      const nextReqId = createUuid();
      const nextRequest: XRayRunRequest = {
        ...meta.request,
        requestId: nextReqId,
        overrideProviderId: providerId,
        overrideModel: model,
      };
      xrayRequestMetaRef.current[nodeId] = { ...meta, request: nextRequest };
      setXRayPrivacyBlockedByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setXRayProgressByNode((prev) => ({
        ...prev,
        [nodeId]: {
          requestId: nextReqId,
          phase: "extracting",
        },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runXRayAnalysis",
        request: nextRequest,
      });
    },
    [],
  );

  const handleExpandXRay = useCallback(
    (payload: XRayAnalysisPayload, imageSrc?: string) => {
      openVisualPreviewWindow({
        src: imageSrc ?? "",
        title: payload.title,
        kind: "xray",
        model: payload.model,
        provider: payload.providerName,
        itemKey: payload.itemKey ?? context.itemKey ?? null,
        xrayPayload: payload,
      });
    },
    [context.itemKey, openVisualPreviewWindow],
  );

  const handleSimulateXRayInPython = useCallback((prompt: string) => {
    handleSendRef.current(prompt);
  }, []);

  const handleXRayDraftImage = useCallback(
    (img: DraftMediaAttachment) => {
      setDraftImages((prev) => prev.filter((item) => item.id !== img.id));
      startXRayLensTurn({
        image: {
          mimeType: img.mimeType,
          dataBase64: img.dataBase64,
          dataUrl: img.dataUrl,
          name: img.name,
          pdfCropRef: img.pdfCropRef,
        },
        sourcePageNumber:
          img.pdfCropRef ? img.pdfCropRef.pageIndex + 1 : context.currentPage ?? undefined,
        itemKey: context.itemKey ?? undefined,
        kindHint: "auto",
      });
    },
    [context.currentPage, context.itemKey, startXRayLensTurn],
  );

  const startContradictionRadarTurn = useCallback(
    (opts: {
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      focusQuery?: string;
      sourceLabel?: string;
      matrixHints?: ContradictionRadarMatrixHint[];
      attachedMentionsOverride?: AttachedMentionContext[];
      overrideSessionId?: string;
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (opts.overrideSessionId ? curStore.sessions[opts.overrideSessionId] : null) ??
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }
      setSidebarMode("chat");

      const sessionPath = getActivePath(targetSess);
      const parentId = sessionPath[sessionPath.length - 1]?.id ?? null;
      const now = Date.now();

      const promptLabel = opts.focusQuery
        ? opts.focusQuery
        : opts.sourceLabel
          ? tr("radar.defaultUserPromptWithScope", { scope: opts.sourceLabel })
          : tr("radar.defaultUserPrompt");

      const radarCmd: AttachedSlashCommand = {
        id: "tool:contradiction_radar",
        kind: "tool",
        trigger: "/contradictions",
        label: tr("radar.commandLabel"),
        badge: "Radar",
        toolName: "contradiction_radar",
      };

      const { session: sessWithUser, node: userNode } = appendNode(targetSess, {
        parentId,
        role: "user",
        parts: [{ type: "markdown", text: promptLabel }],
        attachedMentions:
          opts.attachedMentionsOverride && opts.attachedMentionsOverride.length > 0
            ? opts.attachedMentionsOverride
            : undefined,
        attachedCommands: [radarCmd],
        now,
      });

      const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
        parentId: userNode.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        now: now + 1,
      });

      const nextStore: PaperChatStore = {
        ...curStore,
        updatedAt: now + 1,
        activeSessionId: targetSess.id,
        sessions: {
          ...curStore.sessions,
          [targetSess.id]: sessWithAssistant,
        },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      engageAutoFollow(false);

      const reqId = createUuid();
      setRadarProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: {
          requestId: reqId,
          phase: "resolving",
          completed: 0,
          total: 1,
        },
      }));

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runContradictionRadar",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        nodeId: assistantNode.id,
        itemKeys: opts.itemKeys,
        collectionKey: opts.collectionKey,
        libraryID: opts.libraryID ?? context.libraryID,
        focusQuery: opts.focusQuery,
        sourceLabel: opts.sourceLabel,
        matrixHints: opts.matrixHints,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
    },
    [activeProvider, context.libraryID, engageAutoFollow, openSettingsWindow, persistStore, showTransientNotice, tr],
  );

  const startPaperDiffTurn = useCallback(
    (opts: {
      baseItemKey: string;
      targetItemKey: string;
      baseLibraryID?: number;
      targetLibraryID?: number;
      focusHint?: string;
      autoOrderByYear?: boolean;
      attachedMentionsOverride?: AttachedMentionContext[];
      overrideSessionId?: string;
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (opts.overrideSessionId ? curStore.sessions[opts.overrideSessionId] : null) ??
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }
      setSidebarMode("chat");

      const sessionPath = getActivePath(targetSess);
      const parentId = sessionPath[sessionPath.length - 1]?.id ?? null;
      const now = Date.now();
      const promptLabel = opts.focusHint || tr("paperDiff.defaultUserPrompt");
      const diffCmd: AttachedSlashCommand = {
        id: "tool:paper_diff",
        kind: "tool",
        trigger: "/diff",
        label: tr("paperDiff.commandLabel"),
        badge: "Diff",
        toolName: "paper_diff",
      };

      const { session: sessWithUser, node: userNode } = appendNode(targetSess, {
        parentId,
        role: "user",
        parts: [{ type: "markdown", text: promptLabel }],
        attachedMentions:
          opts.attachedMentionsOverride && opts.attachedMentionsOverride.length > 0
            ? opts.attachedMentionsOverride
            : undefined,
        attachedCommands: [diffCmd],
        now,
      });

      const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
        parentId: userNode.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        now: now + 1,
      });

      const nextStore: PaperChatStore = {
        ...curStore,
        updatedAt: now + 1,
        activeSessionId: targetSess.id,
        sessions: {
          ...curStore.sessions,
          [targetSess.id]: sessWithAssistant,
        },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      engageAutoFollow(false);

      const reqId = createUuid();
      paperDiffRetryMetaRef.current[assistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        baseItemKey: opts.baseItemKey,
        targetItemKey: opts.targetItemKey,
        baseLibraryID: opts.baseLibraryID,
        targetLibraryID: opts.targetLibraryID,
        focusHint: opts.focusHint,
        autoOrderByYear: opts.autoOrderByYear,
      };
      setPaperDiffProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runPaperDiff",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        nodeId: assistantNode.id,
        baseItemKey: opts.baseItemKey,
        targetItemKey: opts.targetItemKey,
        baseLibraryID: opts.baseLibraryID,
        targetLibraryID: opts.targetLibraryID,
        focusHint: opts.focusHint,
        autoOrderByYear: opts.autoOrderByYear,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
    },
    [activeProvider, engageAutoFollow, openSettingsWindow, persistStore, showTransientNotice, tr],
  );

  const handleCancelPaperDiff = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelPaperDiff",
      requestId,
    });
    setPaperDiffProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleRetryPaperDiffWithLocal = useCallback(
    (nodeId: string, providerId: string, model?: string) => {
      const meta = paperDiffRetryMetaRef.current[nodeId];
      if (!meta) return;
      const reqId = createUuid();
      setPaperDiffPrivacyByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setPaperDiffProgressByNode((prev) => ({
        ...prev,
        [nodeId]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runPaperDiff",
        requestId: reqId,
        storeKey: meta.storeKey,
        sessionId: meta.sessionId,
        nodeId,
        baseItemKey: meta.baseItemKey,
        targetItemKey: meta.targetItemKey,
        baseLibraryID: meta.baseLibraryID,
        targetLibraryID: meta.targetLibraryID,
        focusHint: meta.focusHint,
        autoOrderByYear: meta.autoOrderByYear,
        overrideProviderId: providerId,
        overrideModel: model,
      });
    },
    [],
  );

  const handleSwapPaperDiff = useCallback(
    (payload: PaperDiffPayload) => {
      const swappedMentions: AttachedMentionContext[] = [
        {
          id: `item:${payload.targetPaper.itemKey}`,
          kind: "item",
          key: payload.targetPaper.itemKey,
          libraryID: payload.targetPaper.libraryID,
          label: payload.targetPaper.shortLabel || payload.targetPaper.title,
          subtitle: payload.targetPaper.authorsYear || undefined,
          estimatedTokens: 0,
        },
        {
          id: `item:${payload.basePaper.itemKey}`,
          kind: "item",
          key: payload.basePaper.itemKey,
          libraryID: payload.basePaper.libraryID,
          label: payload.basePaper.shortLabel || payload.basePaper.title,
          subtitle: payload.basePaper.authorsYear || undefined,
          estimatedTokens: 0,
        },
      ];
      startPaperDiffTurn({
        baseItemKey: payload.targetPaper.itemKey,
        targetItemKey: payload.basePaper.itemKey,
        baseLibraryID: payload.targetPaper.libraryID,
        targetLibraryID: payload.basePaper.libraryID,
        focusHint: payload.focusHint,
        autoOrderByYear: false,
        attachedMentionsOverride: swappedMentions,
      });
    },
    [startPaperDiffTurn],
  );

  const handleSendPaperDiffToCanvas = useCallback(
    (payload: PaperDiffPayload) => {
      openCanvasWindow(buildPaperDiffCanvasSeed(payload));
    },
    [openCanvasWindow],
  );

  const handleAskPaperDiffFollowUp = useCallback((prompt: string) => {
    setSidebarMode("chat");
    composerFocusRef.current?.setMarkdown(prompt, { focusEnd: true });
  }, []);

  const startResearchGapsTurn = useCallback(
    (opts: {
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      focusQuery?: string;
      sourceLabel?: string;
      matrixHints?: ContradictionRadarMatrixHint[];
      attachedMentionsOverride?: AttachedMentionContext[];
      overrideSessionId?: string;
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (opts.overrideSessionId ? curStore.sessions[opts.overrideSessionId] : null) ??
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }
      setSidebarMode("chat");

      const sessionPath = getActivePath(targetSess);
      const parentId = sessionPath[sessionPath.length - 1]?.id ?? null;
      const now = Date.now();
      const promptLabel = opts.focusQuery || tr("researchGaps.defaultUserPrompt");
      const gapsCmd: AttachedSlashCommand = {
        id: "tool:research_gaps",
        kind: "tool",
        trigger: "/research-gaps",
        label: tr("researchGaps.commandLabel"),
        badge: "Gaps",
        toolName: "research_gaps",
      };

      const { session: sessWithUser, node: userNode } = appendNode(targetSess, {
        parentId,
        role: "user",
        parts: [{ type: "markdown", text: promptLabel }],
        attachedMentions:
          opts.attachedMentionsOverride && opts.attachedMentionsOverride.length > 0
            ? opts.attachedMentionsOverride
            : undefined,
        attachedCommands: [gapsCmd],
        now,
      });

      const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
        parentId: userNode.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        now: now + 1,
      });

      const nextStore: PaperChatStore = {
        ...curStore,
        updatedAt: now + 1,
        activeSessionId: targetSess.id,
        sessions: {
          ...curStore.sessions,
          [targetSess.id]: sessWithAssistant,
        },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      engageAutoFollow(false);

      const reqId = createUuid();
      researchGapsRetryMetaRef.current[assistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        itemKeys: opts.itemKeys,
        collectionKey: opts.collectionKey,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        focusQuery: opts.focusQuery,
        sourceLabel: opts.sourceLabel,
        matrixHints: opts.matrixHints,
      };
      setResearchGapsProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runResearchGaps",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        nodeId: assistantNode.id,
        itemKeys: opts.itemKeys,
        collectionKey: opts.collectionKey,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        focusQuery: opts.focusQuery,
        sourceLabel: opts.sourceLabel,
        matrixHints: opts.matrixHints,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
    },
    [
      activeProvider,
      context.libraryID,
      engageAutoFollow,
      openSettingsWindow,
      persistStore,
      showTransientNotice,
      tr,
    ],
  );

  const handleCancelResearchGaps = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelResearchGaps",
      requestId,
    });
    setResearchGapsProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleRetryResearchGapsWithLocal = useCallback(
    (nodeId: string, providerId: string, model?: string) => {
      const meta = researchGapsRetryMetaRef.current[nodeId];
      if (!meta) return;
      researchGapsRetryMetaRef.current[nodeId] = {
        ...meta,
        overrideProviderId: providerId,
        overrideModel: model,
      };
      const reqId = createUuid();
      setResearchGapsPrivacyByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setResearchGapsProgressByNode((prev) => ({
        ...prev,
        [nodeId]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runResearchGaps",
        requestId: reqId,
        storeKey: meta.storeKey,
        sessionId: meta.sessionId,
        nodeId,
        itemKeys: meta.itemKeys,
        collectionKey: meta.collectionKey,
        libraryID: meta.libraryID,
        focusQuery: meta.focusQuery,
        sourceLabel: meta.sourceLabel,
        matrixHints: meta.matrixHints,
        overrideProviderId: providerId,
        overrideModel: model,
      });
    },
    [],
  );

  const handleDraftResearchGapsProposal = useCallback(
    (nodeId: string, payload: ResearchGapsPayload) => {
      if (!activeSession || !activeProvider) return;
      const nodeMeta = researchGapsRetryMetaRef.current[nodeId];
      const useLocalOverride = Boolean(payload.privacyLocalOnly && nodeMeta?.overrideProviderId);
      setResearchGapsDraftingByNode((prev) => ({ ...prev, [nodeId]: true }));
      setResearchGapsDraftErrorByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:draftResearchGapsProposal",
        requestId: createUuid(),
        storeKey: storeRef.current.paperItemKey,
        sessionId: activeSession.id,
        nodeId,
        payload,
        overrideProviderId: useLocalOverride ? nodeMeta!.overrideProviderId! : activeProvider.id,
        overrideModel: useLocalOverride ? nodeMeta?.overrideModel : activeProvider.model,
      });
    },
    [activeProvider, activeSession],
  );

  const handleExportResearchGaps = useCallback(
    (payload: ResearchGapsPayload, format: ResearchGapsExportFormat) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:exportResearchGaps",
        requestId: createUuid(),
        payload,
        format,
      });
    },
    [],
  );

  const handleSendResearchGapsToCanvas = useCallback(
    (payload: ResearchGapsPayload) => {
      openCanvasWindow(buildResearchGapsCanvasSeed(payload));
    },
    [openCanvasWindow],
  );

  const handleLaunchResearchGapsFromRadar = useCallback(
    (report: ContradictionRadarReport) => {
      const itemKeys = report.papers.map((p) => p.itemKey).filter(Boolean).slice(0, 30);
      if (itemKeys.length < 2) {
        showTransientNotice("info", tr("researchGaps.needAtLeastTwoPapers"));
        return;
      }
      const openQuestions = report.themes
        .flatMap((th) => th.openQuestions ?? [])
        .filter(Boolean)
        .slice(0, 5);
      const focusQuery =
        openQuestions.length > 0
          ? `Prioritize open tensions & questions from Contradiction Radar: ${openQuestions.join(" ; ")}`
          : undefined;
      startResearchGapsTurn({
        itemKeys,
        libraryID: report.libraryID ?? context.libraryID ?? undefined,
        sourceLabel: report.scopeLabel || report.title,
        focusQuery,
      });
    },
    [context.libraryID, showTransientNotice, startResearchGapsTurn, tr],
  );

  // ── Epic 40: Preprint -> Published Venue Upgrade Detector & Smart Reading Queue (Zero LLM!) ──

  const startPreprintUpgradeTurn = useCallback(
    (opts: {
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      sourceLabel?: string;
      attachedMentionsOverride?: AttachedMentionContext[];
      overrideSessionId?: string;
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (opts.overrideSessionId ? curStore.sessions[opts.overrideSessionId] : null) ??
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      setSidebarMode("chat");
      const sessionPath = getActivePath(targetSess);
      const parentId = sessionPath[sessionPath.length - 1]?.id ?? null;
      const now = Date.now();
      const cmd: AttachedSlashCommand = {
        id: "tool:upgrade_preprints",
        kind: "tool",
        trigger: "/upgrade-preprints",
        label: tr("hygiene.preprintCommandLabel"),
        badge: "Hygiene",
        toolName: "upgrade_preprints",
      };
      const { session: sessWithUser, node: userNode } = appendNode(targetSess, {
        parentId,
        role: "user",
        parts: [{ type: "markdown", text: tr("hygiene.preprintDefaultPrompt") }],
        attachedMentions:
          opts.attachedMentionsOverride && opts.attachedMentionsOverride.length > 0
            ? opts.attachedMentionsOverride
            : undefined,
        attachedCommands: [cmd],
        now,
      });
      const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
        parentId: userNode.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        now: now + 1,
      });
      const nextStore: PaperChatStore = {
        ...curStore,
        updatedAt: now + 1,
        activeSessionId: targetSess.id,
        sessions: { ...curStore.sessions, [targetSess.id]: sessWithAssistant },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      engageAutoFollow(false);

      const reqId = createUuid();
      setPreprintUpgradeProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runPreprintUpgrade",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        nodeId: assistantNode.id,
        itemKeys: opts.itemKeys,
        collectionKey: opts.collectionKey,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        sourceLabel: opts.sourceLabel,
      });
    },
    [context.libraryID, engageAutoFollow, persistStore, tr],
  );

  const handleCancelPreprintUpgrade = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelPreprintUpgrade",
      requestId,
    });
    setPreprintUpgradeProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleProposePreprintUpgrades = useCallback(
    (
      nodeId: string,
      libraryID: number | undefined,
      selectedItems: Array<{
        itemKey: string;
        itemType?: string;
        fields: Record<string, string>;
      }>,
    ) => {
      if (!activeSession) return;
      setPreprintUpgradeProposingByNode((prev) => ({ ...prev, [nodeId]: true }));
      setPreprintUpgradeProposeErrorByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:proposePreprintUpgrades",
        requestId: createUuid(),
        storeKey: storeRef.current.paperItemKey,
        sessionId: activeSession.id,
        nodeId,
        libraryID: libraryID ?? context.libraryID ?? undefined,
        selectedItems,
      });
    },
    [activeSession, context.libraryID],
  );

  const startReadingQueueTurn = useCallback(
    (opts: {
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      sourceLabel?: string;
      attachedMentionsOverride?: AttachedMentionContext[];
      overrideSessionId?: string;
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (opts.overrideSessionId ? curStore.sessions[opts.overrideSessionId] : null) ??
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      setSidebarMode("chat");
      const sessionPath = getActivePath(targetSess);
      const parentId = sessionPath[sessionPath.length - 1]?.id ?? null;
      const now = Date.now();
      const cmd: AttachedSlashCommand = {
        id: "tool:reading_queue",
        kind: "tool",
        trigger: "/reading-queue",
        label: tr("hygiene.queueCommandLabel"),
        badge: "Queue",
        toolName: "reading_queue",
      };
      const { session: sessWithUser, node: userNode } = appendNode(targetSess, {
        parentId,
        role: "user",
        parts: [{ type: "markdown", text: tr("hygiene.queueDefaultPrompt") }],
        attachedMentions:
          opts.attachedMentionsOverride && opts.attachedMentionsOverride.length > 0
            ? opts.attachedMentionsOverride
            : undefined,
        attachedCommands: [cmd],
        now,
      });
      const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
        parentId: userNode.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        now: now + 1,
      });
      const nextStore: PaperChatStore = {
        ...curStore,
        updatedAt: now + 1,
        activeSessionId: targetSess.id,
        sessions: { ...curStore.sessions, [targetSess.id]: sessWithAssistant },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      engageAutoFollow(false);

      const reqId = createUuid();
      setReadingQueueProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runReadingQueue",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        nodeId: assistantNode.id,
        itemKeys: opts.itemKeys,
        collectionKey: opts.collectionKey,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        sourceLabel: opts.sourceLabel,
      });
    },
    [context.libraryID, engageAutoFollow, persistStore, tr],
  );

  const handleCancelReadingQueue = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelReadingQueue",
      requestId,
    });
    setReadingQueueProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleGenerateReadingQueueBrief = useCallback(
    (nodeId: string, item: ReadingQueueItem) => {
      if (!activeSession) return;
      setReadingQueueBriefGenByNodeItem((prev) => ({
        ...prev,
        [nodeId]: { ...(prev[nodeId] ?? {}), [item.itemKey]: true },
      }));
      setReadingQueueBriefErrByNodeItem((prev) => {
        const nodeMap = prev[nodeId];
        if (!nodeMap?.[item.itemKey]) return prev;
        const nextNodeMap = { ...nodeMap };
        delete nextNodeMap[item.itemKey];
        return { ...prev, [nodeId]: nextNodeMap };
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:generateReadingQueueBrief",
        requestId: createUuid(),
        storeKey: storeRef.current.paperItemKey,
        sessionId: activeSession.id,
        nodeId,
        itemKey: item.itemKey,
        libraryID: item.libraryID ?? context.libraryID ?? undefined,
      });
    },
    [activeSession, context.libraryID],
  );

  const startGuidedReadTurn = useCallback(
    (opts: {
      itemKey?: string;
      libraryID?: number;
      paperTitle?: string;
      focusHint?: string;
      attachedMentionsOverride?: AttachedMentionContext[];
      overrideSessionId?: string;
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (opts.overrideSessionId ? curStore.sessions[opts.overrideSessionId] : null) ??
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }

      const targetItemKey = opts.itemKey ?? context.itemKey ?? undefined;
      if (!targetItemKey) {
        showTransientNotice("err", tr("guidedRead.noPaperError"));
        return;
      }

      setSidebarMode("chat");
      const now = Date.now();
      const userPromptText = opts.focusHint?.trim() || tr("guidedRead.defaultUserPrompt");
      const slashCmd: AttachedSlashCommand = {
        id: "tool:guided_read",
        kind: "tool",
        trigger: "/guide-read",
        label: tr("guidedRead.commandLabel"),
        badge: "Skim",
        toolName: "guided_read",
      };
      const baseMentions = opts.attachedMentionsOverride ?? attachedMentions;
      const userAdded = appendNode(targetSess, {
        parentId: targetSess.activeLeafId,
        role: "user",
        parts: [{ type: "markdown", text: userPromptText }],
        ...(baseMentions.length > 0 ? { attachedMentions: [...baseMentions] } : {}),
        attachedCommands: [slashCmd],
        now,
      });
      const assistantAdded = appendNode(userAdded.session, {
        parentId: userAdded.node.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        model: `${activeProvider.name} · ${activeProvider.model}`,
        now: now + 1,
      });
      const finalSess =
        !targetSess.title || targetSess.title === "New Chat" || Object.keys(targetSess.nodes).length === 0
          ? {
              ...assistantAdded.session,
              title: tr("guidedRead.sessionTitle", {
                paper: (opts.paperTitle || context.title || "Paper").slice(0, 40),
              }),
            }
          : assistantAdded.session;
      const nextStore: PaperChatStore = {
        ...curStore,
        activeSessionId: finalSess.id,
        updatedAt: now + 1,
        sessions: { ...curStore.sessions, [finalSess.id]: finalSess },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);

      const requestId = createUuid();
      guidedReadRetryMetaRef.current[assistantAdded.node.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: finalSess.id,
        itemKey: targetItemKey,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        focusHint: opts.focusHint,
      };
      setGuidedReadProgressByNode((prev) => ({
        ...prev,
        [assistantAdded.node.id]: { requestId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runGuidedRead",
        requestId,
        storeKey: nextStore.paperItemKey,
        sessionId: finalSess.id,
        nodeId: assistantAdded.node.id,
        itemKey: targetItemKey,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        focusHint: opts.focusHint,
      });
    },
    [
      activeProvider,
      attachedMentions,
      context.itemKey,
      context.libraryID,
      context.title,
      openSettingsWindow,
      persistStore,
      showTransientNotice,
      tr,
    ],
  );

  useEffect(() => {
    if (!pendingGuidedReadLaunch || !storeReady) return;
    if (chatStore.paperItemKey !== pendingGuidedReadLaunch.targetStoreKey) return;
    const preset = pendingGuidedReadLaunch;
    setPendingGuidedReadLaunch(null);
    startGuidedReadTurn({
      itemKey: preset.itemKey,
      libraryID: preset.libraryID,
      paperTitle: preset.paperTitle,
      focusHint: preset.focusHint,
      attachedMentionsOverride: preset.mentions,
    });
  }, [chatStore.paperItemKey, pendingGuidedReadLaunch, startGuidedReadTurn, storeReady]);

  const handleCancelGuidedRead = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelGuidedRead",
      requestId,
    });
    setGuidedReadProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleRetryGuidedReadWithLocal = useCallback(
    (nodeId: string, providerId: string, model?: string) => {
      const meta = guidedReadRetryMetaRef.current[nodeId];
      if (!meta) return;
      setGuidedReadPrivacyByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      const requestId = createUuid();
      setGuidedReadProgressByNode((prev) => ({
        ...prev,
        [nodeId]: { requestId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runGuidedRead",
        requestId,
        storeKey: meta.storeKey,
        sessionId: meta.sessionId,
        nodeId,
        itemKey: meta.itemKey,
        libraryID: meta.libraryID,
        focusHint: meta.focusHint,
        overrideProviderId: providerId,
        overrideModel: model,
      });
    },
    [],
  );

  const handleProposeGuidedReadHighlights = useCallback(
    (
      nodeId: string,
      itemKey: string,
      libraryID: number | undefined,
      passages: Array<{
        pageNumber: number;
        quoteText: string;
        color: string;
        comment: string;
        tags?: string[];
      }>,
    ) => {
      if (!activeSession || passages.length === 0) return;
      setGuidedReadProposingByNode((prev) => ({ ...prev, [nodeId]: true }));
      setGuidedReadProposeErrorByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:proposeGuidedReadHighlights",
        requestId: createUuid(),
        storeKey: storeRef.current.paperItemKey,
        sessionId: activeSession.id,
        nodeId,
        itemKey,
        libraryID: libraryID ?? context.libraryID ?? undefined,
        passages,
      });
    },
    [activeSession, context.libraryID],
  );

  const handleStartGuidedSkimFromQueue = useCallback(
    (item: ReadingQueueItem) => {
      const mention: AttachedMentionContext = {
        id: `item:${item.itemKey}`,
        kind: "item",
        key: item.itemKey,
        libraryID: item.libraryID,
        label: item.title,
        subtitle: item.authorsYear || item.year,
        estimatedTokens: Math.max(500, Math.round((item.estimatedWords ?? 4500) * 1.35)),
      };
      startGuidedReadTurn({
        itemKey: item.itemKey,
        libraryID: item.libraryID,
        paperTitle: item.title,
        focusHint: tr("guidedRead.queueFocusHint", { minutes: item.skimMinutes }),
        attachedMentionsOverride: [mention],
      });
    },
    [startGuidedReadTurn, tr],
  );

  const startReadingPathTurn = useCallback(
    (opts: {
      itemKey?: string;
      libraryID?: number;
      paperTitle?: string;
      focusHint?: string;
      attachedMentionsOverride?: AttachedMentionContext[];
      overrideSessionId?: string;
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (opts.overrideSessionId ? curStore.sessions[opts.overrideSessionId] : null) ??
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }

      const targetItemKey = opts.itemKey ?? context.itemKey ?? undefined;
      if (!targetItemKey) {
        showTransientNotice("err", tr("readingPath.noPaperError"));
        return;
      }

      setSidebarMode("chat");
      const now = Date.now();
      const userPromptText = opts.focusHint?.trim() || tr("readingPath.defaultUserPrompt");
      const slashCmd: AttachedSlashCommand = {
        id: "tool:reading_path",
        kind: "tool",
        trigger: "/reading-path",
        label: tr("readingPath.commandLabel"),
        badge: "Path",
        toolName: "reading_path",
      };
      const baseMentions = opts.attachedMentionsOverride ?? attachedMentions;
      const userAdded = appendNode(targetSess, {
        parentId: targetSess.activeLeafId,
        role: "user",
        parts: [{ type: "markdown", text: userPromptText }],
        ...(baseMentions.length > 0 ? { attachedMentions: [...baseMentions] } : {}),
        attachedCommands: [slashCmd],
        now,
      });
      const assistantAdded = appendNode(userAdded.session, {
        parentId: userAdded.node.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        model: `${activeProvider.name} · ${activeProvider.model}`,
        now: now + 1,
      });
      const finalSess =
        !targetSess.title || targetSess.title === "New Chat" || Object.keys(targetSess.nodes).length === 0
          ? {
              ...assistantAdded.session,
              title: tr("readingPath.sessionTitle", {
                paper: (opts.paperTitle || context.title || "Paper").slice(0, 40),
              }),
            }
          : assistantAdded.session;
      const nextStore: PaperChatStore = {
        ...curStore,
        activeSessionId: finalSess.id,
        updatedAt: now + 1,
        sessions: { ...curStore.sessions, [finalSess.id]: finalSess },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);

      const requestId = createUuid();
      readingPathRetryMetaRef.current[assistantAdded.node.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: finalSess.id,
        itemKey: targetItemKey,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        focusHint: opts.focusHint,
      };
      setReadingPathProgressByNode((prev) => ({
        ...prev,
        [assistantAdded.node.id]: { requestId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runReadingPath",
        requestId,
        storeKey: nextStore.paperItemKey,
        sessionId: finalSess.id,
        nodeId: assistantAdded.node.id,
        itemKey: targetItemKey,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        focusHint: opts.focusHint,
      });
    },
    [
      activeProvider,
      attachedMentions,
      context.itemKey,
      context.libraryID,
      context.title,
      openSettingsWindow,
      persistStore,
      showTransientNotice,
      tr,
    ],
  );

  useEffect(() => {
    if (!pendingReadingPathLaunch || !storeReady) return;
    if (chatStore.paperItemKey !== pendingReadingPathLaunch.targetStoreKey) return;
    const preset = pendingReadingPathLaunch;
    setPendingReadingPathLaunch(null);
    startReadingPathTurn({
      itemKey: preset.itemKey,
      libraryID: preset.libraryID,
      paperTitle: preset.paperTitle,
      focusHint: preset.focusHint,
      attachedMentionsOverride: preset.mentions,
    });
  }, [chatStore.paperItemKey, pendingReadingPathLaunch, startReadingPathTurn, storeReady]);

  const startControlledAutoTagTurn = useCallback(
    (opts: {
      itemKeys?: string[];
      libraryID?: number;
      sourceLabel?: string;
      userInstruction?: string;
      attachedMentionsOverride?: AttachedMentionContext[];
      overrideSessionId?: string;
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (opts.overrideSessionId ? curStore.sessions[opts.overrideSessionId] : null) ??
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }

      setSidebarMode("chat");
      const now = Date.now();
      const targetKeys =
        opts.itemKeys && opts.itemKeys.length > 0
          ? opts.itemKeys
          : context.itemKey
            ? [context.itemKey]
            : [];
      const userPromptText =
        opts.userInstruction?.trim() ||
        (opts.sourceLabel
          ? tr("tagTaxonomy.defaultPromptForSource", { source: opts.sourceLabel })
          : tr("tagTaxonomy.defaultPrompt"));
      const slashCmd: AttachedSlashCommand = {
        id: "skill:builtin-controlled-tag",
        kind: "skill",
        skillId: "builtin-controlled-tag",
        trigger: "/controlled-tag",
        label: tr("skills.builtin.controlled-tag.name"),
        color: "#0ea5e9",
      };
      const baseMentions = opts.attachedMentionsOverride ?? attachedMentions;
      const userAdded = appendNode(targetSess, {
        parentId: targetSess.activeLeafId,
        role: "user",
        parts: [{ type: "markdown", text: userPromptText }],
        ...(baseMentions.length > 0 ? { attachedMentions: [...baseMentions] } : {}),
        attachedCommands: [slashCmd],
        now,
      });
      const assistantAdded = appendNode(userAdded.session, {
        parentId: userAdded.node.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        model: `${activeProvider.name} · ${activeProvider.model}`,
        now: now + 1,
      });
      const finalSess =
        !targetSess.title ||
        targetSess.title === "New Chat" ||
        Object.keys(targetSess.nodes).length === 0
          ? {
              ...assistantAdded.session,
              title: tr("tagTaxonomy.sessionTitle"),
            }
          : assistantAdded.session;
      const nextStore: PaperChatStore = {
        ...curStore,
        activeSessionId: finalSess.id,
        updatedAt: now + 1,
        sessions: { ...curStore.sessions, [finalSess.id]: finalSess },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);

      const requestId = createUuid();
      controlledAutoTagRetryRef.current = {
        requestId,
        storeKey: nextStore.paperItemKey,
        sessionId: finalSess.id,
        nodeId: assistantAdded.node.id,
        ...(targetKeys.length > 0 ? { itemKeys: targetKeys } : {}),
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        userInstruction: opts.userInstruction,
      };
      setControlledAutoTagProgressByNode((prev) => ({
        ...prev,
        [assistantAdded.node.id]: {
          requestId,
          phase: "preparing",
          completedItems: 0,
          totalItems: targetKeys.length || undefined,
        },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runControlledAutoTag",
        requestId,
        storeKey: nextStore.paperItemKey,
        sessionId: finalSess.id,
        nodeId: assistantAdded.node.id,
        ...(targetKeys.length > 0 ? { itemKeys: targetKeys } : {}),
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        userInstruction: opts.userInstruction,
      });
    },
    [
      activeProvider,
      attachedMentions,
      context.itemKey,
      context.libraryID,
      openSettingsWindow,
      persistStore,
      showTransientNotice,
      tr,
    ],
  );

  useEffect(() => {
    if (!pendingControlledAutoTagLaunch || !storeReady) return;
    const preset = pendingControlledAutoTagLaunch;
    setPendingControlledAutoTagLaunch(null);
    startControlledAutoTagTurn({
      itemKeys: preset.itemKeys,
      libraryID: preset.libraryID,
      sourceLabel: preset.sourceLabel,
      userInstruction: preset.userInstruction,
      attachedMentionsOverride: preset.mentions,
    });
  }, [pendingControlledAutoTagLaunch, startControlledAutoTagTurn, storeReady]);

  const handleCancelControlledAutoTag = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelControlledAutoTag",
      requestId,
    });
    setControlledAutoTagProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleCancelReadingPath = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelReadingPath",
      requestId,
    });
    setReadingPathProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleRetryReadingPathWithLocal = useCallback(
    (nodeId: string, providerId: string, model?: string) => {
      const meta = readingPathRetryMetaRef.current[nodeId];
      if (!meta) return;
      setReadingPathPrivacyByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      const requestId = createUuid();
      setReadingPathProgressByNode((prev) => ({
        ...prev,
        [nodeId]: { requestId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runReadingPath",
        requestId,
        storeKey: meta.storeKey,
        sessionId: meta.sessionId,
        nodeId,
        itemKey: meta.itemKey,
        libraryID: meta.libraryID,
        focusHint: meta.focusHint,
        overrideProviderId: providerId,
        overrideModel: model,
      });
    },
    [],
  );

  const handleProposeReadingPathImport = useCallback(
    (nodeId: string, libraryID: number | undefined, steps: ReadingPathStep[]) => {
      if (!activeSession || steps.length === 0) return;
      setReadingPathProposingByNode((prev) => ({ ...prev, [nodeId]: true }));
      setReadingPathProposeErrorByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:proposeReadingPathImport",
        requestId: createUuid(),
        storeKey: storeRef.current.paperItemKey,
        sessionId: activeSession.id,
        nodeId,
        libraryID: libraryID ?? context.libraryID ?? undefined,
        papers: steps.map((s) => ({
          stepId: s.id,
          title: s.paperTitle,
          authors: s.authors,
          year: s.year,
          venue: s.venue,
          doi: s.doi,
          arxivId: s.arxivId,
          url: s.url,
          openAccessPdfUrl: s.openAccessPdfUrl,
          reason: s.whyNeeded || s.conceptTitle,
        })),
      });
    },
    [activeSession, context.libraryID],
  );

  const handleOpenReadingPathBrief = useCallback(
    (nodeId: string, itemKey: string, libraryID?: number) => {
      if (!activeSession || !itemKey) return;
      setReadingPathBriefLoadingByNodeItem((prev) => ({
        ...prev,
        [nodeId]: { ...(prev[nodeId] ?? {}), [itemKey]: true },
      }));
      setReadingPathBriefErrorByNodeItem((prev) => {
        const nodeMap = prev[nodeId];
        if (!nodeMap || !nodeMap[itemKey]) return prev;
        const nextNode = { ...nodeMap };
        delete nextNode[itemKey];
        return { ...prev, [nodeId]: nextNode };
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openReadingPathBrief",
        requestId: createUuid(),
        storeKey: storeRef.current.paperItemKey,
        sessionId: activeSession.id,
        nodeId,
        itemKey,
        libraryID: libraryID ?? context.libraryID ?? undefined,
      });
    },
    [activeSession, context.libraryID],
  );

  const handleSendReadingPathToCanvas = useCallback(
    (payload: ReadingPathPayload) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openCanvasWindow",
        seed: {
          source: "reading_path",
          boardTitle: `Reading Path: ${payload.targetTitle}`.slice(0, 72),
          libraryID: payload.targetLibraryID ?? context.libraryID ?? undefined,
          readingPath: payload,
        },
      });
    },
    [context.libraryID],
  );

  const startMathAuditTurn = useCallback(
    (opts: {
      itemKey?: string;
      libraryID?: number;
      focusHint?: string;
      attachedMentionsOverride?: AttachedMentionContext[];
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }
      setSidebarMode("chat");

      const sessionPath = getActivePath(targetSess);
      const parentId = sessionPath[sessionPath.length - 1]?.id ?? null;
      const now = Date.now();
      const promptLabel = opts.focusHint || tr("mathAudit.defaultUserPrompt");
      const auditCmd: AttachedSlashCommand = {
        id: "tool:math_audit",
        kind: "tool",
        trigger: "/audit-numbers",
        label: tr("mathAudit.commandLabel"),
        badge: "Audit",
        toolName: "math_audit",
      };

      const { session: sessWithUser, node: userNode } = appendNode(targetSess, {
        parentId,
        role: "user",
        parts: [{ type: "markdown", text: promptLabel }],
        attachedMentions:
          opts.attachedMentionsOverride && opts.attachedMentionsOverride.length > 0
            ? opts.attachedMentionsOverride
            : undefined,
        attachedCommands: [auditCmd],
        now,
      });

      const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
        parentId: userNode.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        now: now + 1,
      });

      const nextStore: PaperChatStore = {
        ...curStore,
        updatedAt: now + 1,
        activeSessionId: targetSess.id,
        sessions: {
          ...curStore.sessions,
          [targetSess.id]: sessWithAssistant,
        },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      engageAutoFollow(false);

      const reqId = createUuid();
      mathAuditRetryMetaRef.current[assistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        itemKey: opts.itemKey ?? context.itemKey ?? undefined,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        focusHint: opts.focusHint,
      };
      setMathAuditProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runMathAudit",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        nodeId: assistantNode.id,
        itemKey: opts.itemKey ?? context.itemKey ?? undefined,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        focusHint: opts.focusHint,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
    },
    [
      activeProvider,
      context.itemKey,
      context.libraryID,
      engageAutoFollow,
      openSettingsWindow,
      persistStore,
      showTransientNotice,
      tr,
    ],
  );

  const handleCancelMathAudit = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelMathAudit",
      requestId,
    });
    setMathAuditProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleRetryMathAuditWithLocalProvider = useCallback(
    (nodeId: string, providerId: string, model?: string) => {
      const meta = mathAuditRetryMetaRef.current[nodeId];
      if (!meta) return;
      const reqId = createUuid();
      setMathAuditPrivacyByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setMathAuditProgressByNode((prev) => ({
        ...prev,
        [nodeId]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runMathAudit",
        requestId: reqId,
        storeKey: meta.storeKey,
        sessionId: meta.sessionId,
        nodeId,
        itemKey: meta.itemKey,
        libraryID: meta.libraryID,
        focusHint: meta.focusHint,
        overrideProviderId: providerId,
        overrideModel: model,
      });
    },
    [],
  );

  const handleExportMathAudit = useCallback(
    (report: MathTableAuditReport, format: MathTableAuditExportFormat) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:exportMathAudit",
        requestId: createUuid(),
        report,
        format,
      });
    },
    [],
  );

  const startToyReproTurn = useCallback(
    (opts: {
      itemKey?: string;
      libraryID?: number;
      focusHint?: string;
      seedEquationLatex?: string;
      attachedMentionsOverride?: AttachedMentionContext[];
    }) => {
      const curStore = storeRef.current;
      const targetSess =
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }
      setSidebarMode("chat");

      const sessionPath = getActivePath(targetSess);
      const parentId = sessionPath[sessionPath.length - 1]?.id ?? null;
      const now = Date.now();
      const promptLabel = opts.focusHint || tr("toyRepro.defaultUserPrompt");
      const toyCmd: AttachedSlashCommand = {
        id: "tool:toy_repro",
        kind: "tool",
        trigger: "/toy-repro",
        label: tr("toyRepro.commandLabel"),
        badge: ".ipynb",
        toolName: "toy_repro",
      };

      const { session: sessWithUser, node: userNode } = appendNode(targetSess, {
        parentId,
        role: "user",
        parts: [{ type: "markdown", text: promptLabel }],
        attachedMentions:
          opts.attachedMentionsOverride && opts.attachedMentionsOverride.length > 0
            ? opts.attachedMentionsOverride
            : undefined,
        attachedCommands: [toyCmd],
        now,
      });

      const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
        parentId: userNode.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        now: now + 1,
      });

      const nextStore: PaperChatStore = {
        ...curStore,
        updatedAt: now + 1,
        activeSessionId: targetSess.id,
        sessions: {
          ...curStore.sessions,
          [targetSess.id]: sessWithAssistant,
        },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      engageAutoFollow(false);

      const reqId = createUuid();
      toyReproRetryMetaRef.current[assistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        itemKey: opts.itemKey ?? context.itemKey ?? undefined,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        focusHint: opts.focusHint,
        seedEquationLatex: opts.seedEquationLatex,
      };
      setToyReproProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runToyRepro",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        nodeId: assistantNode.id,
        itemKey: opts.itemKey ?? context.itemKey ?? undefined,
        libraryID: opts.libraryID ?? context.libraryID ?? undefined,
        focusHint: opts.focusHint,
        seedEquationLatex: opts.seedEquationLatex,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
    },
    [
      activeProvider,
      context.itemKey,
      context.libraryID,
      engageAutoFollow,
      openSettingsWindow,
      persistStore,
      showTransientNotice,
      tr,
    ],
  );

  const handleCancelToyRepro = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelToyRepro",
      requestId,
    });
    setToyReproProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleRetryToyReproWithLocalProvider = useCallback(
    (nodeId: string, providerId: string, model?: string) => {
      const meta = toyReproRetryMetaRef.current[nodeId];
      if (!meta) return;
      const reqId = createUuid();
      setToyReproPrivacyByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setToyReproProgressByNode((prev) => ({
        ...prev,
        [nodeId]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runToyRepro",
        requestId: reqId,
        storeKey: meta.storeKey,
        sessionId: meta.sessionId,
        nodeId,
        itemKey: meta.itemKey,
        libraryID: meta.libraryID,
        focusHint: meta.focusHint,
        seedEquationLatex: meta.seedEquationLatex,
        overrideProviderId: providerId,
        overrideModel: model,
      });
    },
    [],
  );

  const handleExportToyRepro = useCallback(
    (payload: ToyReproNotebookPayload, format: ToyReproExportFormat) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:exportToyReproNotebook",
        requestId: createUuid(),
        payload,
        format,
      });
    },
    [],
  );

  const handleSaveToyReproToZotero = useCallback(
    (nodeId: string, payload: ToyReproNotebookPayload) => {
      const curStore = storeRef.current;
      const sessId = curStore.activeSessionId;
      if (!sessId) return;
      setToyReproSavingNodeId(nodeId);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:saveToyReproToZotero",
        requestId: createUuid(),
        storeKey: curStore.paperItemKey,
        sessionId: sessId,
        nodeId,
        payload,
        libraryID: payload.libraryID ?? context.libraryID ?? undefined,
      });
    },
    [context.libraryID],
  );

  const handleLaunchToyReproFromAudit = useCallback(
    (report: MathTableAuditReport) => {
      startToyReproTurn({
        itemKey: report.itemKey ?? context.itemKey ?? undefined,
        libraryID: report.libraryID ?? context.libraryID ?? undefined,
        focusHint: report.paperTitle,
      });
    },
    [context.itemKey, context.libraryID, startToyReproTurn],
  );

  const handleLaunchToyReproFromXRay = useCallback(
    (payload: XRayAnalysisPayload) => {
      startToyReproTurn({
        itemKey: payload.itemKey ?? context.itemKey ?? undefined,
        libraryID: context.libraryID ?? undefined,
        focusHint: payload.title,
        seedEquationLatex: payload.latex,
      });
    },
    [context.itemKey, context.libraryID, startToyReproTurn],
  );

  const handleCancelCodeBridge = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelCodeBridge",
      requestId,
    });
    setCodeBridgeProgressByNode((prev) => {
      if (!prev[nodeId]) return prev;
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleRetryCodeBridgeWithLocal = useCallback(
    (nodeId: string, providerId?: string, model?: string, localCodeSnippet?: string) => {
      const meta = codeBridgeRetryMetaRef.current[nodeId];
      if (!meta) return;
      const reqId = createUuid();
      setCodeBridgePrivacyByNode((prev) => {
        if (!prev[nodeId]) return prev;
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setCodeBridgeProgressByNode((prev) => ({
        ...prev,
        [nodeId]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runCodeBridge",
        requestId: reqId,
        storeKey: meta.storeKey,
        sessionId: meta.sessionId,
        nodeId,
        itemKey: meta.itemKey,
        libraryID: meta.libraryID,
        repoUrl: meta.repoUrl,
        focusHint: meta.focusHint,
        localCodeSnippet,
        overrideProviderId: providerId ?? activeProvider?.id,
        overrideModel: model ?? activeProvider?.model,
      });
    },
    [activeProvider?.id, activeProvider?.model],
  );

  const handleExportCodeBridge = useCallback(
    (report: CodeBridgeReport, format: CodeBridgeExportFormat) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:exportCodeBridge",
        requestId: createUuid(),
        report,
        format,
      });
    },
    [],
  );

  const openDeepResearchLauncher = useCallback(
    (preset?: DeepResearchLauncherPreset) => {
      setSidebarMode("chat");
      setShowStudiosMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      setDeepResearchPreparedPlan(null);
      setDeepResearchPlanError(null);
      setDeepResearchPlanPrivacyBlocked(null);
      setDeepResearchPlanLoading(false);
      const mergedPreset: DeepResearchLauncherPreset = {
        topic: preset?.topic ?? "",
        scope:
          preset?.scope ??
          (preset?.collectionKeys && preset.collectionKeys.length > 0
            ? "collections_plus_web"
            : context.collectionKey
              ? "collections_plus_web"
              : "library_plus_web"),
        format: preset?.format ?? "survey",
        collectionKeys:
          preset?.collectionKeys ??
          (context.collectionKey ? [context.collectionKey] : undefined),
        collectionNames:
          preset?.collectionNames ??
          (context.collectionName ? [context.collectionName] : undefined),
        seedItemKeys:
          preset?.seedItemKeys ?? (context.itemKey ? [context.itemKey] : undefined),
        libraryID: preset?.libraryID ?? context.libraryID ?? undefined,
      };
      setDeepResearchPreset(mergedPreset);
      setDeepResearchModalOpen(true);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:listDeepResearchCollections",
        libraryID: mergedPreset.libraryID,
      });
    },
    [context.collectionKey, context.collectionName, context.itemKey, context.libraryID],
  );

  const handleRequestDeepResearchPlan = useCallback(
    (params: {
      topic: string;
      scope: DeepResearchScope;
      format: DeepResearchOutputFormat;
      collectionKeys: string[];
      seedItemKeys?: string[];
      libraryID?: number;
      overrideProviderId?: string;
      overrideModel?: string;
    }) => {
      if (!activeProvider && !params.overrideProviderId) {
        showTransientNotice("err", tr("host.noActiveProviderError"));
        openSettingsWindow({ initialTab: "providers" });
        return;
      }
      const planReqId = createUuid();
      deepResearchPlanReqIdRef.current = planReqId;
      setDeepResearchPlanLoading(true);
      setDeepResearchPlanError(null);
      setDeepResearchPlanPrivacyBlocked(null);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:prepareDeepResearchPlan",
        requestId: planReqId,
        topic: params.topic,
        scope: params.scope,
        format: params.format,
        collectionKeys: params.collectionKeys,
        seedItemKeys: params.seedItemKeys,
        libraryID: params.libraryID ?? context.libraryID ?? undefined,
        overrideProviderId: params.overrideProviderId ?? activeProvider?.id,
        overrideModel: params.overrideModel ?? activeProvider?.model,
      });
    },
    [activeProvider, context.libraryID, openSettingsWindow, showTransientNotice, tr],
  );

  const startDeepResearchTurn = useCallback(
    (params: {
      topic: string;
      scope: DeepResearchScope;
      format: DeepResearchOutputFormat;
      collectionKeys: string[];
      collectionNames: string[];
      seedItemKeys?: string[];
      libraryID?: number;
      subQuestions?: DeepResearchSubQuestion[];
      overrideProviderId?: string;
      overrideModel?: string;
    }) => {
      if (!activeProvider && !params.overrideProviderId) {
        showTransientNotice("err", tr("host.noActiveProviderError"));
        openSettingsWindow({ initialTab: "providers" });
        return;
      }
      setDeepResearchModalOpen(false);
      setDeepResearchPreparedPlan(null);

      const curStore = storeRef.current;
      const targetSess =
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      const sessionPath = getActivePath(targetSess);
      const parentId = sessionPath[sessionPath.length - 1]?.id ?? null;
      const now = Date.now();
      const drCmd: AttachedSlashCommand = {
        id: "tool:deep_research",
        kind: "tool",
        trigger: "/deep-research",
        label: tr("deepResearch.commandLabel"),
        badge: "Research",
        toolName: "deep_research",
      };

      const { session: sessWithUser, node: userNode } = appendNode(targetSess, {
        parentId,
        role: "user",
        parts: [{ type: "markdown", text: params.topic.trim() }],
        attachedCommands: [drCmd],
        now,
      });

      const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
        parentId: userNode.id,
        role: "assistant",
        parts: [{ type: "markdown", text: "" }],
        now: now + 1,
      });

      const nextStore: PaperChatStore = {
        ...curStore,
        updatedAt: now + 1,
        activeSessionId: targetSess.id,
        sessions: {
          ...curStore.sessions,
          [targetSess.id]: sessWithAssistant,
        },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      engageAutoFollow(false);

      const reqId = createUuid();
      deepResearchRetryMetaRef.current[assistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        topic: params.topic.trim(),
        scope: params.scope,
        format: params.format,
        collectionKeys: params.collectionKeys,
        seedItemKeys: params.seedItemKeys,
        libraryID: params.libraryID ?? context.libraryID ?? undefined,
        subQuestions: params.subQuestions,
      };
      setDeepResearchProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: {
          requestId: reqId,
          stage: "resolving",
          detail: tr("deepResearch.progressStarting"),
          trace: [],
          subQuestions: params.subQuestions ?? [],
          zoteroPaperCount: 0,
          webPaperCount: 0,
          pdfsReadCount: 0,
          evidenceCount: 0,
          privacyLockedToLocal: params.scope === "library_only",
          startedAt: Date.now(),
        },
      }));

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runDeepResearch",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: targetSess.id,
        nodeId: assistantNode.id,
        topic: params.topic.trim(),
        scope: params.scope,
        format: params.format,
        collectionKeys: params.collectionKeys,
        seedItemKeys: params.seedItemKeys,
        libraryID: params.libraryID ?? context.libraryID ?? undefined,
        subQuestions: params.subQuestions,
        overrideProviderId: params.overrideProviderId ?? activeProvider?.id,
        overrideModel: params.overrideModel ?? activeProvider?.model,
      });
    },
    [
      activeProvider,
      context.libraryID,
      engageAutoFollow,
      openSettingsWindow,
      persistStore,
      showTransientNotice,
      tr,
    ],
  );

  const handleCancelDeepResearch = useCallback((requestId: string, nodeId: string) => {
    setDeepResearchProgressByNode((prev) => {
      const existing = prev[nodeId];
      if (!existing) return prev;
      return {
        ...prev,
        [nodeId]: { ...existing, cancelling: true },
      };
    });
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelDeepResearch",
      requestId,
    });
  }, []);

  const handleRetryDeepResearchWithLocal = useCallback(
    (nodeId: string, providerId: string, model?: string) => {
      const meta = deepResearchRetryMetaRef.current[nodeId];
      if (!meta) return;
      const reqId = createUuid();
      setDeepResearchPrivacyByNode((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      setDeepResearchProgressByNode((prev) => ({
        ...prev,
        [nodeId]: {
          requestId: reqId,
          stage: "resolving",
          detail: tr("deepResearch.progressStarting"),
          trace: [],
          subQuestions: meta.subQuestions ?? [],
          zoteroPaperCount: 0,
          webPaperCount: 0,
          pdfsReadCount: 0,
          evidenceCount: 0,
          privacyLockedToLocal: true,
          startedAt: Date.now(),
        },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runDeepResearch",
        requestId: reqId,
        storeKey: meta.storeKey,
        sessionId: meta.sessionId,
        nodeId,
        topic: meta.topic,
        scope: "library_only",
        format: meta.format,
        collectionKeys: meta.collectionKeys,
        seedItemKeys: meta.seedItemKeys,
        libraryID: meta.libraryID,
        subQuestions: meta.subQuestions,
        overrideProviderId: providerId,
        overrideModel: model,
      });
    },
    [tr],
  );

  const handleDeepResearchProposeImport = useCallback(
    (
      nodeId: string,
      papers: DeepResearchExternalPaperCandidate[],
      targetCollectionKey?: string,
      libraryID?: number,
    ) => {
      const curStore = storeRef.current;
      const sessId = curStore.activeSessionId;
      if (!sessId || papers.length === 0) return;
      setDeepResearchImportPendingByNode((prev) => ({ ...prev, [nodeId]: true }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:deepResearchProposeImport",
        requestId: createUuid(),
        storeKey: curStore.paperItemKey,
        sessionId: sessId,
        nodeId,
        papers,
        targetCollectionKey,
        libraryID: libraryID ?? context.libraryID ?? undefined,
      });
    },
    [context.libraryID],
  );

  const handleDeepResearchExport = useCallback(
    (
      report: DeepResearchReport,
      citations: CitationAnchor[] | undefined,
      format: DeepResearchExportFormat,
    ) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:deepResearchExport",
        requestId: createUuid(),
        report,
        citations,
        format,
      });
    },
    [],
  );

  const handleDeepResearchSendToCanvas = useCallback(
    (itemKeys: string[], title: string, libraryID?: number) => {
      if (itemKeys.length === 0) return;
      openCanvasWindow({
        source: "items",
        itemKeys,
        libraryID: libraryID ?? context.libraryID ?? undefined,
        boardTitle: title,
      });
    },
    [context.libraryID, openCanvasWindow],
  );

  const handleAskCodeBridgeFollowUp = useCallback((prompt: string) => {
    setSidebarMode("chat");
    handleSendRef.current(prompt);
  }, []);

  const handleLaunchToyReproFromCodeBridge = useCallback(
    (
      focusHint: string,
      seedEquationLatex?: string,
      target?: { itemKey?: string; libraryID?: number },
    ) => {
      setSidebarMode("chat");
      startToyReproTurn({
        itemKey: target?.itemKey ?? context.itemKey ?? undefined,
        libraryID: target?.libraryID ?? context.libraryID ?? undefined,
        focusHint,
        seedEquationLatex,
      });
    },
    [context.itemKey, context.libraryID, startToyReproTurn],
  );

  const handleRunAlternateCodeBridgeRepo = useCallback(
    (
      repoUrl: string,
      forceRefresh?: boolean,
      target?: { itemKey?: string; libraryID?: number },
    ) => {
      openCodeRepoPanel({
        itemKey: target?.itemKey ?? context.itemKey ?? undefined,
        libraryID: target?.libraryID ?? context.libraryID ?? undefined,
        repoUrl,
        forceRefresh,
      });
    },
    [context.itemKey, context.libraryID, openCodeRepoPanel],
  );

  const handleLaunchCodeBridgeFromAudit = useCallback(
    (report: MathTableAuditReport) => {
      openCodeRepoPanel({
        itemKey: report.itemKey ?? context.itemKey ?? undefined,
        libraryID: report.libraryID ?? context.libraryID ?? undefined,
        focusHint: report.title,
      });
    },
    [context.itemKey, context.libraryID, openCodeRepoPanel],
  );

  const handleLaunchCodeBridgeFromXRay = useCallback(
    (payload: XRayAnalysisPayload) => {
      openCodeRepoPanel({
        itemKey: payload.itemKey ?? context.itemKey ?? undefined,
        libraryID: context.libraryID ?? undefined,
        focusHint: payload.title,
      });
    },
    [context.itemKey, context.libraryID, openCodeRepoPanel],
  );

  const handleLaunchReadingPathFromXRay = useCallback(
    (payload: XRayAnalysisPayload) => {
      const symbolHint = payload.symbols
        .slice(0, 4)
        .map((s) => s.name)
        .filter(Boolean)
        .join(", ");
      const focus = symbolHint
        ? `${payload.title} (${symbolHint})`.slice(0, 180)
        : payload.title;
      startReadingPathTurn({
        itemKey: payload.itemKey ?? context.itemKey ?? undefined,
        libraryID: context.libraryID ?? undefined,
        paperTitle: context.title ?? undefined,
        focusHint: tr("readingPath.xrayFocusHint", { topic: focus }),
      });
    },
    [context.itemKey, context.libraryID, context.title, startReadingPathTurn, tr],
  );

  // Execute queued Math & Table Audit launch (Library Actions)
  useEffect(() => {
    if (!pendingMathAuditLaunch || !storeReady || !activeSession) return;
    if (
      pendingMathAuditLaunch.itemKey &&
      context.itemKey === pendingMathAuditLaunch.itemKey &&
      chatStore.paperItemKey !== pendingMathAuditLaunch.itemKey
    ) {
      return;
    }
    const preset = pendingMathAuditLaunch;
    setPendingMathAuditLaunch(null);
    startMathAuditTurn({
      itemKey: preset.itemKey,
      libraryID: preset.libraryID,
      focusHint: preset.focusHint,
    });
  }, [
    activeSession,
    chatStore.paperItemKey,
    context.itemKey,
    pendingMathAuditLaunch,
    startMathAuditTurn,
    storeReady,
  ]);

  // Execute queued Toy Reproduction Lab launch (Library Actions)
  useEffect(() => {
    if (!pendingToyReproLaunch || !storeReady || !activeSession) return;
    if (
      pendingToyReproLaunch.itemKey &&
      context.itemKey === pendingToyReproLaunch.itemKey &&
      chatStore.paperItemKey !== pendingToyReproLaunch.itemKey
    ) {
      return;
    }
    const preset = pendingToyReproLaunch;
    setPendingToyReproLaunch(null);
    startToyReproTurn({
      itemKey: preset.itemKey,
      libraryID: preset.libraryID,
      focusHint: preset.focusHint,
    });
  }, [
    activeSession,
    chatStore.paperItemKey,
    context.itemKey,
    pendingToyReproLaunch,
    startToyReproTurn,
    storeReady,
  ]);

  // Execute queued Paper <-> Code Companion launch (Library Actions / Context Bar)
  useEffect(() => {
    if (!pendingCodeBridgeLaunch || !storeReady) return;
    if (
      pendingCodeBridgeLaunch.itemKey &&
      context.itemKey === pendingCodeBridgeLaunch.itemKey &&
      chatStore.paperItemKey !== pendingCodeBridgeLaunch.itemKey
    ) {
      return;
    }
    const preset = pendingCodeBridgeLaunch;
    setPendingCodeBridgeLaunch(null);
    openCodeRepoPanel({
      itemKey: preset.itemKey,
      libraryID: preset.libraryID,
      repoUrl: preset.repoUrl,
      focusHint: preset.focusHint,
    });
  }, [
    chatStore.paperItemKey,
    context.itemKey,
    openCodeRepoPanel,
    pendingCodeBridgeLaunch,
    storeReady,
  ]);

  // Execute queued Preprint -> Published Venue Upgrade launch (Collection & Library right-click)
  useEffect(() => {
    if (
      !pendingPreprintUpgradeLaunch ||
      !storeReady ||
      chatStore.paperItemKey !== pendingPreprintUpgradeLaunch.targetStoreKey ||
      !activeSession
    ) {
      return;
    }
    const launch = pendingPreprintUpgradeLaunch;
    setPendingPreprintUpgradeLaunch(null);

    const shouldCreateFresh = Object.keys(activeSession.nodes).length > 0;
    const now = Date.now();
    const sessionTitle = launch.sourceLabel
      ? `${tr("hygiene.preprintCommandLabel")} — ${launch.sourceLabel}`
      : tr("hygiene.preprintCommandLabel");
    const nextSess = shouldCreateFresh
      ? createEmptySession("library", sessionTitle, now)
      : { ...activeSession, title: sessionTitle, updatedAt: now };
    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: now,
      activeSessionId: nextSess.id,
      sessions: { ...chatStore.sessions, [nextSess.id]: nextSess },
    };
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);

    startPreprintUpgradeTurn({
      itemKeys: launch.itemKeys,
      collectionKey: launch.collectionKey,
      libraryID: launch.libraryID,
      sourceLabel: launch.sourceLabel,
      attachedMentionsOverride: launch.mentions,
      overrideSessionId: nextSess.id,
    });
  }, [
    activeSession,
    chatStore,
    pendingPreprintUpgradeLaunch,
    persistStore,
    startPreprintUpgradeTurn,
    storeReady,
    tr,
  ]);

  // Execute queued Smart Reading Queue launch (Collection & Library right-click)
  useEffect(() => {
    if (
      !pendingReadingQueueLaunch ||
      !storeReady ||
      chatStore.paperItemKey !== pendingReadingQueueLaunch.targetStoreKey ||
      !activeSession
    ) {
      return;
    }
    const launch = pendingReadingQueueLaunch;
    setPendingReadingQueueLaunch(null);

    const shouldCreateFresh = Object.keys(activeSession.nodes).length > 0;
    const now = Date.now();
    const sessionTitle = launch.sourceLabel
      ? `${tr("hygiene.queueCommandLabel")} — ${launch.sourceLabel}`
      : tr("hygiene.queueCommandLabel");
    const nextSess = shouldCreateFresh
      ? createEmptySession("library", sessionTitle, now)
      : { ...activeSession, title: sessionTitle, updatedAt: now };
    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: now,
      activeSessionId: nextSess.id,
      sessions: { ...chatStore.sessions, [nextSess.id]: nextSess },
    };
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);

    startReadingQueueTurn({
      itemKeys: launch.itemKeys,
      collectionKey: launch.collectionKey,
      libraryID: launch.libraryID,
      sourceLabel: launch.sourceLabel,
      attachedMentionsOverride: launch.mentions,
      overrideSessionId: nextSess.id,
    });
  }, [
    activeSession,
    chatStore,
    pendingReadingQueueLaunch,
    persistStore,
    startReadingQueueTurn,
    storeReady,
    tr,
  ]);

  // Execute queued Verified Research Gap Finder launch (Collection menu, Library Actions, Canvas, Matrix)
  useEffect(() => {
    if (
      !pendingResearchGapsLaunch ||
      !storeReady ||
      chatStore.paperItemKey !== pendingResearchGapsLaunch.targetStoreKey ||
      !activeSession
    ) {
      return;
    }
    const launch = pendingResearchGapsLaunch;
    setPendingResearchGapsLaunch(null);

    const shouldCreateFresh = Object.keys(activeSession.nodes).length > 0;
    const now = Date.now();
    const sessionTitle = launch.sourceLabel
      ? `${tr("researchGaps.commandLabel")} — ${launch.sourceLabel}`
      : tr("researchGaps.commandLabel");
    const nextSess = shouldCreateFresh
      ? createEmptySession("library", sessionTitle, now)
      : { ...activeSession, title: sessionTitle, updatedAt: now };
    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: now,
      activeSessionId: nextSess.id,
      sessions: {
        ...chatStore.sessions,
        [nextSess.id]: nextSess,
      },
    };
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);

    startResearchGapsTurn({
      itemKeys: launch.itemKeys,
      collectionKey: launch.collectionKey,
      libraryID: launch.libraryID,
      focusQuery: launch.focusQuery,
      sourceLabel: launch.sourceLabel,
      matrixHints: launch.matrixHints,
      attachedMentionsOverride: launch.mentions,
      overrideSessionId: nextSess.id,
    });
  }, [
    activeSession,
    chatStore,
    pendingResearchGapsLaunch,
    persistStore,
    startResearchGapsTurn,
    storeReady,
    tr,
  ]);

  // Execute queued Visual Paper-to-Paper Diff launch (Library Actions, Citation Graph, Research Canvas)
  useEffect(() => {
    if (
      !pendingPaperDiffLaunch ||
      !storeReady ||
      chatStore.paperItemKey !== pendingPaperDiffLaunch.targetStoreKey ||
      !activeSession
    ) {
      return;
    }
    const launch = pendingPaperDiffLaunch;
    setPendingPaperDiffLaunch(null);

    const shouldCreateFresh = Object.keys(activeSession.nodes).length > 0;
    const now = Date.now();
    const pairLabel =
      launch.mentions.length >= 2
        ? `${launch.mentions[0]!.label.slice(0, 32)} → ${launch.mentions[1]!.label.slice(0, 32)}`
        : "";
    const sessionTitle = pairLabel
      ? `${tr("paperDiff.commandLabel")} — ${pairLabel}`
      : tr("paperDiff.commandLabel");
    const nextSess = shouldCreateFresh
      ? createEmptySession("library", sessionTitle, now)
      : { ...activeSession, title: sessionTitle, updatedAt: now };
    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: now,
      activeSessionId: nextSess.id,
      sessions: {
        ...chatStore.sessions,
        [nextSess.id]: nextSess,
      },
    };
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);

    startPaperDiffTurn({
      baseItemKey: launch.baseItemKey,
      targetItemKey: launch.targetItemKey,
      baseLibraryID: launch.baseLibraryID,
      targetLibraryID: launch.targetLibraryID,
      focusHint: launch.focusHint,
      attachedMentionsOverride: launch.mentions,
      overrideSessionId: nextSess.id,
    });
  }, [
    activeSession,
    chatStore,
    pendingPaperDiffLaunch,
    persistStore,
    startPaperDiffTurn,
    storeReady,
    tr,
  ]);

  // Execute queued Contradiction Radar launch (Library Actions, Collection menu, or Extraction Matrix)
  useEffect(() => {
    if (
      !pendingContradictionRadarLaunch ||
      !storeReady ||
      chatStore.paperItemKey !== pendingContradictionRadarLaunch.targetStoreKey ||
      !activeSession
    ) {
      return;
    }
    const launch = pendingContradictionRadarLaunch;
    setPendingContradictionRadarLaunch(null);

    const shouldCreateFresh = Object.keys(activeSession.nodes).length > 0;
    const now = Date.now();
    const sessionTitle = launch.sourceLabel
      ? `${tr("radar.commandLabel")} — ${launch.sourceLabel}`
      : tr("radar.commandLabel");
    const nextSess = shouldCreateFresh
      ? createEmptySession("library", sessionTitle, now)
      : { ...activeSession, title: sessionTitle, updatedAt: now };
    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: now,
      activeSessionId: nextSess.id,
      sessions: {
        ...chatStore.sessions,
        [nextSess.id]: nextSess,
      },
    };
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);
    const targetSessionId = nextSess.id;

    const attachedMentionContexts: AttachedMentionContext[] = launch.mentions.map((m) => ({
      id: m.id,
      kind: m.kind,
      key: m.key,
      libraryID: m.libraryID,
      label: m.label,
      subtitle: m.subtitle,
      estimatedTokens: m.estimatedTokens,
    }));

    startContradictionRadarTurn({
      itemKeys: launch.itemKeys,
      collectionKey: launch.collectionKey,
      libraryID: launch.libraryID,
      focusQuery: launch.focusQuery,
      sourceLabel: launch.sourceLabel,
      matrixHints: launch.matrixHints,
      attachedMentionsOverride: attachedMentionContexts,
      overrideSessionId: targetSessionId,
    });
  }, [
    pendingContradictionRadarLaunch,
    storeReady,
    chatStore,
    activeSession,
    persistStore,
    startContradictionRadarTurn,
    tr,
  ]);

  const handleDraftContradictionParagraph = useCallback(
    (nodeId: string, report: ContradictionRadarReport, kind: ContradictionDraftKind) => {
      if (!activeSession) return;
      const reqId = createUuid();
      setRadarDraftingByNode((prev) => ({ ...prev, [nodeId]: kind }));
      setRadarDraftErrorByNode((prev) => {
        const next = { ...prev };
        delete next[nodeId];
        return next;
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:draftContradictionParagraph",
        requestId: reqId,
        storeKey: storeRef.current.paperItemKey,
        sessionId: activeSession.id,
        nodeId,
        report,
        kind,
        overrideProviderId: activeProvider?.id,
        overrideModel: activeProvider?.model,
      });
    },
    [activeSession, activeProvider],
  );

  const handleExportContradictionRadar = useCallback(
    (report: ContradictionRadarReport, format: ContradictionRadarExportFormat) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:exportContradictionRadar",
        requestId: createUuid(),
        report,
        format,
      });
    },
    [],
  );

  const handleCreateSlidesFromRadar = useCallback(
    (report: ContradictionRadarReport) => {
      const keys = report.papers.map((p) => p.itemKey).filter(Boolean).slice(0, 5);
      const summaryLines = [
        `Contradiction & Consensus Radar: ${report.title} (${report.scopeLabel})`,
        ...report.themes.slice(0, 5).map(
          (th) => `- [${th.stance}] ${th.theme}: ${th.summary}`,
        ),
      ];
      openSlidesStudioWindow({
        itemKeys: keys.length > 0 ? keys : undefined,
        libraryID: context.libraryID ?? undefined,
        focusHint: "Journal Club deck highlighting contradictions, consensus, and open questions across these papers.",
        seedContextSummary: summaryLines.join("\n"),
      });
    },
    [context.libraryID, openSlidesStudioWindow],
  );

  const handleCancelContradictionRadar = useCallback((requestId: string, nodeId: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelContradictionRadar",
      requestId,
    });
    setRadarProgressByNode((prev) => {
      const next = { ...prev };
      delete next[nodeId];
      return next;
    });
  }, []);

  const handleCopyAcademicFormat = useCallback(
    (payload: {
      format: AcademicCopyFormat;
      markdown: string;
      citations?: CitationAnchor[];
      fallbackItemKeys?: string[];
    }) => {
      const fallbackItemKeys = Array.from(
        new Set(
          [
            ...(payload.fallbackItemKeys ?? []),
            targetStoreKey !== WORKSPACE_STORE_KEY ? targetStoreKey : undefined,
            context.itemKey ?? undefined,
          ].filter((k): k is string => Boolean(k)),
        ),
      );
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:copyAcademicFormat",
        format: payload.format,
        markdown: payload.markdown,
        citations: payload.citations,
        fallbackItemKeys,
      });
    },
    [context.itemKey, targetStoreKey],
  );

  const handleCopyBranchAcademicFormat = useCallback(
    (format: AcademicCopyFormat) => {
      setShowExportMenu(false);
      if (!activeSession) return;
      const markdown = exportSessionToMarkdown(activeSession, {
        exportScope: "active-branch",
        paperTitle: context.title ?? undefined,
      });
      const branchCitations: CitationAnchor[] = [];
      const seen = new Set<string>();
      for (const node of activePath) {
        for (const cit of node.citations ?? []) {
          const sig = `${cit.itemKey}:${cit.pageNumber}:${cit.id}`;
          if (!seen.has(sig)) {
            seen.add(sig);
            branchCitations.push(cit);
          }
        }
      }
      const fallbackItemKeys = Array.from(
        new Set(
          [
            targetStoreKey !== WORKSPACE_STORE_KEY ? targetStoreKey : undefined,
            context.itemKey ?? undefined,
          ].filter((k): k is string => Boolean(k)),
        ),
      );
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:copyAcademicFormat",
        format,
        markdown,
        citations: branchCitations,
        fallbackItemKeys,
      });
    },
    [activePath, activeSession, context.itemKey, context.title, targetStoreKey],
  );

  const handleSearchAllChats = useCallback(
    (query: string, scopeFilter: ChatSearchScopeFilter) => {
      setChatSearchQuery(query);
      setChatSearchScope(scopeFilter);
      const reqId = createUuid();
      chatSearchReqRef.current = reqId;
      setChatSearchLoading(true);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:searchAllChats",
        requestId: reqId,
        query,
        scopeFilter,
      });
    },
    [],
  );

  const handleRebuildChatSearchIndex = useCallback(
    (query: string, scopeFilter: ChatSearchScopeFilter) => {
      const reqId = createUuid();
      chatSearchReqRef.current = reqId;
      setChatSearchRebuilding(true);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:rebuildChatSearchIndex",
        requestId: reqId,
        query,
        scopeFilter,
      });
    },
    [],
  );

  const handleSelectChatSearchResult = useCallback(
    (hit: { storeKey: string; sessionId: string; nodeId: string }) => {
      setShowChatSearch(false);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openChatSearchResult",
        storeKey: hit.storeKey,
        sessionId: hit.sessionId,
        nodeId: hit.nodeId,
      });
    },
    [],
  );

  /**
   * Non-destructive edit of any previous user message into a sibling branch (FR-2.3).
   */
  const handleEditUserMessage = (
    targetUserNodeId: string,
    newText: string,
    addedImages: DraftMediaAttachment[] = [],
    editOptions?: {
      attachedMentions?: AttachedMentionContext[];
      attachedCommands?: AttachedSlashCommand[];
    },
  ) => {
    if (!activeSession || isStreaming || isCompacting) {
      return;
    }
    const isZeroLlmHygieneEdit =
      (editOptions?.attachedCommands ?? []).some(
        (c) =>
          c.toolName === "upgrade_preprints" ||
          c.toolName === "reading_queue" ||
          c.trigger.toLowerCase() === "/upgrade-preprints" ||
          c.trigger.toLowerCase() === "/reading-queue",
      ) || /^\/(?:upgrade-preprints|reading-queue)(?:\s|$)/i.test(newText.trim());
    if (!activeProvider && !isZeroLlmHygieneEdit) {
      openSettingsWindow();
      return;
    }

    const extraMediaRefs: ContentPart[] = [];
    const newMediaDataUrls: Record<string, string> = {};
    const pendingUserMedia: Array<{ assetId: string; mimeType: string; dataBase64: string }> = [];
    for (const img of addedImages) {
      extraMediaRefs.push({
        type: "media_ref",
        assetId: img.id,
        mimeType: img.mimeType,
        caption: img.name,
        byteSize: img.byteSize,
      });
      newMediaDataUrls[img.id] = img.dataUrl;
      pendingUserMedia.push({
        assetId: img.id,
        mimeType: img.mimeType,
        dataBase64: img.dataBase64,
      });
    }

    const hasExplicitCommands = Boolean(editOptions && "attachedCommands" in editOptions);
    const slashMap = new Map<string, AttachedSlashCommand>();
    for (const c of editOptions?.attachedCommands ?? []) {
      slashMap.set(c.id, c);
    }
    if (newText && ecosystemState?.slashCommands?.length) {
      const typedTriggers = new Set(
        Array.from(newText.matchAll(/(?:^|\s)(\/[a-zA-Z0-9_:-]{2,80})\b/g)).map((m) =>
          m[1]!.toLowerCase(),
        ),
      );
      if (typedTriggers.size > 0) {
        for (const cand of ecosystemState.slashCommands) {
          if (
            typedTriggers.has(cand.trigger.toLowerCase()) ||
            (cand.toolName && typedTriggers.has(`/${cand.toolName.toLowerCase()}`))
          ) {
            if (!slashMap.has(cand.id)) {
              slashMap.set(cand.id, {
                id: cand.id,
                kind: cand.kind,
                trigger: cand.trigger,
                label: cand.label,
                badge: cand.badge,
                skillId: cand.skillId,
                toolName: cand.toolName,
                serverId: cand.serverId,
                serverName: cand.serverName,
                ...(cand.color ? { color: cand.color } : {}),
                ...(cand.isolated ? { isolated: true } : {}),
              });
            }
          }
        }
      }
    }
    const resolvedCommands = Array.from(slashMap.values());
    const finalText =
      newText.trim() ||
      (resolvedCommands.length > 0
        ? `Run ${resolvedCommands.map((c) => c.trigger).join(" ")}`
        : "");

    const now = Date.now();
    const edited = editUserMessageAsBranch(activeSession, targetUserNodeId, finalText, {
      extraMediaRefs: extraMediaRefs.length > 0 ? extraMediaRefs : undefined,
      ...(editOptions && "attachedMentions" in editOptions
        ? { attachedMentions: editOptions.attachedMentions }
        : {}),
      ...(hasExplicitCommands || resolvedCommands.length > 0
        ? { attachedCommands: resolvedCommands }
        : {}),
      now,
    });
    if (!edited) {
      return;
    }
    const promptPath = getPathToNode(edited.session, edited.newUserNode.id);
    const { session: sessWithAssistant, node: assistantNode } = appendNode(edited.session, {
      parentId: edited.newUserNode.id,
      role: "assistant",
      text: "",
      model: activeProvider?.model,
      reasoningEffort: activeReasoningEffort,
      now: now + 1,
    });

    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: now + 1,
      sessions: {
        ...chatStore.sessions,
        [sessWithAssistant.id]: sessWithAssistant,
      },
    };
    if (pendingUserMedia.length > 0) {
      mediaDataUrlsRef.current = { ...mediaDataUrlsRef.current, ...newMediaDataUrls };
      setMediaDataUrls((prev) => ({ ...prev, ...newMediaDataUrls }));
    }
    storeRef.current = nextStore;
    setChatStore(nextStore);

    const editedCmds = edited.newUserNode.attachedCommands ?? [];
    const isEditedPreprintUpgrade =
      editedCmds.some(
        (c) =>
          c.toolName === "upgrade_preprints" || c.trigger.toLowerCase() === "/upgrade-preprints",
      ) || /^\/upgrade-preprints(?:\s|$)/i.test(finalText);
    if (isEditedPreprintUpgrade) {
      persistStore(nextStore, false);
      const editedMentions = edited.newUserNode.attachedMentions ?? [];
      const mentionedItemKeys = editedMentions
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const mentionedCol = editedMentions.find((m) => m.kind === "collection" && m.key);
      const reqId = createUuid();
      setPreprintUpgradeProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runPreprintUpgrade",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: sessWithAssistant.id,
        nodeId: assistantNode.id,
        itemKeys: mentionedItemKeys.length > 0 ? mentionedItemKeys : undefined,
        collectionKey: mentionedCol?.key,
        libraryID: mentionedCol?.libraryID ?? context.libraryID ?? undefined,
        sourceLabel: mentionedCol?.label,
      });
      return;
    }

    const isEditedReadingQueue =
      editedCmds.some(
        (c) => c.toolName === "reading_queue" || c.trigger.toLowerCase() === "/reading-queue",
      ) || /^\/reading-queue(?:\s|$)/i.test(finalText);
    if (isEditedReadingQueue) {
      persistStore(nextStore, false);
      const editedMentions = edited.newUserNode.attachedMentions ?? [];
      const mentionedItemKeys = editedMentions
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const mentionedCol = editedMentions.find((m) => m.kind === "collection" && m.key);
      const reqId = createUuid();
      setReadingQueueProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runReadingQueue",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: sessWithAssistant.id,
        nodeId: assistantNode.id,
        itemKeys: mentionedItemKeys.length > 0 ? mentionedItemKeys : undefined,
        collectionKey: mentionedCol?.key,
        libraryID: mentionedCol?.libraryID ?? context.libraryID ?? undefined,
        sourceLabel: mentionedCol?.label,
      });
      return;
    }

    if (!activeProvider) {
      openSettingsWindow();
      return;
    }

    const isEditedGuidedRead =
      editedCmds.some(
        (c) => c.toolName === "guided_read" || c.trigger.toLowerCase() === "/guide-read",
      ) || /^\/guide-read(?:\s|$)/i.test(finalText);
    if (isEditedGuidedRead) {
      persistStore(nextStore, false);
      const editedMentions = edited.newUserNode.attachedMentions ?? [];
      const mentionedItem = editedMentions.find((m) => m.kind === "item" && m.key);
      const cleanedFocus = finalText.replace(/^\/guide-read\b\s*/i, "").trim();
      const focusHint =
        cleanedFocus && cleanedFocus !== tr("guidedRead.defaultUserPrompt")
          ? cleanedFocus
          : undefined;
      const reqId = createUuid();
      const targetItemKey = mentionedItem?.key ?? context.itemKey ?? undefined;
      guidedReadRetryMetaRef.current[assistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: sessWithAssistant.id,
        itemKey: targetItemKey,
        libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
        focusHint,
      };
      setGuidedReadProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runGuidedRead",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: sessWithAssistant.id,
        nodeId: assistantNode.id,
        itemKey: targetItemKey,
        libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
        focusHint,
      });
      return;
    }

    const isEditedControlledTag =
      editedCmds.some(
        (c) =>
          c.skillId === "builtin-controlled-tag" ||
          c.trigger.toLowerCase() === "/controlled-tag",
      ) || /^\/controlled-tag(?:\s|$)/i.test(finalText);
    if (isEditedControlledTag) {
      persistStore(nextStore, false);
      const editedMentions = edited.newUserNode.attachedMentions ?? [];
      const mentionedKeys = editedMentions
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const userGuidance = finalText.replace(/^\/controlled-tag\b\s*/i, "").trim() || undefined;
      const reqId = createUuid();
      controlledAutoTagRetryRef.current = {
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: sessWithAssistant.id,
        nodeId: assistantNode.id,
        ...(mentionedKeys.length > 0
          ? { itemKeys: mentionedKeys }
          : context.itemKey
            ? { itemKeys: [context.itemKey] }
            : {}),
        libraryID:
          editedMentions.find((m) => m.kind === "item" && m.libraryID)?.libraryID ??
          context.libraryID ??
          undefined,
        userInstruction: userGuidance,
      };
      setControlledAutoTagProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "preparing" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runControlledAutoTag",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: sessWithAssistant.id,
        nodeId: assistantNode.id,
        ...(mentionedKeys.length > 0
          ? { itemKeys: mentionedKeys }
          : context.itemKey
            ? { itemKeys: [context.itemKey] }
            : {}),
        libraryID:
          editedMentions.find((m) => m.kind === "item" && m.libraryID)?.libraryID ??
          context.libraryID ??
          undefined,
        userInstruction: userGuidance,
      });
      return;
    }

    const isEditedReadingPath =
      editedCmds.some(
        (c) => c.toolName === "reading_path" || c.trigger.toLowerCase() === "/reading-path",
      ) || /^\/reading-path(?:\s|$)/i.test(finalText);
    if (isEditedReadingPath) {
      persistStore(nextStore, false);
      const editedMentions = edited.newUserNode.attachedMentions ?? [];
      const mentionedItem = editedMentions.find((m) => m.kind === "item" && m.key);
      const cleanedFocus = finalText.replace(/^\/reading-path\b\s*/i, "").trim();
      const focusHint =
        cleanedFocus && cleanedFocus !== tr("readingPath.defaultUserPrompt")
          ? cleanedFocus
          : undefined;
      const reqId = createUuid();
      const targetItemKey = mentionedItem?.key ?? context.itemKey ?? undefined;
      readingPathRetryMetaRef.current[assistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: sessWithAssistant.id,
        itemKey: targetItemKey,
        libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
        focusHint,
      };
      setReadingPathProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runReadingPath",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: sessWithAssistant.id,
        nodeId: assistantNode.id,
        itemKey: targetItemKey,
        libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
        focusHint,
      });
      return;
    }

    const isEditedResearchGaps =
      editedCmds.some(
        (c) => c.toolName === "research_gaps" || c.trigger.toLowerCase() === "/research-gaps",
      ) || /^\/research-gaps(?:\s|$)/i.test(finalText);
    if (isEditedResearchGaps) {
      persistStore(nextStore, false);
      const editedMentions = edited.newUserNode.attachedMentions ?? [];
      const mentionedItemKeys = editedMentions
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const resolvedItemKeys =
        mentionedItemKeys.length === 1 &&
        context.itemKey &&
        !mentionedItemKeys.includes(context.itemKey)
          ? [context.itemKey, ...mentionedItemKeys]
          : mentionedItemKeys;
      const mentionedCol = editedMentions.find((m) => m.kind === "collection" && m.key);
      const cleanedFocus = finalText.replace(/^\/research-gaps\b\s*/i, "").trim();
      const focusQuery =
        cleanedFocus && cleanedFocus !== tr("researchGaps.defaultUserPrompt")
          ? cleanedFocus
          : undefined;
      const reqId = createUuid();
      const libId = mentionedCol?.libraryID ?? context.libraryID ?? undefined;
      researchGapsRetryMetaRef.current[assistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: sessWithAssistant.id,
        itemKeys: resolvedItemKeys.length > 0 ? resolvedItemKeys : undefined,
        collectionKey: mentionedCol?.key,
        libraryID: libId,
        focusQuery,
        sourceLabel: mentionedCol?.label,
      };
      setResearchGapsProgressByNode((prev) => ({
        ...prev,
        [assistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runResearchGaps",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: sessWithAssistant.id,
        nodeId: assistantNode.id,
        itemKeys: resolvedItemKeys.length > 0 ? resolvedItemKeys : undefined,
        collectionKey: mentionedCol?.key,
        libraryID: libId,
        focusQuery,
        sourceLabel: mentionedCol?.label,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
      return;
    }

    dispatchStreamForAssistantNode(
      nextStore,
      sessWithAssistant.id,
      assistantNode.id,
      promptPath,
      edited.newUserNode.attachedQuotes ?? [],
      pendingUserMedia.length > 0 ? newMediaDataUrls : undefined,
      edited.newUserNode.attachedMentions,
      edited.newUserNode.attachedCommands,
      undefined,
      pendingUserMedia.length > 0 ? pendingUserMedia : undefined,
    );
  };

  /**
   * Non-destructive regeneration of any assistant message into a sibling branch (FR-2.3).
   */
  const handleRegenerate = (targetAssistantNodeId: string) => {
    if (!activeSession || isStreaming || isCompacting) {
      return;
    }
    const originalTargetNode = activeSession.nodes[targetAssistantNodeId];
    const originalPreprintPart = originalTargetNode?.parts.find(
      (p): p is Extract<ContentPart, { type: "preprint_upgrade_card" }> =>
        p.type === "preprint_upgrade_card",
    );
    const originalQueuePart = originalTargetNode?.parts.find(
      (p): p is Extract<ContentPart, { type: "reading_queue_card" }> =>
        p.type === "reading_queue_card",
    );
    const isZeroLlmHygiene = Boolean(originalPreprintPart || originalQueuePart);
    if (!activeProvider && !isZeroLlmHygiene) {
      openSettingsWindow();
      return;
    }

    const regen = createRegenerateBranch(activeSession, targetAssistantNodeId, {
      model: activeProvider?.model,
      reasoningEffort: activeReasoningEffort,
    });
    if (!regen) {
      return;
    }

    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: Date.now(),
      sessions: {
        ...chatStore.sessions,
        [regen.session.id]: regen.session,
      },
    };
    storeRef.current = nextStore;
    setChatStore(nextStore);

    const parentCmds = regen.parentUserNode.attachedCommands ?? [];
    const parentUserText = getNodeMarkdownText(regen.parentUserNode).trim();
    const isPreprintTurn =
      Boolean(originalPreprintPart) ||
      parentCmds.some(
        (c) =>
          c.toolName === "upgrade_preprints" || c.trigger.toLowerCase() === "/upgrade-preprints",
      );
    if (isPreprintTurn) {
      persistStore(nextStore, false);
      const reqId = createUuid();
      const mentionedItems = (regen.parentUserNode.attachedMentions ?? [])
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const mentionedCol = (regen.parentUserNode.attachedMentions ?? []).find(
        (m) => m.kind === "collection" && m.key,
      );
      const itemKeys = originalPreprintPart
        ? originalPreprintPart.payload.items.map((i) => i.itemKey)
        : mentionedItems.length > 0
          ? mentionedItems
          : undefined;
      setPreprintUpgradeProgressByNode((prev) => ({
        ...prev,
        [regen.newAssistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runPreprintUpgrade",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        itemKeys,
        collectionKey: mentionedCol?.key,
        libraryID:
          originalPreprintPart?.payload.libraryID ??
          mentionedCol?.libraryID ??
          context.libraryID ??
          undefined,
        sourceLabel: originalPreprintPart?.payload.scopeLabel ?? mentionedCol?.label,
      });
      return;
    }

    const isQueueTurn =
      Boolean(originalQueuePart) ||
      parentCmds.some(
        (c) => c.toolName === "reading_queue" || c.trigger.toLowerCase() === "/reading-queue",
      );
    if (isQueueTurn) {
      persistStore(nextStore, false);
      const reqId = createUuid();
      const mentionedItems = (regen.parentUserNode.attachedMentions ?? [])
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const mentionedCol = (regen.parentUserNode.attachedMentions ?? []).find(
        (m) => m.kind === "collection" && m.key,
      );
      const itemKeys = originalQueuePart
        ? originalQueuePart.payload.items.map((i) => i.itemKey)
        : mentionedItems.length > 0
          ? mentionedItems
          : undefined;
      setReadingQueueProgressByNode((prev) => ({
        ...prev,
        [regen.newAssistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runReadingQueue",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        itemKeys,
        collectionKey: mentionedCol?.key,
        libraryID:
          originalQueuePart?.payload.libraryID ??
          mentionedCol?.libraryID ??
          context.libraryID ??
          undefined,
        sourceLabel: originalQueuePart?.payload.scopeLabel ?? mentionedCol?.label,
      });
      return;
    }

    if (!activeProvider) {
      openSettingsWindow();
      return;
    }
    const originalGuidedReadPart = originalTargetNode?.parts.find(
      (p): p is Extract<ContentPart, { type: "guided_read_card" }> =>
        p.type === "guided_read_card",
    );
    const isGuidedReadTurn =
      Boolean(originalGuidedReadPart) ||
      parentCmds.some(
        (c) => c.toolName === "guided_read" || c.trigger.toLowerCase() === "/guide-read",
      );
    if (isGuidedReadTurn) {
      persistStore(nextStore, false);
      const mentionedItem = (regen.parentUserNode.attachedMentions ?? []).find(
        (m) => m.kind === "item" && m.key,
      );
      const targetItemKey =
        originalGuidedReadPart?.payload.itemKey ??
        mentionedItem?.key ??
        context.itemKey ??
        undefined;
      const targetLibId =
        originalGuidedReadPart?.payload.libraryID ??
        mentionedItem?.libraryID ??
        context.libraryID ??
        undefined;
      const focusHint =
        originalGuidedReadPart?.payload.focusAngle ??
        (parentUserText && parentUserText !== tr("guidedRead.defaultUserPrompt")
          ? parentUserText.replace(/^\/guide-read\b\s*/i, "").trim() || undefined
          : undefined);
      const reqId = createUuid();
      guidedReadRetryMetaRef.current[regen.newAssistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        itemKey: targetItemKey,
        libraryID: targetLibId,
        focusHint,
      };
      setGuidedReadProgressByNode((prev) => ({
        ...prev,
        [regen.newAssistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runGuidedRead",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        itemKey: targetItemKey,
        libraryID: targetLibId,
        focusHint,
      });
      return;
    }

    const isControlledTagTurn = parentCmds.some(
      (c) =>
        c.skillId === "builtin-controlled-tag" ||
        c.trigger.toLowerCase() === "/controlled-tag",
    );
    if (isControlledTagTurn) {
      persistStore(nextStore, false);
      const mentionedKeys = (regen.parentUserNode.attachedMentions ?? [])
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const userGuidance =
        parentUserText && parentUserText !== tr("tagTaxonomy.defaultPrompt")
          ? parentUserText.replace(/^\/controlled-tag\b\s*/i, "").trim() || undefined
          : undefined;
      const reqId = createUuid();
      controlledAutoTagRetryRef.current = {
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        ...(mentionedKeys.length > 0
          ? { itemKeys: mentionedKeys }
          : context.itemKey
            ? { itemKeys: [context.itemKey] }
            : {}),
        libraryID: context.libraryID ?? undefined,
        userInstruction: userGuidance,
      };
      setControlledAutoTagProgressByNode((prev) => ({
        ...prev,
        [regen.newAssistantNode.id]: { requestId: reqId, phase: "preparing" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runControlledAutoTag",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        ...(mentionedKeys.length > 0
          ? { itemKeys: mentionedKeys }
          : context.itemKey
            ? { itemKeys: [context.itemKey] }
            : {}),
        libraryID: context.libraryID ?? undefined,
        userInstruction: userGuidance,
      });
      return;
    }

    const originalReadingPathPart = originalTargetNode?.parts.find(
      (p): p is Extract<ContentPart, { type: "reading_path_card" }> =>
        p.type === "reading_path_card",
    );
    const isReadingPathTurn =
      Boolean(originalReadingPathPart) ||
      parentCmds.some(
        (c) => c.toolName === "reading_path" || c.trigger.toLowerCase() === "/reading-path",
      );
    if (isReadingPathTurn) {
      persistStore(nextStore, false);
      const mentionedItem = (regen.parentUserNode.attachedMentions ?? []).find(
        (m) => m.kind === "item" && m.key,
      );
      const targetItemKey =
        originalReadingPathPart?.payload.targetItemKey ??
        mentionedItem?.key ??
        context.itemKey ??
        undefined;
      const targetLibId =
        originalReadingPathPart?.payload.targetLibraryID ??
        mentionedItem?.libraryID ??
        context.libraryID ??
        undefined;
      const focusHint =
        originalReadingPathPart?.payload.focusAngle ??
        (parentUserText && parentUserText !== tr("readingPath.defaultUserPrompt")
          ? parentUserText.replace(/^\/reading-path\b\s*/i, "").trim() || undefined
          : undefined);
      const reqId = createUuid();
      readingPathRetryMetaRef.current[regen.newAssistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        itemKey: targetItemKey,
        libraryID: targetLibId,
        focusHint,
      };
      setReadingPathProgressByNode((prev) => ({
        ...prev,
        [regen.newAssistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runReadingPath",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        itemKey: targetItemKey,
        libraryID: targetLibId,
        focusHint,
      });
      return;
    }

    const originalResearchGapsPart = originalTargetNode?.parts.find(
      (p): p is Extract<ContentPart, { type: "research_gaps_card" }> =>
        p.type === "research_gaps_card",
    );
    const isResearchGapsTurn =
      Boolean(originalResearchGapsPart) ||
      parentCmds.some(
        (c) => c.toolName === "research_gaps" || c.trigger.toLowerCase() === "/research-gaps",
      );
    if (isResearchGapsTurn) {
      persistStore(nextStore, false);
      const reqId = createUuid();
      const prevMeta = researchGapsRetryMetaRef.current[targetAssistantNodeId];
      const mentionedItems = (regen.parentUserNode.attachedMentions ?? [])
        .filter((m) => m.kind === "item" && m.key)
        .map((m) => m.key);
      const mentionedCol = (regen.parentUserNode.attachedMentions ?? []).find(
        (m) => m.kind === "collection" && m.key,
      );
      const itemKeys =
        prevMeta?.itemKeys ??
        (originalResearchGapsPart
          ? originalResearchGapsPart.payload.papers
              .filter((p) => !p.isLibraryNeighbor)
              .map((p) => p.itemKey)
          : mentionedItems.length > 0
            ? mentionedItems
            : undefined);
      const collectionKey = prevMeta?.collectionKey ?? mentionedCol?.key;
      const libraryID =
        prevMeta?.libraryID ??
        originalResearchGapsPart?.payload.libraryID ??
        mentionedCol?.libraryID ??
        context.libraryID ??
        undefined;
      const focusQuery =
        originalResearchGapsPart?.payload.focusQuery ??
        (parentUserText && parentUserText !== tr("researchGaps.defaultUserPrompt")
          ? parentUserText.replace(/^\/research-gaps\b\s*/i, "").trim() || undefined
          : undefined);
      const sourceLabel = prevMeta?.sourceLabel ?? originalResearchGapsPart?.payload.scopeLabel;
      researchGapsRetryMetaRef.current[regen.newAssistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        itemKeys,
        collectionKey,
        libraryID,
        focusQuery,
        sourceLabel,
        matrixHints: prevMeta?.matrixHints,
      };
      setResearchGapsProgressByNode((prev) => ({
        ...prev,
        [regen.newAssistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runResearchGaps",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        itemKeys,
        collectionKey,
        libraryID,
        focusQuery,
        sourceLabel,
        matrixHints: prevMeta?.matrixHints,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
      return;
    }

    const originalPaperDiffPart = originalTargetNode?.parts.find(
      (p): p is Extract<ContentPart, { type: "paper_diff_card" }> => p.type === "paper_diff_card",
    );
    const isPaperDiffTurn =
      Boolean(originalPaperDiffPart) ||
      parentCmds.some((c) => c.toolName === "paper_diff" || c.trigger.toLowerCase() === "/diff");
    if (isPaperDiffTurn) {
      const mentionedItems = (regen.parentUserNode.attachedMentions ?? []).filter(
        (m) => m.kind === "item" && m.key,
      );
      const baseItemKey =
        originalPaperDiffPart?.payload.basePaper.itemKey ??
        mentionedItems[0]?.key ??
        context.itemKey ??
        "";
      const targetItemKey =
        originalPaperDiffPart?.payload.targetPaper.itemKey ??
        (mentionedItems.length >= 2 ? mentionedItems[1]?.key : mentionedItems[0]?.key) ??
        "";
      if (baseItemKey && targetItemKey && baseItemKey !== targetItemKey) {
        persistStore(nextStore, false);
        const reqId = createUuid();
        const baseLibraryID =
          originalPaperDiffPart?.payload.basePaper.libraryID ??
          mentionedItems[0]?.libraryID ??
          context.libraryID ??
          undefined;
        const targetLibraryID =
          originalPaperDiffPart?.payload.targetPaper.libraryID ??
          mentionedItems[1]?.libraryID ??
          mentionedItems[0]?.libraryID ??
          context.libraryID ??
          undefined;
        const focusHint =
          originalPaperDiffPart?.payload.focusHint ??
          (parentUserText && parentUserText !== tr("paperDiff.defaultUserPrompt")
            ? parentUserText.replace(/^\/diff\b\s*/i, "").trim() || undefined
            : undefined);
        paperDiffRetryMetaRef.current[regen.newAssistantNode.id] = {
          storeKey: nextStore.paperItemKey,
          sessionId: regen.session.id,
          baseItemKey,
          targetItemKey,
          baseLibraryID,
          targetLibraryID,
          focusHint,
        };
        setPaperDiffProgressByNode((prev) => ({
          ...prev,
          [regen.newAssistantNode.id]: { requestId: reqId, phase: "resolving" },
        }));
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:runPaperDiff",
          requestId: reqId,
          storeKey: nextStore.paperItemKey,
          sessionId: regen.session.id,
          nodeId: regen.newAssistantNode.id,
          baseItemKey,
          targetItemKey,
          baseLibraryID,
          targetLibraryID,
          focusHint,
          overrideProviderId: activeProvider.id,
          overrideModel: activeProvider.model,
        });
        return;
      }
    }

    const isMathAuditTurn =
      Boolean(originalTargetNode?.mathAudit) ||
      parentCmds.some((c) => c.toolName === "math_audit" || c.trigger.toLowerCase() === "/audit-numbers");
    if (isMathAuditTurn) {
      persistStore(nextStore, false);
      const reqId = createUuid();
      const mentionedItem = regen.parentUserNode.attachedMentions?.find(
        (m) => m.kind === "item" && m.key,
      );
      const itemKey =
        originalTargetNode?.mathAudit?.itemKey ?? mentionedItem?.key ?? context.itemKey ?? undefined;
      const libraryID =
        originalTargetNode?.mathAudit?.libraryID ??
        mentionedItem?.libraryID ??
        context.libraryID ??
        undefined;
      const focusHint =
        parentUserText && parentUserText !== tr("mathAudit.defaultUserPrompt")
          ? parentUserText.replace(/^\/audit-numbers\b\s*/i, "").trim() || undefined
          : undefined;
      mathAuditRetryMetaRef.current[regen.newAssistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        itemKey,
        libraryID,
        focusHint,
      };
      setMathAuditProgressByNode((prev) => ({
        ...prev,
        [regen.newAssistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runMathAudit",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        itemKey,
        libraryID,
        focusHint,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
      return;
    }

    const isToyReproTurn =
      Boolean(originalTargetNode?.toyRepro) ||
      parentCmds.some((c) => c.toolName === "toy_repro" || c.trigger.toLowerCase() === "/toy-repro");
    if (isToyReproTurn) {
      persistStore(nextStore, false);
      const reqId = createUuid();
      const mentionedItem = regen.parentUserNode.attachedMentions?.find(
        (m) => m.kind === "item" && m.key,
      );
      const itemKey =
        originalTargetNode?.toyRepro?.itemKey ?? mentionedItem?.key ?? context.itemKey ?? undefined;
      const libraryID =
        originalTargetNode?.toyRepro?.libraryID ??
        mentionedItem?.libraryID ??
        context.libraryID ??
        undefined;
      const focusHint =
        parentUserText && parentUserText !== tr("toyRepro.defaultUserPrompt")
          ? parentUserText.replace(/^\/toy-repro\b\s*/i, "").trim() || undefined
          : originalTargetNode?.toyRepro?.targetFocus;
      toyReproRetryMetaRef.current[regen.newAssistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        itemKey,
        libraryID,
        focusHint,
      };
      setToyReproProgressByNode((prev) => ({
        ...prev,
        [regen.newAssistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runToyRepro",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        itemKey,
        libraryID,
        focusHint,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
      return;
    }

    const isCodeBridgeTurn =
      Boolean(originalTargetNode?.codeBridge) ||
      parentCmds.some((c) => c.toolName === "code_bridge" || c.trigger.toLowerCase() === "/code-bridge");
    if (isCodeBridgeTurn) {
      persistStore(nextStore, false);
      const reqId = createUuid();
      const mentionedItem = regen.parentUserNode.attachedMentions?.find(
        (m) => m.kind === "item" && m.key,
      );
      const itemKey =
        originalTargetNode?.codeBridge?.itemKey ?? mentionedItem?.key ?? context.itemKey ?? undefined;
      const libraryID =
        originalTargetNode?.codeBridge?.libraryID ??
        mentionedItem?.libraryID ??
        context.libraryID ??
        undefined;
      const cleanedPrompt = parentUserText.replace(/^\/code-bridge\b\s*/i, "").trim();
      const urlMatch = cleanedPrompt.match(
        /(?:https?:\/\/)?(?:www\.)?(?:github\.com|huggingface\.co)\/[^\s]+/i,
      );
      const repoUrl =
        urlMatch?.[0] ??
        (originalTargetNode?.codeBridge && !originalTargetNode.codeBridge.repo.localOnly
          ? originalTargetNode.codeBridge.repo.url
          : undefined);
      const focusHint =
        cleanedPrompt && cleanedPrompt !== tr("codeBridge.defaultUserPrompt")
          ? (urlMatch?.[0] ? cleanedPrompt.replace(urlMatch[0], "").trim() : cleanedPrompt) ||
            undefined
          : undefined;
      codeBridgeRetryMetaRef.current[regen.newAssistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        itemKey,
        libraryID,
        repoUrl,
        focusHint,
      };
      setCodeBridgeProgressByNode((prev) => ({
        ...prev,
        [regen.newAssistantNode.id]: { requestId: reqId, phase: "resolving" },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runCodeBridge",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        itemKey,
        libraryID,
        repoUrl,
        focusHint,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
      return;
    }

    const isDeepResearchTurn =
      Boolean(originalTargetNode?.deepResearch) ||
      parentCmds.some(
        (c) => c.toolName === "deep_research" || c.trigger.toLowerCase() === "/deep-research",
      );
    if (isDeepResearchTurn) {
      persistStore(nextStore, false);
      const reqId = createUuid();
      const prevDr = originalTargetNode?.deepResearch;
      const topic =
        prevDr?.topic || parentUserText.replace(/^\/deep-research\b\s*/i, "").trim() || "Research Survey";
      const scope = prevDr?.scope ?? "library_plus_web";
      const format = prevDr?.format ?? "survey";
      const collectionKeys = prevDr?.collectionKeys ?? [];
      const libraryID = prevDr?.libraryID ?? context.libraryID ?? undefined;
      deepResearchRetryMetaRef.current[regen.newAssistantNode.id] = {
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        topic,
        scope,
        format,
        collectionKeys,
        libraryID,
        subQuestions: prevDr?.subQuestions,
      };
      setDeepResearchProgressByNode((prev) => ({
        ...prev,
        [regen.newAssistantNode.id]: {
          requestId: reqId,
          stage: "resolving",
          detail: tr("deepResearch.progressStarting"),
          trace: [],
          subQuestions: prevDr?.subQuestions ?? [],
          zoteroPaperCount: 0,
          webPaperCount: 0,
          pdfsReadCount: 0,
          evidenceCount: 0,
          privacyLockedToLocal: scope === "library_only",
        },
      }));
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runDeepResearch",
        requestId: reqId,
        storeKey: nextStore.paperItemKey,
        sessionId: regen.session.id,
        nodeId: regen.newAssistantNode.id,
        topic,
        scope,
        format,
        collectionKeys,
        libraryID,
        subQuestions: prevDr?.subQuestions,
        overrideProviderId: activeProvider.id,
        overrideModel: activeProvider.model,
      });
      return;
    }

    dispatchStreamForAssistantNode(
      nextStore,
      regen.session.id,
      regen.newAssistantNode.id,
      regen.promptPath,
      regen.parentUserNode.attachedQuotes ?? [],
      undefined,
      regen.parentUserNode.attachedMentions,
      regen.parentUserNode.attachedCommands,
    );
  };

  /**
   * Switches sibling branches (`‹ 2 / 3 ›`) and restores that branch's active descendant path (FR-2.3).
   */
  const handleSwitchBranch = (nodeId: string, delta: -1 | 1) => {
    if (!activeSession || isStreaming || isCompacting) {
      return;
    }
    const switched = switchBranch(activeSession, nodeId, { delta });
    if (switched === activeSession) {
      return;
    }
    const now = Date.now();
    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: now,
      sessions: {
        ...chatStore.sessions,
        [switched.id]: { ...switched, updatedAt: now },
      },
    };
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);
  };

  // Ref-backed stable callbacks so `memo(MessageBubble)` skips re-rendering settled messages
  // during streaming token updates.
  const handleSwitchBranchRef = useRef(handleSwitchBranch);
  handleSwitchBranchRef.current = handleSwitchBranch;
  const handleSwitchBranchStable = useCallback(
    (nodeId: string, delta: -1 | 1) => handleSwitchBranchRef.current(nodeId, delta),
    [],
  );

  const handleEditUserMessageRef = useRef(handleEditUserMessage);
  handleEditUserMessageRef.current = handleEditUserMessage;
  const handleEditUserMessageStable = useCallback(
    (
      nodeId: string,
      newText: string,
      addedImages?: DraftMediaAttachment[],
      editOptions?: {
        attachedMentions?: AttachedMentionContext[];
        attachedCommands?: AttachedSlashCommand[];
      },
    ) => handleEditUserMessageRef.current(nodeId, newText, addedImages, editOptions),
    [],
  );

  const handleRegenerateRef = useRef(handleRegenerate);
  handleRegenerateRef.current = handleRegenerate;
  const handleRegenerateStable = useCallback(
    (nodeId: string) => handleRegenerateRef.current(nodeId),
    [],
  );

  const handleReconnectMcpOAuth = useCallback((serverId: string, nodeId: string) => {
    pendingMcpRetryByServerRef.current[serverId] = nodeId;
    setMcpOAuthPendingIds((prev) => ({ ...prev, [serverId]: true }));
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:startMcpOAuth",
      serverId,
    });
  }, []);

  const handleCancelMcpOAuth = useCallback((serverId: string) => {
    delete pendingMcpRetryByServerRef.current[serverId];
    setMcpOAuthPendingIds((prev) => {
      if (!prev[serverId]) return prev;
      const next = { ...prev };
      delete next[serverId];
      return next;
    });
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:cancelMcpOAuth",
      serverId,
    });
  }, []);

  const handleOpenInWebAi = useCallback(
    (target: WebAiTargetId) => {
      setShowWebAiMenu(false);
      setShowExportMenu(false);
      const mentionedItemKeys = attachedMentions
        .filter((m) => (m.kind === "item" || m.kind === "pdf") && m.key)
        .map((m) => m.key);
      const keys =
        mentionedItemKeys.length > 0
          ? mentionedItemKeys
          : context.itemKey
            ? [context.itemKey]
            : undefined;
      const draftPrompt = composerFocusRef.current?.getMarkdown().trim() || undefined;
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openInWebAi",
        target,
        itemKeys: keys,
        userPrompt: draftPrompt,
      });
    },
    [attachedMentions, context.itemKey],
  );

  const handleOpenSettingsStable = useCallback(() => {
    openSettingsWindow();
  }, [openSettingsWindow]);

  const handleOpenImportedPaperStable = useCallback(
    (target: { itemKey: string; attachmentKey?: string; libraryID?: number }) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openZoteroPaper",
        itemKey: target.itemKey,
        attachmentKey: target.attachmentKey,
        libraryID: target.libraryID,
      });
    },
    [],
  );

  const handleExportReplyDocxStable = useCallback(
    (payload: { title: string; markdown: string; citations?: CitationAnchor[] }) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:exportReviewDocx",
        title: payload.title,
        markdown: payload.markdown,
        citations: payload.citations,
      });
    },
    [],
  );

  const handleExportReplyMarkdownStable = useCallback(
    (payload: { title: string; markdown: string }) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:exportReplyMarkdown",
        title: payload.title,
        markdown: payload.markdown,
      });
    },
    [],
  );

  const handleCompactContext = useCallback(
    (isAuto = false) => {
      if (!activeSession || !activeProvider || !canCompact) {
        return;
      }
      const history = buildLlmHistoryFromPath(activePath, undefined, {
        allowOpaqueCompaction: false,
      });
      if (history.length < 2) {
        return;
      }

      setCompactError(null);
      const requestId = createUuid();
      compactTargetRef.current = {
        requestId,
        storeKey: chatStore.paperItemKey,
        sessionId: activeSession.id,
        afterNodeId: activePath[activePath.length - 1]?.id ?? null,
        tokensBefore: conversationTokens,
        isAuto,
      };
      setCompactingRequestId(requestId);

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:compactContext",
        request: {
          requestId,
          providerId: activeProvider.id,
          messages: history,
          maxContextTokens: effectiveMaxContext,
        },
      });
    },
    [
      activePath,
      activeProvider,
      activeSession,
      canCompact,
      chatStore.paperItemKey,
      conversationTokens,
      effectiveMaxContext,
    ],
  );

  const attachedContextTokens = useMemo(
    () => contextItems.reduce((sum, item) => sum + item.estimatedTokens, 0),
    [contextItems],
  );

  const autoCompactContextTokens = useMemo(
    () =>
      resolveAutoCompactContextTokens({
        activePath,
        conversationTokens,
        implicitPaperTokens,
        attachedTokens: attachedContextTokens,
      }),
    [activePath, conversationTokens, implicitPaperTokens, attachedContextTokens],
  );

  // Auto-dispatch the next queued user message once the active reply finishes cleanly.
  // Pre-send auto-compaction is checked inside `commitAndDispatchQueuedMessage` right before dispatching.
  useEffect(() => {
    const headId = activeSessionQueue.items[0]?.id ?? null;
    if (headId !== autoDrainInFlightRef.current) {
      autoDrainInFlightRef.current = null;
    }
    if (
      !canAutoDrainSessionQueue({
        queueState: activeSessionQueue,
        isStreaming,
        isCompacting,
        storeReady,
        hasActiveProvider: Boolean(activeProvider),
        hasActiveSession: Boolean(activeSession),
        shouldDeferForAutoCompact: false,
      })
    ) {
      return;
    }
    if (!activeSession || !headId || autoDrainInFlightRef.current === headId) {
      return;
    }
    autoDrainInFlightRef.current = headId;
    const storeKey = chatStore.paperItemKey;
    const { item, nextQueues } = dequeueNextSessionMessage(
      messageQueuesRef.current,
      storeKey,
      activeSession.id,
    );
    if (!item) {
      autoDrainInFlightRef.current = null;
      return;
    }
    messageQueuesRef.current = nextQueues;
    setMessageQueues(nextQueues);
    commitAndDispatchQueuedMessage(item, { abortActiveStream: false });
  }, [
    activeProvider,
    activeSession,
    activeSessionQueue,
    chatStore.paperItemKey,
    commitAndDispatchQueuedMessage,
    isCompacting,
    isStreaming,
    storeReady,
  ]);

  const handleDropTextContext = useCallback(
    (payload: { text: string; pageNumber?: number; paperTitle?: string }) => {
      const text = payload.text.trim();
      if (!text) return;
      const snippetLabel =
        text.length > 26 ? `“${text.slice(0, 26).trimEnd()}…”` : `“${text}”`;
      const pageSuffix = payload.pageNumber ? ` (p. ${payload.pageNumber})` : "";
      const fullText = payload.paperTitle ? `${text} — (${payload.paperTitle}${pageSuffix})` : text;
      let wasDuplicate = false;
      setAttachedSelections((prev) => {
        if (isDuplicateSelection(prev, { text: fullText, pageNumber: payload.pageNumber })) {
          wasDuplicate = true;
          return prev;
        }
        return [
          ...prev,
          {
            id: createUuid(),
            kind: "selection",
            label: `${snippetLabel}${pageSuffix}`,
            detail: payload.paperTitle ? `${payload.paperTitle}${pageSuffix}\n${text}` : text,
            text: fullText,
            pageNumber: payload.pageNumber,
            estimatedTokens: estimateTokens(text),
            removable: true,
          },
        ];
      });
      showTransientNotice(
        "info",
        wasDuplicate
          ? tr("sidebar.noticeSelectionDuplicate")
          : tr("sidebar.noticeSelectionAttached"),
      );
    },
    [showTransientNotice, tr],
  );

  const handleDropZoteroData = useCallback((payload: DropZoteroPayload) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:resolveDroppedItems",
      rawData: payload.rawData,
      mimeType: payload.mimeType,
      html: payload.html,
      plainText: payload.plainText,
      zoteroHtmlAnnotations: payload.zoteroHtmlAnnotations,
      fallbackInspectActiveDrag: payload.fallbackInspectActiveDrag,
    });
  }, []);

  const handleAddExternalFiles = useCallback(
    (files: AttachedExternalFile[]) => {
      if (files.length === 0) return;
      let addedCount = 0;
      setDraftFiles((prev) => {
        const unique = deduplicateExternalFiles(prev, files);
        addedCount = unique.length;
        return unique.length > 0 ? [...prev, ...unique] : prev;
      });
      if (addedCount > 0) {
        showTransientNotice(
          "info",
          tr("sidebar.noticeAttachedFiles", { files: files.map((f) => f.name).join(", ") }),
        );
      }
    },
    [showTransientNotice, tr],
  );

  const handleDropLocalFilePaths = useCallback((paths: string[]) => {
    if (paths.length === 0) return;
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:resolveDroppedFilePaths",
      paths,
    });
  }, []);

  const handleCompactContextManual = useCallback(() => {
    void handleCompactContext(false);
  }, [handleCompactContext]);

  const handleSwitchToLocalProvider = useCallback(() => {
    const firstLocal = localProviders[0];
    if (firstLocal) {
      setActiveProviderId(firstLocal.id);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:setActiveProvider",
        profileId: firstLocal.id,
      });
      showTransientNotice("info", tr("sidebar.noticeSwitchedLocal", { name: firstLocal.name }));
    } else {
      openSettingsWindow();
    }
  }, [localProviders, openSettingsWindow, showTransientNotice, tr]);

  const handleSwitchToLocalAndRetryBlocked = useCallback(
    (localProvider: { id: string; name: string; model: string }) => {
      const blocked = privacyBlocked;
      setActiveProviderId(localProvider.id);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:setActiveProvider",
        profileId: localProvider.id,
      });
      setPrivacyBlocked(null);

      if (!blocked) return;

      // Retry blocked Controlled Auto-Tag turn on the newly chosen local provider
      if (
        blocked.requestId &&
        controlledAutoTagRetryRef.current &&
        controlledAutoTagRetryRef.current.requestId === blocked.requestId
      ) {
        const savedTag = controlledAutoTagRetryRef.current;
        const retryReqId = createUuid();
        controlledAutoTagRetryRef.current = { ...savedTag, requestId: retryReqId };
        setControlledAutoTagProgressByNode((prev) => ({
          ...prev,
          [savedTag.nodeId]: {
            requestId: retryReqId,
            phase: "preparing",
            completedItems: 0,
            totalItems: savedTag.itemKeys?.length,
          },
        }));
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:runControlledAutoTag",
          requestId: retryReqId,
          storeKey: savedTag.storeKey,
          sessionId: savedTag.sessionId,
          nodeId: savedTag.nodeId,
          ...(savedTag.itemKeys?.length ? { itemKeys: savedTag.itemKeys } : {}),
          libraryID: savedTag.libraryID,
          userInstruction: savedTag.userInstruction,
          overrideProviderId: localProvider.id,
          overrideModel: localProvider.model,
        });
        return;
      }

      if (blocked.operation === "chat" && lastDispatchedChatRef.current) {
        const saved = lastDispatchedChatRef.current;
        const retryRequestId = createUuid();
        setChatStore((prev) => {
          if (prev.paperItemKey !== saved.storeKey) return prev;
          const sess = prev.sessions[saved.sessionId];
          if (!sess) return prev;
          const now = Date.now();
          const nextSess = updateNode(sess, saved.assistantNodeId, (n) => ({
            ...n,
            error: undefined,
            errorCode: undefined,
            errorAction: undefined,
            model: localProvider.model,
            updatedAt: now,
          }));
          return {
            ...prev,
            updatedAt: now,
            sessions: { ...prev.sessions, [saved.sessionId]: nextSess },
          };
        });
        activeStreamTargetRef.current = {
          requestId: retryRequestId,
          storeKey: saved.storeKey,
          sessionId: saved.sessionId,
          assistantNodeId: saved.assistantNodeId,
        };
        setStreamingRequestId(retryRequestId);
        setReasoningActiveNodeId(null);
        setStreamPhaseByNode({ [saved.assistantNodeId]: "preparing_context" });
        setReattachedElapsedByNode({});

        const nextReq: ChatStreamRequest = {
          ...saved.request,
          requestId: retryRequestId,
          providerId: localProvider.id,
        };
        lastDispatchedChatRef.current = { ...saved, request: nextReq };
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:sendChat",
          request: nextReq,
        });
      } else if (
        blocked.operation === "extraction" &&
        blocked.retryContext?.extractionRequest
      ) {
        const ext = blocked.retryContext.extractionRequest;
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:runExtraction",
          targetKind: ext.sourceKind,
          sourceKey: ext.sourceKey,
          sourceLabel: ext.sourceLabel,
          itemKeys: ext.itemKeys,
          columns: ext.columns,
          providerId: localProvider.id,
        });
      } else {
        showTransientNotice(
          "info",
          tr("sidebar.noticeSwitchedLocal", {
            name: localProvider.name,
            model: localProvider.model,
          }),
        );
      }
    },
    [privacyBlocked, showTransientNotice, tr],
  );

  const handleExport = (format: ChatExportFormat, exportScope: ChatExportScope) => {
    if (!activeSession) return;
    setShowExportMenu(false);
    // Ensure latest session state is persisted before exporting
    persistStore(chatStore, true);
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:exportChat",
      request: {
        storeKey: chatStore.paperItemKey,
        sessionId: activeSession.id,
        format,
        exportScope,
        paperTitle: context.title ?? undefined,
      },
    });
  };

  const handleExportSessionDocx = () => {
    if (!activeSession) return;
    setShowExportMenu(false);
    const md = exportSessionToMarkdown(activeSession, {
      exportScope: "active-branch",
      paperTitle: context.title ?? undefined,
    });
    const allCitations: CitationAnchor[] = [];
    const seen = new Set<string>();
    for (const node of activePath) {
      for (const c of node.citations ?? []) {
        const key = `${c.itemKey}:${c.pageNumber}:${c.quoteSnippet.slice(0, 40)}`;
        if (!seen.has(key)) {
          seen.add(key);
          allCitations.push(c);
        }
      }
    }
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:exportReviewDocx",
      title: activeSession.title || context.title || "Prism Literature Review",
      markdown: md,
      citations: allCitations,
    });
  };

  const handleCopy = useCallback((text: string) => {
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:copyText", text });
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
  }, []);

  const handleOpenUrl = useCallback((url: string) => {
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openUrl", url });
  }, []);

  const handleJumpToCitation = useCallback((citation: CitationAnchor) => {
    const resolvedItemKey = citation.itemKey || contextItemKeyRef.current || "";
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:jumpToCitation",
      citation:
        resolvedItemKey !== citation.itemKey
          ? { ...citation, itemKey: resolvedItemKey }
          : citation,
    });
  }, []);

  const handleOpenMessageImage = useCallback(
    (
      src: string,
      alt: string,
      meta?: {
        model?: string;
        provider?: string;
        rawSvg?: string;
        kind?: "svg" | "diagram" | "image";
        sourceElement?: HTMLElement | null;
      },
    ) => {
      const itemKey = contextItemKeyRef.current;
      const clickedItem: VisualPreviewItem = {
        src,
        title: alt,
        rawSvg: meta?.rawSvg,
        kind:
          meta?.kind ??
          (meta?.rawSvg || src.startsWith("data:image/svg+xml") ? "svg" : "image"),
        model: meta?.model,
        provider: meta?.provider,
        itemKey,
      };

      const sourceEl = meta?.sourceElement ?? null;
      const messageListEl = messageListRef.current;
      const composerScope = sourceEl?.closest<HTMLElement>(".prism-live-composer") ?? null;

      const collectedItems: VisualPreviewItem[] = [];
      let matchedIndex = -1;

      if (composerScope) {
        const nodes = composerScope.querySelectorAll<HTMLImageElement>(
          "img.prism-draft-thumb-img, .prism-typora-editor img",
        );
        for (let i = 0; i < nodes.length; i += 1) {
          const el = nodes[i]!;
          if (el === sourceEl) {
            matchedIndex = collectedItems.length;
            collectedItems.push(clickedItem);
            continue;
          }
          const imgSrc = el.getAttribute("src") || el.src || "";
          if (!imgSrc) continue;
          collectedItems.push({
            src: imgSrc,
            title: el.getAttribute("alt") || el.alt || "Embedded image",
            kind: imgSrc.startsWith("data:image/svg+xml") ? "svg" : "image",
            itemKey,
          });
        }
      } else if (messageListEl && (!sourceEl || messageListEl.contains(sourceEl))) {
        const nodes = messageListEl.querySelectorAll<HTMLElement>(
          ".prism-diagram-stage.is-zoomable, img.prism-md-inline-image, img.prism-output-image",
        );
        for (let i = 0; i < nodes.length; i += 1) {
          const el = nodes[i]!;
          if (el.closest(".prism-live-composer")) continue;
          if (el === sourceEl) {
            matchedIndex = collectedItems.length;
            collectedItems.push(clickedItem);
            continue;
          }
          if (el.classList.contains("prism-diagram-stage")) {
            const svgEl = el.querySelector("svg") as SVGSVGElement | null;
            if (!svgEl) continue;
            const preserveOriginalBackdrop = el.getAttribute("data-prism-preserve-backdrop") === "1";
            const exported = exportSvgElementToDataUrl(svgEl, { preserveOriginalBackdrop });
            if (!exported) continue;
            collectedItems.push({
              src: exported.dataUrl,
              title: el.getAttribute("data-prism-visual-title") || "Diagram",
              rawSvg: exported.xml,
              kind: el.getAttribute("data-prism-visual-kind") === "svg" ? "svg" : "diagram",
              itemKey,
            });
          } else if (el instanceof HTMLImageElement) {
            const imgSrc = el.getAttribute("data-prism-img-src") || el.getAttribute("src") || el.src || "";
            if (!imgSrc) continue;
            collectedItems.push({
              src: imgSrc,
              title: el.getAttribute("data-prism-img-alt") || el.getAttribute("alt") || el.alt || "Image",
              kind: imgSrc.startsWith("data:image/svg+xml") ? "svg" : "image",
              model: el.getAttribute("data-prism-model") || undefined,
              provider: el.getAttribute("data-prism-provider") || undefined,
              itemKey,
            });
          }
        }
      }

      openVisualPreviewWindow(
        buildVisualPreviewPayload(clickedItem, collectedItems, matchedIndex),
      );
    },
    [openVisualPreviewWindow],
  );

  const sentUserPrompts = useMemo(
    () =>
      activePath
        .filter((n) => n.role === "user")
        .map((n) => getNodeMarkdownText(n).trim())
        .filter(Boolean),
    [activePath],
  );

  const localizedSlashCommands = useMemo(() => {
    const raw = ecosystemState?.slashCommands ?? [];
    const byId = new Map((ecosystemState?.skills ?? []).map((s) => [s.id, s]));
    return raw.map((cmd) => {
      if (cmd.kind !== "skill" || !cmd.skillId) return cmd;
      const skill = byId.get(cmd.skillId);
      if (!skill) return cmd;
      const display = getLocalizedSkillDisplay(skill, resolvedLocale);
      return {
        ...cmd,
        label: display.name,
        description: display.description,
      };
    });
  }, [ecosystemState?.slashCommands, ecosystemState?.skills, resolvedLocale]);

  const buildSlashCandidateFromSkill = useCallback(
    (skill: PrismSkill, autoTriggered = false): SlashCommandCandidate => {
      const display = getLocalizedSkillDisplay(skill, resolvedLocale);
      return {
        id: `skill:${skill.id}`,
        kind: "skill",
        trigger: skill.trigger,
        label: display.name,
        description: display.description,
        badge: formatSkillCategoryBadge(skill),
        skillId: skill.id,
        ...(skill.color ? { color: skill.color } : {}),
        ...(skill.isolated ? { isolated: true } : {}),
        ...(autoTriggered ? { autoTriggered: true } : {}),
      };
    },
    [resolvedLocale],
  );

  const handleRunRibbonSkill = useCallback(
    (skill: PrismSkill, options?: { attachOnly?: boolean }) => {
      const cmd = buildSlashCandidateFromSkill(skill, false);
      if (options?.attachOnly) {
        handleSelectSlashCommand(cmd);
        composerFocusRef.current?.focus();
        return;
      }
      const mergedCmds = [
        ...activeSlashCommandsRef.current.filter((c) => !c.autoTriggered && c.id !== cmd.id),
        cmd,
      ];
      handleSend(undefined, undefined, { overrideSlashCommands: mergedCmds });
    },
    [buildSlashCandidateFromSkill, handleSelectSlashCommand, handleSend],
  );

  useEffect(() => {
    if (!pendingRunSkillId || !activeSession) return;
    const skill = (ecosystemState?.skills ?? []).find((s) => s.id === pendingRunSkillId);
    if (!skill) return;
    setPendingRunSkillId(null);
    handleRunRibbonSkill(skill);
  }, [pendingRunSkillId, ecosystemState?.skills, activeSession, handleRunRibbonSkill]);

  const handleComposerUserEdit = useCallback(() => {
    promptRecallIndexRef.current = -1;
    if (autoTriggerTimerRef.current !== null) {
      window.clearTimeout(autoTriggerTimerRef.current);
    }
    autoTriggerTimerRef.current = window.setTimeout(() => {
      autoTriggerTimerRef.current = null;
      const text = getComposerText();
      const currentCmds = activeSlashCommandsRef.current;
      const hasManualSkill = currentCmds.some((c) => c.kind === "skill" && !c.autoTriggered);
      if (hasManualSkill) {
        if (currentCmds.some((c) => c.autoTriggered)) {
          setActiveSlashCommands((prev) => prev.filter((c) => !c.autoTriggered));
        }
        return;
      }
      const matches = matchAutoTriggerSkills(
        text,
        ecosystemSkillsRef.current,
        dismissedAutoSkillIdsRef.current,
      );
      const topMatch = matches[0] ?? null;
      setActiveSlashCommands((prev) => {
        const existingAuto = prev.find((c) => c.autoTriggered);
        if (!topMatch) {
          return existingAuto ? prev.filter((c) => !c.autoTriggered) : prev;
        }
        if (existingAuto?.skillId === topMatch.id) {
          return prev;
        }
        const withoutAuto = prev.filter((c) => !c.autoTriggered);
        return [...withoutAuto, buildSlashCandidateFromSkill(topMatch, true)];
      });
    }, 100);
  }, [buildSlashCandidateFromSkill, getComposerText]);

  useEffect(() => {
    return () => {
      if (autoTriggerTimerRef.current !== null) {
        window.clearTimeout(autoTriggerTimerRef.current);
      }
    };
  }, []);

  // Prompt Recall (FR-13.4): ArrowUp when composer is empty recalls previous sent prompts
  const handleRecallPrompt = useCallback(
    (direction: "prev" | "next"): boolean => {
      if (sentUserPrompts.length === 0) return false;
      const curIdx = promptRecallIndexRef.current;

      if (direction === "prev") {
        if (curIdx === -1) {
          if (hasComposerContent()) return false;
          const nextIdx = sentUserPrompts.length - 1;
          promptRecallIndexRef.current = nextIdx;
          setComposerText(sentUserPrompts[nextIdx]!, { focusEnd: true });
          return true;
        }
        const nextIdx = Math.max(0, curIdx - 1);
        promptRecallIndexRef.current = nextIdx;
        setComposerText(sentUserPrompts[nextIdx]!, { focusEnd: true });
        return true;
      }

      // direction === "next"
      if (curIdx === -1) return false;
      if (curIdx >= sentUserPrompts.length - 1) {
        promptRecallIndexRef.current = -1;
        setComposerText("", { focusEnd: true });
        return true;
      }
      const nextIdx = curIdx + 1;
      promptRecallIndexRef.current = nextIdx;
      setComposerText(sentUserPrompts[nextIdx]!, { focusEnd: true });
      return true;
    },
    [hasComposerContent, sentUserPrompts, setComposerText],
  );

  const placeholder = !activeProvider
    ? tr("onboarding.openSettingsBtn")
    : isStreaming
      ? sendWhileStreamingMode === "send_now"
        ? tr("composer.placeholderStreamingSendNow")
        : tr("composer.placeholderStreamingQueue")
      : context.title
        ? tr("composer.placeholderPaper")
        : tr("composer.placeholderDefault");

  const hasDraftPayload =
    hasInputText ||
    draftImages.length > 0 ||
    draftFiles.length > 0 ||
    attachedSelections.length > 0 ||
    activeSlashCommands.length > 0 ||
    attachedMentions.some((m) => m.kind === "clipboard");
  const canSubmitDraft = hasDraftPayload && Boolean(activeProvider) && !isCompacting;

  const activeProviderReady = Boolean(
    activeProvider && (activeProvider.hasApiKey || activeProvider.apiKeyRequired === false),
  );
  const syncLabel =
    syncStatus?.state === "saving"
      ? tr("sidebar.syncSaving")
      : syncStatus?.state === "error"
        ? tr("sidebar.syncError")
        : storageMode === "note"
          ? tr("sidebar.syncNote")
          : tr("sidebar.syncAttachment");

  const isSynthesisMode = attachedMentions.some(
    (m) => m.kind === "collection" || m.kind === "tag" || m.kind === "item" || m.kind === "pdf",
  );
  const activeStarters = isSynthesisMode
    ? getDefaultSynthesisStarters(resolvedLocale)
    : resolveEffectivePaperStarters(starterPrompts, resolvedLocale);

  const spendAlertMonthKey = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}:${spendDashboard?.monthlyAlertUsd ?? 0}`;
  }, [spendDashboard?.monthlyAlertUsd]);
  const showMonthlySpendAlert = Boolean(
    spendDashboard?.alertTriggered &&
      spendDashboard.monthlyAlertUsd > 0 &&
      dismissedSpendAlertKey !== spendAlertMonthKey,
  );

  const privacyBlockedDetails = useMemo(() => {
    if (!privacyBlocked) return "";
    const parts = privacyBlocked.matches.slice(0, 3).map((m) => {
      if (m.ambiguous) return m.title;
      const tags = m.matchedTags.map((tg) => `#${tg}`);
      const cols = (m.matchedCollectionNames ?? m.matchedCollectionKeys).map((c) => `[${c}]`);
      const labels = [...tags, ...cols].join(", ");
      return labels ? `"${m.title}" (${labels})` : `"${m.title}"`;
    });
    const extra =
      privacyBlocked.matches.length > 3 ? ` +${privacyBlocked.matches.length - 3}` : "";
    return `${parts.join("; ")}${extra}`;
  }, [privacyBlocked]);

  const privacyBlockLocalChoices = useMemo(() => {
    if (!privacyBlocked) return [];
    if (privacyBlocked.localProviders.length > 0) return privacyBlocked.localProviders.slice(0, 3);
    return localProviders.slice(0, 3).map((p) => ({ id: p.id, name: p.name, model: p.model }));
  }, [localProviders, privacyBlocked]);

  // ── Epic 23: Message Pinning & Chat Outline (FR-23.3) ──────────────────────
  const chatOutlineItems = useMemo(() => extractChatOutlineItems(activePath), [activePath]);
  const pinnedOutlineItems = useMemo(
    () => chatOutlineItems.filter((item) => item.pinned),
    [chatOutlineItems],
  );
  const displayedOutlineItems = outlineTab === "pinned" ? pinnedOutlineItems : chatOutlineItems;

  const handleTogglePinNode = useCallback(
    (nodeId: string) => {
      const curStore = storeRef.current;
      const curSessId = curStore.activeSessionId;
      if (!curSessId || !curStore.sessions[curSessId]) return;
      const { store: nextStore, pinned } = toggleNodePinInStore(curStore, curSessId, nodeId);
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      showTransientNotice("info", tr(pinned ? "outline.noticePinned" : "outline.noticeUnpinned"));
    },
    [persistStore, showTransientNotice, tr],
  );

  // ── Epic 23: Pinned / Favorite Models Strip (FR-23.2) ──────────────────────
  const handleTogglePinModel = useCallback(
    (provider: ProviderProfileSummary, model: string) => {
      const badge = inferPinnedModelBadge(
        {
          category: provider.category,
          apiStyle: provider.apiStyle,
          baseUrl: provider.baseUrl,
          reasoningEffortsOverride: provider.reasoningEffortsOverride,
          capabilitiesOverride: provider.capabilitiesOverride,
        },
        model,
      );
      const { next, toggled } = togglePinnedModelRoute(pinnedModels, {
        providerId: provider.id,
        model,
        badge,
      });
      if (toggled === "limit_reached") {
        showTransientNotice("info", tr("pinnedModels.limitReached", { max: MAX_PINNED_MODELS }));
        return;
      }
      setPinnedModels(next);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:savePinnedModels",
        pinnedModels: next,
      });
    },
    [pinnedModels, showTransientNotice, tr],
  );

  const getPinnedBadgeLabel = useCallback(
    (badge?: PinnedModelBadge): string | null => {
      if (!badge) return null;
      switch (badge) {
        case "local":
          return tr("pinnedModels.badgeLocal");
        case "fast":
          return tr("pinnedModels.badgeFast");
        case "reasoning":
          return tr("pinnedModels.badgeReasoning");
        case "vision":
          return tr("pinnedModels.badgeVision");
      }
    },
    [tr],
  );

  // ── Epic 23: Batch Paper Triage handlers (FR-23.4) ─────────────────────────
  const handleStartPaperTriage = useCallback(
    (options: PaperTriageOptions) => {
      if (!paperTriagePreflight) return;
      setPaperTriageProgress({
        requestId: paperTriagePreflight.requestId,
        stage: "metadata",
        completedItems: 0,
        totalItems: paperTriagePreflight.items.length,
        message: tr("triage.startingProgress"),
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:startPaperTriage",
        requestId: paperTriagePreflight.requestId,
        itemKeys: paperTriagePreflight.items.map((it) => it.itemKey),
        libraryID: paperTriagePreflight.libraryID,
        options,
        storeKey: chatStore.paperItemKey,
        sessionId: activeSession?.id,
      });
    },
    [paperTriagePreflight, chatStore.paperItemKey, activeSession?.id, tr],
  );

  const handleCancelPaperTriage = useCallback(() => {
    const reqId = paperTriageProgress?.requestId ?? paperTriagePreflight?.requestId;
    if (reqId) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:cancelPaperTriage",
        requestId: reqId,
      });
    }
  }, [paperTriageProgress, paperTriagePreflight]);

  // ── Epic 33: In-Chat Assistant Selection Popover ("Quote" & "Side Question") ──
  const handleQuoteAssistantSelection = useCallback(
    (selection: AssistantSelectionPayload) => {
      const attachment = buildAssistantQuoteAttachment({
        text: selection.text,
        sourceNodeId: selection.sourceNodeId,
      });
      if (!attachment) return;
      let duplicate = false;
      setAttachedSelections((prev) => {
        if (isDuplicateSelection(prev, { text: attachment.text ?? "", key: attachment.key })) {
          duplicate = true;
          return prev;
        }
        return [...prev, attachment];
      });
      if (duplicate) {
        showTransientNotice("info", tr("selectionPopover.quoteAlreadyAttached"));
      }
      window.setTimeout(() => composerFocusRef.current?.focus(), 20);
    },
    [showTransientNotice, tr],
  );

  const handleOpenSideQuestion = useCallback(
    (selection: AssistantSelectionPayload) => {
      if (sideQuestionReqRef.current) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:cancelSideQuestion",
          requestId: sideQuestionReqRef.current,
        });
        sideQuestionReqRef.current = null;
      }
      const parentNode = activeSession?.nodes[selection.sourceNodeId];
      const parentAssistantText = parentNode ? getNodeMarkdownText(parentNode) : "";
      const now = Date.now();
      setSideQuestionState({
        threadId: `sq-${createUuid().slice(0, 12)}`,
        sessionId: activeSession?.id ?? null,
        selectedText: selection.text,
        highlightAnchorText: selection.highlightAnchorText,
        occurrenceIndex: selection.occurrenceIndex,
        parentAssistantText,
        sourceNodeId: selection.sourceNodeId,
        mode: "question",
        turns: [],
        createdAt: now,
        activeRequestId: null,
        streamingText: "",
        streamingReasoning: "",
        isReasoningStreaming: false,
        streamingStatusPhase: null,
        streamingToolActivities: [],
        streamingProposals: [],
        streamingClarifications: [],
        streamingImages: [],
        streamingFiles: [],
        privacyBlocked: null,
      });
    },
    [activeSession],
  );

  const handleOpenSavedSideQuestion = useCallback(
    (nodeId: string, thread: SavedSideQuestionThread) => {
      if (sideQuestionReqRef.current) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:cancelSideQuestion",
          requestId: sideQuestionReqRef.current,
        });
        sideQuestionReqRef.current = null;
      }
      const curStore = storeRef.current;
      const sess =
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        activeSession;
      const parentNode = sess?.nodes[nodeId];
      const parentAssistantText = parentNode ? getNodeMarkdownText(parentNode) : "";
      setSideQuestionState({
        threadId: thread.id,
        sessionId: sess?.id ?? null,
        selectedText: thread.selectedText,
        highlightAnchorText: thread.highlightAnchorText,
        occurrenceIndex: thread.occurrenceIndex,
        parentAssistantText,
        sourceNodeId: nodeId,
        mode: thread.mode,
        turns: thread.turns,
        createdAt: thread.createdAt,
        activeRequestId: null,
        streamingText: "",
        streamingReasoning: "",
        isReasoningStreaming: false,
        streamingStatusPhase: null,
        streamingToolActivities: [],
        streamingProposals: [],
        streamingClarifications: [],
        streamingImages: [],
        streamingFiles: [],
        privacyBlocked: null,
      });
    },
    [activeSession],
  );

  const handleDeleteSavedSideQuestion = useCallback(
    (nodeId: string, threadId: string) => {
      const curStore = storeRef.current;
      const sessId = curStore.activeSessionId;
      if (!sessId) return;
      const nextStore = deleteSideQuestionThreadInStore(curStore, sessId, nodeId, threadId);
      if (nextStore === curStore) return;
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      setSideQuestionState((prev) =>
        prev && prev.threadId === threadId && prev.sourceNodeId === nodeId ? null : prev,
      );
      showTransientNotice("info", tr("sideQuestion.deletedNotice"));
    },
    [persistStore, showTransientNotice, tr],
  );

  // Automatically persist completed Side Question threads onto their parent assistant message
  // so closing the drawer highlights the passage and lets the user hover/click to revisit history.
  useEffect(() => {
    if (!sideQuestionState) return;
    if (sideQuestionState.activeRequestId) return;
    if (!sideQuestionState.sessionId || !sideQuestionState.sourceNodeId) return;
    const hasCompletedContent = sideQuestionState.turns.some(
      (turn) =>
        turn.text.trim().length > 0 ||
        Boolean(turn.error) ||
        Boolean(turn.proposals?.length) ||
        Boolean(turn.ephemeralFiles?.length),
    );
    if (!hasCompletedContent) return;

    const curStore = storeRef.current;
    const parentNode =
      curStore.sessions[sideQuestionState.sessionId]?.nodes[sideQuestionState.sourceNodeId];
    if (!parentNode || parentNode.role !== "assistant") return;

    const existing = parentNode.sideQuestions?.find((item) => item.id === sideQuestionState.threadId);
    if (
      existing &&
      existing.turns.length === sideQuestionState.turns.length &&
      existing.turns.every(
        (t, idx) =>
          t.id === sideQuestionState.turns[idx]?.id &&
          t.text === sideQuestionState.turns[idx]?.text &&
          t.proposals === sideQuestionState.turns[idx]?.proposals &&
          t.clarifications === sideQuestionState.turns[idx]?.clarifications,
      )
    ) {
      return;
    }

    const now = Date.now();
    const threadToSave: SavedSideQuestionThread = {
      id: sideQuestionState.threadId,
      selectedText: sideQuestionState.selectedText,
      ...(sideQuestionState.highlightAnchorText
        ? { highlightAnchorText: sideQuestionState.highlightAnchorText }
        : {}),
      ...(sideQuestionState.occurrenceIndex !== undefined
        ? { occurrenceIndex: sideQuestionState.occurrenceIndex }
        : {}),
      mode: sideQuestionState.mode,
      turns: sideQuestionState.turns,
      createdAt: sideQuestionState.createdAt,
      updatedAt: now,
    };

    const nextStore = upsertSideQuestionThreadInStore(
      curStore,
      sideQuestionState.sessionId,
      sideQuestionState.sourceNodeId,
      threadToSave,
      now,
    );
    if (nextStore === curStore) return;
    storeRef.current = nextStore;
    setChatStore(nextStore);
    persistStore(nextStore, false);
  }, [sideQuestionState, persistStore]);

  const handleExplainAssistantSelection = useCallback(
    (selection: AssistantSelectionPayload) => {
      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }
      if (sideQuestionReqRef.current) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:cancelSideQuestion",
          requestId: sideQuestionReqRef.current,
        });
        sideQuestionReqRef.current = null;
      }
      const parentNode = activeSession?.nodes[selection.sourceNodeId];
      const parentAssistantText = parentNode ? getNodeMarkdownText(parentNode) : "";
      const requestId = `side-${createUuid().slice(0, 12)}`;
      sideQuestionReqRef.current = requestId;
      const userLabel = tr("selectionPopover.explainUserPrompt");
      const now = Date.now();

      setSideQuestionState({
        threadId: `sq-${createUuid().slice(0, 12)}`,
        sessionId: activeSession?.id ?? null,
        selectedText: selection.text,
        highlightAnchorText: selection.highlightAnchorText,
        occurrenceIndex: selection.occurrenceIndex,
        parentAssistantText,
        sourceNodeId: selection.sourceNodeId,
        mode: "explain",
        turns: [
          {
            id: createUuid(),
            role: "user",
            text: userLabel,
            createdAt: now,
          },
        ],
        createdAt: now,
        activeRequestId: requestId,
        streamingText: "",
        streamingReasoning: "",
        isReasoningStreaming: false,
        streamingStatusPhase: "preparing_context",
        streamingToolActivities: [],
        streamingProposals: [],
        streamingClarifications: [],
        streamingImages: [],
        streamingFiles: [],
        privacyBlocked: null,
      });

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:sendSideQuestion",
        request: {
          requestId,
          selectedText: selection.text,
          parentAssistantText,
          sourceNodeId: selection.sourceNodeId,
          turns: [],
          question: userLabel,
          mode: "explain",
          scope,
          includeActivePaper,
          itemKey: context.itemKey,
          libraryID: context.libraryID,
          reasoningEffort: activeReasoningEffort,
        },
      });
    },
    [
      activeProvider,
      activeReasoningEffort,
      activeSession,
      context.itemKey,
      context.libraryID,
      includeActivePaper,
      openSettingsWindow,
      scope,
      showTransientNotice,
      tr,
    ],
  );

  const handleBilingualExplainTerm = useCallback(
    (selectedText: string, sourceParagraph: string, pageNumber: number) => {
      const cleanTerm = selectedText.trim();
      if (!cleanTerm) return;
      if (!activeProvider) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }
      if (sideQuestionReqRef.current) {
        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:cancelSideQuestion",
          requestId: sideQuestionReqRef.current,
        });
        sideQuestionReqRef.current = null;
      }
      const requestId = `side-${createUuid().slice(0, 12)}`;
      sideQuestionReqRef.current = requestId;
      const userLabel = tr("selectionPopover.explainUserPrompt");
      const parentContext = `[Page ${pageNumber}]\n${sourceParagraph}`;
      const sourceNodeId = `bilingual-p${pageNumber}`;
      const now = Date.now();

      setSideQuestionState({
        threadId: `sq-${createUuid().slice(0, 12)}`,
        sessionId: null,
        selectedText: cleanTerm,
        parentAssistantText: parentContext,
        sourceNodeId,
        mode: "explain",
        turns: [
          {
            id: createUuid(),
            role: "user",
            text: userLabel,
            createdAt: now,
          },
        ],
        createdAt: now,
        activeRequestId: requestId,
        streamingText: "",
        streamingReasoning: "",
        isReasoningStreaming: false,
        streamingStatusPhase: "preparing_context",
        streamingToolActivities: [],
        streamingProposals: [],
        streamingClarifications: [],
        streamingImages: [],
        streamingFiles: [],
        privacyBlocked: null,
      });

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:sendSideQuestion",
        request: {
          requestId,
          selectedText: cleanTerm,
          parentAssistantText: parentContext,
          sourceNodeId,
          turns: [],
          question: userLabel,
          mode: "explain",
          scope,
          includeActivePaper,
          itemKey: context.itemKey,
          libraryID: context.libraryID,
          reasoningEffort: activeReasoningEffort,
        },
      });
    },
    [
      activeProvider,
      activeReasoningEffort,
      context.itemKey,
      context.libraryID,
      includeActivePaper,
      openSettingsWindow,
      scope,
      showTransientNotice,
      tr,
    ],
  );

  const handleBilingualAskInChat = useCallback(
    (selectedText: string, sourceParagraph: string, pageNumber: number) => {
      const clean = selectedText.trim();
      if (!clean) return;
      const snippetLabel = clean.length > 48 ? `${clean.slice(0, 48).trimEnd()}…` : clean;
      const newAttachment: AttachedContextItem = {
        id: createUuid(),
        kind: "selection",
        label: snippetLabel,
        detail: `[p.${pageNumber}] ${sourceParagraph.slice(0, 280)}`,
        text: clean,
        pageNumber,
        key: context.itemKey ?? undefined,
        estimatedTokens: estimateTokens(clean),
        removable: true,
      };
      setAttachedSelections((prev) => [...prev, newAttachment]);
      setSidebarMode("chat");
      window.setTimeout(() => composerFocusRef.current?.focus(), 60);
    },
    [context.itemKey],
  );

  const handleAskSideQuestion = useCallback(
    (question: string, override?: { providerId: string; model: string }) => {
      const cleanQ = question.trim();
      if (!cleanQ) return;
      if (!activeProvider && !override) {
        openSettingsWindow();
        showTransientNotice("err", tr("host.noActiveProviderError"));
        return;
      }
      setSideQuestionState((prev) => {
        if (!prev) return prev;
        if (prev.activeRequestId) {
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:cancelSideQuestion",
            requestId: prev.activeRequestId,
          });
        }
        const requestId = `side-${createUuid().slice(0, 12)}`;
        sideQuestionReqRef.current = requestId;

        // When retrying after a Privacy Guardrail block, reuse the last user turn instead of duplicating it
        const lastTurn = prev.turns[prev.turns.length - 1];
        const isRetryOfLast =
          Boolean(override && prev.privacyBlocked && lastTurn?.role === "user" && lastTurn.text === cleanQ);
        const historyTurns = (isRetryOfLast ? prev.turns.slice(0, -1) : prev.turns)
          .filter((t) => t.text.trim().length > 0 && !t.error)
          .map((t) => ({ role: t.role, text: t.text }));
        const requestMode: SideQuestionMode =
          isRetryOfLast && historyTurns.length === 0 && prev.mode === "explain"
            ? "explain"
            : "question";

        const nextTurns = isRetryOfLast
          ? prev.turns
          : [
              ...prev.turns,
              {
                id: createUuid(),
                role: "user" as const,
                text: cleanQ,
                createdAt: Date.now(),
              },
            ];

        postToHost({
          channel: BRIDGE_CHANNEL,
          type: "ui:sendSideQuestion",
          request: {
            requestId,
            selectedText: prev.selectedText,
            parentAssistantText: prev.parentAssistantText,
            sourceNodeId: prev.sourceNodeId,
            turns: historyTurns,
            question: cleanQ,
            mode: requestMode,
            scope,
            includeActivePaper,
            itemKey: context.itemKey,
            libraryID: context.libraryID,
            reasoningEffort: activeReasoningEffort,
            ...(override
              ? { overrideProviderId: override.providerId, overrideModel: override.model }
              : {}),
          },
        });

        return {
          ...prev,
          turns: nextTurns,
          activeRequestId: requestId,
          streamingText: "",
          streamingReasoning: "",
          isReasoningStreaming: false,
          streamingStatusPhase: "preparing_context",
          streamingToolActivities: [],
          streamingProposals: [],
          streamingClarifications: [],
          streamingImages: [],
          streamingFiles: [],
          privacyBlocked: null,
        };
      });
    },
    [
      activeProvider,
      activeReasoningEffort,
      context.itemKey,
      context.libraryID,
      includeActivePaper,
      openSettingsWindow,
      scope,
      showTransientNotice,
      tr,
    ],
  );

  const handleStopSideQuestion = useCallback(() => {
    const reqId = sideQuestionReqRef.current;
    if (reqId) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:cancelSideQuestion",
        requestId: reqId,
      });
      sideQuestionReqRef.current = null;
    }
    setSideQuestionState((prev) => {
      if (!prev) return prev;
      const partial = prev.streamingText.trim();
      const partialReasoning = prev.streamingReasoning.trim() || undefined;
      const finalizedTools = prev.streamingToolActivities.map((act) =>
        act.status === "running" ? { ...act, status: "error" as const } : act,
      );
      const hasAny =
        partial.length > 0 ||
        prev.streamingProposals.length > 0 ||
        prev.streamingImages.length > 0 ||
        prev.streamingFiles.length > 0 ||
        finalizedTools.length > 0;
      const nextTurns = hasAny
        ? [
            ...prev.turns,
            {
              id: createUuid(),
              role: "assistant" as const,
              text: partial,
              ...(partialReasoning ? { reasoning: partialReasoning } : {}),
              ...(finalizedTools.length > 0 ? { toolActivities: finalizedTools } : {}),
              ...(prev.streamingProposals.length > 0
                ? { proposals: prev.streamingProposals }
                : {}),
              ...(prev.streamingClarifications.length > 0
                ? { clarifications: prev.streamingClarifications }
                : {}),
              ...(prev.streamingImages.length > 0
                ? { ephemeralImages: prev.streamingImages }
                : {}),
              ...(prev.streamingFiles.length > 0
                ? { ephemeralFiles: prev.streamingFiles }
                : {}),
              createdAt: Date.now(),
            },
          ]
        : prev.turns;
      return {
        ...prev,
        turns: nextTurns,
        activeRequestId: null,
        streamingText: "",
        streamingReasoning: "",
        isReasoningStreaming: false,
        streamingStatusPhase: null,
        streamingToolActivities: [],
        streamingProposals: [],
        streamingClarifications: [],
        streamingImages: [],
        streamingFiles: [],
      };
    });
  }, []);

  const handleCloseSideQuestion = useCallback(() => {
    if (sideQuestionReqRef.current) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:cancelSideQuestion",
        requestId: sideQuestionReqRef.current,
      });
      sideQuestionReqRef.current = null;
    }
    setSideQuestionState(null);
  }, []);

  const handleSaveSideTurnToMemory = useCallback(
    (turn: SideQuestionExchangeTurn) => {
      if (!turn.text.trim()) return;
      const syntheticNode: ChatNode = {
        id: turn.id,
        parentId: null,
        childrenIds: [],
        activeChildIndex: 0,
        role: "assistant",
        parts: [{ type: "markdown", text: turn.text }],
        citations: turn.citations,
        createdAt: turn.createdAt,
        updatedAt: turn.createdAt,
      };
      const draft = buildMemoryDraftFromChatNode(syntheticNode, {
        itemKey: context.itemKey,
        libraryID: context.libraryID,
        title: context.title,
        authorsSummary: context.authorsSummary,
        year: context.year,
        collectionKeys: context.itemCollectionKeys,
      });
      handleSaveDraftsToProjectMemory([draft]);
    },
    [
      context.authorsSummary,
      context.itemCollectionKeys,
      context.itemKey,
      context.libraryID,
      context.title,
      context.year,
      handleSaveDraftsToProjectMemory,
    ],
  );

  const handleContinueSideQuestion = useCallback(
    (mode: SideQuestionContinueMode, pendingDraft?: string) => {
      if (!sideQuestionState) return;
      const curStore = storeRef.current;

      // Option B: Start a fresh new chat without previous chat context or side-question turns,
      // pre-attaching only the highlighted excerpt as a removable quote pill in the composer.
      if (mode === "new_clean") {
        stopStreaming();
        abortCompacting();
        setCompactError(null);
        const now = Date.now();
        const nextSession = createEmptySession(scope);
        const nextStore: PaperChatStore = {
          ...curStore,
          updatedAt: now,
          activeSessionId: nextSession.id,
          sessions: {
            ...curStore.sessions,
            [nextSession.id]: nextSession,
          },
        };
        storeRef.current = nextStore;
        setChatStore(nextStore);
        persistStore(nextStore, false);

        const quoteAttachment = buildAssistantQuoteAttachment({
          text: sideQuestionState.selectedText,
          sourceNodeId: sideQuestionState.sourceNodeId,
        });
        setAttachedSelections(quoteAttachment ? [quoteAttachment] : []);
        setAttachedMentions([]);
        setActiveSlashCommands([]);
        setDraftImages([]);
        setDraftFiles([]);
        if (pendingDraft && pendingDraft.trim()) {
          setComposerText(pendingDraft.trim(), { focusEnd: true });
        } else {
          setComposerText("");
        }

        handleCloseSideQuestion();
        setSidebarMode("chat");
        showTransientNotice("info", tr("sideQuestion.continuedNewCleanNotice"));
        window.setTimeout(() => composerFocusRef.current?.focus(), 40);
        return;
      }

      const promoted = buildPromotedSideTurnsForMainChat({
        selectedText: sideQuestionState.selectedText,
        sourceNodeId: sideQuestionState.sourceNodeId,
        turns: sideQuestionState.turns,
      });
      if (promoted.length === 0) return;

      // Option C: Start a new chat populated ONLY with the side-question window's chatting history
      if (mode === "new_side_only") {
        stopStreaming();
        abortCompacting();
        setCompactError(null);
        const baseNow = Date.now();
        let nextSession = createEmptySession(scope);
        nextSession = {
          ...nextSession,
          title: buildSideQuestionSessionTitle({
            selectedText: sideQuestionState.selectedText,
            turns: sideQuestionState.turns,
          }),
          titleUpdatedAt: baseNow,
        };

        let parentId: string | null = null;
        promoted.forEach((turn, idx) => {
          const appended = appendNode(nextSession, {
            parentId,
            role: turn.role,
            text: turn.text,
            attachedQuotes: turn.attachedQuotes,
            citations: turn.citations,
            reasoning: turn.reasoning,
            reasoningEffort: turn.reasoningEffort,
            reasoningDurationMs: turn.reasoningDurationMs,
            toolActivities: turn.toolActivities,
            proposals: turn.proposals,
            clarifications: turn.clarifications,
            ephemeralImages: turn.ephemeralImages,
            ephemeralFiles: turn.ephemeralFiles,
            model: turn.model,
            usage: turn.usage,
            now: baseNow + idx,
          });
          nextSession = appended.session;
          parentId = appended.node.id;
        });

        const nextStore: PaperChatStore = {
          ...curStore,
          updatedAt: baseNow + promoted.length,
          activeSessionId: nextSession.id,
          sessions: {
            ...curStore.sessions,
            [nextSession.id]: nextSession,
          },
        };
        storeRef.current = nextStore;
        setChatStore(nextStore);
        persistStore(nextStore, false);

        setAttachedSelections([]);
        setAttachedMentions([]);
        setActiveSlashCommands([]);
        setDraftImages([]);
        setDraftFiles([]);
        if (pendingDraft && pendingDraft.trim()) {
          setComposerText(pendingDraft.trim(), { focusEnd: true });
        }

        handleCloseSideQuestion();
        setSidebarMode("chat");
        showTransientNotice("info", tr("sideQuestion.continuedNewSideOnlyNotice"));
        window.setTimeout(() => {
          scrollToBottomImmediate();
          composerFocusRef.current?.focus();
        }, 40);
        return;
      }

      // Option A: Continue in the current chat (append side-question turns to the active branch)
      const targetSess =
        (curStore.activeSessionId ? curStore.sessions[curStore.activeSessionId] : null) ??
        Object.values(curStore.sessions)[0];
      if (!targetSess) return;

      const activeBranch = getActivePath(targetSess);
      let parentId: string | null = activeBranch[activeBranch.length - 1]?.id ?? null;
      let updatedSess = targetSess;
      const baseNow = Date.now();
      promoted.forEach((turn, idx) => {
        const appended = appendNode(updatedSess, {
          parentId,
          role: turn.role,
          text: turn.text,
          attachedQuotes: turn.attachedQuotes,
          citations: turn.citations,
          reasoning: turn.reasoning,
          reasoningEffort: turn.reasoningEffort,
          reasoningDurationMs: turn.reasoningDurationMs,
          toolActivities: turn.toolActivities,
          proposals: turn.proposals,
          clarifications: turn.clarifications,
          ephemeralImages: turn.ephemeralImages,
          ephemeralFiles: turn.ephemeralFiles,
          model: turn.model,
          usage: turn.usage,
          now: baseNow + idx,
        });
        updatedSess = appended.session;
        parentId = appended.node.id;
      });

      const nextStore: PaperChatStore = {
        ...curStore,
        updatedAt: baseNow + promoted.length,
        activeSessionId: updatedSess.id,
        sessions: {
          ...curStore.sessions,
          [updatedSess.id]: updatedSess,
        },
      };
      storeRef.current = nextStore;
      setChatStore(nextStore);
      persistStore(nextStore, false);
      if (pendingDraft && pendingDraft.trim()) {
        setComposerText(pendingDraft.trim(), { focusEnd: true });
      }
      handleCloseSideQuestion();
      setSidebarMode("chat");
      showTransientNotice("info", tr("sideQuestion.promotedNotice"));
      window.setTimeout(() => {
        scrollToBottomImmediate();
        composerFocusRef.current?.focus();
      }, 40);
    },
    [
      abortCompacting,
      handleCloseSideQuestion,
      persistStore,
      scope,
      scrollToBottomImmediate,
      setComposerText,
      showTransientNotice,
      sideQuestionState,
      stopStreaming,
      tr,
    ],
  );

  // ── Epic 23: Quick Command Palette (⌘K / Ctrl+K) items & dispatcher (FR-23.1) ──
  const commandPaletteItems: CommandPaletteItem[] = useMemo(() => {
    const list: CommandPaletteItem[] = [];

    // 1. Standalone actions & tools
    list.push(
      {
        id: "act:new-chat",
        category: "actions",
        title: tr("sidebar.newChat"),
        subtitle: tr("cmdPalette.actNewChatSub"),
        keywords: ["new", "session", "clear", "reset", "thread"],
        payload: { kind: "new_chat" },
      },
      {
        id: "act:citation-graph",
        category: "actions",
        title: tr("sidebar.citationGraph"),
        subtitle: tr("cmdPalette.actCitationGraphSub"),
        keywords: ["graph", "citation", "network", "references", "cited"],
        payload: { kind: "open_citation_graph" },
      },
      {
        id: "act:contradiction-radar",
        category: "actions",
        title: tr("radar.commandLabel"),
        subtitle: tr("cmdPalette.actRadarSub"),
        keywords: ["contradiction", "consensus", "radar", "conflict", "compare"],
        payload: { kind: "open_contradiction_radar" },
      },
      {
        id: "act:extraction-matrix",
        category: "actions",
        title: tr("sidebar.extractionMatrix"),
        subtitle: tr("cmdPalette.actMatrixSub"),
        keywords: ["matrix", "table", "extract", "csv", "compare"],
        payload: { kind: "open_extraction_matrix" },
      },
      {
        id: "act:highlights-outline",
        category: "actions",
        title: tr("cmdPalette.actHighlightsOutline"),
        subtitle: tr("cmdPalette.actHighlightsOutlineSub"),
        badge: "/highlights-outline",
        keywords: ["highlights", "annotations", "outline", "notes", "zotero"],
        payload: { kind: "open_highlights_outline" },
      },
      {
        id: "act:xray-lens",
        category: "actions",
        title: tr("xray.commandLabel"),
        subtitle: tr("xray.cmdPaletteSub"),
        badge: "/xray",
        keywords: ["xray", "x-ray", "equation", "figure", "formula", "symbol", "lens", "math"],
        payload: { kind: "run_xray_lens" },
      },
      {
        id: "act:slides-studio",
        category: "actions",
        title: tr("slides.commandLabel"),
        subtitle: tr("slides.cmdPaletteSub"),
        keywords: ["slides", "pptx", "powerpoint", "beamer", "marp", "presentation", "deck", "talk", "journal club"],
        payload: { kind: "open_slides_studio" },
      },
      {
        id: "act:benchmark-explorer",
        category: "actions",
        title: tr("benchmark.commandLabel"),
        subtitle: tr("benchmark.cmdPaletteSub"),
        badge: "/benchmark",
        keywords: ["benchmark", "sota", "pareto", "frontier", "plot", "chart", "scatter", "accuracy", "flops", "latency", "matplotlib", "pgfplots"],
        payload: { kind: "open_benchmark_explorer" },
      },
      {
        id: "act:field-pulse",
        category: "actions",
        title: tr("fieldPulse.commandLabel"),
        subtitle: tr("fieldPulse.cmdPaletteSub"),
        badge: "/pulse",
        keywords: ["pulse", "field pulse", "radar", "weekly", "digest", "new papers", "recommendations", "arxiv", "openalex", "personalized", "alerts"],
        payload: { kind: "open_field_pulse" },
      },
      {
        id: "act:research-canvas",
        category: "actions",
        title: tr("canvas.commandLabel"),
        subtitle: tr("canvas.cmdPaletteSub"),
        badge: "/canvas",
        keywords: ["canvas", "whiteboard", "spatial", "board", "obsidian", "cluster", "mindmap", "map", "synthesize", "sticky", "frame"],
        payload: { kind: "open_research_canvas" },
      },
      {
        id: "act:paper-diff",
        category: "actions",
        title: tr("paperDiff.commandLabel"),
        subtitle: tr("paperDiff.cmdPaletteSub"),
        badge: "/diff",
        keywords: ["diff", "compare", "delta", "versus", "vs", "what's new", "changes", "baseline", "equation", "ablation"],
        payload: { kind: "run_paper_diff" },
      },
      {
        id: "act:research-gaps",
        category: "actions",
        title: tr("researchGaps.commandLabel"),
        subtitle: tr("researchGaps.cmdPaletteSub"),
        badge: "/research-gaps",
        keywords: ["gap", "gaps", "novelty", "limitations", "future work", "open problem", "hypothesis", "grant", "proposal", "solved"],
        payload: { kind: "run_research_gaps" },
      },
      {
        id: "act:upgrade-preprints",
        category: "actions",
        title: tr("hygiene.preprintCommandLabel"),
        subtitle: tr("hygiene.preprintCmdPaletteSub"),
        badge: "/upgrade-preprints",
        keywords: ["preprint", "arxiv", "biorxiv", "medrxiv", "ssrn", "venue", "upgrade", "doi", "published", "duplicate", "hygiene"],
        payload: { kind: "run_upgrade_preprints" },
      },
      {
        id: "act:reading-queue",
        category: "actions",
        title: tr("hygiene.queueCommandLabel"),
        subtitle: tr("hygiene.queueCmdPaletteSub"),
        badge: "/reading-queue",
        keywords: ["reading", "queue", "unread", "next", "prioritize", "skim", "centroid", "rank", "to read"],
        payload: { kind: "run_reading_queue" },
      },
      {
        id: "act:guided-read",
        category: "actions",
        title: tr("guidedRead.commandLabel"),
        subtitle: tr("guidedRead.cmdPaletteSub"),
        badge: "/guide-read",
        keywords: ["guide", "guided", "skim", "roadmap", "highlight", "sections", "must read", "persona", "tldr"],
        payload: { kind: "run_guided_read" },
      },
      {
        id: "act:reading-path",
        category: "actions",
        title: tr("readingPath.commandLabel"),
        subtitle: tr("readingPath.cmdPaletteSub"),
        badge: "/reading-path",
        keywords: ["reading", "path", "prerequisite", "foundation", "precursor", "ladder", "learn", "order", "curriculum"],
        payload: { kind: "run_reading_path" },
      },
      {
        id: "act:controlled-auto-tag",
        category: "actions",
        title: tr("tagTaxonomy.cmdPaletteTagTitle"),
        subtitle: tr("tagTaxonomy.cmdPaletteTagSub"),
        badge: "/controlled-tag",
        keywords: ["tag", "tags", "taxonomy", "controlled", "auto-tag", "facet", "synonym", "vocabulary", "标签", "词表", "タグ", "태그"],
        payload: { kind: "run_controlled_auto_tag" },
      },
      {
        id: "act:attach-clipboard",
        category: "actions",
        title: tr("clipboard.cmdPaletteTitle"),
        subtitle: tr("clipboard.cmdPaletteSub"),
        badge: "@clipboard",
        keywords: ["clipboard", "paste", "clip", "image", "text", "剪贴板", "剪貼簿", "クリップボード", "클립보드"],
        payload: { kind: "attach_clipboard" },
      },
      {
        id: "set:tag-taxonomy",
        category: "settings",
        title: tr("tagTaxonomy.cmdPaletteManagerTitle"),
        subtitle: tr("tagTaxonomy.cmdPaletteManagerSub"),
        keywords: ["tag", "taxonomy", "hygiene", "harvest", "synonym", "merge", "clean", "controlled", "yaml", "json", "标签", "词表", "治理", "タグ", "태그"],
        payload: { kind: "open_settings", tab: "general", anchorId: "general-tag-taxonomy" },
      },
      {
        id: "act:collection-memory",
        category: "actions",
        title: tr("memory.hubTitle"),
        subtitle: tr("memory.hubSubtitle"),
        keywords: ["memory", "knowledge", "hub", "project", "collection", "findings", "glossary", "hypotheses", "记忆", "知识库", "記憶", "知識庫", "メモリ", "메모리"],
        payload: { kind: "open_collection_memory" },
      },
      {
        id: "act:diagnostics-report",
        category: "actions",
        title: tr("diagnostics.cmdPaletteTitle"),
        subtitle: tr("diagnostics.cmdPaletteSub"),
        keywords: [
          "diagnostics",
          "report",
          "/report",
          "status",
          "config",
          "troubleshoot",
          "debug",
          "cache",
          "better notes",
          "诊断",
          "报告",
          "診斷",
          "診断",
          "진단",
        ],
        payload: { kind: "open_diagnostics_report" },
      },
      {
        id: "act:math-audit",
        category: "actions",
        title: tr("mathAudit.commandLabel"),
        subtitle: tr("mathAudit.cmdPaletteSub"),
        badge: "/audit-numbers",
        keywords: ["audit", "math", "table", "numbers", "arithmetic", "discrepancy", "average", "percentage", "split", "verify"],
        payload: { kind: "run_math_audit" },
      },
      {
        id: "act:toy-repro",
        category: "actions",
        title: tr("toyRepro.commandLabel"),
        subtitle: tr("toyRepro.cmdPaletteSub"),
        badge: "/toy-repro",
        keywords: ["toy", "repro", "reproduce", "jupyter", "ipynb", "notebook", "python", "sandbox", "algorithm", "equation", "lab"],
        payload: { kind: "run_toy_repro" },
      },
      {
        id: "act:code-bridge",
        category: "actions",
        title: tr("codeBridge.commandLabel"),
        subtitle: tr("codeBridge.cmdPaletteSub"),
        badge: "/code-bridge",
        active: codeRepoOpen,
        keywords: ["code", "bridge", "github", "gitlab", "huggingface", "codeberg", "bitbucket", "repo", "repository", "equation", "hyperparameter", "config", "yaml", "source"],
        payload: { kind: "run_code_bridge" },
      },
      {
        id: "act:deep-research",
        category: "actions",
        title: tr("deepResearch.commandLabel"),
        subtitle: tr("deepResearch.cmdPaletteSub"),
        badge: "/deep-research",
        keywords: ["deep", "research", "survey", "literature", "review", "grant", "comparison", "autonomous", "hybrid", "openalex", "arxiv", "evidence", "ledger"],
        payload: { kind: "open_deep_research" },
      },
      {
        id: "act:bilingual-read",
        category: "actions",
        title: tr("bilingual.commandLabel"),
        subtitle: tr("bilingual.cmdPaletteSub"),
        badge: "/bilingual-read",
        active: bilingualOpen,
        keywords: [
          "bilingual",
          "translate",
          "translation",
          "pdf",
          "parallel",
          "side by side",
          "google translate",
          "bing",
          "deepl",
          "libretranslate",
          "双语",
          "翻译",
          "翻訳",
          "번역",
        ],
        payload: { kind: "toggle_bilingual_reader" },
      },
    );

    if (context.itemKey) {
      list.push({
        id: "act:vision-ocr",
        category: "actions",
        title: tr("cmdPalette.actVisionOcr"),
        subtitle: context.title || tr("cmdPalette.actVisionOcrSub"),
        keywords: ["ocr", "vision", "scanned", "pdf", "text"],
        payload: { kind: "open_vision_ocr" },
      });
    }

    if (chatOutlineItems.length > 0) {
      list.push({
        id: "act:chat-outline",
        category: "actions",
        title: tr("outline.title"),
        subtitle: tr("outline.summarySub", {
          turns: chatOutlineItems.filter((i) => i.role === "user").length,
          pinned: pinnedOutlineItems.length,
        }),
        keywords: ["outline", "pinned", "starred", "findings", "jump", "turns"],
        payload: { kind: "open_outline" },
      });
    }

    list.push(
      {
        id: "act:all-history",
        category: "actions",
        title: tr("sidebar.allHistoryBtn"),
        subtitle: tr("cmdPalette.actAllHistorySub"),
        keywords: ["history", "search", "sessions", "chats", "archive"],
        payload: { kind: "open_all_history" },
      },
      {
        id: "act:settings",
        category: "actions",
        title: tr("sidebar.openSettings"),
        subtitle: tr("cmdPalette.actSettingsSub"),
        keywords: ["settings", "preferences", "config"],
        payload: { kind: "open_settings" },
      },
    );

    // 2. Research Skills, custom SKILL.md commands & External MCP servers (studio tools live in Actions above)
    for (const cmd of filterSlashPickerCommands(localizedSlashCommands)) {
      list.push({
        id: `skill:${cmd.id}`,
        category: "skills",
        title: `${cmd.trigger} — ${cmd.label}`,
        subtitle: cmd.description,
        badge: cmd.badge,
        keywords: [cmd.trigger, cmd.label, cmd.description, cmd.badge],
        payload: { kind: "run_skill", command: cmd },
      });
    }

    // 3. Configured Models
    const visibleProviders = chatProviders.length > 0 ? chatProviders : providers;
    for (const p of visibleProviders) {
      const models = resolveSelectorModelsForProfile(p, modelsByProvider[p.id]);
      const modelSet = models.length > 0 ? models : [p.model];
      for (const modelId of modelSet) {
        const isCurrent = p.id === activeProvider?.id && p.model === modelId;
        const badgeKey = inferPinnedModelBadge(
          {
            category: p.category,
            apiStyle: p.apiStyle,
            baseUrl: p.baseUrl,
            reasoningEffortsOverride: p.reasoningEffortsOverride,
            capabilitiesOverride: p.capabilitiesOverride,
          },
          modelId,
        );
        list.push({
          id: `model:${p.id}::${modelId}`,
          category: "models",
          title: modelId,
          subtitle: p.name,
          badge: getPinnedBadgeLabel(badgeKey) ?? undefined,
          active: isCurrent,
          keywords: [p.name, modelId, p.category, badgeKey ?? ""],
          payload: { kind: "switch_model", providerId: p.id, model: modelId },
        });
      }
    }

    // 4. Reasoning Effort levels
    if (activeProvider && supportedEfforts.length > 0) {
      for (const eff of supportedEfforts) {
        list.push({
          id: `effort:${eff}`,
          category: "effort",
          title: `${tr("composer.reasoningEffort")}: ${getReasoningEffortLabel(eff, resolvedLocale)}`,
          subtitle: getReasoningEffortHint(eff, resolvedLocale),
          active: eff === activeReasoningEffort,
          keywords: ["reasoning", "effort", "thinking", eff],
          payload: { kind: "set_effort", effort: eff },
        });
      }
    }

    // 5. Recent Sessions
    for (const sess of sortedSessions.slice(0, 12)) {
      list.push({
        id: `sess:${sess.id}`,
        category: "sessions",
        title: sess.title || tr("sidebar.newChatUntitled"),
        subtitle: sess.pinned ? tr("sidebar.pinnedSessionBadge") : undefined,
        active: sess.id === activeSession?.id,
        keywords: ["session", "chat", "history", sess.title],
        payload: { kind: "switch_session", sessionId: sess.id },
      });
    }

    // 6. Settings Sections
    const settingsTabs: Array<{ tab: SettingsTabId; titleKey: string; subKey: string; kw: string[] }> =
      [
        { tab: "general", titleKey: "settings.nav.general", subKey: "settings.nav.generalSub", kw: ["general", "language", "font", "shortcut", "privacy", "backup"] },
        { tab: "providers", titleKey: "settings.nav.providers", subKey: "settings.nav.providersSub", kw: ["providers", "api", "key", "openai", "claude", "gemini", "ollama"] },
        { tab: "routing", titleKey: "settings.nav.routing", subKey: "settings.nav.routingSub", kw: ["routing", "fast", "vision", "embedding", "models"] },
        { tab: "index", titleKey: "settings.nav.index", subKey: "settings.nav.indexSub", kw: ["semantic", "index", "embeddings", "vectors"] },
        { tab: "mcp", titleKey: "settings.nav.mcp", subKey: "settings.nav.mcpSub", kw: ["mcp", "web", "oauth", "notion", "handoff"] },
        { tab: "skills", titleKey: "settings.nav.skills", subKey: "settings.nav.skillsSub", kw: ["skills", "slash", "prompts", "actions"] },
        { tab: "usage", titleKey: "settings.nav.usage", subKey: "settings.nav.usageSub", kw: ["usage", "spend", "cost", "budget", "tokens"] },
        { tab: "feedback", titleKey: "settings.nav.feedback", subKey: "settings.nav.feedbackSub", kw: ["feedback", "updates", "version", "bug"] },
      ];
    for (const st of settingsTabs) {
      list.push({
        id: `settings:${st.tab}`,
        category: "settings",
        title: `${tr("sidebar.openSettings")} › ${tr(st.titleKey as never)}`,
        subtitle: tr(st.subKey as never),
        keywords: ["settings", ...st.kw],
        payload: { kind: "open_settings", tab: st.tab },
      });
    }

    return list;
  }, [
    activeProvider,
    activeReasoningEffort,
    activeSession?.id,
    bilingualOpen,
    codeRepoOpen,
    chatOutlineItems,
    chatProviders,
    context.itemKey,
    context.title,
    localizedSlashCommands,
    getPinnedBadgeLabel,
    modelsByProvider,
    pinnedOutlineItems.length,
    providers,
    resolvedLocale,
    sortedSessions,
    supportedEfforts,
    tr,
  ]);

  const handleSelectCommandPaletteItem = useCallback(
    (item: CommandPaletteItem) => {
      const p = item.payload;
      switch (p.kind) {
        case "new_chat":
          handleNewSession();
          return;
        case "open_citation_graph":
          openCitationGraphWindow();
          return;
        case "open_contradiction_radar":
          startContradictionRadarTurn({
            itemKeys: context.itemKey ? [context.itemKey] : undefined,
            collectionKey: !context.itemKey ? context.collectionKey ?? undefined : undefined,
            libraryID: context.libraryID ?? undefined,
            sourceLabel: context.title || context.collectionName || undefined,
          });
          return;
        case "open_extraction_matrix":
          openExtractionWindow();
          return;
        case "open_slides_studio":
          openSlidesStudioWindow();
          return;
        case "open_benchmark_explorer":
          openBenchmarkExplorerWindow();
          return;
        case "open_field_pulse":
          openFieldPulseWindow();
          return;
        case "open_research_canvas":
          openCanvasWindow();
          return;
        case "run_research_gaps": {
          setSidebarMode("chat");
          const mentionedItemKeys = attachedMentions
            .filter((m) => m.kind === "item" && m.key)
            .map((m) => m.key);
          const resolvedItemKeys =
            mentionedItemKeys.length === 1 &&
            context.itemKey &&
            !mentionedItemKeys.includes(context.itemKey)
              ? [context.itemKey, ...mentionedItemKeys]
              : mentionedItemKeys;
          const mentionedCol = attachedMentions.find((m) => m.kind === "collection" && m.key);
          startResearchGapsTurn({
            itemKeys: resolvedItemKeys.length > 0 ? resolvedItemKeys : undefined,
            collectionKey: mentionedCol?.key,
            libraryID: mentionedCol?.libraryID ?? context.libraryID ?? undefined,
            sourceLabel: mentionedCol?.label,
            attachedMentionsOverride: attachedMentions,
          });
          return;
        }
        case "run_upgrade_preprints": {
          setSidebarMode("chat");
          const mentionedItemKeys = attachedMentions
            .filter((m) => m.kind === "item" && m.key)
            .map((m) => m.key);
          const mentionedCol = attachedMentions.find((m) => m.kind === "collection" && m.key);
          startPreprintUpgradeTurn({
            itemKeys: mentionedItemKeys.length > 0 ? mentionedItemKeys : undefined,
            collectionKey: mentionedCol?.key,
            libraryID: mentionedCol?.libraryID ?? context.libraryID ?? undefined,
            sourceLabel: mentionedCol?.label,
            attachedMentionsOverride: attachedMentions,
          });
          return;
        }
        case "run_reading_queue": {
          setSidebarMode("chat");
          const mentionedItemKeys = attachedMentions
            .filter((m) => m.kind === "item" && m.key)
            .map((m) => m.key);
          const mentionedCol = attachedMentions.find((m) => m.kind === "collection" && m.key);
          startReadingQueueTurn({
            itemKeys: mentionedItemKeys.length > 0 ? mentionedItemKeys : undefined,
            collectionKey: mentionedCol?.key,
            libraryID: mentionedCol?.libraryID ?? context.libraryID ?? undefined,
            sourceLabel: mentionedCol?.label,
            attachedMentionsOverride: attachedMentions,
          });
          return;
        }
        case "run_guided_read": {
          const mentionedItem = attachedMentions.find((m) => m.kind === "item" && m.key);
          startGuidedReadTurn({
            itemKey: mentionedItem?.key ?? context.itemKey ?? undefined,
            libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
            paperTitle: mentionedItem?.label ?? context.title ?? undefined,
          });
          return;
        }
        case "run_reading_path": {
          const mentionedItem = attachedMentions.find((m) => m.kind === "item" && m.key);
          startReadingPathTurn({
            itemKey: mentionedItem?.key ?? context.itemKey ?? undefined,
            libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
            paperTitle: mentionedItem?.label ?? context.title ?? undefined,
          });
          return;
        }
        case "run_controlled_auto_tag": {
          const mentionedKeys = attachedMentions
            .filter((m) => m.kind === "item" && m.key)
            .map((m) => m.key);
          startControlledAutoTagTurn({
            itemKeys: mentionedKeys.length > 0 ? mentionedKeys : undefined,
            libraryID:
              attachedMentions.find((m) => m.kind === "item" && m.libraryID)?.libraryID ??
              context.libraryID ??
              undefined,
            attachedMentionsOverride: attachedMentions,
          });
          return;
        }
        case "attach_clipboard": {
          handleAttachClipboard();
          return;
        }
        case "open_collection_memory": {
          handleOpenCollectionMemory();
          return;
        }
        case "open_diagnostics_report": {
          setDiagnosticsLoading(true);
          setShowDiagnosticsModal(true);
          postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getDiagnosticsReport" });
          return;
        }
        case "run_paper_diff": {
          setSidebarMode("chat");
          const mentionedItems = attachedMentions.filter((m) => m.kind === "item" && m.key);
          if (mentionedItems.length >= 2) {
            startPaperDiffTurn({
              baseItemKey: mentionedItems[0]!.key,
              targetItemKey: mentionedItems[1]!.key,
              baseLibraryID: mentionedItems[0]!.libraryID,
              targetLibraryID: mentionedItems[1]!.libraryID,
              attachedMentionsOverride: attachedMentions,
            });
          } else if (
            mentionedItems.length === 1 &&
            context.itemKey &&
            mentionedItems[0]!.key !== context.itemKey
          ) {
            startPaperDiffTurn({
              baseItemKey: context.itemKey,
              targetItemKey: mentionedItems[0]!.key,
              baseLibraryID: context.libraryID ?? undefined,
              targetLibraryID: mentionedItems[0]!.libraryID ?? context.libraryID ?? undefined,
              autoOrderByYear: true,
              attachedMentionsOverride: attachedMentions,
            });
          } else {
            composerFocusRef.current?.setMarkdown("/diff ", { focusEnd: true });
            showTransientNotice("info", tr("paperDiff.needTwoPapersHint"));
          }
          return;
        }
        case "run_math_audit":
          startMathAuditTurn({
            itemKey: context.itemKey ?? undefined,
            libraryID: context.libraryID ?? undefined,
          });
          return;
        case "run_toy_repro":
          startToyReproTurn({
            itemKey: context.itemKey ?? undefined,
            libraryID: context.libraryID ?? undefined,
          });
          return;
        case "run_code_bridge":
          toggleCodeRepoPanel(context.detectedCodeRepo?.url);
          return;
        case "open_deep_research":
          openDeepResearchLauncher();
          return;
        case "toggle_bilingual_reader":
          toggleBilingualReader();
          return;
        case "open_highlights_outline":
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:launchHighlightsOutline",
            itemKeys: context.itemKey ? [context.itemKey] : undefined,
            collectionKey: !context.itemKey ? context.collectionKey ?? undefined : undefined,
            libraryID: context.libraryID ?? undefined,
            sourceLabel: context.title || context.collectionName || undefined,
          });
          return;
        case "run_xray_lens": {
          setSidebarMode("chat");
          const firstImg = draftImages[0];
          const firstSel = attachedSelections[0];
          if (firstImg) {
            handleXRayDraftImage(firstImg);
          } else if (firstSel?.text) {
            setAttachedSelections((prev) => prev.filter((s) => s.id !== firstSel.id));
            startXRayLensTurn({
              selectedText: firstSel.text,
              sourcePageNumber: firstSel.pageNumber ?? context.currentPage ?? undefined,
              itemKey: firstSel.key ?? context.itemKey ?? undefined,
              kindHint: "equation",
            });
          } else {
            composerFocusRef.current?.setMarkdown("/xray ", { focusEnd: true });
          }
          return;
        }
        case "open_vision_ocr":
          if (context.itemKey) {
            postToHost({
              channel: BRIDGE_CHANNEL,
              type: "ui:startVisionOcr",
              itemKey: context.itemKey,
              forceRerun: false,
            });
          }
          return;
        case "open_outline":
          setSidebarMode("chat");
          setOutlineTab(pinnedOutlineItems.length > 0 ? "pinned" : "all");
          setShowOutlinePopover(true);
          return;
        case "open_all_history":
          openHistoryWindow();
          return;
        case "open_settings":
          openSettingsWindow(
            p.tab || p.anchorId ? { initialTab: p.tab, anchorId: p.anchorId } : undefined,
          );
          return;
        case "run_skill":
          if (p.command.skillId === "builtin-highlights-outline") {
            postToHost({
              channel: BRIDGE_CHANNEL,
              type: "ui:launchHighlightsOutline",
              itemKeys: context.itemKey ? [context.itemKey] : undefined,
              collectionKey: !context.itemKey ? context.collectionKey ?? undefined : undefined,
              libraryID: context.libraryID ?? undefined,
              sourceLabel: context.title || context.collectionName || undefined,
            });
            return;
          }
          setSidebarMode("chat");
          handleSelectSlashCommand(p.command);
          setTimeout(() => composerFocusRef.current?.focus(), 40);
          return;
        case "switch_model":
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:setProviderModel",
            profileId: p.providerId,
            model: p.model,
          });
          return;
        case "set_effort":
          if (activeProvider) {
            setSelectedEffortByProvider((prev) => ({
              ...prev,
              [activeProvider.id]: p.effort,
            }));
            postToHost({
              channel: BRIDGE_CHANNEL,
              type: "ui:setReasoningEffort",
              profileId: activeProvider.id,
              effort: p.effort,
            });
          }
          return;
        case "switch_session":
          handleSelectSession(p.sessionId);
          return;
      }
    },
    [
      activeProvider,
      handleAttachClipboard,
      handleOpenCollectionMemory,
      context.collectionKey,
      context.collectionName,
      context.itemKey,
      context.libraryID,
      context.title,
      handleNewSession,
      handleSelectSession,
      handleSelectSlashCommand,
      openCitationGraphWindow,
      openExtractionWindow,
      openHistoryWindow,
      openSettingsWindow,
      openSlidesStudioWindow,
      openBenchmarkExplorerWindow,
      openFieldPulseWindow,
      openCanvasWindow,
      startPaperDiffTurn,
      startResearchGapsTurn,
      attachedMentions,
      showTransientNotice,
      tr,
      startMathAuditTurn,
      startToyReproTurn,
      pinnedOutlineItems.length,
      startContradictionRadarTurn,
      attachedSelections,
      context.currentPage,
      draftImages,
      handleXRayDraftImage,
      startXRayLensTurn,
      toggleBilingualReader,
      toggleCodeRepoPanel,
      context.detectedCodeRepo?.url,
      startControlledAutoTagTurn,
    ],
  );

  return (
    <I18nProvider locale={resolvedLocale}>
    <div class="prism-app">
      <header class="prism-topbar">
        <div class="prism-topbar-left" data-tour-id="brand">
          <span class="prism-brand-mark">
            <PrismIcon size={16} />
          </span>
          <div class="prism-brand-meta">
            <span class="prism-brand-name">{PLUGIN_NAME}</span>
            <span class="prism-thread-subtitle" title={activeSession?.title}>
              {activeSession?.title ?? tr("sidebar.newChatUntitled")}
            </span>
          </div>
        </div>

        <div class="prism-topbar-actions">
          <button
            type="button"
            class="prism-icon-btn"
            title={tr("sidebar.newChat")}
            aria-label={tr("sidebar.newChat")}
            onClick={() => {
              setShowStudiosMenu(false);
              setShowExportMenu(false);
              setShowOutlinePopover(false);
              handleNewSession();
            }}
          >
            <PlusIcon size={15} />
          </button>

          {/* Unified Research Studios & Quick Tools Launcher (replaces 6 cramped toolbar icons) */}
          <div
            ref={studiosWrapRef}
            class="prism-export-wrap prism-tour-btn-group"
            data-tour-id="toolbar-tools"
          >
            <button
              type="button"
              class={`prism-topbar-pill-btn prism-toolbar-pulse-btn ${showStudiosMenu || showAnnotations ? "is-active" : ""}`}
              title={tr("sidebar.studiosTooltip")}
              aria-label={tr("sidebar.studiosTooltip")}
              aria-expanded={showStudiosMenu}
              aria-haspopup="menu"
              onClick={() => {
                setShowHistory(false);
                setShowChatSearch(false);
                setShowExportMenu(false);
                setShowWebAiMenu(false);
                setShowOutlinePopover(false);
                setShowStudiosMenu((v) => !v);
              }}
            >
              <StudiosGridIcon size={13} />
              <span class="prism-topbar-pill-label">{tr("sidebar.studiosBtn")}</span>
              <ChevronDownIcon size={10} class="prism-topbar-pill-caret" />
              {(ecosystemState?.fieldPulse?.unreadCount ?? 0) > 0 && (
                <span class="prism-toolbar-pulse-badge" aria-hidden="true" />
              )}
            </button>
            {showStudiosMenu && (
              <div
                class="prism-export-popover prism-studios-popover"
                role="menu"
                aria-label={tr("sidebar.studiosTooltip")}
              >
                <div class="prism-menu-section-head">{tr("sidebar.studiosSection")}</div>
                <button
                  type="button"
                  class="prism-studio-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setShowStudiosMenu(false);
                    openFieldPulseWindow();
                  }}
                >
                  <span class="prism-studio-menu-icon is-pulse">
                    <FieldPulseIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("fieldPulse.title")}</span>
                      {(ecosystemState?.fieldPulse?.unreadCount ?? 0) > 0 && (
                        <span class="prism-studio-menu-badge is-new">
                          {tr("fieldPulse.newBadge", {
                            count: ecosystemState!.fieldPulse!.unreadCount,
                          })}
                        </span>
                      )}
                    </span>
                    <span class="prism-studio-menu-desc">{tr("sidebar.studioPulseDesc")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  class="prism-studio-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setShowStudiosMenu(false);
                    openCitationGraphWindow();
                  }}
                >
                  <span class="prism-studio-menu-icon is-graph">
                    <NetworkIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("sidebar.citationGraph")}</span>
                    </span>
                    <span class="prism-studio-menu-desc">{tr("sidebar.studioGraphDesc")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  class="prism-studio-menu-item"
                  role="menuitem"
                  onClick={() => openDeepResearchLauncher()}
                >
                  <span class="prism-studio-menu-icon is-deep-research">
                    <DeepResearchIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("deepResearch.commandLabel")}</span>
                    </span>
                    <span class="prism-studio-menu-desc">{tr("sidebar.studioDeepResearchDesc")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  class={`prism-studio-menu-item ${bilingualOpen ? "is-active" : ""}`}
                  role="menuitem"
                  onClick={() => toggleBilingualReader()}
                >
                  <span class="prism-studio-menu-icon is-bilingual">
                    <LanguagesIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("bilingual.commandLabel")}</span>
                    </span>
                    <span class="prism-studio-menu-desc">{tr("sidebar.studioBilingualDesc")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  class="prism-studio-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setShowStudiosMenu(false);
                    const mentionedItem = attachedMentions.find(
                      (m) => m.kind === "item" && m.key,
                    );
                    startReadingPathTurn({
                      itemKey: mentionedItem?.key ?? context.itemKey ?? undefined,
                      libraryID: mentionedItem?.libraryID ?? context.libraryID ?? undefined,
                      paperTitle: mentionedItem?.label ?? context.title ?? undefined,
                    });
                  }}
                >
                  <span class="prism-studio-menu-icon is-reading-path">
                    <RouteIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("readingPath.cardTitle")}</span>
                    </span>
                    <span class="prism-studio-menu-desc">
                      {tr("sidebar.studioReadingPathDesc")}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  class="prism-studio-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setShowStudiosMenu(false);
                    openCanvasWindow();
                  }}
                >
                  <span class="prism-studio-menu-icon is-canvas">
                    <CanvasIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("canvas.title")}</span>
                    </span>
                    <span class="prism-studio-menu-desc">{tr("sidebar.studioCanvasDesc")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  class="prism-studio-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setShowStudiosMenu(false);
                    openExtractionWindow();
                  }}
                >
                  <span class="prism-studio-menu-icon is-matrix">
                    <TableIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("sidebar.extractionMatrix")}</span>
                    </span>
                    <span class="prism-studio-menu-desc">{tr("sidebar.studioMatrixDesc")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  class="prism-studio-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setShowStudiosMenu(false);
                    openBenchmarkExplorerWindow();
                  }}
                >
                  <span class="prism-studio-menu-icon is-benchmark">
                    <BenchmarkIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("benchmark.commandLabel")}</span>
                    </span>
                    <span class="prism-studio-menu-desc">{tr("sidebar.studioBenchmarkDesc")}</span>
                  </span>
                </button>
                <button
                  type="button"
                  class="prism-studio-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setShowStudiosMenu(false);
                    openSlidesStudioWindow();
                  }}
                >
                  <span class="prism-studio-menu-icon is-slides">
                    <PresentationIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("slides.commandLabel")}</span>
                    </span>
                    <span class="prism-studio-menu-desc">{tr("sidebar.studioSlidesDesc")}</span>
                  </span>
                </button>

                <div class="prism-popover-sep" />
                <div class="prism-menu-section-head">{tr("sidebar.quickToolsSection")}</div>
                <button
                  type="button"
                  class={`prism-studio-menu-item ${memoryDrawerOpen ? "is-active" : ""}`}
                  role="menuitem"
                  onClick={() => {
                    setShowStudiosMenu(false);
                    setShowExportMenu(false);
                    setShowHistory(false);
                    setShowChatSearch(false);
                    handleOpenCollectionMemory();
                  }}
                >
                  <span class="prism-studio-menu-icon is-tool">
                    <BookmarkIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("memory.hubTitle")}</span>
                      {activeMemoryIndicator.totalItemCount > 0 && (
                        <span class="prism-studio-menu-slash">
                          {activeMemoryIndicator.totalItemCount}
                        </span>
                      )}
                    </span>
                    <span class="prism-studio-menu-desc">{tr("memory.studioMenuDesc")}</span>
                  </span>
                </button>
                <button
                  ref={annotationsBtnRef}
                  type="button"
                  class={`prism-studio-menu-item ${showAnnotations ? "is-active" : ""}`}
                  role="menuitem"
                  onClick={() => {
                    setShowStudiosMenu(false);
                    setShowExportMenu(false);
                    setShowHistory(false);
                    setShowChatSearch(false);
                    setShowAnnotations((v) => {
                      const next = !v;
                      if (next) setSidebarMode("chat");
                      return next;
                    });
                  }}
                >
                  <span class="prism-studio-menu-icon is-tool">
                    <HighlighterIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("sidebar.searchAnnotations")}</span>
                    </span>
                    <span class="prism-studio-menu-desc">
                      {tr("sidebar.studioAnnotationsDesc")}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  class="prism-studio-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setShowStudiosMenu(false);
                    setShowHistory(false);
                    setShowChatSearch(false);
                    setShowAnnotations(false);
                    setShowExportMenu(false);
                    setShowOutlinePopover(false);
                    setShowCommandPalette(true);
                  }}
                >
                  <span class="prism-studio-menu-icon is-tool">
                    <CommandIcon size={14} />
                  </span>
                  <span class="prism-studio-menu-copy">
                    <span class="prism-studio-menu-title-row">
                      <span class="prism-studio-menu-title">{tr("cmdPalette.ariaLabel")}</span>
                      <span class="prism-studio-menu-slash">
                        {platform === "mac" ? "⌘K" : "Ctrl+K"}
                      </span>
                    </span>
                  </span>
                </button>
              </div>
            )}
          </div>

          <span class="prism-tour-btn-group" data-tour-id="toolbar-history-export">
            <button
              ref={historyBtnRef}
              type="button"
              class={`prism-icon-btn ${showHistory || showChatSearch ? "is-active" : ""}`}
              title={tr("sidebar.chatSessions")}
              aria-label={tr("sidebar.chatSessions")}
              aria-expanded={showHistory}
              aria-haspopup="true"
              onClick={() => {
                setShowStudiosMenu(false);
                setShowExportMenu(false);
                setShowOutlinePopover(false);
                setShowChatSearch(false);
                setShowAnnotations(false);
                setShowHistory((v) => {
                  const next = !v;
                  if (next) setSidebarMode("chat");
                  return next;
                });
              }}
            >
              <HistoryIcon size={15} />
            </button>

            {/* Unified Session Actions, Outline, Export & Web AI Menu */}
            <div ref={exportWrapRef} class="prism-export-wrap">
              <button
                type="button"
                class={`prism-icon-btn prism-outline-trigger ${showExportMenu || showOutlinePopover ? "is-active" : ""} ${pinnedOutlineItems.length > 0 ? "has-pins" : ""}`}
                title={tr("sidebar.moreActionsBtn")}
                aria-label={tr("sidebar.moreActionsBtn")}
                aria-expanded={showExportMenu || showOutlinePopover}
                aria-haspopup="menu"
                onClick={() => {
                  setShowStudiosMenu(false);
                  setShowHistory(false);
                  setShowChatSearch(false);
                  setShowAnnotations(false);
                  setShowWebAiMenu(false);
                  if (showOutlinePopover) {
                    setShowOutlinePopover(false);
                  } else {
                    setShowExportMenu((v) => !v);
                  }
                }}
              >
                <MoreHorizontalIcon size={15} />
                {pinnedOutlineItems.length > 0 && (
                  <span class="prism-outline-pin-count">{pinnedOutlineItems.length}</span>
                )}
              </button>

              {showExportMenu && (
                <div class="prism-export-popover prism-more-popover" role="menu">
                  <div class="prism-menu-section-head">{tr("sidebar.moreNavigateSection")}</div>
                  <button
                    type="button"
                    class="prism-popover-option prism-popover-option-row"
                    disabled={chatOutlineItems.length === 0}
                    onClick={() => {
                      setShowExportMenu(false);
                      setSidebarMode("chat");
                      setShowOutlinePopover(true);
                    }}
                  >
                    <span class="prism-popover-row-left">
                      <ListOutlineIcon size={13} />
                      <span class="prism-popover-opt-name">{tr("outline.title")}</span>
                    </span>
                    <span class="prism-popover-opt-model">
                      {pinnedOutlineItems.length > 0
                        ? `${chatOutlineItems.length} · ★${pinnedOutlineItems.length}`
                        : String(chatOutlineItems.length)}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="prism-popover-option prism-popover-option-row"
                    onClick={() => {
                      setShowExportMenu(false);
                      setShowCommandPalette(true);
                    }}
                  >
                    <span class="prism-popover-row-left">
                      <CommandIcon size={13} />
                      <span class="prism-popover-opt-name">{tr("cmdPalette.ariaLabel")}</span>
                    </span>
                    <span class="prism-studio-menu-slash">
                      {platform === "mac" ? "⌘K" : "Ctrl+K"}
                    </span>
                  </button>

                  {activeSession && activePath.length > 0 && (
                    <>
                      <div class="prism-popover-sep" />
                      <div class="prism-menu-section-head">{tr("sidebar.moreExportSection")}</div>
                      <div class="prism-popover-pill-row" role="group">
                        <button
                          type="button"
                          class="prism-popover-pill-btn"
                          title={tr("export.copyLatexDesc")}
                          onClick={() => handleCopyBranchAcademicFormat("latex")}
                        >
                          LaTeX
                        </button>
                        <button
                          type="button"
                          class="prism-popover-pill-btn"
                          title={tr("export.copyObsidianDesc")}
                          onClick={() => handleCopyBranchAcademicFormat("obsidian")}
                        >
                          Obsidian
                        </button>
                        <button
                          type="button"
                          class="prism-popover-pill-btn"
                          title={tr("export.copyBibtexDesc")}
                          onClick={() => handleCopyBranchAcademicFormat("bibtex")}
                        >
                          BibTeX
                        </button>
                      </div>
                      <button
                        type="button"
                        class="prism-popover-option"
                        onClick={() => handleExport("markdown-file", "active-branch")}
                      >
                        <span class="prism-popover-opt-name">{tr("export.activeBranchMd")}</span>
                        <span class="prism-popover-opt-model">{tr("export.activeBranchDesc")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-popover-option"
                        onClick={handleExportSessionDocx}
                      >
                        <span class="prism-popover-opt-name">{tr("export.reviewDocx")}</span>
                        <span class="prism-popover-opt-model">{tr("export.reviewDocxDesc")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-popover-option"
                        onClick={() => handleExport("markdown-file", "full-session")}
                      >
                        <span class="prism-popover-opt-name">{tr("export.fullTreeMd")}</span>
                        <span class="prism-popover-opt-model">{tr("export.fullTreeDesc")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-popover-option"
                        onClick={() => handleExport("zotero-note", "active-branch")}
                      >
                        <span class="prism-popover-opt-name">{tr("export.saveZoteroNote")}</span>
                        <span class="prism-popover-opt-model">
                          {tr("export.saveZoteroNoteDesc")}
                        </span>
                      </button>
                    </>
                  )}

                  {(ecosystemState?.webAiHandoff ?? DEFAULT_WEB_AI_HANDOFF_CONFIG).enabled &&
                    (() => {
                      const webAiCfg =
                        ecosystemState?.webAiHandoff ?? DEFAULT_WEB_AI_HANDOFF_CONFIG;
                      return (
                        <>
                          <div class="prism-popover-sep" />
                          <div class="prism-menu-section-head-row">
                            <span class="prism-menu-section-head">{tr("webAi.menuTitle")}</span>
                            <button
                              type="button"
                              class="prism-menu-section-link"
                              onClick={() => {
                                setShowExportMenu(false);
                                openSettingsWindow({ initialTab: "mcp" });
                              }}
                            >
                              {tr("webAi.configureBtn")}
                            </button>
                          </div>
                          <div class="prism-popover-pill-row" role="group">
                            <button
                              type="button"
                              class="prism-popover-pill-btn"
                              onClick={() => handleOpenInWebAi("chatgpt")}
                            >
                              <ExternalWindowIcon size={10} />
                              <span>{getWebAiTargetLabel("chatgpt")}</span>
                            </button>
                            <button
                              type="button"
                              class="prism-popover-pill-btn"
                              onClick={() => handleOpenInWebAi("claude")}
                            >
                              <ExternalWindowIcon size={10} />
                              <span>{getWebAiTargetLabel("claude")}</span>
                            </button>
                            <button
                              type="button"
                              class="prism-popover-pill-btn"
                              onClick={() => handleOpenInWebAi("gemini")}
                            >
                              <ExternalWindowIcon size={10} />
                              <span>{getWebAiTargetLabel("gemini")}</span>
                            </button>
                            {webAiCfg.customUrl && (
                              <button
                                type="button"
                                class="prism-popover-pill-btn"
                                onClick={() => handleOpenInWebAi("custom")}
                              >
                                <ExternalWindowIcon size={10} />
                                <span>{getWebAiTargetLabel("custom", webAiCfg.customName)}</span>
                              </button>
                            )}
                          </div>
                        </>
                      );
                    })()}
                </div>
              )}

              {showOutlinePopover && (
                <div
                  ref={outlineWrapRef}
                  class="prism-export-popover prism-outline-popover"
                  role="dialog"
                  aria-label={tr("outline.title")}
                >
                  <div class="prism-outline-head">
                    <span class="prism-outline-head-title">{tr("outline.title")}</span>
                    <div class="prism-outline-tabs" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={outlineTab === "all"}
                        class={`prism-outline-tab ${outlineTab === "all" ? "is-active" : ""}`}
                        onClick={() => setOutlineTab("all")}
                      >
                        {tr("outline.tabAll", { count: chatOutlineItems.length })}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={outlineTab === "pinned"}
                        class={`prism-outline-tab ${outlineTab === "pinned" ? "is-active" : ""}`}
                        onClick={() => setOutlineTab("pinned")}
                      >
                        <StarIcon size={10} filled={outlineTab === "pinned"} />
                        <span>
                          {tr("outline.tabPinned", { count: pinnedOutlineItems.length })}
                        </span>
                      </button>
                    </div>
                  </div>
                  <div class="prism-outline-list">
                    {displayedOutlineItems.length === 0 ? (
                      <div class="prism-outline-empty">
                        {outlineTab === "pinned"
                          ? tr("outline.emptyPinned")
                          : tr("outline.emptyAll")}
                      </div>
                    ) : (
                      displayedOutlineItems.map((entry) => (
                        <button
                          key={entry.nodeId}
                          type="button"
                          class={`prism-outline-item ${entry.pinned ? "is-pinned" : ""}`}
                          onClick={() => {
                            setShowOutlinePopover(false);
                            handleJumpToTurn(entry.nodeId);
                          }}
                        >
                          <span class="prism-outline-item-badge">
                            {entry.pinned ? (
                              <StarIcon size={10} filled />
                            ) : (
                              <span>#{entry.turnNumber}</span>
                            )}
                          </span>
                          <span class="prism-outline-item-text">{entry.snippet}</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </span>

          <button
            type="button"
            class="prism-icon-btn"
            data-tour-id="toolbar-settings"
            title={tr("sidebar.openSettings")}
            aria-label={tr("sidebar.openSettings")}
            onClick={() => openSettingsWindow()}
          >
            <SettingsIcon size={15} />
          </button>
        </div>

        {showHistory && (
          <section
            ref={historyMenuRef}
            class="prism-history-drawer"
            role="dialog"
            aria-label={tr("sidebar.chatSessions")}
          >
            <div class="prism-history-head">
              <span class="prism-history-head-title">
                <span>
                  {chatStore.paperItemKey === WORKSPACE_STORE_KEY
                    ? tr("sidebar.workspaceSessions", { count: sortedSessions.length })
                    : tr("sidebar.paperSessions", { count: sortedSessions.length })}
                </span>
                <span
                  class={`prism-sync-pill state-${syncStatus?.state ?? "idle"}`}
                  title={syncStatus?.detail ?? tr("sidebar.syncTooltip", { mode: syncLabel })}
                >
                  <CloudCheckIcon size={11} />
                  <span>{syncLabel}</span>
                </span>
              </span>
              <div class="prism-history-head-actions">
                <button
                  type="button"
                  class="prism-link-btn prism-btn-inline-icon"
                  title={tr("sidebar.allHistoryTooltip")}
                  onClick={() => openHistoryWindow()}
                >
                  <ExternalWindowIcon size={11} />
                  <span>{tr("sidebar.allHistory")}</span>
                </button>
                <button
                  type="button"
                  class="prism-link-btn prism-btn-inline-icon"
                  title={tr("sidebar.searchAllTooltip")}
                  onClick={() => {
                    setSidebarMode("chat");
                    setShowHistory(false);
                    setShowChatSearch(true);
                  }}
                >
                  <SearchIcon size={11} />
                  <span>{tr("sidebar.searchAll")}</span>
                </button>
                {sortedSessions.length > 1 && (
                  <button
                    type="button"
                    class="prism-link-btn is-danger"
                    title={tr("sidebar.clearAllTooltip")}
                    onClick={handleRequestDeleteAllSessions}
                  >
                    {tr("sidebar.clearAll")}
                  </button>
                )}
                <button type="button" class="prism-link-btn" onClick={handleNewSession}>
                  {tr("common.new")}
                </button>
              </div>
            </div>
            <div class="prism-history-list">
              {(() => {
                const pinnedSessions = sortedSessions.filter((s) => s.pinned);
                const unpinnedSessions = sortedSessions.filter((s) => !s.pinned);
                const renderSessionRow = (session: ChatSession) => {
                  const nodeCount = Object.keys(session.nodes).length;
                  const extraBranches = countSessionBranches(session);
                  const isRenaming = renamingSessionId === session.id;
                  const isPinned = Boolean(session.pinned);
                  return (
                    <div
                      key={session.id}
                      class={`prism-history-item ${session.id === activeSession?.id ? "is-active" : ""} ${
                        isPinned ? "is-pinned" : ""
                      }`}
                    >
                      {isRenaming ? (
                        <input
                          type="text"
                          class="prism-history-rename-input"
                          value={renameDraft}
                          autoFocus
                          onInput={(e) => setRenameDraft((e.currentTarget as HTMLInputElement).value)}
                          onBlur={() => handleCommitRename(session.id)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleCommitRename(session.id);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setRenamingSessionId(null);
                            }
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          class="prism-history-select"
                          onClick={() => handleSelectSession(session.id)}
                          onDblClick={() => {
                            setRenamingSessionId(session.id);
                            setRenameDraft(session.title);
                          }}
                        >
                          <span class="prism-history-title">{session.title}</span>
                          <span class="prism-history-count">
                            {tr("sidebar.msgsCount", { count: nodeCount })}
                            {extraBranches > 0
                              ? tr("sidebar.branchesSuffix", { count: extraBranches + 1 })
                              : ""}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        class={`prism-history-icon-btn prism-history-pin ${isPinned ? "is-pinned" : ""}`}
                        aria-pressed={isPinned}
                        title={isPinned ? tr("sidebar.unpinSession") : tr("sidebar.pinSession")}
                        onClick={() => handleTogglePinSession(session.id)}
                      >
                        <PinIcon size={12} filled={isPinned} />
                      </button>
                      <button
                        type="button"
                        class="prism-history-icon-btn"
                        title={tr("sidebar.renameSession")}
                        onClick={() => {
                          setRenamingSessionId(session.id);
                          setRenameDraft(session.title);
                        }}
                      >
                        <EditIcon size={12} />
                      </button>
                      <button
                        type="button"
                        class="prism-history-delete"
                        title={tr("sidebar.deleteSession")}
                        onClick={() => handleRequestDeleteSession(session.id)}
                      >
                        <TrashIcon size={12} />
                      </button>
                    </div>
                  );
                };

                if (pinnedSessions.length === 0) {
                  return sortedSessions.map(renderSessionRow);
                }
                return (
                  <>
                    <div class="prism-history-group-label is-pinned">
                      <PinIcon size={10} filled />
                      <span>{tr("sidebar.pinnedSection", { count: pinnedSessions.length })}</span>
                    </div>
                    {pinnedSessions.map(renderSessionRow)}
                    {unpinnedSessions.length > 0 && (
                      <>
                        <div class="prism-history-group-label">
                          <span>{tr("sidebar.recentSection")}</span>
                        </div>
                        {unpinnedSessions.map(renderSessionRow)}
                      </>
                    )}
                  </>
                );
              })()}
            </div>
          </section>
        )}
        {showChatSearch && (
          <div ref={chatSearchMenuRef} class="prism-topbar-dropdown-host">
            <ChatSearchDrawer
              locale={resolvedLocale}
              query={chatSearchQuery}
              scopeFilter={chatSearchScope}
              groups={chatSearchGroups}
              stats={chatSearchStats}
              loading={chatSearchLoading}
              rebuilding={chatSearchRebuilding}
              onSearch={handleSearchAllChats}
              onRebuildIndex={handleRebuildChatSearchIndex}
              onSelectResult={handleSelectChatSearchResult}
              onOpenHistoryPage={() => openHistoryWindow()}
              onClose={() => setShowChatSearch(false)}
            />
          </div>
        )}

        {showAnnotations && (
          <div ref={annotationsMenuRef} class="prism-topbar-dropdown-host">
            <AnnotationSearchDrawer
              results={annotationResults}
              tags={annotationTags}
              loading={annotationLoading}
              activeItemKey={context.itemKey}
              activeAttachmentKey={context.attachmentKey}
              activeLibraryId={context.libraryID}
              activePaperTitle={context.title}
              refreshToken={annotationRefreshToken}
              onSearch={handleSearchAnnotations}
              onJump={handleJumpToAnnotation}
              onAttachQuote={handleAttachAnnotationQuote}
              onSendToCanvas={(ann) =>
                openCanvasWindow({
                  source: "annotation",
                  annotations: [ann],
                })
              }
              onClose={() => setShowAnnotations(false)}
            />
          </div>
        )}
      </header>

      {isOffline && (
        <div class={`prism-offline-bar ${activeIsLocal ? "is-local" : "is-warn"}`}>
          <span class="prism-offline-dot" aria-hidden="true" />
          <span class="prism-offline-text">
            {activeIsLocal
              ? tr("sidebar.offlineLocal", { name: activeProvider?.name ?? "Local LLM" })
              : tr("sidebar.offlineCloud")}
          </span>
          {!activeIsLocal && (
            <button
              type="button"
              class="prism-offline-action"
              onClick={handleSwitchToLocalProvider}
            >
              {localProviders[0]
                ? tr("sidebar.useProvider", { name: localProviders[0].name })
                : tr("sidebar.addLocalLlm")}
            </button>
          )}
        </div>
      )}

      {showMonthlySpendAlert && spendDashboard && (
        <div class="prism-spend-alert-bar" role="status">
          <span class="prism-offline-dot" aria-hidden="true" />
          <span class="prism-spend-alert-text">
            {tr("spend.sidebarAlertText", {
              spent: formatSpendUsd(spendDashboard.month.estimatedCostUsd),
              limit: formatSpendUsd(spendDashboard.monthlyAlertUsd),
            })}
          </span>
          <button
            type="button"
            class="prism-offline-action"
            onClick={() => openSettingsWindow({ initialTab: "usage" })}
          >
            {tr("spend.sidebarViewBtn")}
          </button>
          <button
            type="button"
            class="prism-spend-alert-dismiss"
            aria-label={tr("common.close")}
            title={tr("common.close")}
            onClick={() => setDismissedSpendAlertKey(spendAlertMonthKey)}
          >
            <CloseIcon size={11} />
          </button>
        </div>
      )}

      {noticeBanner && (
        <div class={`prism-notice-bar kind-${noticeBanner.kind}`}>
          <CheckIcon size={13} />
          <span>{noticeBanner.text}</span>
        </div>
      )}

      {pinnedStoreKey && pinnedStoreKey !== (context.itemKey ?? WORKSPACE_STORE_KEY) && (
        <div class="prism-pinned-store-bar">
          <span>
            {pinnedStoreKey === WORKSPACE_STORE_KEY
              ? tr("sidebar.viewingWorkspace")
              : tr("sidebar.viewingSearchResult")}
          </span>
          <button
            type="button"
            class="prism-link-btn"
            onClick={() => setPinnedStoreKey(null)}
          >
            {tr("sidebar.returnToActivePaper")}
          </button>
        </div>
      )}

      <ScopeHeader
        context={context}
        locale={resolvedLocale}
        isSynthesisMode={isSynthesisMode}
        personaIndicator={activePersonaIndicator}
        memoryIndicator={activeMemoryIndicator}
        ocrStatus={ocrStatus && ocrStatus.itemKey === context.itemKey ? ocrStatus : null}
        onTogglePersonaEnabled={handleTogglePersonaEnabled}
        onOpenCollectionMemory={() => handleOpenCollectionMemory()}
        onToggleMemoryGlobalEnabled={handleToggleMemoryGlobalEnabled}
        onOpenSettings={() => openSettingsWindow({ initialTab: "general" })}
        onRunOcr={(opts) => {
          if (!context.itemKey) return;
          setDismissedOcrKey(null);
          if (opts?.openConfirm) {
            setOcrForceRerun(Boolean(opts.forceRerun));
            setOcrConfirmOpen(true);
          } else {
            postToHost({
              channel: BRIDGE_CHANNEL,
              type: "ui:startVisionOcr",
              itemKey: context.itemKey,
              forceRerun: Boolean(opts?.forceRerun),
            });
          }
        }}
        onClearOcrCache={() => {
          if (!context.itemKey) return;
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:clearVisionOcrCache",
            itemKey: context.itemKey,
            attachmentKey: ocrStatus?.attachmentKey,
          });
        }}
        onExportOcrToNote={() => {
          if (!context.itemKey) return;
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:exportOcrToNote",
            itemKey: context.itemKey,
            attachmentKey: ocrStatus?.attachmentKey,
          });
        }}
        onEmbedOcrTextLayer={() => {
          if (!context.itemKey) return;
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:embedOcrTextLayer",
            itemKey: context.itemKey,
            attachmentKey: ocrStatus?.attachmentKey,
            forceAllPages: true,
          });
        }}
        onLaunchCodeBridge={(repoUrl) => {
          toggleCodeRepoPanel(repoUrl);
        }}
        codeRepoOpen={codeRepoOpen}
        codeRepoLoading={activeCodeRepoLoading}
        hasCodeRepoReport={Boolean(effectiveCodeRepoReport)}
        bilingualOpen={bilingualOpen}
        bilingualLoading={bilingualLoading}
        onToggleBilingualReader={toggleBilingualReader}
      />

      <VisionOcrBanner
        status={ocrStatus && ocrStatus.itemKey === context.itemKey ? ocrStatus : null}
        locale={resolvedLocale}
        confirmOpen={ocrConfirmOpen}
        forceRerun={ocrForceRerun}
        dismissed={
          Boolean(ocrStatus && dismissedOcrKey === `${ocrStatus.attachmentKey}:${ocrStatus.jobState}`)
        }
        onDismissBanner={() => {
          if (ocrStatus) {
            setDismissedOcrKey(`${ocrStatus.attachmentKey}:${ocrStatus.jobState}`);
            if (ocrStatus.privacyBlocked) {
              setOcrStatus((prev) => (prev ? { ...prev, privacyBlocked: undefined } : prev));
            }
          }
        }}
        onOpenConfirm={(rerun = false) => {
          setOcrForceRerun(rerun);
          setOcrConfirmOpen(true);
        }}
        onCloseConfirm={() => {
          setOcrConfirmOpen(false);
          setOcrForceRerun(false);
        }}
        onStartOcr={(opts) => {
          if (!context.itemKey) return;
          setDismissedOcrKey(null);
          setOcrConfirmOpen(false);
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:startVisionOcr",
            itemKey: context.itemKey,
            pageNumbers: opts.pageNumbers,
            forceRerun: opts.forceRerun,
            overrideProviderId: opts.overrideProviderId,
            overrideModel: opts.overrideModel,
          });
        }}
        onPauseOcr={() => {
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:pauseVisionOcr",
            itemKey: context.itemKey ?? undefined,
          });
        }}
        onCancelOcr={() => {
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:cancelVisionOcr",
            itemKey: context.itemKey ?? undefined,
          });
        }}
        onOpenProvidersSettings={() => openSettingsWindow({ initialTab: "providers" })}
      />

      {showInChatFind && (
        <InChatFindBar
          query={inChatFindQuery}
          caseSensitive={inChatFindCaseSensitive}
          activeIndex={inChatFindActiveIndex}
          totalMatches={inChatFindTotal}
          focusToken={inChatFindFocusToken}
          isMac={platform === "mac"}
          onQueryChange={setInChatFindQuery}
          onToggleCaseSensitive={() => setInChatFindCaseSensitive((v) => !v)}
          onNext={() => stepInChatFind(1)}
          onPrev={() => stepInChatFind(-1)}
          onClose={closeInChatFind}
        />
      )}

      {(paperTriagePreflight || paperTriageProgress) && (
        <PaperTriageCard
          preflight={paperTriagePreflight}
          progress={paperTriageProgress}
          onStart={handleStartPaperTriage}
          onCancel={handleCancelPaperTriage}
          onDismiss={() => {
            setPaperTriagePreflight(null);
            setPaperTriageProgress(null);
          }}
        />
      )}

      {sidebarMode === "bilingual" ? (
        <>
          <BilingualReaderPanel
            context={context}
            persona={researchPersona}
            config={ecosystemState?.bilingualReader ?? null}
            pageData={bilingualPageData}
            loading={bilingualLoading}
            error={bilingualError}
            privacyBlocked={bilingualPrivacyBlocked}
            initialTargetLang={bilingualInitialTargetLang}
            initialPageNumber={bilingualInitialPage}
            activeRequestSig={bilingualActiveSig}
            chatStreamingInBackground={Boolean(streamingRequestId) || Object.keys(paperDiffProgressByNode).length > 0 || Object.keys(researchGapsProgressByNode).length > 0 || Object.keys(preprintUpgradeProgressByNode).length > 0 || Object.keys(readingQueueProgressByNode).length > 0 || Object.keys(guidedReadProgressByNode).length > 0 || Object.keys(readingPathProgressByNode).length > 0 || Object.keys(controlledAutoTagProgressByNode).length > 0}
            onClose={() => setSidebarMode("chat")}
            onRequestTranslatePage={handleRequestBilingualPage}
            onUpdateConfig={handleUpdateBilingualConfig}
            onClearCache={handleClearBilingualCache}
            onExport={handleExportBilingual}
            onJumpToCitation={handleJumpToCitation}
            onOpenUrl={handleOpenUrl}
            onCopy={handleCopy}
            onExplainTerm={handleBilingualExplainTerm}
            onAskInChat={handleBilingualAskInChat}
            onOpenTranslationSettings={() => openSettingsWindow({ initialTab: "mcp" })}
          />
          {sideQuestionState && (
            <SideQuestionDrawer
              selectedText={sideQuestionState.selectedText}
              mode={sideQuestionState.mode}
              turns={sideQuestionState.turns}
              streamingText={sideQuestionState.streamingText}
              streamingReasoning={sideQuestionState.streamingReasoning}
              isReasoningStreaming={sideQuestionState.isReasoningStreaming}
              streamingStatusPhase={sideQuestionState.streamingStatusPhase}
              streamingToolActivities={sideQuestionState.streamingToolActivities}
              streamingProposals={sideQuestionState.streamingProposals}
              streamingClarifications={sideQuestionState.streamingClarifications}
              streamingImages={sideQuestionState.streamingImages}
              streamingFiles={sideQuestionState.streamingFiles}
              isStreaming={Boolean(sideQuestionState.activeRequestId)}
              privacyBlocked={sideQuestionState.privacyBlocked}
              mcpOAuthPendingIds={mcpOAuthPendingIds}
              onAsk={handleAskSideQuestion}
              onStop={handleStopSideQuestion}
              onCopy={handleCopy}
              onContinue={handleContinueSideQuestion}
              canDeleteSavedThread={Boolean(
                sideQuestionState.sessionId &&
                  chatStore.sessions[sideQuestionState.sessionId]?.nodes[
                    sideQuestionState.sourceNodeId
                  ]?.sideQuestions?.some((sq) => sq.id === sideQuestionState.threadId),
              )}
              onDeleteSavedThread={() =>
                handleDeleteSavedSideQuestion(
                  sideQuestionState.sourceNodeId,
                  sideQuestionState.threadId,
                )
              }
              onClose={handleCloseSideQuestion}
              onOpenUrl={handleOpenUrl}
              onJumpToCitation={handleJumpToCitation}
              onOpenImage={handleOpenMessageImage}
              onSaveImageToNote={handleSaveImageToNote}
              onDownloadImage={handleDownloadImage}
              onDownloadFile={handleDownloadFile}
              onSaveFileToZotero={handleSaveFileToZotero}
              onApproveProposal={handleApproveProposal}
              onRejectProposal={handleRejectProposal}
              onUndoProposal={handleUndoProposal}
              onSubmitClarification={handleSubmitClarification}
              onOpenImportedPaper={handleOpenImportedPaperStable}
              onReconnectMcpOAuth={handleReconnectMcpOAuth}
              onCancelMcpOAuth={handleCancelMcpOAuth}
              onSaveTurnToMemory={handleSaveSideTurnToMemory}
              onOpenSettings={() =>
                openSettingsWindow({
                  initialTab: "providers",
                  newProviderCategory: "other",
                })
              }
            />
          )}
        </>
      ) : sidebarMode === "code_repo" ? (
        <CodeRepoPanel
          context={context}
          detectedRepo={context.detectedCodeRepo ?? null}
          report={effectiveCodeRepoReport}
          loading={activeCodeRepoLoading}
          progress={activeCodeRepoEntry?.progress ?? null}
          error={activeCodeRepoEntry?.error ?? null}
          privacyBlocked={activeCodeRepoEntry?.privacyBlocked ?? null}
          chatStreamingInBackground={Boolean(streamingRequestId) || Object.keys(paperDiffProgressByNode).length > 0 || Object.keys(researchGapsProgressByNode).length > 0 || Object.keys(preprintUpgradeProgressByNode).length > 0 || Object.keys(readingQueueProgressByNode).length > 0 || Object.keys(guidedReadProgressByNode).length > 0 || Object.keys(readingPathProgressByNode).length > 0 || Object.keys(controlledAutoTagProgressByNode).length > 0}
          onClose={() => setSidebarMode("chat")}
          onAnalyze={(opts) =>
            runCodeRepoPanelAnalysis({
              itemKey: context.itemKey ?? undefined,
              libraryID: context.libraryID ?? undefined,
              ...opts,
            })
          }
          onCancel={cancelCodeRepoPanelRun}
          onJumpToCitation={handleJumpToCitation}
          onOpenExternalUrl={handleOpenUrl}
          onCopyText={handleCopy}
          onExportReport={handleExportCodeBridge}
          onAskFollowUp={handleAskCodeBridgeFollowUp}
          onLaunchToyRepro={handleLaunchToyReproFromCodeBridge}
          onOpenSettings={() =>
            openSettingsWindow({
              initialTab: "providers",
              newProviderCategory: "other",
            })
          }
        />
      ) : (
        <>
          <div class="prism-chat-viewport">
        <main
          ref={chatScrollRef}
          class={`prism-chat-scroll ${chatTurnNavItems.length >= 2 ? "has-turn-nav" : ""}`}
        >
        {!activeSession || activePath.length === 0 ? (
          <section class="prism-welcome">
            {!activeProvider ? (
              <div class="prism-onboarding-card">
                <div class="prism-onboarding-head">
                  <span class="prism-onboarding-badge">{tr("onboarding.badge")}</span>
                  <h2 class="prism-onboarding-title">{tr("onboarding.title")}</h2>
                  <p class="prism-onboarding-sub">{tr("onboarding.subtitle")}</p>
                </div>

                <div class="prism-onboarding-steps">
                  <div class="prism-onboarding-step">
                    <span class="prism-onboarding-step-title">{tr("onboarding.step1Title")}</span>
                    <div class="prism-onboarding-families">
                      {(
                        [
                          {
                            cat: "openai" as ProviderCategory,
                            name: tr("onboarding.familyOpenai"),
                            sub: tr("onboarding.familyOpenaiSub"),
                          },
                          {
                            cat: "claude" as ProviderCategory,
                            name: tr("onboarding.familyClaude"),
                            sub: tr("onboarding.familyClaudeSub"),
                          },
                          {
                            cat: "google" as ProviderCategory,
                            name: tr("onboarding.familyGoogle"),
                            sub: tr("onboarding.familyGoogleSub"),
                          },
                          {
                            cat: "other" as ProviderCategory,
                            name: tr("onboarding.familyOther"),
                            sub: tr("onboarding.familyOtherSub"),
                          },
                        ]
                      ).map((fam) => (
                        <button
                          key={fam.cat}
                          type="button"
                          class="prism-onboarding-family-btn"
                          onClick={() =>
                            openSettingsWindow({
                              initialTab: "providers",
                              newProviderCategory: fam.cat,
                            })
                          }
                        >
                          <span class="prism-onboarding-family-name">{fam.name}</span>
                          <span class="prism-onboarding-family-sub">{fam.sub}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div class="prism-onboarding-step">
                    <span class="prism-onboarding-step-title">{tr("onboarding.step2Title")}</span>
                    <p class="prism-onboarding-step-desc">{tr("onboarding.step2Desc")}</p>
                  </div>

                  <div class="prism-onboarding-step">
                    <span class="prism-onboarding-step-title">{tr("onboarding.step3Title")}</span>
                    <p class="prism-onboarding-step-desc">{tr("onboarding.step3Desc")}</p>
                  </div>
                </div>

                <div class="prism-onboarding-actions-row">
                  <button
                    type="button"
                    class="prism-btn-primary"
                    onClick={() => openSettingsWindow({ initialTab: "providers" })}
                  >
                    {tr("onboarding.openSettingsBtn")}
                  </button>
                  <button
                    type="button"
                    class="prism-link-btn prism-onboarding-tour-link"
                    onClick={() => setTourPhase("welcome")}
                  >
                    {tr("tour.replayBtn")}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div class="prism-welcome-emblem">
                  <PrismIcon size={24} />
                </div>
                <h2 class="prism-welcome-title">
                  {isSynthesisMode
                    ? tr("welcome.synthesisTitle")
                    : context.title
                      ? tr("welcome.paperTitle")
                      : tr("welcome.defaultTitle")}
                </h2>
                <p class="prism-welcome-desc">
                  {isSynthesisMode
                    ? tr("welcome.synthesisDesc")
                    : context.title
                      ? tr("welcome.paperDesc")
                      : tr("welcome.defaultDesc")}
                </p>

                {context.itemKey && !isSynthesisMode && (
                  <div class="prism-welcome-guided-row">
                    <button
                      type="button"
                      class="prism-welcome-guided-btn"
                      onClick={() =>
                        startGuidedReadTurn({
                          itemKey: context.itemKey ?? undefined,
                          libraryID: context.libraryID ?? undefined,
                          paperTitle: context.title ?? undefined,
                        })
                      }
                    >
                      <CompassGapIcon size={13} />
                      <span>{tr("guidedRead.welcomeQuickBtn")}</span>
                      <code>/guide-read</code>
                    </button>
                  </div>
                )}

                <div class="prism-starter-grid">
                  {activeStarters.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      class="prism-starter-card"
                      onClick={() => {
                        const linkedSkillCmd = item.skillId
                          ? ecosystemState?.slashCommands?.find(
                              (c) => c.kind === "skill" && c.skillId === item.skillId,
                            )
                          : undefined;
                        handleSend(
                          item.prompt,
                          undefined,
                          linkedSkillCmd
                            ? { overrideSlashCommands: [linkedSkillCmd] }
                            : undefined,
                        );
                      }}
                    >
                      <SparklesIcon size={13} class="prism-starter-icon" />
                      <span>{item.title}</span>
                    </button>
                  ))}
                </div>
                {!context.itemKey && !isSynthesisMode && (
                  <div class="prism-welcome-pulse-card">
                    <div class="prism-welcome-pulse-head">
                      <span class="prism-welcome-pulse-title">
                        <FieldPulseIcon size={13} />
                        <span>{tr("fieldPulse.title")}</span>
                      </span>
                      {(ecosystemState?.fieldPulse?.unreadCount ?? 0) > 0 ? (
                        <span class="prism-welcome-pulse-pill">
                          {tr("fieldPulse.newBadge", {
                            count: ecosystemState!.fieldPulse!.unreadCount,
                          })}
                        </span>
                      ) : (
                        <span class="prism-welcome-pulse-pill">
                          {tr("fieldPulse.zeroKeyBadge")}
                        </span>
                      )}
                    </div>

                    {ecosystemState?.fieldPulse &&
                    ecosystemState.fieldPulse.topPreviewItems.length > 0 ? (
                      <div class="prism-welcome-pulse-list">
                        {ecosystemState.fieldPulse.topPreviewItems.slice(0, 2).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            class="prism-welcome-pulse-item"
                            onClick={() => openFieldPulseWindow()}
                          >
                            <span class="prism-welcome-pulse-item-main">
                              <span class="prism-welcome-pulse-item-title">{p.title}</span>
                              <span class="prism-welcome-pulse-item-sub">
                                {p.matchedCollectionName} · {p.whyItMatters}
                              </span>
                            </span>
                            <span class="prism-welcome-pulse-score">{p.relevanceScore}%</span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p class="prism-welcome-pulse-desc">
                        {tr("fieldPulse.workspaceCardDesc")}
                      </p>
                    )}

                    <div class="prism-welcome-pulse-foot">
                      <span class="prism-welcome-pulse-item-sub">
                        {ecosystemState?.fieldPulse?.watchedCollectionLabels.length
                          ? tr("fieldPulse.watchingCollectionsCount", {
                              count: ecosystemState.fieldPulse.watchedCollectionLabels.length,
                            })
                          : tr("fieldPulse.notWatchingYet")}
                      </span>
                      <button
                        type="button"
                        class="prism-welcome-pulse-open"
                        onClick={() => openFieldPulseWindow()}
                      >
                        <span>
                          {ecosystemState?.fieldPulse?.watchedCollectionLabels.length
                            ? tr("fieldPulse.openDigestLink")
                            : tr("fieldPulse.setupLink")}
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Compact Research Studios Quick-Launch Dock on Main Empty State */}
                {!isSynthesisMode && (
                  <div class="prism-welcome-studios">
                    <span class="prism-welcome-studios-label">{tr("welcome.studiosLabel")}</span>
                    <div class="prism-welcome-studios-dock">
                      {context.itemKey && (
                        <button
                          type="button"
                          class="prism-welcome-studio-chip"
                          onClick={() => openBilingualReader()}
                        >
                          <LanguagesIcon size={12} />
                          <span>{tr("bilingual.commandLabel")}</span>
                        </button>
                      )}
                      {context.itemKey && (
                        <button
                          type="button"
                          class="prism-welcome-studio-chip is-pulse"
                          onClick={() => openFieldPulseWindow()}
                        >
                          <FieldPulseIcon size={12} />
                          <span>{tr("fieldPulse.title")}</span>
                          {(ecosystemState?.fieldPulse?.unreadCount ?? 0) > 0 && (
                            <span class="prism-welcome-studio-dot" aria-hidden="true" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        class="prism-welcome-studio-chip"
                        onClick={() => openCitationGraphWindow()}
                      >
                        <NetworkIcon size={12} />
                        <span>{tr("sidebar.citationGraph")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-welcome-studio-chip"
                        onClick={() => openCanvasWindow()}
                      >
                        <CanvasIcon size={12} />
                        <span>{tr("canvas.title")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-welcome-studio-chip"
                        onClick={openExtractionWindow}
                      >
                        <TableIcon size={12} />
                        <span>{tr("sidebar.extractionMatrix")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-welcome-studio-chip"
                        onClick={() => openBenchmarkExplorerWindow()}
                      >
                        <BenchmarkIcon size={12} />
                        <span>{tr("benchmark.commandLabel")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-welcome-studio-chip"
                        onClick={() => openSlidesStudioWindow()}
                      >
                        <PresentationIcon size={12} />
                        <span>{tr("slides.commandLabel")}</span>
                      </button>
                    </div>
                  </div>
                )}

                {!isSynthesisMode && (
                  <div class="prism-welcome-customize-row">
                    <button
                      type="button"
                      class="prism-link-btn"
                      onClick={() => openSettingsWindow({ initialTab: "general" })}
                    >
                      {tr("welcome.customizeStarters")}
                    </button>
                    <span class="prism-welcome-row-sep" aria-hidden="true">
                      ·
                    </span>
                    <button
                      type="button"
                      class="prism-link-btn"
                      onClick={() => setTourPhase("tour")}
                    >
                      {tr("tour.replayBtn")}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        ) : (
          <div ref={messageListRef} class="prism-message-list">
            {hiddenMessageCount > 0 && (
              <div class="prism-load-earlier-bar">
                <button
                  type="button"
                  class="prism-load-earlier-btn"
                  onClick={handleLoadEarlierMessages}
                >
                  {tr("chatNav.showEarlierMessages", { count: hiddenMessageCount })}
                </button>
              </div>
            )}
            {visiblePath.map((node, visibleIdx) => {
              const idx = hiddenMessageCount + visibleIdx;
              const isLast = idx === activePath.length - 1;
              const siblingInfo = getSiblingInfo(activeSession, node.id);
              return (
                <div
                  key={node.id}
                  data-node-id={node.id}
                  class={jumpHighlightNodeId === node.id ? "prism-msg-jump-highlight" : undefined}
                >
                  <MessageBubble
                    node={node}
                    siblingInfo={siblingInfo}
                    mediaDataUrls={mediaDataUrls}
                    isStreaming={
                      isStreaming &&
                      (activeStreamTargetRef.current?.assistantNodeId === node.id ||
                        (isLast && node.role === "assistant"))
                    }
                    isReasoningStreaming={reasoningActiveNodeId === node.id}
                    streamStatusPhase={streamPhaseByNode[node.id] ?? null}
                    initialReasoningElapsedMs={reattachedElapsedByNode[node.id]}
                    disabledActions={isStreaming || isCompacting}
                    showCostEstimates={showCostEstimates}
                    onCopy={handleCopy}
                    onOpenUrl={handleOpenUrl}
                    onOpenImage={handleOpenMessageImage}
                    onSaveImageToNote={handleSaveImageToNote}
                    onDownloadImage={handleDownloadImage}
                    onDownloadFile={handleDownloadFile}
                    onSaveFileToZotero={handleSaveFileToZotero}
                    onSwitchBranch={handleSwitchBranchStable}
                    onEditUserMessage={
                      node.role === "user" ? handleEditUserMessageStable : undefined
                    }
                    mentionCandidates={node.role === "user" ? mentionResults : undefined}
                    mentionLoading={node.role === "user" ? mentionLoading : false}
                    onSearchMentions={node.role === "user" ? handleSearchMentions : undefined}
                    slashCommands={node.role === "user" ? localizedSlashCommands : undefined}
                    onRegenerate={node.role === "assistant" ? handleRegenerateStable : undefined}
                    onOpenSettings={handleOpenSettingsStable}
                    onCompactContext={canCompact ? handleCompactContextManual : undefined}
                    onSwitchToLocalProvider={handleSwitchToLocalProvider}
                    onJumpToCitation={handleJumpToCitation}
                    onOpenImportedPaper={handleOpenImportedPaperStable}
                    onApproveProposal={handleApproveProposal}
                    onRejectProposal={handleRejectProposal}
                    onUndoProposal={handleUndoProposal}
                    onSubmitClarification={handleSubmitClarification}
                    hasActivePaper={Boolean(context.itemKey)}
                    onSaveReplyAsNote={node.role === "assistant" ? handleSaveReplyAsNote : undefined}
                    onCopyAcademicFormat={
                      node.role === "assistant" ? handleCopyAcademicFormat : undefined
                    }
                    onExportReplyDocx={
                      node.role === "assistant" ? handleExportReplyDocxStable : undefined
                    }
                    onExportReplyMarkdown={
                      node.role === "assistant" ? handleExportReplyMarkdownStable : undefined
                    }
                    radarProgress={radarProgressByNode[node.id] ?? null}
                    radarDraftingKind={radarDraftingByNode[node.id] ?? null}
                    radarDraftError={radarDraftErrorByNode[node.id] ?? null}
                    onDraftContradictionParagraph={
                      node.role === "assistant" ? handleDraftContradictionParagraph : undefined
                    }
                    mcpOAuthPendingIds={mcpOAuthPendingIds}
                    onReconnectMcpOAuth={
                      node.role === "assistant" ? handleReconnectMcpOAuth : undefined
                    }
                    onCancelMcpOAuth={node.role === "assistant" ? handleCancelMcpOAuth : undefined}
                    onExportContradictionRadar={
                      node.role === "assistant" ? handleExportContradictionRadar : undefined
                    }
                    onCreateSlidesFromRadar={
                      node.role === "assistant" ? handleCreateSlidesFromRadar : undefined
                    }
                    onSendRadarToCanvas={
                      node.role === "assistant"
                        ? (report) =>
                            openCanvasWindow({
                              source: "contradiction_radar",
                              contradictionReport: report,
                            })
                        : undefined
                    }
                    onCancelContradictionRadar={
                      node.role === "assistant" ? handleCancelContradictionRadar : undefined
                    }
                    onTogglePinNode={node.role === "assistant" ? handleTogglePinNode : undefined}
                    onOpenSideQuestionThread={
                      node.role === "assistant" ? handleOpenSavedSideQuestion : undefined
                    }
                    onDeleteSideQuestionThread={
                      node.role === "assistant" ? handleDeleteSavedSideQuestion : undefined
                    }
                    onSaveNodeToMemory={node.role === "assistant" ? handleSaveNodeToMemory : undefined}
                    onSaveRadarToMemory={node.role === "assistant" ? handleSaveRadarToMemory : undefined}
                    onSaveResearchGapsToMemory={
                      node.role === "assistant" ? handleSaveResearchGapsToMemory : undefined
                    }
                    onSaveMathAuditToMemory={
                      node.role === "assistant" ? handleSaveMathAuditToMemory : undefined
                    }
                    onJumpToNode={handleJumpToTurn}
                    xrayProgress={xrayProgressByNode[node.id] ?? null}
                    xrayPrivacyBlocked={xrayPrivacyBlockedByNode[node.id] ?? null}
                    onCancelXRay={node.role === "assistant" ? handleCancelXRay : undefined}
                    onRetryXRayWithLocalProvider={
                      node.role === "assistant" ? handleRetryXRayWithLocalProvider : undefined
                    }
                    onExpandXRay={node.role === "assistant" ? handleExpandXRay : undefined}
                    onSendXRayToCanvas={
                      node.role === "assistant"
                        ? (payload, imageSrc) =>
                            openCanvasWindow({
                              source: "xray",
                              xrayFigure: {
                                caption: payload.title || payload.summary || "X-Ray Figure / Equation",
                                imageDataUrl: imageSrc,
                                itemKey: payload.itemKey ?? context.itemKey ?? undefined,
                                attachmentKey:
                                  payload.attachmentKey ??
                                  payload.pdfCropRef?.attachmentKey ??
                                  context.attachmentKey ??
                                  undefined,
                                libraryID: context.libraryID ?? undefined,
                                pageNumber:
                                  payload.sourcePageNumber ??
                                  (payload.pdfCropRef ? payload.pdfCropRef.pageIndex + 1 : undefined),
                                paperTitle: payload.paperTitle ?? context.title ?? undefined,
                                latex: payload.latex,
                              },
                            })
                        : undefined
                    }
                    onSimulateXRayInPython={
                      node.role === "assistant" ? handleSimulateXRayInPython : undefined
                    }
                    onLaunchToyReproFromXRay={
                      node.role === "assistant" ? handleLaunchToyReproFromXRay : undefined
                    }
                    onLaunchCodeBridgeFromXRay={
                      node.role === "assistant" ? handleLaunchCodeBridgeFromXRay : undefined
                    }
                    onLaunchReadingPathFromXRay={
                      node.role === "assistant" ? handleLaunchReadingPathFromXRay : undefined
                    }
                    mathAuditProgress={mathAuditProgressByNode[node.id] ?? null}
                    mathAuditPrivacyBlocked={mathAuditPrivacyByNode[node.id] ?? null}
                    onCancelMathAudit={
                      node.role === "assistant" ? handleCancelMathAudit : undefined
                    }
                    onRetryMathAuditWithLocalProvider={
                      node.role === "assistant" ? handleRetryMathAuditWithLocalProvider : undefined
                    }
                    onExportMathAudit={
                      node.role === "assistant" ? handleExportMathAudit : undefined
                    }
                    onLaunchToyReproFromAudit={
                      node.role === "assistant" ? handleLaunchToyReproFromAudit : undefined
                    }
                    onLaunchCodeBridgeFromAudit={
                      node.role === "assistant" ? handleLaunchCodeBridgeFromAudit : undefined
                    }
                    toyReproProgress={toyReproProgressByNode[node.id] ?? null}
                    toyReproPrivacyBlocked={toyReproPrivacyByNode[node.id] ?? null}
                    toyReproSavingToZotero={toyReproSavingNodeId === node.id}
                    onCancelToyRepro={node.role === "assistant" ? handleCancelToyRepro : undefined}
                    onRetryToyReproWithLocalProvider={
                      node.role === "assistant" ? handleRetryToyReproWithLocalProvider : undefined
                    }
                    onExportToyRepro={node.role === "assistant" ? handleExportToyRepro : undefined}
                    onSaveToyReproToZotero={
                      node.role === "assistant" ? handleSaveToyReproToZotero : undefined
                    }
                    codeBridgeProgress={codeBridgeProgressByNode[node.id] ?? null}
                    codeBridgePrivacyBlocked={codeBridgePrivacyByNode[node.id] ?? null}
                    onCancelCodeBridge={
                      node.role === "assistant" ? handleCancelCodeBridge : undefined
                    }
                    onRetryCodeBridgeWithLocal={
                      node.role === "assistant" ? handleRetryCodeBridgeWithLocal : undefined
                    }
                    onExportCodeBridge={
                      node.role === "assistant" ? handleExportCodeBridge : undefined
                    }
                    onAskCodeBridgeFollowUp={
                      node.role === "assistant" ? handleAskCodeBridgeFollowUp : undefined
                    }
                    onLaunchToyReproFromCodeBridge={
                      node.role === "assistant" ? handleLaunchToyReproFromCodeBridge : undefined
                    }
                    onRunAlternateCodeBridgeRepo={
                      node.role === "assistant" ? handleRunAlternateCodeBridgeRepo : undefined
                    }
                    deepResearchProgress={deepResearchProgressByNode[node.id] ?? null}
                    deepResearchPrivacyBlocked={deepResearchPrivacyByNode[node.id] ?? null}
                    deepResearchImportPending={Boolean(deepResearchImportPendingByNode[node.id])}
                    onCancelDeepResearch={
                      node.role === "assistant" ? handleCancelDeepResearch : undefined
                    }
                    onRetryDeepResearchWithLocal={
                      node.role === "assistant" ? handleRetryDeepResearchWithLocal : undefined
                    }
                    onDeepResearchProposeImport={
                      node.role === "assistant" ? handleDeepResearchProposeImport : undefined
                    }
                    onDeepResearchExport={
                      node.role === "assistant" ? handleDeepResearchExport : undefined
                    }
                    paperDiffProgress={paperDiffProgressByNode[node.id] ?? null}
                    paperDiffPrivacyBlocked={paperDiffPrivacyByNode[node.id] ?? null}
                    onCancelPaperDiff={
                      node.role === "assistant" ? handleCancelPaperDiff : undefined
                    }
                    onRetryPaperDiffWithLocal={
                      node.role === "assistant" ? handleRetryPaperDiffWithLocal : undefined
                    }
                    onSwapPaperDiff={node.role === "assistant" ? handleSwapPaperDiff : undefined}
                    onSendPaperDiffToCanvas={
                      node.role === "assistant" ? handleSendPaperDiffToCanvas : undefined
                    }
                    onAskPaperDiffFollowUp={
                      node.role === "assistant" ? handleAskPaperDiffFollowUp : undefined
                    }
                    researchGapsProgress={researchGapsProgressByNode[node.id] ?? null}
                    researchGapsPrivacyBlocked={researchGapsPrivacyByNode[node.id] ?? null}
                    researchGapsDrafting={Boolean(researchGapsDraftingByNode[node.id])}
                    researchGapsDraftError={researchGapsDraftErrorByNode[node.id] ?? null}
                    onCancelResearchGaps={
                      node.role === "assistant" ? handleCancelResearchGaps : undefined
                    }
                    onRetryResearchGapsWithLocal={
                      node.role === "assistant" ? handleRetryResearchGapsWithLocal : undefined
                    }
                    onDraftResearchGapsProposal={
                      node.role === "assistant" ? handleDraftResearchGapsProposal : undefined
                    }
                    onExportResearchGaps={
                      node.role === "assistant" ? handleExportResearchGaps : undefined
                    }
                    onSendResearchGapsToCanvas={
                      node.role === "assistant" ? handleSendResearchGapsToCanvas : undefined
                    }
                    onAskResearchGapsFollowUp={
                      node.role === "assistant" ? handleAskPaperDiffFollowUp : undefined
                    }
                    onLaunchResearchGapsFromRadar={
                      node.role === "assistant" ? handleLaunchResearchGapsFromRadar : undefined
                    }
                    preprintUpgradeProgress={preprintUpgradeProgressByNode[node.id] ?? null}
                    preprintUpgradeProposing={Boolean(preprintUpgradeProposingByNode[node.id])}
                    preprintUpgradeProposeError={preprintUpgradeProposeErrorByNode[node.id] ?? null}
                    onCancelPreprintUpgrade={
                      node.role === "assistant" ? handleCancelPreprintUpgrade : undefined
                    }
                    onProposePreprintUpgrades={
                      node.role === "assistant" ? handleProposePreprintUpgrades : undefined
                    }
                    readingQueueProgress={readingQueueProgressByNode[node.id] ?? null}
                    readingQueueBriefGeneratingByKey={readingQueueBriefGenByNodeItem[node.id]}
                    readingQueueBriefErrorByKey={readingQueueBriefErrByNodeItem[node.id]}
                    onCancelReadingQueue={
                      node.role === "assistant" ? handleCancelReadingQueue : undefined
                    }
                    onGenerateReadingQueueBrief={
                      node.role === "assistant" ? handleGenerateReadingQueueBrief : undefined
                    }
                    onStartGuidedSkimFromQueue={
                      node.role === "assistant" ? handleStartGuidedSkimFromQueue : undefined
                    }
                    guidedReadProgress={guidedReadProgressByNode[node.id] ?? null}
                    guidedReadPrivacyBlocked={guidedReadPrivacyByNode[node.id] ?? null}
                    guidedReadProposingHighlights={Boolean(guidedReadProposingByNode[node.id])}
                    guidedReadProposeError={guidedReadProposeErrorByNode[node.id] ?? null}
                    onCancelGuidedRead={
                      node.role === "assistant" ? handleCancelGuidedRead : undefined
                    }
                    onRetryGuidedReadWithLocal={
                      node.role === "assistant" ? handleRetryGuidedReadWithLocal : undefined
                    }
                    onProposeGuidedReadHighlights={
                      node.role === "assistant" ? handleProposeGuidedReadHighlights : undefined
                    }
                    readingPathProgress={readingPathProgressByNode[node.id] ?? null}
                    readingPathPrivacyBlocked={readingPathPrivacyByNode[node.id] ?? null}
                    readingPathProposingImport={Boolean(readingPathProposingByNode[node.id])}
                    readingPathProposeImportError={readingPathProposeErrorByNode[node.id] ?? null}
                    readingPathBriefLoadingByKey={readingPathBriefLoadingByNodeItem[node.id]}
                    readingPathBriefErrorByKey={readingPathBriefErrorByNodeItem[node.id]}
                    onCancelReadingPath={
                      node.role === "assistant" ? handleCancelReadingPath : undefined
                    }
                    onRetryReadingPathWithLocal={
                      node.role === "assistant" ? handleRetryReadingPathWithLocal : undefined
                    }
                    onProposeReadingPathImport={
                      node.role === "assistant" ? handleProposeReadingPathImport : undefined
                    }
                    onOpenReadingPathBrief={
                      node.role === "assistant" ? handleOpenReadingPathBrief : undefined
                    }
                    onSendReadingPathToCanvas={
                      node.role === "assistant" ? handleSendReadingPathToCanvas : undefined
                    }
                    onDeepResearchSendToCanvas={
                      node.role === "assistant" ? handleDeepResearchSendToCanvas : undefined
                    }
                  />
                  {controlledAutoTagProgressByNode[node.id] && (
                    <div class="prism-ctag-progress-card">
                      <div class="prism-ctag-progress-left">
                        <span class="prism-ctag-spinner" aria-hidden="true" />
                        <span class="prism-ctag-progress-text">
                          {controlledAutoTagProgressByNode[node.id]!.detail ||
                            tr("tagTaxonomy.progressDefault")}
                        </span>
                        {controlledAutoTagProgressByNode[node.id]!.totalItems ? (
                          <span class="prism-ctag-progress-count">
                            {controlledAutoTagProgressByNode[node.id]!.completedItems ?? 0}/
                            {controlledAutoTagProgressByNode[node.id]!.totalItems}
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        class="prism-btn-mini"
                        onClick={() =>
                          handleCancelControlledAutoTag(
                            controlledAutoTagProgressByNode[node.id]!.requestId,
                            node.id,
                          )
                        }
                      >
                        {tr("common.cancel")}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
        </main>
        {showScrollToBottom && (
          <button
            type="button"
            class={`prism-scroll-bottom-btn ${isStreaming ? "is-streaming" : ""}`}
            aria-label={tr("chatNav.scrollToBottom")}
            title={tr("chatNav.scrollToBottom")}
            onClick={handleScrollToBottomClick}
          >
            <ArrowDownIcon size={15} />
          </button>
        )}
        <ChatTurnNavigator
          items={chatTurnNavItems}
          scrollContainerRef={chatScrollRef}
          onJumpToTurn={handleJumpToTurn}
        />
        <SelectionActionPopover
          containerRef={chatScrollRef}
          disabled={showCommandPalette || Boolean(lightboxImage) || tourPhase !== "closed"}
          onQuote={handleQuoteAssistantSelection}
          onExplain={handleExplainAssistantSelection}
          onSideQuestion={handleOpenSideQuestion}
        />
      </div>

      {sideQuestionState && (
        <SideQuestionDrawer
          selectedText={sideQuestionState.selectedText}
          mode={sideQuestionState.mode}
          turns={sideQuestionState.turns}
          streamingText={sideQuestionState.streamingText}
          streamingReasoning={sideQuestionState.streamingReasoning}
          isReasoningStreaming={sideQuestionState.isReasoningStreaming}
          streamingStatusPhase={sideQuestionState.streamingStatusPhase}
          streamingToolActivities={sideQuestionState.streamingToolActivities}
          streamingProposals={sideQuestionState.streamingProposals}
          streamingClarifications={sideQuestionState.streamingClarifications}
          streamingImages={sideQuestionState.streamingImages}
          streamingFiles={sideQuestionState.streamingFiles}
          isStreaming={Boolean(sideQuestionState.activeRequestId)}
          privacyBlocked={sideQuestionState.privacyBlocked}
          mcpOAuthPendingIds={mcpOAuthPendingIds}
          onAsk={handleAskSideQuestion}
          onStop={handleStopSideQuestion}
          onCopy={handleCopy}
          onContinue={handleContinueSideQuestion}
          canDeleteSavedThread={Boolean(
            sideQuestionState.sessionId &&
              chatStore.sessions[sideQuestionState.sessionId]?.nodes[
                sideQuestionState.sourceNodeId
              ]?.sideQuestions?.some((sq) => sq.id === sideQuestionState.threadId),
          )}
          onDeleteSavedThread={() =>
            handleDeleteSavedSideQuestion(
              sideQuestionState.sourceNodeId,
              sideQuestionState.threadId,
            )
          }
          onClose={handleCloseSideQuestion}
          onOpenUrl={handleOpenUrl}
          onJumpToCitation={handleJumpToCitation}
          onOpenImage={handleOpenMessageImage}
          onSaveImageToNote={handleSaveImageToNote}
          onDownloadImage={handleDownloadImage}
          onDownloadFile={handleDownloadFile}
          onSaveFileToZotero={handleSaveFileToZotero}
          onApproveProposal={handleApproveProposal}
          onRejectProposal={handleRejectProposal}
          onUndoProposal={handleUndoProposal}
          onSubmitClarification={handleSubmitClarification}
          onOpenImportedPaper={handleOpenImportedPaperStable}
          onReconnectMcpOAuth={handleReconnectMcpOAuth}
          onCancelMcpOAuth={handleCancelMcpOAuth}
          onSaveTurnToMemory={handleSaveSideTurnToMemory}
          onOpenSettings={() =>
            openSettingsWindow({
              initialTab: "providers",
              newProviderCategory: "other",
            })
          }
        />
      )}

      <footer class="prism-composer-dock">
        {privacyBlocked && (
          <div class="prism-privacy-block-banner" role="alert">
            <div class="prism-privacy-block-head">
              <ShieldCheckIcon size={14} class="prism-privacy-block-icon" />
              <span>{tr("privacy.bannerTitle")}</span>
            </div>
            <div class="prism-privacy-block-desc">
              {privacyBlocked.reason === "metadata_ambiguous"
                ? tr("privacy.bannerAmbiguousDesc", {
                    provider: privacyBlocked.providerName,
                    details: privacyBlockedDetails || privacyBlocked.providerName,
                  })
                : tr("privacy.bannerProtectedDesc", {
                    provider: privacyBlocked.providerName,
                    details: privacyBlockedDetails || privacyBlocked.providerName,
                  })}
            </div>
            <div class="prism-privacy-block-actions">
              {privacyBlockLocalChoices.length > 0 ? (
                privacyBlockLocalChoices.map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    class="prism-btn-primary"
                    onClick={() => handleSwitchToLocalAndRetryBlocked(lp)}
                  >
                    {tr("privacy.switchAndRetry", { name: lp.name })}
                  </button>
                ))
              ) : (
                <button
                  type="button"
                  class="prism-btn-primary"
                  onClick={() =>
                    openSettingsWindow({
                      initialTab: "providers",
                      newProviderCategory: "other",
                    })
                  }
                >
                  {tr("privacy.configureLocal")}
                </button>
              )}
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => openSettingsWindow({ initialTab: "usage" })}
              >
                {tr("privacy.manageRules")}
              </button>
              <button
                type="button"
                class="prism-btn-secondary"
                onClick={() => setPrivacyBlocked(null)}
              >
                {tr("common.cancel")}
              </button>
            </div>
          </div>
        )}

        {compactError && (
          <div class="prism-error-banner">
            <span>{compactError}</span>
          </div>
        )}

        <ContextBudgetBar
          items={contextItems}
          implicitTokens={implicitPaperTokens}
          conversationTokens={conversationTokens}
          effectiveTotalTokens={autoCompactContextTokens}
          maxContextTokens={effectiveMaxContext}
          autoCompactThresholdPct={autoCompactEnabled ? autoCompactThresholdPct : undefined}
          sessionTokens={sessionTotals.tokens}
          sessionCostUsd={sessionTotals.costUsd}
          showCostEstimates={showCostEstimates}
          canCompact={canCompact}
          isCompacting={isCompacting}
          onCompact={() => handleCompactContext(false)}
          onAbortCompact={abortCompacting}
          onRemove={handleRemoveContextItem}
          selectedAnnotationsCount={unattachedSelectedAnnotations.length}
          selectedAnnotationsTooltip={selectedAnnotationsTooltip}
          onAttachSelectedAnnotations={handleAttachSelectedAnnotations}
        />

        {activeSessionQueue.items.length > 0 && (
          <section
            class={`prism-queue-tray ${activeSessionQueue.pausedReason ? "is-paused" : ""}`}
            aria-label={tr("queue.trayAria")}
          >
            <div class="prism-queue-head">
              <div class="prism-queue-head-left">
                <QueueIcon size={12} class="prism-queue-head-icon" />
                <span class="prism-queue-count-label">
                  {tr("queue.headerCount", { count: activeSessionQueue.items.length })}
                </span>
                <span
                  class={`prism-queue-status-pill ${activeSessionQueue.pausedReason ? "is-paused" : "is-live"}`}
                >
                  {activeSessionQueue.pausedReason === "stopped"
                    ? tr("queue.statusPausedStopped")
                    : activeSessionQueue.pausedReason === "error"
                      ? tr("queue.statusPausedError")
                      : activeSessionQueue.pausedReason === "privacy"
                        ? tr("queue.statusPausedPrivacy")
                        : tr("queue.statusWaiting")}
                </span>
              </div>
              <div class="prism-queue-head-actions">
                {activeSessionQueue.pausedReason && !isStreaming && (
                  <button
                    type="button"
                    class="prism-queue-resume-btn"
                    disabled={!activeProvider || isCompacting}
                    title={tr("queue.sendNextTooltip")}
                    onClick={handleResumeNextQueued}
                  >
                    <SendIcon size={11} />
                    <span>{tr("queue.sendNext")}</span>
                  </button>
                )}
                <button
                  type="button"
                  class="prism-queue-clear-btn"
                  title={tr("queue.clearTooltip")}
                  onClick={handleClearSessionQueue}
                >
                  {tr("common.clear")}
                </button>
              </div>
            </div>

            <div class="prism-queue-list" role="list">
              {activeSessionQueue.items.map((item, idx) => {
                const summary = summarizeQueuedAttachments(item);
                const previewText = (item.rawText || item.displayText).replace(/\s+/g, " ").trim();
                return (
                  <div key={item.id} class="prism-queue-item" role="listitem">
                    <span class="prism-queue-index" aria-hidden="true">
                      {idx + 1}
                    </span>
                    <div class="prism-queue-item-body">
                      <span class="prism-queue-item-text" title={item.rawText || item.displayText}>
                        {previewText || tr("queue.attachmentsOnlyFallback")}
                      </span>
                      {(summary.totalCount > 0 || item.isolated || item.sampling) && (
                        <span class="prism-queue-item-meta">
                          {item.isolated && (
                            <span class="prism-queue-meta-chip">
                              {tr("isolated.composerPill")}
                            </span>
                          )}
                          {typeof item.sampling?.temperature === "number" && (
                            <span class="prism-queue-meta-chip">
                              T={item.sampling.temperature}
                            </span>
                          )}
                          {summary.commandsCount > 0 && (
                            <span class="prism-queue-meta-chip">
                              {item.attachedCommands.map((c) => c.trigger).slice(0, 2).join(" ")}
                            </span>
                          )}
                          {summary.mentionsCount > 0 && (
                            <span class="prism-queue-meta-chip">
                              @{summary.mentionsCount}
                            </span>
                          )}
                          {summary.quotesCount > 0 && (
                            <span class="prism-queue-meta-chip">
                              {tr("queue.metaQuotes", { count: summary.quotesCount })}
                            </span>
                          )}
                          {summary.imagesCount > 0 && (
                            <span class="prism-queue-meta-chip">
                              {tr("queue.metaImages", { count: summary.imagesCount })}
                            </span>
                          )}
                          {summary.filesCount > 0 && (
                            <span class="prism-queue-meta-chip">
                              {tr("queue.metaFiles", { count: summary.filesCount })}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                    <div class="prism-queue-item-actions">
                      {idx > 0 && (
                        <button
                          type="button"
                          class="prism-queue-icon-btn"
                          title={tr("queue.moveUp")}
                          aria-label={tr("queue.moveUp")}
                          onClick={() => handleMoveQueuedItemUp(item.id)}
                        >
                          <ChevronUpIcon size={11} />
                        </button>
                      )}
                      <button
                        type="button"
                        class="prism-queue-send-now-btn"
                        disabled={!activeProvider || isCompacting}
                        title={
                          isStreaming
                            ? tr("queue.sendNowInterruptTooltip")
                            : tr("queue.sendNowIdleTooltip")
                        }
                        onClick={() => handleSendQueuedItemNow(item.id)}
                      >
                        <ZapIcon size={10} />
                        <span class="prism-queue-send-now-label">{tr("sendMode.sendNowShort")}</span>
                      </button>
                      <button
                        type="button"
                        class="prism-queue-icon-btn"
                        title={tr("queue.editItem")}
                        aria-label={tr("queue.editItem")}
                        onClick={() => handleEditQueuedItem(item.id)}
                      >
                        <EditIcon size={11} />
                      </button>
                      <button
                        type="button"
                        class="prism-queue-icon-btn is-danger"
                        title={tr("queue.removeItem")}
                        aria-label={tr("queue.removeItem")}
                        onClick={() => handleRemoveQueuedItem(item.id)}
                      >
                        <CloseIcon size={11} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <QuickSkillRibbon
          skills={ecosystemState?.skills ?? []}
          visible={skillRibbonVisible}
          layout={skillRibbonLayout}
          disabled={!activeProvider || isCompacting}
          onRunSkill={handleRunRibbonSkill}
          onEditSkill={(skill) => setEditingRibbonSkill(skill)}
          onToggleVisible={(nextVisible) => {
            setSkillRibbonVisible(nextVisible);
            postToHost({
              channel: BRIDGE_CHANNEL,
              type: "ui:setSkillRibbonVisible",
              visible: nextVisible,
            });
          }}
          onToggleLayout={(nextLayout) => {
            setSkillRibbonLayout(nextLayout);
            postToHost({
              channel: BRIDGE_CHANNEL,
              type: "ui:setSkillRibbonLayout",
              layout: nextLayout,
            });
          }}
        />

        <div
          class={`prism-composer-box ${isSidebarDragOver ? "is-drag-over" : ""}`}
          data-tour-id="composer"
        >
          {isSidebarDragOver && (
            <div class="prism-composer-drop-overlay" aria-hidden="true">
              {tr("sidebar.dropOverlay")}
            </div>
          )}
          {(activeSlashCommands.length > 0 ||
            singleTurnIsolated ||
            samplingPreset !== "default") && (
            <div class="prism-slash-pills-bar">
              {singleTurnIsolated && (
                <span
                  class="prism-composer-mode-pill is-isolated"
                  title={tr("isolated.toggleDesc")}
                >
                  <span class="prism-composer-mode-dot" aria-hidden="true" />
                  <span>{tr("isolated.composerPill")}</span>
                  <button
                    type="button"
                    class="prism-pill-remove"
                    title={tr("composer.removeItem", { name: tr("isolated.composerPill") })}
                    onClick={() => setSingleTurnIsolated(false)}
                  >
                    <CloseIcon size={9} />
                  </button>
                </span>
              )}
              {samplingPreset !== "default" && (() => {
                const samplingBypassed = Boolean(
                  activeProvider &&
                    checkSamplingBypassedByReasoning({
                      profile: activeProvider,
                      capabilities: activeProvider.capabilities,
                      reasoningEffort: activeReasoningEffort,
                      apiStyle: activeProvider.apiStyle,
                    }).bypassed,
                );
                const presetTitle =
                  samplingPreset === "precise"
                    ? tr("sampling.presetPrecise")
                    : samplingPreset === "balanced"
                      ? tr("sampling.presetBalanced")
                      : tr("sampling.presetCreative");
                const tempVal = SAMPLING_PRESET_TEMPERATURES[samplingPreset].toFixed(1);
                return (
                  <span
                    class={`prism-composer-mode-pill ${samplingBypassed ? "is-bypassed" : ""}`}
                    title={
                      samplingBypassed
                        ? tr("sampling.bypassedByReasoningTooltip")
                        : `${presetTitle} (${tempVal})`
                    }
                  >
                    <span>
                      {presetTitle} {tempVal}
                    </span>
                    <button
                      type="button"
                      class="prism-pill-remove"
                      title={tr("composer.removeItem", { name: presetTitle })}
                      onClick={() => setSamplingPreset("default")}
                    >
                      <CloseIcon size={9} />
                    </button>
                  </span>
                );
              })()}
              {activeSlashCommands.map((cmd) => (
                <span
                  key={cmd.id}
                  class={`prism-slash-pill kind-${cmd.kind} ${
                    cmd.autoTriggered ? "is-auto-triggered" : ""
                  }`}
                  style={
                    cmd.kind === "skill" && cmd.color
                      ? ({ "--prism-skill-accent": cmd.color } as Record<string, string>)
                      : undefined
                  }
                  title={
                    cmd.kind === "mcp"
                      ? cmd.toolName
                        ? `${cmd.serverName ? `${cmd.serverName} · ` : ""}${cmd.label} (${cmd.trigger})`
                        : `MCP Server · ${cmd.serverName ?? cmd.label} (${cmd.trigger})`
                      : `${cmd.label} (${cmd.trigger})`
                  }
                >
                  {cmd.kind === "mcp" ? (
                    <GlobeIcon size={10} />
                  ) : cmd.color ? (
                    <span
                      class="prism-skill-color-dot"
                      style={{ backgroundColor: cmd.color }}
                      aria-hidden="true"
                    />
                  ) : (
                    <SparklesIcon size={10} />
                  )}
                  <span>
                    {cmd.kind === "mcp"
                      ? cmd.toolName
                        ? cmd.serverName
                          ? `${cmd.serverName}: ${cmd.label}`
                          : cmd.trigger
                        : `MCP · ${cmd.serverName ?? cmd.label}`
                      : cmd.trigger}
                  </span>
                  {cmd.autoTriggered && (
                    <span class="prism-slash-auto-tag">{tr("skills.autoAttachedPill")}</span>
                  )}
                  <button
                    type="button"
                    class="prism-pill-remove"
                    title={tr("composer.removeItem", { name: cmd.trigger })}
                    onClick={() => {
                      if (cmd.autoTriggered && cmd.skillId) {
                        dismissedAutoSkillIdsRef.current.add(cmd.skillId);
                      }
                      setActiveSlashCommands((prev) => prev.filter((c) => c.id !== cmd.id));
                    }}
                  >
                    <CloseIcon size={9} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <MarkdownComposer
            initialValue={pendingComposerTextRef.current}
            placeholder={placeholder}
            images={draftImages}
            maxHeightPx={260}
            resizable
            resizeDirection="top"
            persistHeightKey="prism.composerHeightPx"
            focusHandleRef={composerFocusRef}
            dropHandlerRef={composerDropHandlerRef}
            mentionCandidates={mentionResults}
            mentionLoading={mentionLoading}
            onSearchMentions={handleSearchMentions}
            onSelectMention={handleSelectMention}
            slashCommands={localizedSlashCommands}
            onSelectSlashCommand={handleSelectSlashCommand}
            onDropTextContext={handleDropTextContext}
            onDropZoteroData={handleDropZoteroData}
            onDropLocalFilePaths={handleDropLocalFilePaths}
            onDropNotice={showTransientNotice}
            onHasContentChange={setHasInputText}
            onUserEdit={handleComposerUserEdit}
            onSubmit={(opts) => handleSend(undefined, undefined, opts)}
            onEscape={
              showTuningMenu
                ? () => setShowTuningMenu(false)
                : showAttachMenu
                  ? () => setShowAttachMenu(false)
                  : showSendModeMenu
                    ? () => setShowSendModeMenu(false)
                    : isStreaming
                      ? stopStreaming
                      : undefined
            }
            onRecallPrompt={handleRecallPrompt}
            onAddImages={(items) =>
              setDraftImages((prev) => {
                const unique = deduplicateMediaAttachments(prev, items);
                return unique.length > 0 ? [...prev, ...unique] : prev;
              })
            }
            onAddFiles={handleAddExternalFiles}
            onRemoveImage={(id) => setDraftImages((prev) => prev.filter((item) => item.id !== id))}
            onXRayImage={handleXRayDraftImage}
            onOpenImage={handleOpenMessageImage}
            onOpenUrl={handleOpenUrl}
            onCopy={handleCopy}
            onJumpToCitation={handleJumpToCitation}
          />

          {pinnedModels.length > 0 && (
            <div class="prism-pinned-models-strip" role="group" aria-label={tr("pinnedModels.stripAria")}>
              {pinnedModels.map((entry) => {
                const prov = providers.find((p) => p.id === entry.providerId);
                if (!prov) return null;
                const isCur = activeProvider?.id === prov.id && activeProvider.model === entry.model;
                const badgeText = getPinnedBadgeLabel(entry.badge);
                return (
                  <button
                    key={entry.id}
                    type="button"
                    class={`prism-pinned-model-pill ${isCur ? "is-active" : ""}`}
                    title={`${prov.name} · ${entry.model}`}
                    onClick={() => {
                      postToHost({
                        channel: BRIDGE_CHANNEL,
                        type: "ui:setProviderModel",
                        profileId: prov.id,
                        model: entry.model,
                      });
                    }}
                  >
                    <StarIcon size={10} filled class="prism-pinned-model-star" />
                    <span class="prism-pinned-model-name">
                      {entry.label || formatCompactModelName(entry.model)}
                    </span>
                    {badgeText && (
                      <span class={`prism-pinned-model-badge tone-${entry.badge}`}>
                        {badgeText}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div class="prism-composer-bar">
            <div class="prism-composer-left" data-tour-id="model-controls">
              <div class="prism-provider-picker-wrap">
                <button
                  type="button"
                  class="prism-model-pill"
                  title={
                    activeProvider
                      ? `${activeProvider.name} · ${activeProvider.model}`
                      : tr("sidebar.configureProviders")
                  }
                  onClick={() => {
                    if (providers.length === 0) {
                      openSettingsWindow();
                    } else {
                      setShowEffortMenu(false);
                      setShowSendModeMenu(false);
                      setShowAttachMenu(false);
                      setShowTuningMenu(false);
                      setShowProviderMenu((v) => !v);
                    }
                  }}
                >
                  <span class={`prism-status-dot ${activeProviderReady ? "is-ready" : ""}`} />
                  <span class="prism-model-pill-text">
                    {activeProvider
                      ? formatCompactModelName(activeProvider.model)
                      : tr("sidebar.addProvider")}
                  </span>
                  <span class="prism-pill-caret" aria-hidden="true">
                    ▾
                  </span>
                </button>

                {showProviderMenu && (
                  <div class="prism-provider-popover" role="menu">
                    {(chatProviders.length > 0 ? chatProviders : providers).map((p) => {
                      const familyModels = resolveSelectorModelsForProfile(
                        p,
                        modelsByProvider[p.id],
                      );
                      return (
                        <div key={p.id} class="prism-popover-provider-group">
                          <div class="prism-popover-provider-row">
                            <button
                              type="button"
                              class={`prism-popover-option ${p.id === activeProvider?.id ? "is-active" : ""}`}
                              onClick={() => {
                                postToHost({
                                  channel: BRIDGE_CHANNEL,
                                  type: "ui:setActiveProvider",
                                  profileId: p.id,
                                });
                                setShowProviderMenu(false);
                              }}
                            >
                              <span class="prism-popover-opt-name">{p.name}</span>
                              <span class="prism-popover-opt-model">{p.model}</span>
                            </button>
                            <button
                              type="button"
                              class={`prism-popover-star-btn ${isModelRoutePinned(pinnedModels, p.id, p.model) ? "is-pinned" : ""}`}
                              title={
                                isModelRoutePinned(pinnedModels, p.id, p.model)
                                  ? tr("pinnedModels.unpinTooltip")
                                  : tr("pinnedModels.pinTooltip")
                              }
                              aria-label={
                                isModelRoutePinned(pinnedModels, p.id, p.model)
                                  ? tr("pinnedModels.unpinTooltip")
                                  : tr("pinnedModels.pinTooltip")
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                handleTogglePinModel(p, p.model);
                              }}
                            >
                              <StarIcon
                                size={11}
                                filled={isModelRoutePinned(pinnedModels, p.id, p.model)}
                              />
                            </button>
                          </div>
                          {(familyModels.length > 1 ||
                            (familyModels.length === 1 && familyModels[0] !== p.model)) && (
                            <div
                              class="prism-popover-sota-chips"
                              role="group"
                              aria-label={tr("sidebar.modelsForProvider", { name: p.name })}
                            >
                              {familyModels.map((modelId) => {
                                const isCur = p.id === activeProvider?.id && p.model === modelId;
                                const isPinned = isModelRoutePinned(pinnedModels, p.id, modelId);
                                return (
                                  <span
                                    key={modelId}
                                    class={`prism-popover-sota-chip-wrap ${isCur ? "is-active" : ""}`}
                                  >
                                    <button
                                      type="button"
                                      class={`prism-popover-sota-chip ${isCur ? "is-active" : ""}`}
                                      title={tr("sidebar.switchProviderModel", {
                                        name: p.name,
                                        model: modelId,
                                      })}
                                      onClick={() => {
                                        postToHost({
                                          channel: BRIDGE_CHANNEL,
                                          type: "ui:setProviderModel",
                                          profileId: p.id,
                                          model: modelId,
                                        });
                                        setShowProviderMenu(false);
                                      }}
                                    >
                                      {modelId}
                                    </button>
                                    <button
                                      type="button"
                                      class={`prism-popover-chip-star ${isPinned ? "is-pinned" : ""}`}
                                      title={
                                        isPinned
                                          ? tr("pinnedModels.unpinTooltip")
                                          : tr("pinnedModels.pinTooltip")
                                      }
                                      aria-label={
                                        isPinned
                                          ? tr("pinnedModels.unpinTooltip")
                                          : tr("pinnedModels.pinTooltip")
                                      }
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleTogglePinModel(p, modelId);
                                      }}
                                    >
                                      <StarIcon size={9} filled={isPinned} />
                                    </button>
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div class="prism-popover-sep" />
                    <button
                      type="button"
                      class="prism-popover-option"
                      onClick={() => {
                        postToHost({ channel: BRIDGE_CHANNEL, type: "ui:refreshAllModels" });
                        showTransientNotice("info", tr("sidebar.refreshingModels"));
                      }}
                    >
                      <span class="prism-popover-opt-name">{tr("composer.refreshModels")}</span>
                    </button>
                    <button
                      type="button"
                      class="prism-popover-option"
                      onClick={() => openSettingsWindow({ initialTab: "providers" })}
                    >
                      <span class="prism-popover-opt-name">{tr("composer.manageProviders")}</span>
                    </button>
                  </div>
                )}
              </div>

              {activeProvider && supportedEfforts.length > 0 && activeReasoningEffort && (
                <div class="prism-effort-picker-wrap">
                  <button
                    type="button"
                    class={`prism-effort-picker ${showEffortMenu ? "is-open" : ""}`}
                    aria-haspopup="menu"
                    aria-expanded={showEffortMenu}
                    title={tr("composer.reasoningEffortTooltip", {
                      level: getReasoningEffortLabel(activeReasoningEffort, resolvedLocale),
                    })}
                    onClick={() => {
                      setShowProviderMenu(false);
                      setShowSendModeMenu(false);
                      setShowAttachMenu(false);
                      setShowTuningMenu(false);
                      setShowEffortMenu((v) => !v);
                    }}
                  >
                    <ZapIcon size={11} class="prism-effort-icon" />
                    <span class="prism-effort-value">
                      {getReasoningEffortLabel(activeReasoningEffort, resolvedLocale)}
                    </span>
                    <span class="prism-pill-caret" aria-hidden="true">
                      ▾
                    </span>
                  </button>

                  {showEffortMenu && (
                    <div
                      class="prism-effort-popover"
                      role="menu"
                      aria-label={tr("composer.reasoningEffort")}
                    >
                      <div class="prism-popover-heading">{tr("composer.reasoningEffort")}</div>
                      {supportedEfforts.map((effort) => {
                        const selected = effort === activeReasoningEffort;
                        return (
                          <button
                            key={effort}
                            type="button"
                            role="menuitemradio"
                            aria-checked={selected}
                            class={`prism-popover-option ${selected ? "is-active" : ""}`}
                            onClick={() => {
                              setSelectedEffortByProvider((prev) => ({
                                ...prev,
                                [activeProvider.id]: effort,
                              }));
                              postToHost({
                                channel: BRIDGE_CHANNEL,
                                type: "ui:setReasoningEffort",
                                profileId: activeProvider.id,
                                effort,
                              });
                              setShowEffortMenu(false);
                            }}
                          >
                            <span class="prism-effort-option-row">
                              <span class="prism-popover-opt-name">
                                {getReasoningEffortLabel(effort, resolvedLocale)}
                              </span>
                              {selected && <CheckIcon size={12} class="prism-effort-check" />}
                            </span>
                            <span class="prism-popover-opt-model">
                              {getReasoningEffortHint(effort, resolvedLocale)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div class="prism-composer-right">
              <input
                ref={externalFileInputRef}
                type="file"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  void handlePickExternalFiles((e.currentTarget as HTMLInputElement).files);
                }}
              />
              {context.source === "reader" && (
                <button
                  type="button"
                  class="prism-composer-tool-btn"
                  title={tr("sidebar.capturePdfTooltip")}
                  disabled={isCompacting}
                  onClick={() =>
                    postToHost({
                      channel: BRIDGE_CHANNEL,
                      type: "ui:capturePdfViewport",
                    })
                  }
                >
                  <CropIcon size={13} />
                </button>
              )}
              <div ref={attachMenuWrapRef} class="prism-attach-menu-wrap">
                <button
                  type="button"
                  class={`prism-composer-tool-btn ${
                    showAttachMenu || draftImages.length > 0 || draftFiles.length > 0
                      ? "is-active"
                      : ""
                  }`}
                  title={tr("sidebar.attachFilesTooltip")}
                  aria-label={tr("sidebar.attachFilesAria")}
                  aria-haspopup="menu"
                  aria-expanded={showAttachMenu}
                  disabled={isCompacting}
                  onClick={() => {
                    setShowProviderMenu(false);
                    setShowEffortMenu(false);
                    setShowSendModeMenu(false);
                    setShowTuningMenu(false);
                    setShowAttachMenu((v) => !v);
                  }}
                >
                  <PlusIcon size={13} />
                </button>
                {showAttachMenu && (
                  <div
                    class="prism-attach-popover"
                    role="menu"
                    aria-label={tr("sidebar.attachFilesAria")}
                  >
                    <button
                      type="button"
                      class="prism-popover-option"
                      role="menuitem"
                      onClick={() => {
                        setShowAttachMenu(false);
                        externalFileInputRef.current?.click();
                      }}
                    >
                      <span class="prism-popover-opt-name prism-attach-opt-row">
                        <FileTextIcon size={12} />
                        <span>{tr("contextBridge.attachFilesOption")}</span>
                      </span>
                      <span class="prism-popover-opt-model">
                        {tr("contextBridge.attachFilesOptionDesc")}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="prism-popover-option"
                      role="menuitem"
                      onClick={handleAttachClipboard}
                    >
                      <span class="prism-popover-opt-name prism-attach-opt-row">
                        <ClipboardIcon size={12} />
                        <span>{tr("clipboard.attachOption")}</span>
                      </span>
                      <span class="prism-popover-opt-model">
                        {tr("clipboard.attachOptionDesc")}
                      </span>
                    </button>
                    {unattachedSelectedAnnotations.length > 0 && (
                      <button
                        type="button"
                        class="prism-popover-option"
                        role="menuitem"
                        onClick={handleAttachSelectedAnnotations}
                      >
                        <span class="prism-popover-opt-name prism-attach-opt-row">
                          <HighlighterIcon size={12} />
                          <span>
                            {unattachedSelectedAnnotations.length === 1
                              ? tr("contextBridge.attachSelectedAnnotationOption")
                              : tr("contextBridge.attachSelectedAnnotationsOption", {
                                  count: unattachedSelectedAnnotations.length,
                                })}
                          </span>
                        </span>
                        <span class="prism-popover-opt-model">
                          {selectedAnnotationsTooltip ?? tr("contextBridge.attachSelectedDesc")}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              <ComposerTuningPopover
                open={showTuningMenu}
                disabled={isCompacting}
                activeProvider={activeProvider}
                activeReasoningEffort={activeReasoningEffort}
                samplingPreset={samplingPreset}
                singleTurnIsolated={singleTurnIsolated}
                onToggleOpen={() => {
                  setShowProviderMenu(false);
                  setShowEffortMenu(false);
                  setShowSendModeMenu(false);
                  setShowAttachMenu(false);
                  setShowTuningMenu((v) => !v);
                }}
                onClose={() => setShowTuningMenu(false)}
                onChangeSamplingPreset={(preset) => setSamplingPreset(preset)}
                onToggleSingleTurnIsolated={(enabled) => setSingleTurnIsolated(enabled)}
                onOpenProviderSettings={() => openSettingsWindow({ initialTab: "providers" })}
              />
              {isStreaming && (
                <button
                  type="button"
                  class="prism-send-btn is-stop"
                  title={tr("composer.stopHint")}
                  aria-label={tr("composer.stopHint")}
                  onClick={stopStreaming}
                >
                  <StopIcon size={13} />
                </button>
              )}
              <div
                ref={sendModeWrapRef}
                class={`prism-send-split-wrap ${isStreaming ? "is-streaming" : ""} ${
                  sendWhileStreamingMode === "send_now" ? "is-send-now" : "is-queue"
                }`}
              >
                <div class="prism-send-split">
                  <button
                    type="button"
                    class="prism-send-split-main"
                    disabled={!canSubmitDraft}
                    title={
                      isStreaming
                        ? sendWhileStreamingMode === "send_now"
                          ? tr("sendMode.sendNowBtnHint")
                          : tr("sendMode.queueBtnHint", {
                              shortcut: platform === "mac" ? "⌘⇧↵" : "Ctrl+Shift+Enter",
                            })
                        : tr("composer.sendHint")
                    }
                    onClick={() => handleSend()}
                  >
                    {isStreaming ? (
                      sendWhileStreamingMode === "send_now" ? (
                        <>
                          <ZapIcon size={12} />
                          <span class="prism-send-split-label">{tr("sendMode.sendNowShort")}</span>
                        </>
                      ) : (
                        <>
                          <QueueIcon size={12} />
                          <span class="prism-send-split-label">{tr("sendMode.queueShort")}</span>
                        </>
                      )
                    ) : (
                      <SendIcon size={14} />
                    )}
                  </button>
                  <button
                    type="button"
                    class={`prism-send-split-toggle ${showSendModeMenu ? "is-open" : ""}`}
                    aria-haspopup="menu"
                    aria-expanded={showSendModeMenu}
                    aria-label={tr("sendMode.menuAria")}
                    title={tr("sendMode.menuTooltip", {
                      mode:
                        sendWhileStreamingMode === "send_now"
                          ? tr("sendMode.sendNowTitle")
                          : tr("sendMode.queueTitle"),
                    })}
                    onClick={() => {
                      setShowProviderMenu(false);
                      setShowEffortMenu(false);
                      setShowAttachMenu(false);
                      setShowSendModeMenu((v) => !v);
                    }}
                  >
                    <span aria-hidden="true">▾</span>
                  </button>
                </div>

                {showSendModeMenu && (
                  <div
                    class="prism-send-mode-popover"
                    role="menu"
                    aria-label={tr("sendMode.menuAria")}
                  >
                    <div class="prism-popover-heading">{tr("sendMode.menuHeading")}</div>
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={sendWhileStreamingMode === "queue"}
                      class={`prism-popover-option ${sendWhileStreamingMode === "queue" ? "is-active" : ""}`}
                      onClick={() => handleChangeSendWhileStreamingMode("queue")}
                    >
                      <span class="prism-effort-option-row">
                        <span class="prism-popover-opt-name prism-send-mode-opt-title">
                          <QueueIcon size={12} />
                          <span>{tr("sendMode.queueTitle")}</span>
                          <span class="prism-send-mode-default-badge">{tr("common.default")}</span>
                        </span>
                        {sendWhileStreamingMode === "queue" && (
                          <CheckIcon size={12} class="prism-effort-check" />
                        )}
                      </span>
                      <span class="prism-popover-opt-model">{tr("sendMode.queueDesc")}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={sendWhileStreamingMode === "send_now"}
                      class={`prism-popover-option ${sendWhileStreamingMode === "send_now" ? "is-active" : ""}`}
                      onClick={() => handleChangeSendWhileStreamingMode("send_now")}
                    >
                      <span class="prism-effort-option-row">
                        <span class="prism-popover-opt-name prism-send-mode-opt-title">
                          <ZapIcon size={12} />
                          <span>{tr("sendMode.sendNowTitle")}</span>
                        </span>
                        {sendWhileStreamingMode === "send_now" && (
                          <CheckIcon size={12} class="prism-effort-check" />
                        )}
                      </span>
                      <span class="prism-popover-opt-model">{tr("sendMode.sendNowDesc")}</span>
                    </button>
                    {isStreaming && canSubmitDraft && (
                      <>
                        <div class="prism-popover-sep" />
                        <button
                          type="button"
                          class="prism-popover-option"
                          onClick={() => {
                            setShowSendModeMenu(false);
                            handleSend(undefined, undefined, {
                              forceMode: sendWhileStreamingMode === "queue" ? "send_now" : "queue",
                            });
                          }}
                        >
                          <span class="prism-popover-opt-name prism-send-mode-opt-title">
                            {sendWhileStreamingMode === "queue" ? (
                              <>
                                <ZapIcon size={12} />
                                <span>{tr("sendMode.oneOffSendNow")}</span>
                              </>
                            ) : (
                              <>
                                <QueueIcon size={12} />
                                <span>{tr("sendMode.oneOffQueue")}</span>
                              </>
                            )}
                          </span>
                          <span class="prism-popover-opt-model">
                            {sendWhileStreamingMode === "queue"
                              ? tr("sendMode.oneOffSendNowHint", {
                                  shortcut: platform === "mac" ? "⌘⇧↵" : "Ctrl+Shift+Enter",
                                })
                              : tr("sendMode.oneOffQueueHint")}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </footer>
        </>
      )}

      {pendingDeleteSession && (
        <div
          class="prism-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={tr("modal.deleteAria")}
          onClick={() => setPendingDeleteSession(null)}
        >
          <div class="prism-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 class="prism-modal-title">
              {pendingDeleteSession.deleteAll
                ? tr("modal.deleteAllTitle")
                : tr("modal.deleteSessionTitle")}
            </h3>
            <p class="prism-modal-desc">
              {pendingDeleteSession.deleteAll
                ? tr("modal.deleteAllDesc", {
                    title: pendingDeleteSession.title,
                    count: pendingDeleteSession.nodeCount,
                  })
                : pendingDeleteSession.isLastSession
                  ? tr("modal.deleteSingleLastDesc", {
                      title: pendingDeleteSession.title,
                      count: pendingDeleteSession.nodeCount,
                    })
                  : tr("modal.deleteSingleDesc", {
                      title: pendingDeleteSession.title,
                      count: pendingDeleteSession.nodeCount,
                    })}
            </p>
            <div class="prism-modal-actions">
              <button
                type="button"
                class="prism-btn-mini"
                onClick={() => setPendingDeleteSession(null)}
              >
                {tr("common.cancel")}
              </button>
              <button
                type="button"
                class="prism-btn-mini is-danger"
                onClick={handleConfirmDeleteSession}
              >
                {tr("modal.deleteConfirm")}
              </button>
            </div>
          </div>
        </div>
      )}

      <ImageLightbox
        image={lightboxImage}
        galleryItems={lightboxGallery?.items}
        galleryIndex={lightboxGallery?.activeIndex}
        onClose={() => {
          setLightboxImage(null);
          setLightboxGallery(null);
        }}
        onSaveToNote={handleSaveImageToNote}
        onDownloadImage={handleDownloadImage}
        onOpenInWindow={(img, currentIdx) =>
          openVisualPreviewWindow({
            src: img.src,
            title: img.alt,
            rawSvg: img.rawSvg,
            kind: img.kind ?? "image",
            model: img.model,
            provider: img.provider,
            itemKey: context.itemKey,
            items: lightboxGallery?.items.map((item) => ({
              src: item.src,
              title: item.alt,
              rawSvg: item.rawSvg,
              kind: item.kind ?? "image",
              model: item.model,
              provider: item.provider,
              itemKey: context.itemKey,
            })),
            activeIndex: currentIdx ?? lightboxGallery?.activeIndex ?? 0,
          })
        }
      />

      <CommandPaletteModal
        open={showCommandPalette}
        items={commandPaletteItems}
        isMac={platform === "mac"}
        onClose={() => setShowCommandPalette(false)}
        onSelect={handleSelectCommandPaletteItem}
      />

      <DiagnosticsReportModal
        open={showDiagnosticsModal}
        loading={diagnosticsLoading}
        report={diagnosticsReport}
        onClose={() => setShowDiagnosticsModal(false)}
        onRefresh={() => {
          setDiagnosticsLoading(true);
          postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getDiagnosticsReport" });
        }}
        onCopy={(markdown) => handleCopy(markdown)}
        onOpenFeedback={() => openSettingsWindow({ initialTab: "feedback" })}
      />

      <CollectionMemoryDrawer
        open={memoryDrawerOpen}
        store={collectionMemory}
        libraryCollections={libraryCollections}
        initialCollectionKey={memoryDrawerInitialColKey}
        initialDrafts={memoryDrawerInitialDrafts}
        activePaperCollectionKeys={context.itemCollectionKeys ?? []}
        onClose={() => {
          setMemoryDrawerOpen(false);
          setMemoryDrawerInitialDrafts(null);
        }}
        onUpdateHubSettings={handleUpdateCollectionMemoryHubSettings}
        onSync={() => {
          postToHost({ channel: BRIDGE_CHANNEL, type: "ui:loadCollectionMemory", forceSync: true });
        }}
        onUpsertItems={handleUpsertCollectionMemoryItems}
        onDeleteItem={handleDeleteCollectionMemoryItem}
        onToggleHubEnabled={handleToggleCollectionMemoryHubEnabled}
        onToggleGlobalEnabled={(enabled) => {
          setCollectionMemory((prev) => ({ ...prev, globalEnabled: enabled }));
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:toggleCollectionMemoryGlobalEnabled",
            enabled,
          });
        }}
        onExportHub={handleExportCollectionMemory}
        onJumpToSource={(target) => {
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:jumpToCitation",
            citation: {
              id: `mem-${target.itemKey}-${target.pageNumber ?? 1}`,
              itemKey: target.itemKey,
              libraryID: target.libraryID,
              pageNumber: target.pageNumber ?? 1,
              pageIndex: Math.max(0, (target.pageNumber ?? 1) - 1),
              quoteSnippet: "",
              label: target.pageNumber ? `p. ${target.pageNumber}` : target.itemKey,
            },
          });
        }}
      />

      <DeepResearchModal
        open={deepResearchModalOpen}
        preset={deepResearchPreset}
        collections={deepResearchCollections}
        planLoading={deepResearchPlanLoading}
        preparedPlan={deepResearchPreparedPlan}
        planError={deepResearchPlanError}
        planPrivacyBlocked={deepResearchPlanPrivacyBlocked}
        onClose={() => {
          deepResearchPlanReqIdRef.current = null;
          setDeepResearchPlanLoading(false);
          setDeepResearchModalOpen(false);
        }}
        onRequestPlan={handleRequestDeepResearchPlan}
        onLaunchRun={startDeepResearchTurn}
      />

      {editingRibbonSkill && (
        <SkillEditorModal
          skill={editingRibbonSkill}
          platform={platform}
          onClose={() => setEditingRibbonSkill(null)}
          onSave={(saved) => {
            postToHost({ channel: BRIDGE_CHANNEL, type: "ui:saveSkill", skill: saved });
            setEditingRibbonSkill(null);
          }}
          onSaveAndRun={(saved) => {
            setEditingRibbonSkill(null);
            postToHost({ channel: BRIDGE_CHANNEL, type: "ui:saveAndRunSkill", skill: saved });
          }}
        />
      )}

      <WelcomeTourOverlay
        phase={tourPhase}
        version={appVersion || undefined}
        platform={platform}
        toggleShortcut={toggleShortcut}
        hasProvider={providers.length > 0}
        onStartTour={() => setTourPhase("tour")}
        onComplete={() => {
          setTourPhase("closed");
          postToHost({
            channel: BRIDGE_CHANNEL,
            type: "ui:setTourCompleted",
            completed: true,
          });
        }}
        onOpenSettings={(opts) => openSettingsWindow(opts)}
      />
    </div>
    </I18nProvider>
  );
}
