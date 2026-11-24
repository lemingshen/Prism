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
  clampFontSize,
  clampUiFontSize,
  formatCompactModelName,
  isLocalEndpointUrl,
  REASONING_EFFORT_LABELS,
  resolveEffectiveContextTokens,
} from "../core/providers/catalog";
import {
  BRIDGE_CHANNEL,
  WORKSPACE_STORE_KEY,
  type AnnotationSearchQuery,
  type AnnotationSearchResult,
  type ApprovalProposal,
  type AttachedContextItem,
  type AttachedMentionContext,
  type ChatExportFormat,
  type ChatExportScope,
  type ChatNode,
  type ChatScope,
  type ChatSession,
  type ChatSyncStatus,
  type CitationAnchor,
  type ContentPart,
  type EcosystemStateSnapshot,
  type ExtractionColumn,
  type ExtractionExportFormat,
  type ExtractionSourceOption,
  type ExtractionTableState,
  type HostToUiMessage,
  type MentionCandidate,
  type PaperChatStore,
  type ProviderProfileSummary,
  type ReadingContextSnapshot,
  type ReasoningEffort,
  type SlashCommandCandidate,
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
import { ContextBudgetBar, ScopeHeader } from "./components/ContextBar";
import { ExtractionDrawer } from "./components/ExtractionDrawer";
import {
  CheckIcon,
  CloseIcon,
  CloudCheckIcon,
  CodeIcon,
  CropIcon,
  DownloadIcon,
  EditIcon,
  HighlighterIcon,
  HistoryIcon,
  ImageIcon,
  PlusIcon,
  PrismIcon,
  SendIcon,
  SettingsIcon,
  SparklesIcon,
  StopIcon,
  TableIcon,
  TrashIcon,
  ZapIcon,
} from "./components/Icons";
import { ImageLightbox, type LightboxImage } from "./components/ImageLightbox";
import {
  MarkdownComposer,
  processImageFileToAttachment,
  type ComposerFocusHandle,
  type DraftMediaAttachment,
} from "./components/MarkdownComposer";
import { MessageBubble } from "./components/MessageBubble";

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

const REASONING_EFFORT_HINTS: Record<ReasoningEffort, string> = {
  off: "Direct answer, no thinking",
  minimal: "Fastest light check",
  low: "Fast, brief reasoning",
  medium: "Balanced speed & depth",
  high: "Deep multi-step reasoning",
  xhigh: "Thorough extended thinking",
  max: "Maximum reasoning depth",
};

const STARTER_PROMPTS: Array<{ title: string; prompt: string }> = [
  {
    title: "Summarize key contributions",
    prompt:
      "Summarize the core research question, key contributions, and main findings of this paper with exact page citations.",
  },
  {
    title: "Explain the methodology",
    prompt: "Walk me through the methodology and experimental setup step by step, citing the exact pages.",
  },
  {
    title: "Limitations & assumptions",
    prompt:
      "What are the main limitations, assumptions, and potential threats to validity in this paper? Cite supporting passages.",
  },
  {
    title: "Explain current page",
    prompt: "Explain the key concepts, figures, or equations on the page I am currently reading.",
  },
];

const SYNTHESIS_STARTER_PROMPTS: Array<{ title: string; prompt: string }> = [
  {
    title: "Compare methodologies & limitations",
    prompt:
      "Compare the methodologies, experimental setups, and key limitations across these papers with per-paper citations.",
  },
  {
    title: "Find consensus vs. contradictions",
    prompt:
      "Where do the papers in this scope agree, and where do their results or assumptions contradict each other? Cite exact passages.",
  },
  {
    title: "Synthesize key findings",
    prompt:
      "Synthesize the main empirical findings and open research gaps across these papers with clickable per-paper citations.",
  },
  {
    title: "Verify claim against library",
    prompt:
      "Does my library support or contradict the main claim of the current paper? Provide cited evidence from each relevant paper.",
  },
];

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
  const scope: ChatScope = context.itemKey ? "paper" : "library";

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
  const [liveMarkdownInput, setLiveMarkdownInput] = useState(true);
  const [draftImages, setDraftImages] = useState<DraftMediaAttachment[]>([]);
  const [lightboxImage, setLightboxImage] = useState<LightboxImage | null>(null);
  const [streamingRequestId, setStreamingRequestId] = useState<string | null>(null);
  const [reasoningActiveNodeId, setReasoningActiveNodeId] = useState<string | null>(null);
  const [reattachedElapsedByNode, setReattachedElapsedByNode] = useState<Record<string, number>>({});
  const [compactingRequestId, setCompactingRequestId] = useState<string | null>(null);
  const [compactError, setCompactError] = useState<string | null>(null);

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
  const imageFileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const isStreaming = streamingRequestId !== null;
  const isCompacting = compactingRequestId !== null;

  const targetStoreKey = context.itemKey ?? WORKSPACE_STORE_KEY;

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
          break;
        }
        case "host:chatStoreLoaded": {
          if (data.store.paperItemKey !== loadedStoreKeyRef.current) {
            break;
          }
          setChatStore(data.store);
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
            setCompactError(data.error ?? "Failed to compact conversation context.");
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
          setAttachedSelections((prev) => [
            ...prev,
            {
              id: createUuid(),
              kind: "selection",
              label: `${snippetLabel}${pageSuffix}`,
              detail: text,
              text,
              pageNumber: data.pageNumber ?? undefined,
              estimatedTokens: estimateTokens(text),
              removable: true,
            },
          ]);
          if (data.autoPrompt) {
            setInput((curr) => (curr.trim() ? curr : data.autoPrompt!));
          }
          if (data.focusInput !== false) {
            setTimeout(() => composerFocusRef.current?.focus(), 40);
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
          setDraftImages((prev) => [...prev, att]);
          if (data.autoPrompt) {
            setInput((curr) => (curr.trim() ? curr : data.autoPrompt!));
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
            if (changed) {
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
              import_paper: `Imported ${count} scholarly item${count === 1 ? "" : "s"} into Zotero.`,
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
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [platform, toggleShortcut]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activePath.length, isStreaming]);

  const contextItems = useMemo<AttachedContextItem[]>(() => {
    const items: AttachedContextItem[] = [];
    if (includeActivePaper && context.title) {
      const shortTitle =
        context.title.length > 28 ? `${context.title.slice(0, 28).trimEnd()}…` : context.title;
      items.push({
        id: "active-paper",
        kind: "paper",
        label: context.currentPage ? `${shortTitle} · p.${context.currentPage}` : shortTitle,
        detail: context.title,
        estimatedTokens: context.estimatedPaperTokens || 2400,
        removable: true,
      });
    }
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

    return [...items, ...attachedSelections, ...mentionPills, ...mediaPills];
  }, [includeActivePaper, context, attachedSelections, attachedMentions, draftImages]);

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
      setAttachedSelections((prev) => [
        ...prev,
        {
          id: createUuid(),
          kind: "selection",
          label: `${snippetLabel} (p. ${ann.pageNumber})`,
          detail: `${ann.paperTitle} · p. ${ann.pageNumber}\n${combined}`,
          text: `${combined} — (${ann.paperTitle}, p. ${ann.pageNumber})`,
          pageNumber: ann.pageNumber,
          estimatedTokens: estimateTokens(combined),
          removable: true,
        },
      ]);
      setShowAnnotations(false);
      showTransientNotice("info", `Attached highlight from p. ${ann.pageNumber} to chat.`);
      setTimeout(() => composerFocusRef.current?.focus(), 40);
    },
    [showTransientNotice],
  );

  const openSettingsWindow = useCallback(() => {
    setShowProviderMenu(false);
    setShowEffortMenu(false);
    setShowExportMenu(false);
    postToHost({ channel: BRIDGE_CHANNEL, type: "ui:openSettings" });
  }, []);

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
      title: target.title || "Untitled chat",
      nodeCount: Object.keys(target.nodes).length,
      isLastSession: totalSessions <= 1,
    });
  };

  const handleRequestDeleteAllSessions = () => {
    const allSessions = Object.values(chatStore.sessions);
    const totalNodes = allSessions.reduce((acc, s) => acc + Object.keys(s.nodes).length, 0);
    setPendingDeleteSession({
      id: "__all__",
      title: `all ${allSessions.length} chat sessions`,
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
      quotesSnapshot: Array<{ text: string; pageNumber?: number }>,
      extraMediaDataUrls?: Record<string, string>,
      mentionsSnapshot?: AttachedMentionContext[],
      slashSnapshot?: SlashCommandCandidate[],
    ) => {
      if (!activeProvider) {
        openSettingsWindow();
        return;
      }

      setCompactError(null);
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
      const preferredToolNames = (slashSnapshot ?? [])
        .filter((c) => (c.kind === "tool" || c.kind === "mcp") && c.toolName)
        .map((c) => c.toolName!);

      postToHost({
        channel: BRIDGE_CHANNEL,
        type: "ui:sendChat",
        request: {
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
          activeSkillIds: activeSkillIds.length > 0 ? activeSkillIds : undefined,
          preferredToolNames: preferredToolNames.length > 0 ? preferredToolNames : undefined,
          messages: buildLlmHistoryFromPath(promptPath, mediaResolver),
        },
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

  const handlePickImageFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: DraftMediaAttachment[] = [];
    for (const file of Array.from(files)) {
      const att = await processImageFileToAttachment(file);
      if (att) added.push(att);
    }
    if (added.length > 0) {
      setDraftImages((prev) => [...prev, ...added]);
    }
    if (imageFileInputRef.current) {
      imageFileInputRef.current.value = "";
    }
  };

  const handleSend = (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    const imagesToSend = overrideText ? [] : draftImages;
    if ((!text && imagesToSend.length === 0) || !activeSession || isStreaming || isCompacting) {
      return;
    }
    if (!activeProvider) {
      openSettingsWindow();
      return;
    }

    const quotesSnapshot = attachedSelections
      .filter((item) => item.kind === "selection" && item.text)
      .map((item) => ({ text: item.text ?? "", pageNumber: item.pageNumber }));
    const mentionsSnapshot = overrideText ? [] : attachedMentions;
    const slashSnapshot = overrideText ? [] : activeSlashCommands;

    const userParts: ContentPart[] = [];
    if (text) {
      userParts.push({ type: "markdown", text });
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
    setInput("");
    setDraftImages([]);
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
    );
  };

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
      setAttachedSelections((prev) => [
        ...prev,
        {
          id: createUuid(),
          kind: "selection",
          label: `${snippetLabel}${pageSuffix}`,
          detail: payload.paperTitle ? `${payload.paperTitle}${pageSuffix}\n${text}` : text,
          text: payload.paperTitle ? `${text} — (${payload.paperTitle}${pageSuffix})` : text,
          pageNumber: payload.pageNumber,
          estimatedTokens: estimateTokens(text),
          removable: true,
        },
      ]);
      showTransientNotice("info", "Attached dropped selection as context.");
    },
    [showTransientNotice],
  );

  const handleDropZoteroData = useCallback((rawData: string, mimeType?: string) => {
    postToHost({
      channel: BRIDGE_CHANNEL,
      type: "ui:resolveDroppedItems",
      rawData,
      mimeType,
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
      showTransientNotice("info", `Switched to offline-ready local model "${firstLocal.name}".`);
    } else {
      openSettingsWindow();
    }
  }, [localProviders, openSettingsWindow, showTransientNotice]);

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

  const placeholder = !activeProvider
    ? "Configure an API provider in Settings to start chatting…"
    : context.title
      ? "Ask about this paper, or search & organize your library…"
      : "Ask about your Zotero library, search papers, or organize collections…";

  const shortcutHint = formatShortcutLabel(toggleShortcut, platform === "mac");
  const activeProviderReady = Boolean(
    activeProvider && (activeProvider.hasApiKey || activeProvider.apiKeyRequired === false),
  );
  const syncLabel =
    syncStatus?.state === "saving"
      ? "Saving…"
      : syncStatus?.state === "error"
        ? "Sync error"
        : storageMode === "note"
          ? "Note sync"
          : "Attachment sync";

  const isSynthesisMode = attachedMentions.some(
    (m) => m.kind === "collection" || m.kind === "tag" || m.kind === "item" || m.kind === "pdf",
  );
  const activeStarters = isSynthesisMode ? SYNTHESIS_STARTER_PROMPTS : STARTER_PROMPTS;

  return (
    <div class="prism-app">
      <header class="prism-topbar">
        <div class="prism-topbar-left">
          <span class="prism-brand-mark">
            <PrismIcon size={16} />
          </span>
          <div class="prism-brand-meta">
            <span class="prism-brand-name">{PLUGIN_NAME}</span>
            <span class="prism-thread-subtitle" title={activeSession?.title}>
              {activeSession?.title ?? "New chat"}
            </span>
          </div>
        </div>

        <div class="prism-topbar-actions">
          <button
            type="button"
            class="prism-icon-btn"
            title="New chat session"
            onClick={handleNewSession}
          >
            <PlusIcon size={15} />
          </button>
          <button
            type="button"
            class={`prism-icon-btn ${showExtraction ? "is-active" : ""}`}
            title="Research Extraction Matrix (CSV / Excel / DOCX)"
            onClick={() => {
              setShowExportMenu(false);
              setShowHistory(false);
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
            type="button"
            class={`prism-icon-btn ${showAnnotations ? "is-active" : ""}`}
            title="Search library annotations"
            onClick={() => {
              setShowExportMenu(false);
              setShowHistory(false);
              setShowExtraction(false);
              setShowAnnotations((v) => !v);
            }}
          >
            <HighlighterIcon size={14} />
          </button>
          <button
            type="button"
            class={`prism-icon-btn ${showHistory ? "is-active" : ""}`}
            title="Chat sessions"
            onClick={() => {
              setShowExportMenu(false);
              setShowAnnotations(false);
              setShowExtraction(false);
              setShowHistory((v) => !v);
            }}
          >
            <HistoryIcon size={15} />
          </button>
          <div class="prism-export-wrap">
            <button
              type="button"
              class={`prism-icon-btn ${showExportMenu ? "is-active" : ""}`}
              title="Export session"
              disabled={!activeSession || activePath.length === 0}
              onClick={() => {
                setShowHistory(false);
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
                  <span class="prism-popover-opt-name">Export Active Branch (.md)</span>
                  <span class="prism-popover-opt-model">Current conversation path</span>
                </button>
                <button
                  type="button"
                  class="prism-popover-option"
                  onClick={handleExportSessionDocx}
                >
                  <span class="prism-popover-opt-name">Export Literature Review (.docx)</span>
                  <span class="prism-popover-opt-model">Citation-aware Word with zotero:// links</span>
                </button>
                <button
                  type="button"
                  class="prism-popover-option"
                  onClick={() => handleExport("markdown-file", "full-session")}
                >
                  <span class="prism-popover-opt-name">Export Full Tree (.md)</span>
                  <span class="prism-popover-opt-model">Includes all edit/retry branches</span>
                </button>
                <div class="prism-popover-sep" />
                <button
                  type="button"
                  class="prism-popover-option"
                  onClick={() => handleExport("zotero-note", "active-branch")}
                >
                  <span class="prism-popover-opt-name">Save as Zotero Note</span>
                  <span class="prism-popover-opt-model">Clean child note under paper</span>
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            class="prism-icon-btn"
            title="Open Prism Settings window"
            onClick={openSettingsWindow}
          >
            <SettingsIcon size={15} />
          </button>
          <button
            type="button"
            class="prism-icon-btn"
            title={`Back to item pane (${shortcutHint})`}
            onClick={() => postToHost({ channel: BRIDGE_CHANNEL, type: "ui:closeSidebar" })}
          >
            <CloseIcon size={15} />
          </button>
        </div>
      </header>

      {showExtraction && (
        <ExtractionDrawer
          sources={extractionSources}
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
      )}

      {showAnnotations && (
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
      )}

      {showHistory && (
        <section class="prism-history-drawer" aria-label="Chat sessions">
          <div class="prism-history-head">
            <span class="prism-history-head-title">
              <span>
                {chatStore.paperItemKey === WORKSPACE_STORE_KEY ? "Workspace" : "Paper"} Sessions (
                {sortedSessions.length})
              </span>
              <span
                class={`prism-sync-pill state-${syncStatus?.state ?? "idle"}`}
                title={syncStatus?.detail ?? `Persisted via Zotero ${syncLabel}`}
              >
                <CloudCheckIcon size={11} />
                <span>{syncLabel}</span>
              </span>
            </span>
            <div class="prism-history-head-actions">
              {sortedSessions.length > 1 && (
                <button
                  type="button"
                  class="prism-link-btn is-danger"
                  title="Delete all sessions and remove the Zotero JSON history item"
                  onClick={handleRequestDeleteAllSessions}
                >
                  Clear all
                </button>
              )}
              <button type="button" class="prism-link-btn" onClick={handleNewSession}>
                + New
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
                        {nodeCount} msgs{extraBranches > 0 ? ` · ${extraBranches + 1} br` : ""}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    class="prism-history-icon-btn"
                    title="Rename session"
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
                    title="Delete session"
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

      {isOffline && (
        <div class={`prism-offline-bar ${activeIsLocal ? "is-local" : "is-warn"}`}>
          <span class="prism-offline-dot" aria-hidden="true" />
          <span class="prism-offline-text">
            {activeIsLocal
              ? `Offline mode · Running locally via ${activeProvider?.name ?? "Local LLM"}`
              : "You are offline · Cloud endpoints unavailable"}
          </span>
          {!activeIsLocal && (
            <button
              type="button"
              class="prism-offline-action"
              onClick={handleSwitchToLocalProvider}
            >
              {localProviders[0] ? `Use ${localProviders[0].name}` : "Add Local LLM"}
            </button>
          )}
        </div>
      )}

      {noticeBanner && (
        <div class={`prism-notice-bar kind-${noticeBanner.kind}`}>
          <CheckIcon size={13} />
          <span>{noticeBanner.text}</span>
        </div>
      )}

      <ScopeHeader
        context={context}
        isSynthesisMode={isSynthesisMode}
      />

      <main class="prism-chat-scroll">
        {!activeSession || activePath.length === 0 ? (
          <section class="prism-welcome">
            <div class="prism-welcome-emblem">
              <PrismIcon size={24} />
            </div>
            <h2 class="prism-welcome-title">
              {isSynthesisMode
                ? "Cross-paper synthesis"
                : context.title
                  ? "Chat with this paper"
                  : "Your local AI research assistant"}
            </h2>
            <p class="prism-welcome-desc">
              {!activeProvider
                ? "Add an API key under OpenAI Series, Claude Series, Google Series, or Others (OpenAI- or Claude-style) to begin."
                : isSynthesisMode
                  ? "Compare methods, evaluate claims, and synthesize findings across papers with clickable per-paper citations."
                  : context.title
                    ? "Ask grounded questions with clickable page citations, use @ to attach library context, and sync sessions automatically with Zotero."
                    : "Open any PDF or select an item in Zotero to start a paper-synced conversation."}
            </p>

            {!activeProvider ? (
              <button type="button" class="prism-btn-primary" onClick={openSettingsWindow}>
                Configure API Provider
              </button>
            ) : (
              <div class="prism-starter-grid">
                {activeStarters.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    class="prism-starter-card"
                    onClick={() => handleSend(item.prompt)}
                  >
                    <SparklesIcon size={13} class="prism-starter-icon" />
                    <span>{item.title}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : (
          <div class="prism-message-list">
            {activePath.map((node, idx) => {
              const isLast = idx === activePath.length - 1;
              const siblingInfo = getSiblingInfo(activeSession, node.id);
              return (
                <MessageBubble
                  key={node.id}
                  node={node}
                  siblingInfo={siblingInfo}
                  mediaDataUrls={mediaDataUrls}
                  liveMarkdownInput={liveMarkdownInput}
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
                  onOpenSettings={openSettingsWindow}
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
              );
            })}
            <div ref={messagesEndRef} />
          </div>
        )}
      </main>

      <footer class="prism-composer-dock">
        {compactError && (
          <div class="prism-error-banner">
            <span>{compactError}</span>
          </div>
        )}

        <ContextBudgetBar
          items={contextItems}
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

        <div class="prism-composer-box">
          {activeSlashCommands.length > 0 && (
            <div class="prism-slash-pills-bar">
              {activeSlashCommands.map((cmd) => (
                <span key={cmd.id} class={`prism-slash-pill kind-${cmd.kind}`}>
                  <SparklesIcon size={10} />
                  <span>{cmd.trigger}</span>
                  <button
                    type="button"
                    class="prism-pill-remove"
                    title={`Remove ${cmd.trigger}`}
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
            liveMode={liveMarkdownInput}
            images={draftImages}
            maxHeightPx={180}
            resizable
            resizeDirection="top"
            persistHeightKey="prism.composerHeightPx"
            focusHandleRef={composerFocusRef}
            mentionCandidates={mentionResults}
            mentionLoading={mentionLoading}
            onSearchMentions={handleSearchMentions}
            onSelectMention={handleSelectMention}
            slashCommands={ecosystemState?.slashCommands ?? []}
            onSelectSlashCommand={handleSelectSlashCommand}
            onDropTextContext={handleDropTextContext}
            onDropZoteroData={handleDropZoteroData}
            onChange={setInput}
            onSubmit={() => handleSend()}
            onToggleLiveMode={() => setLiveMarkdownInput((v) => !v)}
            onAddImages={(items) => setDraftImages((prev) => [...prev, ...items])}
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
                      : "Configure BYOK LLM providers"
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
                    {activeProvider ? formatCompactModelName(activeProvider.model) : "Add Provider…"}
                  </span>
                  <span class="prism-pill-caret" aria-hidden="true">
                    ▾
                  </span>
                </button>

                {showProviderMenu && (
                  <div class="prism-provider-popover" role="menu">
                    {(chatProviders.length > 0 ? chatProviders : providers).map((p) => {
                      const liveSotaModels = (modelsByProvider[p.id] ?? [])
                        .filter((m) => !/embed/i.test(m))
                        .slice(0, 5);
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
                          {liveSotaModels.length > 1 && (
                            <div class="prism-popover-sota-chips" role="group" aria-label={`SOTA models for ${p.name}`}>
                              {liveSotaModels.map((modelId) => {
                                const isCur = p.id === activeProvider?.id && p.model === modelId;
                                return (
                                  <button
                                    key={modelId}
                                    type="button"
                                    class={`prism-popover-sota-chip ${isCur ? "is-active" : ""}`}
                                    title={`Switch ${p.name} to ${modelId}`}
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
                        showTransientNotice("info", "Refreshing live SOTA models across configured providers…");
                      }}
                    >
                      <span class="prism-popover-opt-name">Refresh SOTA models</span>
                    </button>
                    <button
                      type="button"
                      class="prism-popover-option"
                      onClick={openSettingsWindow}
                    >
                      <span class="prism-popover-opt-name">Manage providers…</span>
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
                    title={`Reasoning effort: ${REASONING_EFFORT_LABELS[activeReasoningEffort]}`}
                    onClick={() => {
                      setShowProviderMenu(false);
                      setShowEffortMenu((v) => !v);
                    }}
                  >
                    <ZapIcon size={11} class="prism-effort-icon" />
                    <span class="prism-effort-value">
                      {REASONING_EFFORT_LABELS[activeReasoningEffort]}
                    </span>
                    <span class="prism-pill-caret" aria-hidden="true">
                      ▾
                    </span>
                  </button>

                  {showEffortMenu && (
                    <div class="prism-effort-popover" role="menu" aria-label="Reasoning effort">
                      <div class="prism-popover-heading">Reasoning Effort</div>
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
                                {REASONING_EFFORT_LABELS[effort]}
                              </span>
                              {selected && <CheckIcon size={12} class="prism-effort-check" />}
                            </span>
                            <span class="prism-popover-opt-model">
                              {REASONING_EFFORT_HINTS[effort]}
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
                ref={imageFileInputRef}
                type="file"
                accept="image/*"
                multiple
                style={{ display: "none" }}
                onChange={(e) => {
                  void handlePickImageFiles((e.currentTarget as HTMLInputElement).files);
                }}
              />
              {context.source === "reader" && (
                <button
                  type="button"
                  class="prism-composer-tool-btn"
                  title="Capture current PDF page figure/table as image"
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
                class={`prism-composer-tool-btn ${draftImages.length > 0 ? "is-active" : ""}`}
                title="Attach image (or paste / drag & drop)"
                disabled={isStreaming || isCompacting}
                onClick={() => imageFileInputRef.current?.click()}
              >
                <ImageIcon size={13} />
              </button>
              <button
                type="button"
                class={`prism-composer-tool-btn ${!liveMarkdownInput ? "is-active" : ""}`}
                title={
                  liveMarkdownInput
                    ? `Source Code Mode (${platform === "mac" ? "⌘/" : "Ctrl+/"}) — currently Typora live WYSIWYG`
                    : `Back to Typora live Markdown (${platform === "mac" ? "⌘/" : "Ctrl+/"})`
                }
                onClick={() => setLiveMarkdownInput((v) => !v)}
              >
                <CodeIcon size={13} />
              </button>
              {isStreaming ? (
                <button
                  type="button"
                  class="prism-send-btn is-stop"
                  title="Stop generating"
                  onClick={stopStreaming}
                >
                  <StopIcon size={13} />
                </button>
              ) : (
                <button
                  type="button"
                  class="prism-send-btn"
                  disabled={
                    (!input.trim() && draftImages.length === 0) || !activeProvider || isCompacting
                  }
                  title="Send message (Enter)"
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
          aria-label="Confirm delete chat history"
          onClick={() => setPendingDeleteSession(null)}
        >
          <div class="prism-modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 class="prism-modal-title">
              {pendingDeleteSession.deleteAll
                ? "Delete All Chat History?"
                : "Delete Chat History?"}
            </h3>
            <p class="prism-modal-desc">
              {pendingDeleteSession.deleteAll ? (
                <>
                  Delete <strong>{pendingDeleteSession.title}</strong> (
                  {pendingDeleteSession.nodeCount} message
                  {pendingDeleteSession.nodeCount === 1 ? "" : "s"})? The corresponding Zotero JSON
                  history item and cached files will also be permanently deleted.
                </>
              ) : (
                <>
                  Delete <strong>“{pendingDeleteSession.title}”</strong> (
                  {pendingDeleteSession.nodeCount} message
                  {pendingDeleteSession.nodeCount === 1 ? "" : "s"})?
                  {pendingDeleteSession.isLastSession
                    ? " Because this is the only session for this item, the corresponding Zotero JSON history item and cached files will also be permanently deleted."
                    : " This session and any unused media attachments will be permanently removed."}
                </>
              )}
            </p>
            <div class="prism-modal-actions">
              <button
                type="button"
                class="prism-btn-mini"
                onClick={() => setPendingDeleteSession(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                class="prism-btn-mini is-danger"
                onClick={handleConfirmDeleteSession}
              >
                Delete Permanently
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
  );
}
