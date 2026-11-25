import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  computeActiveStreamElapsedMs,
  finalizeRunningTools,
  upsertProposalList,
  upsertToolActivity,
} from "../core/chat/activeStream";
import { exportSessionToMarkdown } from "../core/chat/serialization";
import {
  activateNodePath,
  appendCompactionCheckpoint,
  appendNode,
  buildLlmHistoryFromPath,
  createEmptySession,
  createEmptyStore,
  createRegenerateBranch,
  editUserMessageAsBranch,
  estimateActivePathTokens,
  getActivePath,
  getNodeMarkdownText,
  getPathToNode,
  getSiblingInfo,
  shouldAutoCompactBranch,
  switchBranch,
  updateNode,
  withMarkdownText,
} from "../core/chat/tree";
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
  resolveUiLocale,
  sanitizeUiLocalePreference,
  type UiLocalePreference,
} from "../core/i18n";
import {
  DEFAULT_RESEARCH_PERSONA,
  resolveActivePersonaForContext,
  summarizeActivePersonaTooltip,
} from "../core/persona";
import {
  getDefaultSynthesisStarters,
  resolveEffectivePaperStarters,
} from "../core/starterPrompts";
import { formatSpendUsd } from "../core/spendTracker";
import {
  clampFontSize,
  clampUiFontSize,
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
  type AttachedExternalFile,
  type AttachedMentionContext,
  type ChatExportFormat,
  type ChatExportScope,
  type ChatNode,
  type ChatScope,
  type ChatSearchHitGroup,
  type ChatSearchScopeFilter,
  type ChatSearchStats,
  type ChatSession,
  type ChatStreamRequest,
  type ChatSyncStatus,
  type CitationAnchor,
  type ContentPart,
  type EcosystemStateSnapshot,
  type ExtractionColumn,
  type ExtractionExportFormat,
  type ExtractionSourceOption,
  type ExtractionTableState,
  type HostToUiMessage,
  type LibraryCollectionOption,
  type MentionCandidate,
  type PaperChatStore,
  type PrivacyBlockedEvent,
  type ProviderCategory,
  type ProviderProfileSummary,
  type ReadingContextSnapshot,
  type ReasoningEffort,
  type ResearchPersonaConfig,
  type SettingsTabId,
  type SlashCommandCandidate,
  type SpendDashboardSnapshot,
  type StarterPromptItem,
  type StorageMode,
  type ThemeSnapshot,
  type UiSourceKind,
  type UiToHostMessage,
} from "../core/types";
import {
  createUuid,
  DEFAULT_TOGGLE_SHORTCUT,
  estimateTokens,
  formatShortcutLabel,
  isToggleSidebarShortcut,
  normalizeShortcutSpec,
} from "../core/uiHelpers";
import { AnnotationSearchDrawer } from "./components/AnnotationSearchDrawer";
import { ChatSearchDrawer } from "./components/ChatSearchDrawer";
import { ContextBudgetBar, ScopeHeader } from "./components/ContextBar";
import { ExtractionDrawer } from "./components/ExtractionDrawer";
import {
  CheckIcon,
  CloseIcon,
  CloudCheckIcon,
  CropIcon,
  DownloadIcon,
  EditIcon,
  HighlighterIcon,
  HistoryIcon,
  PlusIcon,
  PrismIcon,
  SearchIcon,
  SendIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SparklesIcon,
  StopIcon,
  TableIcon,
  TrashIcon,
  ZapIcon,
} from "./components/Icons";
import { ImageLightbox, type LightboxImage } from "./components/ImageLightbox";
import {
  handledDropEvents,
  isInternalTipTapDragActive,
  MarkdownComposer,
  processExternalFiles,
  type ComposerFocusHandle,
  type DraftMediaAttachment,
  type DropZoteroPayload,
} from "./components/MarkdownComposer";
import { MessageBubble } from "./components/MessageBubble";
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

