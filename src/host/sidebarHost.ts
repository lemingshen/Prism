import {
  decomposeMcpSafetyPolicy,
  parseAgentApprovalPolicyPref,
  sanitizeAgentApprovalPolicy,
  shouldAutoExecuteOperation,
} from "../core/agentApproval";
import {
  applyCompletedStreamToStore,
  applyFailedStreamToStore,
  materializeEphemeralMediaOnStore,
  overlayActiveStreamOnStore,
  toActiveStreamSnapshot,
  upsertClarificationList,
  upsertProposalList,
  upsertToolActivity,
  type ActiveStreamState,
} from "../core/chat/activeStream";
import {
  DEFAULT_SEND_WHILE_STREAMING_MODE,
  sanitizeSendWhileStreamingMode,
} from "../core/chat/messageQueue";
import {
  attachProposalToNodeInStore,
  buildLlmHistoryFromPath,
  deleteSessionsFromStore,
  getPathToNode,
  reconcileStoreProposals,
  renameSessionInStore,
  replaceProposalInStore,
  toggleSessionPin,
} from "../core/chat/tree";
import {
  buildCitationGroundingPrompt,
  buildInlineCitationClosingPrompt,
  buildNativePdfCitationPrompt,
  extractStructuredCitations,
  findBestPageMatchInBundle,
  pickBestSentenceFromExcerpt,
  stripStreamingCitationsBlock,
  type DefaultActivePaperAnchor,
  type EvidenceSource,
} from "../core/citations";
import { PLUGIN_REF } from "../core/config";
import {
  buildProactiveClarificationPromptHint,
  detectProactiveClarificationCue,
  normalizeClarificationAnswers,
} from "../core/clarification";
import {
  classifyExternalFile,
  combineAnnotationTextAndComment,
  decodeFileUrlToLocalPath,
  extractPageNumberFromText,
  isExternalFileDragTypes,
  isLikelyTextBytes,
  parseZoteroHtmlAnnotations,
  parseZoteroUriTargets,
  shouldBlockLibraryTabSwitchDuringExternalFileDrag,
  type ParsedZoteroHtmlAnnotation,
} from "../core/dropParser";
import {
  buildImageExportFileName,
  detectImageFormat,
  parseImageDataUrl,
} from "../core/imageExport";
import { isInChatFindShortcut } from "../core/inChatFind";
import { extractBytesFromHttpResponse } from "../core/libraryMutations";
import {
  LOAD_MCP_TOOLS_NAME,
  resolveDeferredMcpToolsToLoad,
  selectMcpToolsForTurn,
} from "../core/mcpToolSelector";
import { convertPdfBytesToMarkdownPages } from "../core/pdf2mdAdapter";
import { adaptMessagesForModelCapabilities } from "../core/providers/adapters";
import {
  buildPromptCacheKey,
  clampAutoCompactThresholdPct,
  clampFontSize,
  clampMaxToolSteps,
  clampUiFontSize,
  DEFAULT_AUTO_COMPACT_THRESHOLD_PCT,
  lookupModelContextWindow,
  NATIVE_SERVER_TOOL_LABELS,
  resolveApiStyle,
  isModelImageGenerationCapable,
  resolveEffectiveContextTokens,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import {
  evictUploadedFileByRemoteId,
  evictUploadedFileCache,
  prepareProviderPdfDocument,
  prepareProviderSandboxFiles,
  type PreparedProviderPdf,
  type PreparedSandboxFile,
} from "../core/providers/fileUpload";
import {
  cleanupGeminiExplicitCaches,
  estimatePdfDocumentTokens,
  evictGeminiExplicitCache,
  prepareGeminiExplicitCache,
  type PreparedGeminiExplicitCache,
} from "../core/providers/geminiContextCache";
import {
  encodeTaskRouteValue,
  materializeProfileWithModel,
  parseTaskRouteValue,
  resolveProviderForTask,
  selectAutoRouteForChatTurn,
} from "../core/providers/routing";
import {
  canonicalizeWebSourceUrl,
  compactConversationWithProvider,
  deduplicateWebSources,
  fetchProviderModels,
  generateImageWithProvider,
  ProviderRequestError,
  runChatWithTools,
  testProviderConnection,
  type FetchLike,
  type ProviderRuntime,
} from "../core/providers/client";
import { redactSecrets } from "../core/redact";
import {
  extractHttpUrlsFromText,
  isExplicitExternalSearchQuery,
} from "../core/externalDiscovery";
import {
  resolveUiLocale,
  sanitizeUiLocalePreference,
  t,
  type ResolvedUiLocale,
  type UiLocalePreference,
} from "../core/i18n";
import {
  buildCollectionPaths,
  formatCollectionHierarchyTree,
} from "../core/libraryMutations";
import {
  buildPersonaAndLanguageSystemPrompt,
  parseResearchPersonaPref,
  resolveTargetResponseLanguage,
  resolveTargetTranslationLanguage,
  sanitizeResearchPersonaConfig,
} from "../core/persona";
import {
  buildSideQuestionMessages,
  formatAttachedQuoteForPrompt,
} from "../core/selectionSideQuestion";
import {
  buildSecretFreeSettingsBackup,
  buildSettingsBackupImportPreview,
  mergeImportedProviders,
  parseSettingsBackup,
} from "../core/settingsBackup";
import {
  buildMcpSlashCommandCandidates,
  extractExplicitSlashInvocations,
  resolveSkillTemplateVariables,
} from "../core/skills";
import {
  parseLibraryActionsPref,
  renderLibraryActionPrompt,
  sanitizeLibraryActionsConfig,
  serializeLibraryActionsPref,
} from "../core/libraryActions";
import { parseStarterPromptsPref, sanitizeStarterPrompts } from "../core/starterPrompts";
import {
  buildWebAiHandoffPrompt,
  buildWebAiTargetUrl,
  getWebAiTargetLabel,
  parseWebAiHandoffPref,
  sanitizeWebAiHandoffConfig,
  type WebAiHandoffPaper,
} from "../core/webAiHandoff";
import {
  BRIDGE_CHANNEL,
  WORKSPACE_STORE_KEY,
  type AgentApprovalPolicyConfig,
  type ApprovalProposal,
  type AttachedMentionContext,
  type ChatHistoryAttachmentFilter,
  type ChatHistorySortBy,
  type ChatScope,
  type ChatStreamRequest,
  type CitationAnchor,
  type ClarificationAnswer,
  type ClarificationRequest,
  type CompactContextRequest,
  type ExtractionTableState,
  type GeneratedFileOutput,
  type GeneratedImageOutput,
  type HostToUiMessage,
  type LibraryCollectionOption,
  type LibraryContextAction,
  type LibraryContextActionsConfig,
  type ToolActivityRecord,
  type ToolDefinition,
  type LlmChatMessage,
  type MentionCandidate,
  type NativeServerToolKind,
  type PaperChatStore,
  type PdfOcrStatusSnapshot,
  type ProviderCategory,
  type ProviderSaveInput,
  type ReadingContextSnapshot,
  type ReasoningEffort,
  type CollectionMemoryDraftInput,
  type CollectionMemoryStore,
  type ResearchPersonaConfig,
  type SendWhileStreamingMode,
  type SettingsTabId,
  type SkillRibbonLayout,
  type SpendDashboardSnapshot,
  type StarterPromptItem,
  type StorageMode,
  type StreamStatusPhase,
  type TaskRoutingConfig,
  type UiSourceKind,
  type UiToHostMessage,
  type UpdateCheckState,
  type VisualPreviewPayload,
  type WebAiHandoffConfig,
  type WebAiTargetId,
  type XRayKind,
  type XRayRunRequest,
} from "../core/types";
import {
  createUuid,
  DEFAULT_TOGGLE_SHORTCUT,
  estimateTokens,
  formatShortcutLabel,
  isToggleSidebarShortcut,
  normalizeShortcutSpec,
} from "../core/uiHelpers";
import { getPref, observePref, setPref } from "../utils/prefs";
import { buildAcademicCopyPayload } from "./academicExportHost";
import { annotationManager } from "./annotationManager";
import {
  BUILTIN_ZOTERO_TOOLS,
  executeBuiltinZoteroTool,
  GENERATE_IMAGE_TOOL,
} from "./builtinTools";
import {
  buildZoteroOpenPdfUri,
  formatHighlightsOutlinePrompt,
  MAX_OUTLINE_HIGHLIGHTS,
  normalizeAnnotationColorName,
  parseZoteroOpenPdfUri,
} from "../core/highlightsOutline";
import {
  parsePinnedModelsPref,
  reconcilePinnedModelsWithProviders,
  sanitizePinnedModels,
} from "../core/pinnedModels";
import { chatSearchIndexManager } from "./chatSearchIndexManager";
import {
  computeTitleSimilarity,
  normalizeGraphDoi,
  normalizeGraphTitle,
} from "../core/citationGraph";
import {
  getSmartFallbackPolicyForSkills,
  resolveSmartContextFallback,
  type SmartContextFallbackResult,
} from "../core/contextFallback";
import {
  chatStoreManager,
  PRISM_BRIEF_TAG,
  PRISM_CHAT_FILENAME,
  PRISM_CHAT_MEDIA_PREFIX,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { citationGraphManager } from "./citationGraphManager";
import { readOsClipboardSnapshot, readOsClipboardTextOnly } from "./clipboardBridge";
import { contradictionRadarManager } from "./contradictionRadarManager";
import { detectReadingContext, hasCachedDetectedCodeRepo } from "./contextDetector";
import { errorReporterHost } from "./errorReporterHost";
import { extractionManager } from "./extractionManager";
import { providerFileCacheManager } from "./providerFileCacheManager";
import {
  buildFeedbackMetaSnapshot,
  launchMailtoSafely,
  submitUserFeedback,
} from "./feedbackHost";
import { collectLiveDiagnosticsReport } from "./diagnosticsHost";
import { sanitizeSamplingParameters } from "../core/sampling";
import { getWebSearchConfigSummary, saveWebSearchConfig } from "./externalDiscovery";
import { buildWorkspaceChatSynthesisPrompt } from "../core/researchCanvas";
import { fieldPulseManager } from "./fieldPulseManager";
import { researchCanvasManager } from "./researchCanvasManager";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import {
  extractCompactInlineSourceUrls,
  injectInlineWebSourceMarkers,
} from "../core/webSourceMarkers";
import { bilingualReaderManager } from "./bilingualReaderManager";
import { resolvePaperDiffOrder } from "../core/paperDiff";
import { codeBridgeManager } from "./codeBridgeManager";
import { paperDiffManager } from "./paperDiffManager";
import { libraryHygieneManager } from "./libraryHygieneManager";
import { guidedReadManager } from "./guidedReadManager";
import { collectionMemoryManager } from "./collectionMemoryManager";
import { readingPathManager } from "./readingPathManager";
import { tagTaxonomyManager } from "./tagTaxonomyManager";
import { researchGapsManager } from "./researchGapsManager";
import { deepResearchManager } from "./deepResearchManager";
import { mathTableAuditManager } from "./mathTableAuditManager";
import { mcpClientManager } from "./mcpClientManager";
import { mcpOAuthManager } from "./mcpOAuthManager";
import { inboundMcpServer } from "./mcpServer";
import {
  buildMentionCandidateFromCollection,
  buildMentionCandidateFromItem,
  hydrateMentionsForSystemPrompt,
  searchLibraryMentions,
} from "./mentionSearch";
import { paperTriageManager } from "./paperTriageManager";
import {
  captureAnnotationCropImage,
  captureCurrentReaderPageImage,
  saveImageAsZoteroNote,
  type ReaderAnnotationLike,
  type ZoteroReaderLike,
} from "./pdfCropCapture";
import {
  findReaderForAttachment,
  getReaderPageInfo,
  getReaderPdfViewerWindow,
  getReaderSelectedAnnotations,
} from "./readerAccess";
import { jumpToCitationAndHighlight } from "./pdfJumpAndHighlight";
import { pdfOcrManager } from "./pdfOcrManager";
import {
  buildTurnEvidenceCatalog,
  extractPaperBundle,
  readPdfAttachmentBytes,
  type RawPdfAttachmentData,
} from "./pdfTextIndex";
import {
  evaluateChatPrivacyForProvider,
  evaluatePrivacyForZoteroTargets,
  getPrivacyGuardConfig,
  savePrivacyGuardConfig,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { semanticIndexManager } from "./semanticIndexManager";
import { benchmarkExplorerManager } from "./benchmarkExplorerManager";
import { slidesStudioManager } from "./slidesStudioManager";
import {
  cleanUserInputForTemplate,
  collectActiveNoteEditorContext,
  collectSkillTemplateContext,
  extractLastAssistantReplyText,
  previewSkillPrivacyItemTargets,
  readLivePdfReaderSelection,
} from "./skillContextResolver";
import { skillsManager } from "./skillsManager";
import { readZoteroTheme, watchZoteroTheme } from "./themeSync";
import { updateCheckerHost } from "./updateCheckerHost";
import { usageLedgerManager } from "./usageLedgerManager";
import { xrayLensManager } from "./xrayLensManager";
import {
  encodeBase64,
  formatZoteroError,
  isLocalEndpointUrl,
  promptOpenTextFileCrossVersion,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";
import {
  discoverWindowLibraryViewTargets,
  isLibraryTabActive,
  isLibraryTabId,
  matchesActiveLibraryView,
  resolveLibraryViewDom,
  selectLibraryTab,
  type ResolvedLibraryViewDom,
  type ZoteroLibraryViewLike,
  type ZoteroPaneLike,
  type ZoteroTabsLike,
} from "./zotero11Compat";

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const HOST_STYLE_ID = "prism-host-styles";

type SlotKind = "reader" | "library";

interface CollapsibleElement extends HTMLElement {
  collapsed?: boolean;
}

interface ZoteroHostWindow extends Window {
  Zotero_Tabs?: ZoteroTabsLike;
  ZoteroPane?: ZoteroPaneLike;
  ZoteroContextPane?: {
    collapsed: boolean;
    update?: () => void;
  };
}

interface PanelSlot {
  slotKey: string;
  domIdSuffix: string;
  kind: SlotKind;
  libraryView?: ZoteroLibraryViewLike | null;
  tabId?: string | null;
  sidenav: HTMLElement;
  nativeDeck: HTMLElement;
  paneContainer: HTMLElement;
  paneHost: HTMLElement;
  iframe: HTMLIFrameElement | null;
  divider: HTMLDivElement;
  wrapper: HTMLDivElement;
  button: HTMLDivElement;
  active: boolean;
  uiReady: boolean;
  wasCollapsedBeforeOpen: boolean;
  loadedStoreKey?: string;
  loadedScope?: ChatScope;
  loadedLibraryID?: number;
  hydratedMediaKeys?: Set<string>;
  lastStoreFingerprint?: string;
  missedLiveStreamDeltas?: boolean;
  disposers: Array<() => void>;
}

function decodeBase64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function detectPlatform(): "mac" | "win" | "linux" {
  if (typeof Zotero !== "undefined") {
    if (Zotero.isMac) return "mac";
    if (Zotero.isWin) return "win";
  }
  return "linux";
}

function getHostStylesCss(): string {
  return `
    item-pane-sidenav .prism-sidenav-btn {
      background-image: url("chrome://${PLUGIN_REF}/content/icons/toolbar-icon.svg");
      background-size: 20px 20px;
      background-repeat: no-repeat;
      background-position: center;
      fill: var(--accent-blue, #4072e5);
      stroke: var(--accent-blue, #4072e5);
      -moz-context-properties: fill, fill-opacity, stroke, stroke-opacity;
      cursor: pointer;
    }
    item-pane-sidenav:not([no-context-notes]) .prism-sidenav-divider {
      display: none !important;
    }
    item-pane-sidenav.prism-chat-active .prism-sidenav-wrapper {
      border-radius: 5px;
      background-color: var(--fill-quinary);
    }
    item-pane-sidenav.prism-chat-active .highlight-notes-active,
    item-pane-sidenav.prism-chat-active .highlight-notes-inactive {
      background-color: transparent !important;
    }
    .prism-pane-host {
      display: none;
      flex-direction: column;
      flex: 1 1 0;
      min-width: 0;
      min-height: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--material-sidepane, var(--color-sidepane, #f2f2f2));
      pointer-events: auto;
    }
    .prism-pane-host[data-active="true"] {
      display: flex;
    }
    [collapsed]:not([collapsed="false"]) .prism-pane-host {
      display: none !important;
    }
    .prism-sidebar-frame {
      border: 0;
      width: 100%;
      height: 100%;
      flex: 1 1 auto;
      display: block;
      background: transparent;
    }
  `;
}

export class SidebarHost {
  private readonly win: ZoteroHostWindow;
  private readonly doc: Document;
  private readonly isMac: boolean;
  private readonly bridgeToken: string = createUuid();

  private styleEl: Element | null = null;
  private readonly slots = new Map<string, PanelSlot>();
  private settingsWin: Window | null = null;
  private historyWin: Window | null = null;
  private extractionWin: Window | null = null;
  private extractionViewerWin: Window | null = null;
  private graphWin: Window | null = null;
  private slidesWin: Window | null = null;
  private pendingSlidesLaunch: {
    itemKeys?: string[];
    libraryID?: number;
    focusHint?: string;
    seedContextSummary?: string;
    deckId?: string;
  } | null = null;
  private benchmarkWin: Window | null = null;
  private pendingBenchmarkLaunch: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    focusHint?: string;
    sourceLabel?: string;
    matrixSnapshot?: ExtractionTableState;
    datasetId?: string;
  } | null = null;
  private fieldPulseWin: Window | null = null;
  private pendingFieldPulseLaunch: {
    collectionKey?: string;
    autoScan?: boolean;
  } | null = null;
  private canvasWin: Window | null = null;
  private pendingCanvasSeed: import("../core/types").ResearchCanvasSeedPayload | null = null;
  private pendingGraphPreset: {
    seedItemKeys?: string[];
    collectionKey?: string;
    mode?: import("../core/types").CitationGraphMode;
    selectionMode?: "selected" | "active" | "collection";
  } | null = null;
  private currentExtractionViewerTableId: string | null = null;
  private currentExtractionViewerTitle: string | null = null;
  private previewWin: Window | null = null;
  private updatePromptWin: Window | null = null;
  private startupUpdateTimer: number | null = null;
  private isUnmounted = false;
  private pendingVisualPreview: VisualPreviewPayload | null = null;
  private historyRefreshTimer: number | null = null;
  private lastHistoryQuery: {
    query: string;
    filter: ChatHistoryAttachmentFilter;
    sortBy: ChatHistorySortBy;
  } = {
    query: "",
    filter: "all",
    sortBy: "recent",
  };
  private readonly activeRequests = new Map<string, AbortController>();
  private readonly activeStreams = new Map<string, ActiveStreamState>();
  private readonly activeSideStreams = new Map<string, AbortController>();
  private readonly pendingClarifications = new Map<
    string,
    {
      request: ClarificationRequest;
      replyWin: Window;
      streamRun: ActiveStreamState | null;
      resolve: (resolution: {
        id: string;
        status: "answered" | "skipped" | "cancelled";
        answers: ClarificationAnswer[];
      }) => void;
    }
  >();
  private readonly pendingProposalApprovals = new Map<
    string,
    {
      requestId: string;
      proposalId: string;
      streamRun: ActiveStreamState | null;
      resolve: (proposal: ApprovalProposal | null) => void;
    }
  >();
  private readonly pendingStreamSaves = new Map<string, Promise<void>>();
  private readonly pdfMarkdownCache = new Map<string, { totalPages: number; markdown: string }>();
  private readonly modelsByProvider = new Map<string, string[]>();
  private modelsRefreshPromise: Promise<void> | null = null;
  private mountRetryTimer: number | null = null;
  private pollTimer: number | null = null;
  private contextRefreshTimer: number | null = null;
  private notifierId: string | null = null;
  private externalSyncTimer: number | null = null;
  private readonly pendingExternalSyncStoreKeys = new Set<string>();
  private pendingExternalSyncSawDelete = false;
  private lastContextKey = "";
  private lastActivePaperKey: string | null = null;
  private ocrInspectTimer: number | null = null;
  private ocrInspectSeq = 0;
  private ocrInspectAbort: AbortController | null = null;
  private codeRepoInspectTimer: number | null = null;
  private codeRepoInspectSeq = 0;
  private codeRepoInspectAbort: AbortController | null = null;
  private readonly loadStoreSeqByWin = new WeakMap<Window, number>();
  private readonly pendingDeltaBuffers = new Map<
    string,
    {
      replyWin: Window;
      storeKey?: string;
      textDelta: string;
      reasoningDelta: string;
      timer: number | null;
    }
  >();
  private pendingOcrTriggerItemKey: { itemKey: string; libraryID?: number } | null = null;
  private externalFileDragActiveUntil = 0;
  private isHoveringTabBarDuringDrag = false;
  private tabDragGuardBound = false;

  private pendingSelections: Array<{
    text: string;
    pageNumber: number | null;
    itemKey: string | null;
    attachmentKey: string | null;
    sourceKind?: "reader" | "assistant" | "annotation";
    annotationKey?: string;
    annotationColor?: string;
    annotationType?: string;
    comment?: string;
    autoPrompt?: string;
    focusInput?: boolean;
    sendImmediately?: boolean;
  }> = [];

  private pendingMentions: Array<{
    mention: MentionCandidate;
    switchScope?: ChatScope;
    focusInput?: boolean;
  }> = [];

  private pendingMedia: {
    mimeType: string;
    dataBase64: string;
    name: string;
    caption?: string;
    pdfCropRef?: {
      attachmentKey: string;
      pageIndex: number;
      rect: [number, number, number, number];
    };
    autoPrompt?: string;
    sendImmediately?: boolean;
  } | null = null;

  private pendingXRayFromReader: {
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
  } | null = null;

  private pendingMultiPaperCompare: {
    mentions: MentionCandidate[];
    totalSelected: number;
    cappedAt: number;
    suggestedPrompt: string;
  } | null = null;

  private pendingLibraryAction: {
    actionId: string;
    label: string;
    prompt: string;
    skillId?: string;
    sendImmediately: boolean;
    targetStoreKey: string;
    mentions: MentionCandidate[];
    totalSelected: number;
    cappedAt: number;
  } | null = null;

  private pendingRunSkillId: string | null = null;

  private pendingContradictionPreset: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    focusQuery?: string;
    sourceLabel?: string;
    matrixHints?: import("../core/types").ContradictionRadarMatrixHint[];
    targetStoreKey: string;
    mentions: MentionCandidate[];
  } | null = null;

  private pendingMathAuditPreset: {
    itemKey?: string;
    libraryID?: number;
    focusHint?: string;
  } | null = null;

  private pendingToyReproPreset: {
    itemKey?: string;
    libraryID?: number;
    focusHint?: string;
  } | null = null;

  private pendingCodeBridgePreset: {
    itemKey?: string;
    libraryID?: number;
    repoUrl?: string;
    focusHint?: string;
  } | null = null;

  private pendingPaperDiffPreset: {
    baseItemKey: string;
    targetItemKey: string;
    baseLibraryID?: number;
    targetLibraryID?: number;
    focusHint?: string;
    targetStoreKey: string;
    mentions: AttachedMentionContext[];
  } | null = null;

  private pendingOpenCollectionMemory: {
    collectionKey?: string;
    collectionName?: string;
    draft?: CollectionMemoryDraftInput;
    drafts?: CollectionMemoryDraftInput[];
  } | null = null;

  private pendingResearchGapsPreset: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    focusQuery?: string;
    sourceLabel?: string;
    matrixHints?: import("../core/types").ContradictionRadarMatrixHint[];
    targetStoreKey: string;
    mentions: AttachedMentionContext[];
  } | null = null;

  private pendingPreprintUpgradePreset: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    sourceLabel?: string;
    targetStoreKey: string;
    mentions: AttachedMentionContext[];
  } | null = null;

  private pendingReadingQueuePreset: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    sourceLabel?: string;
    targetStoreKey: string;
    mentions: AttachedMentionContext[];
  } | null = null;

  private pendingGuidedReadPreset: {
    itemKey: string;
    libraryID?: number;
    paperTitle?: string;
    focusHint?: string;
    targetStoreKey: string;
    mentions?: AttachedMentionContext[];
  } | null = null;

  private pendingReadingPathPreset: {
    itemKey: string;
    libraryID?: number;
    paperTitle?: string;
    focusHint?: string;
    targetStoreKey: string;
    mentions?: AttachedMentionContext[];
  } | null = null;

  private pendingControlledAutoTagPreset: {
    itemKeys: string[];
    libraryID?: number;
    sourceLabel?: string;
    mentions?: import("../core/types").MentionCandidate[];
    userInstruction?: string;
  } | null = null;

  private pendingDeepResearchPreset: import("../core/types").DeepResearchLauncherPreset | null =
    null;

  private bilingualReaderOpen = false;

  private pendingPaperTriagePreflight: import("../core/types").PaperTriagePreflightPayload | null =
    null;

  private pendingHighlightsOutline: {
    prompt: string;
    sourceLabel: string;
    highlightCount: number;
    paperCount: number;
    targetStoreKey: string;
    mentions: MentionCandidate[];
  } | null = null;

  private pendingExtractionPreset: {
    selectionMode?: "selected" | "active" | "keep";
    preselectedItemKeys?: string[];
  } | null = null;

  private pendingExtractionViewerState: {
    table?: ExtractionTableState;
    tableId?: string;
    viewMode?: "rows" | "columns";
    showInlineQuotes?: boolean;
    expandAllCells?: boolean;
    compactDensity?: boolean;
    filterQuery?: string;
  } | null = null;

  private pendingSettingsPreset: {
    tab?: SettingsTabId;
    newProviderCategory?: ProviderCategory;
    anchorId?: string;
    openAddLibraryAction?: boolean;
  } | null = null;

  private pendingHistoryPreset: {
    filter?: ChatHistoryAttachmentFilter;
  } | null = null;

  private pendingChatNavigation: {
    storeKey: string;
    sessionId: string;
    nodeId?: string;
  } | null = null;

  private pendingLaunchTourMode: "welcome" | "tour" | null = null;

  private readonly disposers: Array<() => void> = [];

  constructor(win: Window) {
    this.win = win as ZoteroHostWindow;
    this.doc = win.document;
    this.isMac = detectPlatform() === "mac";
    this.loadCachedModelsByProvider();
  }

  public mount(): void {
    this.injectStyles();
    this.tryMountSlots();
    this.bindKeyboardShortcut();
    this.bindExternalFileDragTabGuard();
    this.bindMessageBridge();
    this.bindContextObservers();
    this.bindThemeObserver();
    this.disposers.push(
      observePref("fontSize", () => this.broadcastProviders()),
      observePref("uiFontSize", () => this.broadcastProviders()),
      observePref("storageMode", () => this.broadcastProviders()),
      observePref("maxToolSteps", () => this.broadcastProviders()),
      observePref("showCostEstimates", () => this.broadcastProviders()),
      observePref("autoCompactEnabled", () => this.broadcastProviders()),
      observePref("autoCompactThresholdPct", () => this.broadcastProviders()),
      observePref("skillRibbonVisible", () => this.broadcastProviders()),
      observePref("skillRibbonLayout", () => this.broadcastProviders()),
      observePref("enableItemPaneBrief", () => this.broadcastProviders()),
      observePref("autoGenerateBriefOnSelect", () => this.broadcastProviders()),
      observePref("sendWhileStreamingMode", () => this.broadcastProviders()),
      observePref("enableProviderNativeTools", () => {
        this.broadcastProviders();
        void this.broadcastEcosystemState();
      }),
      observePref("enablePromptCaching", () => this.broadcastProviders()),
      observePref("autoTaskRouting", () => this.broadcastProviders()),
      observePref("researchPersona", () => this.broadcastProviders()),
      observePref("uiLocale", () => {
        this.refreshSidenavTooltips();
        this.syncSettingsWindowTitle();
        this.syncHistoryWindowTitle();
        this.syncExtractionWindowTitle();
        this.syncExtractionViewerWindowTitle();
        this.syncGraphWindowTitle();
        this.syncSlidesWindowTitle();
        this.syncBenchmarkWindowTitle();
        this.syncFieldPulseWindowTitle();
        this.syncCanvasWindowTitle();
        this.syncUpdatePromptWindowTitle();
        this.broadcastProviders();
      }),
      observePref("starterPrompts", () => this.broadcastProviders()),
      observePref("libraryActions", () => this.broadcastProviders()),
      observePref("pinnedModels", () => this.broadcastProviders()),
      observePref("monthlySpendAlertUsd", () => {
        this.broadcastProviders();
        void usageLedgerManager
          .getDashboardSnapshot()
          .then((dashboard) => this.broadcastSpendDashboard(dashboard));
      }),
      observePref("privacyGuard", () => this.broadcastProviders()),
      observePref("agentApprovalPolicy", () => this.broadcastProviders()),
      observePref("autoCheckUpdates", () => this.broadcastProviders()),
      observePref("autoErrorReporting", () => this.broadcastProviders()),
      errorReporterHost.subscribe(() => {
        if (this.getSettingsWindow()) {
          this.broadcastProviders();
        }
      }),
      observePref("hasCompletedTour", () => this.broadcastProviders()),
      observePref("toggleShortcut", () => {
        this.refreshSidenavTooltips();
        this.broadcastProviders();
      }),
      semanticIndexManager.subscribeStatus(() => {
        this.broadcastSemanticIndexStatus();
      }),
      fieldPulseManager.subscribeStatus((status) => {
        this.broadcastFieldPulseStatus(status);
      }),
      usageLedgerManager.subscribe((dashboard) => {
        this.broadcastSpendDashboard(dashboard);
      }),
      updateCheckerHost.subscribe((state) => {
        this.broadcastUpdateStatus(state);
      }),
    );

    // Non-blocking startup update check: runs once per Zotero session after a short delay
    // and opens the Update Reminder popup window if a newer, non-skipped release is found.
    this.scheduleStartupUpdateCheck();
  }

  public toggle(): void {
    const slot = this.getCurrentSlot();
    if (!slot) {
      this.tryMountSlots();
      return;
    }
    if (slot.active && !this.isSlotPaneCollapsed(slot)) {
      this.deactivateSlot(slot, true);
    } else {
      this.activateSlot(slot);
    }
  }

  public open(): void {
    this.tryMountSlots();
    const slot = this.getCurrentSlot();
    if (!slot) {
      return;
    }
    this.activateSlot(slot);
  }

  /**
   * Opens the Prism sidebar pre-scoped to `paper` and focuses the chat input (`FR-16.2`).
   */
  public openForPaper(paper: Zotero.Item): void {
    this.tryMountSlots();
    const ctx = detectReadingContext(this.win);
    if (ctx.itemKey === paper.key) {
      const slot = this.getCurrentSlot();
      if (!slot) return;
      this.activateSlot(slot);
      if (slot.uiReady) {
        this.focusSlotInput(slot);
      }
      return;
    }
    const mention = buildMentionCandidateFromItem(paper);
    if (mention) {
      this.attachMentionAndOpen(mention, {
        switchScope: "paper",
        focusInput: true,
      });
    } else {
      this.open();
    }
  }

  public getModelsByProviderSnapshot(): Record<string, string[]> {
    return this.getModelsByProviderRecord();
  }

  public getProviderRuntimeForHost(): ProviderRuntime {
    return this.getProviderRuntime();
  }

  public close(): void {
    const slot = this.getCurrentSlot();
    if (slot?.active) {
      this.deactivateSlot(slot, true);
    }
  }

  private focusSlotInput(slot: PanelSlot): void {
    const focusOnce = () => {
      if (!slot.active || !slot.uiReady) return;
      try {
        (slot.iframe as HTMLElement | null)?.focus?.();
        slot.iframe?.contentWindow?.focus?.();
      } catch {
        // Ignore cross-frame focus restrictions
      }
      this.postToSlot(slot, { channel: BRIDGE_CHANNEL, type: "host:focusInput" });
    };
    focusOnce();
    // Follow-up tick wins over Zotero PDF Reader popup dismissal reclaiming focus right after click
    this.win.setTimeout(focusOnce, 65);
  }

  public attachSelectionAndOpen(payload: {
    text: string;
    pageNumber: number | null;
    itemKey: string | null;
    attachmentKey: string | null;
    sourceKind?: "reader" | "assistant" | "annotation";
    annotationKey?: string;
    annotationColor?: string;
    annotationType?: string;
    comment?: string;
    autoPrompt?: string;
    focusInput?: boolean;
    sendImmediately?: boolean;
  }): void {
    this.pendingSelections.push(payload);
    this.tryMountSlots();
    const slot = this.getReaderSlot() ?? this.getCurrentSlot();
    if (!slot) {
      return;
    }
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.flushPendingAttachments(slot);
      if (payload.focusInput !== false && !payload.sendImmediately) {
        this.focusSlotInput(slot);
      }
    }
  }

  public attachMentionAndOpen(
    mention: MentionCandidate,
    options?: { switchScope?: ChatScope; focusInput?: boolean },
  ): void {
    this.pendingMentions.push({
      mention,
      switchScope: options?.switchScope,
      focusInput: options?.focusInput ?? true,
    });
    this.tryMountSlots();
    const slot = this.getCurrentSlot();
    if (!slot) {
      return;
    }
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.flushPendingAttachments(slot);
      if (options?.focusInput !== false) {
        this.focusSlotInput(slot);
      }
    }
  }

  public attachMediaAndOpen(payload: {
    mimeType: string;
    dataBase64: string;
    name: string;
    caption?: string;
    pdfCropRef?: {
      attachmentKey: string;
      pageIndex: number;
      rect: [number, number, number, number];
    };
    autoPrompt?: string;
    sendImmediately?: boolean;
  }): void {
    this.pendingMedia = payload;
    this.tryMountSlots();
    const slot = this.getReaderSlot() ?? this.getCurrentSlot();
    if (!slot) {
      return;
    }
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.flushPendingAttachments(slot);
      if (!payload.sendImmediately) {
        this.focusSlotInput(slot);
      }
    }
  }

  /**
   * Opens Prism in the Reader sidebar and immediately launches Interactive Equation & Figure
   * X-Ray Lens analysis on a cropped PDF figure/equation or highlighted text (Epic 24).
   */
  public startXRayFromReader(payload: {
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
  }): void {
    this.pendingXRayFromReader = payload;
    this.tryMountSlots();
    const slot = this.getReaderSlot() ?? this.getCurrentSlot();
    if (!slot) {
      return;
    }
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.flushPendingAttachments(slot);
    }
  }

  /**
   * Opens Prism in the Library right panel, switches to a multi-paper comparative synthesis
   * session, and pre-attaches all selected papers as `@` context pills (FR-12.1).
   */
  public compareSelectedPapersInPrism(
    mentions: MentionCandidate[],
    totalSelected: number,
    cappedAt = 15,
  ): void {
    if (mentions.length === 0) return;
    this.pendingMultiPaperCompare = {
      mentions,
      totalSelected,
      cappedAt,
      suggestedPrompt:
        "/compare Compare these selected papers across research questions, methodology, key results, datasets/benchmarks, and limitations.",
    };
    this.tryMountSlots();
    const slot = this.getActiveLibrarySlot() ?? this.getCurrentSlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.flushPendingAttachments(slot);
      this.focusSlotInput(slot);
    }
  }

  /**
   * Opens Prism's standalone Research Extraction Matrix window pre-selected with the
   * currently selected Zotero library items (FR-12.1).
   */
  public openExtractionForSelectedPapers(): void {
    this.openExtractionWindow({ selectionMode: "selected" });
  }

  /**
   * Executes a customizable Library Right-Click Action (`Prism Actions ▸`) against one or more
   * selected Zotero items — either launching Research Extraction Matrix or opening Prism Chat
   * with the resolved prompt, linked skill, and paper context.
   */
  public runLibraryAction(action: LibraryContextAction, items: Zotero.Item[]): void {
    if (!items || items.length === 0) return;

    if (action.kind === "extraction_matrix") {
      const preselectedItemKeys = items.map((it) => it.key).filter(Boolean);
      this.openExtractionWindow({
        selectionMode: "selected",
        preselectedItemKeys,
      });
      return;
    }

    if (action.kind === "citation_graph") {
      const seedItemKeys = items.map((it) => it.key).filter(Boolean).slice(0, 10);
      this.openCitationGraphWindow({
        seedItemKeys,
        selectionMode: "selected",
      });
      return;
    }

    if (action.kind === "contradiction_radar") {
      const targetItems = items.slice(0, 30);
      const mentions = targetItems
        .slice(0, 15)
        .map((it) => buildMentionCandidateFromItem(it))
        .filter((m): m is NonNullable<typeof m> => Boolean(m));
      this.launchContradictionRadar({
        itemKeys: targetItems.map((it) => it.key).filter(Boolean),
        libraryID: targetItems[0]?.libraryID,
        sourceLabel: `${targetItems.length} selected papers`,
        mentions,
      });
      return;
    }

    if (action.kind === "paper_triage") {
      void this.openPaperTriagePreflight(items);
      return;
    }

    if (action.kind === "slides_studio") {
      const itemKeys = items.map((it) => it.key).filter(Boolean).slice(0, 5);
      this.openSlidesStudioWindow({
        itemKeys,
        libraryID: items[0]?.libraryID,
      });
      return;
    }

    if (action.kind === "benchmark_explorer") {
      const itemKeys = items.map((it) => it.key).filter(Boolean).slice(0, 40);
      this.openBenchmarkExplorerWindow({
        itemKeys,
        libraryID: items[0]?.libraryID,
        sourceLabel: `${itemKeys.length} selected papers`,
      });
      return;
    }

    if (action.kind === "audit_numbers") {
      const first = items[0];
      this.launchMathAudit({
        itemKey: first?.key,
        libraryID: first?.libraryID,
      });
      return;
    }

    if (action.kind === "toy_repro") {
      const first = items[0];
      this.launchToyRepro({
        itemKey: first?.key,
        libraryID: first?.libraryID,
      });
      return;
    }

    if (action.kind === "code_bridge") {
      const first = items[0];
      this.launchCodeBridge({
        itemKey: first?.key,
        libraryID: first?.libraryID,
      });
      return;
    }

    if (action.kind === "paper_diff") {
      const pair = items.slice(0, 2);
      if (pair.length >= 2 && pair[0]?.key && pair[1]?.key) {
        const ordered = resolvePaperDiffOrder(
          {
            itemKey: pair[0].key,
            libraryID: pair[0].libraryID,
            year: String(pair[0].getField?.("date") ?? pair[0].getField?.("year") ?? ""),
          },
          {
            itemKey: pair[1].key,
            libraryID: pair[1].libraryID,
            year: String(pair[1].getField?.("date") ?? pair[1].getField?.("year") ?? ""),
          },
        );
        this.launchPaperDiff({
          baseItemKey: ordered.base.itemKey,
          targetItemKey: ordered.target.itemKey,
          baseLibraryID: ordered.base.libraryID,
          targetLibraryID: ordered.target.libraryID,
        });
      }
      return;
    }

    if (action.kind === "research_gaps") {
      const targetItems = items.slice(0, 30);
      if (targetItems.length >= 2) {
        const mentions = targetItems
          .slice(0, 15)
          .map((it) => buildMentionCandidateFromItem(it))
          .filter((m): m is NonNullable<typeof m> => Boolean(m));
        this.launchResearchGaps({
          itemKeys: targetItems.map((it) => it.key).filter(Boolean),
          libraryID: targetItems[0]?.libraryID,
          sourceLabel: `${targetItems.length} selected papers`,
          mentions,
        });
      }
      return;
    }

    if (action.kind === "upgrade_preprints") {
      const targetItems = items.slice(0, 50);
      if (targetItems.length >= 1) {
        const mentions = targetItems
          .slice(0, 15)
          .map((it) => buildMentionCandidateFromItem(it))
          .filter((m): m is NonNullable<typeof m> => Boolean(m));
        this.launchPreprintUpgrade({
          itemKeys: targetItems.map((it) => it.key).filter(Boolean),
          libraryID: targetItems[0]?.libraryID,
          sourceLabel: `${targetItems.length} selected paper${targetItems.length === 1 ? "" : "s"}`,
          mentions,
        });
      }
      return;
    }

    if (action.kind === "reading_queue") {
      const targetItems = items.slice(0, 60);
      if (targetItems.length >= 1) {
        const mentions = targetItems
          .slice(0, 15)
          .map((it) => buildMentionCandidateFromItem(it))
          .filter((m): m is NonNullable<typeof m> => Boolean(m));
        this.launchReadingQueue({
          itemKeys: targetItems.map((it) => it.key).filter(Boolean),
          libraryID: targetItems[0]?.libraryID,
          sourceLabel: `${targetItems.length} selected paper${targetItems.length === 1 ? "" : "s"}`,
          mentions,
        });
      }
      return;
    }

    if (action.kind === "guided_read") {
      const first = items[0];
      if (first) {
        const mention = buildMentionCandidateFromItem(first);
        this.launchGuidedRead({
          itemKey: first.key,
          libraryID: first.libraryID,
          paperTitle: String(first.getField?.("title") ?? "").trim() || undefined,
          mentions: mention ? [mention] : undefined,
        });
      }
      return;
    }

    if (action.kind === "reading_path") {
      const first = items[0];
      if (first) {
        const mention = buildMentionCandidateFromItem(first);
        this.launchReadingPath({
          itemKey: first.key,
          libraryID: first.libraryID,
          paperTitle: String(first.getField?.("title") ?? "").trim() || undefined,
          mentions: mention ? [mention] : undefined,
        });
      }
      return;
    }

    if (action.kind === "controlled_auto_tag") {
      const targetItems = items.slice(0, 50);
      if (targetItems.length >= 1) {
        const mentions = targetItems
          .slice(0, 15)
          .map((it) => buildMentionCandidateFromItem(it))
          .filter((m): m is NonNullable<typeof m> => Boolean(m));
        this.launchControlledAutoTag({
          itemKeys: targetItems.map((it) => it.key).filter(Boolean),
          libraryID: targetItems[0]?.libraryID,
          sourceLabel:
            targetItems.length === 1
              ? String(targetItems[0]?.getField?.("title") ?? "").trim() || "1 selected paper"
              : `${targetItems.length} selected papers`,
          mentions,
        });
      }
      return;
    }

    if (action.kind === "deep_research") {
      const targetItems = items.slice(0, 12);
      const first = targetItems[0];
      const firstTitle = String(first?.getField?.("title") ?? "").trim();
      this.launchDeepResearch({
        topic:
          targetItems.length === 1 && firstTitle
            ? firstTitle
            : targetItems.length > 1
              ? `Research synthesis across ${targetItems.length} selected papers`
              : "",
        scope: "library_plus_web",
        seedItemKeys: targetItems.map((it) => it.key).filter(Boolean),
        libraryID: first?.libraryID,
      });
      return;
    }

    if (action.skillId === "builtin-highlights-outline") {
      const targetItems = items.slice(0, 20);
      const mentions = targetItems
        .slice(0, 15)
        .map((it) => buildMentionCandidateFromItem(it))
        .filter((m): m is NonNullable<typeof m> => Boolean(m));
      void this.launchHighlightsOutline({
        itemKeys: targetItems.map((it) => it.key).filter(Boolean),
        libraryID: targetItems[0]?.libraryID,
        sourceLabel:
          targetItems.length === 1
            ? String(targetItems[0]?.getField?.("title") ?? "Selected paper").trim()
            : `${targetItems.length} selected papers`,
        mentions,
      });
      return;
    }

    const MAX_ACTION_PAPERS = 15;
    const first = items[0]!;
    const firstTitle = String(first.getField?.("title") ?? "").trim();
    const rawDate = String(first.getField?.("year") || first.getField?.("date") || "").trim();
    const firstYear = rawDate.match(/\b(19|20)\d{2}\b/)?.[0] ?? "";
    const creators = (first.getCreators?.() ?? []) as Array<{
      lastName?: string;
      firstName?: string;
      name?: string;
    }>;
    const authorNames = creators
      .map((c) => (c.lastName || c.name || c.firstName || "").trim())
      .filter(Boolean);
    const firstAuthors =
      authorNames.length > 2
        ? `${authorNames[0]} et al.`
        : authorNames.join(" & ");

    const resolvedPrompt = renderLibraryActionPrompt(action.prompt, {
      title: items.length === 1 ? firstTitle : `${items.length} selected papers`,
      authors: items.length === 1 ? firstAuthors : "",
      year: items.length === 1 ? firstYear : "",
      count: items.length,
    });
    if (!resolvedPrompt) return;

    const currentCtx = detectReadingContext(this.win);
    let targetStoreKey: string;
    let mentions: MentionCandidate[];
    if (items.length >= 2) {
      targetStoreKey = WORKSPACE_STORE_KEY;
      mentions = items
        .slice(0, MAX_ACTION_PAPERS)
        .map((it) => buildMentionCandidateFromItem(it))
        .filter((m): m is NonNullable<typeof m> => Boolean(m));
    } else {
      targetStoreKey = first.key;
      const singleMention = buildMentionCandidateFromItem(first);
      mentions =
        singleMention && currentCtx.itemKey !== first.key ? [singleMention] : [];
    }

    this.pendingLibraryAction = {
      actionId: action.id,
      label: action.label,
      prompt: resolvedPrompt,
      skillId: action.skillId,
      sendImmediately: action.sendImmediately !== false,
      targetStoreKey,
      mentions,
      totalSelected: items.length,
      cappedAt: MAX_ACTION_PAPERS,
    };

    const shouldFocusInput = action.sendImmediately === false;
    this.tryMountSlots();
    const slot = this.getActiveLibrarySlot() ?? this.getCurrentSlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
      if (shouldFocusInput) {
        this.focusSlotInput(slot);
      }
    }
  }

  /**
   * Opens Prism for the selected library paper and triggers Vision OCR inspection/confirmation (FR-15.2).
   */
  public triggerVisionOcrFromLibrary(item: Zotero.Item): void {
    if (!item || !item.key) return;
    const targetItemKey =
      item.isAttachment?.() && item.parentItem?.isRegularItem?.() ? item.parentItem.key : item.key;
    const libraryID = item.libraryID;
    this.pendingOcrTriggerItemKey = { itemKey: targetItemKey, libraryID };

    this.tryMountSlots();
    const slot = this.getActiveLibrarySlot() ?? this.getCurrentSlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.pendingOcrTriggerItemKey = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.scheduleOcrInspection(targetItemKey, libraryID, { immediate: true, requestConfirm: true });
    }
  }

  private broadcastOcrStatus(status: PdfOcrStatusSnapshot | null): void {
    for (const slot of this.slots.values()) {
      if (!slot.uiReady) continue;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:ocrStatusUpdated",
        status,
      });
    }
  }

  private scheduleOcrInspection(
    itemKey: string | null | undefined,
    libraryID?: number | null,
    options?: { immediate?: boolean; requestConfirm?: boolean },
  ): void {
    if (this.ocrInspectTimer !== null) {
      this.win.clearTimeout(this.ocrInspectTimer);
      this.ocrInspectTimer = null;
    }
    if (this.codeRepoInspectTimer !== null) {
      this.win.clearTimeout(this.codeRepoInspectTimer);
      this.codeRepoInspectTimer = null;
    }
    if (this.codeRepoInspectAbort) {
      try {
        this.codeRepoInspectAbort.abort();
      } catch {
        // Ignore
      }
      this.codeRepoInspectAbort = null;
    }
    if (this.ocrInspectAbort) {
      try {
        this.ocrInspectAbort.abort();
      } catch {
        // Ignore abort errors
      }
      this.ocrInspectAbort = null;
    }
    if (!itemKey) {
      this.broadcastOcrStatus(null);
      return;
    }
    if (!options?.requestConfirm && !this.isCurrentTabSlotVisible()) {
      return;
    }
    const seq = ++this.ocrInspectSeq;
    const run = () => {
      this.ocrInspectTimer = null;
      if (seq !== this.ocrInspectSeq && !options?.requestConfirm) return;
      if (!options?.requestConfirm && !this.isCurrentTabSlotVisible()) return;
      const controller = new AbortController();
      this.ocrInspectAbort = controller;
      void pdfOcrManager
        .inspectPaperOcrStatus(this.win, itemKey, libraryID, {
          requestConfirm: options?.requestConfirm,
          modelsByProvider: this.getModelsByProviderRecord(),
          signal: controller.signal,
        })
        .then((status) => {
          if (this.ocrInspectAbort === controller) {
            this.ocrInspectAbort = null;
          }
          if (controller.signal.aborted) return;
          if (seq !== this.ocrInspectSeq && !options?.requestConfirm) return;
          this.broadcastOcrStatus(status);
        })
        .catch((err) => {
          if (this.ocrInspectAbort === controller) {
            this.ocrInspectAbort = null;
          }
          if (controller.signal.aborted) return;
          logger.debug(`Background Vision OCR inspection failed: ${formatZoteroError(err)}`);
        });
    };
    if (options?.immediate) {
      run();
    } else {
      this.ocrInspectTimer = this.win.setTimeout(run, 550);
    }
  }

  /**
   * Lightweight debounced background repository discovery for the Sidebar Scope Header
   * `Code Repo` pill whenever the active paper has no GitHub/GitLab/HF/Codeberg/Bitbucket link
   * in its Zotero `URL` / `Extra` / `Abstract` fields.
   */
  private scheduleCodeRepoDiscovery(
    itemKey: string | null | undefined,
    libraryID?: number | null,
    alreadyDetected?: boolean,
  ): void {
    if (this.codeRepoInspectTimer !== null) {
      this.win.clearTimeout(this.codeRepoInspectTimer);
      this.codeRepoInspectTimer = null;
    }
    if (this.codeRepoInspectAbort) {
      try {
        this.codeRepoInspectAbort.abort();
      } catch {
        // Ignore abort errors
      }
      this.codeRepoInspectAbort = null;
    }
    if (!itemKey || alreadyDetected || hasCachedDetectedCodeRepo(itemKey)) {
      return;
    }
    if (!this.isCurrentTabSlotVisible()) {
      return;
    }
    const seq = ++this.codeRepoInspectSeq;
    this.codeRepoInspectTimer = this.win.setTimeout(() => {
      this.codeRepoInspectTimer = null;
      if (seq !== this.codeRepoInspectSeq) return;
      if (!this.isCurrentTabSlotVisible()) return;
      const controller = new AbortController();
      this.codeRepoInspectAbort = controller;
      void codeBridgeManager
        .discoverRepoForSidebarPill(this.win, itemKey, libraryID, controller.signal)
        .then((repo) => {
          if (this.codeRepoInspectAbort === controller) {
            this.codeRepoInspectAbort = null;
          }
          if (controller.signal.aborted || seq !== this.codeRepoInspectSeq) return;
          if (repo) {
            this.pushContext(false);
          }
        })
        .catch((err) => {
          if (this.codeRepoInspectAbort === controller) {
            this.codeRepoInspectAbort = null;
          }
          if (controller.signal.aborted) return;
          logger.debug(`Background Code Repo discovery failed: ${formatZoteroError(err)}`);
        });
    }, 300);
  }

  public destroy(): void {
    if (this.contextRefreshTimer !== null) {
      this.win.clearTimeout(this.contextRefreshTimer);
      this.contextRefreshTimer = null;
    }
    if (this.ocrInspectAbort) {
      try {
        this.ocrInspectAbort.abort();
      } catch {
        // Ignore
      }
      this.ocrInspectAbort = null;
    }
    for (const buf of this.pendingDeltaBuffers.values()) {
      if (buf.timer !== null) {
        this.win.clearTimeout(buf.timer);
      }
    }
    this.pendingDeltaBuffers.clear();
    if (this.historyRefreshTimer !== null) {
      this.win.clearTimeout(this.historyRefreshTimer);
      this.historyRefreshTimer = null;
    }
    if (this.externalSyncTimer !== null) {
      this.win.clearTimeout(this.externalSyncTimer);
      this.externalSyncTimer = null;
    }
    if (this.ocrInspectTimer !== null) {
      this.win.clearTimeout(this.ocrInspectTimer);
      this.ocrInspectTimer = null;
    }
    if (this.codeRepoInspectTimer !== null) {
      this.win.clearTimeout(this.codeRepoInspectTimer);
      this.codeRepoInspectTimer = null;
    }
    if (this.codeRepoInspectAbort) {
      try {
        this.codeRepoInspectAbort.abort();
      } catch {
        // Ignore
      }
      this.codeRepoInspectAbort = null;
    }
    this.pendingOcrTriggerItemKey = null;
    this.pendingExternalSyncStoreKeys.clear();
    this.pendingExternalSyncSawDelete = false;
    if (this.settingsWin && !this.settingsWin.closed) {
      try {
        this.settingsWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.settingsWin = null;
    if (this.historyWin && !this.historyWin.closed) {
      try {
        this.historyWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.historyWin = null;
    if (this.extractionWin && !this.extractionWin.closed) {
      try {
        this.extractionWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.extractionWin = null;
    this.pendingExtractionPreset = null;
    if (this.extractionViewerWin && !this.extractionViewerWin.closed) {
      try {
        this.extractionViewerWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.extractionViewerWin = null;
    this.pendingExtractionViewerState = null;
    this.currentExtractionViewerTableId = null;
    this.currentExtractionViewerTitle = null;
    citationGraphManager.cancelAllBuilds();
    contradictionRadarManager.cancelAll();
    paperTriageManager.cancelAll();
    xrayLensManager.cancelAll();
    slidesStudioManager.cancelAll();
    benchmarkExplorerManager.cancelAll();
    mathTableAuditManager.cancelAll();
    codeBridgeManager.cancelAll();
    paperDiffManager.cancelAll();
    researchGapsManager.cancelAll();
    libraryHygieneManager.cancelAll();
    guidedReadManager.cancelAll();
    readingPathManager.cancelAll();
    deepResearchManager.cancelAll();
    bilingualReaderManager.cancelAll();
    void collectionMemoryManager.flushSyncSave();
    for (const sideCtrl of this.activeSideStreams.values()) {
      sideCtrl.abort();
    }
    this.activeSideStreams.clear();
    this.pendingOpenCollectionMemory = null;
    this.pendingContradictionPreset = null;
    this.pendingMathAuditPreset = null;
    this.pendingToyReproPreset = null;
    this.pendingCodeBridgePreset = null;
    this.pendingPaperDiffPreset = null;
    this.pendingResearchGapsPreset = null;
    this.pendingPreprintUpgradePreset = null;
    this.pendingReadingQueuePreset = null;
    this.pendingGuidedReadPreset = null;
    this.pendingReadingPathPreset = null;
    this.pendingControlledAutoTagPreset = null;
    tagTaxonomyManager.cancelAll();
    this.pendingDeepResearchPreset = null;
    this.pendingPaperTriagePreflight = null;
    this.pendingHighlightsOutline = null;
    this.pendingXRayFromReader = null;
    if (this.graphWin && !this.graphWin.closed) {
      try {
        this.graphWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.graphWin = null;
    this.pendingGraphPreset = null;
    if (this.slidesWin && !this.slidesWin.closed) {
      try {
        this.slidesWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.slidesWin = null;
    this.pendingSlidesLaunch = null;
    if (this.benchmarkWin && !this.benchmarkWin.closed) {
      try {
        this.benchmarkWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.benchmarkWin = null;
    this.pendingBenchmarkLaunch = null;
    if (this.fieldPulseWin && !this.fieldPulseWin.closed) {
      try {
        this.fieldPulseWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.fieldPulseWin = null;
    this.pendingFieldPulseLaunch = null;
    if (this.canvasWin && !this.canvasWin.closed) {
      try {
        this.canvasWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.canvasWin = null;
    this.pendingCanvasSeed = null;
    researchCanvasManager.destroy();
    if (this.previewWin && !this.previewWin.closed) {
      try {
        this.previewWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.previewWin = null;
    this.pendingVisualPreview = null;
    this.isUnmounted = true;
    if (this.startupUpdateTimer !== null) {
      try {
        this.win.clearTimeout(this.startupUpdateTimer);
      } catch {
        // Ignore timer cleanup failure
      }
      this.startupUpdateTimer = null;
    }
    if (this.updatePromptWin && !this.updatePromptWin.closed) {
      try {
        this.updatePromptWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.updatePromptWin = null;

    for (const clarId of Array.from(this.pendingClarifications.keys())) {
      this.resolvePendingClarification(clarId, "cancelled", []);
    }
    this.pendingClarifications.clear();
    for (const propId of Array.from(this.pendingProposalApprovals.keys())) {
      this.resolvePendingProposalApproval(propId, null);
    }
    this.pendingProposalApprovals.clear();
    for (const controller of this.activeRequests.values()) {
      try {
        controller.abort();
      } catch {
        // Ignore abort errors on teardown
      }
    }
    this.activeRequests.clear();
    for (const controller of this.activeSideStreams.values()) {
      try {
        controller.abort();
      } catch {
        // Ignore abort errors on teardown
      }
    }
    this.activeSideStreams.clear();
    this.activeStreams.clear();
    void cleanupGeminiExplicitCaches({ fetchImpl: this.getNonStreamingFetch() });
    extractionManager.cancelActiveRun();

    if (this.mountRetryTimer !== null) {
      this.win.clearInterval(this.mountRetryTimer);
      this.mountRetryTimer = null;
    }
    this.stopContextPoll();

    if (this.notifierId) {
      try {
        Zotero.Notifier.unregisterObserver(this.notifierId);
      } catch {
        // Ignore teardown errors
      }
      this.notifierId = null;
    }

    for (const slot of this.slots.values()) {
      this.destroySlot(slot);
    }
    this.slots.clear();

    for (const dispose of this.disposers) {
      try {
        dispose();
      } catch {
        // Ignore teardown errors
      }
    }
    this.disposers.length = 0;

    this.styleEl?.remove();
    this.styleEl = null;
  }

  private getProviderRuntime(): ProviderRuntime {
    const winFetch =
      typeof this.win.fetch === "function"
        ? this.win.fetch.bind(this.win)
        : typeof fetch === "function"
          ? fetch
          : undefined;

    const safeFetch: FetchLike | undefined = winFetch
      ? (url: string, init?: RequestInit) => {
          // Construct RequestInit and Headers cleanly inside the host window compartment
          // so Gecko WebIDL fetch() never fails across loadSubScript compartments.
          const winObjCtor = (this.win as unknown as { Object?: new () => Record<string, unknown> })
            .Object;
          const winHeadersCtor = (
            this.win as unknown as { Headers?: new () => Headers }
          ).Headers;

          const nativeInit: Record<string, unknown> = winObjCtor ? new winObjCtor() : {};
          if (init?.method) nativeInit.method = init.method;
          if (init?.body !== undefined) {
            const winUint8Ctor = (
              this.win as unknown as { Uint8Array?: new (src: Uint8Array) => Uint8Array }
            ).Uint8Array;
            if (
              winUint8Ctor &&
              (init.body instanceof Uint8Array || ArrayBuffer.isView(init.body))
            ) {
              const view = init.body as ArrayBufferView;
              nativeInit.body = new winUint8Ctor(
                new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
              );
            } else {
              nativeInit.body = init.body;
            }
          }
          if (init?.signal) nativeInit.signal = init.signal;
          if (init?.cache) nativeInit.cache = init.cache;
          if (init?.headers) {
            if (winHeadersCtor) {
              const hdrs = new winHeadersCtor();
              for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
                hdrs.set(k, v);
              }
              nativeInit.headers = hdrs;
            } else {
              nativeInit.headers = init.headers;
            }
          }
          return winFetch(url, nativeInit as RequestInit);
        }
      : undefined;

    const abortCtor =
      typeof this.win.AbortController === "function"
        ? this.win.AbortController
        : typeof AbortController === "function"
          ? AbortController
          : undefined;

    return {
      fetch: safeFetch,
      AbortController: abortCtor,
    };
  }

  /**
   * Native Zotero.HTTP.request adapter for non-streaming calls (Test Connection, Fetch Models,
   * Embeddings). Avoids cross-compartment fetch issues and honors Zotero's proxy/TLS settings
   * with no artificial request timeout (`timeout: 0`).
   */
  private getNonStreamingFetch(): FetchLike {
    const zoteroHttp = (
      typeof Zotero !== "undefined"
        ? (Zotero as unknown as {
            HTTP?: {
              request?: (
                method: string,
                url: string,
                options: Record<string, unknown>,
              ) => Promise<{ status: number; responseText?: string }>;
            };
          }).HTTP
        : undefined
    );

    if (!zoteroHttp || typeof zoteroHttp.request !== "function") {
      const runtime = this.getProviderRuntime();
      return runtime.fetch ?? fetch;
    }

    const requestFn = zoteroHttp.request.bind(zoteroHttp);
    const runtime = this.getProviderRuntime();

    return async (url: string, init?: RequestInit): Promise<Response> => {
      // Allow local Ollama / LM Studio / vLLM requests even when Zotero is in Work Offline mode
      if (isLocalEndpointUrl(url) && runtime.fetch) {
        try {
          return await runtime.fetch(url, init);
        } catch {
          // Fall through to Zotero.HTTP.request if native fetch fails
        }
      }

      const method = (init?.method ?? "GET").toUpperCase();
      const headers: Record<string, string> = {};
      if (init?.headers) {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          headers[k] = String(v);
        }
      }
      const body = typeof init?.body === "string" ? init.body : undefined;

      let cancelRequest: (() => void) | null = null;
      const onAbort = () => {
        try {
          cancelRequest?.();
        } catch {
          // Ignore cancel errors
        }
      };
      if (init?.signal) {
        if (init.signal.aborted) {
          throw new Error("Request aborted");
        }
        init.signal.addEventListener("abort", onAbort, { once: true });
      }

      try {
        const xhr = await requestFn(method, url, {
          headers,
          body,
          timeout: 0,
          noCache: true,
          successCodes: false,
          cancellerReceiver: (cancelFn: () => void) => {
            cancelRequest = cancelFn;
          },
        });

        const status = Number(xhr?.status ?? 0);
        const text = typeof xhr?.responseText === "string" ? xhr.responseText : "";
        if (status === 0) {
          throw new Error(
            `Could not reach ${url}. Check Base URL, network connection, or proxy settings.`,
          );
        }

        return {
          ok: status >= 200 && status < 300,
          status,
          text: async () => text,
          json: async () => JSON.parse(text) as unknown,
        } as unknown as Response;
      } finally {
        init?.signal?.removeEventListener("abort", onAbort);
      }
    };
  }

  private getStorageMode(): StorageMode {
    return getPref<string>("storageMode", "attachment") === "note" ? "note" : "attachment";
  }

  private getFontSize(): number {
    return clampFontSize(Number(getPref<number | string>("fontSize", 13)));
  }

  private getUiFontSize(): number {
    return clampUiFontSize(Number(getPref<number | string>("uiFontSize", 13)));
  }

  private getMaxToolSteps(): number {
    return clampMaxToolSteps(Number(getPref<number | string>("maxToolSteps", 6)));
  }

  private getShowCostEstimates(): boolean {
    return Boolean(getPref<boolean>("showCostEstimates", true));
  }

  private getAutoCompactEnabled(): boolean {
    return Boolean(getPref<boolean>("autoCompactEnabled", true));
  }

  private getAutoCompactThresholdPct(): number {
    return clampAutoCompactThresholdPct(
      Number(getPref<number | string>("autoCompactThresholdPct", DEFAULT_AUTO_COMPACT_THRESHOLD_PCT)),
    );
  }

  private getSkillRibbonVisible(): boolean {
    return Boolean(getPref<boolean>("skillRibbonVisible", true));
  }

  private getSkillRibbonLayout(): SkillRibbonLayout {
    return getPref<string>("skillRibbonLayout", "scroll") === "wrap" ? "wrap" : "scroll";
  }

  private getEnableItemPaneBrief(): boolean {
    return Boolean(getPref<boolean>("enableItemPaneBrief", true));
  }

  private getAutoGenerateBriefOnSelect(): boolean {
    return Boolean(getPref<boolean>("autoGenerateBriefOnSelect", false));
  }

  private getSendWhileStreamingMode(): SendWhileStreamingMode {
    return sanitizeSendWhileStreamingMode(
      getPref<string>("sendWhileStreamingMode", DEFAULT_SEND_WHILE_STREAMING_MODE),
    );
  }

  private getEnableProviderNativeTools(): boolean {
    return Boolean(getPref<boolean>("enableProviderNativeTools", true));
  }

  private getEnablePromptCaching(): boolean {
    return Boolean(getPref<boolean>("enablePromptCaching", true));
  }

  private getExcludeReferencesFromRag(): boolean {
    return Boolean(getPref<boolean>("excludeReferencesFromRag", true));
  }

  private getAutoTaskRouting(): boolean {
    return Boolean(getPref<boolean>("autoTaskRouting", true));
  }

  private getAgentApprovalPolicy(): AgentApprovalPolicyConfig {
    return parseAgentApprovalPolicyPref(getPref<string>("agentApprovalPolicy", ""));
  }

  private getToggleShortcut(): string {
    return normalizeShortcutSpec(getPref<string>("toggleShortcut", DEFAULT_TOGGLE_SHORTCUT));
  }

  private refreshSidenavTooltips(): void {
    const shortcut = formatShortcutLabel(this.getToggleShortcut(), this.isMac);
    const label = t(this.getResolvedUiLocale(), "host.toolbarTooltip", { shortcut });
    for (const slot of this.slots.values()) {
      slot.button.setAttribute("aria-label", label);
      slot.button.setAttribute("title", label);
      slot.button.setAttribute("tooltiptext", label);
    }
  }

  private syncSettingsWindowTitle(): void {
    const settingsWin = this.getSettingsWindow();
    if (settingsWin && !settingsWin.closed) {
      try {
        if (settingsWin.document) {
          settingsWin.document.title = t(this.getResolvedUiLocale(), "settings.windowTitle");
        }
      } catch {
        // Ignore cross-compartment title sync failures
      }
    }
  }

  private syncUpdatePromptWindowTitle(): void {
    const promptWin = this.getUpdatePromptWindow();
    if (promptWin && !promptWin.closed) {
      try {
        if (promptWin.document) {
          promptWin.document.title = t(this.getResolvedUiLocale(), "updates.promptWindowTitle");
        }
      } catch {
        // Ignore cross-compartment title sync failures
      }
    }
  }

  private syncHistoryWindowTitle(): void {
    const historyWin = this.getHistoryWindow();
    if (historyWin && !historyWin.closed) {
      try {
        if (historyWin.document) {
          historyWin.document.title = t(this.getResolvedUiLocale(), "historyPage.windowTitle");
        }
      } catch {
        // Ignore cross-compartment title sync failures
      }
    }
  }

  private syncExtractionWindowTitle(): void {
    const extractionWin = this.getExtractionWindow();
    if (extractionWin && !extractionWin.closed) {
      try {
        if (extractionWin.document) {
          extractionWin.document.title = t(this.getResolvedUiLocale(), "extraction.windowTitle");
        }
      } catch {
        // Ignore cross-compartment title sync failures
      }
    }
  }

  private syncGraphWindowTitle(): void {
    const graphWin = this.getGraphWindow();
    if (graphWin && !graphWin.closed) {
      try {
        if (graphWin.document) {
          graphWin.document.title = t(this.getResolvedUiLocale(), "graph.windowTitle");
        }
      } catch {
        // Ignore cross-compartment title sync failures
      }
    }
  }

  private syncSlidesWindowTitle(): void {
    const slidesWin = this.getSlidesWindow();
    if (slidesWin && !slidesWin.closed) {
      try {
        if (slidesWin.document) {
          slidesWin.document.title = t(this.getResolvedUiLocale(), "slides.windowTitle");
        }
      } catch {
        // Ignore cross-compartment title sync failures
      }
    }
  }

  private syncBenchmarkWindowTitle(): void {
    const benchWin = this.getBenchmarkWindow();
    if (benchWin && !benchWin.closed) {
      try {
        if (benchWin.document) {
          benchWin.document.title = t(this.getResolvedUiLocale(), "benchmark.windowTitle");
        }
      } catch {
        // Ignore cross-compartment title sync failures
      }
    }
  }

  private syncFieldPulseWindowTitle(): void {
    const pulseWin = this.getFieldPulseWindow();
    if (pulseWin && !pulseWin.closed) {
      try {
        if (pulseWin.document) {
          pulseWin.document.title = t(this.getResolvedUiLocale(), "fieldPulse.windowTitle");
        }
      } catch {
        // Ignore cross-compartment title sync failures
      }
    }
  }

  private syncCanvasWindowTitle(): void {
    const canvasWin = this.getCanvasWindow();
    if (canvasWin && !canvasWin.closed) {
      try {
        if (canvasWin.document) {
          canvasWin.document.title = t(this.getResolvedUiLocale(), "canvas.windowTitle");
        }
      } catch {
        // Ignore cross-compartment title sync failures
      }
    }
  }

  private syncExtractionViewerWindowTitle(
    matrixTitle?: string | null,
    tableId?: string | null,
  ): void {
    if (matrixTitle !== undefined) {
      this.currentExtractionViewerTitle = matrixTitle?.trim() || null;
    }
    if (tableId !== undefined) {
      this.currentExtractionViewerTableId = tableId ?? null;
    }
    const viewerWin = this.getExtractionViewerWindow();
    if (viewerWin && !viewerWin.closed) {
      try {
        if (viewerWin.document) {
          const baseTitle = t(this.getResolvedUiLocale(), "extraction.viewerWindowTitle");
          viewerWin.document.title = this.currentExtractionViewerTitle
            ? `${baseTitle} · ${this.currentExtractionViewerTitle}`
            : baseTitle;
        }
      } catch {
        // Ignore cross-compartment title sync failures
      }
    }
  }

  private injectStyles(): void {
    this.doc.getElementById(HOST_STYLE_ID)?.remove();
    const style = this.doc.createElementNS(XHTML_NS, "style");
    style.id = HOST_STYLE_ID;
    style.textContent = getHostStylesCss();
    (this.doc.head ?? this.doc.documentElement).appendChild(style);
    this.styleEl = style;
  }

  /**
   * Zotero 11 lifecycle hook: mounts a Prism sidebar slot into a newly created `<library-view>` tab.
   */
  public mountLibraryView(libraryView: ZoteroLibraryViewLike | null | undefined): void {
    if (this.isUnmounted || !libraryView) return;
    this.pruneDisconnectedSlots();
    const resolved = resolveLibraryViewDom(this.doc, libraryView);
    if (!resolved) {
      this.tryMountSlots();
      return;
    }
    this.mountResolvedLibraryTarget(resolved);
  }

  /**
   * Zotero 11 lifecycle hook: cleans up a Prism sidebar slot when its `<library-view>` tab unloads.
   */
  public unmountLibraryView(libraryView: ZoteroLibraryViewLike | null | undefined): void {
    if (!libraryView) return;
    for (const [key, slot] of Array.from(this.slots.entries())) {
      if (slot.kind !== "library") continue;
      const matched =
        slot.libraryView === libraryView ||
        (slot.tabId &&
          (libraryView.tabID === slot.tabId || libraryView.tabId === slot.tabId)) ||
        (typeof libraryView.contains === "function" && libraryView.contains(slot.sidenav));
      if (matched) {
        this.destroySlot(slot);
        this.slots.delete(key);
      }
    }
    this.pruneDisconnectedSlots();
  }

  private getReaderSlot(): PanelSlot | undefined {
    const slot = this.slots.get("reader");
    if (slot && slot.sidenav.isConnected === false) {
      this.destroySlot(slot);
      this.slots.delete("reader");
      return undefined;
    }
    return slot;
  }

  private getActiveLibrarySlot(): PanelSlot | undefined {
    this.pruneDisconnectedSlots();
    let fallback: PanelSlot | undefined;
    for (const slot of this.slots.values()) {
      if (slot.kind !== "library") continue;
      if (matchesActiveLibraryView(this.win, slot)) {
        return slot;
      }
      if (!fallback || slot.slotKey === "library") {
        fallback = slot;
      }
    }
    return fallback;
  }

  private hasAnyLibrarySlot(): boolean {
    for (const slot of this.slots.values()) {
      if (slot.kind === "library" && slot.sidenav.isConnected !== false) {
        return true;
      }
    }
    return false;
  }

  private pruneDisconnectedSlots(): void {
    for (const [key, slot] of Array.from(this.slots.entries())) {
      if (slot.sidenav.isConnected === false || slot.paneContainer.isConnected === false) {
        this.destroySlot(slot);
        this.slots.delete(key);
      }
    }
  }

  private mountResolvedLibraryTarget(target: ResolvedLibraryViewDom): void {
    for (const existing of this.slots.values()) {
      if (existing.kind === "library" && existing.sidenav === target.sidenav) {
        if (!existing.libraryView && target.libraryView) {
          existing.libraryView = target.libraryView;
        }
        if (!existing.tabId && target.tabId) {
          existing.tabId = target.tabId;
        }
        return;
      }
    }
    let slotKey = target.slotKey;
    let domIdSuffix = target.domIdSuffix;
    if (this.slots.has(slotKey)) {
      let idx = 2;
      while (this.slots.has(`${target.slotKey}-${idx}`)) {
        idx += 1;
      }
      slotKey = `${target.slotKey}-${idx}`;
      domIdSuffix = `${target.domIdSuffix}-${idx}`;
    }
    const slot = this.createSlot(
      slotKey,
      domIdSuffix,
      "library",
      target.sidenav,
      target.itemPane,
      target.nativeDeck,
      target.sidenav,
      target.libraryView,
      target.tabId,
    );
    if (slot) {
      this.slots.set(slotKey, slot);
    }
  }

  private tryMountSlots(): void {
    this.pruneDisconnectedSlots();
    this.mountReaderSlot();
    this.mountLibrarySlot();
    this.bindExternalFileDragTabGuard();

    const selectedIsReader = this.win.Zotero_Tabs?.selectedType === "reader";
    const selectedIsLibrary = isLibraryTabActive(this.win);
    const needRetry =
      (selectedIsLibrary && !this.hasAnyLibrarySlot()) ||
      (selectedIsReader && !this.getReaderSlot()) ||
      (!selectedIsReader && !selectedIsLibrary && !this.hasAnyLibrarySlot() && !this.getReaderSlot());
    if (needRetry && this.mountRetryTimer === null) {
      let attempts = 0;
      this.mountRetryTimer = this.win.setInterval(() => {
        attempts += 1;
        this.pruneDisconnectedSlots();
        this.mountReaderSlot();
        this.mountLibrarySlot();
        const readyForCurrentTab =
          (isLibraryTabActive(this.win) && this.hasAnyLibrarySlot()) ||
          (this.win.Zotero_Tabs?.selectedType === "reader" && Boolean(this.getReaderSlot()));
        if (
          (this.hasAnyLibrarySlot() && Boolean(this.getReaderSlot())) ||
          (readyForCurrentTab && attempts >= 5) ||
          attempts >= 20
        ) {
          if (this.mountRetryTimer !== null) {
            this.win.clearInterval(this.mountRetryTimer);
            this.mountRetryTimer = null;
          }
        }
      }, 400);
    }
  }

  private mountReaderSlot(): void {
    if (this.getReaderSlot()) {
      return;
    }
    const sidenav = this.doc.getElementById("zotero-context-pane-sidenav");
    const contextPaneInner = this.doc.getElementById("zotero-context-pane-inner");
    const nativeDeck = this.doc.getElementById("zotero-context-pane-deck");
    if (!sidenav || !contextPaneInner || !nativeDeck) {
      return;
    }
    const slot = this.createSlot(
      "reader",
      "reader",
      "reader",
      sidenav,
      contextPaneInner,
      nativeDeck,
      null,
    );
    if (slot) {
      this.slots.set("reader", slot);
    }
  }

  private mountLibrarySlot(): void {
    const targets = discoverWindowLibraryViewTargets(this.win, this.doc);
    for (const target of targets) {
      this.mountResolvedLibraryTarget(target);
    }
  }

  private createSlot(
    slotKey: string,
    domIdSuffix: string,
    kind: SlotKind,
    sidenav: HTMLElement,
    paneContainer: HTMLElement,
    nativeDeck: HTMLElement,
    insertHostBefore: Element | null,
    libraryView?: ZoteroLibraryViewLike | null,
    tabId?: string | null,
  ): PanelSlot | null {
    const notesBtn = sidenav.querySelector('.btn[data-pane="context-notes"]');
    const notesWrapper = notesBtn?.parentElement;
    if (!notesWrapper) {
      return null;
    }

    const existingButton =
      (sidenav.querySelector(".prism-sidenav-btn") as HTMLElement | null) ??
      this.doc.getElementById(`prism-${domIdSuffix}-sidenav-btn`);
    const existingDivider = existingButton?.parentElement?.previousElementSibling;
    if (existingDivider?.classList.contains("prism-sidenav-divider")) {
      existingDivider.remove();
    }
    existingButton?.parentElement?.remove();
    const existingHost =
      (paneContainer.querySelector(`#prism-${domIdSuffix}-pane-host`) as HTMLElement | null) ??
      this.doc.getElementById(`prism-${domIdSuffix}-pane-host`);
    existingHost?.remove();

    const divider = this.doc.createElementNS(XHTML_NS, "div") as HTMLDivElement;
    divider.className = "divider prism-sidenav-divider";

    const wrapper = this.doc.createElementNS(XHTML_NS, "div") as HTMLDivElement;
    wrapper.className = "pin-wrapper prism-sidenav-wrapper";

    const shortcutLabel = formatShortcutLabel(this.getToggleShortcut(), this.isMac);
    const tooltipLabel = t(this.getResolvedUiLocale(), "host.toolbarTooltip", {
      shortcut: shortcutLabel,
    });
    const button = this.doc.createElementNS(XHTML_NS, "div") as HTMLDivElement;
    button.id = `prism-${domIdSuffix}-sidenav-btn`;
    button.className = "btn prism-sidenav-btn";
    button.setAttribute("tabindex", "0");
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", "false");
    button.setAttribute("aria-label", tooltipLabel);
    button.setAttribute("title", tooltipLabel);
    button.setAttribute("tooltiptext", tooltipLabel);
    wrapper.appendChild(button);

    notesWrapper.insertAdjacentElement("afterend", wrapper);
    notesWrapper.insertAdjacentElement("afterend", divider);

    const paneHost = this.doc.createElementNS(XHTML_NS, "div") as HTMLDivElement;
    paneHost.id = `prism-${domIdSuffix}-pane-host`;
    paneHost.className = "prism-pane-host";
    paneHost.setAttribute("data-active", "false");

    if (insertHostBefore && insertHostBefore.parentElement === paneContainer) {
      paneContainer.insertBefore(paneHost, insertHostBefore);
    } else {
      paneContainer.appendChild(paneHost);
    }

    const slot: PanelSlot = {
      slotKey,
      domIdSuffix,
      kind,
      libraryView: libraryView ?? null,
      tabId: tabId ?? null,
      sidenav,
      nativeDeck,
      paneContainer,
      paneHost,
      iframe: null,
      divider,
      wrapper,
      button,
      active: false,
      uiReady: false,
      wasCollapsedBeforeOpen: false,
      disposers: [],
    };

    const onButtonClick = (event: MouseEvent) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (slot.active && !this.isSlotPaneCollapsed(slot)) {
        this.deactivateSlot(slot, false);
      } else {
        this.activateSlot(slot);
      }
    };

    const onButtonKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        if (slot.active && !this.isSlotPaneCollapsed(slot)) {
          this.deactivateSlot(slot, false);
        } else {
          this.activateSlot(slot);
        }
      }
    };

    const onSidenavCaptureClick = (event: Event) => {
      if (!slot.active) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (!target || target === button || wrapper.contains(target)) {
        return;
      }
      const btn = target.closest?.(".btn") as HTMLElement | null;
      if (!btn) {
        return;
      }
      if (btn.dataset.pane) {
        this.deactivateSlot(slot, false);
      }
    };

    const onPaneHostDragStop = (event: Event) => {
      if (!slot.active) return;
      // Keep drag-and-drop events inside Prism's chrome iframe from bubbling up into
      // Zotero's `#zotero-pane` / `#zotero-context-pane` / main XUL window handlers.
      event.stopPropagation();
    };

    const onPaneHostKeyStop = (event: Event) => {
      if (!slot.active) return;
      const ke = event as KeyboardEvent;
      if (
        event.type === "keydown" &&
        isToggleSidebarShortcut(ke, this.isMac, this.getToggleShortcut())
      ) {
        return;
      }
      // Keep keyboard events (especially direction keys inside TipTap / <input> / <textarea>)
      // from bubbling out of Prism's chrome:// iframe into Zotero's #zotero-item-pane,
      // #zotero-context-pane, sidenav, or main XUL window, which otherwise steals input focus.
      event.stopPropagation();
    };

    button.addEventListener("click", onButtonClick);
    button.addEventListener("keydown", onButtonKeyDown);
    sidenav.addEventListener("click", onSidenavCaptureClick, true);
    paneHost.addEventListener("dragenter", onPaneHostDragStop, false);
    paneHost.addEventListener("dragover", onPaneHostDragStop, false);
    paneHost.addEventListener("drop", onPaneHostDragStop, false);
    paneHost.addEventListener("keydown", onPaneHostKeyStop, false);
    paneHost.addEventListener("keypress", onPaneHostKeyStop, false);
    paneHost.addEventListener("keyup", onPaneHostKeyStop, false);

    slot.disposers.push(
      () => button.removeEventListener("click", onButtonClick),
      () => button.removeEventListener("keydown", onButtonKeyDown),
      () => sidenav.removeEventListener("click", onSidenavCaptureClick, true),
      () => paneHost.removeEventListener("dragenter", onPaneHostDragStop, false),
      () => paneHost.removeEventListener("dragover", onPaneHostDragStop, false),
      () => paneHost.removeEventListener("drop", onPaneHostDragStop, false),
      () => paneHost.removeEventListener("keydown", onPaneHostKeyStop, false),
      () => paneHost.removeEventListener("keypress", onPaneHostKeyStop, false),
      () => paneHost.removeEventListener("keyup", onPaneHostKeyStop, false),
    );

    return slot;
  }

  private destroySlot(slot: PanelSlot): void {
    if (slot.active) {
      this.deactivateSlot(slot, false);
    }
    for (const dispose of slot.disposers) {
      try {
        dispose();
      } catch {
        // Ignore teardown errors
      }
    }
    slot.disposers.length = 0;
    slot.divider.remove();
    slot.wrapper.remove();
    slot.paneHost.remove();
    slot.iframe = null;
  }

  private getCurrentSlot(): PanelSlot | undefined {
    if (isLibraryTabActive(this.win)) {
      return this.getActiveLibrarySlot() ?? this.getReaderSlot();
    }
    return this.getReaderSlot() ?? this.getActiveLibrarySlot();
  }

  private isElementCollapsed(el: CollapsibleElement | null | undefined): boolean {
    if (!el) return false;
    if (typeof el.collapsed === "boolean") {
      return el.collapsed;
    }
    return el.hasAttribute("collapsed") && el.getAttribute("collapsed") !== "false";
  }

  private setElementCollapsed(el: CollapsibleElement | null | undefined, collapsed: boolean): void {
    if (!el) return;
    if (typeof el.collapsed === "boolean") {
      el.collapsed = collapsed;
      return;
    }
    if (collapsed) {
      el.setAttribute("collapsed", "true");
    } else {
      el.removeAttribute("collapsed");
    }
  }

  private isSlotPaneCollapsed(slot: PanelSlot): boolean {
    if (slot.kind === "reader") {
      if (this.win.ZoteroContextPane) {
        return Boolean(this.win.ZoteroContextPane.collapsed);
      }
      const box = this.doc.getElementById("zotero-context-pane") as CollapsibleElement | null;
      return this.isElementCollapsed(box);
    }
    return this.isElementCollapsed(slot.paneContainer as CollapsibleElement);
  }

  private setSlotPaneCollapsed(slot: PanelSlot, collapsed: boolean): void {
    if (slot.kind === "reader") {
      if (this.win.ZoteroContextPane) {
        this.win.ZoteroContextPane.collapsed = collapsed;
        return;
      }
      const box = this.doc.getElementById("zotero-context-pane") as CollapsibleElement | null;
      this.setElementCollapsed(box, collapsed);
      return;
    }
    this.setElementCollapsed(slot.paneContainer as CollapsibleElement, collapsed);
  }

  private activateSlot(slot: PanelSlot): void {
    slot.wasCollapsedBeforeOpen = this.isSlotPaneCollapsed(slot);
    if (slot.wasCollapsedBeforeOpen) {
      this.setSlotPaneCollapsed(slot, false);
    }

    slot.active = true;
    slot.nativeDeck.style.display = "none";
    slot.paneHost.setAttribute("data-active", "true");
    slot.sidenav.classList.add("prism-chat-active");
    slot.button.setAttribute("aria-selected", "true");

    this.ensureSlotIframeLoaded(slot);
    this.pushContext(true);
    this.startContextPoll();

    if (slot.uiReady) {
      if (slot.missedLiveStreamDeltas && slot.loadedStoreKey && slot.iframe?.contentWindow) {
        slot.missedLiveStreamDeltas = false;
        void this.handleLoadChatStore(
          slot.iframe.contentWindow,
          slot.loadedStoreKey,
          slot.loadedScope ?? (slot.loadedStoreKey === WORKSPACE_STORE_KEY ? "library" : "paper"),
        );
      }
      this.flushPendingAttachments(slot);
      this.focusSlotInput(slot);
    }
  }

  private deactivateSlot(slot: PanelSlot, restoreCollapse: boolean): void {
    slot.active = false;
    slot.paneHost.setAttribute("data-active", "false");
    slot.nativeDeck.style.display = "";
    slot.sidenav.classList.remove("prism-chat-active");
    slot.button.setAttribute("aria-selected", "false");

    if (restoreCollapse && slot.wasCollapsedBeforeOpen) {
      this.setSlotPaneCollapsed(slot, true);
    }
    slot.wasCollapsedBeforeOpen = false;

    if (!this.hasAnyActiveSlot()) {
      this.stopContextPoll();
    }
  }

  private hasAnyActiveSlot(): boolean {
    for (const slot of this.slots.values()) {
      if (slot.active) {
        return true;
      }
    }
    return false;
  }

  private isCurrentTabSlotVisible(): boolean {
    const slot = this.getCurrentSlot();
    return Boolean(slot && slot.active && !this.isSlotPaneCollapsed(slot));
  }

  private ensureSlotIframeLoaded(slot: PanelSlot): void {
    if (slot.iframe) {
      return;
    }
    const iframe = this.doc.createElementNS(XHTML_NS, "iframe") as HTMLIFrameElement;
    iframe.id = `prism-${slot.domIdSuffix}-sidebar-frame`;
    iframe.className = "prism-sidebar-frame";
    iframe.setAttribute(
      "src",
      `chrome://${PLUGIN_REF}/content/sidebar.html?slot=${slot.kind}&slotKey=${encodeURIComponent(slot.slotKey)}&token=${encodeURIComponent(this.bridgeToken)}`,
    );
    const onIframeKeyStop = (event: Event) => {
      if (!slot.active) return;
      const ke = event as KeyboardEvent;
      if (
        event.type === "keydown" &&
        isToggleSidebarShortcut(ke, this.isMac, this.getToggleShortcut())
      ) {
        return;
      }
      event.stopPropagation();
    };
    iframe.addEventListener("keydown", onIframeKeyStop, false);
    iframe.addEventListener("keypress", onIframeKeyStop, false);
    iframe.addEventListener("keyup", onIframeKeyStop, false);
    slot.disposers.push(
      () => iframe.removeEventListener("keydown", onIframeKeyStop, false),
      () => iframe.removeEventListener("keypress", onIframeKeyStop, false),
      () => iframe.removeEventListener("keyup", onIframeKeyStop, false),
    );
    slot.paneHost.appendChild(iframe);
    slot.iframe = iframe;
  }

  private getSettingsWindow(): Window | null {
    if (this.settingsWin && !this.settingsWin.closed) {
      return this.settingsWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (
            candidate &&
            !candidate.closed &&
            String(candidate.location?.href ?? "").includes(
              `chrome://${PLUGIN_REF}/content/settings.html`,
            )
          ) {
            this.settingsWin = candidate;
            return candidate;
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private getHistoryWindow(): Window | null {
    if (this.historyWin && !this.historyWin.closed) {
      return this.historyWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (
            candidate &&
            !candidate.closed &&
            String(candidate.location?.href ?? "").includes(
              `chrome://${PLUGIN_REF}/content/history.html`,
            )
          ) {
            this.historyWin = candidate;
            return candidate;
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private getExtractionWindow(): Window | null {
    if (this.extractionWin && !this.extractionWin.closed) {
      return this.extractionWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (candidate && !candidate.closed) {
            const href = String(candidate.location?.href ?? "");
            if (
              href.includes(`chrome://${PLUGIN_REF}/content/extraction.html`) &&
              !href.includes("slot=extractionViewer")
            ) {
              this.extractionWin = candidate;
              return candidate;
            }
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private isExtractionWindow(targetWin: Window | null | undefined): boolean {
    if (!targetWin) {
      return false;
    }
    const extWin = this.getExtractionWindow();
    return Boolean(extWin && targetWin === extWin);
  }

  private getExtractionViewerWindow(): Window | null {
    if (this.extractionViewerWin && !this.extractionViewerWin.closed) {
      return this.extractionViewerWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (candidate && !candidate.closed) {
            const href = String(candidate.location?.href ?? "");
            if (
              href.includes(`chrome://${PLUGIN_REF}/content/extraction.html`) &&
              href.includes("slot=extractionViewer")
            ) {
              this.extractionViewerWin = candidate;
              return candidate;
            }
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private isExtractionViewerWindow(targetWin: Window | null | undefined): boolean {
    if (!targetWin) {
      return false;
    }
    const viewerWin = this.getExtractionViewerWindow();
    return Boolean(viewerWin && targetWin === viewerWin);
  }

  private isAnyExtractionWindow(targetWin: Window | null | undefined): boolean {
    return this.isExtractionWindow(targetWin) || this.isExtractionViewerWindow(targetWin);
  }

  private broadcastToExtractionWindows(
    payload: HostToUiMessage,
    replyWin?: Window | null,
  ): void {
    const targets = new Set<Window>();
    if (replyWin && !replyWin.closed) {
      targets.add(replyWin);
    }
    const extWin = this.getExtractionWindow();
    if (extWin && !extWin.closed) {
      targets.add(extWin);
    }
    const viewerWin = this.getExtractionViewerWindow();
    if (viewerWin && !viewerWin.closed) {
      targets.add(viewerWin);
    }
    for (const target of targets) {
      this.postToWindow(target, payload);
    }
  }

  private getGraphWindow(): Window | null {
    if (this.graphWin && !this.graphWin.closed) {
      return this.graphWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (
            candidate &&
            !candidate.closed &&
            String(candidate.location?.href ?? "").includes(
              `chrome://${PLUGIN_REF}/content/graph.html`,
            )
          ) {
            this.graphWin = candidate;
            return candidate;
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private getSlidesWindow(): Window | null {
    if (this.slidesWin && !this.slidesWin.closed) {
      return this.slidesWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (
            candidate &&
            !candidate.closed &&
            String(candidate.location?.href ?? "").includes(
              `chrome://${PLUGIN_REF}/content/slides.html`,
            )
          ) {
            this.slidesWin = candidate;
            return candidate;
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private getBenchmarkWindow(): Window | null {
    if (this.benchmarkWin && !this.benchmarkWin.closed) {
      return this.benchmarkWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (
            candidate &&
            !candidate.closed &&
            String(candidate.location?.href ?? "").includes(
              `chrome://${PLUGIN_REF}/content/benchmark.html`,
            )
          ) {
            this.benchmarkWin = candidate;
            return candidate;
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private getFieldPulseWindow(): Window | null {
    if (this.fieldPulseWin && !this.fieldPulseWin.closed) {
      return this.fieldPulseWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (
            candidate &&
            !candidate.closed &&
            String(candidate.location?.href ?? "").includes(
              `chrome://${PLUGIN_REF}/content/field-pulse.html`,
            )
          ) {
            this.fieldPulseWin = candidate;
            return candidate;
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private getCanvasWindow(): Window | null {
    if (this.canvasWin && !this.canvasWin.closed) {
      return this.canvasWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (
            candidate &&
            !candidate.closed &&
            String(candidate.location?.href ?? "").includes(
              `chrome://${PLUGIN_REF}/content/canvas.html`,
            )
          ) {
            this.canvasWin = candidate;
            return candidate;
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private getPreviewWindow(): Window | null {
    if (this.previewWin && !this.previewWin.closed) {
      return this.previewWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (
            candidate &&
            !candidate.closed &&
            String(candidate.location?.href ?? "").includes(
              `chrome://${PLUGIN_REF}/content/preview.html`,
            )
          ) {
            this.previewWin = candidate;
            return candidate;
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private getUpdatePromptWindow(): Window | null {
    if (this.updatePromptWin && !this.updatePromptWin.closed) {
      return this.updatePromptWin;
    }
    try {
      const wm = (
        Services as unknown as {
          wm?: {
            getEnumerator?: (type: string | null) => {
              hasMoreElements: () => boolean;
              getNext: () => Window;
            };
          };
        }
      )?.wm;
      const enumerator = wm?.getEnumerator?.(null);
      while (enumerator?.hasMoreElements()) {
        const candidate = enumerator.getNext();
        try {
          if (
            candidate &&
            !candidate.closed &&
            String(candidate.location?.href ?? "").includes(
              `chrome://${PLUGIN_REF}/content/update-prompt.html`,
            )
          ) {
            this.updatePromptWin = candidate;
            return candidate;
          }
        } catch {
          // Ignore non-inspectable windows
        }
      }
    } catch {
      // Ignore Services.wm fallback failure
    }
    return null;
  }

  private resolveMessageTarget(
    source: MessageEventSource | null,
    sourceKind?: UiSourceKind,
  ): { slot?: PanelSlot; replyWin: Window | null } {
    if (source && (sourceKind === "reader" || sourceKind === "library" || !sourceKind)) {
      for (const slot of this.slots.values()) {
        if (slot.iframe?.contentWindow && slot.iframe.contentWindow === source) {
          return { slot, replyWin: slot.iframe.contentWindow };
        }
      }
    }
    if (sourceKind === "reader") {
      const slot = this.getReaderSlot();
      const replyWin = slot?.iframe?.contentWindow ?? (source as Window | null) ?? null;
      return { slot, replyWin };
    }
    if (sourceKind === "library") {
      const slot = this.getActiveLibrarySlot();
      const replyWin = slot?.iframe?.contentWindow ?? (source as Window | null) ?? null;
      return { slot, replyWin };
    }
    if (sourceKind === "settings") {
      const replyWin = this.getSettingsWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }
    if (sourceKind === "history") {
      const replyWin = this.getHistoryWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }
    if (sourceKind === "extraction") {
      const replyWin = this.getExtractionWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }
    if (sourceKind === "extractionViewer") {
      const replyWin = this.getExtractionViewerWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }
    if (sourceKind === "graph") {
      const replyWin = this.getGraphWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }
    if (sourceKind === "slides") {
      const replyWin = this.getSlidesWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }
    if (sourceKind === "benchmark") {
      const replyWin = this.getBenchmarkWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }
    if (sourceKind === "fieldPulse") {
      const replyWin = this.getFieldPulseWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }
    if (sourceKind === "canvas") {
      const replyWin = this.getCanvasWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }
    if (sourceKind === "preview") {
      const replyWin = this.getPreviewWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }
    if (sourceKind === "updatePrompt") {
      const replyWin = this.getUpdatePromptWindow() ?? ((source as Window | null) ?? null);
      return { replyWin };
    }

    if (source) {
      for (const slot of this.slots.values()) {
        if (slot.iframe?.contentWindow && slot.iframe.contentWindow === source) {
          return { slot, replyWin: slot.iframe.contentWindow };
        }
      }
      const settingsWin = this.getSettingsWindow();
      if (settingsWin && settingsWin === source) {
        return { replyWin: settingsWin };
      }
      const historyWin = this.getHistoryWindow();
      if (historyWin && historyWin === source) {
        return { replyWin: historyWin };
      }
      const extractionWin = this.getExtractionWindow();
      if (extractionWin && extractionWin === source) {
        return { replyWin: extractionWin };
      }
      const extractionViewerWin = this.getExtractionViewerWindow();
      if (extractionViewerWin && extractionViewerWin === source) {
        return { replyWin: extractionViewerWin };
      }
      const graphWin = this.getGraphWindow();
      if (graphWin && graphWin === source) {
        return { replyWin: graphWin };
      }
      const slidesWin = this.getSlidesWindow();
      if (slidesWin && slidesWin === source) {
        return { replyWin: slidesWin };
      }
      const benchmarkWin = this.getBenchmarkWindow();
      if (benchmarkWin && benchmarkWin === source) {
        return { replyWin: benchmarkWin };
      }
      const fieldPulseWin = this.getFieldPulseWindow();
      if (fieldPulseWin && fieldPulseWin === source) {
        return { replyWin: fieldPulseWin };
      }
      const canvasWin = this.getCanvasWindow();
      if (canvasWin && canvasWin === source) {
        return { replyWin: canvasWin };
      }
      const previewWin = this.getPreviewWindow();
      if (previewWin && previewWin === source) {
        return { replyWin: previewWin };
      }
      const updatePromptWin = this.getUpdatePromptWindow();
      if (updatePromptWin && updatePromptWin === source) {
        return { replyWin: updatePromptWin };
      }
    }

    const fallbackSlot = this.getCurrentSlot();
    return {
      slot: fallbackSlot,
      replyWin: fallbackSlot?.iframe?.contentWindow ?? (source as Window | null) ?? null,
    };
  }

  private getFocusedActiveSlot(): PanelSlot | null {
    const docActive = this.doc.activeElement;
    let focusedWin: Window | null;
    try {
      focusedWin =
        (Services as unknown as { focus?: { focusedWindow?: Window | null } })?.focus
          ?.focusedWindow ?? null;
    } catch {
      focusedWin = null;
    }
    for (const slot of this.slots.values()) {
      if (!slot.active || this.isSlotPaneCollapsed(slot) || !slot.iframe) {
        continue;
      }
      const contentWin = slot.iframe.contentWindow;
      if (
        docActive === slot.iframe ||
        (docActive && slot.paneHost.contains(docActive)) ||
        (contentWin && focusedWin === contentWin)
      ) {
        return slot;
      }
    }
    return null;
  }

  private bindKeyboardShortcut(): void {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isToggleSidebarShortcut(event, this.isMac, this.getToggleShortcut())) {
        event.preventDefault();
        event.stopPropagation();
        this.toggle();
        return;
      }
      if (isInChatFindShortcut(event, this.isMac)) {
        const focusedSlot = this.getFocusedActiveSlot();
        if (focusedSlot && focusedSlot.uiReady) {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          this.postToSlot(focusedSlot, {
            channel: BRIDGE_CHANNEL,
            type: "host:openInChatFind",
          });
        }
      }
    };
    this.win.addEventListener("keydown", onKeyDown, true);
    this.disposers.push(() => this.win.removeEventListener("keydown", onKeyDown, true));
  }

  /**
   * Detects whether Gecko currently has an active external OS file drag session (Finder/Explorer).
   */
  private isExternalFileDragSessionActive(): boolean {
    if (Date.now() < this.externalFileDragActiveUntil) {
      return true;
    }
    try {
      const comps = (
        globalThis as unknown as {
          Components?: {
            classes?: Record<string, { getService: (iface: unknown) => unknown }>;
            interfaces?: { nsIDragService?: unknown };
          };
        }
      ).Components;
      const dragService = comps?.classes?.["@mozilla.org/widget/dragservice;1"]?.getService(
        comps.interfaces?.nsIDragService,
      ) as
        | {
            getCurrentSession?: () => {
              sourceNode?: Node | null;
              dataTransfer?: DataTransfer | null;
              isDataFlavorSupported?: (flavor: string) => boolean;
            } | null;
          }
        | undefined;
      const session = dragService?.getCurrentSession?.();
      if (!session || session.sourceNode) {
        return false;
      }
      if (session.isDataFlavorSupported?.("application/x-moz-file")) {
        return true;
      }
      if (isExternalFileDragTypes(session.dataTransfer?.types)) {
        return true;
      }
    } catch {
      // Ignore XPCOM drag service unavailability
    }
    return false;
  }

  /**
   * Prevents Zotero from auto-switching from the active PDF Reader tab to the Library/Collections
   * tab (`zotero-pane`) when dragging an external PC file across the window toward Prism's open
   * reader sidebar. Dragging directly over the top tab bar (e.g. Library tab button) or when Prism
   * is closed preserves Zotero's normal file-import tab switching.
   */
  private bindExternalFileDragTabGuard(): void {
    if (this.tabDragGuardBound) {
      return;
    }
    const tabs = this.win.Zotero_Tabs;
    if (!tabs || typeof tabs.select !== "function") {
      return;
    }
    this.tabDragGuardBound = true;

    const isEventOnLibraryTabButton = (event: DragEvent): boolean => {
      const target = event.target as HTMLElement | null;
      if (!target || typeof target.closest !== "function") return false;
      return Boolean(
        target.closest(
          '[data-id="zotero-pane"], #tab-zotero-pane, .tab-library, .tab[type="library"], .tab[data-type="library"]',
        ),
      );
    };

    const onWinDragTrack = (event: DragEvent) => {
      if (!isExternalFileDragTypes(event.dataTransfer?.types)) {
        return;
      }
      this.isHoveringTabBarDuringDrag = isEventOnLibraryTabButton(event);
      this.externalFileDragActiveUntil = Date.now() + 900;
    };

    const onWinDragClear = () => {
      this.isHoveringTabBarDuringDrag = false;
      this.externalFileDragActiveUntil = 0;
    };

    this.win.addEventListener("dragenter", onWinDragTrack, true);
    this.win.addEventListener("dragover", onWinDragTrack, true);
    this.win.addEventListener("drop", onWinDragClear, true);
    this.win.addEventListener("dragend", onWinDragClear, true);

    const originalSelect = tabs.select;
    const wrappedSelect = (id: string, ...args: unknown[]) => {
      const readerSlot = this.getReaderSlot();
      const isPrismReaderOpen = Boolean(
        readerSlot?.active && !this.isSlotPaneCollapsed(readerSlot),
      );
      const targetTabId = String(id ?? "");
      const rawTabType = tabs._tabs?.find((t) => t.id === targetTabId)?.type;
      const targetTabType =
        rawTabType ?? (isLibraryTabId(this.win, targetTabId) ? "library" : undefined);
      if (
        shouldBlockLibraryTabSwitchDuringExternalFileDrag({
          targetTabId,
          targetTabType,
          currentTabType: tabs.selectedType,
          isPrismReaderOpen,
          isExternalFileDragActive: this.isExternalFileDragSessionActive(),
          isHoveringTabBar: this.isHoveringTabBarDuringDrag,
        })
      ) {
        logger.debug(
          "Prevented auto-switch to Library tab during external file drag while Prism Reader sidebar is open.",
        );
        return undefined;
      }
      return originalSelect.call(tabs, id, ...args);
    };

    tabs.select = wrappedSelect;

    this.disposers.push(() => {
      this.win.removeEventListener("dragenter", onWinDragTrack, true);
      this.win.removeEventListener("dragover", onWinDragTrack, true);
      this.win.removeEventListener("drop", onWinDragClear, true);
      this.win.removeEventListener("dragend", onWinDragClear, true);
      if (tabs.select === wrappedSelect) {
        tabs.select = originalSelect;
      }
      this.tabDragGuardBound = false;
      this.isHoveringTabBarDuringDrag = false;
      this.externalFileDragActiveUntil = 0;
    });
  }

  private bindMessageBridge(): void {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as UiToHostMessage | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) {
        return;
      }
      if (data.token !== this.bridgeToken) {
        logger.debug(
          `Ignored Prism bridge message "${data.type}" with mismatched token (origin=${event.origin}).`,
        );
        return;
      }

      const { slot, replyWin } = this.resolveMessageTarget(event.source, data.sourceKind);
      if (!replyWin) {
        logger.debug(
          `No reply window for Prism bridge message "${data.type}" (sourceKind=${data.sourceKind ?? "unknown"}).`,
        );
        return;
      }

      switch (data.type) {
        case "ui:ready": {
          if (slot) {
            slot.uiReady = true;
            this.sendInitPayloadToWindow(replyWin);
            this.flushPendingAttachments(slot);
            if (slot.active) {
              this.postToWindow(replyWin, { channel: BRIDGE_CHANNEL, type: "host:focusInput" });
            }
          } else {
            this.sendInitPayloadToWindow(replyWin);
            if (replyWin === this.getHistoryWindow()) {
              void this.sendHistoryOverviewToWindow(replyWin, this.lastHistoryQuery);
            } else if (this.isExtractionWindow(replyWin)) {
              void this.sendExtractionCatalogToWindow(replyWin);
            } else if (this.isExtractionViewerWindow(replyWin)) {
              void this.sendExtractionViewerStateToWindow(replyWin);
            } else if (replyWin === this.getGraphWindow()) {
              void this.sendGraphCatalogToWindow(replyWin);
            } else if (replyWin === this.getSlidesWindow()) {
              this.syncSlidesWindowTitle();
              void this.sendSlidesInitToWindow(replyWin);
            } else if (replyWin === this.getBenchmarkWindow()) {
              this.syncBenchmarkWindowTitle();
              void this.sendBenchmarkInitToWindow(replyWin);
            } else if (replyWin === this.getFieldPulseWindow()) {
              this.syncFieldPulseWindowTitle();
              void this.sendFieldPulseInitToWindow(replyWin);
            } else if (replyWin === this.getCanvasWindow()) {
              this.syncCanvasWindowTitle();
              void this.sendCanvasInitToWindow(replyWin);
            } else if (replyWin === this.getPreviewWindow() && this.pendingVisualPreview) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:visualPreviewData",
                payload: this.pendingVisualPreview,
              });
            }
          }
          break;
        }
        case "ui:requestContext": {
          this.pushContext(true);
          break;
        }
        case "ui:closeSidebar": {
          if (slot) {
            this.deactivateSlot(slot, true);
          } else if (this.isExtractionWindow(replyWin)) {
            const shellWin = this.getExtractionWindow();
            if (shellWin && !shellWin.closed) {
              shellWin.close();
            }
          } else if (this.isExtractionViewerWindow(replyWin)) {
            const shellWin = this.getExtractionViewerWindow();
            if (shellWin && !shellWin.closed) {
              shellWin.close();
            }
          } else if (replyWin === this.getGraphWindow()) {
            const shellWin = this.getGraphWindow();
            if (shellWin && !shellWin.closed) {
              shellWin.close();
            }
          } else if (replyWin === this.getSlidesWindow()) {
            const shellWin = this.getSlidesWindow();
            if (shellWin && !shellWin.closed) {
              shellWin.close();
            }
          } else if (replyWin === this.getBenchmarkWindow()) {
            const shellWin = this.getBenchmarkWindow();
            if (shellWin && !shellWin.closed) {
              shellWin.close();
            }
          } else if (replyWin === this.getFieldPulseWindow()) {
            const shellWin = this.getFieldPulseWindow();
            if (shellWin && !shellWin.closed) {
              shellWin.close();
            }
          } else if (replyWin === this.getCanvasWindow()) {
            const shellWin = this.getCanvasWindow();
            if (shellWin && !shellWin.closed) {
              shellWin.close();
            }
          } else if (
            (replyWin === this.settingsWin ||
              replyWin === this.historyWin ||
              replyWin === this.previewWin ||
              replyWin === this.updatePromptWin) &&
            !replyWin.closed
          ) {
            replyWin.close();
          }
          break;
        }
        case "ui:toggleSidebar": {
          this.toggle();
          break;
        }
        case "ui:openSettings": {
          this.openSettingsWindow({
            tab: data.initialTab,
            newProviderCategory: data.newProviderCategory,
            anchorId: data.anchorId,
          });
          break;
        }
        case "ui:openHistoryWindow": {
          this.openHistoryWindow({
            filter: data.initialFilter,
          });
          break;
        }
        case "ui:openExtractionWindow": {
          this.openExtractionWindow({
            selectionMode: data.selectionMode,
            preselectedItemKeys: data.preselectedItemKeys,
          });
          break;
        }
        case "ui:openCitationGraphWindow": {
          this.openCitationGraphWindow({
            seedItemKeys: data.seedItemKeys,
            collectionKey: data.collectionKey,
            mode: data.mode,
            selectionMode: data.selectionMode,
          });
          break;
        }
        case "ui:openSlidesWindow": {
          this.openSlidesStudioWindow({
            itemKeys: data.itemKeys,
            libraryID: data.libraryID,
            focusHint: data.focusHint,
            seedContextSummary: data.seedContextSummary,
            deckId: data.deckId,
          });
          break;
        }
        case "ui:planSlideDeck": {
          void this.handlePlanSlideDeck(replyWin, data.request);
          break;
        }
        case "ui:generateSlideDeck": {
          void this.handleGenerateSlideDeck(replyWin, data.request);
          break;
        }
        case "ui:cancelSlideDeck": {
          slidesStudioManager.cancelRun(data.requestId);
          break;
        }
        case "ui:searchSlideSourcePapers": {
          void (async () => {
            const res = await slidesStudioManager.searchSourcePapers(
              this.win,
              data.query,
              data.libraryID,
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:slidesSourcePapersSearchResult",
              requestId: data.requestId,
              papers: res.papers,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:duplicateSlideDeckHistory": {
          void (async () => {
            const res = await slidesStudioManager.duplicateDeckLocal(data.deckId);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:slidesHistoryList",
              history: res.history,
              loadedDeck: res.duplicatedDeck,
            });
          })();
          break;
        }
        case "ui:regenerateSingleSlide": {
          void this.handleRegenerateSingleSlide(replyWin, data.request);
          break;
        }
        case "ui:slidesAgentChat": {
          void this.handleSlidesAgentChat(replyWin, data.request);
          break;
        }
        case "ui:cancelSlidesAgentChat": {
          slidesStudioManager.cancelRun(data.requestId);
          break;
        }
        case "ui:renderSlidePdfPage": {
          void (async () => {
            const res = await slidesStudioManager.renderPdfPageForPicker(
              this.win,
              data.itemKey,
              data.pageNumber,
              data.libraryID,
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:slidesPageRenderResult",
              requestId: data.requestId,
              itemKey: data.itemKey,
              pageNumber: data.pageNumber,
              totalPages: res.totalPages,
              ok: res.ok,
              dataUrl: res.dataUrl,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:recropSlideFigure": {
          void (async () => {
            const res = await slidesStudioManager.recropFigureFromPage(this.win, data.request);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:slidesFigureCropResult",
              requestId: data.request.requestId,
              ok: res.ok,
              figure: res.figure,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:autoDetectSlidePdfFigures": {
          void (async () => {
            const res = await slidesStudioManager.autoDetectFiguresOnPage(
              this.win,
              data.itemKey,
              data.pageNumber,
              data.libraryID,
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:slidesAutoDetectFiguresResult",
              requestId: data.requestId,
              ok: res.ok,
              itemKey: data.itemKey,
              pageNumber: data.pageNumber,
              totalPages: res.totalPages,
              pageDataUrl: res.pageDataUrl,
              figures: res.figures,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:saveSlideDeckLocal": {
          void (async () => {
            await slidesStudioManager.saveDeckLocal(data.deck);
            const history = await slidesStudioManager.listHistorySummaries();
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:slidesHistoryList",
              history,
            });
          })();
          break;
        }
        case "ui:loadSlideDeckHistory": {
          void (async () => {
            const history = await slidesStudioManager.listHistorySummaries();
            const loadedDeck = data.deckId
              ? await slidesStudioManager.loadDeckById(data.deckId)
              : undefined;
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:slidesHistoryList",
              history,
              loadedDeck,
            });
          })();
          break;
        }
        case "ui:deleteSlideDeckHistory": {
          void (async () => {
            const history = await slidesStudioManager.deleteDeckLocal(data.deckId);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:slidesHistoryList",
              history,
            });
          })();
          break;
        }
        case "ui:exportSlideDeck": {
          void (async () => {
            const pickerWin = (() => {
              try {
                return replyWin && replyWin.top === replyWin ? replyWin : this.win;
              } catch {
                return this.win;
              }
            })();
            const res = await slidesStudioManager.exportDeck(pickerWin, data.deck, data.format);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:slidesExportResult",
              requestId: data.requestId,
              ok: res.ok,
              format: data.format,
              cancelled: res.cancelled,
              message: res.message,
            });
          })();
          break;
        }
        case "ui:saveSlideDeckToZotero": {
          void (async () => {
            const res = await slidesStudioManager.proposeSaveDeckToZotero({
              deck: data.deck,
              format: data.format,
              targetItemKey: data.targetItemKey,
              libraryID: data.libraryID,
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:slidesSaveZoteroProposal",
              requestId: data.requestId,
              ok: Boolean(res.proposal),
              proposal: res.proposal,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:openBenchmarkWindow": {
          this.openBenchmarkExplorerWindow({
            itemKeys: data.itemKeys,
            collectionKey: data.collectionKey,
            libraryID: data.libraryID,
            focusHint: data.focusHint,
            sourceLabel: data.sourceLabel,
            matrixSnapshot: data.matrixSnapshot,
            datasetId: data.datasetId,
          });
          break;
        }
        case "ui:runBenchmarkExtraction": {
          void this.handleRunBenchmarkExtraction(replyWin, data.request);
          break;
        }
        case "ui:cancelBenchmarkExtraction": {
          benchmarkExplorerManager.cancelRun(data.requestId);
          break;
        }
        case "ui:searchBenchmarkSourcePapers": {
          void (async () => {
            const res = await benchmarkExplorerManager.searchSourcePapers(
              this.win,
              data.query,
              data.libraryID,
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:benchmarkSourcePapersSearchResult",
              requestId: data.requestId,
              papers: res.papers,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:importBenchmarkMatrix": {
          void (async () => {
            const res = await benchmarkExplorerManager.importFromSavedMatrix(data.matrixId);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:benchmarkResult",
              requestId: data.requestId,
              ok: res.ok,
              dataset: res.dataset,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:saveBenchmarkLocal": {
          void (async () => {
            const history = await benchmarkExplorerManager.saveDatasetLocal(data.dataset);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:benchmarkHistoryList",
              history,
            });
          })();
          break;
        }
        case "ui:loadBenchmarkHistory": {
          void (async () => {
            const history = await benchmarkExplorerManager.listHistorySummaries();
            const loadedDataset = data.datasetId
              ? await benchmarkExplorerManager.loadDatasetById(data.datasetId)
              : undefined;
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:benchmarkHistoryList",
              history,
              loadedDataset,
            });
          })();
          break;
        }
        case "ui:deleteBenchmarkHistory": {
          void (async () => {
            const history = await benchmarkExplorerManager.deleteDatasetLocal(data.datasetId);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:benchmarkHistoryList",
              history,
            });
          })();
          break;
        }
        case "ui:exportBenchmark": {
          void (async () => {
            const pickerWin = (() => {
              try {
                return replyWin && replyWin.top === replyWin ? replyWin : this.win;
              } catch {
                return this.win;
              }
            })();
            const res = await benchmarkExplorerManager.exportBenchmarkFile(pickerWin, {
              format: data.format,
              filenameBase: data.filenameBase,
              content: data.content,
              pngDataUrl: data.pngDataUrl,
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:benchmarkExportResult",
              requestId: data.requestId,
              format: data.format,
              ok: res.ok,
              cancelled: res.cancelled,
              message: res.message,
            });
          })();
          break;
        }
        case "ui:saveBenchmarkToZotero": {
          void (async () => {
            const res = await benchmarkExplorerManager.proposeSaveBenchmarkToZotero({
              format: data.format,
              content: data.content,
              title: data.title,
              targetItemKey: data.targetItemKey,
              libraryID: data.libraryID,
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:benchmarkSaveZoteroProposal",
              requestId: data.requestId,
              ok: Boolean(res.proposal),
              proposal: res.proposal,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:openFieldPulseWindow": {
          this.openFieldPulseWindow({
            collectionKey: data.collectionKey,
            autoScan: data.autoScan,
          });
          break;
        }
        case "ui:saveFieldPulseConfig": {
          void (async () => {
            const context = await fieldPulseManager.saveConfig(
              data.config,
              data.rerankCached !== false,
            );
            const pulseWin = this.getFieldPulseWindow();
            if (pulseWin) {
              this.postToWindow(pulseWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:fieldPulseInitContext",
                context,
              });
            }
            void this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:runFieldPulseScan": {
          void (async () => {
            const res = await fieldPulseManager.runScan({
              requestId: data.requestId,
              configOverride: data.configOverride,
              onProgress: (progress) => {
                this.postToWindow(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:fieldPulseScanProgress",
                  progress,
                });
              },
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:fieldPulseScanResult",
              requestId: data.requestId,
              ok: res.ok,
              digest: res.digest,
              tasteSummary: res.tasteSummary,
              aborted: res.aborted,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:cancelFieldPulseScan": {
          fieldPulseManager.cancelScan(data.requestId);
          break;
        }
        case "ui:fieldPulseFeedback": {
          void (async () => {
            const context = await fieldPulseManager.applyFeedback({
              action: data.action,
              paperId: data.paperId,
              item: data.item,
              reason: data.reason,
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:fieldPulseInitContext",
              context,
            });
          })();
          break;
        }
        case "ui:fieldPulseResetFeedback": {
          void (async () => {
            const context = await fieldPulseManager.resetFeedback(data.scope);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:fieldPulseInitContext",
              context,
            });
          })();
          break;
        }
        case "ui:fieldPulseMarkViewed": {
          void fieldPulseManager.markViewed();
          break;
        }
        case "ui:fieldPulseProposeImport": {
          void (async () => {
            const res = await fieldPulseManager.proposeImport(data.items);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:fieldPulseImportProposal",
              requestId: data.requestId,
              ok: Boolean(res.proposal),
              proposal: res.proposal,
              paperIds: res.paperIds,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:fieldPulseCommitImport": {
          void (async () => {
            const libraryID =
              typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1;
            const committed = await libraryMutationManager.commitProposal(data.proposalId, {
              libraryID,
            });
            if (!committed) {
              const now = Date.now();
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:fieldPulseImportCommitted",
                requestId: data.requestId,
                proposal: {
                  id: data.proposalId,
                  kind: "import_paper",
                  title: "Import Paper",
                  status: "pending",
                  summary: "Import failed",
                  items: [],
                  createdAt: now,
                  updatedAt: now,
                  error: "Import proposal could not be committed.",
                },
                importedPaperIds: [],
                importedItemKeys: {},
                error: "Import proposal could not be committed.",
              });
              return;
            }
            const importedItemKeys: Record<string, string> = {};
            const importedPaperIds: string[] = [];
            (committed.paperImports ?? []).forEach((spec, idx) => {
              const pid = data.paperIds[idx];
              if (pid && spec.importedItemKey) {
                importedItemKeys[pid] = spec.importedItemKey;
                importedPaperIds.push(pid);
              }
            });
            const tasteSummary = await fieldPulseManager.markPapersImported(importedItemKeys);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:fieldPulseImportCommitted",
              requestId: data.requestId,
              proposal: committed,
              importedPaperIds,
              importedItemKeys,
              tasteSummary,
              error: committed.error,
            });
          })();
          break;
        }
        case "ui:fieldPulseRejectImport": {
          libraryMutationManager.rejectProposal(data.proposalId);
          break;
        }
        case "ui:fieldPulseUndoImport": {
          void (async () => {
            const undone = await libraryMutationManager.undoProposal(data.proposalId);
            if (undone && undone.status === "undone") {
              await fieldPulseManager.revertPapersImported(data.paperIds);
            }
            const now = Date.now();
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:fieldPulseImportUndone",
              requestId: data.requestId,
              proposal: undone ?? {
                id: data.proposalId,
                kind: "import_paper",
                title: "Import Paper",
                status: "undone",
                summary: "Import undone",
                items: [],
                createdAt: now,
                updatedAt: now,
              },
              revertedPaperIds: undone && undone.status === "undone" ? data.paperIds : [],
              error: undone?.error,
            });
          })();
          break;
        }
        case "ui:openCanvasWindow": {
          this.openCanvasWindow(data.seed);
          break;
        }
        case "ui:canvasSaveStore": {
          researchCanvasManager.scheduleSaveStore(data.store, (res) => {
            const cWin = this.getCanvasWindow() ?? replyWin;
            if (cWin && !cWin.closed) {
              this.postToWindow(cWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:canvasStoreSaved",
                ok: res.ok,
                syncedAt: res.syncedAt,
                mergedConflictCount: res.mergedConflictCount,
                error: res.error,
              });
            }
          });
          break;
        }
        case "ui:canvasSearchLibrary": {
          void (async () => {
            try {
              const papers = await researchCanvasManager.searchLibraryItems(
                data.query,
                data.collectionKey,
              );
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:canvasLibrarySearchResult",
                requestId: data.requestId,
                papers,
              });
            } catch (err) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:canvasLibrarySearchResult",
                requestId: data.requestId,
                papers: [],
                error: formatZoteroError(err),
              });
            }
          })();
          break;
        }
        case "ui:canvasHydrateItems": {
          void (async () => {
            try {
              const res = await researchCanvasManager.hydrateItemsToNodes({
                itemKeys: data.itemKeys,
                collectionKey: data.collectionKey,
                libraryID: data.libraryID,
                dropX: data.dropX,
                dropY: data.dropY,
              });
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:canvasNodesHydrated",
                requestId: data.requestId,
                nodes: res.nodes,
              });
            } catch (err) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:canvasNodesHydrated",
                requestId: data.requestId,
                nodes: [],
                error: formatZoteroError(err),
              });
            }
          })();
          break;
        }
        case "ui:canvasResolveDrop": {
          void (async () => {
            try {
              const res = await researchCanvasManager.resolveDropSnapshot(
                data.snapshot,
                data.dropX,
                data.dropY,
              );
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:canvasNodesHydrated",
                requestId: data.requestId,
                nodes: res.nodes,
                notice: res.notice,
              });
            } catch (err) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:canvasNodesHydrated",
                requestId: data.requestId,
                nodes: [],
                error: formatZoteroError(err),
              });
            }
          })();
          break;
        }
        case "ui:canvasJumpToSource": {
          void researchCanvasManager.jumpToSource(this.win, {
            itemKey: data.itemKey,
            attachmentKey: data.attachmentKey,
            libraryID: data.libraryID,
            pageNumber: data.pageNumber,
            pageIndex: data.pageIndex,
            rects: data.rects,
            quoteText: data.quoteText,
          });
          break;
        }
        case "ui:canvasAutoCluster": {
          void (async () => {
            const res = await researchCanvasManager.runAutoCluster({
              nodes: data.nodes,
              overrideProviderId: data.overrideProviderId,
              overrideModel: data.overrideModel,
              offlineOnly: data.offlineOnly,
              runtime: this.getProviderRuntime(),
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:canvasAutoClusterResult",
              requestId: data.requestId,
              ok: res.ok,
              clusters: res.clusters,
              usedLlmLabels: res.usedLlmLabels,
              usedSemanticVectors: res.usedSemanticVectors,
              privacyBlocked: res.privacyBlocked,
              error: res.error,
            });
          })();
          break;
        }
        case "ui:canvasSynthesizeRegion": {
          void this.handleCanvasSynthesizeRegion(replyWin, data);
          break;
        }
        case "ui:canvasExport": {
          void (async () => {
            const darkMode = readZoteroTheme(this.win).colorScheme === "dark";
            const res = await researchCanvasManager.exportCanvasFile(
              replyWin,
              data.board,
              data.format,
              darkMode,
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:canvasExportResult",
              requestId: data.requestId,
              format: data.format,
              ok: res.ok,
              cancelled: res.cancelled,
              message: res.message,
            });
          })();
          break;
        }
        case "ui:canvasImportJsonCanvas": {
          void (async () => {
            const res = await researchCanvasManager.importJsonCanvasFile(replyWin);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:canvasImportResult",
              requestId: data.requestId,
              ok: res.ok,
              cancelled: res.cancelled,
              board: res.board,
              message: res.message,
            });
          })();
          break;
        }
        case "ui:graphReady": {
          this.syncGraphWindowTitle();
          this.sendInitPayloadToWindow(replyWin);
          void this.sendGraphCatalogToWindow(replyWin);
          break;
        }
        case "ui:buildCitationGraph": {
          void this.handleBuildCitationGraph(replyWin, data);
          break;
        }
        case "ui:cancelCitationGraph": {
          citationGraphManager.cancelBuild(data.requestId);
          break;
        }
        case "ui:graphInspectNode": {
          void this.handleGraphInspectNode(
            replyWin,
            data.requestId,
            data.nodeId,
            data.itemKey,
            data.libraryID,
          );
          break;
        }
        case "ui:graphProposeImport": {
          void this.handleGraphProposeImport(replyWin, data);
          break;
        }
        case "ui:graphCommitImport": {
          void this.handleGraphCommitImport(replyWin, data);
          break;
        }
        case "ui:graphUndoImport": {
          void this.handleGraphUndoImport(replyWin, data);
          break;
        }
        case "ui:graphOpenInChat": {
          void this.handleGraphOpenInChat(data.itemKeys, Boolean(data.compare), data.libraryID);
          break;
        }
        case "ui:graphAddToExtraction": {
          if (data.itemKeys.length > 0) {
            this.openExtractionWindow({
              selectionMode: "selected",
              preselectedItemKeys: data.itemKeys,
            });
          }
          break;
        }
        case "ui:runContradictionRadar": {
          void this.handleRunContradictionRadar(replyWin, data);
          break;
        }
        case "ui:cancelContradictionRadar": {
          contradictionRadarManager.cancelRun(data.requestId);
          break;
        }
        case "ui:draftContradictionParagraph": {
          void this.handleDraftContradictionParagraph(replyWin, data);
          break;
        }
        case "ui:exportContradictionRadar": {
          void this.handleExportContradictionRadar(replyWin, data);
          break;
        }
        case "ui:runMathAudit": {
          void this.handleRunMathAudit(replyWin, data);
          break;
        }
        case "ui:cancelMathAudit": {
          mathTableAuditManager.cancelRun(data.requestId);
          break;
        }
        case "ui:exportMathAudit": {
          void this.handleExportMathAudit(replyWin, data);
          break;
        }
        case "ui:runToyRepro": {
          void this.handleRunToyRepro(replyWin, data);
          break;
        }
        case "ui:cancelToyRepro": {
          mathTableAuditManager.cancelRun(data.requestId);
          break;
        }
        case "ui:exportToyReproNotebook": {
          void this.handleExportToyReproNotebook(replyWin, data);
          break;
        }
        case "ui:saveToyReproToZotero": {
          void this.handleSaveToyReproToZotero(replyWin, data);
          break;
        }
        case "ui:runCodeBridge": {
          void this.handleRunCodeBridge(replyWin, data);
          break;
        }
        case "ui:cancelCodeBridge": {
          codeBridgeManager.cancelRun(data.requestId);
          break;
        }
        case "ui:runPaperDiff": {
          void this.handleRunPaperDiff(replyWin, data);
          break;
        }
        case "ui:cancelPaperDiff": {
          paperDiffManager.cancelRun(data.requestId);
          break;
        }
        case "ui:launchPaperDiffFromWindow": {
          this.launchPaperDiff({
            baseItemKey: data.baseItemKey,
            targetItemKey: data.targetItemKey,
            baseLibraryID: data.baseLibraryID,
            targetLibraryID: data.targetLibraryID,
            focusHint: data.focusHint,
          });
          break;
        }
        case "ui:runResearchGaps": {
          void this.handleRunResearchGaps(replyWin, data);
          break;
        }
        case "ui:cancelResearchGaps": {
          researchGapsManager.cancelRun(data.requestId);
          break;
        }
        case "ui:draftResearchGapsProposal": {
          void this.handleDraftResearchGapsProposal(replyWin, data);
          break;
        }
        case "ui:exportResearchGaps": {
          void this.handleExportResearchGaps(replyWin, data);
          break;
        }
        case "ui:launchResearchGapsFromWindow": {
          this.launchResearchGaps({
            itemKeys: data.itemKeys,
            collectionKey: data.collectionKey,
            libraryID: data.libraryID,
            focusQuery: data.focusQuery,
            sourceLabel: data.sourceLabel,
            matrixHints: data.matrixHints,
          });
          break;
        }
        case "ui:runPreprintUpgrade": {
          void this.handleRunPreprintUpgrade(replyWin, data);
          break;
        }
        case "ui:cancelPreprintUpgrade": {
          libraryHygieneManager.cancelRun(data.requestId);
          break;
        }
        case "ui:proposePreprintUpgrades": {
          void this.handleProposePreprintUpgrades(replyWin, data);
          break;
        }
        case "ui:runReadingQueue": {
          void this.handleRunReadingQueue(replyWin, data);
          break;
        }
        case "ui:cancelReadingQueue": {
          libraryHygieneManager.cancelRun(data.requestId);
          break;
        }
        case "ui:generateReadingQueueBrief": {
          void this.handleGenerateReadingQueueBrief(replyWin, data);
          break;
        }
        case "ui:runGuidedRead": {
          void this.handleRunGuidedRead(replyWin, data);
          break;
        }
        case "ui:cancelGuidedRead": {
          guidedReadManager.cancelRun(data.requestId);
          break;
        }
        case "ui:proposeGuidedReadHighlights": {
          void this.handleProposeGuidedReadHighlights(replyWin, data);
          break;
        }
        case "ui:runReadingPath": {
          void this.handleRunReadingPath(replyWin, data);
          break;
        }
        case "ui:cancelReadingPath": {
          readingPathManager.cancelRun(data.requestId);
          break;
        }
        case "ui:proposeReadingPathImport": {
          void this.handleProposeReadingPathImport(replyWin, data);
          break;
        }
        case "ui:openReadingPathBrief": {
          void this.handleOpenReadingPathBrief(replyWin, data);
          break;
        }
        case "ui:launchReadingPathFromWindow": {
          const hydratedMentions = this.hydrateMentionsForPreset({
            itemKeys: [data.itemKey],
            libraryID: data.libraryID,
          });
          this.launchReadingPath({
            itemKey: data.itemKey,
            libraryID: data.libraryID,
            paperTitle: hydratedMentions[0]?.label,
            focusHint: data.focusHint,
            mentions: hydratedMentions.length > 0 ? hydratedMentions : undefined,
          });
          break;
        }
        case "ui:loadCollectionMemory": {
          void (async () => {
            const store = await collectionMemoryManager.loadStore(Boolean(data.forceSync));
            this.broadcastCollectionMemory(store);
          })();
          break;
        }
        case "ui:upsertCollectionMemoryItems": {
          void (async () => {
            try {
              const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
              let targetKey = (data.collectionKey || "").trim();
              let targetName = (data.collectionName || "").trim();
              const targetLibId = data.libraryID ?? ctx.libraryID;
              if (!targetKey) {
                const firstItemKey = data.items.find((it) => it.sourceItemKey)?.sourceItemKey;
                if (firstItemKey && typeof Zotero !== "undefined") {
                  try {
                    const zItem = await Zotero.Items.getByLibraryAndKeyAsync(
                      targetLibId ?? Zotero.Libraries.userLibraryID,
                      firstItemKey,
                    );
                    const colIds = zItem && typeof zItem === "object" ? (zItem.getCollections?.() ?? []) : [];
                    if (colIds.length > 0) {
                      const col = Zotero.Collections.get(colIds[0]!);
                      if (col && !col.deleted) {
                        targetKey = col.key;
                        targetName = col.name;
                      }
                    }
                  } catch {
                    // Fallback below
                  }
                }
                if (!targetKey && ctx.collectionKey) {
                  targetKey = ctx.collectionKey;
                  targetName = ctx.collectionName || "";
                } else if (!targetKey && ctx.itemCollectionKeys && ctx.itemCollectionKeys.length > 0) {
                  targetKey = ctx.itemCollectionKeys[0]!;
                }
              }
              if (!targetKey) {
                this.openCollectionMemoryHub({ drafts: data.items });
                this.postToWindow(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:collectionMemoryActionResult",
                  ok: false,
                  action: "save",
                  message: "Select a Zotero collection in the Knowledge Hub to save this entry.",
                });
                return;
              }
              const res = await collectionMemoryManager.upsertItems({
                collectionKey: targetKey,
                collectionName: targetName || undefined,
                libraryID: targetLibId,
                drafts: data.items,
              });
              const resolvedName = res.store.hubs[targetKey]?.collectionName || targetName || targetKey;
              this.broadcastCollectionMemory(res.store);
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:collectionMemoryActionResult",
                ok: true,
                action: "save",
                collectionKey: targetKey,
                collectionName: resolvedName,
                savedCount: res.savedItems.length,
              });
            } catch (err) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:collectionMemoryActionResult",
                ok: false,
                action: "save",
                message: formatZoteroError(err),
              });
            }
          })();
          break;
        }
        case "ui:deleteCollectionMemoryItem": {
          void (async () => {
            const store = await collectionMemoryManager.deleteItem(data.collectionKey, data.itemId);
            this.broadcastCollectionMemory(store);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:collectionMemoryActionResult",
              ok: true,
              action: "delete",
              collectionKey: data.collectionKey,
            });
          })();
          break;
        }
        case "ui:toggleCollectionMemoryHubEnabled": {
          void (async () => {
            const store = await collectionMemoryManager.toggleHubEnabled(
              data.collectionKey,
              Boolean(data.enabled),
              data.collectionName,
            );
            this.broadcastCollectionMemory(store);
          })();
          break;
        }
        case "ui:toggleCollectionMemoryGlobalEnabled": {
          void (async () => {
            const store = await collectionMemoryManager.toggleGlobalEnabled(Boolean(data.enabled));
            this.broadcastCollectionMemory(store);
          })();
          break;
        }
        case "ui:updateCollectionMemoryHubSettings": {
          void (async () => {
            const store = await collectionMemoryManager.updateHubSettings(data.collectionKey, {
              maxPromptChars: data.maxPromptChars,
              collectionName: data.collectionName,
            });
            this.broadcastCollectionMemory(store);
          })();
          break;
        }
        case "ui:exportCollectionMemory": {
          void (async () => {
            const res = await collectionMemoryManager.exportHub(
              replyWin,
              data.collectionKey,
              data.format,
            );
            if (!res.cancelled) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:collectionMemoryActionResult",
                ok: res.ok,
                action: "export",
                collectionKey: data.collectionKey,
                message: res.message,
              });
            }
          })();
          break;
        }
        case "ui:saveTagTaxonomy": {
          const saved = tagTaxonomyManager.saveConfig(data.config);
          this.broadcastTagTaxonomy(saved);
          break;
        }
        case "ui:harvestLibraryTags": {
          void (async () => {
            try {
              const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
              const res = await tagTaxonomyManager.harvestLibraryTags(
                data.libraryID ?? ctx.libraryID ?? undefined,
              );
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:libraryTagsHarvested",
                ok: true,
                libraryID: res.libraryID,
                totalTags: res.totalTags,
                totalApplications: res.totalApplications,
                tags: res.tags,
              });
            } catch (err) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:libraryTagsHarvested",
                ok: false,
                error: formatZoteroError(err),
              });
            }
          })();
          break;
        }
        case "ui:scanTagHygiene": {
          void (async () => {
            try {
              const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
              const report = await tagTaxonomyManager.scanLibraryTagHygiene(
                data.libraryID ?? ctx.libraryID ?? undefined,
              );
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:tagHygieneReport",
                ok: true,
                report,
              });
            } catch (err) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:tagHygieneReport",
                ok: false,
                error: formatZoteroError(err),
              });
            }
          })();
          break;
        }
        case "ui:runTagHygieneAiSynonyms": {
          void (async () => {
            try {
              const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
              const res = await tagTaxonomyManager.runAiSemanticSynonymPass({
                libraryID: data.libraryID ?? ctx.libraryID ?? undefined,
                mode: data.mode ?? "auto",
                modelsByProvider: this.getModelsByProviderRecord(),
                runtime: this.getProviderRuntime(),
              });
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:tagHygieneReport",
                ok: res.ok,
                report: res.report,
                aiAssistMode: res.aiAssistMode,
                aiAssistModel: res.aiAssistModel,
                aiSkippedProtectedCount: res.aiSkippedProtectedCount,
                error: res.error,
              });
            } catch (err) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:tagHygieneReport",
                ok: false,
                error: formatZoteroError(err),
              });
            }
          })();
          break;
        }
        case "ui:applyTagConsolidation": {
          void (async () => {
            const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
            const libId = data.libraryID ?? ctx.libraryID ?? undefined;
            const res = await tagTaxonomyManager.applyTagConsolidation({
              libraryID: libId,
              merges: data.merges,
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:tagHygieneActionResult",
              ok: res.ok,
              action: "consolidate",
              affectedItemCount: res.affectedItemCount,
              mergedTagCount: res.mergedTagCount,
              undoSnapshot: res.undoSnapshot,
              message: res.undoSnapshot?.description,
              error: res.error,
            });
            if (res.ok) {
              const refreshed = await tagTaxonomyManager.scanLibraryTagHygiene(libId);
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:tagHygieneReport",
                ok: true,
                report: refreshed,
              });
            }
          })();
          break;
        }
        case "ui:pruneOrphanTags": {
          void (async () => {
            const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
            const libId = data.libraryID ?? ctx.libraryID ?? undefined;
            const res = await tagTaxonomyManager.pruneOrphanTags({
              libraryID: libId,
              tags: data.tags,
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:tagHygieneActionResult",
              ok: res.ok,
              action: "prune_orphans",
              affectedItemCount: res.affectedItemCount,
              mergedTagCount: res.mergedTagCount,
              undoSnapshot: res.undoSnapshot,
              message: res.undoSnapshot?.description,
              error: res.error,
            });
            if (res.ok) {
              const refreshed = await tagTaxonomyManager.scanLibraryTagHygiene(libId);
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:tagHygieneReport",
                ok: true,
                report: refreshed,
              });
            }
          })();
          break;
        }
        case "ui:undoTagConsolidation": {
          void (async () => {
            const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
            const res = await tagTaxonomyManager.undoTagConsolidation(data.snapshotId);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:tagHygieneActionResult",
              ok: res.ok,
              action: "undo",
              affectedItemCount: res.affectedItemCount,
              message: res.ok
                ? `Restored original tags on ${res.affectedItemCount} item${res.affectedItemCount === 1 ? "" : "s"}.`
                : undefined,
              error: res.error,
            });
            if (res.ok) {
              const refreshed = await tagTaxonomyManager.scanLibraryTagHygiene(
                ctx.libraryID ?? undefined,
              );
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:tagHygieneReport",
                ok: true,
                report: refreshed,
              });
            }
          })();
          break;
        }
        case "ui:exportTagTaxonomyFile": {
          void (async () => {
            const ext =
              data.format === "yaml" ? "yaml" : data.format === "markdown" ? "md" : "json";
            const filterLabel =
              data.format === "yaml"
                ? "YAML Files (*.yaml, *.yml)"
                : data.format === "markdown"
                  ? "Markdown Files (*.md)"
                  : "JSON Files (*.json)";
            const filterPattern =
              data.format === "yaml"
                ? "*.yaml; *.yml"
                : data.format === "markdown"
                  ? "*.md"
                  : "*.json";
            const saved = await promptSaveFileCrossVersion(replyWin, {
              title: "Export Prism Tag Taxonomy",
              defaultFileName: `prism-tag-taxonomy.${ext}`,
              defaultExtension: ext,
              filterLabel,
              filterPattern,
              data: data.content,
            });
            if (!saved.cancelled) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:tagTaxonomyFileResult",
                ok: saved.ok,
                action: "export",
                format: data.format,
                message: saved.message,
                error: saved.ok ? undefined : saved.message,
              });
            }
          })();
          break;
        }
        case "ui:importTagTaxonomyFile": {
          void (async () => {
            const opened = await promptOpenTextFileCrossVersion(replyWin, {
              title: "Import Prism Tag Taxonomy (JSON / YAML / Markdown)",
              filterLabel: "Taxonomy Files (*.json, *.yaml, *.yml, *.md, *.txt)",
              filterPattern: "*.json; *.yaml; *.yml; *.md; *.txt",
            });
            if (opened.ok && opened.text) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:tagTaxonomyFileResult",
                ok: true,
                action: "import",
                content: opened.text,
                message: opened.message,
              });
            } else if (opened.message && !/cancel/i.test(opened.message)) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:tagTaxonomyFileResult",
                ok: false,
                action: "import",
                error: opened.message,
              });
            }
          })();
          break;
        }
        case "ui:runControlledAutoTag": {
          void this.handleRunControlledAutoTag(replyWin, data);
          break;
        }
        case "ui:cancelControlledAutoTag": {
          tagTaxonomyManager.cancel(data.requestId);
          break;
        }
        case "ui:exportCodeBridge": {
          void this.handleExportCodeBridge(replyWin, data);
          break;
        }
        case "ui:saveCodeBridgeToken": {
          void (async () => {
            await codeBridgeManager.saveGitHubToken(data.token);
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:clearCodeBridgeToken": {
          codeBridgeManager.clearGitHubToken();
          void this.broadcastEcosystemState();
          break;
        }
        case "ui:listDeepResearchCollections": {
          const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
          const collections = deepResearchManager.listAvailableCollections(
            data.libraryID ?? ctx.libraryID,
          );
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:deepResearchCollections",
            collections,
          });
          break;
        }
        case "ui:prepareDeepResearchPlan": {
          void this.handlePrepareDeepResearchPlan(replyWin, data);
          break;
        }
        case "ui:runDeepResearch": {
          void this.handleRunDeepResearch(replyWin, data);
          break;
        }
        case "ui:cancelDeepResearch": {
          deepResearchManager.cancelRun(data.requestId);
          break;
        }
        case "ui:deepResearchProposeImport": {
          void this.handleDeepResearchProposeImport(replyWin, data);
          break;
        }
        case "ui:deepResearchExport": {
          void this.handleDeepResearchExport(replyWin, data);
          break;
        }
        case "ui:setBilingualReaderOpen": {
          this.setBilingualReaderOpen(Boolean(data.open));
          break;
        }
        case "ui:translateBilingualPage": {
          void this.handleTranslateBilingualPage(replyWin, data);
          break;
        }
        case "ui:cancelBilingualTranslation": {
          bilingualReaderManager.cancelForeground(data.requestId);
          break;
        }
        case "ui:saveBilingualConfig": {
          void (async () => {
            await bilingualReaderManager.saveConfig(data.config, data.secrets);
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:clearBilingualCache": {
          void (async () => {
            const ok = await bilingualReaderManager.clearCacheForAttachment(data.attachmentKey);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:bilingualCacheCleared",
              attachmentKey: data.attachmentKey,
              ok,
            });
          })();
          break;
        }
        case "ui:exportBilingualReading": {
          void this.handleExportBilingualReading(replyWin, data);
          break;
        }
        case "ui:launchContradictionRadarFromExtraction": {
          const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
          const libId =
            data.libraryID ??
            ctx.libraryID ??
            (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
          const mentions: MentionCandidate[] = [];
          if (typeof Zotero !== "undefined") {
            for (const key of data.itemKeys.slice(0, 15)) {
              const it = Zotero.Items.getByLibraryAndKey(libId, key);
              if (it && !it.deleted && it.isRegularItem?.()) {
                const m = buildMentionCandidateFromItem(it);
                if (m) mentions.push(m);
              }
            }
          }
          this.launchContradictionRadar({
            itemKeys: data.itemKeys.slice(0, 30),
            libraryID: libId,
            sourceLabel: data.sourceLabel || `${data.itemKeys.length} papers from Extraction Matrix`,
            matrixHints: data.matrixHints,
            mentions,
          });
          break;
        }
        case "ui:savePinnedModels": {
          const clean = sanitizePinnedModels(data.pinnedModels);
          setPref("pinnedModels", JSON.stringify(clean));
          this.broadcastProviders();
          break;
        }
        case "ui:startPaperTriage": {
          void this.handleStartPaperTriage(replyWin, data);
          break;
        }
        case "ui:cancelPaperTriage": {
          paperTriageManager.cancel(data.requestId);
          break;
        }
        case "ui:launchHighlightsOutline": {
          void this.launchHighlightsOutline({
            collectionKey: data.collectionKey,
            itemKeys: data.itemKeys,
            libraryID: data.libraryID,
            sourceLabel: data.sourceLabel,
          });
          break;
        }
        case "ui:sendSideQuestion": {
          void this.handleSendSideQuestion(replyWin, data.request);
          break;
        }
        case "ui:cancelSideQuestion": {
          this.abortSideQuestionRequest(data.requestId);
          break;
        }
        case "ui:runXRayAnalysis": {
          void this.handleRunXRayAnalysis(replyWin, data.request);
          break;
        }
        case "ui:cancelXRayAnalysis": {
          xrayLensManager.cancelRun(data.requestId);
          break;
        }
        case "ui:openExtractionViewerWindow": {
          this.openExtractionViewerWindow({
            table: data.table,
            tableId: data.tableId,
            viewMode: data.viewMode,
            showInlineQuotes: data.showInlineQuotes,
            expandAllCells: data.expandAllCells,
            compactDensity: data.compactDensity,
            filterQuery: data.filterQuery,
          });
          break;
        }
        case "ui:openVisualPreview": {
          this.openVisualPreviewWindow(data.payload);
          break;
        }
        case "ui:setStorageMode": {
          setPref("storageMode", data.storageMode);
          this.broadcastProviders();
          break;
        }
        case "ui:setFontSize": {
          setPref("fontSize", clampFontSize(data.fontSize));
          this.broadcastProviders();
          break;
        }
        case "ui:setUiFontSize": {
          setPref("uiFontSize", clampUiFontSize(data.uiFontSize));
          this.broadcastProviders();
          break;
        }
        case "ui:setToggleShortcut": {
          setPref("toggleShortcut", normalizeShortcutSpec(data.shortcut));
          this.refreshSidenavTooltips();
          this.broadcastProviders();
          break;
        }
        case "ui:setMaxToolSteps": {
          setPref("maxToolSteps", clampMaxToolSteps(data.maxToolSteps));
          this.broadcastProviders();
          break;
        }
        case "ui:setShowCostEstimates": {
          setPref("showCostEstimates", Boolean(data.showCostEstimates));
          this.broadcastProviders();
          break;
        }
        case "ui:setAutoCompactEnabled": {
          setPref("autoCompactEnabled", Boolean(data.enabled));
          this.broadcastProviders();
          break;
        }
        case "ui:setAutoCompactThresholdPct": {
          setPref("autoCompactThresholdPct", clampAutoCompactThresholdPct(data.thresholdPct));
          this.broadcastProviders();
          break;
        }
        case "ui:setSkillRibbonVisible": {
          setPref("skillRibbonVisible", Boolean(data.visible));
          this.broadcastProviders();
          break;
        }
        case "ui:setSkillRibbonLayout": {
          setPref("skillRibbonLayout", data.layout === "wrap" ? "wrap" : "scroll");
          this.broadcastProviders();
          break;
        }
        case "ui:setEnableItemPaneBrief": {
          setPref("enableItemPaneBrief", Boolean(data.enabled));
          this.broadcastProviders();
          break;
        }
        case "ui:setAutoGenerateBriefOnSelect": {
          setPref("autoGenerateBriefOnSelect", Boolean(data.enabled));
          this.broadcastProviders();
          break;
        }
        case "ui:setSendWhileStreamingMode": {
          setPref("sendWhileStreamingMode", sanitizeSendWhileStreamingMode(data.mode));
          this.broadcastProviders();
          break;
        }
        case "ui:setEnableProviderNativeTools": {
          setPref("enableProviderNativeTools", Boolean(data.enabled));
          this.broadcastProviders();
          void this.broadcastEcosystemState();
          break;
        }
        case "ui:setEnablePromptCaching": {
          setPref("enablePromptCaching", Boolean(data.enabled));
          if (!data.enabled) {
            void cleanupGeminiExplicitCaches({ fetchImpl: this.getNonStreamingFetch() });
          }
          this.broadcastProviders();
          break;
        }
        case "ui:setExcludeReferencesFromRag": {
          setPref("excludeReferencesFromRag", Boolean(data.enabled));
          this.broadcastProviders();
          break;
        }
        case "ui:getDiagnosticsReport": {
          const report = collectLiveDiagnosticsReport({
            win: this.win,
            prismVersion: Zotero.Prism?.data.info?.version ?? "2.3.0",
            platform: detectPlatform(),
            uiLocale: this.getUiLocale(),
            resolvedUiLocale: this.getResolvedUiLocale(),
            zoteroLocale: this.getZoteroLocale(),
            storageMode: this.getStorageMode(),
            autoTaskRouting: this.getAutoTaskRouting(),
            autoCompactEnabled: this.getAutoCompactEnabled(),
            autoCompactThresholdPct: this.getAutoCompactThresholdPct(),
            enablePromptCaching: this.getEnablePromptCaching(),
            enableProviderNativeTools: this.getEnableProviderNativeTools(),
            excludeReferencesFromRag: this.getExcludeReferencesFromRag(),
            researchPersona: this.getResearchPersona(),
          });
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:diagnosticsReport",
            report,
          });
          break;
        }
        case "ui:setAutoTaskRouting": {
          setPref("autoTaskRouting", Boolean(data.enabled));
          this.broadcastProviders();
          break;
        }
        case "ui:setResearchPersona": {
          const sanitized = sanitizeResearchPersonaConfig(data.persona);
          setPref("researchPersona", JSON.stringify(sanitized));
          void cleanupGeminiExplicitCaches({ fetchImpl: this.getNonStreamingFetch() });
          this.broadcastProviders();
          break;
        }
        case "ui:setUiLocale": {
          setPref("uiLocale", sanitizeUiLocalePreference(data.uiLocale));
          this.refreshSidenavTooltips();
          this.syncSettingsWindowTitle();
          this.syncHistoryWindowTitle();
          this.syncExtractionWindowTitle();
          this.syncExtractionViewerWindowTitle();
          this.syncGraphWindowTitle();
          this.syncSlidesWindowTitle();
          this.syncBenchmarkWindowTitle();
          this.syncFieldPulseWindowTitle();
          this.syncCanvasWindowTitle();
          this.broadcastProviders();
          break;
        }
        case "ui:setStarterPrompts": {
          const sanitized = sanitizeStarterPrompts(data.starterPrompts);
          setPref("starterPrompts", JSON.stringify(sanitized));
          this.broadcastProviders();
          break;
        }
        case "ui:setLibraryActions": {
          const sanitized = sanitizeLibraryActionsConfig(data.config);
          setPref("libraryActions", serializeLibraryActionsPref(sanitized));
          this.broadcastProviders();
          break;
        }
        case "ui:setTourCompleted": {
          setPref("hasCompletedTour", Boolean(data.completed));
          this.broadcastProviders();
          break;
        }
        case "ui:requestLaunchTour": {
          const mode: "welcome" | "tour" = data.mode === "tour" ? "tour" : "welcome";
          try {
            this.win.focus();
          } catch {
            // Non-fatal focus restriction
          }
          this.tryMountSlots();
          const targetSlot = this.getCurrentSlot();
          if (targetSlot) {
            this.activateSlot(targetSlot);
            if (targetSlot.uiReady) {
              this.postToSlot(targetSlot, {
                channel: BRIDGE_CHANNEL,
                type: "host:launchPluginTour",
                mode,
              });
            } else {
              this.pendingLaunchTourMode = mode;
            }
          } else {
            this.pendingLaunchTourMode = mode;
          }
          break;
        }
        case "ui:getSpendDashboard": {
          void usageLedgerManager.getDashboardSnapshot().then((dashboard) => {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:spendDashboardUpdated",
              dashboard,
            });
          });
          break;
        }
        case "ui:resetUsageStats": {
          void usageLedgerManager.resetStats().then((dashboard) => {
            this.broadcastSpendDashboard(dashboard);
          });
          break;
        }
        case "ui:setMonthlySpendAlertUsd": {
          const dashboard = usageLedgerManager.setMonthlyAlertUsd(data.thresholdUsd);
          this.broadcastSpendDashboard(dashboard);
          this.broadcastProviders();
          break;
        }
        case "ui:setPrivacyGuard": {
          savePrivacyGuardConfig(data.privacyGuard);
          this.broadcastProviders();
          break;
        }
        case "ui:setAgentApprovalPolicy": {
          const sanitized = sanitizeAgentApprovalPolicy(data.policy);
          setPref("agentApprovalPolicy", JSON.stringify(sanitized));
          this.broadcastProviders();
          break;
        }
        case "ui:checkForUpdates": {
          const currentVersion = Zotero.Prism?.data.info?.version ?? "1.0.0";
          void updateCheckerHost.checkNow({
            currentVersion,
            fetchImpl: this.getNonStreamingFetch(),
          });
          break;
        }
        case "ui:installUpdate": {
          const currentVersion = Zotero.Prism?.data.info?.version ?? "1.0.0";
          void updateCheckerHost.installUpdate({
            currentVersion,
            fetchImpl: this.getNonStreamingFetch(),
            hasActiveStreams: this.activeStreams.size > 0,
            force: Boolean(data.force),
          });
          break;
        }
        case "ui:setAutoCheckUpdates": {
          const currentVersion = Zotero.Prism?.data.info?.version ?? "1.0.0";
          const nextState = updateCheckerHost.setAutoCheckEnabled(data.enabled, currentVersion);
          this.broadcastUpdateStatus(nextState);
          this.broadcastProviders();
          if (data.enabled) {
            void updateCheckerHost.maybeAutoCheck({
              currentVersion,
              fetchImpl: this.getNonStreamingFetch(),
            });
          }
          break;
        }
        case "ui:skipUpdateVersion": {
          const currentVersion = Zotero.Prism?.data.info?.version ?? "1.0.0";
          const nextState = updateCheckerHost.skipVersion(data.version, currentVersion);
          this.broadcastUpdateStatus(nextState);
          const promptWin = this.getUpdatePromptWindow();
          if (promptWin && !promptWin.closed) {
            promptWin.close();
          }
          break;
        }
        case "ui:openAddonsManager": {
          updateCheckerHost.openAddonsManager(this.win);
          break;
        }
        case "ui:openExternalUrl": {
          updateCheckerHost.openExternalReleaseUrl(data.url);
          break;
        }
        case "ui:exportSettingsBackup": {
          void this.handleExportSettingsBackup(replyWin);
          break;
        }
        case "ui:pickSettingsBackupFile": {
          void this.handlePickSettingsBackupFile(replyWin);
          break;
        }
        case "ui:applySettingsBackup": {
          void this.handleApplySettingsBackup(replyWin, data.rawJson);
          break;
        }
        case "ui:searchMentions": {
          void this.handleSearchMentions(replyWin, data.requestId, data.query);
          break;
        }
        case "ui:readClipboard": {
          this.handleReadClipboard(replyWin, data.requestId, data.mode);
          break;
        }
        case "ui:attachSelectedAnnotations": {
          void this.handleAttachSelectedAnnotations(replyWin);
          break;
        }
        case "ui:resolveDroppedItems": {
          void this.handleResolveDroppedItems(replyWin, {
            rawData: data.rawData,
            mimeType: data.mimeType,
            html: data.html,
            plainText: data.plainText,
            zoteroHtmlAnnotations: Array.isArray(data.zoteroHtmlAnnotations)
              ? (data.zoteroHtmlAnnotations as ParsedZoteroHtmlAnnotation[])
              : undefined,
            fallbackInspectActiveDrag: data.fallbackInspectActiveDrag,
          });
          break;
        }
        case "ui:resolveDroppedFilePaths": {
          void this.handleResolveDroppedFilePaths(replyWin, data.paths);
          break;
        }
        case "ui:capturePdfViewport": {
          const crop = captureCurrentReaderPageImage(this.win);
          if (crop) {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:attachMedia",
              ...crop,
              autoPrompt: data.prompt,
            });
          } else {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:saveImageNoteResult",
              ok: false,
              message: "Open a PDF in Zotero's Reader tab to capture a page figure.",
            });
          }
          break;
        }
        case "ui:saveImageToNote": {
          void this.handleSaveImageToNote(replyWin, data.dataUrl, data.caption, data.itemKey);
          break;
        }
        case "ui:downloadImage": {
          void this.handleDownloadImage(replyWin, data.src, data.filenameHint);
          break;
        }
        case "ui:downloadFile": {
          void this.handleDownloadFile(replyWin, {
            filename: data.filename,
            mimeType: data.mimeType,
            dataUrl: data.dataUrl,
            textContent: data.textContent,
            assetId: data.assetId,
            storeKey: data.storeKey,
            scope: data.scope,
          });
          break;
        }
        case "ui:saveFileToZotero": {
          void this.handleSaveFileToZotero(replyWin, data);
          break;
        }
        case "ui:getOcrStatus": {
          const ctx = detectReadingContext(this.win);
          const targetKey = data.itemKey ?? ctx.itemKey;
          this.scheduleOcrInspection(targetKey, ctx.libraryID, { immediate: true });
          break;
        }
        case "ui:startVisionOcr": {
          void (async () => {
            const ctx = detectReadingContext(this.win);
            await pdfOcrManager.startVisionOcr(this.win, {
              itemKey: data.itemKey,
              libraryID: ctx.libraryID,
              pageNumbers: data.pageNumbers,
              forceRerun: data.forceRerun,
              overrideProviderId: data.overrideProviderId,
              overrideModel: data.overrideModel,
              modelsByProvider: this.getModelsByProviderRecord(),
              runtime: this.getProviderRuntime(),
              onStatus: (status) => this.broadcastOcrStatus(status),
            });
          })();
          break;
        }
        case "ui:pauseVisionOcr": {
          pdfOcrManager.pauseJob(data.itemKey);
          break;
        }
        case "ui:cancelVisionOcr": {
          pdfOcrManager.cancelJob(data.itemKey);
          break;
        }
        case "ui:clearVisionOcrCache": {
          void (async () => {
            const ctx = detectReadingContext(this.win);
            const nextStatus = await pdfOcrManager.clearOcrCache(
              this.win,
              data.itemKey,
              data.attachmentKey,
              ctx.libraryID,
              this.getModelsByProviderRecord(),
            );
            this.broadcastOcrStatus(nextStatus);
          })();
          break;
        }
        case "ui:exportOcrToNote": {
          void (async () => {
            const ctx = detectReadingContext(this.win);
            const res = await pdfOcrManager.exportOcrToZoteroNote(
              data.itemKey,
              data.attachmentKey,
              ctx.libraryID,
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:ocrExportResult",
              ok: res.ok,
              message: res.message,
            });
          })();
          break;
        }
        case "ui:embedOcrTextLayer": {
          void (async () => {
            const ctx = detectReadingContext(this.win);
            const res = await pdfOcrManager.embedOcrTextLayer(
              this.win,
              data.itemKey,
              data.attachmentKey,
              ctx.libraryID,
              {
                forceAllPages: data.forceAllPages ?? true,
                modelsByProvider: this.getModelsByProviderRecord(),
                onStatus: (status) => this.broadcastOcrStatus(status),
              },
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:ocrExportResult",
              ok: res.ok,
              message: res.message,
            });
          })();
          break;
        }
        case "ui:approveProposal": {
          void (async () => {
            const originTarget = {
              storeKey: data.storeKey,
              scope: data.scope,
              libraryID: data.libraryID,
            };
            try {
              const targetKind =
                libraryMutationManager.getProposal(data.proposalId)?.kind ?? data.proposal?.kind;
              if (
                targetKind === "read_tool_call" &&
                !this.pendingProposalApprovals.has(data.proposalId)
              ) {
                const expiredProposal: ApprovalProposal | null = data.proposal
                  ? {
                      ...data.proposal,
                      status: "rejected",
                      applyingProgress: undefined,
                      error: "This read approval request has expired because the turn already ended.",
                      updatedAt: Date.now(),
                    }
                  : null;
                if (expiredProposal) {
                  this.persistProposalResultToStore(replyWin, expiredProposal, originTarget);
                  this.broadcastStreamMessage(replyWin, {
                    channel: BRIDGE_CHANNEL,
                    type: "host:proposalUpdated",
                    proposal: expiredProposal,
                  });
                }
                return;
              }
              const updated = await libraryMutationManager.commitProposal(data.proposalId, {
                selectedItemIds: data.selectedItemIds,
                selectedOccurrenceIndex: data.selectedOccurrenceIndex,
                fallbackProposal: data.proposal,
                libraryID: data.libraryID,
                onProgress: (progressProposal) => {
                  this.syncProposalIntoActiveStreams(progressProposal);
                  this.broadcastStreamMessage(replyWin, {
                    channel: BRIDGE_CHANNEL,
                    type: "host:proposalUpdated",
                    proposal: progressProposal,
                  });
                },
              });
              const finalProposal: ApprovalProposal | null =
                updated ??
                (data.proposal
                  ? {
                      ...data.proposal,
                      status: "pending",
                      applyingProgress: undefined,
                      error: "Proposal is no longer available in this session.",
                      updatedAt: Date.now(),
                    }
                  : null);
              if (finalProposal) {
                this.syncProposalIntoActiveStreams(finalProposal);
                this.persistProposalResultToStore(replyWin, finalProposal, originTarget);
                this.broadcastStreamMessage(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:proposalUpdated",
                  proposal: finalProposal,
                });
                if (
                  finalProposal.status === "committed" &&
                  finalProposal.kind !== "mcp_tool_call" &&
                  finalProposal.kind !== "read_tool_call"
                ) {
                  this.pushContext(true);
                }
                if (
                  finalProposal.status === "committed" ||
                  finalProposal.status === "rejected"
                ) {
                  this.resolvePendingProposalApproval(finalProposal.id, finalProposal);
                }
              }
            } catch (err) {
              logger.error(err, `Unexpected error approving proposal ${data.proposalId}`);
              if (data.proposal) {
                const failedProposal: ApprovalProposal = {
                  ...data.proposal,
                  status: "pending",
                  applyingProgress: undefined,
                  error: err instanceof Error ? err.message : String(err),
                  updatedAt: Date.now(),
                };
                this.syncProposalIntoActiveStreams(failedProposal);
                this.persistProposalResultToStore(replyWin, failedProposal, originTarget);
                this.broadcastStreamMessage(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:proposalUpdated",
                  proposal: failedProposal,
                });
              }
            }
          })();
          break;
        }
        case "ui:rejectProposal": {
          const updated = libraryMutationManager.rejectProposal(data.proposalId, data.proposal);
          if (updated) {
            this.syncProposalIntoActiveStreams(updated);
            this.persistProposalResultToStore(replyWin, updated, {
              storeKey: data.storeKey,
              scope: data.scope,
              libraryID: data.libraryID,
            });
            this.broadcastStreamMessage(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:proposalUpdated",
              proposal: updated,
            });
            this.resolvePendingProposalApproval(updated.id, updated);
          }
          break;
        }
        case "ui:undoProposal": {
          void (async () => {
            const originTarget = {
              storeKey: data.storeKey,
              scope: data.scope,
              libraryID: data.libraryID,
            };
            try {
              const updated = await libraryMutationManager.undoProposal(
                data.proposalId,
                data.proposal,
                data.libraryID,
              );
              const finalProposal: ApprovalProposal | null =
                updated ??
                (data.proposal
                  ? {
                      ...data.proposal,
                      status: "committed",
                      applyingProgress: undefined,
                      error: "Proposal undo state is no longer available in this session.",
                      updatedAt: Date.now(),
                    }
                  : null);
              if (finalProposal) {
                this.syncProposalIntoActiveStreams(finalProposal);
                this.persistProposalResultToStore(replyWin, finalProposal, originTarget);
                this.broadcastStreamMessage(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:proposalUpdated",
                  proposal: finalProposal,
                });
                if (finalProposal.status === "undone") {
                  this.pushContext(true);
                }
              }
            } catch (err) {
              logger.error(err, `Unexpected error undoing proposal ${data.proposalId}`);
              if (data.proposal) {
                const failedProposal: ApprovalProposal = {
                  ...data.proposal,
                  status: "committed",
                  applyingProgress: undefined,
                  error: err instanceof Error ? err.message : String(err),
                  updatedAt: Date.now(),
                };
                this.persistProposalResultToStore(replyWin, failedProposal, originTarget);
                this.broadcastStreamMessage(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:proposalUpdated",
                  proposal: failedProposal,
                });
              }
            }
          })();
          break;
        }
        case "ui:saveReplyAsNote": {
          void (async () => {
            const ctx = detectReadingContext(this.win);
            const res = await libraryMutationManager.saveReplyAsZoteroNote({
              title: data.title,
              markdown: data.markdown,
              parentItemKey: data.standalone ? null : (data.parentItemKey ?? ctx.itemKey),
              standalone: data.standalone,
              citations: data.citations,
              images: data.images,
              tags: data.tags,
              libraryID: data.libraryID ?? ctx.libraryID,
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:saveImageNoteResult",
              ok: res.ok,
              message: res.message,
            });
          })();
          break;
        }
        case "ui:searchAnnotations": {
          void (async () => {
            try {
              const ctx = detectReadingContext(this.win);
              const scopedItemKey = data.query.itemKey?.trim() || ctx.itemKey || undefined;
              const scopedAttachmentKey =
                data.query.attachmentKey?.trim() || ctx.attachmentKey || undefined;
              const scopedLibraryId = data.query.libraryID ?? ctx.libraryID ?? undefined;
              if (!scopedItemKey && !scopedAttachmentKey) {
                this.postToWindow(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:annotationSearchResults",
                  requestId: data.requestId,
                  results: [],
                  collections: [],
                  tags: [],
                });
                return;
              }
              const { results, collections, tags } =
                await annotationManager.searchPaperAnnotations(this.win, {
                  ...data.query,
                  itemKey: scopedItemKey,
                  attachmentKey: scopedAttachmentKey,
                  libraryID: scopedLibraryId,
                });
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:annotationSearchResults",
                requestId: data.requestId,
                results,
                collections,
                tags,
              });
            } catch (err) {
              logger.error(err, "Annotation search failed");
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:annotationSearchResults",
                requestId: data.requestId,
                results: [],
              });
            }
          })();
          break;
        }
        case "ui:getSemanticIndexStatus": {
          void (async () => {
            const ctx = detectReadingContext(this.win);
            const status = await semanticIndexManager.getStatus({
              key: ctx.itemKey,
              title: ctx.title,
              libraryID: ctx.libraryID,
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:semanticIndexStatus",
              status,
            });
          })();
          break;
        }
        case "ui:rebuildSemanticIndexTier1": {
          const ctx = detectReadingContext(this.win);
          void semanticIndexManager.indexLibraryTier1(Boolean(data.force), ctx.libraryID);
          break;
        }
        case "ui:indexCurrentPaperTier2": {
          const ctx = detectReadingContext(this.win);
          const targetKey = data.itemKey ?? ctx.itemKey;
          if (targetKey) {
            void semanticIndexManager.indexItemTier2(this.win, targetKey, ctx.libraryID);
          } else {
            this.broadcastSemanticIndexStatus();
          }
          break;
        }
        case "ui:indexCollectionTier2": {
          if (data.collectionKey) {
            const ctx = detectReadingContext(this.win);
            void semanticIndexManager.indexCollectionTier2(
              this.win,
              data.collectionKey,
              ctx.libraryID,
            );
          }
          break;
        }
        case "ui:clearSemanticIndex": {
          void semanticIndexManager.clearIndex();
          break;
        }
        case "ui:cancelSemanticIndex": {
          semanticIndexManager.cancelIndexing();
          break;
        }
        case "ui:setAutoIndexTier2OnOpen": {
          semanticIndexManager.setAutoIndexTier2OnOpen(Boolean(data.enabled));
          break;
        }
        case "ui:getEcosystemState": {
          void this.sendEcosystemStateToWindow(replyWin);
          break;
        }
        case "ui:setInboundMcpMode": {
          inboundMcpServer.setMode(data.mode);
          void this.broadcastEcosystemState();
          break;
        }
        case "ui:testInboundMcp": {
          void (async () => {
            const result = await inboundMcpServer.runSelfTest();
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:inboundMcpTestResult",
              result,
            });
          })();
          break;
        }
        case "ui:saveMcpServer": {
          void (async () => {
            try {
              await mcpClientManager.saveServer(data.input);
              await this.broadcastEcosystemState();
            } catch (err) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:providerError",
                message: redactSecrets(err instanceof Error ? err.message : String(err)),
              });
            }
          })();
          break;
        }
        case "ui:deleteMcpServer": {
          mcpClientManager.deleteServer(data.serverId);
          void this.broadcastEcosystemState();
          break;
        }
        case "ui:toggleMcpServer": {
          mcpClientManager.toggleServer(data.serverId, data.enabled);
          void this.broadcastEcosystemState();
          break;
        }
        case "ui:testMcpServer": {
          void (async () => {
            const res = await mcpClientManager.testAndDiscoverServer(data.serverId);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:mcpTestResult",
              serverId: data.serverId,
              ok: res.ok,
              message: res.message,
              toolCount: res.toolCount,
            });
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:startMcpOAuth": {
          void (async () => {
            let serverId = data.serverId;
            try {
              if (data.saveInput) {
                const saved = await mcpClientManager.saveServer({
                  ...data.saveInput,
                  server: {
                    ...data.saveInput.server,
                    authMode: "oauth",
                  },
                });
                serverId = saved.id;
              } else {
                const existing = mcpClientManager.getServer(serverId);
                if (existing && existing.transport === "http" && existing.authMode !== "oauth") {
                  await mcpClientManager.saveServer({
                    server: {
                      ...existing,
                      authMode: "oauth",
                    },
                  });
                }
              }

              const server = mcpClientManager.getServer(serverId);
              if (!server) {
                throw new Error("MCP server not found.");
              }

              const flow = await mcpOAuthManager.startBrowserSignIn(server);
              // Push pending state immediately so Settings & Sidebar show "Waiting for browser sign-in..."
              await this.broadcastEcosystemState();

              const result = await flow.completion;
              let finalMessage = result.message;
              let finalOk = result.ok;
              let toolCount: number | undefined;

              if (result.ok) {
                const discovered = await mcpClientManager.testAndDiscoverServer(serverId);
                toolCount = discovered.toolCount;
                if (discovered.ok) {
                  finalMessage = discovered.message;
                } else {
                  finalOk = false;
                  finalMessage = `${result.message} ${discovered.message}`;
                }
              }

              const oauthPayload: HostToUiMessage = {
                channel: BRIDGE_CHANNEL,
                type: "host:mcpOAuthResult",
                serverId,
                ok: finalOk,
                status: result.status,
                message: finalMessage,
                toolCount,
              };
              this.broadcastMcpOAuthResult(oauthPayload, replyWin);
              await this.broadcastEcosystemState();
            } catch (err) {
              const msg = redactSecrets(err instanceof Error ? err.message : String(err));
              const oauthPayload: HostToUiMessage = {
                channel: BRIDGE_CHANNEL,
                type: "host:mcpOAuthResult",
                serverId,
                ok: false,
                status: "error",
                message: msg,
              };
              this.broadcastMcpOAuthResult(oauthPayload, replyWin);
              await this.broadcastEcosystemState();
            }
          })();
          break;
        }
        case "ui:cancelMcpOAuth": {
          mcpOAuthManager.cancelSignIn(data.serverId);
          void this.broadcastEcosystemState();
          break;
        }
        case "ui:signOutMcpOAuth": {
          mcpOAuthManager.signOut(data.serverId);
          mcpClientManager.clearRuntimeSession(data.serverId);
          const signOutPayload: HostToUiMessage = {
            channel: BRIDGE_CHANNEL,
            type: "host:mcpOAuthResult",
            serverId: data.serverId,
            ok: true,
            status: "none",
            message: "Signed out and cleared local OAuth credentials.",
          };
          this.broadcastMcpOAuthResult(signOutPayload, replyWin);
          void this.broadcastEcosystemState();
          break;
        }
        case "ui:saveWebSearchConfig": {
          void (async () => {
            await saveWebSearchConfig(data.input);
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:saveWebAiHandoffConfig": {
          const clean = sanitizeWebAiHandoffConfig(data.config);
          setPref("webAiHandoff", JSON.stringify(clean));
          void this.broadcastEcosystemState();
          break;
        }
        case "ui:openInWebAi": {
          void this.openInWebAi({
            target: data.target,
            itemKeys: data.itemKeys,
            selectedText: data.selectedText,
            pageNumber: data.pageNumber,
            userPrompt: data.userPrompt,
            replyWin,
          });
          break;
        }
        case "ui:saveSkill": {
          void (async () => {
            await skillsManager.saveSkill(data.skill);
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:saveAndRunSkill": {
          void (async () => {
            const savedList = await skillsManager.saveSkill(data.skill);
            const saved =
              savedList.find((s) => s.id === data.skill.id) ??
              savedList.find((s) => s.slug === data.skill.slug);
            await this.broadcastEcosystemState();
            if (saved?.id) {
              this.pendingRunSkillId = saved.id;
              this.tryMountSlots();
              const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
              if (slot) {
                this.activateSlot(slot);
                if (slot.uiReady) {
                  this.flushPendingAttachments(slot);
                }
              }
            }
          })();
          break;
        }
        case "ui:deleteSkill": {
          void (async () => {
            await skillsManager.deleteSkill(data.skillId);
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:toggleSkill": {
          void (async () => {
            await skillsManager.toggleSkill(data.skillId, data.enabled);
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:toggleSkillPin": {
          void (async () => {
            await skillsManager.toggleSkillPin(data.skillId, data.pinned);
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:reorderSkills": {
          void (async () => {
            await skillsManager.reorderSkills(data.orderedSkillIds);
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:importSkillMarkdown": {
          void (async () => {
            await skillsManager.importSkillMarkdown(data.markdown);
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:backupSkillsToNote": {
          void (async () => {
            const res = await skillsManager.backupSkillsToZoteroNote();
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:skillBackupResult",
              ok: res.ok,
              message: res.message,
            });
          })();
          break;
        }
        case "ui:restoreSkillsFromNote": {
          void (async () => {
            const res = await skillsManager.restoreSkillsFromZoteroNote();
            if (res.ok) {
              await this.broadcastEcosystemState();
            }
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:skillBackupResult",
              ok: res.ok,
              message: res.message,
            });
          })();
          break;
        }
        case "ui:exportSkillMarkdown": {
          void (async () => {
            const res = await skillsManager.exportSkillToFile(this.win, data.skillId);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:skillBackupResult",
              ok: res.ok,
              message: res.message,
            });
          })();
          break;
        }
        case "ui:getExtractionSources": {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:extractionSources",
            sources: extractionManager.listSources(this.win),
          });
          const latest = extractionManager.getLatestTable();
          if (latest) {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:extractionUpdated",
              table: latest,
            });
          }
          break;
        }
        case "ui:getExtractionCatalog": {
          void this.sendExtractionCatalogToWindow(replyWin);
          break;
        }
        case "ui:getExtractionHistory": {
          void (async () => {
            const summaries = await extractionManager.listHistorySummaries();
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:extractionHistory",
              summaries,
              activeTableId: extractionManager.getLatestTable()?.id ?? null,
            });
          })();
          break;
        }
        case "ui:loadExtractionHistory": {
          void (async () => {
            const loaded = await extractionManager.getHistoryTable(data.id);
            const summaries = await extractionManager.listHistorySummaries();
            if (loaded) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:extractionUpdated",
                table: loaded,
              });
              if (this.isExtractionViewerWindow(replyWin)) {
                this.syncExtractionViewerWindowTitle(loaded.sourceLabel || loaded.title, loaded.id);
              }
            }
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:extractionHistory",
              summaries,
              activeTableId: loaded?.id ?? extractionManager.getLatestTable()?.id ?? null,
            });
          })();
          break;
        }
        case "ui:renameExtractionHistory": {
          void (async () => {
            const res = await extractionManager.renameHistoryTable(data.id, data.title);
            if (res.ok && res.table) {
              this.broadcastToExtractionWindows(
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:extractionUpdated",
                  table: res.table,
                },
                replyWin,
              );
              if (this.currentExtractionViewerTableId === res.table.id) {
                this.syncExtractionViewerWindowTitle(
                  res.table.sourceLabel || res.table.title,
                  res.table.id,
                );
              }
            }
            this.broadcastToExtractionWindows(
              {
                channel: BRIDGE_CHANNEL,
                type: "host:extractionHistory",
                summaries: res.summaries,
                activeTableId: extractionManager.getLatestTable()?.id ?? null,
              },
              replyWin,
            );
          })();
          break;
        }
        case "ui:togglePinExtractionHistory": {
          void (async () => {
            const summaries = await extractionManager.togglePinHistoryTable(data.id);
            this.broadcastToExtractionWindows(
              {
                channel: BRIDGE_CHANNEL,
                type: "host:extractionHistory",
                summaries,
                activeTableId: extractionManager.getLatestTable()?.id ?? null,
              },
              replyWin,
            );
          })();
          break;
        }
        case "ui:deleteExtractionHistory": {
          void (async () => {
            const res = await extractionManager.deleteHistoryTable(data.id);
            if (this.currentExtractionViewerTableId === data.id) {
              this.syncExtractionViewerWindowTitle(null, null);
            }
            this.broadcastToExtractionWindows(
              {
                channel: BRIDGE_CHANNEL,
                type: "host:extractionHistory",
                summaries: res.summaries,
                activeTableId: extractionManager.getLatestTable()?.id ?? null,
              },
              replyWin,
            );
          })();
          break;
        }
        case "ui:clearExtractionHistory": {
          void (async () => {
            const summaries = await extractionManager.clearHistory();
            this.syncExtractionViewerWindowTitle(null, null);
            this.broadcastToExtractionWindows(
              {
                channel: BRIDGE_CHANNEL,
                type: "host:extractionHistory",
                summaries,
                activeTableId: extractionManager.getLatestTable()?.id ?? null,
              },
              replyWin,
            );
          })();
          break;
        }
        case "ui:runExtraction": {
          void extractionManager.runBatchExtraction(
            this.win,
            {
              sourceKind: data.targetKind,
              sourceKey: data.sourceKey,
              sourceLabel: data.sourceLabel,
              itemKeys: data.itemKeys,
              columns: data.columns,
              providerId: data.providerId,
              modelRoute: data.modelRoute,
            },
            this.getProviderRuntime(),
            (table) => {
              this.broadcastToExtractionWindows(
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:extractionUpdated",
                  table,
                },
                replyWin,
              );
              if (this.currentExtractionViewerTableId === table.id) {
                this.syncExtractionViewerWindowTitle(table.sourceLabel || table.title, table.id);
              }
            },
            (blocked) => {
              this.broadcastToExtractionWindows(
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:privacyBlocked",
                  blocked,
                },
                replyWin,
              );
            },
            (summaries) => {
              this.broadcastToExtractionWindows(
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:extractionHistory",
                  summaries,
                  activeTableId: extractionManager.getLatestTable()?.id ?? null,
                },
                replyWin,
              );
            },
          );
          break;
        }
        case "ui:retryExtractionRow": {
          void extractionManager.retryExtractionRow(
            this.win,
            {
              tableId: data.tableId,
              itemKey: data.itemKey,
              providerId: data.providerId,
              modelRoute: data.modelRoute,
            },
            this.getProviderRuntime(),
            (table) => {
              this.broadcastToExtractionWindows(
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:extractionUpdated",
                  table,
                },
                replyWin,
              );
              if (this.currentExtractionViewerTableId === table.id) {
                this.syncExtractionViewerWindowTitle(table.sourceLabel || table.title, table.id);
              }
            },
            (blocked) => {
              this.broadcastToExtractionWindows(
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:privacyBlocked",
                  blocked,
                },
                replyWin,
              );
            },
            (summaries) => {
              this.broadcastToExtractionWindows(
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:extractionHistory",
                  summaries,
                  activeTableId: extractionManager.getLatestTable()?.id ?? null,
                },
                replyWin,
              );
            },
          );
          break;
        }
        case "ui:cancelExtraction": {
          extractionManager.cancelActiveRun();
          break;
        }
        case "ui:exportExtractionTable": {
          void (async () => {
            const res = await extractionManager.exportTable(this.win, data.table, data.format);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:extractionExportResult",
              ...res,
            });
          })();
          break;
        }
        case "ui:exportReviewDocx": {
          void (async () => {
            const res = await extractionManager.exportReviewDraftDocx(this.win, {
              title: data.title,
              markdown: data.markdown,
              citations: data.citations,
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:extractionExportResult",
              ...res,
            });
          })();
          break;
        }
        case "ui:exportReplyMarkdown": {
          void (async () => {
            const res = await extractionManager.exportReviewDraftMarkdown(this.win, {
              title: data.title,
              markdown: data.markdown,
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:extractionExportResult",
              ...res,
            });
          })();
          break;
        }
        case "ui:setTaskRouting": {
          providerStore.setTaskRouting(data.taskRouting);
          semanticIndexManager.clearError();
          this.broadcastProviders();
          break;
        }
        case "ui:setReasoningEffort": {
          providerStore.setEffortForProvider(data.profileId, data.effort);
          this.broadcastProviders();
          break;
        }
        case "ui:saveProvider": {
          void this.handleSaveProvider(replyWin, data.input, data.setActive);
          break;
        }
        case "ui:deleteProvider": {
          providerStore.deleteProfile(data.profileId);
          if (this.modelsByProvider.delete(data.profileId)) {
            this.persistCachedModelsByProvider();
          }
          this.broadcastProviders();
          break;
        }
        case "ui:setActiveProvider": {
          providerStore.setActiveProviderId(data.profileId);
          this.broadcastProviders();
          void this.broadcastEcosystemState();
          break;
        }
        case "ui:setProviderModel": {
          providerStore.setModelForProvider(data.profileId, data.model);
          providerStore.setActiveProviderId(data.profileId);
          this.broadcastProviders();
          void this.broadcastEcosystemState();
          break;
        }
        case "ui:testProvider": {
          void this.handleTestProvider(replyWin, data.input);
          break;
        }
        case "ui:listModels": {
          void this.handleListModels(replyWin, data.input);
          break;
        }
        case "ui:refreshAllModels": {
          void this.refreshAllConfiguredModels(true);
          break;
        }
        case "ui:sendChat": {
          void this.handleSendChat(replyWin, data.request);
          break;
        }
        case "ui:abortChat": {
          this.abortChatRequest(data.requestId);
          break;
        }
        case "ui:submitClarification": {
          this.resolvePendingClarification(
            data.clarificationId,
            data.skipped ? "skipped" : "answered",
            data.answers ?? [],
          );
          break;
        }
        case "ui:compactContext": {
          void this.handleCompactContext(replyWin, data.request);
          break;
        }
        case "ui:abortCompact": {
          this.abortChatRequest(data.requestId);
          break;
        }
        case "ui:loadChatStore": {
          void this.handleLoadChatStore(replyWin, data.storeKey, data.scope);
          break;
        }
        case "ui:requestMediaAssets": {
          void (async () => {
            try {
              const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
              const loaded = await chatStoreManager.loadStore(
                data.storeKey,
                data.scope,
                this.getStorageMode(),
                ctx.libraryID,
                { hydrateMedia: "none" },
              );
              const mediaDataUrls = await chatStoreManager.hydrateSpecificAssets(
                data.storeKey,
                loaded.store,
                data.assetIds,
                ctx.libraryID,
              );
              if (Object.keys(mediaDataUrls).length > 0) {
                const slot = this.findSlotByWindow(replyWin);
                if (slot && slot.loadedStoreKey === data.storeKey) {
                  const keys = new Set(slot.hydratedMediaKeys ?? []);
                  for (const k of Object.keys(mediaDataUrls)) keys.add(k);
                  slot.hydratedMediaKeys = keys;
                }
                this.postToWindow(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:mediaAssetsLoaded",
                  storeKey: data.storeKey,
                  mediaDataUrls,
                });
              }
            } catch (err) {
              logger.debug(`Lazy media hydration skipped for ${data.storeKey}: ${formatZoteroError(err)}`);
            }
          })();
          break;
        }
        case "ui:saveChatStore": {
          const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
          const slotForSave = this.findSlotByWindow(replyWin);
          if (slotForSave && slotForSave.loadedStoreKey === data.store.paperItemKey) {
            const mediaKeys = new Set(slotForSave.hydratedMediaKeys ?? []);
            for (const blob of data.pendingMedia ?? []) {
              mediaKeys.add(blob.assetId);
            }
            slotForSave.hydratedMediaKeys = mediaKeys;
            slotForSave.lastStoreFingerprint = this.computeStoreFingerprint(data.store, mediaKeys);
          }
          chatStoreManager.scheduleSave(
            data.store,
            this.getStorageMode(),
            data.pendingMedia ?? [],
            Boolean(data.immediate),
            (status) => {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:chatSyncStatus",
                status,
              });
              if (status.state === "saved") {
                this.scheduleHistoryWindowRefresh();
              }
            },
            ctx.libraryID,
            { localOnly: Boolean(data.localOnly) },
          );
          if (!data.localOnly) {
            this.scheduleHistoryWindowRefresh();
          }
          break;
        }
        case "ui:deleteChatHistory": {
          void (async () => {
            const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
            const { purgedItem, finalStore } = await chatStoreManager.deleteSessionAndSync(
              data.store,
              this.getStorageMode(),
              (status) => {
                this.postToWindow(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:chatSyncStatus",
                  status,
                });
              },
              ctx.libraryID,
              {
                deleteAll: Boolean(data.deleteAll),
                deletedSessionId: data.deletedSessionId,
              },
            );
            const inputIds = Object.keys(data.store.sessions).sort().join(",");
            const finalIds = Object.keys(finalStore.sessions).sort().join(",");
            const storeChangedDuringReconcile = inputIds !== finalIds;
            const reloadedMedia = purgedItem
              ? {}
              : (
                  await chatStoreManager.loadStore(
                    finalStore.paperItemKey,
                    finalStore.paperItemKey === WORKSPACE_STORE_KEY ? "library" : "paper",
                    this.getStorageMode(),
                    ctx.libraryID,
                    { hydrateMedia: "active-visuals" },
                  )
                ).mediaDataUrls;
            // Broadcast to all other open slots (and also replyWin if reconciliation merged remote sessions)
            this.broadcastUpdatedStoreToSlots(
              finalStore,
              reloadedMedia,
              storeChangedDuringReconcile ? undefined : replyWin,
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:saveImageNoteResult",
              ok: true,
              message: purgedItem
                ? "Chat history deleted and corresponding Zotero JSON item removed."
                : "Chat session deleted.",
            });
            this.scheduleHistoryWindowRefresh();
          })();
          break;
        }
        case "ui:exportChat": {
          void this.handleExportChat(replyWin, data.request);
          break;
        }
        case "ui:copyAcademicFormat": {
          void (async () => {
            const ctx = detectReadingContext(this.win);
            const result = await buildAcademicCopyPayload({
              format: data.format,
              markdown: data.markdown,
              citations: data.citations,
              fallbackItemKeys: data.fallbackItemKeys,
              libraryID: ctx.libraryID,
            });
            if (result.ok && result.text) {
              this.copyText(result.text);
            }
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:academicCopyResult",
              ok: result.ok,
              format: data.format,
              text: result.ok ? result.text : undefined,
              message: result.message,
            });
          })();
          break;
        }
        case "ui:searchAllChats": {
          void (async () => {
            const { groups, stats } = await chatSearchIndexManager.search(
              data.query,
              data.scopeFilter ?? "all",
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:globalChatSearchResults",
              requestId: data.requestId,
              query: data.query,
              groups,
              stats,
            });
          })();
          break;
        }
        case "ui:rebuildChatSearchIndex": {
          void (async () => {
            await chatSearchIndexManager.rebuildIndex();
            const { groups, stats } = await chatSearchIndexManager.search(
              data.query ?? "",
              data.scopeFilter ?? "all",
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:globalChatSearchResults",
              requestId: data.requestId,
              query: data.query ?? "",
              groups,
              stats,
            });
          })();
          break;
        }
        case "ui:openChatSearchResult": {
          void this.handleOpenChatSearchResult(replyWin, data.storeKey, data.sessionId, data.nodeId);
          break;
        }
        case "ui:getChatHistoryOverview": {
          const opts = {
            query: data.query ?? "",
            filter: data.filter ?? "all",
            sortBy: data.sortBy ?? "recent",
          };
          this.lastHistoryQuery = opts;
          void this.sendHistoryOverviewToWindow(replyWin, opts, data.requestId, false);
          break;
        }
        case "ui:rebuildChatHistory": {
          const opts = {
            query: data.query ?? "",
            filter: data.filter ?? "all",
            sortBy: data.sortBy ?? "recent",
          };
          this.lastHistoryQuery = opts;
          void this.sendHistoryOverviewToWindow(replyWin, opts, data.requestId, true);
          break;
        }
        case "ui:openHistorySession": {
          void this.handleOpenHistorySession(
            data.storeKey,
            data.sessionId,
            data.nodeId,
            data.libraryID,
          );
          break;
        }
        case "ui:toggleHistorySessionPin": {
          void this.handleHistoryTogglePin(replyWin, data);
          break;
        }
        case "ui:renameHistorySession": {
          void this.handleHistoryRenameSession(replyWin, data);
          break;
        }
        case "ui:deleteHistorySession": {
          void this.handleHistoryDeleteSession(replyWin, data);
          break;
        }
        case "ui:jumpToCitation": {
          if (
            this.isAnyExtractionWindow(replyWin) ||
            replyWin === this.getPreviewWindow() ||
            replyWin === this.getSlidesWindow()
          ) {
            try {
              this.win.focus();
            } catch {
              // Ignore window focus failure
            }
          }
          void this.jumpToCitation(data.citation);
          break;
        }
        case "ui:openZoteroPaper": {
          if (
            this.isAnyExtractionWindow(replyWin) ||
            replyWin === this.getGraphWindow() ||
            replyWin === this.getSlidesWindow()
          ) {
            try {
              this.win.focus();
            } catch {
              // Ignore window focus failure
            }
          }
          void this.handleOpenZoteroPaper(data.itemKey, data.attachmentKey, data.libraryID);
          break;
        }
        case "ui:openUrl": {
          if (/^zotero:\/\/open-pdf\//i.test(data.url)) {
            void this.handleOpenZoteroPdfDeepLink(data.url);
          } else if (/^(https?|zotero):\/\//i.test(data.url)) {
            try {
              Zotero.launchURL(data.url);
            } catch (err) {
              logger.error(err, "Failed to open external URL");
            }
          }
          break;
        }
        case "ui:openMailto": {
          launchMailtoSafely(data.url);
          break;
        }
        case "ui:submitFeedback": {
          void (async () => {
            const currentVersion = Zotero.Prism?.data.info?.version ?? "1.0.0";
            const activeProvId = providerStore.getActiveProviderId();
            const activeProv = activeProvId ? providerStore.getProfile(activeProvId) : null;
            const meta = buildFeedbackMetaSnapshot({
              prismVersion: currentVersion,
              platform: detectPlatform(),
              uiLocale: resolveUiLocale(this.getUiLocale(), this.getZoteroLocale()),
              zoteroLocale: this.getZoteroLocale(),
              activeProviderCategory: activeProv?.category,
            });
            const result = await submitUserFeedback({
              input: data.input,
              diagnostics: meta.diagnostics,
              fetchImpl: this.getNonStreamingFetch(),
            });
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:feedbackResult",
              result,
            });
          })();
          break;
        }
        case "ui:setAutoErrorReporting": {
          errorReporterHost.setEnabled(Boolean(data.enabled));
          this.broadcastProviders();
          break;
        }
        case "ui:reportError": {
          if (data.report && typeof data.report === "object") {
            errorReporterHost.captureError(data.report);
          }
          break;
        }
        case "ui:copyText": {
          this.copyText(data.text);
          break;
        }
      }
    };

    this.win.addEventListener("message", onMessage);
    this.disposers.push(() => this.win.removeEventListener("message", onMessage));
  }

  private async handleSaveProvider(
    replyWin: Window,
    input: ProviderSaveInput,
    setActive?: boolean,
  ): Promise<void> {
    try {
      const prev = providerStore.getProfile(input.profile.id);
      await providerStore.saveProfile(input, Boolean(setActive));
      if (
        prev &&
        (prev.baseUrl !== input.profile.baseUrl ||
          prev.category !== input.profile.category ||
          prev.apiStyle !== input.profile.apiStyle ||
          input.apiKey === "")
      ) {
        if (this.modelsByProvider.delete(input.profile.id)) {
          this.persistCachedModelsByProvider();
        }
      }
      semanticIndexManager.clearError();
      this.broadcastProviders();
      void this.broadcastEcosystemState();
      void this.refreshAllConfiguredModels(true);
    } catch (err) {
      logger.error(err, "Failed to save provider profile");
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:providerError",
        message: redactSecrets(
          err instanceof Error ? err.message : "Failed to save provider profile.",
        ),
      });
    }
  }

  private async handleTestProvider(replyWin: Window, input: ProviderSaveInput): Promise<void> {
    const profile = input.profile;
    try {
      logger.debug(
        `Testing provider connection for "${profile.name}" (${profile.category}/${profile.apiStyle}, model=${profile.model})`,
      );
      const apiKey = providerStore.resolveApiKey(profile.id, input.apiKey);

      if (profile.apiKeyRequired !== false && !apiKey) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:providerTestResult",
          result: {
            profileId: profile.id,
            ok: false,
            latencyMs: 0,
            message: "Missing API key. Enter an API key before testing connection.",
          },
        });
        return;
      }

      const result = await testProviderConnection({
        profile,
        apiKey,
        fetchImpl: this.getNonStreamingFetch(),
        runtime: this.getProviderRuntime(),
      });

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:providerTestResult",
        result,
      });
    } catch (err) {
      logger.error(err, `Test connection failed for "${profile.name}"`);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:providerTestResult",
        result: {
          profileId: profile.id,
          ok: false,
          latencyMs: 0,
          message: redactSecrets(err instanceof Error ? err.message : String(err)),
        },
      });
    }
  }

  private async handleListModels(replyWin: Window, input: ProviderSaveInput): Promise<void> {
    const profile = input.profile;
    try {
      const apiKey = providerStore.resolveApiKey(profile.id, input.apiKey);

      if (profile.apiKeyRequired !== false && !apiKey) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:modelsListed",
          result: {
            profileId: profile.id,
            ok: false,
            models: [],
            error: "Enter or save an API key first to fetch live models from this endpoint.",
          },
        });
        return;
      }

      const result = await fetchProviderModels({
        profile,
        apiKey,
        fetchImpl: this.getNonStreamingFetch(),
        runtime: this.getProviderRuntime(),
      });

      if (result.ok) {
        if (result.models.length > 0) {
          this.modelsByProvider.set(profile.id, result.models);
        } else {
          this.modelsByProvider.delete(profile.id);
        }
        if (result.modelContextWindows) {
          providerStore.mergeModelContextWindows(profile.id, result.modelContextWindows);
        }
        this.persistCachedModelsByProvider();
        this.broadcastProviders();
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:modelsListed",
        result,
      });
    } catch (err) {
      logger.error(err, `Fetching models failed for "${profile.name}"`);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:modelsListed",
        result: {
          profileId: profile.id,
          ok: false,
          models: [],
          error: redactSecrets(err instanceof Error ? err.message : String(err)),
        },
      });
    }
  }

  /**
   * Automatically fetches live SOTA models across all configured LLM providers in parallel
   * (non-blocking), broadcasts each provider as soon as it resolves, and caches them locally.
   */
  private async refreshAllConfiguredModels(force = false): Promise<void> {
    if (this.modelsRefreshPromise) {
      return this.modelsRefreshPromise;
    }
    const summaries = providerStore.listSummaries();
    const candidates = summaries.filter(
      (p) =>
        (p.hasApiKey || p.apiKeyRequired === false) &&
        (force || !this.modelsByProvider.has(p.id)),
    );
    if (candidates.length === 0) {
      return;
    }

    this.modelsRefreshPromise = (async () => {
      await Promise.all(
        candidates.map(async (summary) => {
          const profile = providerStore.getProfile(summary.id);
          if (!profile) return;
          const apiKey = providerStore.resolveApiKey(profile.id);
          try {
            const res = await fetchProviderModels({
              profile,
              apiKey,
              fetchImpl: this.getNonStreamingFetch(),
              runtime: this.getProviderRuntime(),
            });
            if (res.ok && res.models.length > 0) {
              this.modelsByProvider.set(profile.id, res.models);
              if (res.modelContextWindows) {
                providerStore.mergeModelContextWindows(profile.id, res.modelContextWindows);
              }
              this.persistCachedModelsByProvider();
              this.broadcastProviders();
            } else if (!res.ok && res.error) {
              logger.debug(
                `Background SOTA model fetch returned error for "${profile.name}": ${res.error}`,
              );
            }
          } catch (err) {
            logger.debug(`Background SOTA model fetch skipped for "${profile.name}": ${String(err)}`);
          }
        }),
      );
    })();

    try {
      await this.modelsRefreshPromise;
    } finally {
      this.modelsRefreshPromise = null;
    }
  }

  private loadCachedModelsByProvider(): void {
    try {
      const raw = getPref<string>("cachedModelsByProvider", "{}");
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object") {
        return;
      }
      const validIds = new Set(providerStore.listProfiles().map((p) => p.id));
      for (const [id, list] of Object.entries(parsed as Record<string, unknown>)) {
        if (!validIds.has(id) || !Array.isArray(list)) {
          continue;
        }
        const cleaned = list
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .slice(0, 100);
        if (cleaned.length > 0) {
          this.modelsByProvider.set(id, cleaned);
        }
      }
    } catch {
      // Ignore malformed cached models pref
    }
  }

  private persistCachedModelsByProvider(): void {
    try {
      const compact: Record<string, string[]> = {};
      for (const [id, models] of this.modelsByProvider.entries()) {
        if (models.length > 0) {
          compact[id] = models.slice(0, 100);
        }
      }
      setPref("cachedModelsByProvider", JSON.stringify(compact));
    } catch {
      // Ignore pref persistence failures
    }
  }

  private getModelsByProviderRecord(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [id, models] of this.modelsByProvider.entries()) {
      out[id] = models;
    }
    return out;
  }

  private async handleSearchMentions(
    replyWin: Window,
    requestId: string,
    query: string,
  ): Promise<void> {
    try {
      const ctx = detectReadingContext(this.win);
      const locale = this.getResolvedUiLocale();
      const results = await searchLibraryMentions(query, ctx.libraryID, {
        win: this.win,
        clipboardLabels: {
          label: t(locale, "clipboard.mentionLabel"),
          emptySubtitle: t(locale, "clipboard.emptySubtitle"),
          imageSubtitle: t(locale, "clipboard.imageReadySubtitle"),
          redactedSuffix: t(locale, "clipboard.redactedBadge"),
        },
      });
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:mentionResults",
        requestId,
        results,
      });
    } catch (err) {
      logger.debug(`Mention search failed: ${String(err)}`);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:mentionResults",
        requestId,
        results: [],
      });
    }
  }

  private handleReadClipboard(
    replyWin: Window,
    requestId?: string,
    mode: "attach" | "preview" = "attach",
  ): void {
    try {
      const snapshot = readOsClipboardSnapshot(this.win, {
        includeImage: mode !== "preview",
      });
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:clipboardResult",
        requestId,
        mode,
        snapshot,
      });
    } catch (err) {
      logger.debug(`Clipboard read failed: ${String(err)}`);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:clipboardResult",
        requestId,
        mode,
        snapshot: { hasText: false, hasImage: false },
        error: String(err),
      });
    }
  }

  private async handleAttachSelectedAnnotations(replyWin: Window): Promise<void> {
    try {
      const selected = getReaderSelectedAnnotations(this.win);
      if (selected.length === 0) return;

      const zWin = this.win as unknown as { Zotero_Tabs?: { selectedID?: string } };
      const tabId = zWin.Zotero_Tabs?.selectedID;
      const reader =
        tabId && typeof Zotero !== "undefined"
          ? (Zotero.Reader.getByTabID(tabId) as ZoteroReaderLike | undefined)
          : undefined;

      for (const ann of selected.slice(0, 15)) {
        if (ann.annotationType === "image" && reader) {
          const crop = await captureAnnotationCropImage(reader, {
            key: ann.annotationKey,
            type: "image",
            comment: ann.comment,
            position:
              typeof ann.pageIndex === "number" || ann.rects
                ? { pageIndex: ann.pageIndex, rects: ann.rects }
                : undefined,
          });
          if (crop) {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:attachMedia",
              ...crop,
              annotationKey: ann.annotationKey,
            });
            continue;
          }
        }
        const combined = combineAnnotationTextAndComment(ann.text, ann.comment);
        if (!combined) continue;
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:attachSelection",
          text: combined,
          pageNumber: ann.pageNumber ?? null,
          itemKey: ann.itemKey ?? null,
          attachmentKey: ann.attachmentKey ?? null,
          sourceKind: "annotation",
          annotationKey: ann.annotationKey,
          annotationColor: ann.color,
          annotationType: ann.annotationType,
          comment: ann.comment,
          focusInput: true,
        });
      }
    } catch (err) {
      logger.debug(`Attach selected annotations failed: ${String(err)}`);
    }
  }

  private async handleSaveImageToNote(
    replyWin: Window,
    dataUrl: string,
    caption: string | undefined,
    itemKey: string | null | undefined,
  ): Promise<void> {
    const context = detectReadingContext(this.win);
    const result = await saveImageAsZoteroNote(
      this.win,
      dataUrl,
      caption ?? "Prism Visual Output",
      itemKey ?? context.itemKey,
      context.libraryID,
    );
    this.postToWindow(replyWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:saveImageNoteResult",
      ...result,
    });
  }

  private async handleDownloadImage(
    replyWin: Window,
    src: string,
    filenameHint?: string,
  ): Promise<void> {
    const trimmedSrc = src.trim();
    if (!trimmedSrc) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:downloadImageResult",
        ok: false,
        message: "Image data is empty.",
      });
      return;
    }

    let bytes: Uint8Array | null;
    let mimeType: string;

    try {
      if (trimmedSrc.startsWith("data:")) {
        const parsed = parseImageDataUrl(trimmedSrc);
        if (!parsed) {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:downloadImageResult",
            ok: false,
            message: "Unable to decode image data.",
          });
          return;
        }
        bytes = parsed.bytes;
        mimeType = parsed.mimeType;
      } else if (/^https?:\/\//i.test(trimmedSrc)) {
        const fetchImpl = this.getNonStreamingFetch();
        const resp = await fetchImpl(trimmedSrc, { method: "GET" });
        if (!resp.ok) {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:downloadImageResult",
            ok: false,
            message: `Failed to download image (HTTP ${resp.status}).`,
          });
          return;
        }
        mimeType = resp.headers.get("content-type") ?? "";
        const rawBuf = await resp.arrayBuffer();
        bytes = extractBytesFromHttpResponse(rawBuf);
        if (!bytes || bytes.length === 0) {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:downloadImageResult",
            ok: false,
            message: "Downloaded image response was empty.",
          });
          return;
        }
        if (bytes.length > 50 * 1024 * 1024) {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:downloadImageResult",
            ok: false,
            message: "Image exceeds the 50 MB download limit.",
          });
          return;
        }
      } else {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:downloadImageResult",
          ok: false,
          message: "Unsupported image source URL.",
        });
        return;
      }

      const format = detectImageFormat(mimeType, bytes);
      const defaultFileName = buildImageExportFileName(filenameHint, format.ext);
      const pickerWin = (() => {
        try {
          return replyWin && replyWin.top === replyWin ? replyWin : this.win;
        } catch {
          return this.win;
        }
      })();

      const saved = await promptSaveFileCrossVersion(pickerWin, {
        title: "Save Image",
        defaultFileName,
        defaultExtension: format.ext,
        filterLabel: format.filterLabel,
        filterPattern: format.filterPattern,
        data: bytes,
      });

      const savedBaseName = saved.filePath?.split(/[\\/]/).pop() ?? defaultFileName;
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:downloadImageResult",
        ok: saved.ok,
        cancelled: saved.cancelled,
        message: saved.ok ? `Saved image to ${savedBaseName}.` : saved.message,
      });
    } catch (err) {
      logger.error(err, "Failed to save image via FilePicker");
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:downloadImageResult",
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  private async handleDownloadFile(
    replyWin: Window,
    payload: {
      filename: string;
      mimeType?: string;
      dataUrl?: string;
      textContent?: string;
      assetId?: string;
      storeKey?: string;
      scope?: ChatScope;
    },
  ): Promise<void> {
    try {
      let bytes: Uint8Array | null = null;
      const rawDataUrl = payload.dataUrl?.trim() ?? "";
      if (rawDataUrl.startsWith("data:")) {
        const commaIdx = rawDataUrl.indexOf(",");
        if (commaIdx > 0) {
          const header = rawDataUrl.slice(0, commaIdx).toLowerCase();
          const body = rawDataUrl.slice(commaIdx + 1);
          if (header.includes(";base64")) {
            bytes = decodeBase64ToUint8Array(body);
          } else {
            bytes = new TextEncoder().encode(decodeURIComponent(body));
          }
        }
      }
      if ((!bytes || bytes.byteLength === 0) && payload.assetId && payload.storeKey) {
        const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
        bytes = await chatStoreManager.readStoredMediaBytes(
          payload.storeKey,
          payload.scope ?? (payload.storeKey === WORKSPACE_STORE_KEY ? "library" : "paper"),
          payload.assetId,
          payload.mimeType ?? "application/octet-stream",
          payload.filename,
          ctx.libraryID,
        );
      }
      if ((!bytes || bytes.byteLength === 0) && typeof payload.textContent === "string") {
        bytes = new TextEncoder().encode(payload.textContent);
      }

      if (!bytes || bytes.byteLength === 0) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:downloadFileResult",
          ok: false,
          message: "File content is unavailable.",
        });
        return;
      }

      const rawBase =
        Array.from(payload.filename.trim().split(/[\\/]/).pop() ?? "")
          .map((ch) => (ch.charCodeAt(0) <= 0x1f ? "_" : ch))
          .join("")
          .replace(/[<>:"|?*]+/g, "_")
          .trim() || "prism-output.txt";
      const dotIdx = rawBase.lastIndexOf(".");
      const ext =
        dotIdx > 0 && dotIdx < rawBase.length - 1
          ? rawBase.slice(dotIdx + 1).toLowerCase().slice(0, 12)
          : "txt";
      const defaultFileName = dotIdx > 0 ? rawBase : `${rawBase}.${ext}`;
      const filterLabel = `${ext.toUpperCase()} File`;
      const filterPattern = `*.${ext}`;

      const pickerWin = (() => {
        try {
          return replyWin && replyWin.top === replyWin ? replyWin : this.win;
        } catch {
          return this.win;
        }
      })();

      const saved = await promptSaveFileCrossVersion(pickerWin, {
        title: "Save File",
        defaultFileName,
        defaultExtension: ext,
        filterLabel,
        filterPattern,
        data: bytes,
      });

      const savedBaseName = saved.filePath?.split(/[\\/]/).pop() ?? defaultFileName;
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:downloadFileResult",
        ok: saved.ok,
        cancelled: saved.cancelled,
        message: saved.ok ? `Saved file to ${savedBaseName}.` : saved.message,
      });
    } catch (err) {
      logger.error(err, "Failed to save chat file via FilePicker");
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:downloadFileResult",
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  private async handleSaveFileToZotero(
    replyWin: Window,
    payload: {
      storeKey: string;
      sessionId: string;
      nodeId: string;
      assetId?: string;
      filename: string;
      mimeType: string;
      byteSize?: number;
      dataUrl?: string;
      textContent?: string;
      itemKey?: string | null;
      scope: "paper" | "collection" | "library";
    },
  ): Promise<void> {
    try {
      const ctx = detectReadingContext(this.win);
      const libraryID = ctx.libraryID ?? Zotero.Libraries.userLibraryID;
      let bytes: Uint8Array | null = null;
      const rawDataUrl = payload.dataUrl?.trim() ?? "";
      if (rawDataUrl.startsWith("data:")) {
        const commaIdx = rawDataUrl.indexOf(",");
        if (commaIdx > 0) {
          const header = rawDataUrl.slice(0, commaIdx).toLowerCase();
          const body = rawDataUrl.slice(commaIdx + 1);
          if (header.includes(";base64")) {
            bytes = decodeBase64ToUint8Array(body);
          } else {
            bytes = new TextEncoder().encode(decodeURIComponent(body));
          }
        }
      }
      if ((!bytes || bytes.byteLength === 0) && payload.assetId && payload.storeKey) {
        bytes = await chatStoreManager.readStoredMediaBytes(
          payload.storeKey,
          payload.scope,
          payload.assetId,
          payload.mimeType,
          payload.filename,
          libraryID,
        );
      }
      if ((!bytes || bytes.byteLength === 0) && typeof payload.textContent === "string") {
        bytes = new TextEncoder().encode(payload.textContent);
      }

      if (!bytes || bytes.byteLength === 0) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:downloadFileResult",
          ok: false,
          message: "File content is unavailable and could not be saved to Zotero.",
        });
        return;
      }

      const targetItemKey =
        payload.scope === "paper" ? (payload.itemKey ?? ctx.itemKey ?? null) : null;
      const standalone = !targetItemKey;

      const proposed = await libraryMutationManager.proposeAttachFile({
        filename: payload.filename,
        mimeType: payload.mimeType,
        bytes,
        assetId: payload.assetId,
        targetItemKey,
        standalone,
        tag: "Prism Generated",
        libraryID,
        storeKey: payload.storeKey,
        scope: payload.scope,
      });

      if (proposed.error || !proposed.proposal) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:downloadFileResult",
          ok: false,
          message: proposed.error ?? "Unable to prepare Zotero file attachment.",
        });
        return;
      }

      let finalProposal = proposed.proposal;
      const autoExecute = shouldAutoExecuteOperation(this.getAgentApprovalPolicy(), "create_note");
      if (autoExecute) {
        const committed = await libraryMutationManager.commitProposal(finalProposal.id, {
          libraryID,
        });
        if (committed) {
          finalProposal =
            committed.status === "committed"
              ? { ...committed, autoApplied: true }
              : committed;
        }
      }

      const storeKey = payload.storeKey.trim();
      if (storeKey && payload.sessionId && payload.nodeId) {
        this.queueBackgroundStreamSave(storeKey, async () => {
          const storageMode = this.getStorageMode();
          const loaded = await chatStoreManager.loadStore(
            storeKey,
            payload.scope,
            storageMode,
            libraryID,
            { hydrateMedia: "none" },
          );
          const { store: nextStore, changed } = attachProposalToNodeInStore(
            loaded.store,
            payload.sessionId,
            payload.nodeId,
            finalProposal,
          );
          if (changed) {
            chatStoreManager.scheduleSave(
              nextStore,
              storageMode,
              [],
              false,
              (status) => {
                this.broadcastStreamMessage(
                  replyWin,
                  {
                    channel: BRIDGE_CHANNEL,
                    type: "host:chatSyncStatus",
                    status,
                  },
                  storeKey,
                );
              },
              libraryID,
            );
          }
        });
      }

      this.broadcastStreamMessage(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:proposalAttached",
        storeKey: payload.storeKey,
        sessionId: payload.sessionId,
        nodeId: payload.nodeId,
        proposal: finalProposal,
      });

      if (finalProposal.status === "committed") {
        this.pushContext(true);
      }
    } catch (err) {
      logger.error(err, "Failed to save chat file to Zotero");
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:downloadFileResult",
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  private async buildSystemPromptSegments(
    request: ChatStreamRequest,
    evidenceContext?: {
      sources: EvidenceSource[];
      crossPaper: boolean;
      scopeLabel?: string;
    },
    activeNativeServerTools?: import("../core/types").NativeServerToolKind[],
    nativePdfPaper?: DefaultActivePaperAnchor,
    supportsVision = false,
    externalFileSections?: string[],
    precomputed?: {
      context?: ReadingContextSnapshot;
      enabledSkills?: import("../core/types").PrismSkill[];
      providerBaseUrl?: string;
      smartFallback?: SmartContextFallbackResult | null;
    },
  ): Promise<{ staticText: string; dynamicText: string; collectionCount: number }> {
    const context = precomputed?.context ?? detectReadingContext(this.win);
    // Split system prompt into an invariant static prefix (cached across turns on Claude/OpenAI/Gemini)
    // and volatile per-turn context (page number, quotes, mentions, active slash skills, dynamic evidence).
    const staticLines: string[] = [
      "You are Prism, a helpful, agentic AI research assistant embedded in the user's local Zotero desktop app.",
      "Each chat session is bound to the user's active paper for history & sync, AND in every chat you have full agent capabilities across the active paper, its collections, the entire Zotero library, and external literature/web discovery.",
      "Local Document Access & Verbatim Quoting: All PDFs, passages, and notes shown in context or returned by `read_paper_pages` are read directly from files the user already owns and has open locally in their personal Zotero library (often including the user's own manuscripts or study materials). When the user asks you to repeat, quote, copy, translate, proofread, or extract a sentence, paragraph, table, or equation from their locally opened paper, directly and faithfully reproduce the requested text from the extracted page text (call `read_paper_pages` first if the target paragraph is not in the initial excerpt) rather than refusing or unnecessarily paraphrasing.",
      "Format all responses in clean Markdown (using LaTeX `$...$` / `$$...$$` for mathematical expressions when helpful).",
      "Charts, Plots, Code Execution & File Outputs: Prism natively renders interactive theme-aware visual cards, executed code & console output cards, inline images, and downloadable file cards (CSV, Excel, PDF, DOCX, JSON, scripts, ZIP, etc.) directly inside the chat window. (1) For lightweight data charts from paper tables, you may emit a fenced ```chart JSON block (`{\"type\":\"bar\"|\"line\"|\"area\"|\"pie\"|\"doughnut\"|\"scatter\",\"title\":\"...\",\"xLabel\":\"...\",\"yLabel\":\"...\",\"labels\":[...],\"datasets\":[{\"label\":\"Series A\",\"data\":[...]}]}`) or ```mermaid / ```dot / self-contained ```svg (with `viewBox`) for instant rendering, or call `generate_image` (when available) for illustrative artwork. (2) Whenever the user asks to run code, compute statistics/math/simulations, analyze or transform uploaded/previously generated datasets, generate downloadable files (CSV, XLSX, PDF, DOCX, JSON, Python/R scripts, archives, etc.), or create scientific matplotlib/seaborn plots, proactively invoke your provider's built-in Code Execution / Code Interpreter tool when available: read any mounted sandbox files directly in Python/Bash (`pandas`, `openpyxl`, `pyarrow`, `zipfile`, etc.), print concise numerical/text results to stdout (displayed directly in chat), and save final output files/plots in Claude's sandbox to `\"$OUTPUT_DIR\"` (or write them to `/mnt/data/` and cite them in OpenAI Code Interpreter; display/save plots cleanly in Gemini Code Execution) so Prism automatically fetches and renders every generated image and downloadable file right inside the chat window.",
      "Ground factual claims about the paper in its actual text, and if a section isn't yet in context, call `read_paper_pages` to read the full page before answering. Whenever citing passages from Zotero papers (from context or `read_paper_pages`), embed compact numbered inline citations (`[1]`, `[2]`, ...) directly after the relevant sentences in your prose—never as a separate References list at the bottom—and include the hidden `<!--prism-citations [...] -->` JSON manifest at the very end with each citation's `id`, `itemKey`, `pageNumber`, `authorYear`, and 8–20 word verbatim `quoteSnippet`.",
      "For questions about the user's own library, collections, annotations, or notes, use hybrid multi-step retrieval freely from any chat: combine `get_active_paper_metadata` (full bibliographic fields, tags, and collections of the active paper or any `itemKey`), `search_library_metadata` (structured filters: title, author, year, venue, DOI, tag, collection), `semantic_search_library` (local Tier 1/Tier 2 vector + lexical search), `search_library_fulltext` (Zotero's built-in PDF full-text index), `get_paper_annotations` / `search_annotations` (PDF highlights & comments), and `read_paper_pages` to inspect exact pages before citing.",
      "When the user asks you to highlight or annotate passages in a PDF, verify the exact verbatim sentences with `read_paper_pages` if needed and call `propose_pdf_annotations` with Zotero colors (yellow, blue, red, green, purple, orange, magenta, gray).",
      "You can also organize papers, collections, notes, and metadata across the Zotero library (`update_metadata`, `manage_tags`, `assign_collections`, `create_note`, `edit_note`): `itemKey` defaults to the active paper in both Reader and Library views; `assign_collections` accepts collection keys, names, or hierarchical `'Parent / Child'` paths (set `createIfMissing: true` when creating a new collection or subcollection); only inspect tags/metadata issues (`list_library_taxonomy`, `inspect_library_metadata_issues`, `get_paper_notes`, `read_note_content`) when actually organizing or editing them—existing collections are already listed below—and invoke the mutating tool.",
      "General Agent Execution Model — Discover → Clarify → Act & Autonomous Continuity: Across EVERY tool in your toolset (built-in Zotero read/write tools, PDF annotations, notes, paper imports, web/academic search, skills, and any external MCP servers), operate as an intelligent, autonomous multi-step collaborator. (1) **Discover first (Read before Write):** Before performing any create, update, schedule, organize, annotate, send, or external-write action, call relevant read-only inspection tools first so you base decisions on real existing context (existing items, collections, notes, tags, containers, groups, calendars, schemas) rather than guessing or inventing values. (2) **Clarify missing parameters via `ask_user_questions` BEFORE acting or staging Approval Cards:** Whenever meaningful parameters, destination/containers, timing/schedule, categorization, candidate disambiguation, or deliverable scope/structure are unspecified, proactively call `ask_user_questions` with 1–4 concise multiple-choice questions populated with the real options you discovered (mark the best default `recommended: true`, include brief `description`s, use `multiSelect: true` where multiple choices apply, and never add a manual 'Other' option since the UI always adds one). Approval Cards only confirm execution of an already-complete action—NEVER use an Approval Card as a substitute for `ask_user_questions`, NEVER leave important fields blank with 'tell me later', and NEVER write clarifying questions as plain text instead of calling `ask_user_questions`. Skip `ask_user_questions` only for pure reading/factual/translation/explanation questions, read-only lookups, or requests where the user already specified all key parameters. (3) **Continue automatically after every human checkpoint:** Whenever ANY tool pauses for user input (`ask_user_questions`) or user permission (an inline Approval Card), Prism waits inline for the user's response and returns the settled outcome directly to you in the same turn (`approved_and_applied` / `auto_applied` with applied counts, item keys, or skipped items; live external tool output; `rejected_by_user`; or user answers). IMMEDIATELY continue executing any remaining steps of the user's request using that real outcome—NEVER stop mid-workflow to ask the user to say 'continue', NEVER repeat already-answered questions, respect partial selections (operate only on approved items), and if a user rejects an action (`rejected_by_user`), do not blindly retry it—adapt gracefully or confirm what remains. Never claim a change succeeded unless the tool result confirms `auto_applied`, `approved_and_applied`, or a successful execution output.",
      "External Literature Discovery & Proactive Collection Filing: When the user explicitly asks to search the Internet, web, online, arXiv, or external sources (unless running `/discover` to contrast external results against local holdings), go DIRECTLY to your available external search tools (built-in Web Search, `search_academic_papers`, `web_search`, or `fetch_web_url`) FIRST—do NOT search the local Zotero library or call `list_library_taxonomy` / `search_library_*` / `semantic_search_library` first (active paper metadata and collections are already provided below, and `propose_import_paper` automatically checks for duplicates). Whenever a sentence, bullet, or finding in your response comes from an external web page or online paper retrieved via web/academic search (NOT already in the user's Zotero library), mark the end of that exact sentence/claim inline using a compact source link `[↗](exact_url \"Short Source Title\")` (e.g., `PACT-VLA introduces speculative chunk verification. [↗](https://arxiv.org/abs/2501.12345 \"PACT-VLA\")`; avoid `|` pipe characters inside the title string so Markdown tables never split) — Prism renders `[↗](...)` as a sleek inline link-icon chip distinct from green numbered Zotero PDF citations (`[1]`, `[2]`). Never invent URLs; use only exact URLs returned by search results. Whenever web discovery or the research context reveals important relevant papers not yet in the user's library, verify real bibliographic details from web search results (never fabricate papers or DOIs), ALWAYS classify each paper into appropriate collection(s) based on its actual content (research topic, methodology, and domain): first match the best existing collection(s) or subcollections from the hierarchical list below (a paper bridging two topics can be assigned to multiple collections via `collections`), and ONLY propose a new reusable collection name (optionally nested as `'Existing Parent / New Subcategory'`) when no existing collection genuinely fits—never invent overly narrow one-off collection names when an existing category fits. Also ALWAYS include `openAccessPdfUrl` whenever a direct full-text research paper PDF link (e.g. arXiv `/pdf/...`, OpenReview `/pdf?id=...`, ACL/CVF/PMLR/publisher OA paper PDF — NEVER presentation slides, posters, or talk decks) is found so Prism verifies, downloads, and attaches the actual paper PDF upon user approval.",
    ];
    const dynamicLines: string[] = [];

    if (activeNativeServerTools && activeNativeServerTools.length > 0) {
      const labels = activeNativeServerTools.map((k) => NATIVE_SERVER_TOOL_LABELS[k]).join(", ");
      const hasNativeCodeExec =
        activeNativeServerTools.includes("code_execution") ||
        activeNativeServerTools.includes("code_interpreter");
      staticLines.push(
        `Your provider's built-in tools (${labels}) are enabled alongside Zotero tools—use built-in Web Search directly when the user asks to search the Internet or web (and \`search_academic_papers\` when you want structured OpenAlex/arXiv/Crossref/Semantic Scholar/PubMed metadata & open-access PDF links)${
          hasNativeCodeExec
            ? ", use built-in Code Execution / Code Interpreter whenever running Python/Bash, statistical computations, data transforms, scientific plots, or generating downloadable files (Prism displays stdout, generated images, and downloadable files inline in the chat)"
            : ""
        }, and use Zotero tools when reading or organizing the user's own papers and library.`,
      );
    }

    const hasNativeWebSearch = Boolean(
      activeNativeServerTools?.includes("web_search") ||
        activeNativeServerTools?.includes("google_search"),
    );
    const webCfgForPrompt = getWebSearchConfigSummary();
    if (!hasNativeWebSearch && webCfgForPrompt.provider !== "none") {
      staticLines.push(
        "Built-in Free External Search Tools: Because this model provider does not include a native server-side web search tool, Prism has enabled off-the-shelf external search tools for you: `web_search` (auto-routing across DuckDuckGo, Wikipedia, OpenAlex, arXiv, Crossref, Semantic Scholar, and PubMed — or the user's BYOK/SearXNG engine), `search_academic_papers` (parallel scholarly search returning DOIs, citation counts, abstracts, and open-access PDF links), and `fetch_web_url` (read full text of any public URL). Call them freely whenever you need up-to-date web information or external literature.",
      );
    }

    // Build full hierarchical collection tree once using fast ID-only child counts (`getChildItems(true)`)
    // so we never hydrate every `Zotero.Item` in the library synchronously on every chat turn.
    let collectionTree: ReturnType<typeof buildCollectionPaths> = [];
    try {
      const targetLibId = context.libraryID ?? Zotero.Libraries.userLibraryID;
      const rawCols = (Zotero.Collections.getByLibrary(targetLibId, true) ?? []).filter(
        (c) => Boolean(c && !c.deleted),
      );
      const colById = new Map<number, Zotero.Collection>();
      for (const c of rawCols) {
        colById.set(c.id, c);
      }
      collectionTree = buildCollectionPaths(
        rawCols.map((c) => {
          const parentCol =
            typeof c.parentID === "number" ? colById.get(c.parentID) : undefined;
          const childIds =
            typeof c.getChildItems === "function" ? c.getChildItems(true) : [];
          return {
            id: c.id,
            key: c.key,
            name: c.name,
            parentKey: parentCol?.key,
            itemCount: Array.isArray(childIds) ? childIds.length : 0,
          };
        }),
      );
    } catch {
      // Non-fatal collection snapshot failure
    }
    const collectionPathById = new Map(
      collectionTree.filter((c) => typeof c.id === "number").map((c) => [c.id!, c.path]),
    );
    const collectionNameByKey: Record<string, string> = {};
    for (const col of collectionTree) {
      collectionNameByKey[col.key] = col.path;
    }

    // Inject persistent Global & Per-Collection Research Persona + Preferred Response Language (FR-11.1 & FR-11.2)
    // directly into the static cached prefix so Epic 10 prompt caching stays warm across turns.
    const activeCollectionKeys = [
      ...(context.itemCollectionKeys ?? []),
      ...(context.collectionKey ? [context.collectionKey] : []),
    ];
    const personaPromptBlock = buildPersonaAndLanguageSystemPrompt(
      this.getResearchPersona(),
      activeCollectionKeys,
      collectionNameByKey,
    );
    if (personaPromptBlock) {
      staticLines.push("", personaPromptBlock);
    }

    // Epic 44 (FR-44.1 & FR-44.3): Inject bounded, deterministically sorted, fail-closed
    // `<collection_memory>` block into the static cached prefix for prompt-cache stability.
    const mentionCollectionKeys = (request.attachedMentions ?? [])
      .filter((m) => m.kind === "collection" && typeof m.key === "string" && m.key.trim().length > 0)
      .map((m) => m.key.trim());
    const memoryCollectionKeys = Array.from(
      new Set([...activeCollectionKeys, ...mentionCollectionKeys]),
    );
    if (memoryCollectionKeys.length > 0) {
      try {
        const memResult = await collectionMemoryManager.buildSafeCollectionMemoryPromptForChat({
          activeCollectionKeys: memoryCollectionKeys,
          providerBaseUrl: precomputed?.providerBaseUrl,
          libraryID: context.libraryID,
        });
        if (memResult.promptBlock) {
          staticLines.push("", memResult.promptBlock);
        }
      } catch (err) {
        logger.debug(`Collection Memory prompt injection skipped (fail-closed): ${formatZoteroError(err)}`);
      }
    }

    if (request.scope === "paper" && request.includeActivePaper && context.title) {
      staticLines.push("", "## Active Paper Metadata");
      staticLines.push(`- Title: ${context.title}`);
      if (context.itemKey) staticLines.push(`- Zotero Item Key: ${context.itemKey}`);
      if (context.authorsSummary) staticLines.push(`- Authors: ${context.authorsSummary}`);
      if (context.year) staticLines.push(`- Year: ${context.year}`);

      if (context.itemKey) {
        try {
          const item = Zotero.Items.getByLibraryAndKey(
            context.libraryID ?? Zotero.Libraries.userLibraryID,
            context.itemKey,
          );
          if (item) {
            const doi = String(item.getField?.("DOI") ?? "").trim();
            const venue = String(
              item.getField?.("publicationTitle") ||
                item.getField?.("proceedingsTitle") ||
                item.getField?.("conferenceName") ||
                "",
            ).trim();
            const abstractText = String(item.getField?.("abstractNote") ?? "").trim();
            const itemColPaths = (item.getCollections?.() ?? [])
              .map((cid) => collectionPathById.get(cid))
              .filter((p): p is string => Boolean(p));
            if (venue) staticLines.push(`- Venue: ${venue}`);
            if (doi) staticLines.push(`- DOI: ${doi}`);
            if (itemColPaths.length > 0) {
              staticLines.push(`- Collections: ${itemColPaths.join(", ")}`);
            }
            if (abstractText) {
              staticLines.push(`- Abstract: ${abstractText.slice(0, 3000)}`);
            }
          }
        } catch {
          // Non-fatal metadata enrichment failure
        }
      }

      if (context.source === "reader" && context.readerType === "epub") {
        const posParts = [
          context.sectionLabel ? `Section: ${context.sectionLabel}` : null,
          context.currentPage
            ? `Part ${context.currentPage}${context.totalPages ? ` of ${context.totalPages}` : ""}`
            : null,
          context.locationCfi ? `CFI: ${context.locationCfi}` : null,
        ].filter(Boolean);
        if (posParts.length > 0) {
          dynamicLines.push(`Current EPUB Reader Position: ${posParts.join(" · ")}`);
        }
      } else if (context.source === "reader" && context.readerType === "snapshot") {
        dynamicLines.push(
          `Current Web Snapshot Reader Position: ${context.sectionLabel ? `Section "${context.sectionLabel}"` : "Active viewport"}`,
        );
      } else if (context.currentPage) {
        dynamicLines.push(
          `Current Reader Position: Page ${context.currentPage}${context.totalPages ? ` of ${context.totalPages}` : ""}`,
        );
      }

      const currentPageEvidence =
        context.currentPage && context.itemKey
          ? evidenceContext?.sources.find(
              (s) => s.itemKey === context.itemKey && s.pageNumber === context.currentPage,
            )
          : undefined;
      if (
        !nativePdfPaper &&
        context.viewportPassage &&
        (!currentPageEvidence ||
          currentPageEvidence.excerpt.length < context.viewportPassage.length * 0.85)
      ) {
        dynamicLines.push(
          "",
          `## Visible Reader Viewport Passage (Page ${context.currentPage ?? "?"})`,
          context.viewportPassage,
        );
      }
    }
    if (context.collectionName) {
      staticLines.push("", `Active Zotero Collection: ${context.collectionName}`);
    }

    // Inject full hierarchical Zotero collections (indented parent → child → grandchild tree with
    // exact collectionKeys + direct/recursive counts) so the agent accurately navigates multi-level
    // hierarchies and never creates flat `"Parent / Child"` top-level duplicates.
    if (collectionTree.length > 0) {
      const { lines: treeLines, omittedCount } = formatCollectionHierarchyTree(collectionTree, 250);
      staticLines.push(
        "",
        "## User's Zotero Collections (indented parent → child hierarchy; ALWAYS prefer exact `collectionKey` when referencing existing collections — especially when a collection's own name contains `/`; when creating a new nested subcollection, pass `'Existing Parent / New Child'` with spaces around `/` and never create a flat collection whose name mimics a full path)",
        ...treeLines,
        ...(omittedCount > 0
          ? [`- ... (${omittedCount} more collections — call \`list_library_taxonomy\` to view all)`]
          : []),
      );
    }

    // Enabled research skills catalog stays in the static prefix; explicitly invoked turn skills go in dynamic context
    const enabledSkills =
      precomputed?.enabledSkills ?? (await skillsManager.listSkills()).filter((s) => s.enabled);
    if (enabledSkills.length > 0) {
      staticLines.push(
        "",
        "## Available Specialized Research Skills (call `load_skill` if relevant)",
        ...enabledSkills.slice(0, 32).map((s) => `- \`${s.trigger}\` (${s.name}): ${s.description}`),
      );
    }

    if (nativePdfPaper) {
      staticLines.push(buildNativePdfCitationPrompt(nativePdfPaper));
      if (supportsVision) {
        staticLines.push(
          "You also have `view_paper_pages` if you want a zoomed high-resolution rendering of a dense figure/table or to visually inspect pages from another paper in the user's Zotero library.",
        );
      }
    } else if (supportsVision && request.includeActivePaper && context.itemKey) {
      staticLines.push(
        "",
        "## Visual Inspection of Figures, Charts, Tables & Equations",
        "The paper's full structured Markdown text is provided below (and any additional pages can be read with `read_paper_pages`). Whenever a question involves figures, diagrams, plots, charts, visual tables, or complex equations, call `view_paper_pages(pages: [...])` to visually inspect the rendered PDF page images directly.",
      );
    }

    // Dynamic per-turn context appended AFTER static prefix so prompt caches stay warm
    try {
      const nowDate = new Date();
      const isoDate = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-${String(nowDate.getDate()).padStart(2, "0")}`;
      const weekday = nowDate.toLocaleDateString("en-US", { weekday: "long" });
      dynamicLines.push(`Current local date: ${isoDate} (${weekday})`);
    } catch {
      // Non-fatal date formatting
    }

    if (request.attachedQuotes.length > 0) {
      dynamicLines.push("", "## Highlighted Passages & Quoted Excerpts Attached by User");
      request.attachedQuotes.forEach((quote, idx) => {
        const line = formatAttachedQuoteForPrompt(quote, idx);
        if (line) dynamicLines.push(line);
      });
    }

    if (externalFileSections && externalFileSections.length > 0) {
      dynamicLines.push("", "## External Files Attached by User", ...externalFileSections);
    }

    const mentionBlock = await hydrateMentionsForSystemPrompt(
      request.attachedMentions,
      context.libraryID,
      precomputed?.providerBaseUrl,
    );
    if (mentionBlock) {
      dynamicLines.push(mentionBlock);
    }

    const lastUserMessage = [...request.messages].reverse().find((m) => m.role === "user");
    const lastUserText = (lastUserMessage?.parts ?? [])
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ");

    const allExternalMcpServers = mcpClientManager.listServers();
    const usedSkillTriggers = new Set(enabledSkills.map((s) => s.trigger.toLowerCase()));
    const mcpServerTriggers = buildMcpSlashCommandCandidates(
      allExternalMcpServers,
      usedSkillTriggers,
    )
      .filter((c) => c.serverId && !c.toolName)
      .map((c) => ({ serverId: c.serverId!, trigger: c.trigger }));
    const externalMcpToolNames = mcpClientManager
      .getEnabledToolDefinitions()
      .map((t) => t.name);
    const explicit = extractExplicitSlashInvocations(
      lastUserText,
      enabledSkills,
      externalMcpToolNames,
      mcpServerTriggers,
    );
    const activeSkillIdSet = new Set<string>([
      ...(request.activeSkillIds ?? []),
      ...explicit.matchedSkillIds,
    ]);
    const preferredToolNameSet = new Set<string>([
      ...(request.preferredToolNames ?? []),
      ...explicit.matchedToolNames,
    ]);
    const preferredMcpServerIdSet = new Set<string>([
      ...(request.preferredMcpServerIds ?? []),
      ...explicit.matchedMcpServerIds,
    ]);

    const externalWebSearchDisabled = !hasNativeWebSearch && webCfgForPrompt.provider === "none";
    const isToolAvailableInPrompt = (toolName: string): boolean => {
      if (toolName === "view_paper_pages" && !supportsVision) return false;
      if (toolName === "web_search" && (externalWebSearchDisabled || (hasNativeWebSearch && webCfgForPrompt.provider === "free"))) {
        return false;
      }
      if (toolName === "search_academic_papers" && externalWebSearchDisabled) return false;
      return true;
    };

    if (activeSkillIdSet.size > 0) {
      const personaCfg = this.getResearchPersona();
      const resolvedTranslationLang = resolveTargetTranslationLanguage(personaCfg);
      const invokedSkills = enabledSkills.filter((s) => activeSkillIdSet.has(s.id));
      const resolvedLocaleLabel =
        personaCfg.responseLanguage === "custom" && personaCfg.customResponseLanguage?.trim()
          ? personaCfg.customResponseLanguage.trim()
          : personaCfg.responseLanguage !== "auto"
            ? personaCfg.responseLanguage
            : this.getResolvedUiLocale();
      const smartFallback = precomputed?.smartFallback ?? null;
      const effectiveTemplateLastUserText =
        smartFallback?.usedFallback &&
        !cleanUserInputForTemplate(lastUserText, invokedSkills) &&
        smartFallback.resolvedText
          ? smartFallback.resolvedText
          : lastUserText;
      const templateContext = await collectSkillTemplateContext({
        win: this.win,
        activeSkills: invokedSkills,
        context,
        localeLabel: resolvedLocaleLabel,
        lastUserText: effectiveTemplateLastUserText,
        messages: request.messages,
        attachedQuotes: request.attachedQuotes,
      });

      if (smartFallback?.usedFallback && smartFallback.promptInjectionBlock) {
        dynamicLines.push("", smartFallback.promptInjectionBlock);
      }

      dynamicLines.push("", "## Active Research Skills Invoked by User");
      for (const skill of invokedSkills) {
        dynamicLines.push(`### Skill: ${skill.name} (${skill.trigger})`);
        if (
          (skill.id === "builtin-translate" ||
            skill.slug === "translate" ||
            skill.id === "builtin-polish" ||
            skill.slug === "polish") &&
          !resolvedTranslationLang.isAuto &&
          resolvedTranslationLang.promptLanguageName
        ) {
          dynamicLines.push(
            `Configured Target Translation Language: **${resolvedTranslationLang.promptLanguageName}** — for this ${skill.trigger} request, translate into **${resolvedTranslationLang.promptLanguageName}**; this explicitly overrides the Preferred Response Language setting above unless the user names a different target language in this turn.`,
          );
        }
        if (skill.outputMode === "note_insert") {
          dynamicLines.push(
            "Output Mode: `note_insert` — return clean, paste-ready Markdown prose/bullets suitable for direct insertion into a Zotero or Better Notes document without conversational preamble.",
          );
        } else if (skill.outputMode === "note_replace") {
          dynamicLines.push(
            "Output Mode: `note_replace` — return ONLY the clean revised replacement Markdown text ready to replace the selected note passage without conversational preamble.",
          );
        }
        if (skill.disableTools) {
          dynamicLines.push("Tools: disabled (answer directly without invoking any tools)");
        } else if (skill.allowedTools && skill.allowedTools.length > 0) {
          const filteredAllowed = skill.allowedTools.filter(isToolAvailableInPrompt);
          if (filteredAllowed.length > 0) {
            dynamicLines.push(`Recommended tools: ${filteredAllowed.join(", ")}`);
          }
        }
        const resolved = resolveSkillTemplateVariables(skill.instructions, templateContext.values);
        if (resolved.clipboardRedacted) {
          dynamicLines.push(
            "Note: Credential-like tokens in the user's clipboard were automatically redacted locally as `[REDACTED]`.",
          );
        }
        dynamicLines.push(resolved.text);
      }
    }

    const requestedMcpServers = allExternalMcpServers.filter(
      (srv) => srv.enabled && preferredMcpServerIdSet.has(srv.id),
    );
    for (const srv of requestedMcpServers) {
      for (const tool of srv.tools) {
        preferredToolNameSet.add(tool.qualifiedName);
      }
    }

    if (requestedMcpServers.length > 0 || preferredToolNameSet.size > 0) {
      dynamicLines.push("", "## External MCP Servers & Tools Explicitly Requested by User");
      for (const srv of requestedMcpServers) {
        if (srv.tools.length > 0) {
          const readOnlyTools = srv.tools.filter((t) => t.readOnlyHint);
          const actionTools = srv.tools.filter((t) => !t.readOnlyHint);
          const mcpModes = decomposeMcpSafetyPolicy(srv.safetyPolicy);
          const readAutoNote =
            mcpModes.read === "auto"
              ? "auto-run without approval"
              : "pauses for user approval then resumes automatically with live output";
          const writeAutoNote =
            mcpModes.write === "auto"
              ? "auto-run without approval"
              : "requires user approval via inline Approval Card";
          dynamicLines.push(
            `- External MCP server **${srv.name}** (permissions: read=\`${mcpModes.read}\`, write=\`${mcpModes.write}\`) was explicitly invoked by the user.`,
          );
          if (readOnlyTools.length > 0) {
            dynamicLines.push(
              `  - Read-only discovery tools (${readAutoNote}): ${readOnlyTools
                .map((t) => `\`${t.qualifiedName}\``)
                .join(", ")}`,
            );
          }
          if (actionTools.length > 0) {
            dynamicLines.push(
              `  - Write / action tools (${writeAutoNote}): ${actionTools
                .map((t) => `\`${t.qualifiedName}\``)
                .join(", ")}`,
            );
          }
        } else {
          dynamicLines.push(
            `- External MCP server **${srv.name}** was explicitly invoked by the user, but no tools could be discovered from it (${srv.lastError || "verify server connection in Settings → External MCP"}). Tell the user clearly if this prevents completing the request.`,
          );
        }
      }
      if (preferredToolNameSet.size > 0) {
        dynamicLines.push(
          "Follow Discover → Clarify → Act for this external MCP server: when performing a create/write/modify action, call relevant read-only discovery tools FIRST (even when approval-gated—Prism waits for the user's approval click and automatically returns the live output so this turn continues seamlessly) to learn the user's real existing containers, groups, tags, or items, and proactively call `ask_user_questions` for any meaningful unspecified parameters in the write tool's schema BEFORE calling or staging the write tool (do not invent values or stage an incomplete Approval Card and ask later).",
        );
      }
    }

    const pastedUrls = extractHttpUrlsFromText(lastUserText);
    if (pastedUrls.length > 0) {
      dynamicLines.push(
        "",
        `The user included web URL(s): ${pastedUrls.join(", ")}. You may call \`fetch_web_url\` to extract their full text directly.`,
      );
    }

    if (isExplicitExternalSearchQuery(lastUserText)) {
      dynamicLines.push(
        "",
        "## Direct Internet / External Search Instruction",
        externalWebSearchDisabled
          ? "External web search is currently disabled in Prism Settings → MCP & Web Search (and the active model has no built-in web search). Inform the user concisely that external web search is turned off in Settings if online search is required; you can still read any user-pasted URL via `fetch_web_url`."
          : hasNativeWebSearch
            ? "The user explicitly asked to search the Internet / external literature. Start IMMEDIATELY with your built-in Web Search tool (or `search_academic_papers` / `fetch_web_url`)—or if the request is a broad open-ended discovery/import with unspecified criteria, you may either confirm criteria first via `ask_user_questions` or run a quick web search first and present the top discovered candidate papers via `ask_user_questions` before importing. Do NOT call local Zotero library search or taxonomy tools (`list_library_taxonomy`, `search_library_papers`, `search_library_metadata`, `semantic_search_library`, `search_library_fulltext`) before searching online—the active paper's metadata and the user's collections are already provided above, and `propose_import_paper` automatically skips duplicates already in the library."
            : "The user explicitly asked to search the Internet / external literature. Start IMMEDIATELY with `search_academic_papers` (for research papers, DOIs & OA PDFs) or `web_search` (for general web / Wikipedia / mixed queries) and `fetch_web_url` if needed—or if the request is a broad open-ended discovery/import with unspecified criteria, you may either confirm criteria first via `ask_user_questions` or run a quick search first and present the top discovered candidate papers via `ask_user_questions` before importing. Do NOT call local Zotero library search or taxonomy tools before searching online—the active paper's metadata and collections are already provided above, and `propose_import_paper` automatically skips duplicates.",
      );
    }

    const activeSkillsList = enabledSkills.filter((s) => activeSkillIdSet.has(s.id));
    const hasDisablingSkill =
      activeSkillsList.length > 0 && activeSkillsList.every((s) => s.disableTools === true);
    const clarificationCue = detectProactiveClarificationCue(lastUserText, {
      hasAttachedMentions: Boolean(request.attachedMentions && request.attachedMentions.length > 0),
      hasDisablingSkill,
      hasExplicitSkill: activeSkillsList.length > 0,
      hasExplicitMcpServer: requestedMcpServers.length > 0 || preferredToolNameSet.size > 0,
    });
    if (clarificationCue) {
      dynamicLines.push("", buildProactiveClarificationPromptHint(clarificationCue));
    }

    if (evidenceContext && evidenceContext.sources.length > 0) {
      dynamicLines.push(
        buildCitationGroundingPrompt(evidenceContext.sources, {
          crossPaper: evidenceContext.crossPaper,
          scopeLabel: evidenceContext.scopeLabel,
        }),
      );
    }

    // Place a concise, high-salience inline citation contract at the VERY END of dynamic context
    // (highest-attention recency position) whenever any paper context is present in this turn,
    // except on pure translation/polishing/no-tool/organization skill turns where inline `[1]` badges pollute output.
    const NON_CITATION_SKILL_IDS = new Set([
      "builtin-translate",
      "builtin-polish",
      "builtin-quick",
      "builtin-auto-tag",
      "builtin-sort-collections",
      "builtin-tidy-up",
    ]);
    const suppressClosingCitations =
      activeSkillsList.length > 0 &&
      activeSkillsList.every((s) => NON_CITATION_SKILL_IDS.has(s.id));
    const hasPaperContextForCitations = Boolean(
      !suppressClosingCitations &&
        (nativePdfPaper ||
          (request.scope === "paper" && request.includeActivePaper && context.itemKey) ||
          (evidenceContext && evidenceContext.sources.length > 0) ||
          (request.attachedMentions && request.attachedMentions.length > 0)),
    );
    if (hasPaperContextForCitations) {
      const closingPaperAnchor: DefaultActivePaperAnchor | undefined =
        nativePdfPaper ??
        (request.includeActivePaper && context.itemKey
          ? {
              itemKey: context.itemKey,
              attachmentKey: context.attachmentKey ?? undefined,
              paperTitle: context.title ?? undefined,
              authorYear:
                context.authorsSummary && context.year
                  ? `${context.authorsSummary} ${context.year}`
                  : (context.authorsSummary ?? undefined),
            }
          : undefined);
      dynamicLines.push(
        buildInlineCitationClosingPrompt({
          activePaper: closingPaperAnchor,
          crossPaper: Boolean(evidenceContext?.crossPaper),
        }),
      );
    }

    return {
      staticText: staticLines.join("\n").trim(),
      dynamicText: dynamicLines.join("\n").trim(),
      collectionCount: collectionTree.length,
    };
  }

  private buildSystemMessageFromSegments(segments: {
    staticText: string;
    dynamicText: string;
  }): LlmChatMessage {
    const parts: LlmChatMessage["parts"] = [];
    if (segments.staticText) {
      parts.push({ type: "text", text: segments.staticText, cacheControl: true });
    }
    if (segments.dynamicText) {
      parts.push({ type: "text", text: segments.dynamicText });
    }
    return { role: "system", parts };
  }

  private async handleSendChat(replyWin: Window, request: ChatStreamRequest): Promise<void> {
    const turnStartedAt = Date.now();
    const summaries = providerStore.listSummaries();
    const routing = providerStore.getTaskRouting();
    const modelsByProvider = this.getModelsByProviderRecord();
    const activeContext = detectReadingContext(this.win);

    const lastUserPromptText = (
      [...request.messages].reverse().find((m) => m.role === "user")?.parts ?? []
    )
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ")
      .trim();

    const roughHistoryTokens = request.messages.reduce(
      (sum, m) =>
        sum +
        m.parts.reduce((ps, p) => {
          if (p.type === "text") return ps + estimateTokens(p.text);
          if (p.type === "image") return ps + 850;
          return ps + 250;
        }, 12),
      0,
    );
    const roughEstimatedContextTokens =
      roughHistoryTokens +
      (request.includeActivePaper !== false && activeContext.estimatedPaperTokens
        ? activeContext.estimatedPaperTokens
        : 0) +
      (request.attachedMentions?.length ?? 0) * 1800;

    const routeDecision = selectAutoRouteForChatTurn({
      profiles: summaries,
      modelsByProvider,
      selectedProviderId: request.providerId,
      routing,
      autoTaskRouting: this.getAutoTaskRouting(),
      messages: request.messages,
      userPromptText: lastUserPromptText,
      activeSkillIds: request.activeSkillIds,
      hasExplicitMcpOrToolRequest: Boolean(
        (request.preferredMcpServerIds && request.preferredMcpServerIds.length > 0) ||
          (request.preferredToolNames && request.preferredToolNames.length > 0),
      ),
      attachedMentionsCount: request.attachedMentions?.length ?? 0,
      estimatedContextTokens: roughEstimatedContextTokens,
      scope: request.scope,
    });

    const baseProfile = routeDecision.profile
      ? providerStore.getProfile(routeDecision.profile.id)
      : providerStore.getProfile(request.providerId);
    const profile =
      baseProfile && routeDecision.profile
        ? materializeProfileWithModel(baseProfile, routeDecision.profile.model)
        : baseProfile;

    const baseImageGenProfile = routeDecision.imageGenTarget
      ? providerStore.getProfile(routeDecision.imageGenTarget.id)
      : null;
    const imageGenProfile =
      baseImageGenProfile && routeDecision.imageGenTarget
        ? materializeProfileWithModel(baseImageGenProfile, routeDecision.imageGenTarget.model)
        : null;

    if (!profile) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:streamError",
        requestId: request.requestId,
        code: "bad_request",
        error: t(this.getResolvedUiLocale(), "host.noActiveProviderError"),
      });
      return;
    }

    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const caps = resolveModelCapabilities(
      profile.category,
      apiStyle,
      profile.model,
      profile.reasoningEffortsOverride,
      profile.baseUrl,
      profile.capabilitiesOverride,
      lookupModelContextWindow(profile.modelContextWindows, profile.model),
    );
    const effectiveReasoningEffort =
      request.reasoningEffort && caps.reasoningEfforts.includes(request.reasoningEffort)
        ? request.reasoningEffort
        : caps.reasoningEfforts.length > 0
          ? caps.defaultReasoningEffort
          : undefined;
    if (caps.isEmbeddingModel) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:streamError",
        requestId: request.requestId,
        code: "bad_request",
        error: `"${profile.name}" (${profile.model}) is an embedding model and cannot be used for chat. Select a chat model in the composer bar.`,
      });
      return;
    }

    // FR-14.2 & NFR-8: Enforce Local-Only Privacy Guardrail BEFORE any PDF upload or network call.
    // Also inspect any Zotero items referenced by active skills' safe template variables
    // (`{{selected_items_json}}`, `{{note_selection}}`, `{{note_before_cursor}}`, etc.).
    const privacyStartedAt = Date.now();
    let skillExtraPrivacyTargets: Array<{ itemKey: string; libraryID?: number }> = [];
    let preSmartFallback: SmartContextFallbackResult | null = null;
    let directClipboardProvenance: import("../core/types").ContextSourceProvenance | null = null;
    try {
      const allEnabledSkills = (await skillsManager.listSkills()).filter((s) => s.enabled);
      const lastTurnUserMsg = [...request.messages].reverse().find((m) => m.role === "user");
      const lastTurnUserRaw = (lastTurnUserMsg?.parts ?? [])
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join(" ");
      const preExplicit = extractExplicitSlashInvocations(lastTurnUserRaw, allEnabledSkills, [], []);
      const preSkillIds = new Set<string>([
        ...(request.activeSkillIds ?? []),
        ...preExplicit.matchedSkillIds,
      ]);
      if (preSkillIds.size > 0) {
        const preSkills = allEnabledSkills.filter((s) => preSkillIds.has(s.id));
        skillExtraPrivacyTargets = previewSkillPrivacyItemTargets(
          this.win,
          preSkills,
          activeContext,
        );

        // FR-49.3: Deterministic Smart Context Fallback Cascade for utility skills invoked
        // without explicit typed text or explicit quote/clipboard/media/file attachments.
        const fallbackPolicy = getSmartFallbackPolicyForSkills(preSkills);
        const hasClipboardMention = (request.attachedMentions ?? []).some(
          (m) => m.kind === "clipboard",
        );
        if (fallbackPolicy.enabled) {
          const cleanedInput = cleanUserInputForTemplate(lastTurnUserRaw, preSkills);
          const hasExplicitAttachments =
            request.attachedQuotes.length > 0 ||
            hasClipboardMention ||
            (request.attachedFiles?.length ?? 0) > 0 ||
            (lastTurnUserMsg?.parts ?? []).some((p) => p.type === "image");

          if (!cleanedInput && !hasExplicitAttachments) {
            const noteRes = collectActiveNoteEditorContext(this.win);
            const livePdfSel =
              activeContext.selectedText?.trim() || readLivePdfReaderSelection(this.win);
            const selectedAnns =
              activeContext.selectedAnnotations && activeContext.selectedAnnotations.length > 0
                ? activeContext.selectedAnnotations
                : getReaderSelectedAnnotations(this.win);
            const lastReply = extractLastAssistantReplyText(request.messages);
            const clipRes = fallbackPolicy.allowClipboard
              ? readOsClipboardTextOnly(this.win)
              : null;

            preSmartFallback = resolveSmartContextFallback({
              cleanedUserInput: cleanedInput,
              hasExplicitAttachments: false,
              noteSelection: noteRes.noteSelection,
              pdfSelection: livePdfSel,
              pdfSelectionPageNumber: activeContext.currentPage,
              selectedAnnotations: selectedAnns,
              lastReply,
              clipboardText: clipRes?.text,
              clipboardSecretsRedacted: clipRes?.secretsRedacted,
              allowClipboard: fallbackPolicy.allowClipboard,
            });

            // Fail-closed Privacy Guardrail target binding for resolved fallback source
            if (preSmartFallback.source === "note_selection" && noteRes.target?.itemKey) {
              skillExtraPrivacyTargets.push(noteRes.target);
            } else if (
              preSmartFallback.source === "pdf_selection" ||
              preSmartFallback.source === "selected_annotations"
            ) {
              const targetKey = activeContext.itemKey || activeContext.attachmentKey;
              if (targetKey) {
                skillExtraPrivacyTargets.push({
                  itemKey: targetKey,
                  libraryID: activeContext.libraryID,
                });
              }
            }
          }
        } else if (
          !hasClipboardMention &&
          preSkills.some((s) => /\{\{\s*clipboard(?:\s*\|[^}]*)?\}\}/i.test(s.instructions))
        ) {
          // Skills explicitly embedding `{{clipboard}}` (e.g. `/ask-clipboard`) read OS clipboard
          // directly without being overridden by prior assistant replies, and still show provenance.
          const clipRes = readOsClipboardTextOnly(this.win);
          if (clipRes.text) {
            directClipboardProvenance = {
              source: "clipboard",
              ...(clipRes.secretsRedacted ? { secretsRedacted: true } : {}),
              preview: clipRes.previewText,
            };
          }
        }
      }
    } catch {
      // Non-fatal pre-scan; core active paper / mention / quote privacy checks still run strictly
    }
    const privacyCheck = await evaluateChatPrivacyForProvider({
      profile,
      scope: request.scope,
      includeActivePaper: request.includeActivePaper,
      activeContextSource: activeContext.source,
      activeItemKey: activeContext.itemKey,
      activeAttachmentKey: activeContext.attachmentKey,
      activeCollectionKey: activeContext.collectionKey,
      attachedMentions: request.attachedMentions,
      attachedQuotes: request.attachedQuotes,
      extraItemKeyTargets:
        skillExtraPrivacyTargets.length > 0 ? skillExtraPrivacyTargets : undefined,
      libraryID: activeContext.libraryID,
    });
    const privacyMs = Date.now() - privacyStartedAt;
    if (!privacyCheck.decision.allowed) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:privacyBlocked",
        blocked: {
          operation: "chat",
          requestId: request.requestId,
          providerId: profile.id,
          providerName: profile.name,
          reason: privacyCheck.decision.reason ?? "protected_item",
          matches: privacyCheck.decision.matches,
          localProviders: privacyCheck.localProviders,
        },
      });
      return;
    }

    // Emit explicit Smart Context Fallback provenance badge only AFTER Privacy Guardrails pass (`FR-49.3`)
    const turnProvenance =
      (preSmartFallback?.usedFallback ? preSmartFallback.provenance : null) ??
      directClipboardProvenance;
    if (turnProvenance && request.userNodeId && request.sessionId && request.storeKey) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:turnContextSource",
        requestId: request.requestId,
        storeKey: request.storeKey,
        sessionId: request.sessionId,
        userNodeId: request.userNodeId,
        contextSource: turnProvenance,
        clipboardRedacted: turnProvenance.secretsRedacted,
      });
    }

    const apiKey = providerStore.resolveApiKey(profile.id);
    if (profile.apiKeyRequired !== false && !apiKey) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:streamError",
        requestId: request.requestId,
        code: "auth",
        error: t(this.getResolvedUiLocale(), "host.noApiKeyError", { name: profile.name }),
      });
      return;
    }

    const controller = new this.win.AbortController();
    this.activeRequests.set(request.requestId, controller);

    // Direct Image Generation turn (dedicated image-only model selected or active model lacks tool calling)
    if (routeDecision.reason === "image-generation-direct") {
      const directStreamRun: ActiveStreamState | null =
        request.sessionId && request.assistantNodeId
          ? {
              requestId: request.requestId,
              storeKey: request.storeKey ?? activeContext.itemKey ?? WORKSPACE_STORE_KEY,
              sessionId: request.sessionId,
              assistantNodeId: request.assistantNodeId,
              scope: request.scope,
              libraryID: activeContext.libraryID,
              model: profile.model,
              text: "",
              reasoning: "",
              isReasoningActive: false,
              accumulatedReasoningMs: 0,
              activeReasoningSegmentStartAt: null,
              toolActivities: [],
              proposals: [],
              clarifications: [],
              ephemeralImages: [],
              ephemeralAudios: [],
            }
          : null;
      if (directStreamRun) {
        this.activeStreams.set(request.requestId, directStreamRun);
      }
      try {
        const genAct = {
          id: `direct-img-${request.requestId}`,
          name: "generate_image",
          status: "running" as const,
          summary: `${profile.name} · ${profile.model}`,
        };
        if (directStreamRun) {
          directStreamRun.toolActivities = upsertToolActivity(
            directStreamRun.toolActivities,
            genAct,
          );
        }
        this.broadcastStreamMessage(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:streamDelta",
          requestId: request.requestId,
          toolActivity: genAct,
        });

        const priorContextLines: string[] = [];
        if (request.messages.length > 1) {
          for (const msg of request.messages.slice(-5, -1)) {
            const msgText = msg.parts
              .filter((p): p is { type: "text"; text: string } => p.type === "text")
              .map((p) => p.text.trim())
              .filter(Boolean)
              .join(" ")
              .slice(0, 320);
            if (msgText) {
              priorContextLines.push(`${msg.role === "user" ? "User" : "Assistant"}: ${msgText}`);
            }
          }
        }
        const imagePrompt =
          priorContextLines.length > 0 && lastUserPromptText
            ? `Recent conversation context:\n${priorContextLines.join("\n")}\n\nImage request:\n${lastUserPromptText}`
            : lastUserPromptText || "Scientific illustration";

        const imgRes = await generateImageWithProvider({
          profile,
          apiKey,
          prompt: imagePrompt,
          signal: controller.signal,
          fetchImpl: this.getNonStreamingFetch(),
          runtime: this.getProviderRuntime(),
        });

        const doneAct = { ...genAct, status: "done" as const };
        if (directStreamRun) {
          directStreamRun.toolActivities = upsertToolActivity(
            directStreamRun.toolActivities,
            doneAct,
          );
        }
        this.broadcastStreamMessage(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:streamDelta",
          requestId: request.requestId,
          toolActivity: doneAct,
        });

        for (const rawImg of imgRes.images) {
          const img = {
            ...rawImg,
            assetId: rawImg.assetId || `img-${createUuid().slice(0, 12)}`,
            provider: rawImg.provider ?? profile.name,
            model: rawImg.model ?? profile.model,
          };
          if (directStreamRun) {
            directStreamRun.ephemeralImages.push(img);
          }
          this.broadcastStreamMessage(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:streamDelta",
            requestId: request.requestId,
            image: img,
          });
        }

        const modelLine = `*Generated with \`${profile.model}\` (${profile.name})*`;
        const trimmedCompanionText = imgRes.text?.trim() ?? "";
        const finalText = trimmedCompanionText
          ? trimmedCompanionText.includes(profile.model)
            ? trimmedCompanionText
            : `${trimmedCompanionText}\n\n${modelLine}`
          : imgRes.revisedPrompt
            ? `${modelLine} — ${imgRes.revisedPrompt}`
            : `${modelLine}.`;
        if (directStreamRun) {
          directStreamRun.text = finalText;
        }
        this.broadcastStreamMessage(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:streamDelta",
          requestId: request.requestId,
          textDelta: finalText,
        });
        this.activeStreams.delete(request.requestId);
        this.broadcastStreamMessage(
          replyWin,
          {
            channel: BRIDGE_CHANNEL,
            type: "host:streamDone",
            requestId: request.requestId,
            model: profile.model,
            aborted: false,
            finalText,
            hostPersisted: Boolean(directStreamRun),
          },
          directStreamRun?.storeKey,
        );
        if (directStreamRun) {
          this.queueBackgroundStreamSave(directStreamRun.storeKey, async () => {
            const storageMode = this.getStorageMode();
            const loaded = await chatStoreManager.loadStore(
              directStreamRun.storeKey,
              directStreamRun.scope,
              storageMode,
              directStreamRun.libraryID,
              { hydrateMedia: "none" },
            );
            const updated = applyCompletedStreamToStore(loaded.store, directStreamRun, {
              finalText,
              model: profile.model,
              aborted: false,
            });
            if (updated) {
              const materialized = materializeEphemeralMediaOnStore(updated);
              chatStoreManager.scheduleSave(
                materialized.store,
                storageMode,
                materialized.pendingMedia,
                true,
                undefined,
                directStreamRun.libraryID,
              );
            }
          });
        }
      } catch (err) {
        this.activeStreams.delete(request.requestId);
        const code = err instanceof ProviderRequestError ? err.code : "unknown";
        const action = err instanceof ProviderRequestError ? err.action : undefined;
        const message = redactSecrets(err instanceof Error ? err.message : String(err));
        this.broadcastStreamMessage(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:streamError",
          requestId: request.requestId,
          code,
          action,
          error: message,
        });
      } finally {
        this.activeRequests.delete(request.requestId);
      }
      return;
    }

    const lastUserMsg = [...request.messages].reverse().find((m) => m.role === "user");
    const userQueryText = (lastUserMsg?.parts ?? [])
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ")
      .trim();

    const runtime = this.getProviderRuntime();

    // Register active stream immediately so tab switches and live phase indicators stay accurate
    // throughout pre-flight (PDF prep, MCP discovery, context assembly) as well as model streaming.
    // Never start the reasoning timer before the model actually enters a reasoning segment.
    const streamRun: ActiveStreamState | null =
      request.sessionId && request.assistantNodeId
        ? {
            requestId: request.requestId,
            storeKey: request.storeKey ?? activeContext.itemKey ?? WORKSPACE_STORE_KEY,
            sessionId: request.sessionId,
            assistantNodeId: request.assistantNodeId,
            scope: request.scope,
            libraryID: activeContext.libraryID,
            model: profile.model,
            reasoningEffort: effectiveReasoningEffort,
            statusPhase: "preparing_context",
            text: "",
            reasoning: "",
            isReasoningActive: false,
            accumulatedReasoningMs: 0,
            activeReasoningSegmentStartAt: null,
            toolActivities: [],
            proposals: [],
            clarifications: [],
            ephemeralImages: [],
            ephemeralAudios: [],
            ephemeralFiles: [],
          }
        : null;
    if (streamRun) {
      this.activeStreams.set(request.requestId, streamRun);
    }

    let lastStreamPhase: StreamStatusPhase | null = null;
    const setStreamPhase = (phase: StreamStatusPhase | null) => {
      if (phase === lastStreamPhase) return;
      lastStreamPhase = phase;
      if (streamRun) {
        streamRun.statusPhase = phase;
      }
      this.broadcastStreamMessage(
        replyWin,
        {
          channel: BRIDGE_CHANNEL,
          type: "host:streamDelta",
          requestId: request.requestId,
          statusPhase: phase,
        },
        streamRun?.storeKey,
      );
    };

    const markStreamReasoningStart = () => {
      setStreamPhase(null);
      if (!streamRun) return;
      streamRun.isReasoningActive = true;
      if (streamRun.activeReasoningSegmentStartAt === null) {
        streamRun.activeReasoningSegmentStartAt = Date.now();
      }
    };
    const markStreamReasoningEnd = () => {
      if (!streamRun) return;
      if (streamRun.activeReasoningSegmentStartAt !== null) {
        streamRun.accumulatedReasoningMs += Math.max(
          0,
          Date.now() - streamRun.activeReasoningSegmentStartAt,
        );
        streamRun.activeReasoningSegmentStartAt = null;
      }
      streamRun.isReasoningActive = false;
    };

    try {
      providerFileCacheManager.init();
      setStreamPhase("preparing_context");

      // 1. Run independent pre-flight work concurrently:
      //    (a) Active raw PDF disk read + provider Files API upload (bounded timeout + negative cache)
      //    (b) Skills list load + on-demand external MCP tool discovery (parallel across servers)
      const pdfUploadStrategy = caps.supportsNativePdf ? (caps.pdfUploadStrategy ?? "none") : "none";

      const prepareActivePdfPromise = (async (): Promise<{
        rawPdfData: RawPdfAttachmentData | null;
        preparedNativePdf: PreparedProviderPdf | null;
        nativePdfCacheKey: string | null;
        nativePdfPaper: DefaultActivePaperAnchor | undefined;
        pdfReadMs: number;
        pdfPrepMs: number;
        pdfPrepDetail: string;
      }> => {
        if (
          request.scope !== "paper" ||
          !request.includeActivePaper ||
          !activeContext.itemKey ||
          pdfUploadStrategy === "none"
        ) {
          return {
            rawPdfData: null,
            preparedNativePdf: null,
            nativePdfCacheKey: null,
            nativePdfPaper: undefined,
            pdfReadMs: 0,
            pdfPrepMs: 0,
            pdfPrepDetail: "none",
          };
        }
        const readStartedAt = Date.now();
        const readData = await readPdfAttachmentBytes(
          activeContext.itemKey,
          activeContext.libraryID,
        );
        const readMs = Date.now() - readStartedAt;
        if (!readData) {
          return {
            rawPdfData: null,
            preparedNativePdf: null,
            nativePdfCacheKey: null,
            nativePdfPaper: undefined,
            pdfReadMs: readMs,
            pdfPrepMs: 0,
            pdfPrepDetail: "none",
          };
        }

        const prepStartedAt = Date.now();
        const uploaded = await prepareProviderPdfDocument({
          profile,
          apiKey,
          strategy: pdfUploadStrategy,
          attachmentKey: readData.attachment.key,
          filename: readData.filename,
          title: readData.title,
          bytes: readData.bytes,
          mtimeMs: readData.mtimeMs,
          pageCount: activeContext.totalPages,
          fetchImpl: runtime.fetch,
          signal: controller.signal,
          abortControllerCtor: runtime.AbortController,
          onFilesApiAttemptStart: () => setStreamPhase("uploading_pdf"),
        });
        const prepMs = Date.now() - prepStartedAt;
        if (uploaded) {
          const detail = `${uploaded.prepared.method}${uploaded.cacheHit ? ":hit" : ":miss"}${
            uploaded.filesApiFallbackReason ? `(${uploaded.filesApiFallbackReason})` : ""
          }`;
          const anchor: DefaultActivePaperAnchor = {
            itemKey: readData.paper.key,
            attachmentKey: readData.attachment.key,
            paperTitle: readData.title,
            authorYear:
              activeContext.authorsSummary && activeContext.year
                ? `${activeContext.authorsSummary} ${activeContext.year}`
                : (activeContext.authorsSummary ?? undefined),
          };
          logger.debug(
            `Attached raw PDF natively via ${uploaded.prepared.method} (${readData.filename}, ${Math.round(readData.bytes.byteLength / 1024)} KB, read=${readMs}ms, prep=${prepMs}ms, cacheHit=${Boolean(uploaded.cacheHit)}${uploaded.filesApiFallbackReason ? `, fallback=${uploaded.filesApiFallbackReason}` : ""}) — skipped local text pre-processing.`,
          );
          return {
            rawPdfData: readData,
            preparedNativePdf: uploaded.prepared,
            nativePdfCacheKey: uploaded.cacheKey,
            nativePdfPaper: anchor,
            pdfReadMs: readMs,
            pdfPrepMs: prepMs,
            pdfPrepDetail: detail,
          };
        }
        return {
          rawPdfData: readData,
          preparedNativePdf: null,
          nativePdfCacheKey: null,
          nativePdfPaper: undefined,
          pdfReadMs: readMs,
          pdfPrepMs: prepMs,
          pdfPrepDetail: "skipped",
        };
      })();

      const skillsAndMcpPromise = (async () => {
        const enabledSkillsForTurn = (await skillsManager.listSkills()).filter((s) => s.enabled);
        const lastTurnUserText = (
          [...request.messages].reverse().find((m) => m.role === "user")?.parts ?? []
        )
          .filter((p): p is { type: "text"; text: string } => p.type === "text")
          .map((p) => p.text)
          .join(" ");
        const initialMcpServers = mcpClientManager.listServers();
        const initialMcpTriggers = buildMcpSlashCommandCandidates(
          initialMcpServers,
          new Set(enabledSkillsForTurn.map((s) => s.trigger.toLowerCase())),
        )
          .filter((c) => c.serverId && !c.toolName)
          .map((c) => ({ serverId: c.serverId!, trigger: c.trigger }));
        const initialExplicitSlash = extractExplicitSlashInvocations(
          lastTurnUserText,
          enabledSkillsForTurn,
          mcpClientManager.getEnabledToolDefinitions().map((t) => t.name),
          initialMcpTriggers,
        );
        const requestedMcpServerIds = new Set<string>([
          ...(request.preferredMcpServerIds ?? []),
          ...initialExplicitSlash.matchedMcpServerIds,
        ]);
        const serversToDiscover = Array.from(requestedMcpServerIds)
          .map((id) => initialMcpServers.find((s) => s.id === id && s.enabled))
          .filter(
            (srv): srv is NonNullable<typeof srv> => Boolean(srv && srv.tools.length === 0),
          );
        let discoverMs = 0;
        if (serversToDiscover.length > 0) {
          setStreamPhase("discovering_mcp");
          const mcpStartedAt = Date.now();
          const discoveryResults = await Promise.all(
            serversToDiscover.map(async (srv) => {
              try {
                const res = await mcpClientManager.testAndDiscoverServer(srv.id);
                return Boolean(res.ok && res.toolCount > 0);
              } catch (err) {
                logger.error(err, `Auto-discovery failed for invoked MCP server "${srv.name}"`);
                return false;
              }
            }),
          );
          discoverMs = Date.now() - mcpStartedAt;
          if (discoveryResults.some(Boolean)) {
            void this.broadcastEcosystemState().catch(() => {});
          }
        }
        return {
          enabledSkillsForTurn,
          initialExplicitSlash,
          requestedMcpServerIds,
          mcpDiscoverMs: discoverMs,
        };
      })();

      const [
        pdfPrepResult,
        { enabledSkillsForTurn, initialExplicitSlash, requestedMcpServerIds, mcpDiscoverMs },
      ] = await Promise.all([prepareActivePdfPromise, skillsAndMcpPromise]);
      const rawPdfData: RawPdfAttachmentData | null = pdfPrepResult.rawPdfData;
      let preparedNativePdf: PreparedProviderPdf | null = pdfPrepResult.preparedNativePdf;
      const nativePdfCacheKey: string | null = pdfPrepResult.nativePdfCacheKey;
      let nativePdfPaper: DefaultActivePaperAnchor | undefined = pdfPrepResult.nativePdfPaper;
      const { pdfReadMs, pdfPrepMs, pdfPrepDetail } = pdfPrepResult;

      // Enforce effective context budget (defaults to model's full supported context window)
      const configuredMaxTokens = Math.max(
        4_000,
        resolveEffectiveContextTokens(profile.maxContextTokens, caps.contextWindow),
      );
      const allowOpaqueCompaction = profile.category === "openai" && apiStyle === "openai";

      // Cross-model history continuity: if Auto Task Routing switched away from OpenAI while
      // `request.messages` starts with an OpenAI-only encrypted compaction block, transparently
      // rebuild full non-destructive history from the persisted store for the new target model.
      let sourceHistoryMessages: LlmChatMessage[] = [...request.messages];
      if (request.isolated === true && sourceHistoryMessages.length > 1) {
        const lastUserOnly = [...sourceHistoryMessages]
          .reverse()
          .find((m) => m.role === "user");
        if (lastUserOnly) {
          sourceHistoryMessages = [lastUserOnly];
        }
      }
      if (
        request.isolated !== true &&
        !allowOpaqueCompaction &&
        sourceHistoryMessages.some((m) => m.parts.some((p) => p.type === "compaction")) &&
        request.storeKey &&
        request.sessionId &&
        request.assistantNodeId
      ) {
        try {
          const loaded = await chatStoreManager.loadStore(
            request.storeKey,
            request.scope,
            this.getStorageMode(),
            activeContext.libraryID,
          );
          const sess = loaded.store.sessions[request.sessionId];
          const assistantNode = sess?.nodes[request.assistantNodeId];
          const userParentId = assistantNode?.parentId ?? sess?.activeLeafId ?? null;
          if (sess && userParentId) {
            const rebuiltPath = getPathToNode(sess, userParentId);
            const hostMediaResolver = (assetId: string) => {
              const url = loaded.mediaDataUrls[assetId];
              if (!url) return null;
              const match = url.match(/^data:([^;]+);base64,(.+)$/);
              return match?.[1] && match[2] ? { mimeType: match[1], dataBase64: match[2] } : null;
            };
            const rebuilt = buildLlmHistoryFromPath(rebuiltPath, hostMediaResolver, {
              allowOpaqueCompaction: false,
            });
            if (rebuilt.length > 0) {
              sourceHistoryMessages = rebuilt;
            }
          }
        } catch (err) {
          logger.debug(`Cross-provider compaction history rebuild fallback: ${String(err)}`);
        }
      }

      const externalCharBudget = Math.min(200_000, Math.max(24_000, configuredMaxTokens * 2));
      let usedExternalChars = 0;

      const convertExternalPdfToMarkdownSection = async (
        filename: string,
        dataBase64: string,
        cacheKey: string,
      ): Promise<string | null> => {
        try {
          let cached = this.pdfMarkdownCache.get(cacheKey);
          if (!cached) {
            const pdfBytes = decodeBase64ToUint8Array(dataBase64);
            const converted = await convertPdfBytesToMarkdownPages(pdfBytes);
            const mdText = converted.pages.length
              ? converted.pages
                  .map((p) => `#### Page ${p.pageNumber}\n${p.text}`)
                  .join("\n\n")
              : converted.fullMarkdown.trim();
            cached = {
              totalPages: converted.totalPages || converted.pages.length,
              markdown: mdText,
            };
            if (this.pdfMarkdownCache.size > 32) {
              const oldestKey = this.pdfMarkdownCache.keys().next().value;
              if (oldestKey) this.pdfMarkdownCache.delete(oldestKey);
            }
            this.pdfMarkdownCache.set(cacheKey, cached);
          }
          if (!cached.markdown || usedExternalChars >= externalCharBudget) {
            return null;
          }
          const remaining = externalCharBudget - usedExternalChars;
          const clipped =
            cached.markdown.length > remaining
              ? `${cached.markdown.slice(0, remaining)}\n...[truncated due to context budget]`
              : cached.markdown;
          usedExternalChars += clipped.length;
          return `### External PDF: ${filename} (${cached.totalPages || "?"} pages)\n${clipped}`;
        } catch (err) {
          logger.error(err, `Failed converting external PDF "${filename}" to Markdown`);
          return null;
        }
      };

      const historyPdfCacheKeys = new Set<string>();
      const externalPdfCacheKeys = new Set<string>();

      // Normalize EVERY historical or current external `pdf_document` embedded in conversation
      // history concurrently so switching between ANY models (Claude <-> OpenAI <-> Gemini <-> DeepSeek/Ollama)
      // preserves full access to previously uploaded PDFs without serial upload stalls!
      const normalizeHistoryPdfDocuments = async (
        messages: LlmChatMessage[],
        useNativePdf: boolean,
        forceReupload = false,
      ): Promise<LlmChatMessage[]> => {
        return Promise.all(
          messages.map(async (msg) => {
            if (!msg.parts.some((p) => p.type === "pdf_document" && p.dataBase64)) {
              return msg;
            }
            const nextParts = await Promise.all(
              msg.parts.map(async (part): Promise<LlmChatMessage["parts"][number]> => {
                if (part.type !== "pdf_document" || !part.dataBase64) {
                  return part;
                }
                const pdfHashKey = `${part.filename}:${part.dataBase64.length}:${part.dataBase64.slice(0, 24)}:${part.dataBase64.slice(-24)}`;
                if (useNativePdf && pdfUploadStrategy !== "none") {
                  try {
                    const pdfBytes = decodeBase64ToUint8Array(part.dataBase64);
                    const uploaded = await prepareProviderPdfDocument({
                      profile,
                      apiKey,
                      strategy: pdfUploadStrategy,
                      attachmentKey: `hist-pdf-${pdfHashKey}`,
                      filename: part.filename,
                      title: part.title || part.filename,
                      bytes: pdfBytes,
                      fetchImpl: runtime.fetch,
                      signal: controller.signal,
                      abortControllerCtor: runtime.AbortController,
                      onFilesApiAttemptStart: () => setStreamPhase("uploading_pdf"),
                      forceReupload,
                    });
                    if (uploaded) {
                      if (uploaded.prepared.fileId || uploaded.prepared.fileUri) {
                        historyPdfCacheKeys.add(uploaded.cacheKey);
                      }
                      return {
                        type: "pdf_document",
                        filename: uploaded.prepared.filename,
                        title: uploaded.prepared.title,
                        fileId: uploaded.prepared.fileId,
                        fileUri: uploaded.prepared.fileUri,
                        dataBase64: uploaded.prepared.dataBase64,
                        cacheControl: false,
                      };
                    }
                  } catch (err) {
                    logger.debug(
                      `Historical PDF native prepare fallback for "${part.filename}": ${String(err)}`,
                    );
                  }
                }
                const mdSection = await convertExternalPdfToMarkdownSection(
                  part.filename,
                  part.dataBase64,
                  pdfHashKey,
                );
                return {
                  type: "text",
                  text: mdSection || `[Attached PDF: ${part.filename}]`,
                };
              }),
            );
            return { ...msg, parts: nextParts };
          }),
        );
      };

      // Track external files already persisted & embedded in `sourceHistoryMessages` via `file_ref`
      // so the current turn never duplicates them.
      const embeddedHistoryPdfNames = new Set<string>();
      const embeddedHistoryTextNames = new Set<string>();
      for (const msg of sourceHistoryMessages) {
        if (msg.role !== "user") continue;
        for (const part of msg.parts) {
          if (part.type === "pdf_document" && part.filename) {
            embeddedHistoryPdfNames.add(part.filename);
          } else if (part.type === "text" && part.text.startsWith("[Attached file: ")) {
            const m = part.text.match(/^\[Attached file: ([^\n]+?) \(/);
            if (m?.[1]) embeddedHistoryTextNames.add(m[1]);
          }
        }
      }

      // Prepare any remaining external files passed via `request.attachedFiles` (not already in `file_ref`)
      const externalNativePdfs: PreparedProviderPdf[] = [];
      const externalFilePromptSections: string[] = [];

      const attachedPdfFiles = (request.attachedFiles ?? []).filter(
        (f) => f.kind === "pdf" && Boolean(f.dataBase64) && !embeddedHistoryPdfNames.has(f.name),
      );
      if (attachedPdfFiles.length > 0) {
        const preparedExternalPdfs = await Promise.all(
          attachedPdfFiles.map(async (extFile) => {
            try {
              const pdfBytes = decodeBase64ToUint8Array(extFile.dataBase64!);
              if (pdfUploadStrategy !== "none") {
                const uploaded = await prepareProviderPdfDocument({
                  profile,
                  apiKey,
                  strategy: pdfUploadStrategy,
                  attachmentKey: `ext-${extFile.id}`,
                  filename: extFile.name,
                  title: extFile.name,
                  bytes: pdfBytes,
                  fetchImpl: runtime.fetch,
                  signal: controller.signal,
                  abortControllerCtor: runtime.AbortController,
                  onFilesApiAttemptStart: () => setStreamPhase("uploading_pdf"),
                });
                if (uploaded) {
                  if (uploaded.prepared.fileId || uploaded.prepared.fileUri) {
                    externalPdfCacheKeys.add(uploaded.cacheKey);
                  }
                  return { nativePdf: uploaded.prepared };
                }
              }
              const mdSection = await convertExternalPdfToMarkdownSection(
                extFile.name,
                extFile.dataBase64!,
                `ext-${extFile.id}:${extFile.dataBase64!.length}`,
              );
              return { mdSection };
            } catch (err) {
              logger.error(err, `Failed preparing external PDF "${extFile.name}"`);
              return {};
            }
          }),
        );
        for (const entry of preparedExternalPdfs) {
          if (entry.nativePdf) externalNativePdfs.push(entry.nativePdf);
          else if (entry.mdSection) externalFilePromptSections.push(entry.mdSection);
        }
      }

      for (const extFile of request.attachedFiles ?? []) {
        if (extFile.kind === "text" && typeof extFile.textContent === "string") {
          if (embeddedHistoryTextNames.has(extFile.name)) {
            continue;
          }
          const content = extFile.textContent.trim();
          if (content && usedExternalChars < externalCharBudget) {
            const remaining = externalCharBudget - usedExternalChars;
            const clipped =
              content.length > remaining
                ? `${content.slice(0, remaining)}\n...[truncated due to context budget]`
                : content;
            usedExternalChars += clipped.length;
            externalFilePromptSections.push(
              `### External File: ${extFile.name} (${extFile.mimeType})\n\`\`\`\n${clipped}\n\`\`\``,
            );
          }
        } else if (extFile.kind === "binary") {
          if (embeddedHistoryTextNames.has(extFile.name)) {
            continue;
          }
          const kb = Math.max(1, Math.round(extFile.byteSize / 1024));
          externalFilePromptSections.push(
            `### External File: ${extFile.name} (${extFile.mimeType}, ${kb} KB binary attachment stored in chat history)`,
          );
        }
      }

      const hasActivePaperCachedOcr = Boolean(
        request.scope === "paper" &&
          request.includeActivePaper &&
          activeContext.itemKey &&
          (pdfOcrManager.getCachedStatus(activeContext.itemKey)?.cachedPageCount ?? 0) > 0,
      );

      const evidenceStartedAt = Date.now();
      let evidenceBundle = await buildTurnEvidenceCatalog(this.win, {
        scope: request.scope,
        includeActivePaper: request.includeActivePaper,
        skipActivePaperPreprocess: Boolean(preparedNativePdf) && !hasActivePaperCachedOcr,
        maxContextTokens: configuredMaxTokens,
        context: activeContext,
        attachedQuotes: request.attachedQuotes,
        attachedMentions: request.attachedMentions,
        userQuery: userQueryText,
        providerBaseUrl: profile.baseUrl,
        excludeReferencesFromRag: this.getExcludeReferencesFromRag(),
      });
      const evidenceMs = Date.now() - evidenceStartedAt;
      const evidenceCatalog: EvidenceSource[] = [...evidenceBundle.sources];

      const enableNativeTools = this.getEnableProviderNativeTools();
      const enablePromptCaching = this.getEnablePromptCaching();
      const activeNativeTools =
        enableNativeTools && profile.category !== "other" && caps.supportsTools
          ? (caps.nativeServerTools ?? [])
          : [];
      const turnActiveSkillIds = new Set<string>([
        ...(request.activeSkillIds ?? []),
        ...initialExplicitSlash.matchedSkillIds,
      ]);
      const turnActiveSkills = enabledSkillsForTurn.filter((s) => turnActiveSkillIds.has(s.id));
      const isIsolatedTurn =
        request.isolated === true || turnActiveSkills.some((s) => s.isolated === true);
      if (isIsolatedTurn && sourceHistoryMessages.length > 1) {
        const lastUserOnly = [...sourceHistoryMessages]
          .reverse()
          .find((m) => m.role === "user");
        if (lastUserOnly) {
          sourceHistoryMessages = [lastUserOnly];
        }
      }
      const hasExplicitMcpOrToolRequest =
        (request.preferredToolNames?.length ?? 0) > 0 ||
        requestedMcpServerIds.size > 0 ||
        initialExplicitSlash.matchedToolNames.length > 0;
      const suppressToolsForSkills =
        !hasExplicitMcpOrToolRequest &&
        turnActiveSkills.length > 0 &&
        turnActiveSkills.every((s) => s.disableTools === true);
      const effectiveNativeForTurn = suppressToolsForSkills ? false : enableNativeTools;

      // FR-14.1 & FR-14.3: Upload and mount user-uploaded AND prior assistant-generated data files
      // directly into OpenAI Code Interpreter or Claude Code Execution containers.
      // Runs strictly AFTER PrivacyGuard (`evaluateChatPrivacyForProvider`) so confidential papers
      // never leak dataset bytes to cloud providers.
      const sandboxProvider: "openai" | "anthropic" | null =
        effectiveNativeForTurn &&
        profile.category === "openai" &&
        activeNativeTools.includes("code_interpreter")
          ? "openai"
          : effectiveNativeForTurn &&
              apiStyle === "claude" &&
              activeNativeTools.includes("code_execution")
            ? "anthropic"
            : null;
      let preparedSandboxFiles: PreparedSandboxFile[] = [];
      let openAiContainerFileIds: string[] | undefined;

      if (sandboxProvider) {
        const candidateByName = new Map<
          string,
          {
            assetId: string;
            name: string;
            mimeType: string;
            kind: "pdf" | "text" | "binary";
            byteSize: number;
            dataBase64?: string;
            textContent?: string;
            source: "user" | "assistant";
          }
        >();
        for (const f of request.sandboxFiles ?? []) {
          if (!f.name.trim()) continue;
          candidateByName.set(f.name.trim().toLowerCase(), f);
        }
        for (const extFile of request.attachedFiles ?? []) {
          const key = extFile.name.trim().toLowerCase();
          if (!key || candidateByName.has(key)) continue;
          candidateByName.set(key, {
            assetId: extFile.id,
            name: extFile.name,
            mimeType: extFile.mimeType || "application/octet-stream",
            kind: extFile.kind,
            byteSize: extFile.byteSize,
            dataBase64: extFile.dataBase64,
            textContent: extFile.textContent,
            source: "user",
          });
        }

        const rawCandidates = Array.from(candidateByName.values());
        if (rawCandidates.length > 0) {
          const resolvedUploadInputs: Array<{
            assetId: string;
            filename: string;
            mimeType: string;
            bytes: Uint8Array;
            source: "user" | "assistant";
          }> = [];
          const storeKeyForMedia = request.storeKey ?? activeContext.itemKey ?? WORKSPACE_STORE_KEY;

          for (const cand of rawCandidates) {
            let bytes: Uint8Array | null = null;
            if (cand.dataBase64) {
              try {
                bytes = decodeBase64ToUint8Array(cand.dataBase64);
              } catch {
                bytes = null;
              }
            }
            if ((!bytes || bytes.byteLength === 0) && cand.assetId) {
              bytes = await chatStoreManager.readStoredMediaBytes(
                storeKeyForMedia,
                request.scope,
                cand.assetId,
                cand.mimeType,
                cand.name,
                activeContext.libraryID,
              );
            }
            if ((!bytes || bytes.byteLength === 0) && typeof cand.textContent === "string" && cand.textContent.length > 0) {
              bytes = new TextEncoder().encode(cand.textContent);
            }
            if (bytes && bytes.byteLength > 0) {
              resolvedUploadInputs.push({
                assetId: cand.assetId,
                filename: cand.name,
                mimeType: cand.mimeType,
                bytes,
                source: cand.source,
              });
            }
          }

          if (resolvedUploadInputs.length > 0) {
            const sandboxRes = await prepareProviderSandboxFiles({
              profile,
              apiKey,
              provider: sandboxProvider,
              files: resolvedUploadInputs,
              fetchImpl: runtime.fetch,
              signal: controller.signal,
              abortControllerCtor: runtime.AbortController,
              onUploadStart: () => setStreamPhase("uploading_files"),
            });
            preparedSandboxFiles = sandboxRes.mounted;
            if (preparedSandboxFiles.length > 0) {
              const sourceByAssetId = new Map(
                resolvedUploadInputs.map((r) => [r.assetId, r.source]),
              );
              const manifestLines = preparedSandboxFiles.map((f) => {
                const kb =
                  f.byteSize >= 1024 * 1024
                    ? `${(f.byteSize / (1024 * 1024)).toFixed(1)} MB`
                    : f.byteSize >= 1024
                      ? `${Math.max(1, Math.round(f.byteSize / 1024))} KB`
                      : `${f.byteSize} B`;
                const origin =
                  sourceByAssetId.get(f.assetId) === "assistant"
                    ? "previously generated"
                    : "user-uploaded";
                return `- \`${f.filename}\` (${f.mimeType}, ${kb}, ${origin})`;
              });
              if (sandboxProvider === "openai") {
                openAiContainerFileIds = preparedSandboxFiles.map((f) => f.fileId);
                externalFilePromptSections.push(
                  `### Mounted Sandbox Data Files (OpenAI Code Interpreter)\nThe following conversation files are uploaded and mounted directly inside your Code Interpreter container (check \`/mnt/data/\` in Python):\n${manifestLines.join("\n")}\nRead them directly with \`pandas\`, \`openpyxl\`, \`pyarrow\`, \`zipfile\`, etc., rather than asking the user to paste contents.`,
                );
              } else {
                externalFilePromptSections.push(
                  `### Mounted Sandbox Data Files (Claude Code Execution)\nThe following conversation files are uploaded via \`container_upload\` and mounted directly inside your Code Execution sandbox (check \`$INPUT_DIR\` or \`/files\`):\n${manifestLines.join("\n")}\nRead them directly in Python/Bash with \`pandas\`, \`openpyxl\`, \`pyarrow\`, \`zipfile\`, etc., rather than asking the user to paste contents.`,
                );
              }
              logger.debug(
                `Mounted ${preparedSandboxFiles.length} sandbox file(s) for ${sandboxProvider} (${preparedSandboxFiles
                  .map((f) => `${f.filename}${f.cacheHit ? ":hit" : ":miss"}`)
                  .join(", ")})`,
              );
            }
          }
        }
      }

      const sysPromptStartedAt = Date.now();
      let systemSegments = await this.buildSystemPromptSegments(
        request,
        {
          sources: evidenceCatalog,
          crossPaper: evidenceBundle.crossPaper,
          scopeLabel: evidenceBundle.scopeLabel,
        },
        activeNativeTools,
        nativePdfPaper,
        caps.supportsVision,
        externalFilePromptSections,
        {
          context: activeContext,
          enabledSkills: enabledSkillsForTurn,
          providerBaseUrl: profile.baseUrl,
          smartFallback: preSmartFallback,
        },
      );
      const sysPromptMs = Date.now() - sysPromptStartedAt;
      let systemMessage: LlmChatMessage = this.buildSystemMessageFromSegments(systemSegments);

      const estimateMsgTokens = (m: LlmChatMessage): number =>
        m.parts.reduce((acc, p) => {
          if (p.type === "text") return acc + estimateTokens(p.text);
          if (p.type === "image") return acc + 850;
          if (p.type === "pdf_document") return acc + (activeContext.estimatedPaperTokens || 8000);
          return acc + 250;
        }, 12);

      const systemTokens = estimateMsgTokens(systemMessage);
      const histNormStartedAt = Date.now();
      const capabilityAdaptedHistory = adaptMessagesForModelCapabilities(
        await normalizeHistoryPdfDocuments(sourceHistoryMessages, pdfUploadStrategy !== "none"),
        {
          supportsVision: caps.supportsVision,
          allowOpaqueCompaction,
          modelName: profile.model,
        },
      );
      const histNormMs = Date.now() - histNormStartedAt;
      const trimmedHistory = [...capabilityAdaptedHistory];
      let historyTokens = trimmedHistory.reduce((acc, m) => acc + estimateMsgTokens(m), 0);
      while (trimmedHistory.length > 2 && systemTokens + historyTokens > configuredMaxTokens) {
        const firstIsCompaction = Boolean(
          trimmedHistory[0]?.parts.some(
            (p) =>
              p.type === "compaction" ||
              (p.type === "text" && p.text.startsWith("[Compacted conversation summary")),
          ),
        );
        const dropIdx = firstIsCompaction && trimmedHistory.length > 3 ? 1 : 0;
        const [dropped] = trimmedHistory.splice(dropIdx, 1);
        if (dropped) {
          historyTokens -= estimateMsgTokens(dropped);
        }
      }

      // Attach the native raw PDF document at the start of the FIRST user turn so provider prompt
      // caching (e.g. Anthropic `cache_control: ephemeral`) stays warm across all follow-up turns!
      const attachPdfToHistory = (
        history: LlmChatMessage[],
        pdf: PreparedProviderPdf | null,
      ): LlmChatMessage[] => {
        if (!pdf) return history;
        const pdfPart: LlmChatMessage["parts"][number] = {
          type: "pdf_document",
          filename: pdf.filename,
          title: pdf.title,
          fileId: pdf.fileId,
          fileUri: pdf.fileUri,
          dataBase64: pdf.dataBase64,
          cacheControl: pdf.cacheControl,
        };
        const firstUserIdx = history.findIndex((m) => m.role === "user");
        if (firstUserIdx === -1) {
          return [{ role: "user", parts: [pdfPart] }, ...history];
        }
        return history.map((m, idx) =>
          idx === firstUserIdx ? { ...m, parts: [pdfPart, ...m.parts] } : m,
        );
      };

      const attachExternalPdfsToLastUserTurn = (
        history: LlmChatMessage[],
        pdfs: PreparedProviderPdf[],
      ): LlmChatMessage[] => {
        if (pdfs.length === 0) return history;
        const pdfParts: LlmChatMessage["parts"] = pdfs.map((pdf) => ({
          type: "pdf_document",
          filename: pdf.filename,
          title: pdf.title,
          fileId: pdf.fileId,
          fileUri: pdf.fileUri,
          dataBase64: pdf.dataBase64,
          cacheControl: false,
        }));
        let lastUserIdx = -1;
        for (let i = history.length - 1; i >= 0; i -= 1) {
          if (history[i]?.role === "user") {
            lastUserIdx = i;
            break;
          }
        }
        if (lastUserIdx === -1) {
          return [...history, { role: "user", parts: pdfParts }];
        }
        return history.map((m, idx) =>
          idx === lastUserIdx ? { ...m, parts: [...pdfParts, ...m.parts] } : m,
        );
      };

      const attachAnthropicSandboxFilesToLastUserTurn = (
        history: LlmChatMessage[],
        sandboxFiles: PreparedSandboxFile[],
      ): LlmChatMessage[] => {
        if (sandboxProvider !== "anthropic" || sandboxFiles.length === 0) return history;
        const sandboxParts: LlmChatMessage["parts"] = sandboxFiles.map((sf) => ({
          type: "sandbox_file",
          fileId: sf.fileId,
          filename: sf.filename,
          mimeType: sf.mimeType,
        }));
        let lastUserIdx = -1;
        for (let i = history.length - 1; i >= 0; i -= 1) {
          if (history[i]?.role === "user") {
            lastUserIdx = i;
            break;
          }
        }
        if (lastUserIdx === -1) {
          return [...history, { role: "user", parts: sandboxParts }];
        }
        return history.map((m, idx) =>
          idx === lastUserIdx ? { ...m, parts: [...sandboxParts, ...m.parts] } : m,
        );
      };

      let activeHistory = attachAnthropicSandboxFilesToLastUserTurn(
        attachExternalPdfsToLastUserTurn(
          attachPdfToHistory(trimmedHistory, preparedNativePdf),
          externalNativePdfs,
        ),
        preparedSandboxFiles,
      );

      // Hide any trailing `<!--prism-citations ... -->` manifest while streaming live tokens
      let rawStreamText = "";
      let emittedVisibleLength = 0;

      // Smart external MCP selection: keep lightweight servers eager, eagerly load any server
      // invoked via `/` or mentioned in recent conversation turns, and defer massive unmentioned
      // catalogs (e.g. Notion's 77 tools / 254 KB) behind a compact `load_mcp_tools` meta-tool.
      const recentConversationText = sourceHistoryMessages
        .slice(-4)
        .flatMap((m) =>
          m.parts
            .filter((p): p is { type: "text"; text: string } => p.type === "text")
            .map((p) => p.text),
        )
        .join("\n");
      const explicitMcpToolNames = new Set<string>([
        ...(request.preferredToolNames ?? []),
        ...initialExplicitSlash.matchedToolNames,
      ]);
      const mcpToolSelection = selectMcpToolsForTurn({
        servers: mcpClientManager.listServers(),
        requestedServerIds: requestedMcpServerIds,
        explicitToolNames: explicitMcpToolNames,
        conversationText: recentConversationText,
      });
      const dynamicallyLoadedMcpTools: ToolDefinition[] = [];

      const totalPreflightMs = Date.now() - turnStartedAt;
      logger.debug(
        `Chat request started: provider="${profile.name}", model="${profile.model}", reasoningEffort="${effectiveReasoningEffort ?? "default"}", isolated=${isIsolatedTurn}, nativeTools=${activeNativeTools.join(",") || "none"}, nativePdf=${preparedNativePdf?.method ?? "none"}, sandboxFiles=${preparedSandboxFiles.length}, evidenceSources=${evidenceCatalog.length}, crossPaper=${evidenceBundle.crossPaper}, eagerMcpTools=${mcpToolSelection.eagerTools.length}, deferredMcpServers=${mcpToolSelection.deferredServers.length}, preflightMs=${totalPreflightMs} (privacy=${privacyMs}ms, pdfRead=${pdfReadMs}ms, pdfPrep=${pdfPrepMs}ms[${pdfPrepDetail}], mcp=${mcpDiscoverMs}ms, evidence=${evidenceMs}ms, sysPrompt=${sysPromptMs}ms[${systemSegments.collectionCount} cols], histNorm=${histNormMs}ms)`,
      );

      const hasNativeWebSearchForTurn =
        effectiveNativeForTurn &&
        (activeNativeTools.includes("web_search") || activeNativeTools.includes("google_search"));
      const webSearchCfg = getWebSearchConfigSummary();

      const filteredBuiltinTools = BUILTIN_ZOTERO_TOOLS.filter((t) => {
        if (!caps.supportsVision && t.name === "view_paper_pages") {
          return false;
        }
        if (webSearchCfg.provider === "none") {
          if (t.name === "web_search" || t.name === "search_academic_papers") {
            return false;
          }
        } else if (hasNativeWebSearchForTurn && webSearchCfg.provider === "free") {
          // Official OpenAI / Claude / Gemini already have inherent server-side web search;
          // avoid exposing duplicate generic `web_search` while keeping structured `search_academic_papers`!
          if (t.name === "web_search") {
            return false;
          }
        }
        return true;
      });
      const availableTools: ToolDefinition[] = [
        ...filteredBuiltinTools,
        ...mcpToolSelection.eagerTools,
        ...(mcpToolSelection.loaderTool ? [mcpToolSelection.loaderTool] : []),
      ];

      // Expose our routed `generate_image` client tool whenever an Image Generation model/route is
      // available (unless this exact turn is already using OpenAI's built-in `image_generation` on the same model).
      const usesSameOpenAiNativeImageGen =
        effectiveNativeForTurn &&
        activeNativeTools.includes("image_generation") &&
        Boolean(imageGenProfile) &&
        imageGenProfile!.id === profile.id &&
        imageGenProfile!.model === profile.model;
      const attachGenerateImageTool = Boolean(imageGenProfile) && !usesSameOpenAiNativeImageGen;
      if (attachGenerateImageTool) {
        availableTools.push(GENERATE_IMAGE_TOOL);
      }
      const initialDisabledNativeTools: NativeServerToolKind[] =
        attachGenerateImageTool && activeNativeTools.includes("image_generation")
          ? ["image_generation"]
          : [];

      if (attachGenerateImageTool && routeDecision.wantsImageGeneration && imageGenProfile) {
        systemSegments = {
          ...systemSegments,
          dynamicText: `${systemSegments.dynamicText}\n\n[Image Generation Routing]\nThe user is requesting an image or visual diagram. Call the \`generate_image\` tool (routed to ${imageGenProfile.name} · ${imageGenProfile.model}) with a detailed, paper-grounded visual prompt, then briefly explain the rendered result and explicitly state which model (${imageGenProfile.name} · ${imageGenProfile.model}) generated it.`,
        };
        systemMessage = this.buildSystemMessageFromSegments(systemSegments);
      }

      // Surface a crisp activity pill when automatic task routing selected a specialized model for this turn
      if (routeDecision.didReroute) {
        const routePill = {
          id: `auto-route-${request.requestId}`,
          name: `auto_route:${routeDecision.role}`,
          status: "done" as const,
          summary: `${profile.name} · ${profile.model}`,
        };
        if (streamRun) {
          streamRun.toolActivities = upsertToolActivity(streamRun.toolActivities, routePill);
        }
        this.broadcastStreamMessage(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:streamDelta",
          requestId: request.requestId,
          toolActivity: routePill,
        });
      }

      const allowToolsForTurn = caps.supportsTools && !suppressToolsForSkills;
      const promptCacheKey = enablePromptCaching
        ? buildPromptCacheKey(
            `${request.storeKey ?? activeContext.itemKey ?? WORKSPACE_STORE_KEY}:${request.sessionId ?? "default"}`,
          )
        : undefined;

      // Optional explicit Gemini Context Caching for large PDFs (>= 32K est. tokens) on Gemini 2.5 / 3.x (FR-10.3)
      let geminiExplicitCache: PreparedGeminiExplicitCache | null = null;
      if (
        enablePromptCaching &&
        profile.category === "google" &&
        apiStyle === "google" &&
        preparedNativePdf &&
        nativePdfCacheKey &&
        rawPdfData
      ) {
        const estimatedPdfTokens = estimatePdfDocumentTokens({
          pageCount: activeContext.totalPages,
          byteLength: rawPdfData.bytes.byteLength,
          estimatedPaperTokens: activeContext.estimatedPaperTokens,
        });
        geminiExplicitCache = await prepareGeminiExplicitCache({
          profile,
          apiKey,
          paperKey: request.storeKey ?? activeContext.itemKey ?? WORKSPACE_STORE_KEY,
          pdf: preparedNativePdf,
          pdfCacheKey: nativePdfCacheKey,
          staticSystemPrompt: systemSegments.staticText,
          tools: allowToolsForTurn ? availableTools : undefined,
          activeNativeTools: effectiveNativeForTurn ? activeNativeTools : [],
          estimatedPdfTokens,
          fetchImpl: this.getNonStreamingFetch(),
          signal: controller.signal,
        });
        if (geminiExplicitCache) {
          preparedNativePdf = { ...preparedNativePdf, cacheControl: true };
          activeHistory = attachExternalPdfsToLastUserTurn(
            attachPdfToHistory(trimmedHistory, preparedNativePdf),
            externalNativePdfs,
          );
          logger.debug(
            `Using Gemini explicit context cache (${geminiExplicitCache.cachedContentName}, reused=${geminiExplicitCache.reused})`,
          );
        }
      }

      const sanitizedTurnSampling = sanitizeSamplingParameters(request.sampling);
      const toolWebSources: import("../core/types").ProviderWebSource[] = [];
      const runTurn = () =>
        runChatWithTools({
          profile,
          apiKey,
          messages: [systemMessage, ...activeHistory],
          reasoningEffort: effectiveReasoningEffort,
          sampling: sanitizedTurnSampling,
          tools: allowToolsForTurn ? availableTools : undefined,
          getExtraTools: allowToolsForTurn ? () => dynamicallyLoadedMcpTools : undefined,
          enableNativeTools: effectiveNativeForTurn,
          initialDisabledNativeTools:
            initialDisabledNativeTools.length > 0 ? initialDisabledNativeTools : undefined,
          enablePromptCaching,
          promptCacheKey,
          geminiCachedContent: geminiExplicitCache?.cachedContentName,
          openAiContainerFileIds,
          onGeminiCacheInvalidated: () => {
            if (geminiExplicitCache) {
              evictGeminiExplicitCache(geminiExplicitCache.cacheKey);
              geminiExplicitCache = null;
            }
          },
          onSandboxFileMountRejected: (reason, isNotFound) => {
            if (!isNotFound || preparedSandboxFiles.length === 0) return;
            const mentionedIds = reason.match(/\bfile[_-][A-Za-z0-9_-]{4,}\b/g) ?? [];
            let evictedAny = false;
            for (const id of mentionedIds) {
              if (evictUploadedFileByRemoteId(id) > 0) {
                evictedAny = true;
              }
            }
            if (!evictedAny) {
              for (const sf of preparedSandboxFiles) {
                evictUploadedFileCache(sf.cacheKey);
              }
            }
          },
          executeTool: allowToolsForTurn
            ? async (call) => {
                if (call.name === LOAD_MCP_TOOLS_NAME) {
                  const rawServer = String(call.parsedArguments?.server_name ?? "").trim();
                  const rawQuery = String(call.parsedArguments?.query ?? "").trim();
                  const resolved = resolveDeferredMcpToolsToLoad({
                    servers: mcpClientManager.listServers(),
                    serverName: rawServer,
                    query: rawQuery || undefined,
                  });
                  if (!resolved.matchedServer || resolved.tools.length === 0) {
                    return {
                      toolCallId: call.id,
                      name: call.name,
                      isError: true,
                      content: JSON.stringify({
                        ok: false,
                        error: `No enabled MCP server matching "${rawServer}" with discovered tools.`,
                        availableServers: mcpClientManager
                          .listServers()
                          .filter((s) => s.enabled && s.tools.length > 0)
                          .map((s) => s.name),
                      }),
                    };
                  }
                  const existingNames = new Set([
                    ...availableTools.map((t) => t.name),
                    ...dynamicallyLoadedMcpTools.map((t) => t.name),
                  ]);
                  for (const tool of resolved.tools) {
                    if (!existingNames.has(tool.name)) {
                      dynamicallyLoadedMcpTools.push(tool);
                      existingNames.add(tool.name);
                    }
                  }
                  return {
                    toolCallId: call.id,
                    name: call.name,
                    content: JSON.stringify({
                      ok: true,
                      server: resolved.matchedServer.name,
                      loadedCount: resolved.tools.length,
                      tools: resolved.tools.map((t) => ({
                        name: t.name,
                        description: t.description.slice(0, 160),
                      })),
                      note: "These MCP tools are now active and callable in your next step.",
                    }),
                  };
                }
                const toolRes = await executeBuiltinZoteroTool(this.win, call, {
                  pinnedContext: activeContext,
                  providerBaseUrl: profile.baseUrl,
                  agentApprovalPolicy: this.getAgentApprovalPolicy(),
                  onEvidenceDiscovered: (discovered) => {
                    for (const src of discovered) {
                      evidenceCatalog.push({
                        ...src,
                        sourceId: `S${evidenceCatalog.length + 1}`,
                      });
                    }
                  },
                  onProposalCreated: (proposal) => {
                    setStreamPhase(null);
                    this.flushCoalescedStreamDelta(request.requestId);
                    if (streamRun) {
                      streamRun.proposals = upsertProposalList(streamRun.proposals, proposal);
                    }
                    this.broadcastStreamMessage(
                      replyWin,
                      {
                        channel: BRIDGE_CHANNEL,
                        type: "host:streamDelta",
                        requestId: request.requestId,
                        proposal,
                      },
                      streamRun?.storeKey,
                    );
                  },
                  onAwaitProposalApproval: (proposal) => {
                    setStreamPhase(null);
                    markStreamReasoningEnd();
                    if (controller.signal.aborted) {
                      return Promise.resolve(null);
                    }
                    const existingLive = libraryMutationManager.getLatestProposal(proposal.id);
                    if (
                      existingLive &&
                      (existingLive.status === "committed" || existingLive.status === "rejected")
                    ) {
                      return Promise.resolve(existingLive);
                    }
                    return new Promise<ApprovalProposal | null>((resolve) => {
                      const onAbort = () => {
                        this.resolvePendingProposalApproval(proposal.id, null);
                      };
                      controller.signal.addEventListener("abort", onAbort, { once: true });
                      this.pendingProposalApprovals.set(proposal.id, {
                        requestId: request.requestId,
                        proposalId: proposal.id,
                        streamRun,
                        resolve: (decided) => {
                          controller.signal.removeEventListener("abort", onAbort);
                          resolve(decided);
                        },
                      });
                    });
                  },
                  onRequestClarification: ({ title, questions }) => {
                    setStreamPhase(null);
                    markStreamReasoningEnd();
                    const clarId = `clarify-${createUuid().slice(0, 12)}`;
                    const now = Date.now();
                    const clarification: ClarificationRequest = {
                      id: clarId,
                      requestId: request.requestId,
                      title,
                      questions,
                      status: "pending",
                      createdAt: now,
                      updatedAt: now,
                    };
                    if (streamRun) {
                      streamRun.clarifications = upsertClarificationList(
                        streamRun.clarifications,
                        clarification,
                      );
                    }
                    this.flushCoalescedStreamDelta(request.requestId);
                    this.broadcastStreamMessage(
                      replyWin,
                      {
                        channel: BRIDGE_CHANNEL,
                        type: "host:streamDelta",
                        requestId: request.requestId,
                        clarification,
                      },
                      streamRun?.storeKey,
                    );

                    if (controller.signal.aborted) {
                      const cancelled: ClarificationRequest = {
                        ...clarification,
                        status: "cancelled",
                        updatedAt: Date.now(),
                      };
                      if (streamRun) {
                        streamRun.clarifications = upsertClarificationList(
                          streamRun.clarifications,
                          cancelled,
                        );
                      }
                      this.broadcastStreamMessage(replyWin, {
                        channel: BRIDGE_CHANNEL,
                        type: "host:clarificationUpdated",
                        clarification: cancelled,
                      });
                      return Promise.resolve({
                        id: clarId,
                        status: "cancelled" as const,
                        answers: [],
                      });
                    }

                    return new Promise((resolve) => {
                      const onAbort = () => {
                        this.resolvePendingClarification(clarId, "cancelled", []);
                      };
                      controller.signal.addEventListener("abort", onAbort, { once: true });
                      this.pendingClarifications.set(clarId, {
                        request: clarification,
                        replyWin,
                        streamRun,
                        resolve: (res) => {
                          controller.signal.removeEventListener("abort", onAbort);
                          resolve(res);
                        },
                      });
                    });
                  },
                  onLibraryMutated: () => {
                    this.pushContext(false);
                  },
                  onGenerateImage: imageGenProfile
                    ? async ({ prompt, aspectRatio, caption }) => {
                        try {
                          const imgPrivacy = await evaluateChatPrivacyForProvider({
                            profile: imageGenProfile,
                            scope: request.scope,
                            includeActivePaper: request.includeActivePaper,
                            activeContextSource: activeContext.source,
                            activeItemKey: activeContext.itemKey,
                            activeAttachmentKey: activeContext.attachmentKey,
                            activeCollectionKey: activeContext.collectionKey,
                            attachedMentions: request.attachedMentions,
                            attachedQuotes: request.attachedQuotes,
                            libraryID: activeContext.libraryID,
                          });
                          if (!imgPrivacy.decision.allowed) {
                            return {
                              ok: false,
                              error:
                                "Blocked by Local-Only Privacy Guardrail: protected Zotero items cannot be sent to a cloud Image Generation model.",
                            };
                          }
                          const imgApiKey = providerStore.resolveApiKey(imageGenProfile.id);
                          if (imageGenProfile.apiKeyRequired !== false && !imgApiKey) {
                            return {
                              ok: false,
                              error: t(this.getResolvedUiLocale(), "host.noApiKeyError", {
                                name: imageGenProfile.name,
                              }),
                            };
                          }
                          logger.debug(
                            `Executing routed generate_image via ${imageGenProfile.name} (${imageGenProfile.model})`,
                          );
                          const imgRes = await generateImageWithProvider({
                            profile: imageGenProfile,
                            apiKey: imgApiKey,
                            prompt,
                            aspectRatio,
                            caption,
                            signal: controller.signal,
                            fetchImpl: this.getNonStreamingFetch(),
                            runtime: this.getProviderRuntime(),
                          });
                          for (const rawImage of imgRes.images) {
                            const image = {
                              ...rawImage,
                              assetId: rawImage.assetId || `img-${createUuid().slice(0, 12)}`,
                              caption: caption?.trim() || rawImage.caption,
                              provider: imageGenProfile.name,
                              model: imageGenProfile.model,
                            };
                            if (streamRun) {
                              streamRun.ephemeralImages.push(image);
                            }
                            this.broadcastStreamMessage(replyWin, {
                              channel: BRIDGE_CHANNEL,
                              type: "host:streamDelta",
                              requestId: request.requestId,
                              image,
                            });
                          }
                          return {
                            ok: true,
                            provider: imageGenProfile.name,
                            model: imageGenProfile.model,
                            imageCount: imgRes.images.length,
                            revisedPrompt: imgRes.revisedPrompt,
                            text: imgRes.text,
                          };
                        } catch (imgErr) {
                          return {
                            ok: false,
                            error: redactSecrets(
                              imgErr instanceof Error ? imgErr.message : String(imgErr),
                            ),
                          };
                        }
                      }
                    : undefined,
                });
                if (
                  !toolRes.isError &&
                  (call.name === "web_search" ||
                    call.name === "search_academic_papers" ||
                    call.name === "fetch_web_url")
                ) {
                  try {
                    const parsedOut = JSON.parse(toolRes.content) as {
                      hits?: Array<{ title?: string; url?: string }>;
                      papers?: Array<{ title?: string; url?: string; openAccessPdfUrl?: string }>;
                      url?: string;
                      title?: string;
                    };
                    const candidates = [
                      ...(Array.isArray(parsedOut.hits) ? parsedOut.hits : []),
                      ...(Array.isArray(parsedOut.papers) ? parsedOut.papers : []),
                      ...(typeof parsedOut.url === "string"
                        ? [{ url: parsedOut.url, title: parsedOut.title }]
                        : []),
                    ];
                    for (const c of candidates) {
                      const u = typeof c.url === "string" ? c.url.trim() : "";
                      if (!/^https?:\/\//i.test(u)) continue;
                      const tStr =
                        typeof c.title === "string" && c.title.trim() ? c.title.trim() : u;
                      toolWebSources.push({ url: u, title: tStr });
                    }
                  } catch {
                    // Non-fatal web source harvest error
                  }
                }
                return toolRes;
              }
            : undefined,
          maxSteps: this.getMaxToolSteps(),
          signal: controller.signal,
          runtime,
          callbacks: {
            onStreamPhase: (phase) => {
              if (phase === "preparing_tools" || phase === "connecting_model") {
                markStreamReasoningEnd();
              }
              setStreamPhase(phase);
            },
            onAttemptReset: (committedReasoning, reset) => {
              this.flushCoalescedStreamDelta(request.requestId);
              markStreamReasoningEnd();
              const removeIds =
                reset?.removeToolActivityIds && reset.removeToolActivityIds.length > 0
                  ? reset.removeToolActivityIds
                  : undefined;
              if (streamRun) {
                streamRun.reasoning = committedReasoning;
                streamRun.statusPhase = "connecting_model";
                if (removeIds) {
                  const removeSet = new Set(removeIds);
                  streamRun.toolActivities = streamRun.toolActivities
                    .filter((act) => !removeSet.has(act.id))
                    .map((act) => (act.status === "running" ? { ...act, status: "done" } : act));
                }
              }
              lastStreamPhase = "connecting_model";
              this.broadcastStreamMessage(
                replyWin,
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  resetReasoning: committedReasoning,
                  ...(removeIds ? { removeToolActivityIds: removeIds } : {}),
                  statusPhase: "connecting_model",
                },
                streamRun?.storeKey,
              );
            },
            onDiagnostic: (evt) => {
              const stepTag = typeof evt.step === "number" ? `step=${evt.step}` : "step=0";
              if (evt.kind === "retry") {
                logger.debug(
                  `Chat stream retry (${stepTag}, attempt=${evt.attempt ?? 1}): reason=${evt.reason ?? "unknown"}, elapsed=${evt.elapsedMs}ms`,
                );
              } else {
                logger.debug(
                  `Chat stream ${evt.kind} (${stepTag}): elapsed=${evt.elapsedMs}ms, payloadKB=${Math.round((evt.payloadBytes ?? 0) / 1024)}, tools=${evt.toolCount ?? 0}${typeof evt.toolCallsCount === "number" ? `, toolCalls=${evt.toolCallsCount}` : ""}`,
                );
              }
            },
            onReasoningStart: () => {
              markStreamReasoningStart();
              this.broadcastStreamMessage(
                replyWin,
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  reasoningStarted: true,
                },
                streamRun?.storeKey,
              );
            },
            onReasoningEnd: () => {
              this.flushCoalescedStreamDelta(request.requestId);
              markStreamReasoningEnd();
              this.broadcastStreamMessage(
                replyWin,
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  reasoningEnded: true,
                },
                streamRun?.storeKey,
              );
            },
            onReasoningDelta: (reasoningDelta) => {
              markStreamReasoningStart();
              if (streamRun) {
                streamRun.reasoning += reasoningDelta;
              }
              this.queueCoalescedStreamDelta(replyWin, request.requestId, streamRun?.storeKey, {
                reasoningDelta,
              });
            },
            onTextDelta: (textDelta) => {
              setStreamPhase(null);
              markStreamReasoningEnd();
              rawStreamText += textDelta;
              const visibleSoFar = stripStreamingCitationsBlock(rawStreamText);
              if (visibleSoFar.length > emittedVisibleLength) {
                const safeDelta = visibleSoFar.slice(emittedVisibleLength);
                emittedVisibleLength = visibleSoFar.length;
                if (streamRun) {
                  streamRun.text += safeDelta;
                }
                this.queueCoalescedStreamDelta(replyWin, request.requestId, streamRun?.storeKey, {
                  textDelta: safeDelta,
                });
              }
            },
            onImageOutput: (rawImage) => {
              this.flushCoalescedStreamDelta(request.requestId);
              const image = {
                ...rawImage,
                assetId: rawImage.assetId || `img-${createUuid().slice(0, 12)}`,
                provider: rawImage.provider ?? profile.name,
                model: rawImage.model ?? profile.model,
              };
              if (streamRun) {
                streamRun.ephemeralImages.push(image);
              }
              this.broadcastStreamMessage(
                replyWin,
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  image,
                },
                streamRun?.storeKey,
              );
            },
            onAudioOutput: (rawAudio) => {
              this.flushCoalescedStreamDelta(request.requestId);
              const audio = {
                ...rawAudio,
                assetId: rawAudio.assetId || `aud-${createUuid().slice(0, 12)}`,
              };
              if (streamRun) {
                streamRun.ephemeralAudios.push(audio);
              }
              this.broadcastStreamMessage(
                replyWin,
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  audio,
                },
                streamRun?.storeKey,
              );
            },
            onFileOutput: (rawFile) => {
              this.flushCoalescedStreamDelta(request.requestId);
              const file = {
                ...rawFile,
                assetId: rawFile.assetId || `file-${createUuid().slice(0, 12)}`,
                provider: rawFile.provider ?? profile.name,
                model: rawFile.model ?? profile.model,
              };
              if (streamRun) {
                streamRun.ephemeralFiles = [...(streamRun.ephemeralFiles ?? []), file];
              }
              this.broadcastStreamMessage(
                replyWin,
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  file,
                },
                streamRun?.storeKey,
              );
            },
            onServerToolActivity: (toolActivity) => {
              this.flushCoalescedStreamDelta(request.requestId);
              if (toolActivity.status === "running") {
                setStreamPhase(null);
                markStreamReasoningEnd();
              }
              if (streamRun) {
                streamRun.toolActivities = upsertToolActivity(streamRun.toolActivities, toolActivity);
              }
              this.broadcastStreamMessage(
                replyWin,
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  toolActivity,
                },
                streamRun?.storeKey,
              );
            },
            onToolStart: (call) => {
              this.flushCoalescedStreamDelta(request.requestId);
              setStreamPhase(null);
              markStreamReasoningEnd();
              const act = {
                id: call.id,
                name: call.name,
                status: "running" as const,
                ...(call.name === "generate_image" && imageGenProfile
                  ? { summary: `${imageGenProfile.name} · ${imageGenProfile.model}` }
                  : {}),
              };
              if (streamRun) {
                streamRun.toolActivities = upsertToolActivity(streamRun.toolActivities, act);
              }
              this.broadcastStreamMessage(
                replyWin,
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  toolActivity: act,
                },
                streamRun?.storeKey,
              );
            },
            onToolDone: (call, toolResult) => {
              this.flushCoalescedStreamDelta(request.requestId);
              const act = {
                id: call.id,
                name: call.name,
                status: (toolResult.isError ? "error" : "done") as "error" | "done",
                ...(call.name === "generate_image" && imageGenProfile
                  ? { summary: `${imageGenProfile.name} · ${imageGenProfile.model}` }
                  : {}),
                ...(toolResult.oauthReconnect ? { oauthReconnect: toolResult.oauthReconnect } : {}),
              };
              if (streamRun) {
                streamRun.toolActivities = upsertToolActivity(streamRun.toolActivities, act);
              }
              this.broadcastStreamMessage(
                replyWin,
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  toolActivity: act,
                },
                streamRun?.storeKey,
              );
            },
            onToolFallback: (reason) => {
              this.flushCoalescedStreamDelta(request.requestId);
              logger.debug(`Tool schema rejected by ${profile.name}; retrying without tools: ${reason}`);
              const act = {
                id: `tool-fallback-${request.requestId}`,
                name: "tools unavailable (fallback)",
                status: "error" as const,
                summary: reason,
              };
              if (streamRun) {
                streamRun.toolActivities = upsertToolActivity(streamRun.toolActivities, act);
              }
              this.broadcastStreamMessage(
                replyWin,
                {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  toolActivity: act,
                },
                streamRun?.storeKey,
              );
            },
          },
        });

      let result;
      try {
        result = await runTurn();
      } catch (firstErr) {
        const hasAnyPdfInHistory = activeHistory.some((m) =>
          m.parts.some((p) => p.type === "pdf_document"),
        );
        const hasAnyImageInHistory = activeHistory.some((m) =>
          m.parts.some((p) => p.type === "image"),
        );
        const canRecoverNativePdf =
          (Boolean(preparedNativePdf) || hasAnyPdfInHistory) &&
          emittedVisibleLength === 0 &&
          firstErr instanceof ProviderRequestError &&
          !controller.signal.aborted;
        const canRecoverUnsupportedImages =
          hasAnyImageInHistory &&
          emittedVisibleLength === 0 &&
          firstErr instanceof ProviderRequestError &&
          !controller.signal.aborted &&
          (firstErr.code === "unsupported_modality" ||
            (firstErr.code === "bad_request" &&
              /\b(?:image|image_url|input_image|vision|multimodal)\b/i.test(firstErr.message)));

        if (canRecoverNativePdf) {
          const errMsg = firstErr.message;
          const hasAnyRemotePdfRef =
            Boolean(preparedNativePdf?.fileId || preparedNativePdf?.fileUri) ||
            activeHistory.some((m) =>
              m.parts.some((p) => p.type === "pdf_document" && Boolean(p.fileId || p.fileUri)),
            );
          const isStaleFileError =
            hasAnyRemotePdfRef &&
            (firstErr.code === "not_found" ||
              /\bfile[_ -]?id\b|file\b[^\n]{0,48}\b(?:not found|expired|deleted|does not exist|invalid|missing)|no such file|permission_denied[^\n]{0,48}file|files\/[^\s]+[^\n]{0,48}(?:not found|expired|deleted)/i.test(
                errMsg,
              ));

          if (isStaleFileError) {
            // Cached provider file expired or was manually deleted on the provider console:
            // surgically evict any named file ID (or the turn's remote PDF keys), re-upload once, and retry cleanly.
            logger.debug(`Cached provider PDF stale/deleted (${errMsg}); evicting and re-uploading once.`);
            const mentionedFileIds = new Set<string>([
              ...(errMsg.match(/\bfile[_-][A-Za-z0-9_-]{4,}\b/g) ?? []),
              ...(errMsg.match(/https?:\/\/[^\s"'<>]+\/files\/[A-Za-z0-9_-]+/g) ?? []),
            ]);
            let evictedNamed = false;
            for (const remoteId of mentionedFileIds) {
              if (evictUploadedFileByRemoteId(remoteId) > 0) {
                evictedNamed = true;
              }
            }
            const shouldReuploadActive =
              Boolean(rawPdfData && nativePdfCacheKey) &&
              (!evictedNamed ||
                (Boolean(preparedNativePdf?.fileId) &&
                  mentionedFileIds.has(preparedNativePdf!.fileId!)) ||
                (Boolean(preparedNativePdf?.fileUri) &&
                  mentionedFileIds.has(preparedNativePdf!.fileUri!)));
            const shouldReuploadExternal =
              (historyPdfCacheKeys.size > 0 || externalPdfCacheKeys.size > 0) &&
              (!evictedNamed || !shouldReuploadActive);

            if (!evictedNamed) {
              if (nativePdfCacheKey) evictUploadedFileCache(nativePdfCacheKey);
              for (const k of historyPdfCacheKeys) evictUploadedFileCache(k);
              for (const k of externalPdfCacheKeys) evictUploadedFileCache(k);
            }

            let recoveredAny = false;
            if (shouldReuploadActive && rawPdfData && nativePdfCacheKey) {
              evictUploadedFileCache(nativePdfCacheKey);
              const reuploaded = await prepareProviderPdfDocument({
                profile,
                apiKey,
                strategy: pdfUploadStrategy,
                attachmentKey: rawPdfData.attachment.key,
                filename: rawPdfData.filename,
                title: rawPdfData.title,
                bytes: rawPdfData.bytes,
                mtimeMs: rawPdfData.mtimeMs,
                pageCount: activeContext.totalPages,
                fetchImpl: runtime.fetch,
                signal: controller.signal,
                abortControllerCtor: runtime.AbortController,
                onFilesApiAttemptStart: () => setStreamPhase("uploading_pdf"),
                forceReupload: true,
              });
              if (reuploaded) {
                preparedNativePdf = reuploaded.prepared;
                recoveredAny = true;
              }
            }

            let refreshedHistory = trimmedHistory;
            let refreshedExternalPdfs = externalNativePdfs;
            if (shouldReuploadExternal) {
              refreshedHistory = adaptMessagesForModelCapabilities(
                await normalizeHistoryPdfDocuments(sourceHistoryMessages, true, false),
                {
                  supportsVision: caps.supportsVision,
                  allowOpaqueCompaction,
                  modelName: profile.model,
                },
              );
              if (attachedPdfFiles.length > 0) {
                const reExternal: PreparedProviderPdf[] = [];
                for (const extFile of attachedPdfFiles) {
                  const pdfBytes = decodeBase64ToUint8Array(extFile.dataBase64!);
                  const reUp = await prepareProviderPdfDocument({
                    profile,
                    apiKey,
                    strategy: pdfUploadStrategy,
                    attachmentKey: `ext-${extFile.id}`,
                    filename: extFile.name,
                    title: extFile.name,
                    bytes: pdfBytes,
                    fetchImpl: runtime.fetch,
                    signal: controller.signal,
                    abortControllerCtor: runtime.AbortController,
                    onFilesApiAttemptStart: () => setStreamPhase("uploading_pdf"),
                  });
                  if (reUp) reExternal.push(reUp.prepared);
                }
                refreshedExternalPdfs = reExternal;
              }
              recoveredAny = true;
            }

            if (recoveredAny) {
              activeHistory = attachAnthropicSandboxFilesToLastUserTurn(
                attachExternalPdfsToLastUserTurn(
                  attachPdfToHistory(refreshedHistory, preparedNativePdf),
                  refreshedExternalPdfs,
                ),
                preparedSandboxFiles,
              );
              result = await runTurn();
            } else {
              throw firstErr;
            }
          } else if (
            firstErr.code === "unsupported_modality" ||
            (firstErr.code === "bad_request" &&
              /document|pdf|file_id|file_data|input_file|files-api|filedata|page limit|100 pages|unsupported/i.test(
                errMsg,
              ))
          ) {
            // Provider/proxy rejected native raw PDF input: seamlessly fall back to `@opendocsg/pdf2md`.
            // Keep valid remote `fileId`/`fileUri` cached so switching back to a PDF-capable model never re-uploads!
            logger.debug(
              `Native raw PDF rejected by ${profile.name} (${errMsg}); falling back to @opendocsg/pdf2md Markdown processor.`,
            );
            if (nativePdfCacheKey && preparedNativePdf?.dataBase64) {
              evictUploadedFileCache(nativePdfCacheKey);
            }
            preparedNativePdf = null;
            nativePdfPaper = undefined;
            activeHistory = adaptMessagesForModelCapabilities(
              await normalizeHistoryPdfDocuments(sourceHistoryMessages, false),
              {
                supportsVision: caps.supportsVision,
                allowOpaqueCompaction,
                modelName: profile.model,
              },
            );
            // Also convert any external dropped PDFs via `@opendocsg/pdf2md` if they were attached natively
            if (externalNativePdfs.length > 0) {
              for (const extFile of request.attachedFiles ?? []) {
                if (extFile.kind !== "pdf" || !extFile.dataBase64) continue;
                if (embeddedHistoryPdfNames.has(extFile.name)) continue;
                const mdSection = await convertExternalPdfToMarkdownSection(
                  extFile.name,
                  extFile.dataBase64,
                  `ext-${extFile.id}:${extFile.dataBase64.length}`,
                );
                if (mdSection) {
                  externalFilePromptSections.push(mdSection);
                }
              }
            }
            evidenceBundle = await buildTurnEvidenceCatalog(this.win, {
              scope: request.scope,
              includeActivePaper: request.includeActivePaper,
              skipActivePaperPreprocess: false,
              maxContextTokens: configuredMaxTokens,
              context: activeContext,
              attachedQuotes: request.attachedQuotes,
              attachedMentions: request.attachedMentions,
              userQuery: userQueryText,
              providerBaseUrl: profile.baseUrl,
              excludeReferencesFromRag: this.getExcludeReferencesFromRag(),
            });
            evidenceCatalog.length = 0;
            evidenceCatalog.push(...evidenceBundle.sources);
            if (geminiExplicitCache) {
              evictGeminiExplicitCache(geminiExplicitCache.cacheKey);
              geminiExplicitCache = null;
            }
            systemSegments = await this.buildSystemPromptSegments(
              request,
              {
                sources: evidenceCatalog,
                crossPaper: evidenceBundle.crossPaper,
                scopeLabel: evidenceBundle.scopeLabel,
              },
              activeNativeTools,
              undefined,
              caps.supportsVision,
              externalFilePromptSections,
              {
                context: activeContext,
                enabledSkills: enabledSkillsForTurn,
                providerBaseUrl: profile.baseUrl,
                smartFallback: preSmartFallback,
              },
            );
            systemMessage = this.buildSystemMessageFromSegments(systemSegments);
            result = await runTurn();
          } else if (canRecoverUnsupportedImages) {
            logger.debug(
              `Image input rejected by ${profile.name} (${errMsg}); retrying with text-only image summaries while preserving stored media.`,
            );
            activeHistory = adaptMessagesForModelCapabilities(activeHistory, {
              supportsVision: false,
              allowOpaqueCompaction,
              modelName: profile.model,
            });
            result = await runTurn();
          } else {
            throw firstErr;
          }
        } else if (canRecoverUnsupportedImages) {
          logger.debug(
            `Image input rejected by ${profile.name} (${firstErr.message}); retrying with text-only image summaries while preserving stored media.`,
          );
          activeHistory = adaptMessagesForModelCapabilities(activeHistory, {
            supportsVision: false,
            allowOpaqueCompaction,
            modelName: profile.model,
          });
          result = await runTurn();
        } else {
          throw firstErr;
        }
      }

      const isTranslationOrPolishTurn =
        Boolean(
          request.activeSkillIds?.some(
            (id) => id === "builtin-translate" || id === "builtin-polish",
          ),
        ) || /^\/(?:translate|polish)\b/i.test(lastUserPromptText);

      const { cleanMarkdown, citations } = extractStructuredCitations(
        result.text,
        evidenceCatalog,
        {
          crossPaper: evidenceBundle.crossPaper,
          disableNumericFallback: isTranslationOrPolishTurn,
          defaultActivePaper:
            nativePdfPaper ??
            (activeContext.itemKey
              ? {
                  itemKey: activeContext.itemKey,
                  attachmentKey: activeContext.attachmentKey ?? undefined,
                  paperTitle: activeContext.title ?? undefined,
                  authorYear:
                    activeContext.authorsSummary && activeContext.year
                      ? `${activeContext.authorsSummary} ${activeContext.year}`
                      : (activeContext.authorsSummary ?? undefined),
                }
              : undefined),
        },
      );

      // Enrich citations that lack verbatim quotes or were provisionally recovered from omitted/truncated
      // `[N]` manifest entries in Native-PDF mode (`quoteSnippet === ""`) by matching their surrounding
      // claim text against the local PDF pages so every badge has an accurate page & hover quote!
      const genericQuoteRe = /^Cited passage on page \d+\.?$/i;
      const citationsNeedingQuotes = result.aborted
        ? []
        : citations.filter(
            (c) => (!c.quoteSnippet || genericQuoteRe.test(c.quoteSnippet.trim())) && c.itemKey,
          );
      if (citationsNeedingQuotes.length > 0 && typeof Zotero !== "undefined") {
        try {
          const pagesByItem = new Map<string, Set<number>>();
          const needsFullScanByItem = new Set<string>();
          for (const cit of citationsNeedingQuotes) {
            if (!cit.quoteSnippet.trim()) {
              needsFullScanByItem.add(cit.itemKey);
            }
            let pageSet = pagesByItem.get(cit.itemKey);
            if (!pageSet) {
              pageSet = new Set<number>();
              pagesByItem.set(cit.itemKey, pageSet);
            }
            pageSet.add(cit.pageNumber);
          }
          const targetLibId = activeContext.libraryID ?? Zotero.Libraries.userLibraryID;
          for (const [itemKey, pageSet] of pagesByItem.entries()) {
            const zItem = await Zotero.Items.getByLibraryAndKeyAsync(targetLibId, itemKey);
            if (!zItem || zItem.deleted) continue;
            const requested = needsFullScanByItem.has(itemKey)
              ? undefined
              : Array.from(pageSet).slice(0, 20);
            const bundle = await extractPaperBundle(
              this.win,
              zItem,
              requested?.[0] ?? null,
              requested,
              { skipPdf2Md: true, maxPages: 24 },
            );
            const pageMap = new Map(bundle.pages.map((p) => [p.pageNumber, p.text]));
            for (const cit of citationsNeedingQuotes) {
              if (cit.itemKey !== itemKey) continue;
              const markerPos = cleanMarkdown.indexOf(`[${cit.id}]`);
              const claimHint =
                markerPos >= 0
                  ? cleanMarkdown.slice(Math.max(0, markerPos - 200), markerPos)
                  : cleanMarkdown.slice(0, 200);

              if (!cit.quoteSnippet.trim() && bundle.pages.length > 0) {
                const bestMatch = findBestPageMatchInBundle(bundle.pages, claimHint);
                if (bestMatch) {
                  cit.pageNumber = bestMatch.pageNumber;
                  cit.pageIndex = Math.max(0, bestMatch.pageNumber - 1);
                  if (bestMatch.quoteSnippet) {
                    cit.quoteSnippet = bestMatch.quoteSnippet;
                  }
                }
              }

              if (!cit.quoteSnippet.trim() || genericQuoteRe.test(cit.quoteSnippet.trim())) {
                const pageText = pageMap.get(cit.pageNumber);
                if (pageText) {
                  const bestSentence = pickBestSentenceFromExcerpt(pageText, claimHint);
                  if (bestSentence) {
                    cit.quoteSnippet = bestSentence;
                  }
                }
              }
              if (!cit.quoteSnippet.trim()) {
                cit.quoteSnippet = `Cited passage on page ${cit.pageNumber}.`;
              }
              if (!cit.authorYear && bundle.authorYear) {
                cit.authorYear = bundle.authorYear;
              }
              if (!cit.paperTitle && bundle.paperTitle) {
                cit.paperTitle = bundle.paperTitle;
              }
            }
          }
        } catch {
          // Non-fatal quote enrichment failure
        }
      }
      for (const cit of citations) {
        if (!cit.quoteSnippet || !cit.quoteSnippet.trim()) {
          cit.quoteSnippet = `Cited passage on page ${cit.pageNumber}.`;
        }
      }

      let finalMarkdown =
        cleanMarkdown.trim().length > 0
          ? cleanMarkdown
          : result.text.trim().length > 0
            ? result.text.trim()
            : cleanMarkdown;
      const combinedWebSources = [
        ...(result.webSources ?? []),
        ...toolWebSources,
      ];
      if (combinedWebSources.length > 0) {
        const dedupedSources = deduplicateWebSources(combinedWebSources);
        const citedSources = dedupedSources.filter((src) => src.cited);
        const preferredSources = citedSources.length > 0 ? citedSources : dedupedSources;

        // 1. Place compact inline web-source icon markers (`[↗](url "Title")`) right next to the
        //    corresponding sentences (using native Gemini/OpenAI grounding spans first, then
        //    deterministic title/entity sentence matching for remaining unlinked sources).
        const originalLinkedCanonicalUrls = new Set(
          extractHttpUrlsFromText(finalMarkdown).map((url) => canonicalizeWebSourceUrl(url)),
        );
        const compactInlineCanonicalUrls = extractCompactInlineSourceUrls(finalMarkdown);
        const inlineInjected = injectInlineWebSourceMarkers(
          finalMarkdown,
          preferredSources,
          result.webGroundingSpans,
        );
        finalMarkdown = inlineInjected.markdown;

        // 2. Keep a clean single-line `**Sources:**` footer for provider/cited web sources (and any
        //    tool sources matched or cited via compact inline `[↗](url)` icons) unless the model
        //    already included a Sources section.
        const hasSourcesSection =
          /(?:^|\n)(?:#{1,6}\s+|\*\*)?(?:web\s+sources?|sources?|references?|参考来源|參考來源|来源|來源|出典|출처)(?:\*\*)?\s*[:：]?(?:\*\*)?(?:\s*$|\s*\[)/im.test(
            finalMarkdown,
          );
        const footerCandidates = (
          result.webSources && result.webSources.length > 0
            ? preferredSources
            : preferredSources.filter((src) => {
                const canon = canonicalizeWebSourceUrl(src.url);
                return (
                  inlineInjected.injectedUrls.has(canon) || compactInlineCanonicalUrls.has(canon)
                );
              })
        )
          .filter((src) => {
            const canon = canonicalizeWebSourceUrl(src.url);
            // Include if newly injected inline, already linked as a compact icon chip, OR not
            // already linked as descriptive prose text before injection
            return (
              inlineInjected.injectedUrls.has(canon) ||
              compactInlineCanonicalUrls.has(canon) ||
              (!originalLinkedCanonicalUrls.has(canon) && !cleanMarkdown.includes(src.url))
            );
          })
          .slice(0, 8);
        if (!hasSourcesSection && footerCandidates.length > 0) {
          const sourceLines = footerCandidates.map((src) => {
            const cleaned = src.title
              .replace(/\s+/g, " ")
              .replace(/[[\]()]/g, "")
              .trim();
            const safeTitle =
              cleaned.length > 180 ? `${cleaned.slice(0, 177).trimEnd()}…` : cleaned || src.url;
            return `- [${safeTitle}](${src.url})`;
          });
          const sourcesBlock = `**Sources:**\n${sourceLines.join("\n")}`;
          finalMarkdown = finalMarkdown.trim()
            ? `${finalMarkdown.trimEnd()}\n\n---\n${sourcesBlock}`
            : sourcesBlock;
        }
      }

      markStreamReasoningEnd();
      this.activeStreams.delete(request.requestId);

      if (result.usage) {
        void usageLedgerManager.recordUsage({
          profile,
          usage: result.usage,
          kind: "chat",
        });
      }

      this.flushCoalescedStreamDelta(request.requestId);
      logger.debug(
        `Chat request finished: model="${profile.model}", effort="${request.reasoningEffort ?? "default"}", outputTokens=${result.usage?.outputTokens ?? 0}, citations=${citations.length}, webSources=${result.webSources?.length ?? 0}`,
      );
      this.broadcastStreamMessage(
        replyWin,
        {
          channel: BRIDGE_CHANNEL,
          type: "host:streamDone",
          requestId: request.requestId,
          usage: result.usage,
          reasoningDurationMs: result.reasoningDurationMs,
          model: profile.model,
          aborted: result.aborted,
          finalText: finalMarkdown,
          citations: citations.length > 0 ? citations : undefined,
          hostPersisted: Boolean(streamRun),
        },
        streamRun?.storeKey,
      );

      if (streamRun) {
        this.queueBackgroundStreamSave(streamRun.storeKey, async () => {
          const storageMode = this.getStorageMode();
          const loaded = await chatStoreManager.loadStore(
            streamRun.storeKey,
            streamRun.scope,
            storageMode,
            streamRun.libraryID,
            { hydrateMedia: "none" },
          );
          const updated = applyCompletedStreamToStore(loaded.store, streamRun, {
            finalText: finalMarkdown,
            citations: citations.length > 0 ? citations : undefined,
            model: profile.model,
            usage: result.usage,
            reasoningDurationMs: result.reasoningDurationMs,
            aborted: result.aborted,
          });
          if (updated) {
            const materialized = materializeEphemeralMediaOnStore(updated);
            chatStoreManager.scheduleSave(
              materialized.store,
              storageMode,
              materialized.pendingMedia,
              true,
              undefined,
              streamRun.libraryID,
            );
          }
        });
      }
    } catch (err) {
      this.flushCoalescedStreamDelta(request.requestId);
      markStreamReasoningEnd();
      this.activeStreams.delete(request.requestId);

      logger.error(err, `Chat stream failed for provider ${profile.name}`);
      const code = err instanceof ProviderRequestError ? err.code : "unknown";
      const action = err instanceof ProviderRequestError ? err.action : undefined;
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      this.broadcastStreamMessage(
        replyWin,
        {
          channel: BRIDGE_CHANNEL,
          type: "host:streamError",
          requestId: request.requestId,
          code,
          action,
          error: message,
          hostPersisted: Boolean(streamRun),
        },
        streamRun?.storeKey,
      );

      if (streamRun) {
        this.queueBackgroundStreamSave(streamRun.storeKey, async () => {
          const storageMode = this.getStorageMode();
          const loaded = await chatStoreManager.loadStore(
            streamRun.storeKey,
            streamRun.scope,
            storageMode,
            streamRun.libraryID,
            { hydrateMedia: "none" },
          );
          const updated = applyFailedStreamToStore(loaded.store, streamRun, {
            error: message,
            code,
            action,
          });
          if (updated) {
            const materialized = materializeEphemeralMediaOnStore(updated);
            chatStoreManager.scheduleSave(
              materialized.store,
              storageMode,
              materialized.pendingMedia,
              true,
              undefined,
              streamRun.libraryID,
            );
          }
        });
      }
    } finally {
      this.clearCoalescedStreamDelta(request.requestId);
      this.activeRequests.delete(request.requestId);
      this.activeStreams.delete(request.requestId);
      for (const [clarId, entry] of Array.from(this.pendingClarifications.entries())) {
        if (entry.request.requestId === request.requestId) {
          this.resolvePendingClarification(clarId, "cancelled", []);
        }
      }
      for (const [propId, entry] of Array.from(this.pendingProposalApprovals.entries())) {
        if (entry.requestId === request.requestId) {
          this.resolvePendingProposalApproval(propId, null);
        }
      }
    }
  }

  private async handleCompactContext(
    replyWin: Window,
    request: CompactContextRequest,
  ): Promise<void> {
    // Prioritize active chat provider when its native compaction API can actually execute
    // (OpenAI `/responses/compact` at any length, or Claude `compact-2026-01-12` at >= 45k tokens);
    // otherwise prefer the user's Fast / Cheap routed model if configured (FR-1.3).
    const activeProfile = providerStore.getProfile(request.providerId);
    const approxCompactTokens = Math.ceil(
      request.messages.reduce(
        (sum, m) =>
          sum + m.parts.reduce((ps, p) => ps + (p.type === "text" ? p.text.length : 0), 0),
        0,
      ) / 4,
    );
    const canUseNativeApi =
      activeProfile?.category === "openai" ||
      (activeProfile?.category === "claude" && approxCompactTokens >= 45_000);
    const summaries = providerStore.listSummaries();
    const fastResolved = resolveProviderForTask(
      "fast",
      summaries,
      request.providerId,
      providerStore.getTaskRouting(),
      this.getModelsByProviderRecord(),
    );
    const fastBase = fastResolved.profile
      ? providerStore.getProfile(fastResolved.profile.id)
      : null;
    const fastMaterialized =
      fastBase && fastResolved.profile
        ? materializeProfileWithModel(fastBase, fastResolved.profile.model)
        : null;
    const profile = canUseNativeApi ? activeProfile : (fastMaterialized ?? activeProfile);

    if (!profile) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:compactResult",
        requestId: request.requestId,
        ok: false,
        error: "Configure an active LLM provider before compacting context.",
      });
      return;
    }

    // FR-14.2 & NFR-8: Enforce Local-Only Privacy Guardrail before compacting via cloud API
    const compactCtx = detectReadingContext(this.win);
    const compactPrivacy = await evaluatePrivacyForZoteroTargets({
      profile,
      itemKeys: compactCtx.itemKey ? [compactCtx.itemKey] : [],
      touchedCollectionKeys: compactCtx.collectionKey ? [compactCtx.collectionKey] : [],
      libraryID: compactCtx.libraryID,
    });
    if (!compactPrivacy.decision.allowed) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:privacyBlocked",
        blocked: {
          operation: "compaction",
          requestId: request.requestId,
          providerId: profile.id,
          providerName: profile.name,
          reason: compactPrivacy.decision.reason ?? "protected_item",
          matches: compactPrivacy.decision.matches,
          localProviders: compactPrivacy.localProviders,
        },
      });
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:compactResult",
        requestId: request.requestId,
        ok: false,
        aborted: true,
      });
      return;
    }

    const apiKey = providerStore.resolveApiKey(profile.id);
    if (profile.apiKeyRequired !== false && !apiKey) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:compactResult",
        requestId: request.requestId,
        ok: false,
        error: `Missing API key for "${profile.name}".`,
      });
      return;
    }

    const controller = new this.win.AbortController();
    this.activeRequests.set(request.requestId, controller);

    try {
      const targetSummaryCap =
        typeof request.maxContextTokens === "number" && request.maxContextTokens >= 2048
          ? request.maxContextTokens
          : activeProfile?.maxContextTokens ?? profile.maxContextTokens;
      const result = await compactConversationWithProvider({
        profile,
        apiKey,
        messages: request.messages,
        maxContextTokens: targetSummaryCap,
        signal: controller.signal,
        runtime: this.getProviderRuntime(),
      });
      if (result.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:compactResult",
          requestId: request.requestId,
          ok: false,
          aborted: true,
        });
        return;
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:compactResult",
        requestId: request.requestId,
        ok: true,
        summary: result.summary,
        opaqueCompactionPayload: result.opaqueCompactionPayload,
        tokensAfter: result.reportedTokensAfter,
        model: result.model,
        method: result.method,
      });
    } catch (err) {
      logger.error(err, "Failed to compact conversation context");
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:compactResult",
        requestId: request.requestId,
        ok: false,
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      });
    } finally {
      this.activeRequests.delete(request.requestId);
    }
  }

  /**
   * Reads dropped external local file paths (from Gecko `application/x-moz-file` `nsIFile`
   * or `file://` URLs) via `IOUtils.read` and attaches images, PDFs, or text/code files.
   */
  private async handleResolveDroppedFilePaths(replyWin: Window, rawPaths: string[]): Promise<void> {
    if (!rawPaths || rawPaths.length === 0) return;
    const io = (
      globalThis as unknown as {
        IOUtils?: {
          exists: (p: string) => Promise<boolean>;
          read: (p: string) => Promise<Uint8Array>;
          stat?: (p: string) => Promise<{ type?: string; size?: number }>;
        };
      }
    ).IOUtils;
    if (!io) return;

    const MAX_IMG = 4 * 1024 * 1024;
    const MAX_PDF = 25 * 1024 * 1024;
    const MAX_TXT = 2 * 1024 * 1024;
    const MAX_BIN = 15 * 1024 * 1024;
    const skipped: string[] = [];
    const oversized: string[] = [];
    let attachedCount = 0;

    for (const rawPath of rawPaths.slice(0, 10)) {
      const filePath = /^file:\/\//i.test(rawPath)
        ? (decodeFileUrlToLocalPath(rawPath) ?? rawPath)
        : rawPath;
      const fileName = filePath.split(/[\\/]/).pop() || "Dropped file";
      try {
        if (!(await io.exists(filePath))) {
          skipped.push(fileName);
          continue;
        }
        const stat = await io.stat?.(filePath).catch(() => undefined);
        if (stat?.type === "directory") {
          skipped.push(fileName);
          continue;
        }

        const { category, resolvedMime } = classifyExternalFile(fileName);
        if (
          typeof stat?.size === "number" &&
          ((category === "image" && stat.size > MAX_IMG) ||
            (category === "pdf" && stat.size > MAX_PDF) ||
            (category === "binary" && stat.size > MAX_BIN) ||
            ((category === "text" || category === "unsupported") && stat.size > MAX_TXT))
        ) {
          if (category === "unsupported") {
            skipped.push(fileName);
          } else {
            oversized.push(fileName);
          }
          continue;
        }

        const bytes = await io.read(filePath);
        if (bytes.byteLength === 0) {
          skipped.push(fileName);
          continue;
        }

        const effectiveCategory =
          category === "unsupported" && bytes.byteLength <= MAX_TXT && isLikelyTextBytes(bytes)
            ? "text"
            : category;

        if (effectiveCategory === "unsupported") {
          skipped.push(fileName);
          continue;
        }

        if (effectiveCategory === "image") {
          if (bytes.byteLength > MAX_IMG) {
            oversized.push(fileName);
            continue;
          }
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:attachMedia",
            mimeType: resolvedMime,
            dataBase64: encodeBase64(bytes),
            name: fileName,
            caption: fileName,
          });
          attachedCount += 1;
        } else if (effectiveCategory === "pdf") {
          if (bytes.byteLength > MAX_PDF) {
            oversized.push(fileName);
            continue;
          }
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:attachExternalFile",
            file: {
              id: `file-${createUuid().slice(0, 12)}`,
              name: fileName,
              mimeType: "application/pdf",
              kind: "pdf",
              byteSize: bytes.byteLength,
              estimatedTokens: Math.max(400, Math.min(48_000, Math.round(bytes.byteLength / 6))),
              dataBase64: encodeBase64(bytes),
            },
            notice: `Attached external PDF "${fileName}".`,
          });
          attachedCount += 1;
        } else if (effectiveCategory === "text") {
          if (bytes.byteLength > MAX_TXT) {
            oversized.push(fileName);
            continue;
          }
          const textContent = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:attachExternalFile",
            file: {
              id: `file-${createUuid().slice(0, 12)}`,
              name: fileName,
              mimeType: category === "text" ? resolvedMime : "text/plain",
              kind: "text",
              byteSize: bytes.byteLength,
              estimatedTokens: Math.max(20, estimateTokens(textContent)),
              dataBase64: encodeBase64(bytes),
              textContent,
            },
            notice: `Attached external file "${fileName}".`,
          });
          attachedCount += 1;
        } else if (effectiveCategory === "binary") {
          if (bytes.byteLength > MAX_BIN) {
            oversized.push(fileName);
            continue;
          }
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:attachExternalFile",
            file: {
              id: `file-${createUuid().slice(0, 12)}`,
              name: fileName,
              mimeType: resolvedMime,
              kind: "binary",
              byteSize: bytes.byteLength,
              estimatedTokens: 250,
              dataBase64: encodeBase64(bytes),
            },
            notice: `Attached file "${fileName}".`,
          });
          attachedCount += 1;
        }
      } catch (err) {
        logger.debug(`Failed reading dropped local file "${filePath}": ${String(err)}`);
        skipped.push(fileName);
      }
    }

    if (oversized.length > 0) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:saveImageNoteResult",
        ok: false,
        message: `Skipped oversized file${oversized.length === 1 ? "" : "s"}: ${oversized.join(", ")}`,
      });
    } else if (attachedCount === 0 && skipped.length > 0) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:saveImageNoteResult",
        ok: false,
        message: `Unsupported file format (${skipped.join(", ")}). Drop images, PDFs, or text/code documents.`,
      });
    }
  }

  /**
   * Resolves dragged Zotero library items, annotations (highlights, underlines, selected areas,
   * added free-text, sticky notes, ink), PDFs, collections, `data-annotation` HTML, or
   * `zotero://` URIs dropped directly into the chat composer.
   */
  private async handleResolveDroppedItems(
    replyWin: Window,
    payload: {
      rawData: string;
      mimeType?: string;
      html?: string;
      plainText?: string;
      zoteroHtmlAnnotations?: ParsedZoteroHtmlAnnotation[];
      fallbackInspectActiveDrag?: boolean;
    },
  ): Promise<void> {
    if (typeof Zotero === "undefined") return;
    const rawData = payload.rawData ?? "";
    const activeCtx = detectReadingContext(this.win);
    const candidateLibraryIds = Array.from(
      new Set(
        [activeCtx.libraryID, Zotero.Libraries.userLibraryID].filter(
          (id): id is number => typeof id === "number" && Number.isFinite(id),
        ),
      ),
    );
    const attachedKeys = new Set<string>();
    let attachedAny = false;

    const getItemByKey = async (key: string): Promise<Zotero.Item | null> => {
      const normalized = key.trim().toUpperCase();
      if (!normalized) return null;
      for (const libId of candidateLibraryIds) {
        try {
          const found = await Zotero.Items.getByLibraryAndKeyAsync(libId, normalized);
          if (found && !found.deleted) return found;
        } catch {
          // Try next library
        }
      }
      return null;
    };

    const getCollectionByKey = (key: string): Zotero.Collection | null => {
      const normalized = key.trim().toUpperCase();
      if (!normalized) return null;
      for (const libId of candidateLibraryIds) {
        try {
          const col = Zotero.Collections.getByLibraryAndKey(libId, normalized);
          if (col && typeof col === "object" && !col.deleted) return col;
        } catch {
          // Try next library
        }
      }
      return null;
    };

    const getActiveReader = (attachmentKey?: string | null): ZoteroReaderLike | undefined => {
      if (attachmentKey) {
        for (const libId of candidateLibraryIds) {
          try {
            const att = Zotero.Items.getByLibraryAndKey(libId, attachmentKey.trim().toUpperCase());
            if (att && typeof att.id === "number") {
              const matched = findReaderForAttachment(this.win, att.id);
              if (matched) return matched;
            }
          } catch {
            // Try next library
          }
        }
      }
      const selectedTabId = this.win.Zotero_Tabs?.selectedID;
      if (selectedTabId && typeof Zotero.Reader?.getByTabID === "function") {
        const r = Zotero.Reader.getByTabID(selectedTabId) as ZoteroReaderLike | undefined;
        if (r) return r;
      }
      return undefined;
    };

    const readImageFileToBase64 = async (
      filePath?: string | null,
    ): Promise<{ mimeType: string; dataBase64: string } | null> => {
      if (!filePath) return null;
      try {
        const io = (
          globalThis as unknown as {
            IOUtils?: {
              exists: (p: string) => Promise<boolean>;
              read: (p: string) => Promise<Uint8Array>;
            };
          }
        ).IOUtils;
        if (!io || !(await io.exists(filePath))) return null;
        const bytes = await io.read(filePath);
        if (!bytes || bytes.byteLength === 0) return null;
        const { resolvedMime } = classifyExternalFile(filePath);
        return {
          mimeType: resolvedMime.startsWith("image/") ? resolvedMime : "image/png",
          dataBase64: encodeBase64(bytes),
        };
      } catch {
        return null;
      }
    };

    const parseAnnotationPosition = (
      rawPos: unknown,
    ): { pageIndex?: number; rects?: number[][] } | undefined => {
      if (!rawPos) return undefined;
      if (typeof rawPos === "string") {
        try {
          const parsed = JSON.parse(rawPos) as { pageIndex?: number; rects?: number[][] };
          return parsed;
        } catch {
          return undefined;
        }
      }
      if (typeof rawPos === "object") {
        return rawPos as { pageIndex?: number; rects?: number[][] };
      }
      return undefined;
    };

    const attachAreaCrop = async (opts: {
      annItem?: Zotero.Item | null;
      annotationKey?: string;
      attachmentKey?: string | null;
      imageFilePath?: string | null;
      pageIndex?: number;
      rects?: number[][];
      pageLabel?: number | null;
      comment?: string;
    }): Promise<boolean> => {
      const pageNum =
        opts.pageLabel && opts.pageLabel > 0
          ? opts.pageLabel
          : typeof opts.pageIndex === "number"
            ? opts.pageIndex + 1
            : null;
      const caption =
        opts.comment?.trim() ||
        (pageNum ? `Selected area (p. ${pageNum})` : "Selected PDF area");

      // 1. Direct `file://` image path from Zotero HTML `<img src="file://...">`
      const directImg = await readImageFileToBase64(opts.imageFilePath);
      if (directImg) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:attachMedia",
          mimeType: directImg.mimeType,
          dataBase64: directImg.dataBase64,
          name: caption,
          caption,
        });
        attachedAny = true;
        return true;
      }

      // 2. Zotero's built-in cached image file for saved image annotations
      if (opts.annItem) {
        try {
          const annApi = (
            Zotero as unknown as {
              Annotations?: { getCacheImagePath?: (it: Zotero.Item) => string };
            }
          ).Annotations;
          const cachePath = annApi?.getCacheImagePath?.(opts.annItem);
          const cachedImg = await readImageFileToBase64(cachePath);
          if (cachedImg) {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:attachMedia",
              mimeType: cachedImg.mimeType,
              dataBase64: cachedImg.dataBase64,
              name: caption,
              caption,
            });
            attachedAny = true;
            return true;
          }
        } catch (err) {
          logger.debug(`Could not read cached image annotation on drop: ${String(err)}`);
        }
      }

      // 3. Exact rectangle crop from live PDF.js canvas via `captureAnnotationCropImage`
      const reader = getActiveReader(opts.attachmentKey);
      if (reader && (opts.rects?.length || opts.annotationKey)) {
        try {
          const annLike: ReaderAnnotationLike = {
            key: opts.annotationKey,
            type: "image",
            comment: opts.comment,
            position: {
              pageIndex: opts.pageIndex,
              rects: opts.rects,
            },
          };
          const crop = await captureAnnotationCropImage(reader, annLike);
          if (crop) {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:attachMedia",
              ...crop,
              name: caption,
              caption,
            });
            attachedAny = true;
            return true;
          }
        } catch (err) {
          logger.debug(`Canvas area crop failed on drop: ${String(err)}`);
        }
      }

      // 4. Last-resort fallback: active reader viewport image
      const fallbackCrop = captureCurrentReaderPageImage(this.win);
      if (fallbackCrop) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:attachMedia",
          ...fallbackCrop,
          caption,
        });
        attachedAny = true;
        return true;
      }
      return false;
    };

    const attachByItem = async (
      item: Zotero.Item | false | null | undefined,
      imageFilePathHint?: string,
    ) => {
      if (!item || item.deleted || attachedKeys.has(item.key)) return;
      attachedKeys.add(item.key);

      // Dragged Zotero PDF annotation -> handles highlights, underlines, selected areas (image),
      // added free-text (`text`), sticky notes (`note`), and ink annotations!
      if (item.isAnnotation?.()) {
        const annType = String(
          (item as unknown as { annotationType?: string }).annotationType ?? "",
        ).toLowerCase();
        const parentAtt = item.parentItem;
        const paperKey = parentAtt?.parentItem?.key ?? parentAtt?.key ?? null;
        const parsedPos = parseAnnotationPosition(
          (item as unknown as { annotationPosition?: unknown }).annotationPosition,
        );
        const parsedPageLabel = Number.parseInt(String(item.annotationPageLabel ?? ""), 10);
        const pageNumber =
          Number.isFinite(parsedPageLabel) && parsedPageLabel > 0
            ? parsedPageLabel
            : typeof parsedPos?.pageIndex === "number"
              ? parsedPos.pageIndex + 1
              : null;

        if (annType === "image" || annType === "ink") {
          const ok = await attachAreaCrop({
            annItem: item,
            annotationKey: item.key,
            attachmentKey: parentAtt?.key ?? null,
            imageFilePath: imageFilePathHint,
            pageIndex: parsedPos?.pageIndex,
            rects: parsedPos?.rects,
            pageLabel: pageNumber,
            comment: String(item.annotationComment ?? "").trim() || undefined,
          });
          if (ok) return;
        }

        const combinedText = combineAnnotationTextAndComment(
          item.annotationText,
          item.annotationComment,
        );
        if (combinedText) {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:attachSelection",
            text: combinedText,
            pageNumber,
            itemKey: paperKey,
            attachmentKey: parentAtt?.key ?? null,
          });
          attachedAny = true;
          return;
        }
      }

      const mention = buildMentionCandidateFromItem(item);
      if (mention) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:attachMention",
          mention,
          focusInput: true,
        });
        attachedAny = true;
      }
    };

    try {
      // 1. Zotero Reader `text/html` `data-annotation` entries (primary format for Reader drags!)
      const htmlAnnotations =
        payload.zoteroHtmlAnnotations && payload.zoteroHtmlAnnotations.length > 0
          ? payload.zoteroHtmlAnnotations
          : payload.html
            ? parseZoteroHtmlAnnotations(payload.html)
            : [];

      for (const ann of htmlAnnotations.slice(0, 10)) {
        if (ann.annotationKey) {
          const item = await getItemByKey(ann.annotationKey);
          if (item) {
            await attachByItem(item, ann.imageFilePath);
            continue;
          }
        }
        const pageNumFromLabel = Number.parseInt(String(ann.pageLabel ?? ""), 10);
        const pageNumber =
          Number.isFinite(pageNumFromLabel) && pageNumFromLabel > 0
            ? pageNumFromLabel
            : typeof ann.pageIndex === "number"
              ? ann.pageIndex + 1
              : null;

        if (ann.annotationType === "image" || ann.imageFilePath) {
          const ok = await attachAreaCrop({
            annotationKey: ann.annotationKey,
            attachmentKey: ann.attachmentKey ?? null,
            imageFilePath: ann.imageFilePath,
            pageIndex: ann.pageIndex,
            rects: ann.rects,
            pageLabel: pageNumber,
            comment: ann.comment,
          });
          if (ok) continue;
        }

        const combined = combineAnnotationTextAndComment(ann.text, ann.comment);
        if (combined) {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:attachSelection",
            text: combined,
            pageNumber,
            itemKey: activeCtx.itemKey,
            attachmentKey: ann.attachmentKey ?? activeCtx.attachmentKey,
          });
          attachedAny = true;
        }
      }
      if (attachedAny) return;

      // 2. Native Zotero drag-and-drop JSON (`zotero/item`, `zotero/annotation`, `zotero/annotations`,
      //    `application/x-zotero-annotations`, or `application/x-prism-annotation`)
      const trimmedRaw = rawData.trim();
      if (trimmedRaw.startsWith("{") || trimmedRaw.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmedRaw) as unknown;
          const handleJsonAnnotationObj = async (obj: Record<string, unknown>) => {
            const kind = typeof obj.kind === "string" ? obj.kind : undefined;
            const annObj =
              obj.annotation && typeof obj.annotation === "object"
                ? (obj.annotation as Record<string, unknown>)
                : undefined;
            const annType = String(
              obj.type ?? obj.annotationType ?? annObj?.type ?? "",
            ).toLowerCase();
            const pos = parseAnnotationPosition(obj.position ?? annObj?.position);
            const pageIndex =
              typeof obj.pageIndex === "number"
                ? obj.pageIndex
                : typeof pos?.pageIndex === "number"
                  ? pos.pageIndex
                  : undefined;
            const rects = Array.isArray(obj.rects)
              ? (obj.rects as number[][])
              : pos?.rects;
            const attachmentKey =
              typeof obj.attachmentKey === "string" ? obj.attachmentKey : null;
            const directKey = String(
              annObj?.key ?? obj.annotationKey ?? obj.key ?? "",
            ).trim();
            const commentStr = String(obj.comment ?? annObj?.comment ?? "").trim();
            const textStr = String(obj.text ?? annObj?.text ?? "").trim();
            const rawPageLabel = Number.parseInt(
              String(obj.pageLabel ?? annObj?.pageLabel ?? obj.pageNumber ?? ""),
              10,
            );
            const pageNumber =
              Number.isFinite(rawPageLabel) && rawPageLabel > 0
                ? rawPageLabel
                : typeof pageIndex === "number"
                  ? pageIndex + 1
                  : null;

            if (kind === "image_crop" || annType === "image") {
              if (typeof obj.dataBase64 === "string" && obj.dataBase64.length > 0) {
                this.postToWindow(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:attachMedia",
                  mimeType: typeof obj.mimeType === "string" ? obj.mimeType : "image/png",
                  dataBase64: obj.dataBase64,
                  name: typeof obj.name === "string" ? obj.name : "Framed PDF figure",
                  caption:
                    typeof obj.caption === "string"
                      ? obj.caption
                      : typeof obj.name === "string"
                        ? obj.name
                        : "Framed PDF figure",
                  pdfCropRef: obj.pdfCropRef as
                    | {
                        attachmentKey: string;
                        pageIndex: number;
                        rect: [number, number, number, number];
                      }
                    | undefined,
                });
                attachedAny = true;
                return;
              }
              if (directKey) {
                const item = await getItemByKey(directKey);
                if (item) {
                  await attachByItem(item);
                  if (attachedAny) return;
                }
              }
              await attachAreaCrop({
                annotationKey: directKey || undefined,
                attachmentKey,
                pageIndex,
                rects,
                pageLabel: pageNumber,
                comment: commentStr || undefined,
              });
              return;
            }

            if (directKey) {
              const item = await getItemByKey(directKey);
              if (item) {
                await attachByItem(item);
                return;
              }
            }

            const combined = combineAnnotationTextAndComment(textStr, commentStr);
            if (combined) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:attachSelection",
                text: combined,
                pageNumber,
                itemKey: activeCtx.itemKey,
                attachmentKey: attachmentKey ?? activeCtx.attachmentKey,
              });
              attachedAny = true;
            }
          };

          if (Array.isArray(parsed)) {
            for (const entry of parsed.slice(0, 10)) {
              if (entry && typeof entry === "object") {
                await handleJsonAnnotationObj(entry as Record<string, unknown>);
              } else if (typeof entry === "number" || typeof entry === "string") {
                const num = Number(entry);
                if (Number.isFinite(num) && num > 0) {
                  await attachByItem(Zotero.Items.get(num));
                } else if (typeof entry === "string" && entry.trim()) {
                  await attachByItem(await getItemByKey(entry));
                }
              }
            }
          } else if (parsed && typeof parsed === "object") {
            const rec = parsed as Record<string, unknown>;
            if (Array.isArray(rec.annotations)) {
              for (const entry of rec.annotations.slice(0, 10)) {
                if (entry && typeof entry === "object") {
                  await handleJsonAnnotationObj(entry as Record<string, unknown>);
                }
              }
            } else {
              await handleJsonAnnotationObj(rec);
            }
            const idList = Array.isArray(rec.itemIDs)
              ? rec.itemIDs
              : Array.isArray(rec.ids)
                ? rec.ids
                : Array.isArray(rec.keys)
                  ? rec.keys
                  : [];
            for (const rawId of idList.slice(0, 10)) {
              const num = Number(rawId);
              if (Number.isFinite(num) && num > 0) {
                await attachByItem(Zotero.Items.get(num));
              } else if (typeof rawId === "string" && rawId.trim()) {
                await attachByItem(await getItemByKey(rawId));
              }
            }
          }
          if (attachedAny) return;
        } catch {
          // Fall through to URI/key parsing
        }
      }

      // 3. `zotero://` URIs (prioritizing `?annotation=<KEY>` over parent `items/<KEY>`)
      const combinedUris = [rawData, payload.html ?? "", payload.plainText ?? ""]
        .filter(Boolean)
        .join("\n");
      const uriTargets = parseZoteroUriTargets(combinedUris);
      for (const annKey of uriTargets.annotationKeys.slice(0, 10)) {
        await attachByItem(await getItemByKey(annKey));
      }
      for (const itemKey of uriTargets.itemKeys.slice(0, 10)) {
        await attachByItem(await getItemByKey(itemKey));
      }
      for (const colKey of uriTargets.collectionKeys.slice(0, 10)) {
        const col = getCollectionByKey(colKey);
        if (col) {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:attachMention",
            mention: buildMentionCandidateFromCollection(col),
            focusInput: true,
          });
          attachedKeys.add(colKey);
          attachedAny = true;
        }
      }
      if (attachedAny) return;

      // 4. Comma/newline-separated numeric item IDs (Zotero library tree drag format)
      if (/^\s*\d+(?:[\s,]+\d+)*\s*$/.test(trimmedRaw)) {
        for (const token of trimmedRaw.split(/[\s,]+/).slice(0, 10)) {
          const num = Number(token);
          if (Number.isFinite(num) && num > 0) {
            await attachByItem(Zotero.Items.get(num));
          }
        }
        if (attachedAny) return;
      }

      // 5. Fallback plain text (e.g. Zotero drag whose HTML wasn't in the DB yet)
      const fallbackText = (payload.plainText ?? "").trim();
      if (fallbackText) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:attachSelection",
          text: fallbackText,
          pageNumber: extractPageNumberFromText(fallbackText) ?? activeCtx.currentPage ?? null,
          itemKey: activeCtx.itemKey,
          attachmentKey: activeCtx.attachmentKey,
        });
        attachedAny = true;
        return;
      }

      // 6. Cross-principal Gecko fallback: if a drag came from Zotero's active PDF Reader
      //    and Gecko stripped the cross-frame `DataTransfer`, inspect the reader's live selection
      //    or currently selected annotation(s)!
      if (payload.fallbackInspectActiveDrag) {
        const reader = getActiveReader(activeCtx.attachmentKey);
        const selectedIds =
          ((reader as unknown as { _state?: { selectedAnnotationIDs?: string[] } })?._state
            ?.selectedAnnotationIDs ?? []);
        for (const annId of selectedIds.slice(0, 5)) {
          await attachByItem(await getItemByKey(annId));
        }
        if (attachedAny) return;

        const viewerWin = getReaderPdfViewerWindow(reader);
        const liveSel = viewerWin?.getSelection?.()?.toString?.()?.trim();
        if (liveSel) {
          const pageInfo = getReaderPageInfo(reader);
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:attachSelection",
            text: liveSel,
            pageNumber: pageInfo.currentPage ?? activeCtx.currentPage ?? null,
            itemKey: activeCtx.itemKey,
            attachmentKey: activeCtx.attachmentKey,
          });
          attachedAny = true;
          return;
        }
      }

      if (!attachedAny) {
        logger.debug(
          `Dropped payload produced no attachable items (mimeType=${payload.mimeType ?? "none"}, rawLen=${rawData.length}, htmlLen=${payload.html?.length ?? 0}).`,
        );
      }
    } catch (err) {
      logger.debug(`Dropped Zotero payload resolution skipped: ${String(err)}`);
    }
  }

  private findActiveStreamByStoreKey(storeKey: string): ActiveStreamState | null {
    for (const run of this.activeStreams.values()) {
      if (run.storeKey === storeKey) {
        return run;
      }
    }
    return null;
  }

  private queueBackgroundStreamSave(storeKey: string, task: () => Promise<void>): void {
    const prev = this.pendingStreamSaves.get(storeKey) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(task)
      .catch((err) => {
        logger.error(err, `Failed to persist background stream result for ${storeKey}`);
      });
    this.pendingStreamSaves.set(storeKey, next);
    void next.finally(() => {
      if (this.pendingStreamSaves.get(storeKey) === next) {
        this.pendingStreamSaves.delete(storeKey);
      }
    });
  }

  private queueCoalescedStreamDelta(
    replyWin: Window,
    requestId: string,
    storeKey: string | undefined,
    chunk: { textDelta?: string; reasoningDelta?: string },
  ): void {
    let buf = this.pendingDeltaBuffers.get(requestId);
    if (!buf) {
      buf = {
        replyWin,
        storeKey,
        textDelta: "",
        reasoningDelta: "",
        timer: null,
      };
      this.pendingDeltaBuffers.set(requestId, buf);
    }
    if (chunk.textDelta) buf.textDelta += chunk.textDelta;
    if (chunk.reasoningDelta) buf.reasoningDelta += chunk.reasoningDelta;

    if (buf.timer === null) {
      buf.timer = this.win.setTimeout(() => {
        this.flushCoalescedStreamDelta(requestId);
      }, 40);
    }
  }

  private flushCoalescedStreamDelta(requestId: string): void {
    const buf = this.pendingDeltaBuffers.get(requestId);
    if (!buf) return;
    if (buf.timer !== null) {
      this.win.clearTimeout(buf.timer);
      buf.timer = null;
    }
    const textDelta = buf.textDelta;
    const reasoningDelta = buf.reasoningDelta;
    buf.textDelta = "";
    buf.reasoningDelta = "";
    if (!textDelta && !reasoningDelta) return;
    this.broadcastStreamMessage(
      buf.replyWin,
      {
        channel: BRIDGE_CHANNEL,
        type: "host:streamDelta",
        requestId,
        ...(textDelta ? { textDelta } : {}),
        ...(reasoningDelta ? { reasoningDelta } : {}),
      },
      buf.storeKey,
    );
  }

  private clearCoalescedStreamDelta(requestId: string): void {
    const buf = this.pendingDeltaBuffers.get(requestId);
    if (!buf) return;
    if (buf.timer !== null) {
      this.win.clearTimeout(buf.timer);
    }
    this.pendingDeltaBuffers.delete(requestId);
  }

  private broadcastStreamMessage(
    replyWin: Window,
    message: HostToUiMessage,
    targetStoreKey?: string,
  ): void {
    const delivered = new Set<Window>();
    const currentSlot = this.getCurrentSlot();
    for (const slot of this.slots.values()) {
      const win = slot.iframe?.contentWindow;
      if (!slot.uiReady || !win) continue;
      // When targetStoreKey is known, skip slots viewing a different paper or inactive hidden slots
      // so background concurrent agents never wake unrelated iframes with cross-iframe postMessages.
      if (targetStoreKey && slot.loadedStoreKey && slot.loadedStoreKey !== targetStoreKey) {
        continue;
      }
      const isVisible =
        slot.active && slot === currentSlot && !this.isSlotPaneCollapsed(slot);
      if (targetStoreKey && !isVisible && message.type === "host:streamDelta") {
        slot.missedLiveStreamDeltas = true;
        continue;
      }
      delivered.add(win);
      this.postToWindow(win, message);
    }
    if (replyWin && !delivered.has(replyWin)) {
      const replySlot = this.findSlotByWindow(replyWin);
      if (!replySlot) {
        this.postToWindow(replyWin, message);
      }
    }
  }

  /**
   * Persists a finalized proposal status (`committed` / `rejected` / `undone` / recovered `pending`)
   * directly into its originating `PaperChatStore` on the host side so switching papers or collections
   * while an import/mutation is running never leaves the Approval Card stuck in `"applying"`.
   */
  private persistProposalResultToStore(
    replyWin: Window,
    proposal: ApprovalProposal,
    target: {
      storeKey?: string;
      scope?: "paper" | "collection" | "library";
      libraryID?: number;
    },
  ): void {
    if (proposal.status === "applying") return;
    const storeKey = target.storeKey?.trim();
    if (!storeKey) return;
    const scope = target.scope ?? (storeKey === WORKSPACE_STORE_KEY ? "library" : "paper");

    this.queueBackgroundStreamSave(storeKey, async () => {
      const storageMode = this.getStorageMode();
      const loaded = await chatStoreManager.loadStore(
        storeKey,
        scope,
        storageMode,
        target.libraryID,
        { hydrateMedia: "none" },
      );
      const { store: nextStore, changed } = replaceProposalInStore(loaded.store, proposal);
      if (changed) {
        chatStoreManager.scheduleSave(
          nextStore,
          storageMode,
          [],
          false,
          (status) => {
            this.broadcastStreamMessage(
              replyWin,
              {
                channel: BRIDGE_CHANNEL,
                type: "host:chatSyncStatus",
                status,
              },
              storeKey,
            );
          },
          target.libraryID,
        );
      }
    });
  }

  private async handleLoadChatStore(
    replyWin: Window,
    storeKey: string,
    scope: "paper" | "collection" | "library",
  ): Promise<void> {
    const loadSeq = (this.loadStoreSeqByWin.get(replyWin) ?? 0) + 1;
    this.loadStoreSeqByWin.set(replyWin, loadSeq);
    try {
      const pendingSave = this.pendingStreamSaves.get(storeKey);
      if (pendingSave) {
        await pendingSave;
      }
      if (this.loadStoreSeqByWin.get(replyWin) !== loadSeq) {
        return;
      }
      const storageMode = this.getStorageMode();
      const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
      const { store, mergedConflict, mediaDataUrls } = await chatStoreManager.loadStore(
        storeKey,
        scope,
        storageMode,
        ctx.libraryID,
        { hydrateMedia: "active-visuals" },
      );
      if (this.loadStoreSeqByWin.get(replyWin) !== loadSeq) {
        return;
      }
      const activeRun = this.findActiveStreamByStoreKey(storeKey);
      const streamHydrated = activeRun ? overlayActiveStreamOnStore(store, activeRun) : store;
      const reconciled = reconcileStoreProposals(streamHydrated, (proposalId) => ({
        live: libraryMutationManager.getLatestProposal(proposalId),
        inFlight: libraryMutationManager.isProposalInFlight(proposalId),
      }));
      if (reconciled.needsPersist) {
        chatStoreManager.scheduleSave(
          reconciled.store,
          storageMode,
          [],
          false,
          undefined,
          ctx.libraryID,
        );
      }
      const slotForReply = this.findSlotByWindow(replyWin);
      if (slotForReply) {
        slotForReply.loadedStoreKey = storeKey;
        slotForReply.loadedScope = scope;
        slotForReply.loadedLibraryID = ctx.libraryID;
        slotForReply.hydratedMediaKeys = new Set(Object.keys(mediaDataUrls));
        slotForReply.missedLiveStreamDeltas = false;
        slotForReply.lastStoreFingerprint = this.computeStoreFingerprint(
          reconciled.store,
          slotForReply.hydratedMediaKeys,
        );
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:chatStoreLoaded",
        store: reconciled.store,
        storageMode,
        mergedConflict,
        mediaDataUrls,
        activeStream: activeRun ? toActiveStreamSnapshot(activeRun) : null,
      });
    } catch (err) {
      logger.error(err, `Failed to load chat store for ${storeKey}`);
    }
  }

  private async handleExportChat(
    replyWin: Window,
    request: import("../core/types").ChatExportRequest,
  ): Promise<void> {
    const ctx = detectReadingContext(this.win);
    const result = await chatStoreManager.exportSession(
      this.win,
      request,
      this.getStorageMode(),
      ctx.libraryID,
    );
    this.postToWindow(replyWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:chatExportResult",
      result,
    });
  }

  private abortChatRequest(requestId: string): void {
    const controller = this.activeRequests.get(requestId);
    if (controller) {
      controller.abort();
      this.activeRequests.delete(requestId);
    }
    this.activeStreams.delete(requestId);
    for (const [clarId, entry] of Array.from(this.pendingClarifications.entries())) {
      if (entry.request.requestId === requestId) {
        this.resolvePendingClarification(clarId, "cancelled", []);
      }
    }
    for (const [propId, entry] of Array.from(this.pendingProposalApprovals.entries())) {
      if (entry.requestId === requestId) {
        this.resolvePendingProposalApproval(propId, null);
      }
    }
  }

  private syncProposalIntoActiveStreams(proposal: ApprovalProposal): void {
    for (const run of this.activeStreams.values()) {
      if (run.proposals.some((p) => p.id === proposal.id)) {
        run.proposals = upsertProposalList(run.proposals, proposal);
      }
    }
  }

  private resolvePendingProposalApproval(
    proposalId: string,
    proposal: ApprovalProposal | null,
  ): void {
    const entry = this.pendingProposalApprovals.get(proposalId);
    if (!entry) return;
    this.pendingProposalApprovals.delete(proposalId);
    if (proposal && entry.streamRun) {
      entry.streamRun.proposals = upsertProposalList(entry.streamRun.proposals, proposal);
    }
    entry.resolve(proposal);
  }

  private resolvePendingClarification(
    clarificationId: string,
    status: "answered" | "skipped" | "cancelled",
    rawAnswers: ClarificationAnswer[],
  ): void {
    const entry = this.pendingClarifications.get(clarificationId);
    if (!entry) return;
    this.pendingClarifications.delete(clarificationId);

    const normalizedAnswers =
      status === "answered"
        ? normalizeClarificationAnswers(entry.request, rawAnswers).answers
        : [];
    const updated: ClarificationRequest = {
      ...entry.request,
      status,
      answers: normalizedAnswers.length > 0 ? normalizedAnswers : undefined,
      updatedAt: Date.now(),
    };
    if (entry.streamRun) {
      entry.streamRun.clarifications = upsertClarificationList(
        entry.streamRun.clarifications,
        updated,
      );
    }
    this.broadcastStreamMessage(entry.replyWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:clarificationUpdated",
      clarification: updated,
    });
    entry.resolve({
      id: updated.id,
      status,
      answers: normalizedAnswers,
    });
  }

  private getResearchPersona(): ResearchPersonaConfig {
    return parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
  }

  private getUiLocale(): UiLocalePreference {
    return sanitizeUiLocalePreference(getPref<string>("uiLocale", "auto"));
  }

  private getResolvedUiLocale(): ResolvedUiLocale {
    return resolveUiLocale(this.getUiLocale(), this.getZoteroLocale());
  }

  private getZoteroLocale(): string {
    try {
      if (typeof Zotero !== "undefined") {
        const loc = (Zotero as unknown as { locale?: string }).locale;
        if (typeof loc === "string" && loc.trim()) return loc.trim();
      }
    } catch {
      // Fallback below
    }
    return "en-US";
  }

  private getStarterPrompts(): StarterPromptItem[] {
    return parseStarterPromptsPref(getPref<string>("starterPrompts", "[]"));
  }

  private getLibraryActions(): LibraryContextActionsConfig {
    return parseLibraryActionsPref(getPref<string>("libraryActions", ""));
  }

  private getPinnedModels(): import("../core/types").PinnedModelRoute[] {
    const raw = parsePinnedModelsPref(getPref<string>("pinnedModels", "[]"));
    return reconcilePinnedModelsWithProviders(raw, providerStore.listProfiles());
  }

  private async handleExportSettingsBackup(replyWin: Window): Promise<void> {
    try {
      const allSkills = await skillsManager.listSkills();
      const backup = buildSecretFreeSettingsBackup({
        version: Zotero.Prism?.data.info?.version ?? "1.0.0",
        providers: providerStore.listProfiles(),
        activeProviderId: providerStore.getActiveProviderId(),
        taskRouting: providerStore.getTaskRouting(),
        effortByProvider: providerStore.getEffortByProvider(),
        pinnedModels: this.getPinnedModels(),
        preferences: {
          storageMode: this.getStorageMode(),
          fontSize: this.getFontSize(),
          uiFontSize: this.getUiFontSize(),
          toggleShortcut: this.getToggleShortcut(),
          maxToolSteps: this.getMaxToolSteps(),
          showCostEstimates: this.getShowCostEstimates(),
          autoCompactEnabled: this.getAutoCompactEnabled(),
          autoCompactThresholdPct: this.getAutoCompactThresholdPct(),
          skillRibbonVisible: this.getSkillRibbonVisible(),
          skillRibbonLayout: this.getSkillRibbonLayout(),
          enableItemPaneBrief: this.getEnableItemPaneBrief(),
          autoGenerateBriefOnSelect: this.getAutoGenerateBriefOnSelect(),
          sendWhileStreamingMode: this.getSendWhileStreamingMode(),
          enableProviderNativeTools: this.getEnableProviderNativeTools(),
          enablePromptCaching: this.getEnablePromptCaching(),
          excludeReferencesFromRag: this.getExcludeReferencesFromRag(),
          autoTaskRouting: this.getAutoTaskRouting(),
          uiLocale: this.getUiLocale(),
          monthlySpendAlertUsd: usageLedgerManager.getMonthlyAlertUsd(),
          autoCheckUpdates: updateCheckerHost.isAutoCheckEnabled(),
          autoErrorReporting: errorReporterHost.isEnabled(),
        },
        researchPersona: this.getResearchPersona(),
        starterPrompts: this.getStarterPrompts(),
        libraryActions: this.getLibraryActions(),
        tagTaxonomy: tagTaxonomyManager.loadConfig(),
        privacyGuard: getPrivacyGuardConfig(),
        agentApprovalPolicy: this.getAgentApprovalPolicy(),
        inboundMcpMode: inboundMcpServer.getStatus().mode,
        externalMcpServers: mcpClientManager.listServers(),
        allSkills,
        webAiHandoff: this.getWebAiHandoffConfig(),
      });

      const saved = await promptSaveFileCrossVersion(replyWin, {
        title: "Export Prism Settings Backup (Secret-Free)",
        defaultFileName: "prism-settings-backup.json",
        defaultExtension: "json",
        filterLabel: "JSON Files (*.json)",
        filterPattern: "*.json",
        data: JSON.stringify(backup, null, 2),
      });

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:settingsBackupExportResult",
        ok: saved.ok,
        message: saved.ok
          ? `${saved.message} (API keys & tokens strictly excluded.)`
          : saved.message,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:settingsBackupExportResult",
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  private async handlePickSettingsBackupFile(replyWin: Window): Promise<void> {
    try {
      const opened = await promptOpenTextFileCrossVersion(replyWin, {
        title: "Import Prism Settings Backup (JSON)",
        filterLabel: "JSON Files (*.json)",
        filterPattern: "*.json",
      });
      if (!opened.ok || !opened.text) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:settingsBackupPreview",
          ok: false,
          message: opened.message,
        });
        return;
      }

      const parsed = parseSettingsBackup(opened.text);
      if (!parsed.ok) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:settingsBackupPreview",
          ok: false,
          message: parsed.error,
        });
        return;
      }

      const summaries = providerStore.listSummaries();
      const allSkills = await skillsManager.listSkills();
      const preview = buildSettingsBackupImportPreview(parsed.backup, {
        existingProviderIds: summaries.map((p) => p.id),
        existingProviderIdsWithKeys: summaries.filter((p) => p.hasApiKey).map((p) => p.id),
        existingSkillIds: allSkills.map((s) => s.id),
        existingMcpServerIds: mcpClientManager.listServers().map((s) => s.id),
      });

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:settingsBackupPreview",
        ok: true,
        rawJson: opened.text,
        preview,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:settingsBackupPreview",
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  private async handleApplySettingsBackup(replyWin: Window, rawJson: string): Promise<void> {
    try {
      const parsed = parseSettingsBackup(rawJson);
      if (!parsed.ok) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:settingsBackupImportResult",
          ok: false,
          message: parsed.error,
        });
        return;
      }

      const backup = parsed.backup;
      const existingProfiles = providerStore.listProfiles();
      const { merged, addedIds, idRemap } = mergeImportedProviders(
        existingProfiles,
        backup.providers,
      );

      const remappedRouting: TaskRoutingConfig = { ...providerStore.getTaskRouting() };
      for (const [role, rawVal] of Object.entries(backup.taskRouting)) {
        const parsedRoute = parseTaskRouteValue(rawVal);
        if (parsedRoute) {
          const nextId = idRemap[parsedRoute.profileId] ?? parsedRoute.profileId;
          remappedRouting[role as keyof TaskRoutingConfig] = encodeTaskRouteValue(
            nextId,
            parsedRoute.model,
          );
        }
      }
      const remappedEfforts: Record<string, ReasoningEffort> = {
        ...providerStore.getEffortByProvider(),
      };
      for (const [pid, eff] of Object.entries(backup.effortByProvider)) {
        remappedEfforts[idRemap[pid] ?? pid] = eff;
      }
      const remappedActive =
        backup.activeProviderId ? (idRemap[backup.activeProviderId] ?? backup.activeProviderId) : null;

      providerStore.applyImportedMetadata(merged, remappedActive, remappedRouting, remappedEfforts);

      // Apply non-secret preferences
      setPref("storageMode", backup.preferences.storageMode);
      setPref("fontSize", backup.preferences.fontSize);
      setPref("uiFontSize", backup.preferences.uiFontSize);
      setPref("toggleShortcut", backup.preferences.toggleShortcut);
      setPref("maxToolSteps", backup.preferences.maxToolSteps);
      setPref("showCostEstimates", backup.preferences.showCostEstimates);
      setPref("autoCompactEnabled", backup.preferences.autoCompactEnabled);
      setPref(
        "autoCompactThresholdPct",
        clampAutoCompactThresholdPct(backup.preferences.autoCompactThresholdPct),
      );
      if (typeof backup.preferences.skillRibbonVisible === "boolean") {
        setPref("skillRibbonVisible", backup.preferences.skillRibbonVisible);
      }
      if (backup.preferences.skillRibbonLayout) {
        setPref(
          "skillRibbonLayout",
          backup.preferences.skillRibbonLayout === "wrap" ? "wrap" : "scroll",
        );
      }
      if (typeof backup.preferences.enableItemPaneBrief === "boolean") {
        setPref("enableItemPaneBrief", backup.preferences.enableItemPaneBrief);
      }
      if (typeof backup.preferences.autoGenerateBriefOnSelect === "boolean") {
        setPref("autoGenerateBriefOnSelect", backup.preferences.autoGenerateBriefOnSelect);
      }
      if (backup.preferences.sendWhileStreamingMode) {
        setPref(
          "sendWhileStreamingMode",
          sanitizeSendWhileStreamingMode(backup.preferences.sendWhileStreamingMode),
        );
      }
      setPref("enableProviderNativeTools", backup.preferences.enableProviderNativeTools);
      setPref("enablePromptCaching", backup.preferences.enablePromptCaching);
      if (typeof backup.preferences.excludeReferencesFromRag === "boolean") {
        setPref("excludeReferencesFromRag", backup.preferences.excludeReferencesFromRag);
      }
      if (typeof backup.preferences.autoTaskRouting === "boolean") {
        setPref("autoTaskRouting", backup.preferences.autoTaskRouting);
      }
      setPref("uiLocale", backup.preferences.uiLocale);
      setPref("researchPersona", JSON.stringify(backup.researchPersona));
      setPref("starterPrompts", JSON.stringify(backup.starterPrompts));
      if (backup.libraryActions) {
        setPref("libraryActions", serializeLibraryActionsPref(backup.libraryActions));
      }
      if (backup.tagTaxonomy) {
        const savedTaxonomy = tagTaxonomyManager.saveConfig(backup.tagTaxonomy);
        this.broadcastTagTaxonomy(savedTaxonomy);
      }
      if (backup.pinnedModels) {
        const remappedPinned = sanitizePinnedModels(
          backup.pinnedModels.map((entry) => ({
            ...entry,
            providerId: idRemap[entry.providerId] ?? entry.providerId,
          })),
        );
        setPref("pinnedModels", JSON.stringify(remappedPinned));
      }
      if (typeof backup.preferences.monthlySpendAlertUsd === "number") {
        usageLedgerManager.setMonthlyAlertUsd(backup.preferences.monthlySpendAlertUsd);
      }
      if (typeof backup.preferences.autoCheckUpdates === "boolean") {
        setPref("autoCheckUpdates", backup.preferences.autoCheckUpdates);
      }
      if (typeof backup.preferences.autoErrorReporting === "boolean") {
        errorReporterHost.setEnabled(backup.preferences.autoErrorReporting);
      }
      if (backup.privacyGuard) {
        savePrivacyGuardConfig(backup.privacyGuard);
      }
      if (backup.agentApprovalPolicy) {
        setPref(
          "agentApprovalPolicy",
          JSON.stringify(sanitizeAgentApprovalPolicy(backup.agentApprovalPolicy)),
        );
      }

      // Apply ecosystem configs without wiping existing local MCP auth tokens
      inboundMcpServer.setMode(backup.ecosystem.inboundMcpMode);
      for (const server of backup.ecosystem.externalMcpServers) {
        await mcpClientManager.saveServer({ server });
      }
      for (const skill of backup.ecosystem.userSkills) {
        await skillsManager.saveSkill(skill);
      }
      for (const builtinId of backup.ecosystem.disabledBuiltinSkillIds) {
        await skillsManager.toggleSkill(builtinId, false);
      }
      if (backup.ecosystem.webAiHandoff) {
        setPref(
          "webAiHandoff",
          JSON.stringify(sanitizeWebAiHandoffConfig(backup.ecosystem.webAiHandoff)),
        );
      }

      this.refreshSidenavTooltips();
      void cleanupGeminiExplicitCaches({ fetchImpl: this.getNonStreamingFetch() });
      this.broadcastProviders();
      void this.broadcastEcosystemState();

      const keyHint =
        addedIds.length > 0
          ? ` Remember to enter local API keys for ${addedIds.length} newly imported provider${addedIds.length === 1 ? "" : "s"} in API Providers.`
          : "";
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:settingsBackupImportResult",
        ok: true,
        message: `Settings backup restored cleanly.${keyHint}`,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:settingsBackupImportResult",
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  private getLibraryCollectionsSnapshot(libraryID?: number): LibraryCollectionOption[] {
    try {
      const targetLibId = libraryID ?? Zotero.Libraries.userLibraryID;
      const rawCols = Zotero.Collections.getByLibrary(targetLibId, true) ?? [];
      const tree = buildCollectionPaths(
        rawCols
          .filter((c) => c && !c.deleted)
          .map((c) => {
            const parentCol = c.parentID ? Zotero.Collections.get(c.parentID) : false;
            return {
              id: c.id,
              key: c.key,
              name: c.name,
              parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
            };
          }),
      );
      return tree
        .map((c) => ({ key: c.key, name: c.name, path: c.path }))
        .sort((a, b) => a.path.localeCompare(b.path));
    } catch {
      return [];
    }
  }

  private broadcastProviders(): void {
    const context = detectReadingContext(this.win);
    const payload: HostToUiMessage = {
      channel: BRIDGE_CHANNEL,
      type: "host:providersUpdated",
      providers: providerStore.listSummaries(),
      activeProviderId: providerStore.getActiveProviderId(),
      taskRouting: providerStore.getTaskRouting(),
      effortByProvider: providerStore.getEffortByProvider(),
      modelsByProvider: this.getModelsByProviderRecord(),
      storageMode: this.getStorageMode(),
      fontSize: this.getFontSize(),
      uiFontSize: this.getUiFontSize(),
      maxToolSteps: this.getMaxToolSteps(),
      showCostEstimates: this.getShowCostEstimates(),
      autoCompactEnabled: this.getAutoCompactEnabled(),
      autoCompactThresholdPct: this.getAutoCompactThresholdPct(),
      skillRibbonVisible: this.getSkillRibbonVisible(),
      skillRibbonLayout: this.getSkillRibbonLayout(),
      enableItemPaneBrief: this.getEnableItemPaneBrief(),
      autoGenerateBriefOnSelect: this.getAutoGenerateBriefOnSelect(),
      sendWhileStreamingMode: this.getSendWhileStreamingMode(),
      enableProviderNativeTools: this.getEnableProviderNativeTools(),
      enablePromptCaching: this.getEnablePromptCaching(),
      excludeReferencesFromRag: this.getExcludeReferencesFromRag(),
      autoTaskRouting: this.getAutoTaskRouting(),
      researchPersona: this.getResearchPersona(),
      libraryCollections: this.getLibraryCollectionsSnapshot(context.libraryID),
      uiLocale: this.getUiLocale(),
      zoteroLocale: this.getZoteroLocale(),
      starterPrompts: this.getStarterPrompts(),
      libraryActions: this.getLibraryActions(),
      tagTaxonomy: tagTaxonomyManager.loadConfig(),
      monthlySpendAlertUsd: usageLedgerManager.getMonthlyAlertUsd(),
      privacyGuard: getPrivacyGuardConfig(),
      agentApprovalPolicy: this.getAgentApprovalPolicy(),
      spendDashboard: usageLedgerManager.getSnapshotSync(),
      updateState: updateCheckerHost.getState(Zotero.Prism?.data.info?.version ?? "1.0.0"),
      feedbackMeta: buildFeedbackMetaSnapshot({
        prismVersion: Zotero.Prism?.data.info?.version ?? "2.0.0",
        platform: detectPlatform(),
        uiLocale: resolveUiLocale(this.getUiLocale(), this.getZoteroLocale()),
        zoteroLocale: this.getZoteroLocale(),
        activeProviderCategory: (() => {
          const pid = providerStore.getActiveProviderId();
          return pid ? providerStore.getProfile(pid)?.category : undefined;
        })(),
        autoErrorReporting: errorReporterHost.getSnapshot(),
      }),
      hasCompletedTour: getPref<boolean>("hasCompletedTour", false),
      toggleShortcut: this.getToggleShortcut(),
      pinnedModels: this.getPinnedModels(),
    };
    for (const slot of this.slots.values()) {
      if (slot.uiReady) {
        this.postToSlot(slot, payload);
      }
    }
    const settingsWin = this.getSettingsWindow();
    if (settingsWin) {
      this.postToWindow(settingsWin, payload);
    }
    const historyWin = this.getHistoryWindow();
    if (historyWin) {
      this.postToWindow(historyWin, payload);
    }
    const extractionWin = this.getExtractionWindow();
    if (extractionWin) {
      this.postToWindow(extractionWin, payload);
    }
    const extractionViewerWin = this.getExtractionViewerWindow();
    if (extractionViewerWin) {
      this.postToWindow(extractionViewerWin, payload);
    }
    const graphWin = this.getGraphWindow();
    if (graphWin) {
      this.postToWindow(graphWin, payload);
    }
    const slidesWin = this.getSlidesWindow();
    if (slidesWin) {
      this.postToWindow(slidesWin, payload);
    }
    const benchmarkWin = this.getBenchmarkWindow();
    if (benchmarkWin) {
      this.postToWindow(benchmarkWin, payload);
    }
    const fieldPulseWin = this.getFieldPulseWindow();
    if (fieldPulseWin) {
      this.postToWindow(fieldPulseWin, payload);
    }
    const canvasWin = this.getCanvasWindow();
    if (canvasWin) {
      this.postToWindow(canvasWin, payload);
    }
    const previewWin = this.getPreviewWindow();
    if (previewWin) {
      this.postToWindow(previewWin, payload);
    }
    const updatePromptWin = this.getUpdatePromptWindow();
    if (updatePromptWin) {
      this.postToWindow(updatePromptWin, payload);
    }
    this.broadcastSemanticIndexStatus();
  }

  private broadcastSpendDashboard(dashboard: SpendDashboardSnapshot): void {
    const payload: HostToUiMessage = {
      channel: BRIDGE_CHANNEL,
      type: "host:spendDashboardUpdated",
      dashboard,
    };
    const settingsWin = this.getSettingsWindow();
    if (settingsWin) {
      this.postToWindow(settingsWin, payload);
    }
    for (const slot of this.slots.values()) {
      if (slot.uiReady) {
        this.postToSlot(slot, payload);
      }
    }
  }

  private broadcastUpdateStatus(state: UpdateCheckState): void {
    const payload: HostToUiMessage = {
      channel: BRIDGE_CHANNEL,
      type: "host:updateStatus",
      state,
    };
    const settingsWin = this.getSettingsWindow();
    if (settingsWin) {
      this.postToWindow(settingsWin, payload);
    }
    const updatePromptWin = this.getUpdatePromptWindow();
    if (updatePromptWin) {
      this.postToWindow(updatePromptWin, payload);
    }
    for (const slot of this.slots.values()) {
      if (slot.uiReady) {
        this.postToSlot(slot, payload);
      }
    }
  }

  private broadcastSemanticIndexStatus(): void {
    const ctx = detectReadingContext(this.win);
    const status = semanticIndexManager.getStatusSync({
      key: ctx.itemKey,
      title: ctx.title,
      libraryID: ctx.libraryID,
    });
    const payload: HostToUiMessage = {
      channel: BRIDGE_CHANNEL,
      type: "host:semanticIndexStatus",
      status,
    };
    const settingsWin = this.getSettingsWindow();
    if (settingsWin) {
      this.postToWindow(settingsWin, payload);
    }
    for (const slot of this.slots.values()) {
      if (slot.uiReady) {
        this.postToSlot(slot, payload);
      }
    }
  }

  private getWebAiHandoffConfig(): WebAiHandoffConfig {
    return parseWebAiHandoffPref(getPref<string>("webAiHandoff", ""));
  }

  private broadcastMcpOAuthResult(payload: HostToUiMessage, replyWin?: Window): void {
    const delivered = new Set<Window>();
    const settingsWin = this.getSettingsWindow();
    if (settingsWin) {
      this.postToWindow(settingsWin, payload);
      delivered.add(settingsWin);
    }
    if (replyWin && !delivered.has(replyWin)) {
      this.postToWindow(replyWin, payload);
      delivered.add(replyWin);
    }
    for (const slot of this.slots.values()) {
      const slotWin = slot.iframe?.contentWindow;
      if (slot.uiReady && slotWin && !delivered.has(slotWin)) {
        this.postToSlot(slot, payload);
        delivered.add(slotWin);
      }
    }
  }

  private showZoteroProgressToast(headline: string, description: string, durationMs = 4500): void {
    try {
      const pw = new Zotero.ProgressWindow({ window: this.win, closeOnClick: true });
      pw.changeHeadline(headline);
      pw.addDescription(description);
      pw.show();
      pw.startCloseTimer(durationMs);
    } catch {
      // Ignore if ProgressWindow unavailable in tests/headless
    }
  }

  /**
   * One-Click "Send to Web AI" Browser Handoff (Epic 22 — FR-22.3).
   * Enforces fail-closed Local-Only Privacy Guardrails BEFORE copying anything to the
   * clipboard, revealing any PDF file, or opening the user's system browser.
   */
  public async openInWebAi(params: {
    target: WebAiTargetId;
    items?: Zotero.Item[];
    itemKeys?: string[];
    selectedText?: string;
    pageNumber?: number | null;
    userPrompt?: string;
    libraryID?: number;
    replyWin?: Window;
  }): Promise<{ ok: boolean; blockedByPrivacy?: boolean; message: string }> {
    const locale = this.getResolvedUiLocale();
    const cfg = this.getWebAiHandoffConfig();
    const targetLabel = getWebAiTargetLabel(params.target, cfg.customName);

    const deliverResult = (result: {
      ok: boolean;
      blockedByPrivacy?: boolean;
      message: string;
      revealedPdf?: boolean;
      clipboardCopied?: boolean;
    }) => {
      const payload: HostToUiMessage = {
        channel: BRIDGE_CHANNEL,
        type: "host:webAiHandoffResult",
        ok: result.ok,
        target: params.target,
        message: result.message,
        blockedByPrivacy: result.blockedByPrivacy,
        revealedPdf: result.revealedPdf,
        clipboardCopied: result.clipboardCopied,
      };
      if (params.replyWin) {
        this.postToWindow(params.replyWin, payload);
      } else {
        for (const slot of this.slots.values()) {
          if (slot.uiReady) {
            this.postToSlot(slot, payload);
          }
        }
        this.showZoteroProgressToast(
          result.blockedByPrivacy
            ? t(locale, "webAi.privacyBlockedTitle")
            : t(locale, "webAi.toastHeadline", { target: targetLabel }),
          result.message,
          result.blockedByPrivacy ? 6000 : 4200,
        );
      }
      return {
        ok: result.ok,
        blockedByPrivacy: result.blockedByPrivacy,
        message: result.message,
      };
    };

    if (!cfg.enabled) {
      return deliverResult({
        ok: false,
        message: t(locale, "webAi.disabledNotice"),
      });
    }

    const previewUrl = buildWebAiTargetUrl(params.target, "test", cfg.customUrl);
    if (!previewUrl) {
      return deliverResult({
        ok: false,
        message: t(locale, "webAi.invalidCustomUrl"),
      });
    }

    // Resolve Zotero regular items from explicit items, itemKeys, or current reading context
    const resolvedItems: Zotero.Item[] = [];
    const seenKeys = new Set<string>();
    const addCandidateItem = (raw: Zotero.Item | false | null | undefined) => {
      if (!raw || typeof raw !== "object") return;
      let item = raw;
      try {
        if ((item.isAttachment?.() || item.isNote?.()) && item.parentItemID) {
          const parent = Zotero.Items.get(item.parentItemID);
          if (parent && parent.isRegularItem?.()) {
            item = parent;
          }
        }
      } catch {
        // Keep raw item
      }
      if (!item.key || seenKeys.has(item.key)) return;
      seenKeys.add(item.key);
      resolvedItems.push(item);
    };

    for (const it of params.items ?? []) {
      addCandidateItem(it);
    }

    const liveCtx = detectReadingContext(this.win, { includeViewportPassage: false });
    const libId =
      params.libraryID ??
      liveCtx.libraryID ??
      (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);

    const explicitKeys = (params.itemKeys ?? []).filter(
      (k): k is string => typeof k === "string" && k.trim().length > 0,
    );
    const keysToLoad =
      explicitKeys.length > 0
        ? explicitKeys
        : resolvedItems.length === 0 && liveCtx.itemKey
          ? [liveCtx.itemKey]
          : [];

    for (const key of keysToLoad.slice(0, 8)) {
      if (seenKeys.has(key)) continue;
      try {
        const fetched = await Zotero.Items.getByLibraryAndKeyAsync(libId, key);
        if (fetched) addCandidateItem(fetched);
      } catch {
        // Handled by fail-closed privacy check if itemKeys were provided
      }
    }

    // Strict fail-closed Local-Only Privacy Guardrail (NFR-2 / FR-22.3):
    // Evaluate BEFORE touching clipboard, revealing any PDF, or launching the browser.
    const privacyProbeProfile = {
      id: `web-ai-${params.target}`,
      name: targetLabel,
      category: "other" as const,
      apiStyle: "openai" as const,
      baseUrl: previewUrl.url,
      model: targetLabel,
      enabled: true,
    };
    const { decision } = await evaluatePrivacyForZoteroTargets({
      profile: privacyProbeProfile,
      items: resolvedItems,
      itemKeys: keysToLoad,
      libraryID: libId,
    });
    if (!decision.allowed) {
      const reason = decision.reason || t(locale, "webAi.privacyBlockedGeneric");
      return deliverResult({
        ok: false,
        blockedByPrivacy: true,
        message: reason,
        clipboardCopied: false,
        revealedPdf: false,
      });
    }

    const papers: WebAiHandoffPaper[] = resolvedItems.slice(0, 8).map((item) => {
      const creators = (item.getCreators?.() ?? [])
        .map((c) => [c.firstName, c.lastName].filter(Boolean).join(" ").trim())
        .filter(Boolean);
      const getStr = (field: string): string => {
        try {
          const val = item.getField(field as never);
          return typeof val === "string" ? val.trim() : "";
        } catch {
          return "";
        }
      };
      const yearRaw = getStr("year") || getStr("date");
      const yearMatch = yearRaw.match(/\b(19|20)\d{2}\b/);
      return {
        itemKey: item.key,
        title: getStr("title") || item.getDisplayTitle?.() || "Untitled paper",
        authors: creators,
        year: yearMatch?.[0] ?? (yearRaw || undefined),
        venue:
          getStr("publicationTitle") ||
          getStr("proceedingsTitle") ||
          getStr("conferenceName") ||
          getStr("bookTitle") ||
          undefined,
        doi: getStr("DOI") || undefined,
        url: getStr("url") || undefined,
        abstractText: getStr("abstractNote") || undefined,
      };
    });

    const prompt = buildWebAiHandoffPrompt({
      papers,
      selectedText: params.selectedText,
      pageNumber: params.pageNumber,
      userPrompt: params.userPrompt,
    });

    const built = buildWebAiTargetUrl(params.target, prompt, cfg.customUrl);
    if (!built) {
      return deliverResult({
        ok: false,
        message: t(locale, "webAi.invalidCustomUrl"),
      });
    }

    // 1. Copy full formatted prompt bundle to clipboard
    this.copyText(prompt);

    // 2. Optionally reveal the first paper's local PDF in Finder/Explorer for 1-drag upload
    let revealedPdf = false;
    if (cfg.revealPdfInFinder && resolvedItems.length > 0) {
      try {
        const primary = resolvedItems[0]!;
        const bestAtt = await primary.getBestAttachment?.();
        if (bestAtt && typeof bestAtt.getFilePathAsync === "function") {
          const filePath = await bestAtt.getFilePathAsync();
          if (filePath) {
            const nsFile = Zotero.File.pathToFile(filePath);
            if (nsFile?.exists?.()) {
              nsFile.reveal();
              revealedPdf = true;
            }
          }
        }
      } catch (err) {
        logger.debug(`Could not reveal PDF in file manager during Web AI handoff: ${String(err)}`);
      }
    }

    // 3. Open target Web AI in the user's real default browser
    try {
      Zotero.launchURL(built.url);
    } catch (err) {
      return deliverResult({
        ok: false,
        clipboardCopied: true,
        revealedPdf,
        message: err instanceof Error ? err.message : t(locale, "webAi.launchFailed"),
      });
    }

    const msgKey = built.clipboardRecommended
      ? revealedPdf
        ? "webAi.openedPasteWithPdf"
        : "webAi.openedPasteOnly"
      : revealedPdf
        ? "webAi.openedPrefilledWithPdf"
        : "webAi.openedPrefilled";

    return deliverResult({
      ok: true,
      clipboardCopied: true,
      revealedPdf,
      message: t(locale, msgKey, { target: targetLabel }),
    });
  }

  private async buildEcosystemState(): Promise<import("../core/types").EcosystemStateSnapshot> {
    const externalMcpServers = mcpClientManager.listServers();
    const skills = await skillsManager.listSkills();
    const slashCommands = await skillsManager.buildSlashCommands(externalMcpServers);
    return {
      inboundMcp: inboundMcpServer.getStatus(),
      externalMcpServers,
      mcpOAuthRedirectUri: mcpOAuthManager.getRedirectUri(),
      webSearch: getWebSearchConfigSummary(),
      webAiHandoff: this.getWebAiHandoffConfig(),
      fieldPulse: await fieldPulseManager.getStatusSummary(),
      codeBridge: {
        hasGitHubToken: codeBridgeManager.hasGitHubToken(),
      },
      bilingualReader: bilingualReaderManager.getConfigSummary(),
      skills,
      slashCommands,
    };
  }

  private async sendEcosystemStateToWindow(targetWin: Window): Promise<void> {
    const state = await this.buildEcosystemState();
    this.postToWindow(targetWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:ecosystemState",
      state,
    });
  }

  private async broadcastEcosystemState(): Promise<void> {
    const state = await this.buildEcosystemState();
    const payload: HostToUiMessage = {
      channel: BRIDGE_CHANNEL,
      type: "host:ecosystemState",
      state,
    };
    const settingsWin = this.getSettingsWindow();
    if (settingsWin) {
      this.postToWindow(settingsWin, payload);
    }
    for (const slot of this.slots.values()) {
      if (slot.uiReady) {
        this.postToSlot(slot, payload);
      }
    }
  }

  private bindContextObservers(): void {
    const scheduleRefresh = (mountSlots: boolean) => {
      if (this.isUnmounted) return;
      if (mountSlots) {
        this.tryMountSlots();
      }
      if (!this.isCurrentTabSlotVisible()) {
        return;
      }
      if (this.contextRefreshTimer !== null) {
        this.win.clearTimeout(this.contextRefreshTimer);
      }
      this.contextRefreshTimer = this.win.setTimeout(() => {
        this.contextRefreshTimer = null;
        if (!this.isUnmounted && this.isCurrentTabSlotVisible()) {
          this.pushContext(false);
        }
      }, 90);
    };

    try {
      this.notifierId = Zotero.Notifier.registerObserver(
        {
          notify: (
            event: string,
            type: string,
            ids: Array<number | string>,
            extraData?: Record<string, unknown>,
          ) => {
            if (type === "tab") {
              scheduleRefresh(true);
            } else if (type === "item") {
              this.inspectNotifierItemEventsForExternalSync(event, ids, extraData);
              // Ignore Prism's own chat/media writes so saves don't trigger redundant context refreshes
              if (!chatStoreManager.isSelfWriteActive()) {
                scheduleRefresh(false);
              }
            }
          },
        },
        ["tab", "item"],
        "prism-sidebar-context",
      );
    } catch (err) {
      logger.error(err, "Failed to register context notifier");
    }

    const onSelect = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? "";
      // Ignore text-selection events inside inputs/textareas/browsers outside Zotero trees/tabs
      if (tag === "input" || tag === "textarea") return;
      scheduleRefresh(false);
    };
    this.win.addEventListener("select", onSelect, true);
    this.disposers.push(() => this.win.removeEventListener("select", onSelect, true));
  }

  private findSlotByWindow(targetWin: Window): PanelSlot | null {
    for (const slot of this.slots.values()) {
      if (slot.iframe?.contentWindow === targetWin) {
        return slot;
      }
    }
    return null;
  }

  private computeStoreFingerprint(
    store: PaperChatStore,
    mediaKeysSource: Record<string, string> | Iterable<string>,
  ): string {
    const sessionSig = Object.values(store.sessions)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((s) => {
        const nodeCount = Object.keys(s.nodes).length;
        const maxNodeUpdated = Object.values(s.nodes).reduce(
          (acc, n) => Math.max(acc, n.updatedAt ?? 0),
          0,
        );
        return `${s.id}:${s.updatedAt}:${s.titleUpdatedAt ?? 0}:${s.pinUpdatedAt ?? 0}:${s.pinned ? 1 : 0}:${s.title}:${nodeCount}:${maxNodeUpdated}`;
      })
      .join("|");
    const tombstones = Object.entries(store.deletedSessions ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join(",");
    const mediaKeys = (
      Symbol.iterator in Object(mediaKeysSource)
        ? Array.from(mediaKeysSource as Iterable<string>)
        : Object.keys(mediaKeysSource as Record<string, string>)
    )
      .sort()
      .join(",");
    return `${store.paperItemKey}#${store.updatedAt}#${store.activeSessionId ?? ""}#${sessionSig}#${tombstones}#${mediaKeys}`;
  }

  private inspectNotifierItemEventsForExternalSync(
    event: string,
    ids: Array<number | string>,
    extraData?: Record<string, unknown>,
  ): void {
    if (
      event !== "add" &&
      event !== "modify" &&
      event !== "refresh" &&
      event !== "delete" &&
      event !== "trash"
    ) {
      return;
    }

    let shouldSchedule = false;
    for (const rawId of ids) {
      const numId = Number(rawId);
      if (Number.isFinite(numId) && chatStoreManager.isRecentSelfWrittenItem(numId)) {
        continue;
      }

      if (event === "delete" || event === "trash") {
        const extra = extraData?.[String(rawId)] as
          | {
              old?: {
                itemType?: string;
                parentKey?: string;
                tags?: Array<{ tag?: string } | string>;
                title?: string;
                filename?: string;
              };
            }
          | undefined;
        const oldMeta = extra?.old;
        const rawItem = Number.isFinite(numId) ? Zotero.Items.get(numId) : null;
        const item = rawItem || null;

        if (oldMeta?.itemType) {
          const itemType = String(oldMeta.itemType);
          if (itemType !== "attachment" && itemType !== "note" && itemType !== "document") {
            continue;
          }
        }

        const itemTags = new Set<string>();
        if (Array.isArray(oldMeta?.tags)) {
          for (const tagEntry of oldMeta.tags) {
            const tagName = typeof tagEntry === "string" ? tagEntry : tagEntry?.tag;
            if (tagName) itemTags.add(tagName);
          }
        }
        const filename = String(oldMeta?.filename ?? item?.attachmentFilename ?? "");
        const looksPrismItem =
          itemTags.has(PRISM_CHAT_STORE_TAG) ||
          itemTags.has(PRISM_CHAT_MEDIA_TAG) ||
          itemTags.has(PRISM_WORKSPACE_TAG) ||
          Boolean(item?.hasTag?.(PRISM_CHAT_STORE_TAG)) ||
          Boolean(item?.hasTag?.(PRISM_CHAT_MEDIA_TAG)) ||
          Boolean(item?.hasTag?.(PRISM_WORKSPACE_TAG)) ||
          filename === PRISM_CHAT_FILENAME ||
          filename.startsWith(PRISM_CHAT_MEDIA_PREFIX);

        const parentKey = oldMeta?.parentKey ?? item?.parentItem?.key ?? undefined;
        if (itemTags.has(PRISM_WORKSPACE_TAG) || item?.hasTag?.(PRISM_WORKSPACE_TAG)) {
          this.pendingExternalSyncStoreKeys.add(WORKSPACE_STORE_KEY);
          this.pendingExternalSyncSawDelete = true;
          shouldSchedule = true;
        } else if (looksPrismItem && parentKey) {
          if (item?.parentItem?.hasTag?.(PRISM_WORKSPACE_TAG)) {
            this.pendingExternalSyncStoreKeys.add(WORKSPACE_STORE_KEY);
          } else {
            this.pendingExternalSyncStoreKeys.add(parentKey);
          }
          this.pendingExternalSyncSawDelete = true;
          shouldSchedule = true;
        } else if (looksPrismItem || (!oldMeta && !item)) {
          this.pendingExternalSyncSawDelete = true;
          shouldSchedule = true;
        }
        continue;
      }

      if (!Number.isFinite(numId)) continue;
      const item = Zotero.Items.get(numId);
      if (!item || item.deleted) continue;

      const filename = String(item.attachmentFilename ?? "");
      // Avoid calling synchronous `item.getNote()` on ordinary user notes during bulk syncs
      const hasKnownPrismTag =
        Boolean(item.hasTag?.(PRISM_CHAT_STORE_TAG)) ||
        Boolean(item.hasTag?.(PRISM_CHAT_MEDIA_TAG)) ||
        Boolean(item.hasTag?.(PRISM_WORKSPACE_TAG));
      const isPrismItem =
        hasKnownPrismTag ||
        (Boolean(item.isAttachment?.()) &&
          (filename === PRISM_CHAT_FILENAME || filename.startsWith(PRISM_CHAT_MEDIA_PREFIX))) ||
        (ids.length <= 10 &&
          Boolean(item.isNote?.()) &&
          !item.hasTag?.(PRISM_BRIEF_TAG) &&
          String(item.getNote?.() ?? "").includes("data-prism-payload"));

      if (!isPrismItem) continue;

      const parent = item.parentItem ?? null;
      const isWorkspace =
        Boolean(item.hasTag?.(PRISM_WORKSPACE_TAG)) ||
        Boolean(parent?.hasTag?.(PRISM_WORKSPACE_TAG));
      const storeKey = isWorkspace ? WORKSPACE_STORE_KEY : (parent?.key ?? item.key);
      if (storeKey) {
        this.pendingExternalSyncStoreKeys.add(storeKey);
        shouldSchedule = true;
      }
    }

    if (shouldSchedule) {
      this.scheduleExternalSyncRefresh();
    }
  }

  private scheduleExternalSyncRefresh(): void {
    if (this.isUnmounted) return;
    if (this.externalSyncTimer !== null) {
      this.win.clearTimeout(this.externalSyncTimer);
    }
    this.externalSyncTimer = this.win.setTimeout(() => {
      this.externalSyncTimer = null;
      const keys = new Set(this.pendingExternalSyncStoreKeys);
      const sawDelete = this.pendingExternalSyncSawDelete;
      this.pendingExternalSyncStoreKeys.clear();
      this.pendingExternalSyncSawDelete = false;
      void this.handleExternalSyncedChatChange(keys, sawDelete);
    }, 500);
  }

  private async handleExternalSyncedChatChange(
    affectedStoreKeys: Set<string>,
    sawDelete: boolean,
  ): Promise<void> {
    if (this.isUnmounted) return;
    const storageMode = this.getStorageMode();
    let anySlotChanged = false;

    for (const slot of this.slots.values()) {
      if (!slot.uiReady || !slot.loadedStoreKey) continue;
      const storeKey = slot.loadedStoreKey;
      if (!sawDelete && !affectedStoreKeys.has(storeKey)) continue;
      if (this.findActiveStreamByStoreKey(storeKey)) continue;
      if (chatStoreManager.hasPendingLocalWrite(storeKey)) continue;

      try {
        const scope =
          slot.loadedScope ?? (storeKey === WORKSPACE_STORE_KEY ? "library" : "paper");
        const loaded = await chatStoreManager.loadStore(
          storeKey,
          scope,
          storageMode,
          slot.loadedLibraryID,
          { hydrateMedia: "active-visuals" },
        );
        const loadedMediaKeys = new Set(Object.keys(loaded.mediaDataUrls));
        const fingerprint = this.computeStoreFingerprint(loaded.store, loadedMediaKeys);
        if (fingerprint === slot.lastStoreFingerprint) {
          continue;
        }
        slot.hydratedMediaKeys = loadedMediaKeys;
        slot.lastStoreFingerprint = fingerprint;
        anySlotChanged = true;
        this.postToSlot(slot, {
          channel: BRIDGE_CHANNEL,
          type: "host:chatStoreLoaded",
          store: loaded.store,
          storageMode,
          mergedConflict: loaded.mergedConflict,
          mediaDataUrls: loaded.mediaDataUrls,
          activeStream: null,
        });
      } catch (err) {
        logger.debug(`External sync reload skipped for ${storeKey}: ${String(err)}`);
      }
    }

    // Incrementally update ONLY affected store keys instead of full-library index rebuilds
    const historyWin = this.getHistoryWindow();
    if (historyWin && !historyWin.closed && (affectedStoreKeys.size > 0 || anySlotChanged || sawDelete)) {
      try {
        await this.sendHistoryOverviewToWindow(historyWin, this.lastHistoryQuery, undefined, true);
      } catch (err) {
        logger.debug(`External sync history refresh skipped: ${String(err)}`);
      }
    } else if (affectedStoreKeys.size > 0) {
      for (const storeKey of affectedStoreKeys) {
        if (chatStoreManager.hasPendingLocalWrite(storeKey)) continue;
        try {
          const scope: ChatScope = storeKey === WORKSPACE_STORE_KEY ? "library" : "paper";
          const loaded = await chatStoreManager.loadStore(storeKey, scope, storageMode, undefined, {
            hydrateMedia: "none",
          });
          const hasAnyMsgs = Object.values(loaded.store.sessions).some(
            (s) => Object.keys(s.nodes).length > 0,
          );
          if (hasAnyMsgs) {
            await chatSearchIndexManager.indexStore(loaded.store);
          } else if (sawDelete) {
            await chatSearchIndexManager.removeStore(storeKey);
          }
        } catch {
          // Non-fatal incremental sync update
        }
      }
    } else if (sawDelete) {
      void chatSearchIndexManager.rebuildIndex().catch(() => {});
    }
  }

  private bindThemeObserver(): void {
    const stopWatching = watchZoteroTheme(this.win, (theme) => {
      const payload: HostToUiMessage = {
        channel: BRIDGE_CHANNEL,
        type: "host:themeUpdated",
        theme,
      };
      for (const slot of this.slots.values()) {
        if (slot.uiReady) {
          this.postToSlot(slot, payload);
        }
      }
      const settingsWin = this.getSettingsWindow();
      if (settingsWin) {
        this.postToWindow(settingsWin, payload);
      }
      const historyWin = this.getHistoryWindow();
      if (historyWin) {
        this.postToWindow(historyWin, payload);
      }
      const extractionWin = this.getExtractionWindow();
      if (extractionWin) {
        this.postToWindow(extractionWin, payload);
      }
      const extractionViewerWin = this.getExtractionViewerWindow();
      if (extractionViewerWin) {
        this.postToWindow(extractionViewerWin, payload);
      }
      const graphWin = this.getGraphWindow();
      if (graphWin) {
        this.postToWindow(graphWin, payload);
      }
      const slidesWin = this.getSlidesWindow();
      if (slidesWin) {
        this.postToWindow(slidesWin, payload);
      }
      const benchmarkWin = this.getBenchmarkWindow();
      if (benchmarkWin) {
        this.postToWindow(benchmarkWin, payload);
      }
      const fieldPulseWin = this.getFieldPulseWindow();
      if (fieldPulseWin) {
        this.postToWindow(fieldPulseWin, payload);
      }
      const canvasWin = this.getCanvasWindow();
      if (canvasWin) {
        this.postToWindow(canvasWin, payload);
      }
      const previewWin = this.getPreviewWindow();
      if (previewWin) {
        this.postToWindow(previewWin, payload);
      }
      const updatePromptWin = this.getUpdatePromptWindow();
      if (updatePromptWin) {
        this.postToWindow(updatePromptWin, payload);
      }
    });
    this.disposers.push(stopWatching);
  }

  private setBilingualReaderOpen(open: boolean): void {
    if (this.bilingualReaderOpen === open) return;
    this.bilingualReaderOpen = open;
    if (!open) {
      bilingualReaderManager.cancelAll();
    }
    if (this.pollTimer !== null) {
      this.stopContextPoll();
      this.startContextPoll();
    }
    if (open) {
      this.pushContext(true);
    }
  }

  private startContextPoll(): void {
    if (this.pollTimer !== null) {
      return;
    }
    const intervalMs = this.bilingualReaderOpen ? 350 : 1000;
    this.pollTimer = this.win.setInterval(() => {
      // Only poll for page/location changes when the current tab's Prism slot is active & visible
      // on a Reader tab (Library changes are handled immediately by select + Notifier observers).
      const zWin = this.win as Window & { Zotero_Tabs?: { selectedType?: string } };
      if (zWin.Zotero_Tabs?.selectedType === "reader" && this.isCurrentTabSlotVisible()) {
        this.pushContext(false);
      }
    }, intervalMs);
  }

  private stopContextPoll(): void {
    if (this.pollTimer !== null) {
      this.win.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private buildLightweightContextKey(context: ReadingContextSnapshot): string {
    return [
      context.source,
      context.itemKey ?? "",
      context.attachmentKey ?? "",
      context.libraryID ?? "",
      context.collectionKey ?? "",
      context.currentPage ?? "",
      context.totalPages ?? "",
      context.sectionLabel ?? "",
      context.locationCfi ?? "",
      context.title ?? "",
      context.detectedCodeRepo?.url ?? "",
      (context.selectedAnnotations ?? []).map((a) => a.annotationKey).join(","),
    ].join("|");
  }

  private sendInitPayloadToWindow(targetWin: Window): void {
    const context = detectReadingContext(this.win, { includeViewportPassage: false });
    this.lastContextKey = this.buildLightweightContextKey(context);

    const currentVersion = Zotero.Prism?.data.info?.version ?? "1.0.0";
    const activeProvIdForMeta = providerStore.getActiveProviderId();
    const activeProvForMeta = activeProvIdForMeta
      ? providerStore.getProfile(activeProvIdForMeta)
      : null;
    const feedbackMeta = buildFeedbackMetaSnapshot({
      prismVersion: currentVersion,
      platform: detectPlatform(),
      uiLocale: resolveUiLocale(this.getUiLocale(), this.getZoteroLocale()),
      zoteroLocale: this.getZoteroLocale(),
      activeProviderCategory: activeProvForMeta?.category,
      autoErrorReporting: errorReporterHost.getSnapshot(),
    });
    this.postToWindow(targetWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:init",
      version: currentVersion,
      platform: detectPlatform(),
      storageMode: this.getStorageMode(),
      fontSize: this.getFontSize(),
      uiFontSize: this.getUiFontSize(),
      maxContextTokens: getPref<number>("maxContextTokens", 0),
      maxToolSteps: this.getMaxToolSteps(),
      showCostEstimates: this.getShowCostEstimates(),
      autoCompactEnabled: this.getAutoCompactEnabled(),
      autoCompactThresholdPct: this.getAutoCompactThresholdPct(),
      skillRibbonVisible: this.getSkillRibbonVisible(),
      skillRibbonLayout: this.getSkillRibbonLayout(),
      enableItemPaneBrief: this.getEnableItemPaneBrief(),
      autoGenerateBriefOnSelect: this.getAutoGenerateBriefOnSelect(),
      sendWhileStreamingMode: this.getSendWhileStreamingMode(),
      enableProviderNativeTools: this.getEnableProviderNativeTools(),
      enablePromptCaching: this.getEnablePromptCaching(),
      excludeReferencesFromRag: this.getExcludeReferencesFromRag(),
      autoTaskRouting: this.getAutoTaskRouting(),
      researchPersona: this.getResearchPersona(),
      collectionMemory: collectionMemoryManager.getCachedStoreSnapshot(),
      libraryCollections: this.getLibraryCollectionsSnapshot(context.libraryID),
      uiLocale: this.getUiLocale(),
      zoteroLocale: this.getZoteroLocale(),
      starterPrompts: this.getStarterPrompts(),
      libraryActions: this.getLibraryActions(),
      tagTaxonomy: tagTaxonomyManager.loadConfig(),
      monthlySpendAlertUsd: usageLedgerManager.getMonthlyAlertUsd(),
      privacyGuard: getPrivacyGuardConfig(),
      agentApprovalPolicy: this.getAgentApprovalPolicy(),
      spendDashboard: usageLedgerManager.getSnapshotSync(),
      updateState: updateCheckerHost.getState(currentVersion),
      feedbackMeta,
      hasCompletedTour: getPref<boolean>("hasCompletedTour", false),
      toggleShortcut: this.getToggleShortcut(),
      pinnedModels: this.getPinnedModels(),
      providers: providerStore.listSummaries(),
      activeProviderId: providerStore.getActiveProviderId(),
      taskRouting: providerStore.getTaskRouting(),
      effortByProvider: providerStore.getEffortByProvider(),
      modelsByProvider: this.getModelsByProviderRecord(),
      context,
      theme: readZoteroTheme(this.win),
    });

    void collectionMemoryManager
      .loadStore(false)
      .then((store) => {
        this.postToWindow(targetWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:collectionMemoryUpdated",
          store,
        });
      })
      .catch(() => {});

    void this.refreshAllConfiguredModels(false);

    // FR-15.3 & NFR-7: strictly opt-in, at-most-once-per-24h, fail-silent update check
    void updateCheckerHost.maybeAutoCheck({
      currentVersion,
      fetchImpl: this.getNonStreamingFetch(),
    });

    void usageLedgerManager.getDashboardSnapshot().then((dashboard) => {
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:spendDashboardUpdated",
        dashboard,
      });
    });

    void semanticIndexManager
      .getStatus({ key: context.itemKey, title: context.title, libraryID: context.libraryID })
      .then((status) => {
        this.postToWindow(targetWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:semanticIndexStatus",
          status,
        });
      });
    void this.sendEcosystemStateToWindow(targetWin);

    if (this.pendingOcrTriggerItemKey) {
      const pendingOcr = this.pendingOcrTriggerItemKey;
      this.pendingOcrTriggerItemKey = null;
      this.scheduleOcrInspection(pendingOcr.itemKey, pendingOcr.libraryID, {
        immediate: true,
        requestConfirm: true,
      });
    } else if (context.itemKey && this.isCurrentTabSlotVisible()) {
      this.scheduleOcrInspection(context.itemKey, context.libraryID, { immediate: false });
      this.scheduleCodeRepoDiscovery(
        context.itemKey,
        context.libraryID,
        Boolean(context.detectedCodeRepo),
      );
    }

    if (targetWin === this.settingsWin && this.pendingSettingsPreset) {
      const preset = this.pendingSettingsPreset;
      this.pendingSettingsPreset = null;
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:openSettingsPreset",
        tab: preset.tab,
        newProviderCategory: preset.newProviderCategory,
        anchorId: preset.anchorId,
        openAddLibraryAction: preset.openAddLibraryAction,
      });
    }

    if (targetWin === this.historyWin && this.pendingHistoryPreset) {
      const preset = this.pendingHistoryPreset;
      this.pendingHistoryPreset = null;
      if (preset.filter) {
        this.lastHistoryQuery = {
          ...this.lastHistoryQuery,
          filter: preset.filter,
        };
      }
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:openHistoryPreset",
        filter: preset.filter,
      });
    }

    if (this.isExtractionWindow(targetWin) && this.pendingExtractionPreset) {
      const preset = this.pendingExtractionPreset;
      this.pendingExtractionPreset = null;
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:openExtractionPreset",
        selectionMode: preset.selectionMode,
        preselectedItemKeys: preset.preselectedItemKeys,
      });
    }
  }

  private pushContext(force: boolean): void {
    // Skip expensive `.textLayer` `getBoundingClientRect()` reflows during polling & navigation;
    // live viewport passages are extracted lazily on demand inside `handleSendChat`.
    const context = detectReadingContext(this.win, { includeViewportPassage: false });
    const serialized = this.buildLightweightContextKey(context);
    if (!force && serialized === this.lastContextKey) {
      return;
    }
    this.lastContextKey = serialized;
    const targetSlotKind: SlotKind = context.source === "reader" ? "reader" : "library";
    const targetSlot =
      targetSlotKind === "reader" ? this.getReaderSlot() : this.getActiveLibrarySlot();
    const targetVisible = Boolean(targetSlot?.active && !this.isSlotPaneCollapsed(targetSlot));

    const nextPaperKey = context.itemKey ?? null;
    if (nextPaperKey !== this.lastActivePaperKey) {
      this.lastActivePaperKey = nextPaperKey;
      void cleanupGeminiExplicitCaches({
        exceptPaperKey: nextPaperKey ?? undefined,
        fetchImpl: this.getNonStreamingFetch(),
      });
      if (targetVisible) {
        this.scheduleOcrInspection(nextPaperKey, context.libraryID);
        this.scheduleCodeRepoDiscovery(
          nextPaperKey,
          context.libraryID,
          Boolean(context.detectedCodeRepo),
        );
      }
      if (context.source === "reader" && context.itemKey) {
        semanticIndexManager.notifyPaperOpened(this.win, context.itemKey, context.libraryID);
      }
    }
    const hasTargetSlot = Boolean(targetSlot);
    for (const slot of this.slots.values()) {
      if (!slot.uiReady) {
        continue;
      }
      // Keep the reader and each library tab sidebar slot isolated so switching tabs
      // does not unload or disrupt an active reader or sibling library chat session.
      if (hasTargetSlot && slot !== targetSlot) {
        continue;
      }
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context,
      });
      if (
        targetVisible &&
        slot === targetSlot &&
        slot.missedLiveStreamDeltas &&
        slot.loadedStoreKey &&
        slot.iframe?.contentWindow
      ) {
        slot.missedLiveStreamDeltas = false;
        void this.handleLoadChatStore(
          slot.iframe.contentWindow,
          slot.loadedStoreKey,
          slot.loadedScope ?? (slot.loadedStoreKey === WORKSPACE_STORE_KEY ? "library" : "paper"),
        );
      }
    }
  }

  private flushPendingAttachments(slot: PanelSlot): void {
    if (!slot.uiReady) {
      return;
    }
    if (this.pendingSelections.length > 0) {
      const queuedSelections = this.pendingSelections.splice(0, this.pendingSelections.length);
      for (const selection of queuedSelections) {
        this.postToSlot(slot, {
          channel: BRIDGE_CHANNEL,
          type: "host:attachSelection",
          ...selection,
        });
      }
    }
    if (this.pendingMentions.length > 0) {
      const queued = this.pendingMentions.splice(0, this.pendingMentions.length);
      for (const mentionPayload of queued) {
        this.postToSlot(slot, {
          channel: BRIDGE_CHANNEL,
          type: "host:attachMention",
          ...mentionPayload,
        });
      }
    }
    if (this.pendingMedia) {
      const mediaPayload = this.pendingMedia;
      this.pendingMedia = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:attachMedia",
        ...mediaPayload,
      });
    }
    if (this.pendingXRayFromReader) {
      const xrayPayload = this.pendingXRayFromReader;
      this.pendingXRayFromReader = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:startXRayFromReader",
        ...xrayPayload,
      });
    }
    if (this.pendingMultiPaperCompare) {
      const comparePayload = this.pendingMultiPaperCompare;
      this.pendingMultiPaperCompare = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:startMultiPaperCompare",
        ...comparePayload,
      });
    }
    if (this.pendingLibraryAction) {
      const actionPayload = this.pendingLibraryAction;
      this.pendingLibraryAction = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runLibraryAction",
        ...actionPayload,
      });
    }
    if (this.pendingRunSkillId) {
      const skillId = this.pendingRunSkillId;
      this.pendingRunSkillId = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runSkill",
        skillId,
      });
    }
    if (this.pendingContradictionPreset) {
      const radarPayload = this.pendingContradictionPreset;
      this.pendingContradictionPreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runContradictionRadarPreset",
        ...radarPayload,
      });
    }
    if (this.pendingMathAuditPreset) {
      const auditPayload = this.pendingMathAuditPreset;
      this.pendingMathAuditPreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runMathAuditPreset",
        ...auditPayload,
      });
    }
    if (this.pendingToyReproPreset) {
      const toyPayload = this.pendingToyReproPreset;
      this.pendingToyReproPreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runToyReproPreset",
        ...toyPayload,
      });
    }
    if (this.pendingCodeBridgePreset) {
      const cbPayload = this.pendingCodeBridgePreset;
      this.pendingCodeBridgePreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runCodeBridgePreset",
        ...cbPayload,
      });
    }
    if (this.pendingPaperDiffPreset) {
      const diffPayload = this.pendingPaperDiffPreset;
      this.pendingPaperDiffPreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runPaperDiffPreset",
        ...diffPayload,
      });
    }
    if (this.pendingOpenCollectionMemory) {
      const memPayload = this.pendingOpenCollectionMemory;
      this.pendingOpenCollectionMemory = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:openCollectionMemory",
        ...memPayload,
      });
    }
    if (this.pendingResearchGapsPreset) {
      const gapsPayload = this.pendingResearchGapsPreset;
      this.pendingResearchGapsPreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runResearchGapsPreset",
        ...gapsPayload,
      });
    }
    if (this.pendingPreprintUpgradePreset) {
      const upPayload = this.pendingPreprintUpgradePreset;
      this.pendingPreprintUpgradePreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runPreprintUpgradePreset",
        ...upPayload,
      });
    }
    if (this.pendingReadingQueuePreset) {
      const rqPayload = this.pendingReadingQueuePreset;
      this.pendingReadingQueuePreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runReadingQueuePreset",
        ...rqPayload,
      });
    }
    if (this.pendingGuidedReadPreset) {
      const grPayload = this.pendingGuidedReadPreset;
      this.pendingGuidedReadPreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:runGuidedReadPreset",
        ...grPayload,
      });
    }
    if (this.pendingReadingPathPreset) {
      const rpPayload = this.pendingReadingPathPreset;
      this.pendingReadingPathPreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:launchReadingPath",
        ...rpPayload,
      });
    }
    if (this.pendingControlledAutoTagPreset) {
      const catPayload = this.pendingControlledAutoTagPreset;
      this.pendingControlledAutoTagPreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:launchControlledAutoTag",
        ...catPayload,
      });
    }
    if (this.pendingDeepResearchPreset) {
      const drPayload = this.pendingDeepResearchPreset;
      this.pendingDeepResearchPreset = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:openDeepResearchLauncher",
        preset: {
          ...drPayload,
          collections:
            drPayload.collections ??
            deepResearchManager.listAvailableCollections(drPayload.libraryID),
        },
      });
    }
    if (this.pendingPaperTriagePreflight) {
      const preflight = this.pendingPaperTriagePreflight;
      this.pendingPaperTriagePreflight = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:openPaperTriagePreflight",
        preflight,
      });
    }
    if (this.pendingHighlightsOutline) {
      const outlinePayload = this.pendingHighlightsOutline;
      this.pendingHighlightsOutline = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:launchHighlightsOutline",
        ...outlinePayload,
      });
    }
    if (this.pendingLaunchTourMode) {
      const mode = this.pendingLaunchTourMode;
      this.pendingLaunchTourMode = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:launchPluginTour",
        mode,
      });
    }
    if (this.pendingChatNavigation) {
      const navPayload = this.pendingChatNavigation;
      this.pendingChatNavigation = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:navigateToChatNode",
        storeKey: navPayload.storeKey,
        sessionId: navPayload.sessionId,
        nodeId: navPayload.nodeId,
      });
    }
  }

  private async handleOpenZoteroPaper(
    itemKey: string,
    attachmentKey?: string,
    libraryID?: number,
  ): Promise<void> {
    try {
      if (typeof Zotero === "undefined") return;
      const cleanItemKey = itemKey.trim();
      const cleanAttachmentKey = attachmentKey?.trim();
      if (!cleanItemKey && !cleanAttachmentKey) return;

      try {
        this.win.focus();
      } catch {
        // Ignore window focus restriction
      }

      const paperItem = cleanItemKey
        ? await this.resolveItemAcrossLibraries(cleanItemKey, libraryID)
        : null;
      let pdfAttachment: Zotero.Item | null = cleanAttachmentKey
        ? await this.resolveItemAcrossLibraries(cleanAttachmentKey, libraryID)
        : null;

      if (!pdfAttachment && paperItem && !paperItem.deleted) {
        if (paperItem.isPDFAttachment?.() || paperItem.attachmentContentType === "application/pdf") {
          pdfAttachment = paperItem;
        } else {
          const attIds = paperItem.getAttachments?.() ?? [];
          if (attIds.length > 0) {
            const itemsApi = Zotero.Items as unknown as {
              getAsync?: (ids: number[]) => Promise<Zotero.Item[]>;
            };
            let attachments: Zotero.Item[] = [];
            if (typeof itemsApi.getAsync === "function") {
              try {
                const loaded = await itemsApi.getAsync(attIds);
                if (Array.isArray(loaded)) attachments = loaded;
              } catch {
                // Fall back to synchronous lookup below
              }
            }
            if (attachments.length === 0) {
              attachments = attIds
                .map((id) => Zotero.Items.get(id))
                .filter((a): a is Zotero.Item => Boolean(a && typeof a === "object"));
            }
            pdfAttachment =
              attachments.find(
                (a) =>
                  a &&
                  !a.deleted &&
                  (a.isPDFAttachment?.() ||
                    a.attachmentContentType === "application/pdf" ||
                    String(a.attachmentContentType ?? "").toLowerCase().includes("epub")),
              ) ?? null;
          }
        }
      }

      const zWin = this.win as ZoteroHostWindow & {
        Zotero_Tabs?: {
          selectedType?: string;
          select?: (id: string) => void;
        };
        ZoteroPane?: {
          selectItem?: (itemID: number, wait?: boolean) => Promise<boolean> | boolean;
        };
      };

      // If the imported paper has a PDF/EPUB attachment, open it directly in Zotero Reader
      if (pdfAttachment && !pdfAttachment.deleted && typeof Zotero.Reader?.open === "function") {
        try {
          await Zotero.Reader.open(pdfAttachment.id, {} as never);
          this.pushContext(true);
          return;
        } catch (err) {
          logger.debug(`Zotero.Reader.open failed for ${pdfAttachment.key}, falling back to Library selection: ${String(err)}`);
        }
      }

      // Otherwise navigate to the paper directly in Zotero's Library pane
      if (paperItem && !paperItem.deleted) {
        if (zWin.Zotero_Tabs?.selectedType === "reader") {
          selectLibraryTab(this.win);
        }
        try {
          await zWin.ZoteroPane?.selectItem?.(paperItem.id);
        } catch (err) {
          logger.debug(`ZoteroPane.selectItem failed for ${paperItem.key}: ${String(err)}`);
        }
        this.pushContext(true);
      }
    } catch (err) {
      logger.error(err, `Failed opening imported Zotero paper ${itemKey}`);
    }
  }

  private async handleOpenChatSearchResult(
    replyWin: Window,
    storeKey: string,
    sessionId: string,
    nodeId?: string,
  ): Promise<void> {
    try {
      if (storeKey !== WORKSPACE_STORE_KEY && typeof Zotero !== "undefined") {
        const item = await Zotero.Items.getByLibraryAndKeyAsync(
          Zotero.Libraries.userLibraryID,
          storeKey,
        );
        if (item && !item.deleted) {
          const zWin = this.win as ZoteroHostWindow & {
            ZoteroPane?: {
              selectItem?: (itemID: number, wait?: boolean) => Promise<boolean> | boolean;
            };
          };
          // Select the paper in Zotero Library (if library tab is active) or let UI pin/open it directly
          if (this.win.Zotero_Tabs?.selectedType !== "reader") {
            try {
              await zWin.ZoteroPane?.selectItem?.(item.id);
              this.pushContext(true);
            } catch {
              // Non-fatal: UI still loads the exact store via host:navigateToChatNode
            }
          }
        }
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:navigateToChatNode",
        storeKey,
        sessionId,
        nodeId,
      });
    } catch (err) {
      logger.error(err, `Failed opening chat search result ${storeKey}/${sessionId}`);
    }
  }

  private postToSlot(slot: PanelSlot, message: HostToUiMessage): void {
    if (slot.iframe?.contentWindow) {
      this.postToWindow(slot.iframe.contentWindow, message);
    }
  }

  private postToWindow(targetWin: Window | null | undefined, message: HostToUiMessage): void {
    if (!targetWin) {
      return;
    }
    try {
      if (targetWin.closed) {
        return;
      }
      targetWin.postMessage(message, "*");
    } catch (err) {
      logger.error(err, "Failed to post message to Prism UI window");
    }
  }

  public openSettingsWindow(preset?: {
    tab?: SettingsTabId;
    newProviderCategory?: ProviderCategory;
    anchorId?: string;
    openAddLibraryAction?: boolean;
  }): void {
    try {
      if (
        preset &&
        (preset.tab ||
          preset.newProviderCategory ||
          preset.anchorId ||
          preset.openAddLibraryAction)
      ) {
        this.pendingSettingsPreset = preset;
      }
      const existing = this.getSettingsWindow();
      if (existing) {
        existing.focus();
        this.syncSettingsWindowTitle();
        this.sendInitPayloadToWindow(existing);
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/settings.html?slot=settings&token=${encodeURIComponent(this.bridgeToken)}`;
      const features = "chrome,centerscreen,resizable,dialog=no,width=960,height=760";
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-settings-window", features, this.win)
          : this.win.open(url, "prism-settings-window", features);

      if (opened) {
        this.settingsWin = opened;
        // Note: do NOT attach `unload` immediately on `opened` because Gecko fires `unload`
        // when navigating the initial `about:blank` document to `settings.html`.
        opened.addEventListener(
          "load",
          () => {
            this.settingsWin = opened;
            this.syncSettingsWindowTitle();
            this.sendInitPayloadToWindow(opened);
            opened.addEventListener(
              "unload",
              () => {
                if (this.settingsWin === opened) {
                  this.settingsWin = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Settings window");
    }
  }

  public openHistoryWindow(preset?: { filter?: ChatHistoryAttachmentFilter }): void {
    try {
      if (preset?.filter) {
        this.pendingHistoryPreset = preset;
        this.lastHistoryQuery = {
          ...this.lastHistoryQuery,
          filter: preset.filter,
        };
      }
      const existing = this.getHistoryWindow();
      if (existing) {
        existing.focus();
        this.syncHistoryWindowTitle();
        this.sendInitPayloadToWindow(existing);
        void this.sendHistoryOverviewToWindow(existing, this.lastHistoryQuery);
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/history.html?slot=history&token=${encodeURIComponent(this.bridgeToken)}`;
      const features = "chrome,centerscreen,resizable,dialog=no,width=1020,height=740";
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-history-window", features, this.win)
          : this.win.open(url, "prism-history-window", features);

      if (opened) {
        this.historyWin = opened;
        opened.addEventListener(
          "load",
          () => {
            this.historyWin = opened;
            this.syncHistoryWindowTitle();
            this.sendInitPayloadToWindow(opened);
            void this.sendHistoryOverviewToWindow(opened, this.lastHistoryQuery);
            opened.addEventListener(
              "unload",
              () => {
                if (this.historyWin === opened) {
                  this.historyWin = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Chat History window");
    }
  }

  private async sendExtractionCatalogToWindow(targetWin: Window | null): Promise<void> {
    if (!targetWin || targetWin.closed) return;
    try {
      const [catalog, summaries] = await Promise.all([
        extractionManager.buildCatalog(this.win),
        extractionManager.listHistorySummaries(),
      ]);
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:extractionCatalog",
        catalog,
      });
      const latest = extractionManager.getLatestTable();
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:extractionHistory",
        summaries,
        activeTableId: latest?.id ?? null,
      });
      if (latest) {
        this.postToWindow(targetWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:extractionUpdated",
          table: latest,
        });
      }
    } catch (err) {
      logger.error(err, "Failed to load Prism Extraction catalog");
    }
  }

  public openExtractionWindow(preset?: {
    selectionMode?: "selected" | "active" | "keep";
    preselectedItemKeys?: string[];
  }): void {
    try {
      if (preset && (preset.selectionMode || preset.preselectedItemKeys?.length)) {
        this.pendingExtractionPreset = preset;
      }
      const existing = this.getExtractionWindow();
      if (existing) {
        existing.focus();
        this.syncExtractionWindowTitle();
        this.sendInitPayloadToWindow(existing);
        void this.sendExtractionCatalogToWindow(existing);
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/extraction.html?slot=extraction&token=${encodeURIComponent(this.bridgeToken)}`;
      const availW = Math.max(840, Number(this.win.screen?.availWidth ?? 1440));
      const availH = Math.max(600, Number(this.win.screen?.availHeight ?? 900));
      const initW = Math.min(1260, Math.max(880, availW - 80));
      const initH = Math.min(820, Math.max(600, availH - 80));
      const features = `chrome,centerscreen,resizable,dialog=no,width=${initW},height=${initH}`;
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-extraction-window", features, this.win)
          : this.win.open(url, "prism-extraction-window", features);

      if (opened) {
        this.extractionWin = opened;
        opened.addEventListener(
          "load",
          () => {
            this.extractionWin = opened;
            this.syncExtractionWindowTitle();
            this.sendInitPayloadToWindow(opened);
            void this.sendExtractionCatalogToWindow(opened);
            opened.addEventListener(
              "unload",
              () => {
                if (this.extractionWin === opened) {
                  this.extractionWin = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Research Extraction Matrix window");
    }
  }

  private async sendGraphCatalogToWindow(targetWin: Window | null): Promise<void> {
    if (!targetWin || targetWin.closed) return;
    try {
      const preset = this.pendingGraphPreset;
      this.pendingGraphPreset = null;
      const { catalog, initialSeedItemKeys } = await citationGraphManager.buildCatalogSnapshot(
        this.win,
        preset ?? undefined,
      );
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:graphCatalogLoaded",
        catalog,
        initialSeedItemKeys,
        initialMode: preset?.mode,
        autoBuild: initialSeedItemKeys.length > 0,
      });
    } catch (err) {
      logger.error(err, "Failed to load Prism Citation Graph catalog");
    }
  }

  public openCitationGraphWindow(preset?: {
    seedItemKeys?: string[];
    collectionKey?: string;
    mode?: import("../core/types").CitationGraphMode;
    selectionMode?: "selected" | "active" | "collection";
  }): void {
    try {
      if (
        preset &&
        (preset.seedItemKeys?.length ||
          preset.collectionKey ||
          preset.mode ||
          preset.selectionMode)
      ) {
        this.pendingGraphPreset = preset;
      }
      const existing = this.getGraphWindow();
      if (existing) {
        existing.focus();
        this.syncGraphWindowTitle();
        this.sendInitPayloadToWindow(existing);
        void this.sendGraphCatalogToWindow(existing);
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/graph.html?slot=graph&token=${encodeURIComponent(this.bridgeToken)}`;
      const availW = Math.max(900, Number(this.win.screen?.availWidth ?? 1440));
      const availH = Math.max(640, Number(this.win.screen?.availHeight ?? 900));
      const initW = Math.min(1360, Math.max(960, availW - 64));
      const initH = Math.min(860, Math.max(640, availH - 64));
      const features = `chrome,centerscreen,resizable,dialog=no,width=${initW},height=${initH}`;
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-citation-graph-window", features, this.win)
          : this.win.open(url, "prism-citation-graph-window", features);

      if (opened) {
        this.graphWin = opened;
        opened.addEventListener(
          "load",
          () => {
            this.graphWin = opened;
            this.syncGraphWindowTitle();
            opened.addEventListener(
              "unload",
              () => {
                citationGraphManager.cancelAllBuilds();
                if (this.graphWin === opened) {
                  this.graphWin = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Citation Graph window");
    }
  }

  public openSlidesStudioWindow(opts?: {
    itemKeys?: string[];
    libraryID?: number;
    focusHint?: string;
    seedContextSummary?: string;
    deckId?: string;
  }): void {
    try {
      this.pendingSlidesLaunch = opts ?? null;
      const existing = this.getSlidesWindow();
      if (existing) {
        existing.focus();
        this.syncSlidesWindowTitle();
        this.sendInitPayloadToWindow(existing);
        void this.sendSlidesInitToWindow(existing);
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/slides.html?slot=slides&token=${encodeURIComponent(this.bridgeToken)}`;
      const availW = Math.max(960, Number(this.win.screen?.availWidth ?? 1440));
      const availH = Math.max(660, Number(this.win.screen?.availHeight ?? 900));
      const initW = Math.min(1420, Math.max(1120, availW - 60));
      const initH = Math.min(860, Math.max(680, availH - 72));
      const features = `chrome,centerscreen,resizable,dialog=no,width=${initW},height=${initH}`;
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-slides-studio-window", features, this.win)
          : this.win.open(url, "prism-slides-studio-window", features);

      if (opened) {
        this.slidesWin = opened;
        opened.addEventListener(
          "load",
          () => {
            this.slidesWin = opened;
            this.syncSlidesWindowTitle();
            opened.addEventListener(
              "unload",
              () => {
                slidesStudioManager.cancelAll();
                if (this.slidesWin === opened) {
                  this.slidesWin = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Slides Studio window");
    }
  }

  private async sendSlidesInitToWindow(targetWin: Window): Promise<void> {
    try {
      const launch = this.pendingSlidesLaunch ?? undefined;
      this.pendingSlidesLaunch = null;
      const context = await slidesStudioManager.buildInitContext(this.win, launch);
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:slidesInitContext",
        context,
      });
    } catch (err) {
      logger.error(err, "Failed to initialize Prism Slides Studio context");
    }
  }

  private async handlePlanSlideDeck(
    replyWin: Window,
    request: import("../core/types").SlidesGenerateRequest,
  ): Promise<void> {
    const res = await slidesStudioManager.planDeck({
      win: this.win,
      request,
      runtime: this.getProviderRuntime(),
      onProgress: (update) => {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:slidesProgress",
          requestId: request.requestId,
          phase: update.phase,
          detail: update.detail,
          percent: update.percent,
          steps: update.steps,
          reasoningDelta: update.reasoningDelta,
          planPreview: update.planPreview,
        });
      },
    });
    this.postToWindow(replyWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:slidesPlanResult",
      requestId: request.requestId,
      ok: res.ok,
      plan: res.plan,
      figures: res.figures,
      sourcePapers: res.sourcePapers,
      visionInspectedFigures: res.visionInspectedFigures,
      reasoning: res.reasoning,
      steps: res.steps,
      aborted: res.aborted,
      error: res.error,
      privacyBlocked: res.privacyBlocked,
    });
  }

  private async handleGenerateSlideDeck(
    replyWin: Window,
    request: import("../core/types").SlidesGenerateRequest,
  ): Promise<void> {
    const res = await slidesStudioManager.generateDeck({
      win: this.win,
      request,
      runtime: this.getProviderRuntime(),
      onProgress: (update) => {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:slidesProgress",
          requestId: request.requestId,
          phase: update.phase,
          detail: update.detail,
          percent: update.percent,
          steps: update.steps,
          reasoningDelta: update.reasoningDelta,
          planPreview: update.planPreview,
          critiquePreview: update.critiquePreview,
        });
      },
    });
    const history = res.ok ? await slidesStudioManager.listHistorySummaries() : undefined;
    this.postToWindow(replyWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:slidesDeckResult",
      requestId: request.requestId,
      ok: res.ok,
      deck: res.deck,
      aborted: res.aborted,
      error: res.error,
      privacyBlocked: res.privacyBlocked,
    });
    if (history) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:slidesHistoryList",
        history,
      });
    }
  }

  private async handleRegenerateSingleSlide(
    replyWin: Window,
    request: import("../core/types").SlidesRegenerateSlideRequest,
  ): Promise<void> {
    const res = await slidesStudioManager.regenerateSingleSlide({
      win: this.win,
      request,
      runtime: this.getProviderRuntime(),
    });
    this.postToWindow(replyWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:slidesSingleRegenResult",
      requestId: request.requestId,
      slideId: request.slideId,
      ok: res.ok,
      slide: res.slide,
      qualityReport: res.qualityReport,
      error: res.error,
      privacyBlocked: res.privacyBlocked,
    });
  }

  private async handleSlidesAgentChat(
    replyWin: Window,
    request: import("../core/types").SlideDeckAgentChatRequest,
  ): Promise<void> {
    const res = await slidesStudioManager.runDeckAgentChat({
      win: this.win,
      request,
      runtime: this.getProviderRuntime(),
      onEvent: (ev) => {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:slidesAgentEvent",
          requestId: request.requestId,
          phase: ev.phase,
          detail: ev.detail,
          reasoningDelta: ev.reasoningDelta,
          toolActivity: ev.toolActivity,
        });
      },
    });
    this.postToWindow(replyWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:slidesAgentResult",
      requestId: request.requestId,
      ok: res.ok,
      reply: res.reply,
      reasoning: res.reasoning,
      toolActivities: res.toolActivities,
      deck: res.deck,
      actions: res.actions,
      focusSlideIndex: res.focusSlideIndex,
      durationMs: res.durationMs,
      aborted: res.aborted,
      error: res.error,
      privacyBlocked: res.privacyBlocked,
    });
  }

  public openBenchmarkExplorerWindow(opts?: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    focusHint?: string;
    sourceLabel?: string;
    matrixSnapshot?: ExtractionTableState;
    datasetId?: string;
  }): void {
    try {
      this.pendingBenchmarkLaunch = opts ?? null;
      const existing = this.getBenchmarkWindow();
      if (existing) {
        existing.focus();
        this.syncBenchmarkWindowTitle();
        this.sendInitPayloadToWindow(existing);
        void this.sendBenchmarkInitToWindow(existing);
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/benchmark.html?slot=benchmark&token=${encodeURIComponent(this.bridgeToken)}`;
      const availW = Math.max(960, Number(this.win.screen?.availWidth ?? 1440));
      const availH = Math.max(660, Number(this.win.screen?.availHeight ?? 900));
      const initW = Math.min(1380, Math.max(1080, availW - 60));
      const initH = Math.min(860, Math.max(680, availH - 72));
      const features = `chrome,centerscreen,resizable,dialog=no,width=${initW},height=${initH}`;
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-benchmark-explorer-window", features, this.win)
          : this.win.open(url, "prism-benchmark-explorer-window", features);

      if (opened) {
        this.benchmarkWin = opened;
        opened.addEventListener(
          "load",
          () => {
            this.benchmarkWin = opened;
            this.syncBenchmarkWindowTitle();
            opened.addEventListener(
              "unload",
              () => {
                benchmarkExplorerManager.cancelAll();
                if (this.benchmarkWin === opened) {
                  this.benchmarkWin = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Benchmark Explorer window");
    }
  }

  private async sendBenchmarkInitToWindow(targetWin: Window): Promise<void> {
    try {
      const launch = this.pendingBenchmarkLaunch ?? undefined;
      this.pendingBenchmarkLaunch = null;
      const context = await benchmarkExplorerManager.buildInitContext(this.win, launch);
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:benchmarkInitContext",
        context,
      });
    } catch (err) {
      logger.error(err, "Failed to initialize Prism Benchmark Explorer context");
    }
  }

  public openFieldPulseWindow(opts?: { collectionKey?: string; autoScan?: boolean }): void {
    try {
      this.pendingFieldPulseLaunch = opts ?? null;
      const existing = this.getFieldPulseWindow();
      if (existing) {
        existing.focus();
        this.syncFieldPulseWindowTitle();
        this.sendInitPayloadToWindow(existing);
        void this.sendFieldPulseInitToWindow(existing);
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/field-pulse.html?slot=fieldPulse&token=${encodeURIComponent(this.bridgeToken)}`;
      const availW = Math.max(960, Number(this.win.screen?.availWidth ?? 1440));
      const availH = Math.max(660, Number(this.win.screen?.availHeight ?? 900));
      const initW = Math.min(1320, Math.max(1020, availW - 80));
      const initH = Math.min(860, Math.max(660, availH - 80));
      const features = `chrome,centerscreen,resizable,dialog=no,width=${initW},height=${initH}`;
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-field-pulse-window", features, this.win)
          : this.win.open(url, "prism-field-pulse-window", features);

      if (opened) {
        this.fieldPulseWin = opened;
        opened.addEventListener(
          "load",
          () => {
            this.fieldPulseWin = opened;
            this.syncFieldPulseWindowTitle();
            opened.addEventListener(
              "unload",
              () => {
                if (this.fieldPulseWin === opened) {
                  this.fieldPulseWin = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Field Pulse window");
    }
  }

  private async sendFieldPulseInitToWindow(targetWin: Window): Promise<void> {
    try {
      const launch = this.pendingFieldPulseLaunch ?? undefined;
      this.pendingFieldPulseLaunch = null;
      const context = await fieldPulseManager.getInitContext({
        preselectCollectionKey: launch?.collectionKey,
        autoScan: launch?.autoScan,
      });
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:fieldPulseInitContext",
        context,
      });
    } catch (err) {
      logger.error(err, "Failed to initialize Prism Field Pulse context");
    }
  }

  public openCanvasWindow(seed?: import("../core/types").ResearchCanvasSeedPayload): void {
    try {
      this.pendingCanvasSeed = seed ?? null;
      const existing = this.getCanvasWindow();
      if (existing) {
        existing.focus();
        this.syncCanvasWindowTitle();
        this.sendInitPayloadToWindow(existing);
        void this.sendCanvasInitToWindow(existing);
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/canvas.html?slot=canvas&token=${encodeURIComponent(this.bridgeToken)}`;
      const availW = Math.max(1040, Number(this.win.screen?.availWidth ?? 1440));
      const availH = Math.max(700, Number(this.win.screen?.availHeight ?? 900));
      const initW = Math.min(1460, Math.max(1120, availW - 64));
      const initH = Math.min(920, Math.max(700, availH - 64));
      const features = `chrome,centerscreen,resizable,dialog=no,width=${initW},height=${initH}`;
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-research-canvas-window", features, this.win)
          : this.win.open(url, "prism-research-canvas-window", features);

      if (opened) {
        this.canvasWin = opened;
        opened.addEventListener(
          "load",
          () => {
            this.canvasWin = opened;
            this.syncCanvasWindowTitle();
            opened.addEventListener(
              "unload",
              () => {
                void researchCanvasManager.flushSyncSave();
                if (this.canvasWin === opened) {
                  this.canvasWin = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Research Canvas window");
    }
  }

  private async sendCanvasInitToWindow(targetWin: Window): Promise<void> {
    try {
      const seed = this.pendingCanvasSeed ?? undefined;
      this.pendingCanvasSeed = null;
      const context = await researchCanvasManager.getInitContext(seed);
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:canvasInitContext",
        context,
      });
    } catch (err) {
      logger.error(err, "Failed to initialize Prism Research Canvas context");
    }
  }

  private async handleCanvasSynthesizeRegion(
    replyWin: Window,
    data: Extract<UiToHostMessage, { type: "ui:canvasSynthesizeRegion" }>,
  ): Promise<void> {
    if (data.target === "workspace_chat") {
      try {
        const prompt = buildWorkspaceChatSynthesisPrompt(data.nodes, data.edges, data.mode);
        const mentions: MentionCandidate[] = [];
        const seenKeys = new Set<string>();
        const libId = Zotero.Libraries.userLibraryID;
        for (const n of data.nodes) {
          if (n.deletedAt || !n.itemKey || seenKeys.has(n.itemKey)) continue;
          seenKeys.add(n.itemKey);
          const item =
            Zotero.Items.getByLibraryAndKey(n.libraryID ?? libId, n.itemKey) ??
            (await this.resolveItemAcrossLibraries(n.itemKey, n.libraryID));
          if (item && !item.deleted && item.isRegularItem?.()) {
            const m = buildMentionCandidateFromItem(item);
            if (m) mentions.push(m);
          }
          if (mentions.length >= 15) break;
        }

        this.pendingLibraryAction = {
          actionId: "canvas-synthesize-region",
          label: "Research Canvas Synthesis",
          prompt,
          sendImmediately: false,
          targetStoreKey: WORKSPACE_STORE_KEY,
          mentions,
          totalSelected: seenKeys.size,
          cappedAt: 15,
        };

        try {
          this.win.focus();
        } catch {
          // Ignore focus errors
        }
        this.tryMountSlots();
        const slot = this.getActiveLibrarySlot() ?? this.getCurrentSlot();
        if (slot) {
          this.activateSlot(slot);
          if (slot.uiReady) {
            this.postToSlot(slot, {
              channel: BRIDGE_CHANNEL,
              type: "host:contextUpdated",
              context: detectReadingContext(this.win),
            });
            this.flushPendingAttachments(slot);
            this.focusSlotInput(slot);
          }
        }
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:canvasSynthesizeResult",
          requestId: data.requestId,
          ok: true,
        });
      } catch (err) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:canvasSynthesizeResult",
          requestId: data.requestId,
          ok: false,
          error: formatZoteroError(err),
        });
      }
      return;
    }

    const res = await researchCanvasManager.runSynthesizeRegion({
      nodes: data.nodes,
      edges: data.edges,
      mode: data.mode,
      overrideProviderId: data.overrideProviderId,
      overrideModel: data.overrideModel,
      runtime: this.getProviderRuntime(),
    });
    this.postToWindow(replyWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:canvasSynthesizeResult",
      requestId: data.requestId,
      ok: res.ok,
      draftTitle: res.draftTitle,
      draftMarkdown: res.draftMarkdown,
      modelLabel: res.modelLabel,
      privacyBlocked: res.privacyBlocked,
      error: res.error,
    });
  }

  private broadcastFieldPulseStatus(
    status: import("../core/types").FieldPulseStatusSummary,
  ): void {
    const payload: HostToUiMessage = {
      channel: BRIDGE_CHANNEL,
      type: "host:fieldPulseStatus",
      status,
    };
    const settingsWin = this.getSettingsWindow();
    if (settingsWin) {
      this.postToWindow(settingsWin, payload);
    }
    for (const slot of this.slots.values()) {
      if (slot.uiReady) {
        this.postToSlot(slot, payload);
      }
    }
  }

  private async handleRunBenchmarkExtraction(
    replyWin: Window,
    request: import("../core/types").BenchmarkExtractRequest,
  ): Promise<void> {
    const res = await benchmarkExplorerManager.extractBenchmarkDataset({
      win: this.win,
      request,
      runtime: this.getProviderRuntime(),
      onProgress: (update) => {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:benchmarkProgress",
          requestId: request.requestId,
          phase: update.phase,
          completed: update.completed,
          total: update.total,
          detail: update.detail,
        });
      },
    });
    this.postToWindow(replyWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:benchmarkResult",
      requestId: request.requestId,
      ok: res.ok,
      dataset: res.dataset,
      aborted: res.aborted,
      error: res.error,
      privacyBlocked: res.privacyBlocked,
    });
  }

  private async handleBuildCitationGraph(
    replyWin: Window,
    data: {
      requestId: string;
      seedItemKeys: string[];
      mode: import("../core/types").CitationGraphMode;
      libraryID?: number;
      forceRefresh?: boolean;
      maxNodes?: number;
    },
  ): Promise<void> {
    try {
      const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
      const graph = await citationGraphManager.buildGraph({
        requestId: data.requestId,
        seedItemKeys: data.seedItemKeys,
        mode: data.mode,
        libraryID: data.libraryID ?? ctx.libraryID,
        forceRefresh: data.forceRefresh,
        maxNodes: data.maxNodes,
        onProgress: (phase, completed, total, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:graphBuildProgress",
            requestId: data.requestId,
            phase,
            completed,
            total,
            detail,
          });
        },
      });
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:graphBuildResult",
        requestId: data.requestId,
        ok: true,
        graph,
      });
    } catch (err) {
      const msg = formatZoteroError(err);
      if (msg.toLowerCase().includes("abort")) {
        return;
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:graphBuildResult",
        requestId: data.requestId,
        ok: false,
        error: msg,
      });
    }
  }

  private async handleGraphInspectNode(
    replyWin: Window,
    requestId: string,
    nodeId: string,
    itemKey?: string,
    libraryID?: number,
  ): Promise<void> {
    try {
      if (!itemKey) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:graphNodeDetails",
          requestId,
          nodeId,
          brief: null,
        });
        return;
      }
      const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
      const details = await citationGraphManager.inspectLocalNodeDetails(
        itemKey,
        libraryID ?? ctx.libraryID,
      );
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:graphNodeDetails",
        requestId,
        nodeId,
        brief: details.brief,
        abstractText: details.abstractText,
        collectionKeys: details.collectionKeys,
        collectionNames: details.collectionNames,
      });
    } catch (err) {
      logger.debug(`Graph node inspect failed: ${formatZoteroError(err)}`);
    }
  }

  private async handleGraphProposeImport(
    replyWin: Window,
    data: {
      requestId: string;
      nodes: import("../core/types").CitationGraphImportNodeInput[];
      collectionKey?: string;
      collectionName?: string;
      libraryID?: number;
    },
  ): Promise<void> {
    try {
      const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
      const libraryID =
        data.libraryID ??
        ctx.libraryID ??
        (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
      const res = await libraryMutationManager.proposeImportPapers({
        summary:
          data.nodes.length === 1
            ? `Import "${data.nodes[0]!.title.slice(0, 72)}" from Citation Graph`
            : `Import ${data.nodes.length} papers from Citation Graph`,
        libraryID,
        papers: data.nodes.slice(0, 10).map((n) => ({
          doi: n.doi,
          title: n.title,
          authors: n.authors,
          year: n.year,
          venue: n.venue,
          abstractText: n.abstractText,
          url: n.url,
          openAccessPdfUrl: n.openAccessPdfUrl,
          collectionKey: data.collectionKey,
          collectionName: data.collectionName,
        })),
      });

      if (!res.proposal || res.error) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:graphImportProposal",
          requestId: data.requestId,
          error: res.error || "Could not prepare import proposal.",
        });
        return;
      }

      const nodeIdBySpecId: Record<string, string> = {};
      const usedNodeIds = new Set<string>();
      const specs = res.proposal.paperImports ?? [];
      for (let idx = 0; idx < specs.length; idx += 1) {
        const spec = specs[idx]!;
        const specDoi = normalizeGraphDoi(spec.doi);
        const specTitle = normalizeGraphTitle(spec.title);
        let match = data.nodes.find((n) => {
          if (usedNodeIds.has(n.nodeId)) return false;
          const nDoi = normalizeGraphDoi(n.doi);
          if (specDoi && nDoi && specDoi === nDoi) return true;
          const nTitle = normalizeGraphTitle(n.title);
          return Boolean(specTitle && nTitle && specTitle === nTitle);
        });
        if (!match && specTitle) {
          let bestSim = 0;
          for (const n of data.nodes) {
            if (usedNodeIds.has(n.nodeId)) continue;
            const sim = computeTitleSimilarity(specTitle, n.title);
            if (sim >= 0.72 && sim > bestSim) {
              bestSim = sim;
              match = n;
            }
          }
        }
        if (!match && specs.length === data.nodes.length && data.nodes[idx] && !usedNodeIds.has(data.nodes[idx]!.nodeId)) {
          match = data.nodes[idx];
        }
        if (match) {
          usedNodeIds.add(match.nodeId);
          nodeIdBySpecId[spec.id] = match.nodeId;
        }
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:graphImportProposal",
        requestId: data.requestId,
        proposal: res.proposal,
        nodeIdBySpecId,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:graphImportProposal",
        requestId: data.requestId,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleGraphCommitImport(
    replyWin: Window,
    data: {
      requestId: string;
      proposalId: string;
      selectedItemIds: string[];
      proposal: import("../core/types").ApprovalProposal;
      nodeIdBySpecId: Record<string, string>;
      libraryID?: number;
    },
  ): Promise<void> {
    try {
      const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
      const libraryID =
        data.libraryID ??
        data.proposal.libraryID ??
        ctx.libraryID ??
        (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
      const committed = await libraryMutationManager.commitProposal(data.proposalId, {
        selectedItemIds: data.selectedItemIds,
        fallbackProposal: data.proposal,
        libraryID,
        onProgress: (prog) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:graphImportProposal",
            requestId: data.requestId,
            proposal: prog,
            nodeIdBySpecId: data.nodeIdBySpecId,
          });
        },
      });
      if (!committed) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:graphImportCommitted",
          requestId: data.requestId,
          proposal: { ...data.proposal, status: "pending", error: "Import failed." },
          importedNodes: [],
          error: "Import failed.",
        });
        return;
      }

      const importedNodes: Array<{
        nodeId: string;
        itemKey: string;
        collectionKeys?: string[];
        collectionNames?: string[];
      }> = [];
      for (const spec of committed.paperImports ?? []) {
        const nodeId = data.nodeIdBySpecId[spec.id];
        if (!nodeId || !spec.importedItemKey) continue;
        const details = await citationGraphManager.inspectLocalNodeDetails(
          spec.importedItemKey,
          libraryID,
        );
        importedNodes.push({
          nodeId,
          itemKey: spec.importedItemKey,
          collectionKeys: details.collectionKeys,
          collectionNames: details.collectionNames,
        });
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:graphImportCommitted",
        requestId: data.requestId,
        proposal: committed,
        importedNodes,
        error: committed.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:graphImportCommitted",
        requestId: data.requestId,
        proposal: { ...data.proposal, status: "pending", error: formatZoteroError(err) },
        importedNodes: [],
        error: formatZoteroError(err),
      });
    }
  }

  private async handleGraphUndoImport(
    replyWin: Window,
    data: {
      requestId: string;
      proposalId: string;
      proposal: import("../core/types").ApprovalProposal;
      nodeIdBySpecId: Record<string, string>;
    },
  ): Promise<void> {
    try {
      const undone = await libraryMutationManager.undoProposal(data.proposalId, data.proposal);
      const revertedNodeIds: string[] = [];
      if (undone && undone.status === "undone") {
        for (const spec of undone.paperImports ?? []) {
          const nodeId = data.nodeIdBySpecId[spec.id];
          if (nodeId && spec.importedItemKey) {
            revertedNodeIds.push(nodeId);
          }
        }
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:graphImportUndone",
        requestId: data.requestId,
        proposal: undone ?? { ...data.proposal, status: "committed", error: "Undo failed." },
        revertedNodeIds,
        error: undone?.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:graphImportUndone",
        requestId: data.requestId,
        proposal: { ...data.proposal, status: "committed", error: formatZoteroError(err) },
        revertedNodeIds: [],
        error: formatZoteroError(err),
      });
    }
  }

  private async handleGraphOpenInChat(
    itemKeys: string[],
    compare: boolean,
    libraryID?: number,
  ): Promise<void> {
    if (typeof Zotero === "undefined" || itemKeys.length === 0) return;
    try {
      const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
      const libId = libraryID ?? ctx.libraryID ?? Zotero.Libraries.userLibraryID;
      const items = itemKeys
        .map((k) => Zotero.Items.getByLibraryAndKey(libId, k))
        .filter((it): it is Zotero.Item => Boolean(it && !it.deleted && it.isRegularItem?.()));
      if (items.length === 0) return;

      this.win.focus();

      if (compare || items.length >= 2) {
        const mentions = items
          .slice(0, 15)
          .map((it) => buildMentionCandidateFromItem(it))
          .filter((m): m is MentionCandidate => Boolean(m));
        if (mentions.length > 0) {
          this.compareSelectedPapersInPrism(mentions, mentions.length, 15);
        }
        return;
      }

      // Single paper: select in Library pane and activate Prism sidebar
      const target = items[0]!;
      try {
        selectLibraryTab(this.win);
        const zPane = (
          this.win as unknown as { ZoteroPane?: { selectItem?: (id: number) => Promise<void> } }
        ).ZoteroPane;
        await zPane?.selectItem?.(target.id);
      } catch {
        // Best-effort item selection
      }
      this.tryMountSlots();
      const slot = this.getActiveLibrarySlot() ?? this.getCurrentSlot();
      if (slot) {
        this.activateSlot(slot);
        this.pushContext(true);
      }
    } catch (err) {
      logger.error(err, "Failed opening graph paper(s) in Prism chat");
    }
  }

  /**
   * Launches Cross-Paper Contradiction & Consensus Radar (Epic 19) inside Prism's Workspace
   * chat from Library right-click, Collection right-click, or the Research Extraction Matrix.
   */
  public launchContradictionRadar(preset: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    focusQuery?: string;
    sourceLabel?: string;
    matrixHints?: import("../core/types").ContradictionRadarMatrixHint[];
    mentions?: MentionCandidate[];
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore window focus failure
    }
    this.pendingContradictionPreset = {
      itemKeys: preset.itemKeys,
      collectionKey: preset.collectionKey,
      libraryID: preset.libraryID,
      focusQuery: preset.focusQuery,
      sourceLabel: preset.sourceLabel,
      matrixHints: preset.matrixHints,
      targetStoreKey: WORKSPACE_STORE_KEY,
      mentions: preset.mentions ?? [],
    };
    this.tryMountSlots();
    const slot = this.getActiveLibrarySlot() ?? this.getCurrentSlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  private async persistContradictionRadarNodeUpdate(
    storeKey: string,
    sessionId: string,
    nodeId: string,
    libraryID: number | undefined,
    updater: (node: import("../core/types").ChatNode) => import("../core/types").ChatNode,
  ): Promise<void> {
    try {
      const storageMode = this.getStorageMode();
      const defaultScope: ChatScope =
        storeKey === WORKSPACE_STORE_KEY ? "library" : "paper";
      const loaded = await chatStoreManager.loadStore(
        storeKey,
        defaultScope,
        storageMode,
        libraryID,
        { hydrateMedia: "active-visuals" },
      );
      const session = loaded.store.sessions[sessionId];
      const targetNode = session?.nodes[nodeId];
      if (!session || !targetNode) return;

      const updatedNode = updater(targetNode);
      const now = Date.now();
      const nextStore: PaperChatStore = {
        ...loaded.store,
        updatedAt: now,
        sessions: {
          ...loaded.store.sessions,
          [sessionId]: {
            ...session,
            updatedAt: now,
            nodes: {
              ...session.nodes,
              [nodeId]: updatedNode,
            },
          },
        },
      };
      chatStoreManager.scheduleSave(nextStore, storageMode, [], true, undefined, libraryID);
    } catch (err) {
      logger.debug(`Host contradiction radar store persistence skipped: ${formatZoteroError(err)}`);
    }
  }

  private async handleRunXRayAnalysis(
    replyWin: Window,
    request: XRayRunRequest,
  ): Promise<void> {
    try {
      const runtime = this.getProviderRuntime();
      const result = await xrayLensManager.runXRayAnalysis({
        win: this.win,
        request,
        runtime,
        onProgress: (phase, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:xrayProgress",
            requestId: request.requestId,
            nodeId: request.nodeId,
            phase,
            detail,
          });
        },
      });

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:xrayResult",
        requestId: request.requestId,
        nodeId: request.nodeId,
        ok: result.ok,
        payload: result.payload,
        markdownSummary: result.markdownSummary,
        citations: result.citations,
        modelLabel: result.modelLabel,
        usage: result.usage,
        aborted: result.aborted,
        error: result.error,
        privacyBlocked: result.privacyBlocked,
      });
    } catch (err) {
      logger.error(err, "handleRunXRayAnalysis failed");
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:xrayResult",
        requestId: request.requestId,
        nodeId: request.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleRunContradictionRadar(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      focusQuery?: string;
      sourceLabel?: string;
      matrixHints?: import("../core/types").ContradictionRadarMatrixHint[];
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const result = await contradictionRadarManager.runRadarAnalysis(this.win, {
        requestId: data.requestId,
        itemKeys: data.itemKeys,
        collectionKey: data.collectionKey,
        libraryID: data.libraryID,
        focusQuery: data.focusQuery,
        sourceLabel: data.sourceLabel,
        matrixHints: data.matrixHints,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
        onProgress: (phase, completed, total, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:contradictionRadarProgress",
            requestId: data.requestId,
            storeKey: data.storeKey,
            sessionId: data.sessionId,
            nodeId: data.nodeId,
            phase,
            completed,
            total,
            detail,
          });
        },
      });

      if (result.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:contradictionRadarResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Cancelled.",
        });
        return;
      }

      if (result.ok && result.report) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          result.report.libraryID ?? data.libraryID,
          (node) => ({
            ...node,
            parts: [{ type: "markdown", text: result.markdownSummary ?? "" }],
            contradictionRadar: result.report,
            citations: result.citations ?? node.citations,
            model: result.modelLabel ?? node.model,
            usage: result.usage ?? node.usage,
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:contradictionRadarResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: result.ok,
        report: result.report,
        markdownSummary: result.markdownSummary,
        citations: result.citations,
        modelLabel: result.modelLabel,
        usage: result.usage,
        error: result.error,
        privacyBlocked: result.privacyBlocked,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:contradictionRadarResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleDraftContradictionParagraph(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      report: import("../core/types").ContradictionRadarReport;
      kind: import("../core/types").ContradictionDraftKind;
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const res = await contradictionRadarManager.generateManuscriptDraft(this.win, {
        requestId: data.requestId,
        report: data.report,
        kind: data.kind,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
      });

      if (res.ok && res.draft) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          data.report.libraryID,
          (node) => ({
            ...node,
            contradictionRadar: node.contradictionRadar
              ? {
                  ...node.contradictionRadar,
                  draftParagraph: res.draft,
                  updatedAt: Date.now(),
                }
              : {
                  ...data.report,
                  draftParagraph: res.draft,
                  updatedAt: Date.now(),
                },
            updatedAt: Date.now(),
          }),
        );
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:contradictionDraftResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        reportId: data.report.id,
        ok: res.ok,
        draft: res.draft,
        error: res.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:contradictionDraftResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        reportId: data.report.id,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleExportContradictionRadar(
    replyWin: Window,
    data: {
      requestId: string;
      report: import("../core/types").ContradictionRadarReport;
      format: import("../core/types").ContradictionRadarExportFormat;
    },
  ): Promise<void> {
    try {
      const res = await contradictionRadarManager.exportReport(this.win, data.report, data.format);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:contradictionExportResult",
        requestId: data.requestId,
        ok: res.ok,
        format: res.format,
        cancelled: res.cancelled,
        message: res.message,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:contradictionExportResult",
        requestId: data.requestId,
        ok: false,
        format: data.format,
        message: formatZoteroError(err),
      });
    }
  }

  public launchMathAudit(preset: {
    itemKey?: string;
    libraryID?: number;
    focusHint?: string;
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    this.pendingMathAuditPreset = {
      itemKey: preset.itemKey,
      libraryID: preset.libraryID,
      focusHint: preset.focusHint,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  public launchToyRepro(preset: {
    itemKey?: string;
    libraryID?: number;
    focusHint?: string;
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    this.pendingToyReproPreset = {
      itemKey: preset.itemKey,
      libraryID: preset.libraryID,
      focusHint: preset.focusHint,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  public launchCodeBridge(preset: {
    itemKey?: string;
    libraryID?: number;
    repoUrl?: string;
    focusHint?: string;
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    this.pendingCodeBridgePreset = {
      itemKey: preset.itemKey,
      libraryID: preset.libraryID,
      repoUrl: preset.repoUrl,
      focusHint: preset.focusHint,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  private async handleRunCodeBridge(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKey?: string;
      libraryID?: number;
      repoUrl?: string;
      focusHint?: string;
      localCodeSnippet?: string;
      forceRefresh?: boolean;
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const result = await codeBridgeManager.runCodeBridge({
        win: this.win,
        requestId: data.requestId,
        itemKey: data.itemKey,
        libraryID: data.libraryID,
        repoUrl: data.repoUrl,
        focusHint: data.focusHint,
        localCodeSnippet: data.localCodeSnippet,
        forceRefresh: data.forceRefresh,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
        onProgress: (phase, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:codeBridgeProgress",
            requestId: data.requestId,
            storeKey: data.storeKey,
            sessionId: data.sessionId,
            nodeId: data.nodeId,
            phase,
            detail,
          });
        },
      });

      if (result.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:codeBridgeResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Cancelled.",
        });
        return;
      }

      if (result.ok && result.report) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          result.report.libraryID ?? data.libraryID,
          (node) => ({
            ...node,
            parts: [{ type: "markdown", text: result.markdownSummary ?? "" }],
            codeBridge: result.report,
            citations: result.citations ?? node.citations,
            model: result.modelLabel ?? node.model,
            usage: result.usage ?? node.usage,
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:codeBridgeResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: result.ok,
        report: result.report,
        markdownSummary: result.markdownSummary,
        citations: result.citations,
        modelLabel: result.modelLabel,
        usage: result.usage,
        error: result.error,
        privacyBlocked: result.privacyBlocked,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:codeBridgeResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  public launchPaperDiff(preset: {
    baseItemKey: string;
    targetItemKey: string;
    baseLibraryID?: number;
    targetLibraryID?: number;
    focusHint?: string;
    preserveOrder?: boolean;
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    let resolvedBaseKey = preset.baseItemKey;
    let resolvedTargetKey = preset.targetItemKey;
    let resolvedBaseLib = preset.baseLibraryID;
    let resolvedTargetLib = preset.targetLibraryID;
    const mentions: AttachedMentionContext[] = [];
    if (typeof Zotero !== "undefined") {
      const lookupItem = (k: string, lib?: number): Zotero.Item | null => {
        const libs: number[] = [];
        if (typeof lib === "number") libs.push(lib);
        const userLib = Zotero.Libraries.userLibraryID;
        if (!libs.includes(userLib)) libs.push(userLib);
        for (const lid of libs) {
          try {
            const it = Zotero.Items.getByLibraryAndKey(lid, k);
            if (it && !it.deleted) return it;
          } catch {
            // Try next library
          }
        }
        try {
          for (const g of Zotero.Groups?.getAll?.() ?? []) {
            if (libs.includes(g.libraryID)) continue;
            const it = Zotero.Items.getByLibraryAndKey(g.libraryID, k);
            if (it && !it.deleted) return it;
          }
        } catch {
          // Ignore group lookup error
        }
        return null;
      };
      let baseItem = lookupItem(resolvedBaseKey, resolvedBaseLib);
      let targetItem = lookupItem(resolvedTargetKey, resolvedTargetLib);
      if (!preset.preserveOrder && baseItem && targetItem) {
        const ordered = resolvePaperDiffOrder(
          {
            itemKey: baseItem.key,
            libraryID: baseItem.libraryID,
            year: String(baseItem.getField?.("date") ?? baseItem.getField?.("year") ?? ""),
            item: baseItem,
          },
          {
            itemKey: targetItem.key,
            libraryID: targetItem.libraryID,
            year: String(targetItem.getField?.("date") ?? targetItem.getField?.("year") ?? ""),
            item: targetItem,
          },
        );
        baseItem = ordered.base.item;
        targetItem = ordered.target.item;
        resolvedBaseKey = baseItem.key;
        resolvedTargetKey = targetItem.key;
        resolvedBaseLib = baseItem.libraryID;
        resolvedTargetLib = targetItem.libraryID;
      }
      for (const item of [baseItem, targetItem]) {
        if (!item) continue;
        try {
          const m = buildMentionCandidateFromItem(item);
          if (m) mentions.push(m);
        } catch {
          // Ignore mention hydration failure
        }
      }
    }
    this.pendingPaperDiffPreset = {
      baseItemKey: resolvedBaseKey,
      targetItemKey: resolvedTargetKey,
      baseLibraryID: resolvedBaseLib,
      targetLibraryID: resolvedTargetLib,
      focusHint: preset.focusHint,
      targetStoreKey: WORKSPACE_STORE_KEY,
      mentions,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  private async handleRunPaperDiff(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      baseItemKey: string;
      targetItemKey: string;
      baseLibraryID?: number;
      targetLibraryID?: number;
      focusHint?: string;
      autoOrderByYear?: boolean;
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const result = await paperDiffManager.runPaperDiff({
        win: this.win,
        requestId: data.requestId,
        baseItemKey: data.baseItemKey,
        targetItemKey: data.targetItemKey,
        baseLibraryID: data.baseLibraryID,
        targetLibraryID: data.targetLibraryID,
        focusHint: data.focusHint,
        autoOrderByYear: data.autoOrderByYear,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
        onProgress: (phase, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:paperDiffProgress",
            requestId: data.requestId,
            storeKey: data.storeKey,
            sessionId: data.sessionId,
            nodeId: data.nodeId,
            phase,
            detail,
          });
        },
      });

      if (result.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:paperDiffResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Cancelled.",
        });
        return;
      }

      if (result.ok && result.payload) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          data.targetLibraryID ?? data.baseLibraryID,
          (node) => ({
            ...node,
            parts: [{ type: "paper_diff_card", payload: result.payload! }],
            citations: result.citations ?? node.citations,
            model: result.modelLabel ?? node.model,
            usage: result.usage ?? node.usage,
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:paperDiffResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: result.ok,
        payload: result.payload,
        markdownSummary: result.markdownSummary,
        citations: result.citations,
        modelLabel: result.modelLabel,
        usage: result.usage,
        error: result.error,
        privacyBlocked: result.privacyBlocked,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:paperDiffResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private broadcastTagTaxonomy(config: import("../core/types").TagTaxonomyConfig): void {
    const payload: HostToUiMessage = {
      channel: BRIDGE_CHANNEL,
      type: "host:tagTaxonomyUpdated",
      config,
    };
    for (const slot of this.slots.values()) {
      if (slot.uiReady) {
        this.postToSlot(slot, payload);
      }
    }
    if (this.settingsWin && !this.settingsWin.closed) {
      this.postToWindow(this.settingsWin, payload);
    }
  }

  private broadcastCollectionMemory(store: CollectionMemoryStore): void {
    const payload: HostToUiMessage = {
      channel: BRIDGE_CHANNEL,
      type: "host:collectionMemoryUpdated",
      store,
    };
    for (const slot of this.slots.values()) {
      if (slot.uiReady) {
        this.postToSlot(slot, payload);
      }
    }
    const canvasWin = this.getCanvasWindow();
    if (canvasWin && !canvasWin.closed) {
      this.postToWindow(canvasWin, payload);
    }
    const extractionWin = this.getExtractionWindow();
    if (extractionWin && !extractionWin.closed) {
      this.postToWindow(extractionWin, payload);
    }
  }

  public openCollectionMemoryHub(opts?: {
    collectionKey?: string;
    collectionName?: string;
    draft?: CollectionMemoryDraftInput;
    drafts?: CollectionMemoryDraftInput[];
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    this.pendingOpenCollectionMemory = {
      collectionKey: opts?.collectionKey,
      collectionName: opts?.collectionName,
      draft: opts?.draft,
      drafts: opts?.drafts,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.flushPendingAttachments(slot);
    }
  }

  public launchResearchGaps(preset: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    focusQuery?: string;
    sourceLabel?: string;
    matrixHints?: import("../core/types").ContradictionRadarMatrixHint[];
    mentions?: AttachedMentionContext[];
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    let mentions: AttachedMentionContext[] = preset.mentions ? [...preset.mentions] : [];
    if (mentions.length === 0 && typeof Zotero !== "undefined") {
      const userLib = Zotero.Libraries.userLibraryID;
      const libId = preset.libraryID ?? userLib;
      const lookupLibs: number[] = [libId];
      if (!lookupLibs.includes(userLib)) lookupLibs.push(userLib);
      try {
        for (const g of Zotero.Groups?.getAll?.() ?? []) {
          if (!lookupLibs.includes(g.libraryID)) lookupLibs.push(g.libraryID);
        }
      } catch {
        // Ignore group enumeration failure
      }
      if (preset.collectionKey) {
        for (const lid of lookupLibs) {
          try {
            const col = Zotero.Collections.getByLibraryAndKey(lid, preset.collectionKey);
            if (col && typeof col === "object") {
              mentions = [buildMentionCandidateFromCollection(col)];
              break;
            }
          } catch {
            // Try next library
          }
        }
      } else if (preset.itemKeys && preset.itemKeys.length > 0) {
        for (const k of preset.itemKeys.slice(0, 15)) {
          for (const lid of lookupLibs) {
            try {
              const it = Zotero.Items.getByLibraryAndKey(lid, k);
              if (it && !it.deleted) {
                const m = buildMentionCandidateFromItem(it);
                if (m) mentions.push(m);
                break;
              }
            } catch {
              // Try next library
            }
          }
        }
      }
    }
    this.pendingResearchGapsPreset = {
      itemKeys: preset.itemKeys,
      collectionKey: preset.collectionKey,
      libraryID: preset.libraryID,
      focusQuery: preset.focusQuery,
      sourceLabel: preset.sourceLabel,
      matrixHints: preset.matrixHints,
      targetStoreKey: WORKSPACE_STORE_KEY,
      mentions,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  private async handleRunResearchGaps(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      focusQuery?: string;
      sourceLabel?: string;
      matrixHints?: import("../core/types").ContradictionRadarMatrixHint[];
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const result = await researchGapsManager.runResearchGaps({
        win: this.win,
        requestId: data.requestId,
        itemKeys: data.itemKeys,
        collectionKey: data.collectionKey,
        libraryID: data.libraryID,
        focusQuery: data.focusQuery,
        sourceLabel: data.sourceLabel,
        matrixHints: data.matrixHints,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
        onProgress: (phase, completed, total, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:researchGapsProgress",
            requestId: data.requestId,
            storeKey: data.storeKey,
            sessionId: data.sessionId,
            nodeId: data.nodeId,
            phase,
            completed,
            total,
            detail,
          });
        },
      });

      if (result.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:researchGapsResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Cancelled.",
        });
        return;
      }

      if (result.ok && result.payload) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          data.libraryID,
          (node) => ({
            ...node,
            parts: [{ type: "research_gaps_card", payload: result.payload! }],
            citations: result.citations ?? node.citations,
            model: result.modelLabel ?? node.model,
            usage: result.usage ?? node.usage,
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:researchGapsResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: result.ok,
        payload: result.payload,
        markdownSummary: result.markdownSummary,
        citations: result.citations,
        modelLabel: result.modelLabel,
        usage: result.usage,
        error: result.error,
        privacyBlocked: result.privacyBlocked,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:researchGapsResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleDraftResearchGapsProposal(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      payload: import("../core/types").ResearchGapsPayload;
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const res = await researchGapsManager.draftProposalMotivation({
        payload: data.payload,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
      });

      if (res.ok && res.draft) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          data.payload.libraryID,
          (node) => ({
            ...node,
            parts: node.parts.map((part) =>
              part.type === "research_gaps_card"
                ? {
                    type: "research_gaps_card" as const,
                    payload: {
                      ...part.payload,
                      proposalDraft: res.draft,
                      updatedAt: Date.now(),
                    },
                  }
                : part,
            ),
            updatedAt: Date.now(),
          }),
        );
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:researchGapsDraftResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: res.ok,
        draft: res.draft,
        error: res.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:researchGapsDraftResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleExportResearchGaps(
    replyWin: Window,
    data: {
      requestId: string;
      payload: import("../core/types").ResearchGapsPayload;
      format: import("../core/types").ResearchGapsExportFormat;
    },
  ): Promise<void> {
    try {
      const res = await researchGapsManager.exportReport(this.win, data.payload, data.format);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:researchGapsExportResult",
        requestId: data.requestId,
        ok: res.ok,
        format: res.format,
        cancelled: res.cancelled,
        message: res.message,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:researchGapsExportResult",
        requestId: data.requestId,
        ok: false,
        format: data.format,
        message: formatZoteroError(err),
      });
    }
  }

  public launchPreprintUpgrade(preset: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    sourceLabel?: string;
    mentions?: AttachedMentionContext[];
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    const mentions = this.hydrateMentionsForPreset(preset);
    this.pendingPreprintUpgradePreset = {
      itemKeys: preset.itemKeys,
      collectionKey: preset.collectionKey,
      libraryID: preset.libraryID,
      sourceLabel: preset.sourceLabel,
      targetStoreKey: WORKSPACE_STORE_KEY,
      mentions,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  public launchReadingQueue(preset: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    sourceLabel?: string;
    mentions?: AttachedMentionContext[];
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    const mentions = this.hydrateMentionsForPreset(preset);
    this.pendingReadingQueuePreset = {
      itemKeys: preset.itemKeys,
      collectionKey: preset.collectionKey,
      libraryID: preset.libraryID,
      sourceLabel: preset.sourceLabel,
      targetStoreKey: WORKSPACE_STORE_KEY,
      mentions,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  public launchGuidedRead(preset: {
    itemKey: string;
    libraryID?: number;
    paperTitle?: string;
    focusHint?: string;
    mentions?: AttachedMentionContext[];
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
    const targetStoreKey = preset.itemKey || ctx.itemKey || WORKSPACE_STORE_KEY;
    this.pendingGuidedReadPreset = {
      itemKey: preset.itemKey,
      libraryID: preset.libraryID,
      paperTitle: preset.paperTitle,
      focusHint: preset.focusHint,
      targetStoreKey,
      mentions: preset.mentions,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  public launchControlledAutoTag(preset: {
    itemKeys: string[];
    libraryID?: number;
    sourceLabel?: string;
    mentions?: import("../core/types").MentionCandidate[];
    userInstruction?: string;
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    this.pendingControlledAutoTagPreset = {
      itemKeys: preset.itemKeys.slice(0, 50),
      libraryID: preset.libraryID,
      sourceLabel: preset.sourceLabel,
      mentions: preset.mentions,
      userInstruction: preset.userInstruction,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  public launchReadingPath(preset: {
    itemKey: string;
    libraryID?: number;
    paperTitle?: string;
    focusHint?: string;
    mentions?: AttachedMentionContext[];
  }): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
    const targetStoreKey = preset.itemKey || ctx.itemKey || WORKSPACE_STORE_KEY;
    this.pendingReadingPathPreset = {
      itemKey: preset.itemKey,
      libraryID: preset.libraryID,
      paperTitle: preset.paperTitle,
      focusHint: preset.focusHint,
      targetStoreKey,
      mentions: preset.mentions,
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  private hydrateMentionsForPreset(preset: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    mentions?: AttachedMentionContext[];
  }): AttachedMentionContext[] {
    if (preset.mentions && preset.mentions.length > 0) return [...preset.mentions];
    const mentions: AttachedMentionContext[] = [];
    if (typeof Zotero === "undefined") return mentions;
    const userLib = Zotero.Libraries.userLibraryID;
    const libId = preset.libraryID ?? userLib;
    const lookupLibs: number[] = [libId];
    if (!lookupLibs.includes(userLib)) lookupLibs.push(userLib);
    try {
      for (const g of Zotero.Groups?.getAll?.() ?? []) {
        if (!lookupLibs.includes(g.libraryID)) lookupLibs.push(g.libraryID);
      }
    } catch {
      // Ignore
    }
    if (preset.collectionKey) {
      for (const lid of lookupLibs) {
        try {
          const col = Zotero.Collections.getByLibraryAndKey(lid, preset.collectionKey);
          if (col && typeof col === "object") {
            mentions.push(buildMentionCandidateFromCollection(col));
            break;
          }
        } catch {
          // Try next
        }
      }
    } else if (preset.itemKeys && preset.itemKeys.length > 0) {
      for (const k of preset.itemKeys.slice(0, 15)) {
        for (const lid of lookupLibs) {
          try {
            const it = Zotero.Items.getByLibraryAndKey(lid, k);
            if (it && !it.deleted) {
              const m = buildMentionCandidateFromItem(it);
              if (m) mentions.push(m);
              break;
            }
          } catch {
            // Try next
          }
        }
      }
    }
    return mentions;
  }

  private async handleRunPreprintUpgrade(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      sourceLabel?: string;
    },
  ): Promise<void> {
    try {
      const res = await libraryHygieneManager.runPreprintUpgradeScan({
        win: this.win,
        requestId: data.requestId,
        itemKeys: data.itemKeys,
        collectionKey: data.collectionKey,
        libraryID: data.libraryID,
        sourceLabel: data.sourceLabel,
        onProgress: (phase, completed, total, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:preprintUpgradeProgress",
            requestId: data.requestId,
            storeKey: data.storeKey,
            sessionId: data.sessionId,
            nodeId: data.nodeId,
            phase,
            completed,
            total,
            detail,
          });
        },
      });
      if (res.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:preprintUpgradeResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Cancelled.",
        });
        return;
      }
      if (res.ok && res.payload) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          res.payload.libraryID ?? data.libraryID,
          (node) => ({
            ...node,
            parts: [{ type: "preprint_upgrade_card", payload: res.payload! }],
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:preprintUpgradeResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: res.ok,
        payload: res.payload,
        error: res.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:preprintUpgradeResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleProposePreprintUpgrades(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      libraryID?: number;
      selectedItems: Array<{
        itemKey: string;
        itemType?: string;
        fields: Record<string, string>;
      }>;
    },
  ): Promise<void> {
    try {
      const res = await libraryHygieneManager.proposePreprintUpgrades({
        libraryID: data.libraryID,
        selectedItems: data.selectedItems,
      });
      if (!res.ok || !res.proposal) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:preprintUpgradeProposed",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: res.error || "Could not prepare preprint upgrade proposal.",
        });
        return;
      }
      await this.persistContradictionRadarNodeUpdate(
        data.storeKey,
        data.sessionId,
        data.nodeId,
        data.libraryID,
        (node) => ({
          ...node,
          proposals: [...(node.proposals ?? []), res.proposal!],
          updatedAt: Date.now(),
        }),
      );
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:preprintUpgradeProposed",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: true,
        proposal: res.proposal,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:preprintUpgradeProposed",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleRunReadingQueue(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      sourceLabel?: string;
    },
  ): Promise<void> {
    try {
      const res = await libraryHygieneManager.runSmartReadingQueue({
        win: this.win,
        requestId: data.requestId,
        itemKeys: data.itemKeys,
        collectionKey: data.collectionKey,
        libraryID: data.libraryID,
        sourceLabel: data.sourceLabel,
        onProgress: (phase, completed, total, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:readingQueueProgress",
            requestId: data.requestId,
            storeKey: data.storeKey,
            sessionId: data.sessionId,
            nodeId: data.nodeId,
            phase,
            completed,
            total,
            detail,
          });
        },
      });
      if (res.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:readingQueueResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Cancelled.",
        });
        return;
      }
      if (res.ok && res.payload) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          res.payload.libraryID ?? data.libraryID,
          (node) => ({
            ...node,
            parts: [{ type: "reading_queue_card", payload: res.payload! }],
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:readingQueueResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: res.ok,
        payload: res.payload,
        error: res.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:readingQueueResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleGenerateReadingQueueBrief(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKey: string;
      libraryID?: number;
    },
  ): Promise<void> {
    try {
      const res = await libraryHygieneManager.generateBriefForQueueItem({
        win: this.win,
        itemKey: data.itemKey,
        libraryID: data.libraryID,
        runtime: this.getProviderRuntime(),
      });
      if (res.ok && res.briefOneLiner) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          data.libraryID,
          (node) => ({
            ...node,
            parts: node.parts.map((part) =>
              part.type === "reading_queue_card"
                ? {
                    type: "reading_queue_card" as const,
                    payload: {
                      ...part.payload,
                      items: part.payload.items.map((it) =>
                        it.itemKey === data.itemKey
                          ? { ...it, hasBrief: true, briefOneLiner: res.briefOneLiner }
                          : it,
                      ),
                      updatedAt: Date.now(),
                    },
                  }
                : part,
            ),
            updatedAt: Date.now(),
          }),
        );
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:readingQueueBriefResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        itemKey: data.itemKey,
        ok: res.ok,
        briefOneLiner: res.briefOneLiner,
        error: res.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:readingQueueBriefResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        itemKey: data.itemKey,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleRunGuidedRead(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKey?: string;
      libraryID?: number;
      focusHint?: string;
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const res = await guidedReadManager.runGuidedRead({
        win: this.win,
        requestId: data.requestId,
        itemKey: data.itemKey,
        libraryID: data.libraryID,
        focusHint: data.focusHint,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
        onProgress: (phase, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:guidedReadProgress",
            requestId: data.requestId,
            nodeId: data.nodeId,
            phase,
            detail,
          });
        },
      });
      if (res.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:guidedReadResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Guided Paper Skim cancelled.",
        });
        return;
      }
      if (res.ok && res.payload) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          res.payload.libraryID ?? data.libraryID,
          (node) => ({
            ...node,
            parts: [{ type: "guided_read_card", payload: res.payload! }],
            citations: res.citations ?? node.citations,
            model: res.modelLabel ?? node.model,
            usage: res.usage ?? node.usage,
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:guidedReadResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: res.ok,
        payload: res.payload,
        markdownSummary: res.markdownSummary,
        citations: res.citations,
        modelLabel: res.modelLabel,
        usage: res.usage,
        error: res.error,
        privacyBlocked: res.privacyBlocked,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:guidedReadResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleProposeGuidedReadHighlights(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKey: string;
      libraryID?: number;
      passages: Array<{
        pageNumber: number;
        quoteText: string;
        color: string;
        comment: string;
        tags?: string[];
      }>;
    },
  ): Promise<void> {
    try {
      const res = await guidedReadManager.proposeGuidedReadHighlights(this.win, {
        itemKey: data.itemKey,
        libraryID: data.libraryID,
        passages: data.passages,
      });
      if (res.ok && res.proposal) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          data.libraryID,
          (node) => ({
            ...node,
            proposals: [...(node.proposals ?? []), res.proposal!],
            updatedAt: Date.now(),
          }),
        );
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:guidedReadHighlightsProposed",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: res.ok,
        proposal: res.proposal,
        error: res.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:guidedReadHighlightsProposed",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleRunControlledAutoTag(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKeys?: string[];
      libraryID?: number;
      userInstruction?: string;
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      let targetKeys = (data.itemKeys ?? []).filter(Boolean);
      let targetLibraryID = data.libraryID;
      if (targetKeys.length === 0) {
        // Fallback to active reader paper or currently selected library items (up to 50)
        const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
        targetLibraryID = targetLibraryID ?? ctx.libraryID ?? undefined;
        if (ctx.itemKey) {
          targetKeys = [ctx.itemKey];
        } else {
          try {
            const pane = (
              this.win as unknown as {
                ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] };
              }
            ).ZoteroPane;
            const selected = pane?.getSelectedItems?.() ?? [];
            const regularKeys: string[] = [];
            for (const raw of selected) {
              const item = raw?.isAttachment?.() || raw?.isNote?.() ? raw.parentItem : raw;
              if (item && !item.deleted && item.isRegularItem?.() && item.key) {
                if (!regularKeys.includes(item.key)) regularKeys.push(item.key);
                if (!targetLibraryID && item.libraryID) targetLibraryID = item.libraryID;
              }
              if (regularKeys.length >= 50) break;
            }
            targetKeys = regularKeys;
          } catch {
            // Non-fatal selection lookup fallback
          }
        }
      }

      if (targetKeys.length === 0) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:controlledAutoTagResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Open a paper, attach papers via @mention, or select 1–50 items in Zotero Library before running /controlled-tag.",
        });
        return;
      }

      const res = await tagTaxonomyManager.runControlledAutoTag({
        win: this.win,
        requestId: data.requestId,
        itemKeys: targetKeys,
        libraryID: targetLibraryID,
        userInstruction: data.userInstruction,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        modelsByProvider: this.getModelsByProviderRecord(),
        runtime: this.getProviderRuntime(),
        onProgress: (phase, completedItems, totalItems, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:controlledAutoTagProgress",
            requestId: data.requestId,
            nodeId: data.nodeId,
            phase,
            completedItems,
            totalItems,
            detail,
          });
        },
      });

      if (res.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:controlledAutoTagResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Controlled Auto-Tag cancelled.",
        });
        return;
      }

      if (res.ok) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          targetLibraryID,
          (node) => ({
            ...node,
            parts: res.markdownSummary
              ? [{ type: "markdown", text: res.markdownSummary }]
              : node.parts,
            proposals: res.proposal ? [res.proposal] : node.proposals,
            model: res.modelLabel ?? node.model,
            usage: res.usage ?? node.usage,
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:controlledAutoTagResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: res.ok,
        proposal: res.proposal,
        markdownSummary: res.markdownSummary,
        modelLabel: res.modelLabel,
        usage: res.usage,
        stats: res.stats,
        error: res.error,
        privacyBlocked: res.privacyBlocked,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:controlledAutoTagResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleRunReadingPath(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKey?: string;
      libraryID?: number;
      focusHint?: string;
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const res = await readingPathManager.runReadingPath({
        win: this.win,
        requestId: data.requestId,
        itemKey: data.itemKey,
        libraryID: data.libraryID,
        focusHint: data.focusHint,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
        onProgress: (phase, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:readingPathProgress",
            requestId: data.requestId,
            nodeId: data.nodeId,
            phase,
            detail,
          });
        },
      });
      if (res.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:readingPathResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Prerequisite Reading Path cancelled.",
        });
        return;
      }
      if (res.ok && res.payload) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          res.payload.targetLibraryID ?? data.libraryID,
          (node) => ({
            ...node,
            parts: [{ type: "reading_path_card", payload: res.payload! }],
            citations: res.citations ?? node.citations,
            model: res.modelLabel ?? node.model,
            usage: res.usage ?? node.usage,
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:readingPathResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: res.ok,
        payload: res.payload,
        markdownSummary: res.markdownSummary,
        citations: res.citations,
        modelLabel: res.modelLabel,
        usage: res.usage,
        error: res.error,
        privacyBlocked: res.privacyBlocked,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:readingPathResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleProposeReadingPathImport(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      libraryID?: number;
      papers: Array<{
        stepId: string;
        title: string;
        authors?: string[];
        year?: number;
        venue?: string;
        doi?: string;
        arxivId?: string;
        url?: string;
        openAccessPdfUrl?: string;
        reason?: string;
      }>;
    },
  ): Promise<void> {
    try {
      const libraryID =
        typeof data.libraryID === "number"
          ? data.libraryID
          : typeof Zotero !== "undefined"
            ? Zotero.Libraries.userLibraryID
            : 1;
      const selected = data.papers.slice(0, 10);
      if (selected.length === 0) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:readingPathImportProposed",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "No missing prerequisite papers selected to import.",
        });
        return;
      }

      const res = await libraryMutationManager.proposeImportPapers({
        summary:
          selected.length === 1
            ? `Import prerequisite "${selected[0]!.title.slice(0, 72)}"`
            : `Import ${selected.length} missing prerequisite papers from Reading Path`,
        libraryID,
        papers: selected.map((p) => ({
          doi: p.doi,
          title: p.title,
          authors: p.authors,
          year: p.year,
          venue: p.venue,
          url: p.url || (p.arxivId ? `https://arxiv.org/abs/${p.arxivId}` : undefined),
          openAccessPdfUrl:
            p.openAccessPdfUrl ||
            (p.arxivId ? `https://arxiv.org/pdf/${p.arxivId}.pdf` : undefined),
          reason: p.reason || "Prerequisite reading step",
        })),
      });

      if (!res.proposal || res.error) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:readingPathImportProposed",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: res.error || "Could not prepare OA paper import proposal.",
        });
        return;
      }

      await this.persistContradictionRadarNodeUpdate(
        data.storeKey,
        data.sessionId,
        data.nodeId,
        libraryID,
        (node) => ({
          ...node,
          proposals: [...(node.proposals ?? []), res.proposal!],
          updatedAt: Date.now(),
        }),
      );

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:readingPathImportProposed",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: true,
        proposal: res.proposal,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:readingPathImportProposed",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleOpenReadingPathBrief(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKey: string;
      libraryID?: number;
    },
  ): Promise<void> {
    try {
      const res = await readingPathManager.getOrGenerateBriefForStep({
        win: this.win,
        itemKey: data.itemKey,
        libraryID: data.libraryID,
        runtime: this.getProviderRuntime(),
      });
      if (res.ok && (res.briefOneLiner || res.briefCoreQuestion)) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          data.libraryID,
          (node) => ({
            ...node,
            parts: node.parts.map((part) =>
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
                              briefOneLiner: res.briefOneLiner ?? st.briefOneLiner,
                              briefCoreQuestion: res.briefCoreQuestion ?? st.briefCoreQuestion,
                              briefKeyMethod: res.briefKeyMethod ?? st.briefKeyMethod,
                              briefMainFindings: res.briefMainFindings ?? st.briefMainFindings,
                            }
                          : st,
                      ),
                      updatedAt: Date.now(),
                    },
                  }
                : part,
            ),
            updatedAt: Date.now(),
          }),
        );
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:readingPathBriefResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        itemKey: data.itemKey,
        ok: res.ok,
        briefOneLiner: res.briefOneLiner,
        briefCoreQuestion: res.briefCoreQuestion,
        briefKeyMethod: res.briefKeyMethod,
        briefMainFindings: res.briefMainFindings,
        error: res.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:readingPathBriefResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        itemKey: data.itemKey,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleExportCodeBridge(
    replyWin: Window,
    data: {
      requestId: string;
      report: import("../core/types").CodeBridgeReport;
      format: import("../core/types").CodeBridgeExportFormat;
    },
  ): Promise<void> {
    try {
      const res = await codeBridgeManager.exportReport(this.win, data.report, data.format);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:codeBridgeExportResult",
        requestId: data.requestId,
        format: data.format,
        ok: res.ok,
        cancelled: res.cancelled,
        message: res.message,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:codeBridgeExportResult",
        requestId: data.requestId,
        format: data.format,
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  public launchDeepResearch(preset: import("../core/types").DeepResearchLauncherPreset): void {
    try {
      this.win.focus();
    } catch {
      // Ignore focus error
    }
    const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
    const libraryID = preset.libraryID ?? ctx.libraryID;
    this.pendingDeepResearchPreset = {
      ...preset,
      libraryID,
      collections: preset.collections ?? deepResearchManager.listAvailableCollections(libraryID),
    };
    this.tryMountSlots();
    const slot = this.getCurrentSlot() ?? this.getActiveLibrarySlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context: detectReadingContext(this.win),
      });
      this.flushPendingAttachments(slot);
    }
  }

  private async handlePrepareDeepResearchPlan(
    replyWin: Window,
    data: {
      requestId: string;
      topic: string;
      scope: import("../core/types").DeepResearchScope;
      format: import("../core/types").DeepResearchOutputFormat;
      collectionKeys?: string[];
      seedItemKeys?: string[];
      libraryID?: number;
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
      const res = await deepResearchManager.preparePlan({
        requestId: data.requestId,
        topic: data.topic,
        scope: data.scope,
        format: data.format,
        collectionKeys: data.collectionKeys,
        seedItemKeys: data.seedItemKeys,
        libraryID: data.libraryID ?? ctx.libraryID,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
      });
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:deepResearchPlanReady",
        requestId: data.requestId,
        ok: res.ok,
        plan: res.plan,
        collections: res.collections,
        privacyBlocked: res.privacyBlocked,
        error: res.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:deepResearchPlanReady",
        requestId: data.requestId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleRunDeepResearch(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      topic: string;
      scope: import("../core/types").DeepResearchScope;
      format: import("../core/types").DeepResearchOutputFormat;
      collectionKeys?: string[];
      seedItemKeys?: string[];
      libraryID?: number;
      subQuestions?: import("../core/types").DeepResearchSubQuestion[];
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
      const result = await deepResearchManager.runDeepResearch({
        win: this.win,
        requestId: data.requestId,
        topic: data.topic,
        scope: data.scope,
        format: data.format,
        collectionKeys: data.collectionKeys,
        seedItemKeys: data.seedItemKeys,
        libraryID: data.libraryID ?? ctx.libraryID,
        subQuestions: data.subQuestions,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
        onProgress: (snap) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:deepResearchProgress",
            requestId: data.requestId,
            storeKey: data.storeKey,
            sessionId: data.sessionId,
            nodeId: data.nodeId,
            stage: snap.stage,
            detail: snap.detail,
            trace: snap.trace,
            subQuestions: snap.subQuestions,
            zoteroPaperCount: snap.zoteroPaperCount,
            webPaperCount: snap.webPaperCount,
            pdfsReadCount: snap.pdfsReadCount,
            evidenceCount: snap.evidenceCount,
            privacyLockedToLocal: snap.privacyLockedToLocal,
          });
        },
      });

      if (result.ok && result.report) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          result.report.libraryID ?? data.libraryID ?? ctx.libraryID,
          (node) => ({
            ...node,
            parts: [{ type: "markdown", text: result.markdownSummary ?? result.report!.reportMarkdown }],
            deepResearch: result.report,
            citations: result.citations ?? node.citations,
            model: result.modelLabel ?? node.model,
            usage: result.usage ?? node.usage,
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:deepResearchResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: result.ok,
        aborted: result.aborted,
        report: result.report,
        markdownSummary: result.markdownSummary,
        citations: result.citations,
        modelLabel: result.modelLabel,
        usage: result.usage,
        error: result.error,
        privacyBlocked: result.privacyBlocked,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:deepResearchResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleDeepResearchProposeImport(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      papers: import("../core/types").DeepResearchExternalPaperCandidate[];
      targetCollectionKey?: string;
      libraryID?: number;
    },
  ): Promise<void> {
    try {
      const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
      const libraryID =
        data.libraryID ??
        ctx.libraryID ??
        (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
      const selected = data.papers.slice(0, 10);
      if (selected.length === 0) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:deepResearchImportProposed",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Select at least one external paper to import.",
        });
        return;
      }

      const res = await libraryMutationManager.proposeImportPapers({
        summary:
          selected.length === 1
            ? `Import "${selected[0]!.title.slice(0, 72)}" from Deep Research`
            : `Batch import ${selected.length} papers discovered by Deep Research`,
        libraryID,
        papers: selected.map((p) => ({
          doi: p.doi,
          title: p.title,
          authors: p.authors,
          year: p.year,
          venue: p.venue,
          abstractText: p.abstractText,
          url: p.url,
          openAccessPdfUrl: p.openAccessPdfUrl,
          collectionKey: data.targetCollectionKey,
          reason: p.reason,
        })),
      });

      if (!res.proposal || res.error) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:deepResearchImportProposed",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: res.error || "Could not prepare batch import proposal.",
        });
        return;
      }

      await this.persistContradictionRadarNodeUpdate(
        data.storeKey,
        data.sessionId,
        data.nodeId,
        libraryID,
        (node) => ({
          ...node,
          proposals: [...(node.proposals ?? []), res.proposal!],
          updatedAt: Date.now(),
        }),
      );

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:deepResearchImportProposed",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: true,
        proposal: res.proposal,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:deepResearchImportProposed",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleDeepResearchExport(
    replyWin: Window,
    data: {
      requestId: string;
      report: import("../core/types").DeepResearchReport;
      citations?: import("../core/types").CitationAnchor[];
      format: import("../core/types").DeepResearchExportFormat;
    },
  ): Promise<void> {
    try {
      const res = await deepResearchManager.exportReport({
        win: this.win,
        report: data.report,
        citations: data.citations,
        format: data.format,
        copyToClipboard: (text) => this.copyText(text),
      });
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:deepResearchExportResult",
        requestId: data.requestId,
        format: data.format,
        ok: res.ok,
        cancelled: res.cancelled,
        message: res.message,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:deepResearchExportResult",
        requestId: data.requestId,
        format: data.format,
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  private async handleTranslateBilingualPage(
    replyWin: Window,
    data: {
      requestId: string;
      itemKey?: string;
      attachmentKey?: string;
      libraryID?: number;
      pageNumber: number;
      targetLang?: string;
      engine?: import("../core/types").BilingualTranslationEngineId;
      forceRetranslate?: boolean;
      overrideLocalProviderId?: string;
      overrideLocalModel?: string;
    },
  ): Promise<void> {
    try {
      const uiLocale = resolveUiLocale(this.getUiLocale(), this.getZoteroLocale());
      const res = await bilingualReaderManager.translatePage({
        win: this.win,
        requestId: data.requestId,
        itemKey: data.itemKey,
        attachmentKey: data.attachmentKey,
        libraryID: data.libraryID,
        pageNumber: data.pageNumber,
        targetLang: data.targetLang,
        engine: data.engine,
        forceRetranslate: data.forceRetranslate,
        overrideLocalProviderId: data.overrideLocalProviderId,
        overrideLocalModel: data.overrideLocalModel,
        uiLocale,
        runtime: this.getProviderRuntime(),
      });
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:bilingualPageResult",
        requestId: data.requestId,
        ok: res.ok,
        aborted: res.aborted,
        page: res.page,
        privacyBlocked: res.privacyBlocked,
        error: res.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:bilingualPageResult",
        requestId: data.requestId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleExportBilingualReading(
    replyWin: Window,
    data: {
      requestId: string;
      attachmentKey: string;
      itemKey?: string;
      libraryID?: number;
      paperTitle?: string;
      targetLang: string;
      format: import("../core/types").BilingualExportFormat;
      scope: import("../core/types").BilingualExportScope;
      currentPage?: number;
      rangeStart?: number;
      rangeEnd?: number;
    },
  ): Promise<void> {
    try {
      const res = await bilingualReaderManager.exportReadingCopy({
        win: this.win,
        attachmentKey: data.attachmentKey,
        paperTitle: data.paperTitle,
        targetLang: data.targetLang,
        format: data.format,
        scope: data.scope,
        currentPage: data.currentPage,
        rangeStart: data.rangeStart,
        rangeEnd: data.rangeEnd,
      });
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:bilingualExportResult",
        requestId: data.requestId,
        format: data.format,
        ok: res.ok,
        cancelled: res.cancelled,
        message: res.message,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:bilingualExportResult",
        requestId: data.requestId,
        format: data.format,
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  private async handleRunMathAudit(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKey?: string;
      libraryID?: number;
      focusHint?: string;
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const result = await mathTableAuditManager.runMathAudit({
        win: this.win,
        requestId: data.requestId,
        itemKey: data.itemKey,
        libraryID: data.libraryID,
        focusHint: data.focusHint,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
        onProgress: (phase, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:mathAuditProgress",
            requestId: data.requestId,
            storeKey: data.storeKey,
            sessionId: data.sessionId,
            nodeId: data.nodeId,
            phase,
            detail,
          });
        },
      });

      if (result.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:mathAuditResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Cancelled.",
        });
        return;
      }

      if (result.ok && result.report) {
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          result.report.libraryID ?? data.libraryID,
          (node) => ({
            ...node,
            parts: [{ type: "markdown", text: result.markdownSummary ?? "" }],
            mathAudit: result.report,
            citations: result.citations ?? node.citations,
            model: result.modelLabel ?? node.model,
            usage: result.usage ?? node.usage,
            error: undefined,
            updatedAt: Date.now(),
          }),
        );
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:mathAuditResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: result.ok,
        report: result.report,
        markdownSummary: result.markdownSummary,
        citations: result.citations,
        modelLabel: result.modelLabel,
        usage: result.usage,
        error: result.error,
        privacyBlocked: result.privacyBlocked,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:mathAuditResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleExportMathAudit(
    replyWin: Window,
    data: {
      requestId: string;
      report: import("../core/types").MathTableAuditReport;
      format: import("../core/types").MathTableAuditExportFormat;
    },
  ): Promise<void> {
    try {
      const res = await mathTableAuditManager.exportMathAudit(this.win, data.report, data.format);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:mathAuditExportResult",
        requestId: data.requestId,
        format: data.format,
        ok: res.ok,
        cancelled: res.cancelled,
        message: res.message,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:mathAuditExportResult",
        requestId: data.requestId,
        format: data.format,
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  private async handleRunToyRepro(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      itemKey?: string;
      libraryID?: number;
      focusHint?: string;
      seedEquationLatex?: string;
      overrideProviderId?: string;
      overrideModel?: string;
    },
  ): Promise<void> {
    try {
      const result = await mathTableAuditManager.runToyRepro({
        win: this.win,
        requestId: data.requestId,
        itemKey: data.itemKey,
        libraryID: data.libraryID,
        focusHint: data.focusHint,
        seedEquationLatex: data.seedEquationLatex,
        overrideProviderId: data.overrideProviderId,
        overrideModel: data.overrideModel,
        runtime: this.getProviderRuntime(),
        onProgress: (phase, detail) => {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:toyReproProgress",
            requestId: data.requestId,
            storeKey: data.storeKey,
            sessionId: data.sessionId,
            nodeId: data.nodeId,
            phase,
            detail,
          });
        },
      });

      if (result.aborted) {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:toyReproResult",
          requestId: data.requestId,
          storeKey: data.storeKey,
          sessionId: data.sessionId,
          nodeId: data.nodeId,
          ok: false,
          error: "Cancelled.",
        });
        return;
      }

      if (result.ok && result.payload) {
        const mediaRefs: import("../core/types").ContentPart[] = [];
        const pendingBlobs: import("../core/types").PendingMediaBlob[] = [];
        for (const img of result.ephemeralImages ?? []) {
          if (img.assetId && img.dataBase64) {
            mediaRefs.push({
              type: "media_ref",
              assetId: img.assetId,
              mimeType: img.mimeType,
              caption: img.caption,
              provider: img.provider,
              model: img.model,
            });
            pendingBlobs.push({
              assetId: img.assetId,
              mimeType: img.mimeType,
              dataBase64: img.dataBase64,
              caption: img.caption,
              provider: img.provider,
              model: img.model,
            });
          }
        }

        try {
          const storageMode = this.getStorageMode();
          const defaultScope: ChatScope =
            data.storeKey === WORKSPACE_STORE_KEY ? "library" : "paper";
          const libId = result.payload.libraryID ?? data.libraryID;
          const loaded = await chatStoreManager.loadStore(
            data.storeKey,
            defaultScope,
            storageMode,
            libId,
            { hydrateMedia: "active-visuals" },
          );
          const session = loaded.store.sessions[data.sessionId];
          const targetNode = session?.nodes[data.nodeId];
          if (session && targetNode) {
            const now = Date.now();
            const updatedNode: import("../core/types").ChatNode = {
              ...targetNode,
              parts: [
                { type: "markdown", text: result.markdownSummary ?? "" },
                ...mediaRefs,
              ],
              toyRepro: result.payload,
              citations: result.citations ?? targetNode.citations,
              model: result.modelLabel ?? targetNode.model,
              usage: result.usage ?? targetNode.usage,
              error: undefined,
              updatedAt: now,
            };
            const nextStore: PaperChatStore = {
              ...loaded.store,
              updatedAt: now,
              sessions: {
                ...loaded.store.sessions,
                [data.sessionId]: {
                  ...session,
                  updatedAt: now,
                  nodes: {
                    ...session.nodes,
                    [data.nodeId]: updatedNode,
                  },
                },
              },
            };
            chatStoreManager.scheduleSave(nextStore, storageMode, pendingBlobs, true, undefined, libId);
          }
        } catch (persistErr) {
          logger.debug(`Host toy repro store persistence skipped: ${formatZoteroError(persistErr)}`);
        }
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:toyReproResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: result.ok,
        payload: result.payload,
        markdownSummary: result.markdownSummary,
        citations: result.citations,
        ephemeralImages: result.ephemeralImages,
        modelLabel: result.modelLabel,
        usage: result.usage,
        error: result.error,
        privacyBlocked: result.privacyBlocked,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:toyReproResult",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async handleExportToyReproNotebook(
    replyWin: Window,
    data: {
      requestId: string;
      payload: import("../core/types").ToyReproNotebookPayload;
      format: import("../core/types").ToyReproExportFormat;
    },
  ): Promise<void> {
    try {
      const res = await mathTableAuditManager.exportToyRepro(this.win, data.payload, data.format);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:toyReproExportResult",
        requestId: data.requestId,
        format: data.format,
        ok: res.ok,
        cancelled: res.cancelled,
        message: res.message,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:toyReproExportResult",
        requestId: data.requestId,
        format: data.format,
        ok: false,
        message: formatZoteroError(err),
      });
    }
  }

  private async handleSaveToyReproToZotero(
    replyWin: Window,
    data: {
      requestId: string;
      storeKey: string;
      sessionId: string;
      nodeId: string;
      payload: import("../core/types").ToyReproNotebookPayload;
      libraryID?: number;
    },
  ): Promise<void> {
    try {
      const scope: ChatScope = data.storeKey === WORKSPACE_STORE_KEY ? "library" : "paper";
      const res = await mathTableAuditManager.proposeSaveToyReproToZotero({
        payload: data.payload,
        libraryID: data.libraryID,
        storeKey: data.storeKey,
        scope,
      });

      if (res.proposal) {
        const proposal = res.proposal;
        await this.persistContradictionRadarNodeUpdate(
          data.storeKey,
          data.sessionId,
          data.nodeId,
          proposal.libraryID,
          (node) => ({
            ...node,
            proposals: [...(node.proposals ?? []), proposal],
            updatedAt: Date.now(),
          }),
        );
      }

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:toyReproSaveZoteroProposal",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: Boolean(res.proposal),
        proposal: res.proposal,
        error: res.error,
      });
    } catch (err) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:toyReproSaveZoteroProposal",
        requestId: data.requestId,
        storeKey: data.storeKey,
        sessionId: data.sessionId,
        nodeId: data.nodeId,
        ok: false,
        error: formatZoteroError(err),
      });
    }
  }

  private async sendExtractionViewerStateToWindow(targetWin: Window | null): Promise<void> {
    if (!targetWin || targetWin.closed) return;
    try {
      const pending = this.pendingExtractionViewerState;
      this.pendingExtractionViewerState = null;
      const summaries = await extractionManager.listHistorySummaries();
      let table: ExtractionTableState | null = pending?.table ?? null;
      if (!table && pending?.tableId) {
        const latest = extractionManager.getLatestTable();
        if (latest?.id === pending.tableId) {
          table = latest;
        } else {
          table = await extractionManager.getHistoryTable(pending.tableId);
        }
      }
      if (!table) {
        table = extractionManager.getLatestTable();
        if (!table && summaries.length > 0 && summaries[0]) {
          table = await extractionManager.getHistoryTable(summaries[0].id);
        }
      }
      this.syncExtractionViewerWindowTitle(
        table ? (table.sourceLabel || table.title) : null,
        table?.id ?? null,
      );
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:extractionViewerInit",
        table,
        summaries,
        viewMode: pending?.viewMode,
        showInlineQuotes: pending?.showInlineQuotes,
        expandAllCells: pending?.expandAllCells,
        compactDensity: pending?.compactDensity,
        filterQuery: pending?.filterQuery,
      });
    } catch (err) {
      logger.error(err, "Failed to initialize Prism Matrix Viewer state");
    }
  }

  public openExtractionViewerWindow(options?: {
    table?: ExtractionTableState;
    tableId?: string;
    viewMode?: "rows" | "columns";
    showInlineQuotes?: boolean;
    expandAllCells?: boolean;
    compactDensity?: boolean;
    filterQuery?: string;
  }): void {
    try {
      this.pendingExtractionViewerState = options ?? null;
      const existing = this.getExtractionViewerWindow();
      if (existing) {
        existing.focus();
        this.syncExtractionViewerWindowTitle();
        this.sendInitPayloadToWindow(existing);
        void this.sendExtractionViewerStateToWindow(existing);
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/extraction.html?slot=extractionViewer&token=${encodeURIComponent(this.bridgeToken)}`;
      const availW = Math.max(960, Number(this.win.screen?.availWidth ?? 1440));
      const availH = Math.max(660, Number(this.win.screen?.availHeight ?? 900));
      const initW = Math.min(1520, Math.max(960, availW - 72));
      const initH = Math.min(920, Math.max(660, availH - 72));
      const features = `chrome,centerscreen,resizable,dialog=no,width=${initW},height=${initH}`;
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-extraction-viewer-window", features, this.win)
          : this.win.open(url, "prism-extraction-viewer-window", features);

      if (opened) {
        this.extractionViewerWin = opened;
        opened.addEventListener(
          "load",
          () => {
            this.extractionViewerWin = opened;
            this.syncExtractionViewerWindowTitle();
            this.sendInitPayloadToWindow(opened);
            opened.addEventListener(
              "unload",
              () => {
                if (this.extractionViewerWin === opened) {
                  this.extractionViewerWin = null;
                  this.currentExtractionViewerTableId = null;
                  this.currentExtractionViewerTitle = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Matrix Viewer window");
    }
  }

  public openVisualPreviewWindow(payload: VisualPreviewPayload): void {
    try {
      this.pendingVisualPreview = payload;
      const existing = this.getPreviewWindow();
      if (existing) {
        existing.focus();
        this.sendInitPayloadToWindow(existing);
        this.postToWindow(existing, {
          channel: BRIDGE_CHANNEL,
          type: "host:visualPreviewData",
          payload,
        });
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/preview.html?slot=preview&token=${encodeURIComponent(this.bridgeToken)}`;
      const features = "chrome,centerscreen,resizable,dialog=no,width=1060,height=780";
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-preview-window", features, this.win)
          : this.win.open(url, "prism-preview-window", features);

      if (opened) {
        this.previewWin = opened;
        opened.addEventListener(
          "load",
          () => {
            this.previewWin = opened;
            this.sendInitPayloadToWindow(opened);
            if (this.pendingVisualPreview) {
              this.postToWindow(opened, {
                channel: BRIDGE_CHANNEL,
                type: "host:visualPreviewData",
                payload: this.pendingVisualPreview,
              });
            }
            opened.addEventListener(
              "unload",
              () => {
                if (this.previewWin === opened) {
                  this.previewWin = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Visual Preview window");
    }
  }

  private scheduleStartupUpdateCheck(): void {
    if (this.startupUpdateTimer !== null || !updateCheckerHost.isAutoCheckEnabled()) {
      return;
    }
    this.startupUpdateTimer = this.win.setTimeout(() => {
      this.startupUpdateTimer = null;
      if (this.isUnmounted || !this.win || this.win.closed) {
        return;
      }
      const currentVersion = Zotero.Prism?.data.info?.version ?? "1.0.0";
      void updateCheckerHost
        .checkOnStartup({
          currentVersion,
          fetchImpl: this.getNonStreamingFetch(),
        })
        .then(({ shouldPrompt }) => {
          if (!shouldPrompt || this.isUnmounted || !this.win || this.win.closed) {
            return;
          }
          this.openUpdatePromptWindow();
        })
        .catch((err) => {
          logger.debug(`Prism startup update check skipped: ${String(err)}`);
        });
    }, 3_500);
  }

  public openUpdatePromptWindow(): void {
    try {
      const existing = this.getUpdatePromptWindow();
      if (existing) {
        existing.focus();
        this.syncUpdatePromptWindowTitle();
        this.sendInitPayloadToWindow(existing);
        return;
      }

      const url = `chrome://${PLUGIN_REF}/content/update-prompt.html?slot=update-prompt&token=${encodeURIComponent(this.bridgeToken)}`;
      const features = "chrome,centerscreen,resizable,dialog=no,width=532,height=520";
      const opened =
        typeof this.win.openDialog === "function"
          ? this.win.openDialog(url, "prism-update-prompt-window", features, this.win)
          : this.win.open(url, "prism-update-prompt-window", features);

      if (opened) {
        this.updatePromptWin = opened;
        opened.addEventListener(
          "load",
          () => {
            this.updatePromptWin = opened;
            this.syncUpdatePromptWindowTitle();
            this.sendInitPayloadToWindow(opened);
            opened.addEventListener(
              "unload",
              () => {
                if (this.updatePromptWin === opened) {
                  this.updatePromptWin = null;
                }
              },
              { once: true },
            );
          },
          { once: true },
        );
      }
    } catch (err) {
      logger.error(err, "Failed to open Prism Update Reminder window");
    }
  }

  private scheduleHistoryWindowRefresh(): void {
    const historyWin = this.getHistoryWindow();
    if (!historyWin || historyWin.closed) {
      return;
    }
    if (this.historyRefreshTimer !== null) {
      this.win.clearTimeout(this.historyRefreshTimer);
    }
    this.historyRefreshTimer = this.win.setTimeout(() => {
      this.historyRefreshTimer = null;
      const win = this.getHistoryWindow();
      if (win && !win.closed) {
        void this.sendHistoryOverviewToWindow(win, this.lastHistoryQuery);
      }
    }, 350);
  }

  private async sendHistoryOverviewToWindow(
    targetWin: Window,
    opts: {
      query: string;
      filter: ChatHistoryAttachmentFilter;
      sortBy: ChatHistorySortBy;
    },
    requestId?: string,
    rebuild = false,
  ): Promise<void> {
    try {
      const overview = rebuild
        ? await chatSearchIndexManager.rebuildAndGetOverview(opts)
        : await chatSearchIndexManager.getGroupedOverview(opts);
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:chatHistoryOverview",
        requestId,
        query: opts.query,
        filter: opts.filter,
        sortBy: opts.sortBy,
        overview,
      });
    } catch (err) {
      logger.error(err, "Failed sending chat history overview");
    }
  }

  private async resolveItemAcrossLibraries(
    storeKey: string,
    libraryID?: number,
  ): Promise<Zotero.Item | null> {
    if (storeKey === WORKSPACE_STORE_KEY || typeof Zotero === "undefined") {
      return null;
    }
    const candidateLibs: number[] = [];
    if (typeof libraryID === "number") {
      candidateLibs.push(libraryID);
    }
    const userLib = Zotero.Libraries.userLibraryID;
    if (!candidateLibs.includes(userLib)) {
      candidateLibs.push(userLib);
    }
    try {
      const libs =
        (
          Zotero.Libraries as unknown as {
            getAll?: () => Array<{ libraryID: number }>;
          }
        ).getAll?.() ?? [];
      for (const lib of libs) {
        if (!candidateLibs.includes(lib.libraryID)) {
          candidateLibs.push(lib.libraryID);
        }
      }
    } catch {
      // Fallback to user library only
    }
    for (const libId of candidateLibs) {
      try {
        const item = await Zotero.Items.getByLibraryAndKeyAsync(libId, storeKey);
        if (item && !item.deleted) {
          return item.isAttachment?.() && item.parentItem ? item.parentItem : item;
        }
      } catch {
        // Continue checking next library
      }
    }
    return null;
  }

  private async handleOpenHistorySession(
    storeKey: string,
    sessionId: string,
    nodeId?: string,
    libraryID?: number,
  ): Promise<void> {
    try {
      try {
        this.win.focus();
      } catch {
        // Ignore focus restriction
      }

      const zWin = this.win as ZoteroHostWindow & {
        Zotero_Tabs?: {
          selectedType?: string;
          selectedID?: string;
          _tabs?: Array<{ id: string; type?: string; data?: { itemID?: number } }>;
          select?: (id: string) => void;
        };
        ZoteroPane?: {
          selectItem?: (itemID: number, wait?: boolean) => Promise<boolean> | boolean;
        };
      };

      const zTabs = zWin.Zotero_Tabs;

      if (storeKey === WORKSPACE_STORE_KEY) {
        // Workspace chats naturally live in the main Library view
        if (zTabs?.selectedType === "reader") {
          selectLibraryTab(this.win);
        }
      } else {
        const paperItem = await this.resolveItemAcrossLibraries(storeKey, libraryID);
        let matchedReaderTabId: string | null = null;
        if (paperItem && Array.isArray(zTabs?._tabs)) {
          for (const tab of zTabs._tabs) {
            if (tab.type !== "reader" || !tab.id) continue;
            const tabItemId =
              tab.data?.itemID ??
              (
                Zotero.Reader as unknown as {
                  getByTabID?: (id: string) => { itemID?: number } | null;
                }
              )?.getByTabID?.(tab.id)?.itemID;
            if (typeof tabItemId !== "number") continue;
            const tabItem = Zotero.Items.get(tabItemId);
            if (!tabItem || tabItem.deleted) continue;
            const tabParent = tabItem.isAttachment?.() ? tabItem.parentItem : tabItem;
            if (tabParent?.key === storeKey || tabItem.key === storeKey) {
              matchedReaderTabId = tab.id;
              break;
            }
          }
        }

        if (matchedReaderTabId) {
          try {
            zTabs?.select?.(matchedReaderTabId);
          } catch {
            // Fall through
          }
        } else if (paperItem) {
          if (zTabs?.selectedType === "reader") {
            selectLibraryTab(this.win);
          }
          try {
            await zWin.ZoteroPane?.selectItem?.(paperItem.id);
          } catch {
            // Non-fatal: UI still loads exact store via host:navigateToChatNode
          }
        }
      }

      this.tryMountSlots();
      const targetSlot = this.getCurrentSlot();
      this.pendingChatNavigation = { storeKey, sessionId, nodeId };

      if (targetSlot) {
        this.activateSlot(targetSlot);
        this.pushContext(true);
        if (targetSlot.uiReady) {
          this.flushPendingAttachments(targetSlot);
        }
      }
    } catch (err) {
      logger.error(err, `Failed opening chat history session ${storeKey}/${sessionId}`);
    }
  }

  private broadcastUpdatedStoreToSlots(
    store: PaperChatStore,
    mediaDataUrls: Record<string, string>,
    skipWindow?: Window,
  ): void {
    const activeStream = this.findActiveStreamByStoreKey(store.paperItemKey);
    const overlaidStore = activeStream
      ? overlayActiveStreamOnStore(store, activeStream)
      : store;
    const fingerprint = this.computeStoreFingerprint(overlaidStore, mediaDataUrls);
    const payload: HostToUiMessage = {
      channel: BRIDGE_CHANNEL,
      type: "host:chatStoreLoaded",
      store: overlaidStore,
      storageMode: this.getStorageMode(),
      mergedConflict: false,
      mediaDataUrls,
      activeStream: activeStream ? toActiveStreamSnapshot(activeStream) : null,
    };
    for (const slot of this.slots.values()) {
      if (!slot.uiReady) continue;
      if (slot.loadedStoreKey !== store.paperItemKey) {
        continue;
      }
      slot.hydratedMediaKeys = new Set(Object.keys(mediaDataUrls));
      slot.lastStoreFingerprint = fingerprint;
      if (skipWindow && slot.iframe?.contentWindow === skipWindow) {
        continue;
      }
      this.postToSlot(slot, payload);
    }
  }

  private async handleHistoryTogglePin(
    replyWin: Window,
    data: {
      storeKey: string;
      libraryID?: number;
      sessionId: string;
      query?: string;
      filter?: ChatHistoryAttachmentFilter;
      sortBy?: ChatHistorySortBy;
    },
  ): Promise<void> {
    try {
      const storageMode = this.getStorageMode();
      const defaultScope: ChatScope =
        data.storeKey === WORKSPACE_STORE_KEY ? "library" : "paper";
      const loaded = await chatStoreManager.loadStore(
        data.storeKey,
        defaultScope,
        storageMode,
        data.libraryID,
        { hydrateMedia: "active-visuals" },
      );
      const nextStore = toggleSessionPin(loaded.store, data.sessionId);
      if (nextStore !== loaded.store) {
        chatStoreManager.scheduleSave(nextStore, storageMode, [], true, undefined, data.libraryID);
        this.broadcastUpdatedStoreToSlots(nextStore, loaded.mediaDataUrls);
      }
      const opts = {
        query: data.query ?? this.lastHistoryQuery.query,
        filter: data.filter ?? this.lastHistoryQuery.filter,
        sortBy: data.sortBy ?? this.lastHistoryQuery.sortBy,
      };
      this.lastHistoryQuery = opts;
      await this.sendHistoryOverviewToWindow(replyWin, opts);
    } catch (err) {
      logger.error(err, `Failed toggling pin for ${data.storeKey}/${data.sessionId}`);
    }
  }

  private async handleHistoryRenameSession(
    replyWin: Window,
    data: {
      storeKey: string;
      libraryID?: number;
      sessionId: string;
      title: string;
      query?: string;
      filter?: ChatHistoryAttachmentFilter;
      sortBy?: ChatHistorySortBy;
    },
  ): Promise<void> {
    try {
      const trimmed = data.title.trim();
      if (!trimmed) return;
      const storageMode = this.getStorageMode();
      const defaultScope: ChatScope =
        data.storeKey === WORKSPACE_STORE_KEY ? "library" : "paper";
      const loaded = await chatStoreManager.loadStore(
        data.storeKey,
        defaultScope,
        storageMode,
        data.libraryID,
        { hydrateMedia: "active-visuals" },
      );
      const nextStore = renameSessionInStore(loaded.store, data.sessionId, trimmed);
      if (nextStore === loaded.store) return;
      chatStoreManager.scheduleSave(nextStore, storageMode, [], true, undefined, data.libraryID);
      this.broadcastUpdatedStoreToSlots(nextStore, loaded.mediaDataUrls);
      const opts = {
        query: data.query ?? this.lastHistoryQuery.query,
        filter: data.filter ?? this.lastHistoryQuery.filter,
        sortBy: data.sortBy ?? this.lastHistoryQuery.sortBy,
      };
      this.lastHistoryQuery = opts;
      await this.sendHistoryOverviewToWindow(replyWin, opts);
    } catch (err) {
      logger.error(err, `Failed renaming session ${data.storeKey}/${data.sessionId}`);
    }
  }

  private async handleHistoryDeleteSession(
    replyWin: Window,
    data: {
      storeKey: string;
      libraryID?: number;
      sessionId: string;
      deleteAllInStore?: boolean;
      query?: string;
      filter?: ChatHistoryAttachmentFilter;
      sortBy?: ChatHistorySortBy;
    },
  ): Promise<void> {
    try {
      const storageMode = this.getStorageMode();
      const defaultScope: ChatScope =
        data.storeKey === WORKSPACE_STORE_KEY ? "library" : "paper";
      const loaded = await chatStoreManager.loadStore(
        data.storeKey,
        defaultScope,
        storageMode,
        data.libraryID,
        { hydrateMedia: "active-visuals" },
      );
      const { store: nextStore, deletedMediaAssetIds } = deleteSessionsFromStore(loaded.store, {
        sessionId: data.deleteAllInStore ? undefined : data.sessionId,
        deleteAll: Boolean(data.deleteAllInStore),
        defaultScope,
      });

      const { purgedItem, finalStore } = await chatStoreManager.deleteSessionAndSync(
        nextStore,
        storageMode,
        undefined,
        data.libraryID,
        {
          deleteAll: Boolean(data.deleteAllInStore),
          deletedSessionId: data.sessionId,
        },
      );
      if (purgedItem) {
        await chatSearchIndexManager.removeStore(data.storeKey);
      } else {
        await chatSearchIndexManager.indexStore(finalStore, data.libraryID);
      }
      const prunedMedia: Record<string, string> = {};
      if (!purgedItem) {
        const removedSet = new Set(deletedMediaAssetIds);
        for (const [assetId, url] of Object.entries(loaded.mediaDataUrls)) {
          if (!removedSet.has(assetId)) {
            prunedMedia[assetId] = url;
          }
        }
      }
      this.broadcastUpdatedStoreToSlots(finalStore, prunedMedia);

      const opts = {
        query: data.query ?? this.lastHistoryQuery.query,
        filter: data.filter ?? this.lastHistoryQuery.filter,
        sortBy: data.sortBy ?? this.lastHistoryQuery.sortBy,
      };
      this.lastHistoryQuery = opts;
      await this.sendHistoryOverviewToWindow(replyWin, opts);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:historyActionResult",
        ok: true,
        message: t(
          this.getResolvedUiLocale(),
          purgedItem ? "historyPage.noticeDeletedPurged" : "historyPage.noticeDeleted",
        ),
      });
    } catch (err) {
      logger.error(err, `Failed deleting session ${data.storeKey}/${data.sessionId}`);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:historyActionResult",
        ok: false,
        message: err instanceof Error ? err.message : "Failed to delete chat session.",
      });
    }
  }

  private async jumpToCitation(citation: CitationAnchor): Promise<void> {
    await jumpToCitationAndHighlight(this.win, citation);
  }

  private abortSideQuestionRequest(requestId: string): void {
    const ctrl = this.activeSideStreams.get(requestId);
    if (ctrl) {
      try {
        ctrl.abort();
      } catch {
        // Ignore abort error
      }
      this.activeSideStreams.delete(requestId);
    }
    for (const [clarId, entry] of Array.from(this.pendingClarifications.entries())) {
      if (entry.request.requestId === requestId) {
        this.resolvePendingClarification(clarId, "cancelled", []);
      }
    }
    for (const [propId, entry] of Array.from(this.pendingProposalApprovals.entries())) {
      if (entry.requestId === requestId) {
        this.resolvePendingProposalApproval(propId, null);
      }
    }
  }

  /**
   * Executes an isolated ephemeral Side Question in full Prism Agent Mode (Epic 33 + Agent Mode)
   * anchored to a highlighted excerpt from an assistant reply or Bilingual paragraph.
   * Never mutates `PaperChatStore`, enforces fail-closed Privacy Guardrails BEFORE any context
   * leaves the device, supports built-in Zotero read/write tools, external MCP servers, provider
   * native tools (Web Search, Code Execution, Image Generation), inline Approval & Clarification
   * Cards, reasoning traces, and clickable `[N]` PDF + `[↗]` web citations.
   */
  private async handleSendSideQuestion(
    replyWin: Window,
    request: import("../core/types").SideQuestionStreamRequest,
  ): Promise<void> {
    const requestId = request.requestId;
    const activeContext = detectReadingContext(this.win, { includeViewportPassage: false });

    const baseProfile = request.overrideProviderId
      ? providerStore.getProfile(request.overrideProviderId)
      : (() => {
          const activeId = providerStore.getActiveProviderId();
          return activeId ? providerStore.getProfile(activeId) : null;
        })();

    if (!baseProfile) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:sideQuestionError",
        requestId,
        error: t(this.getResolvedUiLocale(), "host.noActiveProviderError"),
      });
      return;
    }

    const profile = request.overrideModel
      ? materializeProfileWithModel(baseProfile, request.overrideModel)
      : baseProfile;

    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const caps = resolveModelCapabilities(
      profile.category,
      apiStyle,
      profile.model,
      profile.reasoningEffortsOverride,
      profile.baseUrl,
      profile.capabilitiesOverride,
      lookupModelContextWindow(profile.modelContextWindows, profile.model),
    );
    if (caps.isEmbeddingModel) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:sideQuestionError",
        requestId,
        error: `"${profile.name}" (${profile.model}) is an embedding model and cannot be used for chat. Select a chat model in the composer bar.`,
      });
      return;
    }

    const effectiveReasoningEffort =
      request.reasoningEffort && caps.reasoningEfforts.includes(request.reasoningEffort)
        ? request.reasoningEffort
        : caps.reasoningEfforts.length > 0
          ? caps.defaultReasoningEffort
          : undefined;

    const targetItemKey = request.itemKey ?? activeContext.itemKey;
    const targetLibraryId = request.libraryID ?? activeContext.libraryID ?? undefined;
    const pinnedContext: ReadingContextSnapshot = {
      ...activeContext,
      itemKey: targetItemKey,
      ...(targetLibraryId !== undefined ? { libraryID: targetLibraryId } : {}),
    };

    // FR-33.4: Fail-closed Privacy Guardrail BEFORE any evidence loading or cloud API call
    const privacyCheck = await evaluateChatPrivacyForProvider({
      profile,
      scope: request.scope,
      includeActivePaper: request.includeActivePaper,
      activeContextSource: activeContext.source,
      activeItemKey: targetItemKey,
      activeAttachmentKey: activeContext.attachmentKey,
      activeCollectionKey: activeContext.collectionKey,
      attachedQuotes: [{ text: request.selectedText }],
      libraryID: targetLibraryId,
    });

    if (!privacyCheck.decision.allowed) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:sideQuestionError",
        requestId,
        error: t(this.getResolvedUiLocale(), "sideQuestion.privacyBlockedDesc"),
        privacyBlocked: {
          providerId: profile.id,
          providerName: profile.name,
          reason: privacyCheck.decision.reason ?? "protected_item",
          matches: privacyCheck.decision.matches,
          localProviders: privacyCheck.localProviders,
        },
      });
      return;
    }

    const apiKey = providerStore.resolveApiKey(profile.id);
    if (profile.apiKeyRequired !== false && !apiKey) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:sideQuestionError",
        requestId,
        error: t(this.getResolvedUiLocale(), "host.noApiKeyError", { name: profile.name }),
      });
      return;
    }

    const controller = new this.win.AbortController();
    this.activeSideStreams.set(requestId, controller);

    let lastStreamPhase: StreamStatusPhase | null = null;
    const setSidePhase = (phase: StreamStatusPhase | null) => {
      if (phase === lastStreamPhase || controller.signal.aborted) return;
      lastStreamPhase = phase;
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:sideQuestionDelta",
        requestId,
        statusPhase: phase,
      });
    };

    let accumulatedReasoningMs = 0;
    let activeReasoningSegmentStartAt: number | null = null;
    let isReasoningActive = false;
    const markReasoningStart = () => {
      setSidePhase(null);
      if (!isReasoningActive) {
        isReasoningActive = true;
        if (activeReasoningSegmentStartAt === null) {
          activeReasoningSegmentStartAt = Date.now();
        }
      }
    };
    const markReasoningEnd = () => {
      if (activeReasoningSegmentStartAt !== null) {
        accumulatedReasoningMs += Math.max(0, Date.now() - activeReasoningSegmentStartAt);
        activeReasoningSegmentStartAt = null;
      }
      isReasoningActive = false;
    };

    let rawAccumulated = "";
    let emittedVisibleLen = 0;
    let sideReasoning = "";
    let sideToolActivities: ToolActivityRecord[] = [];
    let sideProposals: ApprovalProposal[] = [];
    let sideClarifications: ClarificationRequest[] = [];
    const sideImages: GeneratedImageOutput[] = [];
    const sideFiles: GeneratedFileOutput[] = [];
    const toolWebSources: import("../core/types").ProviderWebSource[] = [];

    try {
      setSidePhase("preparing_context");

      // Gather lightweight active-paper evidence so Side Question answers can emit clickable `[N]` citations
      const evidenceCatalog: EvidenceSource[] = [];
      let evidenceContextText = "";
      let citationGroundingPrompt = "";
      let initialCrossPaper = false;
      if (request.includeActivePaper && targetItemKey) {
        try {
          const bundle = await buildTurnEvidenceCatalog(this.win, {
            scope: request.scope,
            includeActivePaper: true,
            skipActivePaperPreprocess: false,
            maxContextTokens: 16_000,
            context: pinnedContext,
            attachedQuotes: [{ text: request.selectedText }],
            userQuery: `${request.selectedText.slice(0, 300)} ${request.question}`,
            providerBaseUrl: profile.baseUrl,
            excludeReferencesFromRag: this.getExcludeReferencesFromRag(),
          });
          evidenceCatalog.push(...bundle.sources);
          initialCrossPaper = bundle.crossPaper;
          if (bundle.sources.length > 0) {
            evidenceContextText = buildCitationGroundingPrompt(bundle.sources, {
              crossPaper: bundle.crossPaper,
            });
          }
        } catch (err) {
          logger.debug(`Side question evidence lookup skipped: ${formatZoteroError(err)}`);
        }
      }

      const paperAuthorsYear =
        activeContext.authorsSummary && activeContext.year
          ? `${activeContext.authorsSummary} ${activeContext.year}`
          : activeContext.authorsSummary;

      if (request.includeActivePaper && targetItemKey) {
        citationGroundingPrompt = buildInlineCitationClosingPrompt({
          crossPaper: initialCrossPaper,
          activePaper: {
            itemKey: targetItemKey,
            attachmentKey: activeContext.attachmentKey ?? undefined,
            paperTitle: activeContext.title ?? undefined,
            authorYear: paperAuthorsYear ?? undefined,
          },
        });
      }

      // Build compact hierarchical Zotero collection snapshot for library/import/filing agent actions
      let collectionTreePrompt = "";
      try {
        const libIdForCols = targetLibraryId ?? Zotero.Libraries.userLibraryID;
        const rawCols = (Zotero.Collections.getByLibrary(libIdForCols, true) ?? []).filter((c) =>
          Boolean(c && !c.deleted),
        );
        const colById = new Map<number, Zotero.Collection>();
        for (const c of rawCols) {
          colById.set(c.id, c);
        }
        const collectionTree = buildCollectionPaths(
          rawCols.map((c) => {
            const parentCol = typeof c.parentID === "number" ? colById.get(c.parentID) : undefined;
            const childIds = typeof c.getChildItems === "function" ? c.getChildItems(true) : [];
            return {
              id: c.id,
              key: c.key,
              name: c.name,
              parentKey: parentCol?.key,
              itemCount: Array.isArray(childIds) ? childIds.length : 0,
            };
          }),
        );
        if (collectionTree.length > 0) {
          const cappedCols = collectionTree.slice(0, 40);
          const colLines = cappedCols.map(
            (c) => `- ${c.path} (key: ${c.key}, items: ${c.itemCount ?? 0})`,
          );
          if (collectionTree.length > cappedCols.length) {
            colLines.push(`- … (${collectionTree.length - cappedCols.length} more collections; use \`list_library_taxonomy\` to view all)`);
          }
          collectionTreePrompt = `## Zotero Collections\n${colLines.join("\n")}`;
        }
      } catch {
        // Non-fatal collection snapshot failure
      }

      // Epic 44: Inject fail-closed Collection Knowledge Hub memory when active collections exist
      let collectionMemoryPrompt = "";
      const activeCollectionKeys = Array.from(
        new Set([
          ...(activeContext.itemCollectionKeys ?? []),
          ...(activeContext.collectionKey ? [activeContext.collectionKey] : []),
        ]),
      );
      if (activeCollectionKeys.length > 0) {
        try {
          const memResult = await collectionMemoryManager.buildSafeCollectionMemoryPromptForChat({
            activeCollectionKeys,
            providerBaseUrl: profile.baseUrl,
            libraryID: targetLibraryId,
          });
          if (memResult.promptBlock) {
            collectionMemoryPrompt = memResult.promptBlock;
          }
        } catch (err) {
          logger.debug(`Side question Collection Memory skipped (fail-closed): ${formatZoteroError(err)}`);
        }
      }

      // Resolve external MCP tools (with on-demand discovery if explicitly invoked by `/server`)
      const recentSideText = [
        request.selectedText.slice(0, 400),
        ...request.turns.slice(-4).map((tr) => tr.text),
        request.question,
      ].join("\n");
      const initialMcpServers = mcpClientManager.listServers();
      const mcpTriggers = buildMcpSlashCommandCandidates(initialMcpServers, new Set())
        .filter((c) => c.serverId && !c.toolName)
        .map((c) => ({ serverId: c.serverId!, trigger: c.trigger }));
      const explicitSlash = extractExplicitSlashInvocations(
        request.question,
        [],
        mcpClientManager.getEnabledToolDefinitions().map((td) => td.name),
        mcpTriggers,
      );
      const requestedMcpServerIds = new Set<string>(explicitSlash.matchedMcpServerIds);
      const serversToDiscover = Array.from(requestedMcpServerIds)
        .map((id) => initialMcpServers.find((s) => s.id === id && s.enabled))
        .filter((srv): srv is NonNullable<typeof srv> => Boolean(srv && srv.tools.length === 0));
      if (serversToDiscover.length > 0) {
        setSidePhase("discovering_mcp");
        const discoveryResults = await Promise.all(
          serversToDiscover.map(async (srv) => {
            try {
              const res = await mcpClientManager.testAndDiscoverServer(srv.id);
              return Boolean(res.ok && res.toolCount > 0);
            } catch {
              return false;
            }
          }),
        );
        if (discoveryResults.some(Boolean)) {
          void this.broadcastEcosystemState().catch(() => {});
        }
      }

      const mcpToolSelection = selectMcpToolsForTurn({
        servers: mcpClientManager.listServers(),
        requestedServerIds: requestedMcpServerIds,
        explicitToolNames: new Set<string>(explicitSlash.matchedToolNames),
        conversationText: recentSideText,
      });
      const dynamicallyLoadedMcpTools: ToolDefinition[] = [];

      // Provider native tools & built-in Zotero agent tools (matching main chat Agent Mode)
      const enableNativeTools = this.getEnableProviderNativeTools();
      const activeNativeTools =
        enableNativeTools && profile.category !== "other" && caps.supportsTools
          ? (caps.nativeServerTools ?? [])
          : [];
      const hasNativeWebSearchForTurn =
        enableNativeTools &&
        caps.supportsTools &&
        (activeNativeTools.includes("web_search") || activeNativeTools.includes("google_search"));
      const webSearchCfg = getWebSearchConfigSummary();

      const filteredBuiltinTools = BUILTIN_ZOTERO_TOOLS.filter((toolDef) => {
        if (!caps.supportsVision && toolDef.name === "view_paper_pages") {
          return false;
        }
        if (webSearchCfg.provider === "none") {
          if (toolDef.name === "web_search" || toolDef.name === "search_academic_papers") {
            return false;
          }
        } else if (hasNativeWebSearchForTurn && webSearchCfg.provider === "free") {
          if (toolDef.name === "web_search") {
            return false;
          }
        }
        return true;
      });

      const availableTools: ToolDefinition[] = [
        ...filteredBuiltinTools,
        ...mcpToolSelection.eagerTools,
        ...(mcpToolSelection.loaderTool ? [mcpToolSelection.loaderTool] : []),
      ];

      // Optional routed `generate_image` client tool (matching main chat)
      let imageGenProfile: import("../core/types").ProviderProfile | null = null;
      try {
        const summaries = providerStore.listSummaries();
        const routing = providerStore.getTaskRouting();
        const modelsByProvider = this.getModelsByProviderRecord();
        const imageGenResolved = resolveProviderForTask(
          "image_generation",
          summaries,
          profile.id,
          routing,
          modelsByProvider,
        );
        const imageGenTarget =
          imageGenResolved.profile &&
          !imageGenResolved.profile.capabilities.isEmbeddingModel &&
          (imageGenResolved.source === "routed" ||
            isModelImageGenerationCapable(
              imageGenResolved.profile.model,
              imageGenResolved.profile.capabilities,
            ))
            ? imageGenResolved.profile
            : null;
        if (imageGenTarget) {
          const baseImgProfile = providerStore.getProfile(imageGenTarget.id);
          if (baseImgProfile) {
            imageGenProfile = materializeProfileWithModel(baseImgProfile, imageGenTarget.model);
          }
        }
      } catch {
        imageGenProfile = null;
      }

      const usesSameOpenAiNativeImageGen =
        enableNativeTools &&
        activeNativeTools.includes("image_generation") &&
        Boolean(imageGenProfile) &&
        imageGenProfile!.id === profile.id &&
        imageGenProfile!.model === profile.model;
      const attachGenerateImageTool = Boolean(imageGenProfile) && !usesSameOpenAiNativeImageGen;
      if (attachGenerateImageTool) {
        availableTools.push(GENERATE_IMAGE_TOOL);
      }
      const initialDisabledNativeTools: NativeServerToolKind[] =
        attachGenerateImageTool && activeNativeTools.includes("image_generation")
          ? ["image_generation"]
          : [];

      const persona = this.getResearchPersona();
      const targetLang = resolveTargetResponseLanguage(persona);
      const responseLanguageInstruction =
        !targetLang.isAuto && targetLang.promptLanguageName
          ? `Respond in ${targetLang.promptLanguageName} unless the user explicitly asks for another language.`
          : "";

      const enablePromptCaching = this.getEnablePromptCaching();
      const allowToolsForTurn = caps.supportsTools;

      const messages = buildSideQuestionMessages({
        selectedText: request.selectedText,
        parentAssistantText: request.parentAssistantText,
        question: request.question,
        mode: request.mode,
        turns: request.turns,
        paperTitle: request.includeActivePaper ? activeContext.title : null,
        paperAuthorsYear: request.includeActivePaper ? paperAuthorsYear : null,
        paperItemKey: request.includeActivePaper ? targetItemKey : null,
        evidenceContextText,
        citationGroundingPrompt,
        responseLanguageInstruction,
        agentToolsEnabled: allowToolsForTurn,
        activeNativeServerTools: activeNativeTools,
        hasNativeWebSearch: hasNativeWebSearchForTurn,
        externalWebSearchDisabled: !hasNativeWebSearchForTurn && webSearchCfg.provider === "none",
        supportsVision: caps.supportsVision,
        collectionTreePrompt,
        collectionMemoryPrompt,
        enablePromptCaching,
      });

      const runtime = this.getProviderRuntime();

      const result = await runChatWithTools({
        profile,
        apiKey,
        messages,
        reasoningEffort: effectiveReasoningEffort,
        tools: allowToolsForTurn ? availableTools : undefined,
        getExtraTools: allowToolsForTurn ? () => dynamicallyLoadedMcpTools : undefined,
        enableNativeTools: enableNativeTools && caps.supportsTools,
        initialDisabledNativeTools:
          initialDisabledNativeTools.length > 0 ? initialDisabledNativeTools : undefined,
        enablePromptCaching,
        maxSteps: this.getMaxToolSteps(),
        signal: controller.signal,
        runtime,
        executeTool: allowToolsForTurn
          ? async (call) => {
              if (call.name === LOAD_MCP_TOOLS_NAME) {
                const rawServer = String(call.parsedArguments?.server_name ?? "").trim();
                const rawQuery = String(call.parsedArguments?.query ?? "").trim();
                const resolved = resolveDeferredMcpToolsToLoad({
                  servers: mcpClientManager.listServers(),
                  serverName: rawServer,
                  query: rawQuery || undefined,
                });
                if (!resolved.matchedServer || resolved.tools.length === 0) {
                  return {
                    toolCallId: call.id,
                    name: call.name,
                    isError: true,
                    content: JSON.stringify({
                      ok: false,
                      error: `No enabled MCP server matching "${rawServer}" with discovered tools.`,
                      availableServers: mcpClientManager
                        .listServers()
                        .filter((s) => s.enabled && s.tools.length > 0)
                        .map((s) => s.name),
                    }),
                  };
                }
                const existingNames = new Set([
                  ...availableTools.map((tDef) => tDef.name),
                  ...dynamicallyLoadedMcpTools.map((tDef) => tDef.name),
                ]);
                for (const tool of resolved.tools) {
                  if (!existingNames.has(tool.name)) {
                    dynamicallyLoadedMcpTools.push(tool);
                    existingNames.add(tool.name);
                  }
                }
                return {
                  toolCallId: call.id,
                  name: call.name,
                  content: JSON.stringify({
                    ok: true,
                    server: resolved.matchedServer.name,
                    loadedCount: resolved.tools.length,
                    tools: resolved.tools.map((tDef) => ({
                      name: tDef.name,
                      description: tDef.description.slice(0, 160),
                    })),
                    note: "These MCP tools are now active and callable in your next step.",
                  }),
                };
              }

              const toolRes = await executeBuiltinZoteroTool(this.win, call, {
                pinnedContext,
                providerBaseUrl: profile.baseUrl,
                agentApprovalPolicy: this.getAgentApprovalPolicy(),
                onEvidenceDiscovered: (discovered) => {
                  for (const src of discovered) {
                    evidenceCatalog.push({
                      ...src,
                      sourceId: `S${evidenceCatalog.length + 1}`,
                    });
                  }
                },
                onProposalCreated: (proposal) => {
                  setSidePhase(null);
                  sideProposals = upsertProposalList(sideProposals, proposal);
                  this.postToWindow(replyWin, {
                    channel: BRIDGE_CHANNEL,
                    type: "host:sideQuestionDelta",
                    requestId,
                    proposal,
                  });
                },
                onAwaitProposalApproval: (proposal) => {
                  setSidePhase(null);
                  markReasoningEnd();
                  if (controller.signal.aborted) {
                    return Promise.resolve(null);
                  }
                  const existingLive = libraryMutationManager.getLatestProposal(proposal.id);
                  if (
                    existingLive &&
                    (existingLive.status === "committed" || existingLive.status === "rejected")
                  ) {
                    sideProposals = upsertProposalList(sideProposals, existingLive);
                    return Promise.resolve(existingLive);
                  }
                  return new Promise<ApprovalProposal | null>((resolve) => {
                    const onAbort = () => {
                      this.resolvePendingProposalApproval(proposal.id, null);
                    };
                    controller.signal.addEventListener("abort", onAbort, { once: true });
                    this.pendingProposalApprovals.set(proposal.id, {
                      requestId,
                      proposalId: proposal.id,
                      streamRun: null,
                      resolve: (decided) => {
                        controller.signal.removeEventListener("abort", onAbort);
                        if (decided) {
                          sideProposals = upsertProposalList(sideProposals, decided);
                        }
                        resolve(decided);
                      },
                    });
                  });
                },
                onRequestClarification: ({ title, questions }) => {
                  setSidePhase(null);
                  markReasoningEnd();
                  const clarId = `clarify-${createUuid().slice(0, 12)}`;
                  const now = Date.now();
                  const clarification: ClarificationRequest = {
                    id: clarId,
                    requestId,
                    title,
                    questions,
                    status: "pending",
                    createdAt: now,
                    updatedAt: now,
                  };
                  sideClarifications = upsertClarificationList(sideClarifications, clarification);
                  this.postToWindow(replyWin, {
                    channel: BRIDGE_CHANNEL,
                    type: "host:sideQuestionDelta",
                    requestId,
                    clarification,
                  });

                  if (controller.signal.aborted) {
                    const cancelled: ClarificationRequest = {
                      ...clarification,
                      status: "cancelled",
                      updatedAt: Date.now(),
                    };
                    sideClarifications = upsertClarificationList(sideClarifications, cancelled);
                    this.postToWindow(replyWin, {
                      channel: BRIDGE_CHANNEL,
                      type: "host:clarificationUpdated",
                      clarification: cancelled,
                    });
                    return Promise.resolve({
                      id: clarId,
                      status: "cancelled" as const,
                      answers: [],
                    });
                  }

                  return new Promise((resolve) => {
                    const onAbort = () => {
                      this.resolvePendingClarification(clarId, "cancelled", []);
                    };
                    controller.signal.addEventListener("abort", onAbort, { once: true });
                    this.pendingClarifications.set(clarId, {
                      request: clarification,
                      replyWin,
                      streamRun: null,
                      resolve: (res) => {
                        controller.signal.removeEventListener("abort", onAbort);
                        const settled: ClarificationRequest = {
                          ...clarification,
                          status: res.status,
                          answers: res.answers.length > 0 ? res.answers : undefined,
                          updatedAt: Date.now(),
                        };
                        sideClarifications = upsertClarificationList(sideClarifications, settled);
                        resolve(res);
                      },
                    });
                  });
                },
                onLibraryMutated: () => {
                  this.pushContext(false);
                },
                onGenerateImage: imageGenProfile
                  ? async ({ prompt, aspectRatio, caption }) => {
                      try {
                        const imgPrivacy = await evaluateChatPrivacyForProvider({
                          profile: imageGenProfile!,
                          scope: request.scope,
                          includeActivePaper: request.includeActivePaper,
                          activeContextSource: activeContext.source,
                          activeItemKey: targetItemKey,
                          activeAttachmentKey: activeContext.attachmentKey,
                          activeCollectionKey: activeContext.collectionKey,
                          attachedQuotes: [{ text: request.selectedText }],
                          libraryID: targetLibraryId,
                        });
                        if (!imgPrivacy.decision.allowed) {
                          return {
                            ok: false,
                            error:
                              "Blocked by Local-Only Privacy Guardrail: protected Zotero items cannot be sent to a cloud Image Generation model.",
                          };
                        }
                        const imgApiKey = providerStore.resolveApiKey(imageGenProfile!.id);
                        if (imageGenProfile!.apiKeyRequired !== false && !imgApiKey) {
                          return {
                            ok: false,
                            error: t(this.getResolvedUiLocale(), "host.noApiKeyError", {
                              name: imageGenProfile!.name,
                            }),
                          };
                        }
                        const imgRes = await generateImageWithProvider({
                          profile: imageGenProfile!,
                          apiKey: imgApiKey,
                          prompt,
                          aspectRatio,
                          caption,
                          signal: controller.signal,
                          fetchImpl: this.getNonStreamingFetch(),
                          runtime: this.getProviderRuntime(),
                        });
                        for (const rawImage of imgRes.images) {
                          const image: GeneratedImageOutput = {
                            ...rawImage,
                            assetId: rawImage.assetId || `img-${createUuid().slice(0, 12)}`,
                            caption: caption?.trim() || rawImage.caption,
                            provider: imageGenProfile!.name,
                            model: imageGenProfile!.model,
                          };
                          sideImages.push(image);
                          this.postToWindow(replyWin, {
                            channel: BRIDGE_CHANNEL,
                            type: "host:sideQuestionDelta",
                            requestId,
                            image,
                          });
                        }
                        return {
                          ok: true,
                          provider: imageGenProfile!.name,
                          model: imageGenProfile!.model,
                          imageCount: imgRes.images.length,
                          revisedPrompt: imgRes.revisedPrompt,
                          text: imgRes.text,
                        };
                      } catch (imgErr) {
                        return {
                          ok: false,
                          error: redactSecrets(
                            imgErr instanceof Error ? imgErr.message : String(imgErr),
                          ),
                        };
                      }
                    }
                  : undefined,
              });

              if (
                !toolRes.isError &&
                (call.name === "web_search" ||
                  call.name === "search_academic_papers" ||
                  call.name === "fetch_web_url")
              ) {
                try {
                  const parsedOut = JSON.parse(toolRes.content) as {
                    hits?: Array<{ title?: string; url?: string }>;
                    papers?: Array<{ title?: string; url?: string; openAccessPdfUrl?: string }>;
                    url?: string;
                    title?: string;
                  };
                  const candidates = [
                    ...(Array.isArray(parsedOut.hits) ? parsedOut.hits : []),
                    ...(Array.isArray(parsedOut.papers) ? parsedOut.papers : []),
                    ...(typeof parsedOut.url === "string"
                      ? [{ url: parsedOut.url, title: parsedOut.title }]
                      : []),
                  ];
                  for (const c of candidates) {
                    const u = typeof c.url === "string" ? c.url.trim() : "";
                    if (!/^https?:\/\//i.test(u)) continue;
                    const tStr =
                      typeof c.title === "string" && c.title.trim() ? c.title.trim() : u;
                    toolWebSources.push({ url: u, title: tStr });
                  }
                } catch {
                  // Non-fatal web source harvest error
                }
              }

              return toolRes;
            }
          : undefined,
        callbacks: {
          onStreamPhase: (phase) => {
            if (phase === "preparing_tools" || phase === "connecting_model") {
              markReasoningEnd();
            }
            setSidePhase(phase);
          },
          onAttemptReset: (committedReasoning, reset) => {
            markReasoningEnd();
            sideReasoning = committedReasoning;
            const removeIds =
              reset?.removeToolActivityIds && reset.removeToolActivityIds.length > 0
                ? reset.removeToolActivityIds
                : undefined;
            if (removeIds) {
              const removeSet = new Set(removeIds);
              sideToolActivities = sideToolActivities
                .filter((act) => !removeSet.has(act.id))
                .map((act) => (act.status === "running" ? { ...act, status: "done" } : act));
            }
            lastStreamPhase = "connecting_model";
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:sideQuestionDelta",
              requestId,
              resetReasoning: committedReasoning,
              ...(removeIds ? { removeToolActivityIds: removeIds } : {}),
              statusPhase: "connecting_model",
            });
          },
          onReasoningStart: () => {
            if (controller.signal.aborted) return;
            markReasoningStart();
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:sideQuestionDelta",
              requestId,
              reasoningStarted: true,
            });
          },
          onReasoningEnd: () => {
            if (controller.signal.aborted) return;
            markReasoningEnd();
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:sideQuestionDelta",
              requestId,
              reasoningEnded: true,
            });
          },
          onReasoningDelta: (reasoningDelta) => {
            if (!reasoningDelta || controller.signal.aborted) return;
            markReasoningStart();
            sideReasoning += reasoningDelta;
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:sideQuestionDelta",
              requestId,
              reasoningDelta,
            });
          },
          onTextDelta: (delta) => {
            if (!delta || controller.signal.aborted) return;
            setSidePhase(null);
            markReasoningEnd();
            rawAccumulated += delta;
            const visibleNow = stripStreamingCitationsBlock(rawAccumulated);
            if (visibleNow.length > emittedVisibleLen) {
              const safeDelta = visibleNow.slice(emittedVisibleLen);
              emittedVisibleLen = visibleNow.length;
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:sideQuestionDelta",
                requestId,
                delta: safeDelta,
              });
            }
          },
          onImageOutput: (rawImage) => {
            if (controller.signal.aborted) return;
            const image: GeneratedImageOutput = {
              ...rawImage,
              assetId: rawImage.assetId || `img-${createUuid().slice(0, 12)}`,
              provider: rawImage.provider ?? profile.name,
              model: rawImage.model ?? profile.model,
            };
            sideImages.push(image);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:sideQuestionDelta",
              requestId,
              image,
            });
          },
          onFileOutput: (rawFile) => {
            if (controller.signal.aborted) return;
            const file: GeneratedFileOutput = {
              ...rawFile,
              assetId: rawFile.assetId || `file-${createUuid().slice(0, 12)}`,
              provider: rawFile.provider ?? profile.name,
              model: rawFile.model ?? profile.model,
            };
            sideFiles.push(file);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:sideQuestionDelta",
              requestId,
              file,
            });
          },
          onServerToolActivity: (toolActivity) => {
            if (controller.signal.aborted) return;
            if (toolActivity.status === "running") {
              setSidePhase(null);
              markReasoningEnd();
            }
            sideToolActivities = upsertToolActivity(sideToolActivities, toolActivity);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:sideQuestionDelta",
              requestId,
              toolActivity,
            });
          },
          onToolStart: (call) => {
            if (controller.signal.aborted) return;
            setSidePhase(null);
            markReasoningEnd();
            const act: ToolActivityRecord = {
              id: call.id,
              name: call.name,
              status: "running",
              ...(call.name === "generate_image" && imageGenProfile
                ? { summary: `${imageGenProfile.name} · ${imageGenProfile.model}` }
                : {}),
            };
            sideToolActivities = upsertToolActivity(sideToolActivities, act);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:sideQuestionDelta",
              requestId,
              toolActivity: act,
            });
          },
          onToolDone: (call, toolResult) => {
            if (controller.signal.aborted) return;
            const act: ToolActivityRecord = {
              id: call.id,
              name: call.name,
              status: toolResult.isError ? "error" : "done",
              ...(call.name === "generate_image" && imageGenProfile
                ? { summary: `${imageGenProfile.name} · ${imageGenProfile.model}` }
                : {}),
              ...(toolResult.oauthReconnect ? { oauthReconnect: toolResult.oauthReconnect } : {}),
            };
            sideToolActivities = upsertToolActivity(sideToolActivities, act);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:sideQuestionDelta",
              requestId,
              toolActivity: act,
            });
          },
          onToolFallback: (reason) => {
            if (controller.signal.aborted) return;
            logger.debug(`Side Question tool schema rejected by ${profile.name}; retrying without tools: ${reason}`);
            const act: ToolActivityRecord = {
              id: `tool-fallback-${requestId}`,
              name: "tools unavailable (fallback)",
              status: "error",
              summary: reason,
            };
            sideToolActivities = upsertToolActivity(sideToolActivities, act);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:sideQuestionDelta",
              requestId,
              toolActivity: act,
            });
          },
        },
      });

      markReasoningEnd();

      const uniqueEvidenceItemKeys = new Set(
        evidenceCatalog.map((s) => s.itemKey).filter(Boolean),
      );
      const isCrossPaper = initialCrossPaper || uniqueEvidenceItemKeys.size > 1;
      const finalRaw = result.text || rawAccumulated;
      const { cleanMarkdown, citations } = extractStructuredCitations(finalRaw, evidenceCatalog, {
        crossPaper: isCrossPaper,
        defaultActivePaper: targetItemKey
          ? {
              itemKey: targetItemKey,
              attachmentKey: activeContext.attachmentKey ?? undefined,
              paperTitle: activeContext.title ?? undefined,
              authorYear: paperAuthorsYear ?? undefined,
            }
          : undefined,
      });

      // Enrich any citations missing verbatim quotes from local PDF pages
      const genericQuoteRe = /^Cited passage on page \d+\.?$/i;
      const citationsNeedingQuotes = result.aborted
        ? []
        : citations.filter(
            (c) => (!c.quoteSnippet || genericQuoteRe.test(c.quoteSnippet.trim())) && c.itemKey,
          );
      if (citationsNeedingQuotes.length > 0 && typeof Zotero !== "undefined") {
        try {
          const pagesByItem = new Map<string, Set<number>>();
          const needsFullScanByItem = new Set<string>();
          for (const cit of citationsNeedingQuotes) {
            if (!cit.quoteSnippet.trim()) {
              needsFullScanByItem.add(cit.itemKey);
            }
            let pageSet = pagesByItem.get(cit.itemKey);
            if (!pageSet) {
              pageSet = new Set<number>();
              pagesByItem.set(cit.itemKey, pageSet);
            }
            pageSet.add(cit.pageNumber);
          }
          const targetLib = targetLibraryId ?? Zotero.Libraries.userLibraryID;
          for (const [itemKey, pageSet] of pagesByItem.entries()) {
            const zItem = await Zotero.Items.getByLibraryAndKeyAsync(targetLib, itemKey);
            if (!zItem || zItem.deleted) continue;
            const requested = needsFullScanByItem.has(itemKey)
              ? undefined
              : Array.from(pageSet).slice(0, 12);
            const bundle = await extractPaperBundle(
              this.win,
              zItem,
              requested?.[0] ?? null,
              requested,
              { skipPdf2Md: true, maxPages: 18 },
            );
            const pageMap = new Map(bundle.pages.map((p) => [p.pageNumber, p.text]));
            for (const cit of citationsNeedingQuotes) {
              if (cit.itemKey !== itemKey) continue;
              const markerPos = cleanMarkdown.indexOf(`[${cit.id}]`);
              const claimHint =
                markerPos >= 0
                  ? cleanMarkdown.slice(Math.max(0, markerPos - 200), markerPos)
                  : cleanMarkdown.slice(0, 200);
              if (!cit.quoteSnippet.trim() && bundle.pages.length > 0) {
                const bestMatch = findBestPageMatchInBundle(bundle.pages, claimHint);
                if (bestMatch) {
                  cit.pageNumber = bestMatch.pageNumber;
                  cit.pageIndex = Math.max(0, bestMatch.pageNumber - 1);
                  if (bestMatch.quoteSnippet) cit.quoteSnippet = bestMatch.quoteSnippet;
                }
              }
              if (!cit.quoteSnippet.trim() || genericQuoteRe.test(cit.quoteSnippet.trim())) {
                const pageText = pageMap.get(cit.pageNumber);
                if (pageText) {
                  const bestSentence = pickBestSentenceFromExcerpt(pageText, claimHint);
                  if (bestSentence) cit.quoteSnippet = bestSentence;
                }
              }
              if (!cit.quoteSnippet.trim()) {
                cit.quoteSnippet = `Cited passage on page ${cit.pageNumber}.`;
              }
              if (!cit.authorYear && bundle.authorYear) cit.authorYear = bundle.authorYear;
              if (!cit.paperTitle && bundle.paperTitle) cit.paperTitle = bundle.paperTitle;
            }
          }
        } catch {
          // Non-fatal quote enrichment failure
        }
      }
      for (const cit of citations) {
        if (!cit.quoteSnippet || !cit.quoteSnippet.trim()) {
          cit.quoteSnippet = `Cited passage on page ${cit.pageNumber}.`;
        }
      }

      // Inject compact inline web-source chips (`[↗](url)`) & single-line Sources footer
      let finalMarkdown = cleanMarkdown || stripStreamingCitationsBlock(finalRaw);
      const combinedWebSources = [...(result.webSources ?? []), ...toolWebSources];
      if (combinedWebSources.length > 0) {
        const dedupedSources = deduplicateWebSources(combinedWebSources);
        const citedSources = dedupedSources.filter((src) => src.cited);
        const preferredSources = citedSources.length > 0 ? citedSources : dedupedSources;
        const originalLinkedCanonicalUrls = new Set(
          extractHttpUrlsFromText(finalMarkdown).map((url) => canonicalizeWebSourceUrl(url)),
        );
        const compactInlineCanonicalUrls = extractCompactInlineSourceUrls(finalMarkdown);
        const inlineInjected = injectInlineWebSourceMarkers(
          finalMarkdown,
          preferredSources,
          result.webGroundingSpans,
        );
        finalMarkdown = inlineInjected.markdown;

        const hasSourcesSection =
          /(?:^|\n)(?:#{1,6}\s+|\*\*)?(?:web\s+sources?|sources?|references?|参考来源|參考來源|来源|來源|出典|출처)(?:\*\*)?\s*[:：]?(?:\*\*)?(?:\s*$|\s*\[)/im.test(
            finalMarkdown,
          );
        const footerCandidates = (
          result.webSources && result.webSources.length > 0
            ? preferredSources
            : preferredSources.filter((src) => {
                const canon = canonicalizeWebSourceUrl(src.url);
                return (
                  inlineInjected.injectedUrls.has(canon) || compactInlineCanonicalUrls.has(canon)
                );
              })
        )
          .filter((src) => {
            const canon = canonicalizeWebSourceUrl(src.url);
            return (
              inlineInjected.injectedUrls.has(canon) ||
              compactInlineCanonicalUrls.has(canon) ||
              (!originalLinkedCanonicalUrls.has(canon) && !cleanMarkdown.includes(src.url))
            );
          })
          .slice(0, 8);
        if (!hasSourcesSection && footerCandidates.length > 0) {
          const sourceLines = footerCandidates.map((src) => {
            const cleaned = src.title
              .replace(/\s+/g, " ")
              .replace(/[[\]()]/g, "")
              .trim();
            const safeTitle =
              cleaned.length > 180 ? `${cleaned.slice(0, 177).trimEnd()}…` : cleaned || src.url;
            return `- [${safeTitle}](${src.url})`;
          });
          const sourcesBlock = `**Sources:**\n${sourceLines.join("\n")}`;
          finalMarkdown = finalMarkdown.trim()
            ? `${finalMarkdown.trimEnd()}\n\n---\n${sourcesBlock}`
            : sourcesBlock;
        }
      }

      if (result.usage) {
        void usageLedgerManager.recordUsage({
          profile,
          usage: result.usage,
          kind: "chat",
        });
      }

      const wasAborted = Boolean(result.aborted || controller.signal.aborted);
      const finalizedToolActivities = sideToolActivities.map((act) =>
        act.status === "running"
          ? { ...act, status: (wasAborted ? "error" : "done") as "error" | "done" }
          : act,
      );
      const finalReasoning = (result.reasoning || sideReasoning).trim() || undefined;

      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:sideQuestionDone",
        requestId,
        finalText: finalMarkdown,
        ...(finalReasoning ? { reasoning: finalReasoning } : {}),
        ...(effectiveReasoningEffort ? { reasoningEffort: effectiveReasoningEffort } : {}),
        ...(accumulatedReasoningMs > 0 ? { reasoningDurationMs: accumulatedReasoningMs } : {}),
        ...(finalizedToolActivities.length > 0
          ? { toolActivities: finalizedToolActivities }
          : {}),
        ...(sideProposals.length > 0 ? { proposals: sideProposals } : {}),
        ...(sideClarifications.length > 0 ? { clarifications: sideClarifications } : {}),
        ...(sideImages.length > 0 ? { ephemeralImages: sideImages } : {}),
        ...(sideFiles.length > 0 ? { ephemeralFiles: sideFiles } : {}),
        citations: citations.length > 0 ? citations : undefined,
        model: profile.model,
        ...(result.usage ? { usage: result.usage } : {}),
        aborted: wasAborted,
      });
    } catch (err) {
      markReasoningEnd();
      if (controller.signal.aborted) {
        const finalizedToolActivities = sideToolActivities.map((act) =>
          act.status === "running" ? { ...act, status: "error" as const } : act,
        );
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:sideQuestionDone",
          requestId,
          finalText: stripStreamingCitationsBlock(rawAccumulated),
          ...(sideReasoning.trim() ? { reasoning: sideReasoning.trim() } : {}),
          ...(effectiveReasoningEffort ? { reasoningEffort: effectiveReasoningEffort } : {}),
          ...(accumulatedReasoningMs > 0 ? { reasoningDurationMs: accumulatedReasoningMs } : {}),
          ...(finalizedToolActivities.length > 0
            ? { toolActivities: finalizedToolActivities }
            : {}),
          ...(sideProposals.length > 0 ? { proposals: sideProposals } : {}),
          ...(sideClarifications.length > 0 ? { clarifications: sideClarifications } : {}),
          ...(sideImages.length > 0 ? { ephemeralImages: sideImages } : {}),
          ...(sideFiles.length > 0 ? { ephemeralFiles: sideFiles } : {}),
          model: profile.model,
          aborted: true,
        });
        return;
      }
      logger.error(err, `Side Question stream ${requestId} failed`);
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:sideQuestionError",
        requestId,
        error: formatZoteroError(err),
      });
    } finally {
      this.activeSideStreams.delete(requestId);
      for (const [clarId, entry] of Array.from(this.pendingClarifications.entries())) {
        if (entry.request.requestId === requestId) {
          this.resolvePendingClarification(clarId, "cancelled", []);
        }
      }
      for (const [propId, entry] of Array.from(this.pendingProposalApprovals.entries())) {
        if (entry.requestId === requestId) {
          this.resolvePendingProposalApproval(propId, null);
        }
      }
    }
  }

  /**
   * Resolves a `zotero://open-pdf/...` deep link (personal or group library) directly inside
   * Zotero Reader, jumping to the target page and focusing/selecting the exact annotation (`FR-23.5`).
   */
  private async handleOpenZoteroPdfDeepLink(url: string): Promise<void> {
    try {
      const parsed = parseZoteroOpenPdfUri(url);
      if (!parsed || typeof Zotero === "undefined") {
        Zotero.launchURL(url);
        return;
      }

      let targetLibraryID: number = Zotero.Libraries.userLibraryID;
      if (parsed.libraryType === "group" && typeof parsed.groupID === "number") {
        const libsApi = Zotero.Libraries as unknown as {
          getIDFromLibraryOrGroupID?: (id: number) => number | false;
        };
        const groupsApi = (
          Zotero as unknown as {
            Groups?: { getLibraryIDFromGroupID?: (gid: number) => number | false };
          }
        ).Groups;
        const resolvedLib =
          groupsApi?.getLibraryIDFromGroupID?.(parsed.groupID) ??
          libsApi.getIDFromLibraryOrGroupID?.(parsed.groupID);
        if (typeof resolvedLib === "number" && resolvedLib > 0) {
          targetLibraryID = resolvedLib;
        }
      }

      const attachment = await this.resolveItemAcrossLibraries(parsed.attachmentKey, targetLibraryID);
      if (!attachment || attachment.deleted) {
        Zotero.launchURL(url);
        return;
      }

      const openParams: Record<string, unknown> = {};
      if (parsed.annotationKey) {
        openParams.annotationKey = parsed.annotationKey;
      }
      if (typeof parsed.pageNumber === "number" && parsed.pageNumber >= 1) {
        openParams.pageIndex = parsed.pageNumber - 1;
      }

      try {
        this.win.focus();
      } catch {
        // Ignore window focus failure
      }

      await Zotero.Reader.open(attachment.id, openParams as never);

      // If an annotation key was supplied, also nudge the live reader to focus/select it cleanly
      if (parsed.annotationKey) {
        const reader = findReaderForAttachment(this.win, attachment.id) as
          | (ZoteroReaderLike & {
              navigate?: (location: Record<string, unknown>) => Promise<void> | void;
              selectAnnotation?: (key: string) => void;
            })
          | null;
        if (reader) {
          try {
            if (typeof reader.navigate === "function") {
              await reader.navigate({
                annotationKey: parsed.annotationKey,
                ...(typeof parsed.pageNumber === "number" ? { pageIndex: parsed.pageNumber - 1 } : {}),
              });
            } else if (typeof reader.selectAnnotation === "function") {
              reader.selectAnnotation(parsed.annotationKey);
            }
          } catch {
            // Non-fatal navigation refinement
          }
        }
      }
    } catch (err) {
      logger.debug(`handleOpenZoteroPdfDeepLink fallback to Zotero.launchURL: ${formatZoteroError(err)}`);
      try {
        Zotero.launchURL(url);
      } catch {
        // Non-fatal
      }
    }
  }

  /**
   * Opens the Batch "Paper Triage" pre-flight checklist card in the Prism sidebar for 1–20 items (`FR-23.4`).
   */
  public async openPaperTriagePreflight(items: Zotero.Item[]): Promise<void> {
    try {
      const preflight = await paperTriageManager.buildPreflight(
        items,
        this.getModelsByProviderRecord(),
      );
      if (!preflight) return;

      try {
        this.win.focus();
      } catch {
        // Ignore window focus failure
      }

      this.pendingPaperTriagePreflight = preflight;
      this.tryMountSlots();
      const slot = this.getActiveLibrarySlot() ?? this.getCurrentSlot();
      if (!slot) return;
      this.activateSlot(slot);
      if (slot.uiReady) {
        this.postToSlot(slot, {
          channel: BRIDGE_CHANNEL,
          type: "host:contextUpdated",
          context: detectReadingContext(this.win),
        });
        this.flushPendingAttachments(slot);
      }
    } catch (err) {
      logger.error(err, "Failed building Paper Triage pre-flight");
    }
  }

  private async handleStartPaperTriage(
    replyWin: Window,
    data: Extract<UiToHostMessage, { type: "ui:startPaperTriage" }>,
  ): Promise<void> {
    const result = await paperTriageManager.runBatchTriage({
      win: this.win,
      requestId: data.requestId,
      itemKeys: data.itemKeys,
      libraryID: data.libraryID,
      options: data.options,
      modelsByProvider: this.getModelsByProviderRecord(),
      runtime: this.getProviderRuntime(),
      onProgress: (progress) => {
        this.postToWindow(replyWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:paperTriageProgress",
          progress,
        });
      },
    });
    this.postToWindow(replyWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:paperTriageComplete",
      result,
    });
  }

  /**
   * Gathers the user's saved Zotero PDF highlights, underlines, and margin comments from a
   * collection, selection, or active paper, builds clickable `zotero://open-pdf/...` deep links,
   * and launches `/highlights-outline` in Prism chat (`FR-23.5`).
   */
  public async launchHighlightsOutline(input: {
    collectionKey?: string;
    itemKeys?: string[];
    libraryID?: number;
    sourceLabel?: string;
    mentions?: MentionCandidate[];
  }): Promise<void> {
    try {
      if (typeof Zotero === "undefined") return;
      const ctx = detectReadingContext(this.win, { includeViewportPassage: false });
      const libraryID = input.libraryID ?? ctx.libraryID ?? Zotero.Libraries.userLibraryID;

      const resolvedMentions: MentionCandidate[] = [...(input.mentions ?? [])];
      let targetCollectionKey = input.collectionKey?.trim() || undefined;
      let targetItemKeys = (input.itemKeys ?? []).map((k) => k.trim()).filter(Boolean);
      let sourceLabel = input.sourceLabel?.trim() || "";

      if (!targetCollectionKey && targetItemKeys.length === 0) {
        if (ctx.itemKey) {
          targetItemKeys = [ctx.itemKey];
          sourceLabel = sourceLabel || ctx.title || "Current Paper";
        } else {
          const pane = (
            this.win as unknown as {
              ZoteroPane?: {
                getSelectedItems?: () => Zotero.Item[];
                getSelectedCollection?: () => Zotero.Collection | false | null;
              };
            }
          ).ZoteroPane;
          const selItems = (pane?.getSelectedItems?.() ?? []).filter(
            (it) => it && !it.deleted && it.isRegularItem?.(),
          );
          if (selItems.length > 0) {
            targetItemKeys = selItems.slice(0, 20).map((it) => it.key);
            sourceLabel =
              sourceLabel ||
              (selItems.length === 1
                ? String(selItems[0]?.getField?.("title") ?? "Selected Paper")
                : `${selItems.length} selected papers`);
          } else {
            const selCol = pane?.getSelectedCollection?.();
            if (selCol && typeof selCol === "object") {
              targetCollectionKey = selCol.key;
              sourceLabel = sourceLabel || `Collection: ${selCol.name}`;
              if (resolvedMentions.length === 0) {
                resolvedMentions.push(buildMentionCandidateFromCollection(selCol));
              }
            }
          }
        }
      }

      if (!sourceLabel) {
        sourceLabel = targetCollectionKey ? "Selected Collection" : "Selected Papers";
      }

      // Resolve library type & optional groupID for accurate `zotero://open-pdf/...` deep links
      let libraryType: "user" | "group" = "user";
      let groupID: number | undefined;
      try {
        const libObj = (
          Zotero.Libraries as unknown as {
            get?: (id: number) => { libraryType?: string; groupID?: number } | false | null;
          }
        )?.get?.(libraryID);
        if (libObj && typeof libObj === "object" && libObj.libraryType === "group") {
          libraryType = "group";
          if (typeof libObj.groupID === "number" && libObj.groupID > 0) {
            groupID = libObj.groupID;
          }
        }
      } catch {
        // Default to personal user library
      }

      // Gather annotations from either collection or item keys
      const rawResults: import("../core/types").AnnotationSearchResult[] = [];
      if (targetCollectionKey) {
        const res = await annotationManager.searchLibraryAnnotations(
          {
            collectionKey: targetCollectionKey,
            libraryID,
            limit: MAX_OUTLINE_HIGHLIGHTS,
          },
          libraryID,
        );
        rawResults.push(...res.results);
      } else if (targetItemKeys.length > 0) {
        for (const key of targetItemKeys.slice(0, 20)) {
          const res = await annotationManager.searchPaperAnnotations(
            this.win,
            {
              itemKey: key,
              libraryID,
              limit: Math.max(15, Math.ceil(MAX_OUTLINE_HIGHLIGHTS / targetItemKeys.length)),
            },
            libraryID,
          );
          rawResults.push(...res.results);
          if (rawResults.length >= MAX_OUTLINE_HIGHLIGHTS) break;
        }
      } else {
        const res = await annotationManager.searchLibraryAnnotations(
          { libraryID, limit: MAX_OUTLINE_HIGHLIGHTS },
          libraryID,
        );
        rawResults.push(...res.results);
      }

      // Keep highlights, underlines, notes/comments that have text or comment content
      const collected: import("../core/types").CollectedHighlightRecord[] = [];
      const seenAnnKeys = new Set<string>();
      const coveredPaperKeys = new Set<string>();
      for (const ann of rawResults) {
        if (!ann.attachmentKey || !ann.annotationKey) continue;
        if (seenAnnKeys.has(ann.annotationKey)) continue;
        const cleanText = (ann.text ?? "").trim();
        const cleanComment = (ann.comment ?? "").trim();
        if (!cleanText && !cleanComment) continue;
        seenAnnKeys.add(ann.annotationKey);
        if (ann.itemKey) coveredPaperKeys.add(ann.itemKey);

        const authorsYear = [ann.authorsSummary || "Unknown", ann.year].filter(Boolean).join(" ");
        const deepLink = buildZoteroOpenPdfUri({
          attachmentKey: ann.attachmentKey,
          pageNumber: ann.pageNumber,
          annotationKey: ann.annotationKey,
          libraryType,
          groupID,
        });
        collected.push({
          annotationKey: ann.annotationKey,
          attachmentKey: ann.attachmentKey,
          paperItemKey: ann.itemKey,
          paperTitle: ann.paperTitle || "Untitled",
          authorsYear,
          libraryType,
          ...(groupID ? { groupID } : {}),
          pageNumber: Math.max(1, ann.pageNumber || 1),
          annotationType: ann.annotationType || "highlight",
          color: ann.color,
          colorName: ann.colorName || normalizeAnnotationColorName(ann.color),
          text: cleanText,
          ...(cleanComment ? { comment: cleanComment } : {}),
          ...(ann.tags && ann.tags.length > 0 ? { tags: ann.tags } : {}),
          deepLink,
        });
        if (collected.length >= MAX_OUTLINE_HIGHLIGHTS) break;
      }

      // Ensure all touched collections/papers are represented in mentions so fail-closed Privacy
      // Guardrails inspect every highlight's source item before sending to a cloud provider.
      if (resolvedMentions.length === 0) {
        if (targetCollectionKey) {
          const colObj = Zotero.Collections.getByLibraryAndKey(libraryID, targetCollectionKey);
          if (colObj && typeof colObj === "object") {
            resolvedMentions.push(buildMentionCandidateFromCollection(colObj));
          }
        } else {
          const keysForMentions = Array.from(
            new Set([...targetItemKeys, ...Array.from(coveredPaperKeys)]),
          ).slice(0, 15);
          for (const key of keysForMentions) {
            const it = Zotero.Items.getByLibraryAndKey(libraryID, key);
            if (it && !it.deleted && it.isRegularItem?.()) {
              const m = buildMentionCandidateFromItem(it);
              if (m) resolvedMentions.push(m);
            }
          }
        }
      }

      const formatted =
        collected.length > 0
          ? formatHighlightsOutlinePrompt({
              sourceLabel,
              highlights: collected,
              maxHighlights: MAX_OUTLINE_HIGHLIGHTS,
            })
          : {
              prompt: `/highlights-outline No saved PDF highlights or margin comments were found in "${sourceLabel}". Please use \`search_annotations\` to check if any annotations exist under related items or subcollections, or let me know which papers have highlights to synthesize.`,
              includedCount: 0,
              paperCount: 0,
            };

      const targetStoreKey =
        !targetCollectionKey && targetItemKeys.length === 1 && targetItemKeys[0] === ctx.itemKey
          ? targetItemKeys[0]!
          : WORKSPACE_STORE_KEY;

      try {
        this.win.focus();
      } catch {
        // Ignore window focus failure
      }

      this.pendingHighlightsOutline = {
        prompt: formatted.prompt,
        sourceLabel,
        highlightCount: formatted.includedCount,
        paperCount: formatted.paperCount,
        targetStoreKey,
        mentions: resolvedMentions,
      };
      this.tryMountSlots();
      const slot =
        targetStoreKey === WORKSPACE_STORE_KEY
          ? (this.getActiveLibrarySlot() ?? this.getCurrentSlot())
          : (this.getCurrentSlot() ?? this.getActiveLibrarySlot());
      if (!slot) return;
      this.activateSlot(slot);
      if (slot.uiReady) {
        this.postToSlot(slot, {
          channel: BRIDGE_CHANNEL,
          type: "host:contextUpdated",
          context: detectReadingContext(this.win),
        });
        this.flushPendingAttachments(slot);
      }
    } catch (err) {
      logger.error(err, "Failed launching Highlights Outline");
    }
  }

  private copyText(text: string): void {
    try {
      const classes = Components.classes as unknown as Record<
        string,
        { getService: (iface: unknown) => { copyString: (value: string) => void } }
      >;
      const helper = classes["@mozilla.org/widget/clipboardhelper;1"]?.getService(
        Components.interfaces.nsIClipboardHelper,
      );
      helper?.copyString(text);
    } catch (err) {
      logger.error(err, "Failed to copy text to clipboard");
    }
  }
}