function replaceProposalInStore(
  store: PaperChatStore,
  updatedProposal: ApprovalProposal,
): { store: PaperChatStore; changed: boolean } {
  let changed = false;
  const nextSessions: Record<string, ChatSession> = {};
  for (const [sid, session] of Object.entries(store.sessions)) {
    let sessionChanged = false;
    const nextNodes: Record<string, ChatNode> = {};
    for (const [nid, node] of Object.entries(session.nodes)) {
      if (node.proposals?.some((p) => p.id === updatedProposal.id)) {
        sessionChanged = true;
        changed = true;
        nextNodes[nid] = {
          ...node,
          proposals: node.proposals.map((p) =>
            p.id === updatedProposal.id ? updatedProposal : p,
          ),
          updatedAt: Date.now(),
        };
      } else {
        nextNodes[nid] = node;
      }
    }
    nextSessions[sid] = sessionChanged
      ? { ...session, nodes: nextNodes, updatedAt: Date.now() }
      : session;
  }
  if (!changed) {
    return { store, changed: false };
  }
  return {
    store: { ...store, sessions: nextSessions, updatedAt: Date.now() },
    changed: true,
  };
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

export function App(): JSX.Element {
  const [platform, setPlatform] = useState<"mac" | "win" | "linux">("mac");
  const [toggleShortcut, setToggleShortcut] = useState<string>(DEFAULT_TOGGLE_SHORTCUT);
  const [storageMode, setStorageMode] = useState<StorageMode>("attachment");
  const [fontSize, setFontSize] = useState<number>(13);
  const [uiFontSize, setUiFontSize] = useState<number>(13);
  const [maxContextTokens, setMaxContextTokens] = useState<number>(0);
  const [showCostEstimates, setShowCostEstimates] = useState<boolean>(true);
  const [autoCompactEnabled, setAutoCompactEnabled] = useState<boolean>(true);
  const [researchPersona, setResearchPersona] = useState<ResearchPersonaConfig>(
    DEFAULT_RESEARCH_PERSONA,
  );
  const [libraryCollections, setLibraryCollections] = useState<LibraryCollectionOption[]>([]);
  const [uiLocale, setUiLocale] = useState<UiLocalePreference>("auto");
  const [zoteroLocale, setZoteroLocale] = useState<string>("en-US");
  const resolvedLocale = resolveUiLocale(uiLocale, zoteroLocale);
  const tr = useMemo(() => createTranslator(resolvedLocale), [resolvedLocale]);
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
  const [showExportMenu, setShowExportMenu] = useState(false);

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
  const [jumpHighlightNodeId, setJumpHighlightNodeId] = useState<string | null>(null);
  const [preferredExtractionSourceId, setPreferredExtractionSourceId] = useState<string | null>(
    null,
  );
  const [showAnnotations, setShowAnnotations] = useState(false);
  const [showExtraction, setShowExtraction] = useState(false);
  const [extractionSources, setExtractionSources] = useState<ExtractionSourceOption[]>([]);
  const [extractionTable, setExtractionTable] = useState<ExtractionTableState | null>(null);
  const [annotationResults, setAnnotationResults] = useState<AnnotationSearchResult[]>([]);
  const [annotationCollections, setAnnotationCollections] = useState<
    Array<{ key: string; name: string }>
  >([]);
  const [annotationTags, setAnnotationTags] = useState<string[]>([]);
  const [annotationLoading, setAnnotationLoading] = useState(false);
  const annotationSearchReqRef = useRef<string | null>(null);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const [attachedSelections, setAttachedSelections] = useState<AttachedContextItem[]>([]);
  const [attachedMentions, setAttachedMentions] = useState<AttachedMentionContext[]>([]);
  const [activeSlashCommands, setActiveSlashCommands] = useState<SlashCommandCandidate[]>([]);
  const [ecosystemState, setEcosystemState] = useState<EcosystemStateSnapshot | null>(null);
  const [mentionResults, setMentionResults] = useState<MentionCandidate[]>([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const mentionRequestIdRef = useRef<string | null>(null);
  const [includeActivePaper, setIncludeActivePaper] = useState(true);
  const [input, setInput] = useState("");
  const [draftImages, setDraftImages] = useState<DraftMediaAttachment[]>([]);
  const [draftFiles, setDraftFiles] = useState<AttachedExternalFile[]>([]);
  const [isSidebarDragOver, setIsSidebarDragOver] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [streamingRequestId, setStreamingRequestId] = useState<string | null>(null);
  const [reasoningActiveNodeId, setReasoningActiveNodeId] = useState<string | null>(null);
  const [reattachedElapsedByNode, setReattachedElapsedByNode] = useState<Record<string, number>>({});
  const [compactingRequestId, setCompactingRequestId] = useState<string | null>(null);
  const [compactError, setCompactError] = useState<string | null>(null);
  const [spendDashboard, setSpendDashboard] = useState<SpendDashboardSnapshot | null>(null);
  const [dismissedSpendAlertKey, setDismissedSpendAlertKey] = useState<string | null>(null);
  const [privacyBlocked, setPrivacyBlocked] = useState<PrivacyBlockedEvent | null>(null);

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
  const compactTargetRef = useRef<{
    requestId: string;
    storeKey: string;
    sessionId: string;
    afterNodeId: string | null;
    tokensBefore: number;
    isAuto?: boolean;
  } | null>(null);
  const lastAutoCompactLeafRef = useRef<string | null>(null);

  const composerFocusRef = useRef<ComposerFocusHandle | null>(null);
  const composerDropHandlerRef = useRef<((dt: DataTransfer | null) => boolean) | null>(null);
  const globalDragDepthRef = useRef<number>(0);
  const externalFileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const extractionBtnRef = useRef<HTMLButtonElement>(null);
  const extractionMenuRef = useRef<HTMLDivElement>(null);
  const annotationsBtnRef = useRef<HTMLButtonElement>(null);
  const annotationsMenuRef = useRef<HTMLDivElement>(null);
  const historyBtnRef = useRef<HTMLButtonElement>(null);
  const historyMenuRef = useRef<HTMLElement>(null);
  const exportWrapRef = useRef<HTMLDivElement>(null);

  const isStreaming = streamingRequestId !== null;
  const isCompacting = compactingRequestId !== null;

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
      extraPendingMedia: Array<{ assetId: string; mimeType: string; dataBase64: string }> = [],
    ) => {
      const pendingMedia: Array<{ assetId: string; mimeType: string; dataBase64: string }> = [
        ...extraPendingMedia,
      ];
      const newDataUrls: Record<string, string> = {};
      let mutated = false;

    const updatedSessions: Record<string, ChatSession> = {};
    for (const [sid, session] of Object.entries(store.sessions)) {
      let sessionChanged = false;
      const updatedNodes: Record<string, ChatNode> = {};
      for (const [nid, node] of Object.entries(session.nodes)) {
        const hasImages = Boolean(node.ephemeralImages && node.ephemeralImages.length > 0);
        const hasAudios = Boolean(node.ephemeralAudios && node.ephemeralAudios.length > 0);
        if (hasImages || hasAudios) {
          sessionChanged = true;
          mutated = true;
          const nextParts = [...node.parts];
          for (const img of node.ephemeralImages ?? []) {
            const assetId = `img-${createUuid().slice(0, 12)}`;
            pendingMedia.push({
              assetId,
              mimeType: img.mimeType,
              dataBase64: img.dataBase64,
            });
            newDataUrls[assetId] = `data:${img.mimeType};base64,${img.dataBase64}`;
            nextParts.push({
              type: "media_ref",
              assetId,
              mimeType: img.mimeType,
              caption: "Generated image",
            });
          }
          for (const aud of node.ephemeralAudios ?? []) {
            const assetId = `aud-${createUuid().slice(0, 12)}`;
            pendingMedia.push({
              assetId,
              mimeType: aud.mimeType,
              dataBase64: aud.dataBase64,
            });
            newDataUrls[assetId] = `data:${aud.mimeType};base64,${aud.dataBase64}`;
            nextParts.push({
              type: "media_ref",
              assetId,
              mimeType: aud.mimeType,
              caption: aud.transcript ?? "Generated audio",
            });
          }
          const copy: ChatNode = { ...node, parts: nextParts };
          delete copy.ephemeralImages;
          delete copy.ephemeralAudios;
          updatedNodes[nid] = copy;
        } else {
          updatedNodes[nid] = node;
        }
      }
      updatedSessions[sid] = sessionChanged ? { ...session, nodes: updatedNodes } : session;
    }

    const storeToSave: PaperChatStore = mutated
      ? { ...store, sessions: updatedSessions, updatedAt: Date.now() }
      : store;

    if (mutated) {
      setChatStore(storeToSave);
      setMediaDataUrls((prev) => ({ ...prev, ...newDataUrls }));
    }

    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:saveChatStore",
      store: storeToSave,
      pendingMedia: pendingMedia.length > 0 ? pendingMedia : undefined,
      immediate,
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
    () => Object.values(chatStore.sessions).sort((a, b) => b.updatedAt - a.updatedAt),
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
    const active = activeStreamTargetRef.current;
    if (active) {
      postToHost({ channel: BRIDGE_CHANNEL, type: "ui:abortChat", requestId: active.requestId });
      setChatStore((prev) => {
        if (prev.paperItemKey !== active.storeKey) return prev;
        const sess = prev.sessions[active.sessionId];
        if (!sess) return prev;
        const nextSess = updateNode(sess, active.assistantNodeId, (n) => ({
          ...n,
          updatedAt: Date.now(),
          toolActivities: n.toolActivities?.map((act) =>
            act.status === "running"
              ? { ...act, status: "error", summary: "Cancelled by user" }
              : act,
          ),
        }));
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
    setReattachedElapsedByNode({});
  }, [persistStore]);

  const abortCompacting = useCallback(() => {
    const active = compactTargetRef.current;
    if (active) {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:abortCompact",
        requestId: active.requestId,
      });
      compactTargetRef.current = null;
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

    // Flush the previous paper's local snapshot without aborting its active background stream
    if (loadedStoreKeyRef.current && storeRef.current.paperItemKey === loadedStoreKeyRef.current) {
      abortCompacting();
      persistStore(storeRef.current, true);
    }

    activeStreamTargetRef.current = null;
    setStreamingRequestId(null);
    setReasoningActiveNodeId(null);
    setReattachedElapsedByNode({});

    loadedStoreKeyRef.current = targetStoreKey;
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
  }, [targetStoreKey, scope, persistStore, abortCompacting]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostToUiMessage | undefined;
      if (!data || data.channel !== BRIDGE_CHANNEL) {
        return;
      }

      switch (data.type) {
        case "host:init": {
          applyThemeSnapshot(data.theme);
          setPlatform(data.platform);
          setToggleShortcut(normalizeShortcutSpec(data.toggleShortcut));
          setStorageMode(data.storageMode);
          setFontSize(clampFontSize(data.fontSize));
          if (typeof data.uiFontSize === "number") {
            setUiFontSize(clampUiFontSize(data.uiFontSize));
          }
          setMaxContextTokens(data.maxContextTokens);
          setShowCostEstimates(Boolean(data.showCostEstimates));
          setAutoCompactEnabled(data.autoCompactEnabled !== false);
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
          if (data.spendDashboard) {
            setSpendDashboard(data.spendDashboard);
          }
          break;
        }
        case "host:spendDashboardUpdated": {
          setSpendDashboard(data.dashboard);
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
            setReattachedElapsedByNode({});
          }
          setPrivacyBlocked(blocked);
          break;
        }
        case "host:chatStoreLoaded": {
          if (data.store.paperItemKey !== loadedStoreKeyRef.current) {
            break;
          }
          setChatStore(data.store);
          setStoreReady(true);
          setStorageMode(data.storageMode);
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
            setReattachedElapsedByNode({
              [data.activeStream.assistantNodeId]: computeActiveStreamElapsedMs(data.activeStream),
            });
          } else {
            activeStreamTargetRef.current = null;
            setStreamingRequestId(null);
            setReasoningActiveNodeId(null);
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
          if (data.reasoningStarted || data.reasoningDelta) {
            setReasoningActiveNodeId(target.assistantNodeId);
          } else if (
            data.reasoningEnded ||
            data.textDelta ||
            data.toolActivity?.status === "running"
          ) {
            setReasoningActiveNodeId((curr) => (curr === target.assistantNodeId ? null : curr));
          }
          setChatStore((prev) => {
            if (prev.paperItemKey !== target.storeKey) return prev;
            const sess = prev.sessions[target.sessionId];
            if (!sess) return prev;
            const nextSess = updateNode(
              sess,
              target.assistantNodeId,
              (n) => {
                const prevText = getNodeMarkdownText(n);
                return {
                  ...n,
                  parts: data.textDelta ? withMarkdownText(n.parts, prevText + data.textDelta) : n.parts,
                  reasoning: data.reasoningDelta
                    ? (n.reasoning ?? "") + data.reasoningDelta
                    : n.reasoning,
                  ephemeralImages: data.image
                    ? [...(n.ephemeralImages ?? []), data.image]
                    : n.ephemeralImages,
                  ephemeralAudios: data.audio
                    ? [...(n.ephemeralAudios ?? []), data.audio]
                    : n.ephemeralAudios,
                  toolActivities: data.toolActivity
                    ? upsertToolActivity(n.toolActivities, data.toolActivity)
                    : n.toolActivities,
                  proposals: data.proposal
                    ? upsertProposalList(n.proposals, data.proposal)
                    : n.proposals,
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
          break;
        }
        case "host:streamDone": {
          const target = activeStreamTargetRef.current;
          if (!target || target.requestId !== data.requestId) {
            break;
          }
          setChatStore((prev) => {
            if (prev.paperItemKey !== target.storeKey) return prev;
            const sess = prev.sessions[target.sessionId];
            if (!sess) return prev;
            const now = Date.now();
            const nextSess = updateNode(sess, target.assistantNodeId, (n) => ({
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
              updatedAt: now,
            }));
            const nextStore: PaperChatStore = {
              ...prev,
              updatedAt: now,
              sessions: { ...prev.sessions, [target.sessionId]: nextSess },
            };
            // Debounced sync write only on turn completion (FR-2.4)
            persistStore(nextStore, false);
            return nextStore;
          });
          activeStreamTargetRef.current = null;
          setStreamingRequestId(null);
          setReasoningActiveNodeId(null);
          setReattachedElapsedByNode({});
          break;
        }
        case "host:streamError": {
          const target = activeStreamTargetRef.current;
          if (!target || target.requestId !== data.requestId) {
            break;
          }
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
              updatedAt: now,
            }));
            const nextStore: PaperChatStore = {
              ...prev,
              updatedAt: now,
              sessions: { ...prev.sessions, [target.sessionId]: nextSess },
            };
            persistStore(nextStore, false);
            return nextStore;
          });
          activeStreamTargetRef.current = null;
          setStreamingRequestId(null);
          setReasoningActiveNodeId(null);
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
            break;
          }
          if (!data.ok || !data.summary) {
            setCompactError(data.error ?? tr("sidebar.noticeCompactFailed"));
            break;
          }

          setCompactError(null);
          const tokensAfter = estimateTokens(data.summary);
          setChatStore((prev) => {
            if (prev.paperItemKey !== target.storeKey) return prev;
            const sess = prev.sessions[target.sessionId];
            if (!sess) return prev;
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
              ...prev,
              updatedAt: Date.now(),
              sessions: { ...prev.sessions, [target.sessionId]: nextSess },
            };
            persistStore(nextStore, false);
            return nextStore;
          });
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
          const snippetLabel =
            text.length > 26 ? `“${text.slice(0, 26).trimEnd()}…”` : `“${text}”`;
          const pageSuffix = data.pageNumber ? ` (p. ${data.pageNumber})` : "";
          const selectionItem: AttachedContextItem = {
            id: createUuid(),
            kind: "selection",
            label: `${snippetLabel}${pageSuffix}`,
            detail: text,
            text,
            pageNumber: data.pageNumber ?? undefined,
            estimatedTokens: estimateTokens(text),
            removable: true,
          };
          setAttachedSelections((prev) => {
            if (isDuplicateSelection(prev, { text, pageNumber: data.pageNumber ?? undefined })) {
              return prev;
            }
            return [...prev, selectionItem];
          });
          if (data.sendImmediately && data.autoPrompt) {
            setPendingAutoSelectionSend({ selection: selectionItem, prompt: data.autoPrompt });
          } else {
            if (data.autoPrompt) {
              setInput((curr) => (curr.trim() ? curr : data.autoPrompt!));
            }
            if (data.focusInput !== false) {
              setTimeout(() => composerFocusRef.current?.focus(), 40);
            }
          }
          break;
        }
        case "host:attachMention": {
          setAttachedMentions((prev) =>
            prev.some((m) => m.id === data.mention.id) ? prev : [...prev, data.mention],
          );
          if (data.focusInput !== false) {
            setTimeout(() => composerFocusRef.current?.focus(), 40);
          }
          break;
        }
        case "host:attachMedia": {
          const att: DraftMediaAttachment = {
            id: `img-${createUuid().slice(0, 12)}`,
            mimeType: data.mimeType,
            dataBase64: data.dataBase64,
            dataUrl: `data:${data.mimeType};base64,${data.dataBase64}`,
            name: data.caption || data.name || "PDF Figure",
            byteSize: Math.round((data.dataBase64.length * 3) / 4),
            pdfCropRef: data.pdfCropRef,
          };
          setDraftImages((prev) => {
            const unique = deduplicateMediaAttachments(prev, [att]);
            return unique.length > 0 ? [...prev, ...unique] : prev;
          });
          if (data.autoPrompt) {
            setInput((curr) => (curr.trim() ? curr : data.autoPrompt!));
          }
          setTimeout(() => composerFocusRef.current?.focus(), 40);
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
        case "host:proposalUpdated": {
          const updated = data.proposal;
          setChatStore((prev) => {
            const { store: nextStore, changed } = replaceProposalInStore(prev, updated);
            if (changed && updated.status !== "applying") {
              persistStore(nextStore, false);
            }
            return nextStore;
          });
          if (updated.error) {
            showTransientNotice("err", updated.error);
          } else if (updated.status === "committed") {
            const count =
              updated.kind === "create_annotations"
                ? (updated.createdAnnotationKeys?.length ?? updated.items.length)
                : (updated.appliedCount ?? 1);
            const msgByKind: Record<ApprovalProposal["kind"], string> = {
              create_annotations: `Applied ${count} native PDF annotation${count === 1 ? "" : "s"} to Zotero.`,
              update_metadata: `Applied ${count} metadata update${count === 1 ? "" : "s"} to Zotero.`,
              manage_tags: `Updated tags on ${count} Zotero item${count === 1 ? "" : "s"}.`,
              assign_collections: `Updated collections for ${count} Zotero item${count === 1 ? "" : "s"}.`,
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
              mcp_tool_call: `Executed external MCP tool "${updated.mcpToolCall?.toolName ?? ""}".`,
            };
            showTransientNotice("info", msgByKind[updated.kind]);
          } else if (updated.status === "undone") {
            showTransientNotice("info", "Reverted changes atomically in Zotero.");
          } else if (updated.status === "rejected") {
            showTransientNotice("info", "Proposal dismissed — no changes written.");
          }
          break;
        }
        case "host:annotationSearchResults": {
          if (data.requestId === annotationSearchReqRef.current) {
            setAnnotationResults(data.results);
            if (data.collections && data.collections.length > 0) {
              setAnnotationCollections(data.collections);
            }
            if (data.tags && data.tags.length > 0) {
              setAnnotationTags((prev) => {
                const merged = new Set([...prev, ...data.tags!]);
                return Array.from(merged).sort((a, b) => a.localeCompare(b));
              });
            }
            setAnnotationLoading(false);
          }
          break;
        }
        case "host:ecosystemState": {
          setEcosystemState(data.state);
          break;
        }
        case "host:extractionSources": {
          setExtractionSources(data.sources);
          break;
        }
        case "host:extractionUpdated": {
          setExtractionTable(data.table);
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
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExtraction(false);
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
        case "host:openExtractionDrawer": {
          setShowHistory(false);
          setShowChatSearch(false);
          setShowAnnotations(false);
          setShowExportMenu(false);
          if (data.sources) {
            setExtractionSources(data.sources);
          }
          setPreferredExtractionSourceId(data.preferredSourceId ?? "selected");
          setShowExtraction(true);
          if (!data.sources) {
            postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getExtractionSources" });
          }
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
          setTimeout(() => composerFocusRef.current?.focus(), 40);
          break;
        }
      }
    };

    window.addEventListener("message", onMessage);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:ready" });

    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [persistStore, showTransientNotice]);

  useEffect(() => {
    const isMac = platform === "mac";
    const onKeyDown = (event: KeyboardEvent) => {
      if (isToggleSidebarShortcut(event, isMac, toggleShortcut)) {
        event.preventDefault();
        event.stopPropagation();
        postToHost({ channel: BRIDGE_CHANNEL, type: "ui:toggleSidebar" });
        return;
      }
      const accel = isMac ? event.metaKey : event.ctrlKey;
      if (accel && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        event.stopPropagation();
        setShowHistory(false);
        setShowAnnotations(false);
        setShowExtraction(false);
        setShowExportMenu(false);
        setShowChatSearch((v) => !v);
        return;
      }
      // Quick Abort (FR-13.4): Escape while streaming (when no popover/modal/drawer is open)
      if (
        event.key === "Escape" &&
        isStreaming &&
        !showHistory &&
        !showChatSearch &&
        !showAnnotations &&
        !showExtraction &&
        !showExportMenu &&
        !showProviderMenu &&
        !showEffortMenu &&
        !pendingDeleteSession &&
        !lightboxImage &&
        !document.querySelector(".prism-select-menu, .prism-mention-picker, .prism-slash-picker")
      ) {
        event.preventDefault();
        stopStreaming();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    platform,
    toggleShortcut,
    isStreaming,
    showHistory,
    showChatSearch,
    showAnnotations,
    showExtraction,
    showExportMenu,
    showProviderMenu,
    showEffortMenu,
    pendingDeleteSession,
    lightboxImage,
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

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activePath.length, isStreaming]);

  const implicitPaperTokens = useMemo(() => {
    if (!includeActivePaper || !context.title) return 0;
    return context.estimatedPaperTokens || 2400;
  }, [includeActivePaper, context.title, context.estimatedPaperTokens]);

  const contextItems = useMemo<AttachedContextItem[]>(() => {
    // Only display explicit external / user-attached items (selections, @mentions, uploaded media);
    // the active paper is bound implicitly to each paper chat.
    const mentionPills: AttachedContextItem[] = attachedMentions.map((m) => ({
      id: `mention:${m.id}`,
      kind: m.kind,
      key: m.key,
      label: m.label.length > 26 ? `${m.label.slice(0, 26).trimEnd()}…` : m.label,
      detail: m.subtitle ? `${m.label} — ${m.subtitle}` : m.label,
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

  const handleSelectMention = useCallback((candidate: MentionCandidate) => {
    setAttachedMentions((prev) =>
      prev.some((m) => m.id === candidate.id) ? prev : [...prev, candidate],
    );
  }, []);

  const handleSelectSlashCommand = useCallback((cmd: SlashCommandCandidate) => {
    if (cmd.kind !== "skill") return;
    setActiveSlashCommands((prev) =>
      prev.some((c) => c.id === cmd.id) ? prev : [...prev, cmd],
    );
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

  const handleApproveProposal = useCallback(
    (
      proposalId: string,
      selectedItemIds: string[],
      proposal: ApprovalProposal,
      selectedOccurrenceIndex?: number | "all",
    ) => {
      setChatStore((prev) => {
        const { store: nextStore } = replaceProposalInStore(prev, {
          ...proposal,
          status: "applying",
          error: undefined,
          updatedAt: Date.now(),
        });
        return nextStore;
      });
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:approveProposal",
        proposalId,
        selectedItemIds,
        selectedOccurrenceIndex,
        proposal,
      });
    },
    [],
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
      });
    },
    [context.itemKey],
  );

  const handleRejectProposal = useCallback((proposalId: string, proposal: ApprovalProposal) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:rejectProposal",
      proposalId,
      proposal,
    });
  }, []);

  const handleUndoProposal = useCallback((proposalId: string, proposal: ApprovalProposal) => {
    setChatStore((prev) => {
      const { store: nextStore } = replaceProposalInStore(prev, {
        ...proposal,
        status: "applying",
        error: undefined,
        updatedAt: Date.now(),
      });
      return nextStore;
    });
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:undoProposal",
      proposalId,
      proposal,
    });
  }, []);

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
        attachmentKey: ann.attachmentKey,
        pageNumber: ann.pageNumber,
        pageIndex: ann.pageIndex,
        quoteSnippet: ann.text || ann.comment,
        paperTitle: ann.paperTitle,
        label: `p. ${ann.pageNumber}`,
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
    }) => {
      setShowProviderMenu(false);
      setShowEffortMenu(false);
      setShowExportMenu(false);
      setShowHistory(false);
      setShowChatSearch(false);
      setShowAnnotations(false);
      setShowExtraction(false);
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:openSettings",
        initialTab: preset?.initialTab,
        newProviderCategory: preset?.newProviderCategory,
      });
    },
    [],
  );

  useEffect(() => {
    if (!showHistory && !showChatSearch && !showAnnotations && !showExtraction && !showExportMenu) {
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
        !annotationsBtnRef.current?.contains(target)
      ) {
        setShowAnnotations(false);
      }
      if (
        showExtraction &&
        !extractionMenuRef.current?.contains(target) &&
        !extractionBtnRef.current?.contains(target)
      ) {
        setShowExtraction(false);
      }
      if (showExportMenu && !exportWrapRef.current?.contains(target)) {
        setShowExportMenu(false);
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
      if (showExtraction) {
        setShowExtraction(false);
      }
      if (showExportMenu) {
        setShowExportMenu(false);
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
    showExtraction,
    showExportMenu,
    pendingDeleteSession,
    renamingSessionId,
  ]);

  const handleNewSession = () => {
    stopStreaming();
    abortCompacting();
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
    if (sessionId === activeSession?.id) {
      setShowHistory(false);
      return;
    }
    stopStreaming();
    abortCompacting();
    setCompactError(null);
    const nextStore: PaperChatStore = {
      ...chatStore,
      activeSessionId: sessionId,
    };
    setChatStore(nextStore);
    persistStore(nextStore, false);
    setShowHistory(false);
  };

  const handleCommitRename = (sessionId: string) => {
    const trimmed = renameDraft.trim();
    setRenamingSessionId(null);
    if (!trimmed) return;
    const target = chatStore.sessions[sessionId];
    if (!target || target.title === trimmed) return;
    const now = Date.now();
    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: now,
      sessions: {
        ...chatStore.sessions,
        [sessionId]: { ...target, title: trimmed, updatedAt: now },
      },
    };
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
    const remainingEntries = deleteAll
      ? []
      : Object.entries(chatStore.sessions).filter(([id]) => id !== sessionId);
    const now = Date.now();
    let nextStore: PaperChatStore;
    if (remainingEntries.length === 0) {
      const fresh = createEmptySession(scope, "New chat", now);
      nextStore = {
        ...chatStore,
        updatedAt: now,
        activeSessionId: fresh.id,
        sessions: { [fresh.id]: fresh },
      };
    } else {
      const sessionsObj = Object.fromEntries(remainingEntries);
      const nextActive =
        chatStore.activeSessionId === sessionId
          ? (Object.values(sessionsObj).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null)
          : chatStore.activeSessionId;
      nextStore = {
        ...chatStore,
        updatedAt: now,
        activeSessionId: nextActive,
        sessions: sessionsObj,
      };
    }
    setChatStore(nextStore);
    // Explicitly notify host to update JSON store or erase the Zotero JSON attachment/note when empty
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:deleteChatHistory",
      store: nextStore,
      deletedSessionId: sessionId,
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
      slashSnapshot?: SlashCommandCandidate[],
      filesSnapshot?: AttachedExternalFile[],
    ) => {
      if (!activeProvider) {
        openSettingsWindow();
        return;
      }

      setCompactError(null);
      setPrivacyBlocked(null);
      // Persist the pending user + assistant nodes immediately so host background stream
      // completion & tab-switch re-attachment always find this turn in the chat store.
      persistStore(storeAfterInsert, false);

      const requestId = createUuid();
      activeStreamTargetRef.current = {
        requestId,
        storeKey: storeAfterInsert.paperItemKey,
        sessionId,
        assistantNodeId,
      };
      setStreamingRequestId(requestId);
      setReattachedElapsedByNode({});

      const mediaResolver = (assetId: string) => {
        const dataUrl = extraMediaDataUrls?.[assetId] ?? mediaDataUrlsRef.current[assetId];
        return dataUrl ? parseDataUrlToImagePart(dataUrl) : null;
      };

      const activeSkillIds = (slashSnapshot ?? [])
        .filter((c) => c.kind === "skill" && c.skillId)
        .map((c) => c.skillId!);

      const chatRequest: ChatStreamRequest = {
        requestId,
        providerId: activeProvider.id,
        scope,
        storeKey: storeAfterInsert.paperItemKey,
        sessionId,
        assistantNodeId,
        reasoningEffort: activeReasoningEffort,
        includeActivePaper,
        attachedQuotes: quotesSnapshot,
        attachedMentions:
          mentionsSnapshot && mentionsSnapshot.length > 0 ? mentionsSnapshot : undefined,
        attachedFiles: filesSnapshot && filesSnapshot.length > 0 ? filesSnapshot : undefined,
        activeSkillIds: activeSkillIds.length > 0 ? activeSkillIds : undefined,
        messages: buildLlmHistoryFromPath(promptPath, mediaResolver),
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

  const handleSend = (
    overrideText?: string,
    overrideQuotes?: Array<{ text: string; pageNumber?: number }>,
  ) => {
    const rawText = (overrideText ?? input).trim();
    const imagesToSend = overrideText ? [] : draftImages;
    const filesToSend = overrideText ? [] : draftFiles;
    const quotesSnapshot =
      overrideQuotes ??
      attachedSelections
        .filter((item) => item.kind === "selection" && item.text)
        .map((item) => ({
          text: item.text ?? "",
          pageNumber: item.pageNumber,
          itemKey: item.key,
        }));
    if (
      (!rawText &&
        imagesToSend.length === 0 &&
        filesToSend.length === 0 &&
        quotesSnapshot.length === 0) ||
      !activeSession ||
      isStreaming ||
      isCompacting
    ) {
      return;
    }
    if (!activeProvider) {
      openSettingsWindow();
      return;
    }

    const text =
      rawText ||
      (filesToSend.length > 0
        ? `Attached external file${filesToSend.length === 1 ? "" : "s"}: ${filesToSend.map((f) => `\`${f.name}\``).join(", ")}`
        : quotesSnapshot.length > 0 && imagesToSend.length === 0
          ? "Please explain the attached excerpt."
          : "");
    const mentionsSnapshot = overrideText ? [] : attachedMentions;
    const slashSnapshot = overrideText ? [] : activeSlashCommands;

    const userParts: ContentPart[] = [];
    if (text) {
      const fileLabelSuffix =
        rawText && filesToSend.length > 0
          ? `\n\n*Attached file${filesToSend.length === 1 ? "" : "s"}: ${filesToSend.map((f) => `\`${f.name}\``).join(", ")}*`
          : "";
      userParts.push({ type: "markdown", text: `${text}${fileLabelSuffix}` });
    }
    const newMediaDataUrls: Record<string, string> = {};
    const pendingUserMedia: Array<{ assetId: string; mimeType: string; dataBase64: string }> = [];
    for (const img of imagesToSend) {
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
      });
    }

    const parentId = activePath[activePath.length - 1]?.id ?? null;
    const now = Date.now();
    const { session: sessWithUser, node: userNode } = appendNode(activeSession, {
      parentId,
      role: "user",
      parts: userParts,
      attachedQuotes: quotesSnapshot.length > 0 ? quotesSnapshot : undefined,
      now,
    });
    const promptPath = getPathToNode(sessWithUser, userNode.id);

    const { session: sessWithAssistant, node: assistantNode } = appendNode(sessWithUser, {
      parentId: userNode.id,
      role: "assistant",
      text: "",
      model: activeProvider.model,
      reasoningEffort: activeReasoningEffort,
      now: now + 1,
    });

    const nextStore: PaperChatStore = {
      ...chatStore,
      updatedAt: now + 1,
      activeSessionId: sessWithAssistant.id,
      sessions: {
        ...chatStore.sessions,
        [sessWithAssistant.id]: sessWithAssistant,
      },
    };

    if (pendingUserMedia.length > 0) {
      setMediaDataUrls((prev) => ({ ...prev, ...newMediaDataUrls }));
      persistStore(nextStore, false, pendingUserMedia);
    }

    setChatStore(nextStore);
    promptRecallIndexRef.current = -1;
    setInput("");
    setDraftImages([]);
    setDraftFiles([]);
    setAttachedSelections([]);
    setAttachedMentions([]);
    setActiveSlashCommands([]);
    dispatchStreamForAssistantNode(
      nextStore,
      sessWithAssistant.id,
      assistantNode.id,
      promptPath,
      quotesSnapshot,
      pendingUserMedia.length > 0 ? newMediaDataUrls : undefined,
      mentionsSnapshot,
      slashSnapshot,
      filesToSend,
    );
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
      setInput((curr) => (curr.trim() ? curr : prompt));
      openSettingsWindow();
      return;
    }
    if (isStreaming || isCompacting) {
      setInput((curr) => (curr.trim() ? curr : prompt));
      showTransientNotice("info", tr("sidebar.noticeTranslatePending"));
      return;
    }
    const quoteText = (selection.text ?? selection.detail ?? "").trim();
    handleSendRef.current(
      prompt,
      quoteText ? [{ text: quoteText, pageNumber: selection.pageNumber }] : [],
    );
  }, [
    pendingAutoSelectionSend,
    storeReady,
    activeSession,
    activeProvider,
    isStreaming,
    isCompacting,
    openSettingsWindow,
    showTransientNotice,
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

  // Execute queued "Compare Selected Papers in Prism" once Workspace store finishes loading (FR-12.1)
  useEffect(() => {
    if (!pendingCompareLaunch || !storeReady || chatStore.paperItemKey !== WORKSPACE_STORE_KEY) {
      return;
    }
    const { mentions, totalSelected, cappedAt, suggestedPrompt } = pendingCompareLaunch;
    setPendingCompareLaunch(null);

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
    setChatStore(nextStore);
    setAttachedMentions(mentions);
    setInput(suggestedPrompt);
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
  }, [pendingCompareLaunch, storeReady, chatStore, activeSession, showTransientNotice, tr]);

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

  const handleCopyAcademicFormat = useCallback(
    (payload: { format: AcademicCopyFormat; markdown: string; citations?: CitationAnchor[] }) => {
      const fallbackItemKeys = context.itemKey ? [context.itemKey] : [];
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:copyAcademicFormat",
        format: payload.format,
        markdown: payload.markdown,
        citations: payload.citations,
        fallbackItemKeys,
      });
    },
    [context.itemKey],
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
      const fallbackItemKeys = context.itemKey ? [context.itemKey] : [];
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:copyAcademicFormat",
        format,
        markdown,
        citations: branchCitations,
        fallbackItemKeys,
      });
    },
    [activePath, activeSession, context.itemKey, context.title],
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
  ) => {
    if (!activeSession || isStreaming || isCompacting) {
      return;
    }
    if (!activeProvider) {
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

    const now = Date.now();
    const edited = editUserMessageAsBranch(activeSession, targetUserNodeId, newText, {
      extraMediaRefs: extraMediaRefs.length > 0 ? extraMediaRefs : undefined,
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
      model: activeProvider.model,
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
      setMediaDataUrls((prev) => ({ ...prev, ...newMediaDataUrls }));
      persistStore(nextStore, false, pendingUserMedia);
    }
    setChatStore(nextStore);
    dispatchStreamForAssistantNode(
      nextStore,
      sessWithAssistant.id,
      assistantNode.id,
      promptPath,
      edited.newUserNode.attachedQuotes ?? [],
      pendingUserMedia.length > 0 ? newMediaDataUrls : undefined,
    );
  };

  /**
   * Non-destructive regeneration of any assistant message into a sibling branch (FR-2.3).
   */
  const handleRegenerate = (targetAssistantNodeId: string) => {
    if (!activeSession || isStreaming || isCompacting) {
      return;
    }
    if (!activeProvider) {
      openSettingsWindow();
      return;
    }

    const regen = createRegenerateBranch(activeSession, targetAssistantNodeId, {
      model: activeProvider.model,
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
    setChatStore(nextStore);
    dispatchStreamForAssistantNode(
      nextStore,
      regen.session.id,
      regen.newAssistantNode.id,
      regen.promptPath,
      regen.parentUserNode.attachedQuotes ?? [],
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
    const nextStore: PaperChatStore = {
      ...chatStore,
      sessions: {
        ...chatStore.sessions,
        [switched.id]: switched,
      },
    };
    setChatStore(nextStore);
    persistStore(nextStore, false);
  };

  const handleCompactContext = useCallback(
    (isAuto = false) => {
      if (!activeSession || !activeProvider || !canCompact) {
        return;
      }
      const history = buildLlmHistoryFromPath(activePath);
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
        },
      });
    },
    [activePath, activeProvider, activeSession, canCompact, chatStore.paperItemKey, conversationTokens],
  );

  const effectiveMaxContext = activeProvider
    ? resolveEffectiveContextTokens(
        activeProvider.maxContextTokens,
        activeProvider.capabilities.contextWindow,
      )
    : maxContextTokens >= 2048
      ? maxContextTokens
      : 128_000;

  // Automatically compact long conversation branches when approaching context budget (prioritizing native API compaction)
  useEffect(() => {
    if (!autoCompactEnabled || isStreaming || isCompacting || !activeSession || !activeProvider) {
      return;
    }
    const lastNode = activePath[activePath.length - 1];
    if (!lastNode || lastNode.role !== "assistant" || lastNode.error) {
      return;
    }
    if (lastAutoCompactLeafRef.current === lastNode.id) {
      return;
    }
    if (!shouldAutoCompactBranch(activePath, conversationTokens, effectiveMaxContext)) {
      return;
    }
    lastAutoCompactLeafRef.current = lastNode.id;
    handleCompactContext(true);
  }, [
    activePath,
    activeProvider,
    activeSession,
    autoCompactEnabled,
    conversationTokens,
    effectiveMaxContext,
    handleCompactContext,
    isCompacting,
    isStreaming,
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

  const handleRunExtraction = useCallback(
    (req: {
      sourceKind: "collection" | "selected" | "active";
      sourceKey?: string;
      sourceLabel?: string;
      columns: ExtractionColumn[];
    }) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:runExtraction",
        targetKind: req.sourceKind,
        sourceKey: req.sourceKey,
        sourceLabel: req.sourceLabel,
        columns: req.columns,
        providerId: activeProvider?.id,
      });
    },
    [activeProvider?.id],
  );

  const handleExportExtraction = useCallback(
    (table: ExtractionTableState, format: ExtractionExportFormat) => {
      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:exportExtractionTable",
        table,
        format,
      });
    },
    [],
  );

  const handleCopy = (text: string) => {
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:copyText", text });
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
  };

  const sentUserPrompts = useMemo(
    () =>
      activePath
        .filter((n) => n.role === "user")
        .map((n) => getNodeMarkdownText(n).trim())
        .filter(Boolean),
    [activePath],
  );

  const handleComposerInputChange = useCallback((next: string) => {
    promptRecallIndexRef.current = -1;
    setInput(next);
  }, []);

  // Prompt Recall (FR-13.4): ArrowUp when composer is empty recalls previous sent prompts
  const handleRecallPrompt = useCallback(
    (direction: "prev" | "next"): boolean => {
      if (sentUserPrompts.length === 0) return false;
      const curIdx = promptRecallIndexRef.current;

      if (direction === "prev") {
        if (curIdx === -1) {
          if (input.trim().length > 0) return false;
          const nextIdx = sentUserPrompts.length - 1;
          promptRecallIndexRef.current = nextIdx;
          setInput(sentUserPrompts[nextIdx]!);
          return true;
        }
        const nextIdx = Math.max(0, curIdx - 1);
        promptRecallIndexRef.current = nextIdx;
        setInput(sentUserPrompts[nextIdx]!);
        return true;
      }

      // direction === "next"
      if (curIdx === -1) return false;
      if (curIdx >= sentUserPrompts.length - 1) {
        promptRecallIndexRef.current = -1;
        setInput("");
        return true;
      }
      const nextIdx = curIdx + 1;
      promptRecallIndexRef.current = nextIdx;
      setInput(sentUserPrompts[nextIdx]!);
      return true;
    },
    [input, sentUserPrompts],
  );

  const placeholder = !activeProvider
    ? tr("onboarding.openSettingsBtn")
    : context.title
      ? tr("composer.placeholderPaper")
      : tr("composer.placeholderDefault");

  const shortcutHint = formatShortcutLabel(toggleShortcut, platform === "mac");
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

  return (
    <I18nProvider locale={resolvedLocale}>
    <div class="prism-app">
      <header class="prism-topbar">
        <div class="prism-topbar-left">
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
            onClick={handleNewSession}
          >
            <PlusIcon size={15} />
          </button>
          <button
            ref={extractionBtnRef}
            type="button"
            class={`prism-icon-btn ${showExtraction ? "is-active" : ""}`}
            title={tr("sidebar.extractionMatrix")}
            aria-expanded={showExtraction}
            aria-haspopup="true"
            onClick={() => {
              setShowExportMenu(false);
              setShowHistory(false);
              setShowChatSearch(false);
              setShowAnnotations(false);
              setShowExtraction((prev) => {
                const next = !prev;
                if (next) {
                  postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getExtractionSources" });
                }
                return next;
              });
            }}
          >
            <TableIcon size={14} />
          </button>
          <button
            ref={annotationsBtnRef}
            type="button"
            class={`prism-icon-btn ${showAnnotations ? "is-active" : ""}`}
            title={tr("sidebar.searchAnnotations")}
            aria-expanded={showAnnotations}
            aria-haspopup="true"
            onClick={() => {
              setShowExportMenu(false);
              setShowHistory(false);
              setShowChatSearch(false);
              setShowExtraction(false);
              setShowAnnotations((v) => !v);
            }}
          >
            <HighlighterIcon size={14} />
          </button>
          <button
            ref={historyBtnRef}
            type="button"
            class={`prism-icon-btn ${showHistory || showChatSearch ? "is-active" : ""}`}
            title={tr("sidebar.chatSessions")}
            aria-expanded={showHistory}
            aria-haspopup="true"
            onClick={() => {
              setShowExportMenu(false);
              setShowChatSearch(false);
              setShowAnnotations(false);
              setShowExtraction(false);
              setShowHistory((v) => !v);
            }}
          >
            <HistoryIcon size={15} />
          </button>
          <div ref={exportWrapRef} class="prism-export-wrap">
            <button
              type="button"
              class={`prism-icon-btn ${showExportMenu ? "is-active" : ""}`}
              title={tr("sidebar.exportSession")}
              disabled={!activeSession || activePath.length === 0}
              onClick={() => {
                setShowHistory(false);
                setShowChatSearch(false);
                setShowAnnotations(false);
                setShowExtraction(false);
                setShowExportMenu((v) => !v);
              }}
            >
              <DownloadIcon size={14} />
            </button>
            {showExportMenu && (
              <div class="prism-export-popover" role="menu">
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
                <div class="prism-popover-sep" />
                <button
                  type="button"
                  class="prism-popover-option"
                  onClick={() => handleCopyBranchAcademicFormat("latex")}
                >
                  <span class="prism-popover-opt-name">{tr("export.copyLatex")}</span>
                  <span class="prism-popover-opt-model">{tr("export.copyLatexDesc")}</span>
                </button>
                <button
                  type="button"
                  class="prism-popover-option"
                  onClick={() => handleCopyBranchAcademicFormat("obsidian")}
                >
                  <span class="prism-popover-opt-name">{tr("export.copyObsidian")}</span>
                  <span class="prism-popover-opt-model">{tr("export.copyObsidianDesc")}</span>
                </button>
                <button
                  type="button"
                  class="prism-popover-option"
                  onClick={() => handleCopyBranchAcademicFormat("bibtex")}
                >
                  <span class="prism-popover-opt-name">{tr("export.copyBibtex")}</span>
                  <span class="prism-popover-opt-model">{tr("export.copyBibtexDesc")}</span>
                </button>
                <div class="prism-popover-sep" />
                <button
                  type="button"
                  class="prism-popover-option"
                  onClick={() => handleExport("zotero-note", "active-branch")}
                >
                  <span class="prism-popover-opt-name">{tr("export.saveZoteroNote")}</span>
                  <span class="prism-popover-opt-model">{tr("export.saveZoteroNoteDesc")}</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            class="prism-icon-btn"
            title={tr("sidebar.openSettings")}
            onClick={() => openSettingsWindow()}
          >
            <SettingsIcon size={15} />
          </button>
          <button
            type="button"
            class="prism-icon-btn"
            title={tr("sidebar.closePanel", { shortcut: shortcutHint })}
            onClick={() => postToHost({ channel: BRIDGE_CHANNEL, type: "ui:closeSidebar" })}
          >
            <CloseIcon size={15} />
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
                  title={tr("sidebar.searchAllTooltip")}
                  onClick={() => {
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
              {sortedSessions.map((session) => {
                const nodeCount = Object.keys(session.nodes).length;
                const extraBranches = countSessionBranches(session);
                const isRenaming = renamingSessionId === session.id;
                return (
                  <div
                    key={session.id}
                    class={`prism-history-item ${session.id === activeSession?.id ? "is-active" : ""}`}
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
              })}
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
              onClose={() => setShowChatSearch(false)}
            />
          </div>
        )}
        {showExtraction && (
          <div ref={extractionMenuRef} class="prism-topbar-dropdown-host">
            <ExtractionDrawer
              sources={extractionSources}
              preferredSourceId={preferredExtractionSourceId}
              table={extractionTable}
              hasActiveProvider={Boolean(activeProvider)}
              onRefreshSources={() =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:getExtractionSources" })
              }
              onRunExtraction={handleRunExtraction}
              onCancelExtraction={() =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:cancelExtraction" })
              }
              onExportTable={handleExportExtraction}
              onSaveTableAsNote={(payload) => handleSaveReplyAsNote(payload)}
              onJumpToCitation={(citation) =>
                postToHost({ channel: BRIDGE_CHANNEL, type: "ui:jumpToCitation", citation })
              }
              onClose={() => setShowExtraction(false)}
            />
          </div>
        )}

        {showAnnotations && (
          <div ref={annotationsMenuRef} class="prism-topbar-dropdown-host">
            <AnnotationSearchDrawer
              results={annotationResults}
              collections={annotationCollections}
              tags={annotationTags}
              loading={annotationLoading}
              activeItemKey={context.itemKey}
              activePaperTitle={context.title}
              onSearch={handleSearchAnnotations}
              onJump={handleJumpToAnnotation}
              onAttachQuote={handleAttachAnnotationQuote}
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
        onTogglePersonaEnabled={handleTogglePersonaEnabled}
        onOpenSettings={() => openSettingsWindow({ initialTab: "general" })}
      />

      <main class="prism-chat-scroll">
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

                <button
                  type="button"
                  class="prism-btn-primary"
                  onClick={() => openSettingsWindow({ initialTab: "providers" })}
                >
                  {tr("onboarding.openSettingsBtn")}
                </button>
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

                <div class="prism-starter-grid">
                  {activeStarters.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      class="prism-starter-card"
                      onClick={() => handleSend(item.prompt)}
                    >
                      <SparklesIcon size={13} class="prism-starter-icon" />
                      <span>{item.title}</span>
                    </button>
                  ))}
                </div>
                {!isSynthesisMode && (
                  <div class="prism-welcome-customize-row">
                    <button
                      type="button"
                      class="prism-link-btn"
                      onClick={() => openSettingsWindow({ initialTab: "general" })}
                    >
                      {tr("welcome.customizeStarters")}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        ) : (
          <div class="prism-message-list">
            {activePath.map((node, idx) => {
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
                    initialReasoningElapsedMs={reattachedElapsedByNode[node.id]}
                    disabledActions={isStreaming || isCompacting}
                    showCostEstimates={showCostEstimates}
                    onCopy={handleCopy}
                    onOpenUrl={(url) =>
                      postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openUrl", url })
                    }
                    onOpenImage={(src, alt) => setLightboxImage({ src, alt })}
                    onSaveImageToNote={handleSaveImageToNote}
                    onSwitchBranch={(delta) => handleSwitchBranch(node.id, delta)}
                    onEditUserMessage={
                      node.role === "user"
                        ? (nextText, addedImages) =>
                            handleEditUserMessage(node.id, nextText, addedImages)
                        : undefined
                    }
                    onRegenerate={
                      node.role === "assistant" ? () => handleRegenerate(node.id) : undefined
                    }
                    onOpenSettings={() => openSettingsWindow()}
                    onCompactContext={canCompact ? () => handleCompactContext(false) : undefined}
                    onSwitchToLocalProvider={handleSwitchToLocalProvider}
                    onJumpToCitation={(citation) =>
                      postToHost({ channel: BRIDGE_CHANNEL, type: "ui:jumpToCitation", citation })
                    }
                    onApproveProposal={handleApproveProposal}
                    onRejectProposal={handleRejectProposal}
                    onUndoProposal={handleUndoProposal}
                    hasActivePaper={Boolean(context.itemKey)}
                    onSaveReplyAsNote={node.role === "assistant" ? handleSaveReplyAsNote : undefined}
                    onCopyAcademicFormat={
                      node.role === "assistant" ? handleCopyAcademicFormat : undefined
                    }
                    onExportReplyDocx={
                      node.role === "assistant"
                        ? (payload) =>
                            postToHost({
                              channel: BRIDGE_CHANNEL,
                              type: "ui:exportReviewDocx",
                              title: payload.title,
                              markdown: payload.markdown,
                              citations: payload.citations,
                            })
                        : undefined
                    }
                    onExportReplyMarkdown={
                      node.role === "assistant"
                        ? (payload) =>
                            postToHost({
                              channel: BRIDGE_CHANNEL,
                              type: "ui:exportReplyMarkdown",
                              title: payload.title,
                              markdown: payload.markdown,
                            })
                        : undefined
                    }
                  />
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>
        )}
      </main>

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
          maxContextTokens={effectiveMaxContext}
          sessionTokens={sessionTotals.tokens}
          sessionCostUsd={sessionTotals.costUsd}
          showCostEstimates={showCostEstimates}
          canCompact={canCompact}
          isCompacting={isCompacting}
          onCompact={() => handleCompactContext(false)}
          onAbortCompact={abortCompacting}
          onRemove={handleRemoveContextItem}
        />

        <div class={`prism-composer-box ${isSidebarDragOver ? "is-drag-over" : ""}`}>
          {isSidebarDragOver && (
            <div class="prism-composer-drop-overlay" aria-hidden="true">
              {tr("sidebar.dropOverlay")}
            </div>
          )}
          {activeSlashCommands.length > 0 && (
            <div class="prism-slash-pills-bar">
              {activeSlashCommands.map((cmd) => (
                <span key={cmd.id} class={`prism-slash-pill kind-${cmd.kind}`}>
                  <SparklesIcon size={10} />
                  <span>{cmd.trigger}</span>
                  <button
                    type="button"
                    class="prism-pill-remove"
                    title={tr("composer.removeItem", { name: cmd.trigger })}
                    onClick={() =>
                      setActiveSlashCommands((prev) => prev.filter((c) => c.id !== cmd.id))
                    }
                  >
                    <CloseIcon size={9} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <MarkdownComposer
            value={input}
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
            slashCommands={ecosystemState?.slashCommands ?? []}
            onSelectSlashCommand={handleSelectSlashCommand}
            onDropTextContext={handleDropTextContext}
            onDropZoteroData={handleDropZoteroData}
            onDropLocalFilePaths={handleDropLocalFilePaths}
            onDropNotice={showTransientNotice}
            onChange={handleComposerInputChange}
            onSubmit={() => handleSend()}
            onEscape={isStreaming ? stopStreaming : undefined}
            onRecallPrompt={handleRecallPrompt}
            onAddImages={(items) =>
              setDraftImages((prev) => {
                const unique = deduplicateMediaAttachments(prev, items);
                return unique.length > 0 ? [...prev, ...unique] : prev;
              })
            }
            onAddFiles={handleAddExternalFiles}
            onRemoveImage={(id) => setDraftImages((prev) => prev.filter((item) => item.id !== id))}
            onOpenImage={(src, alt) => setLightboxImage({ src, alt })}
            onOpenUrl={(url) => postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openUrl", url })}
            onCopy={handleCopy}
            onJumpToCitation={(citation) =>
              postToHost({ channel: BRIDGE_CHANNEL, type: "ui:jumpToCitation", citation })
            }
          />

          <div class="prism-composer-bar">
            <div class="prism-composer-left">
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
                        6,
                      );
                      return (
                        <div key={p.id} class="prism-popover-provider-group">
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
                          {familyModels.length > 1 && (
                            <div
                              class="prism-popover-sota-chips"
                              role="group"
                              aria-label={tr("sidebar.modelsForProvider", { name: p.name })}
                            >
                              {familyModels.map((modelId) => {
                                const isCur = p.id === activeProvider?.id && p.model === modelId;
                                return (
                                  <button
                                    key={modelId}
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
                  disabled={isStreaming || isCompacting}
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
              <button
                type="button"
                class={`prism-composer-tool-btn ${draftImages.length > 0 || draftFiles.length > 0 ? "is-active" : ""}`}
                title={tr("sidebar.attachFilesTooltip")}
                aria-label={tr("sidebar.attachFilesAria")}
                disabled={isStreaming || isCompacting}
                onClick={() => externalFileInputRef.current?.click()}
              >
                <PlusIcon size={13} />
              </button>
              {isStreaming ? (
                <button
                  type="button"
                  class="prism-send-btn is-stop"
                  title={tr("composer.stopHint")}
                  onClick={stopStreaming}
                >
                  <StopIcon size={13} />
                </button>
              ) : (
                <button
                  type="button"
                  class="prism-send-btn"
                  disabled={
                    (!input.trim() &&
                      draftImages.length === 0 &&
                      draftFiles.length === 0 &&
                      attachedSelections.length === 0) ||
                    !activeProvider ||
                    isCompacting
                  }
                  title={tr("composer.sendHint")}
                  onClick={() => handleSend()}
                >
                  <SendIcon size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      </footer>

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
        onClose={() => setLightboxImage(null)}
        onSaveToNote={handleSaveImageToNote}
      />
    </div>
    </I18nProvider>
  );
}
