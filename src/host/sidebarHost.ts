import {
  applyCompletedStreamToStore,
  applyFailedStreamToStore,
  overlayActiveStreamOnStore,
  toActiveStreamSnapshot,
  upsertProposalList,
  upsertToolActivity,
  type ActiveStreamState,
} from "../core/chat/activeStream";
import {
  buildCitationGroundingPrompt,
  buildNativePdfCitationPrompt,
  extractStructuredCitations,
  stripStreamingCitationsBlock,
  type DefaultActivePaperAnchor,
  type EvidenceSource,
} from "../core/citations";
import { PLUGIN_REF } from "../core/config";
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
import { convertPdfBytesToMarkdownPages } from "../core/pdf2mdAdapter";
import {
  buildPromptCacheKey,
  clampFontSize,
  clampMaxToolSteps,
  clampUiFontSize,
  NATIVE_SERVER_TOOL_LABELS,
  resolveApiStyle,
  resolveEffectiveContextTokens,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import {
  clearUploadedFileCache,
  evictUploadedFileCache,
  prepareProviderPdfDocument,
  type PreparedProviderPdf,
} from "../core/providers/fileUpload";
import {
  cleanupGeminiExplicitCaches,
  estimatePdfDocumentTokens,
  evictGeminiExplicitCache,
  prepareGeminiExplicitCache,
  type PreparedGeminiExplicitCache,
} from "../core/providers/geminiContextCache";
import { messagesContainImages, resolveProviderForTask } from "../core/providers/routing";
import {
  canonicalizeWebSourceUrl,
  compactConversationWithProvider,
  deduplicateWebSources,
  fetchProviderModels,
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
import { buildCollectionPaths } from "../core/libraryMutations";
import {
  buildPersonaAndLanguageSystemPrompt,
  parseResearchPersonaPref,
  sanitizeResearchPersonaConfig,
} from "../core/persona";
import {
  buildSecretFreeSettingsBackup,
  buildSettingsBackupImportPreview,
  mergeImportedProviders,
  parseSettingsBackup,
} from "../core/settingsBackup";
import { extractExplicitSlashInvocations } from "../core/skills";
import { parseStarterPromptsPref, sanitizeStarterPrompts } from "../core/starterPrompts";
import {
  BRIDGE_CHANNEL,
  WORKSPACE_STORE_KEY,
  type ChatScope,
  type ChatStreamRequest,
  type CitationAnchor,
  type CompactContextRequest,
  type HostToUiMessage,
  type LibraryCollectionOption,
  type LlmChatMessage,
  type MentionCandidate,
  type ProviderCategory,
  type ProviderSaveInput,
  type ReasoningEffort,
  type ResearchPersonaConfig,
  type SettingsTabId,
  type SpendDashboardSnapshot,
  type StarterPromptItem,
  type StorageMode,
  type TaskRoutingConfig,
  type UiSourceKind,
  type UiToHostMessage,
  type UpdateCheckState,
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
import { BUILTIN_ZOTERO_TOOLS, executeBuiltinZoteroTool } from "./builtinTools";
import { chatSearchIndexManager } from "./chatSearchIndexManager";
import { chatStoreManager } from "./chatStore";
import { detectReadingContext } from "./contextDetector";
import { extractionManager } from "./extractionManager";
import { getWebSearchConfigSummary, saveWebSearchConfig } from "./externalDiscovery";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import { mcpClientManager } from "./mcpClientManager";
import { inboundMcpServer } from "./mcpServer";
import {
  buildMentionCandidateFromCollection,
  buildMentionCandidateFromItem,
  hydrateMentionsForSystemPrompt,
  searchLibraryMentions,
} from "./mentionSearch";
import {
  captureAnnotationCropImage,
  captureCurrentReaderPageImage,
  saveImageAsZoteroNote,
  type ReaderAnnotationLike,
  type ZoteroReaderLike,
} from "./pdfCropCapture";
import { findReaderForAttachment, getReaderPageInfo, getReaderPdfViewerWindow } from "./readerAccess";
import { jumpToCitationAndHighlight } from "./pdfJumpAndHighlight";
import {
  buildTurnEvidenceCatalog,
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
import { skillsManager } from "./skillsManager";
import { readZoteroTheme, watchZoteroTheme } from "./themeSync";
import { updateCheckerHost } from "./updateCheckerHost";
import { usageLedgerManager } from "./usageLedgerManager";
import {
  encodeBase64,
  formatZoteroError,
  isLocalEndpointUrl,
  promptOpenTextFileCrossVersion,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const HOST_STYLE_ID = "prism-host-styles";

type SlotKind = "reader" | "library";

interface CollapsibleElement extends HTMLElement {
  collapsed?: boolean;
}

interface ZoteroHostWindow extends Window {
  Zotero_Tabs?: {
    selectedType?: string;
    selectedID?: string;
    _tabs?: Array<{ id?: string; type?: string }>;
    select?: (id: string, ...args: unknown[]) => unknown;
  };
  ZoteroContextPane?: {
    collapsed: boolean;
    update?: () => void;
  };
}

interface PanelSlot {
  kind: SlotKind;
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
    [collapsed="true"] .prism-pane-host {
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
  private readonly slots = new Map<SlotKind, PanelSlot>();
  private settingsWin: Window | null = null;
  private readonly activeRequests = new Map<string, AbortController>();
  private readonly activeStreams = new Map<string, ActiveStreamState>();
  private readonly pendingStreamSaves = new Map<string, Promise<void>>();
  private readonly modelsByProvider = new Map<string, string[]>();
  private modelsRefreshPromise: Promise<void> | null = null;
  private mountRetryTimer: number | null = null;
  private pollTimer: number | null = null;
  private notifierId: string | null = null;
  private lastContextKey = "";
  private lastActivePaperKey: string | null = null;
  private externalFileDragActiveUntil = 0;
  private isHoveringTabBarDuringDrag = false;
  private tabDragGuardBound = false;

  private pendingSelection: {
    text: string;
    pageNumber: number | null;
    itemKey: string | null;
    attachmentKey: string | null;
    autoPrompt?: string;
    focusInput?: boolean;
    sendImmediately?: boolean;
  } | null = null;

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

  private pendingMultiPaperCompare: {
    mentions: MentionCandidate[];
    totalSelected: number;
    cappedAt: number;
    suggestedPrompt: string;
  } | null = null;

  private pendingOpenExtraction: {
    preferredSourceId: string;
  } | null = null;

  private pendingSettingsPreset: {
    tab?: SettingsTabId;
    newProviderCategory?: ProviderCategory;
  } | null = null;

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
      observePref("enableProviderNativeTools", () => {
        this.broadcastProviders();
        void this.broadcastEcosystemState();
      }),
      observePref("enablePromptCaching", () => this.broadcastProviders()),
      observePref("researchPersona", () => this.broadcastProviders()),
      observePref("uiLocale", () => {
        this.refreshSidenavTooltips();
        this.syncSettingsWindowTitle();
        this.broadcastProviders();
      }),
      observePref("starterPrompts", () => this.broadcastProviders()),
      observePref("monthlySpendAlertUsd", () => {
        this.broadcastProviders();
        void usageLedgerManager
          .getDashboardSnapshot()
          .then((dashboard) => this.broadcastSpendDashboard(dashboard));
      }),
      observePref("privacyGuard", () => this.broadcastProviders()),
      observePref("autoCheckUpdates", () => this.broadcastProviders()),
      observePref("toggleShortcut", () => {
        this.refreshSidenavTooltips();
        this.broadcastProviders();
      }),
      semanticIndexManager.subscribeStatus(() => {
        this.broadcastSemanticIndexStatus();
      }),
      usageLedgerManager.subscribe((dashboard) => {
        this.broadcastSpendDashboard(dashboard);
      }),
      updateCheckerHost.subscribe((state) => {
        this.broadcastUpdateStatus(state);
      }),
    );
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

  public close(): void {
    const slot = this.getCurrentSlot();
    if (slot?.active) {
      this.deactivateSlot(slot, true);
    }
  }

  public attachSelectionAndOpen(payload: {
    text: string;
    pageNumber: number | null;
    itemKey: string | null;
    attachmentKey: string | null;
    autoPrompt?: string;
    focusInput?: boolean;
    sendImmediately?: boolean;
  }): void {
    this.pendingSelection = payload;
    this.tryMountSlots();
    const slot = this.slots.get("reader") ?? this.getCurrentSlot();
    if (!slot) {
      return;
    }
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.flushPendingAttachments(slot);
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
    const slot = this.slots.get("reader") ?? this.getCurrentSlot();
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
    const slot = this.slots.get("library") ?? this.getCurrentSlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.flushPendingAttachments(slot);
    }
  }

  /**
   * Opens Prism's Research Extraction Drawer pre-populated with the selected library items (FR-12.1).
   */
  public openExtractionForSelectedPapers(): void {
    this.pendingOpenExtraction = { preferredSourceId: "selected" };
    this.tryMountSlots();
    const slot = this.slots.get("library") ?? this.getCurrentSlot();
    if (!slot) return;
    this.activateSlot(slot);
    if (slot.uiReady) {
      this.flushPendingAttachments(slot);
    }
  }

  public destroy(): void {
    if (this.settingsWin && !this.settingsWin.closed) {
      try {
        this.settingsWin.close();
      } catch {
        // Ignore teardown errors
      }
    }
    this.settingsWin = null;

    for (const controller of this.activeRequests.values()) {
      try {
        controller.abort();
      } catch {
        // Ignore abort errors on teardown
      }
    }
    this.activeRequests.clear();
    this.activeStreams.clear();
    clearUploadedFileCache();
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
            nativeInit.body =
              init.body instanceof Uint8Array && winUint8Ctor
                ? new winUint8Ctor(init.body)
                : init.body;
          }
          if (init?.signal) nativeInit.signal = init.signal;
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

  private getEnableProviderNativeTools(): boolean {
    return Boolean(getPref<boolean>("enableProviderNativeTools", true));
  }

  private getEnablePromptCaching(): boolean {
    return Boolean(getPref<boolean>("enablePromptCaching", true));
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

  private injectStyles(): void {
    this.doc.getElementById(HOST_STYLE_ID)?.remove();
    const style = this.doc.createElementNS(XHTML_NS, "style");
    style.id = HOST_STYLE_ID;
    style.textContent = getHostStylesCss();
    (this.doc.head ?? this.doc.documentElement).appendChild(style);
    this.styleEl = style;
  }

  private tryMountSlots(): void {
    this.mountReaderSlot();
    this.mountLibrarySlot();
    this.bindExternalFileDragTabGuard();

    if (this.slots.size < 2 && this.mountRetryTimer === null) {
      let attempts = 0;
      this.mountRetryTimer = this.win.setInterval(() => {
        attempts += 1;
        this.mountReaderSlot();
        this.mountLibrarySlot();
        if (this.slots.size >= 2 || attempts >= 20) {
          if (this.mountRetryTimer !== null) {
            this.win.clearInterval(this.mountRetryTimer);
            this.mountRetryTimer = null;
          }
        }
      }, 400);
    }
  }

  private mountReaderSlot(): void {
    if (this.slots.has("reader")) {
      return;
    }
    const sidenav = this.doc.getElementById("zotero-context-pane-sidenav");
    const contextPaneInner = this.doc.getElementById("zotero-context-pane-inner");
    const nativeDeck = this.doc.getElementById("zotero-context-pane-deck");
    if (!sidenav || !contextPaneInner || !nativeDeck) {
      return;
    }
    const slot = this.createSlot("reader", sidenav, contextPaneInner, nativeDeck, null);
    if (slot) {
      this.slots.set("reader", slot);
    }
  }

  private mountLibrarySlot(): void {
    if (this.slots.has("library")) {
      return;
    }
    const sidenav = this.doc.getElementById("zotero-view-item-sidenav");
    const nativeDeck = this.doc.getElementById("zotero-item-pane-content");
    const itemPane = nativeDeck?.parentElement ?? this.doc.getElementById("zotero-item-pane");
    if (!sidenav || !itemPane || !nativeDeck) {
      return;
    }
    const slot = this.createSlot("library", sidenav, itemPane, nativeDeck, sidenav);
    if (slot) {
      this.slots.set("library", slot);
    }
  }

  private createSlot(
    kind: SlotKind,
    sidenav: HTMLElement,
    paneContainer: HTMLElement,
    nativeDeck: HTMLElement,
    insertHostBefore: Element | null,
  ): PanelSlot | null {
    const notesBtn = sidenav.querySelector('.btn[data-pane="context-notes"]');
    const notesWrapper = notesBtn?.parentElement;
    if (!notesWrapper) {
      return null;
    }

    const existingButton = this.doc.getElementById(`prism-${kind}-sidenav-btn`);
    const existingDivider = existingButton?.parentElement?.previousElementSibling;
    if (existingDivider?.classList.contains("prism-sidenav-divider")) {
      existingDivider.remove();
    }
    existingButton?.parentElement?.remove();
    this.doc.getElementById(`prism-${kind}-pane-host`)?.remove();

    const divider = this.doc.createElementNS(XHTML_NS, "div") as HTMLDivElement;
    divider.className = "divider prism-sidenav-divider";

    const wrapper = this.doc.createElementNS(XHTML_NS, "div") as HTMLDivElement;
    wrapper.className = "pin-wrapper prism-sidenav-wrapper";

    const shortcutLabel = formatShortcutLabel(this.getToggleShortcut(), this.isMac);
    const tooltipLabel = t(this.getResolvedUiLocale(), "host.toolbarTooltip", {
      shortcut: shortcutLabel,
    });
    const button = this.doc.createElementNS(XHTML_NS, "div") as HTMLDivElement;
    button.id = `prism-${kind}-sidenav-btn`;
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
    paneHost.id = `prism-${kind}-pane-host`;
    paneHost.className = "prism-pane-host";
    paneHost.setAttribute("data-active", "false");

    if (insertHostBefore && insertHostBefore.parentElement === paneContainer) {
      paneContainer.insertBefore(paneHost, insertHostBefore);
    } else {
      paneContainer.appendChild(paneHost);
    }

    const slot: PanelSlot = {
      kind,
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

    button.addEventListener("click", onButtonClick);
    button.addEventListener("keydown", onButtonKeyDown);
    sidenav.addEventListener("click", onSidenavCaptureClick, true);
    paneHost.addEventListener("dragenter", onPaneHostDragStop, false);
    paneHost.addEventListener("dragover", onPaneHostDragStop, false);
    paneHost.addEventListener("drop", onPaneHostDragStop, false);

    slot.disposers.push(
      () => button.removeEventListener("click", onButtonClick),
      () => button.removeEventListener("keydown", onButtonKeyDown),
      () => sidenav.removeEventListener("click", onSidenavCaptureClick, true),
      () => paneHost.removeEventListener("dragenter", onPaneHostDragStop, false),
      () => paneHost.removeEventListener("dragover", onPaneHostDragStop, false),
      () => paneHost.removeEventListener("drop", onPaneHostDragStop, false),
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
    const selectedType = this.win.Zotero_Tabs?.selectedType;
    if (selectedType === "library") {
      return this.slots.get("library") ?? this.slots.get("reader");
    }
    return this.slots.get("reader") ?? this.slots.get("library");
  }

  private isSlotPaneCollapsed(slot: PanelSlot): boolean {
    if (slot.kind === "reader") {
      if (this.win.ZoteroContextPane) {
        return Boolean(this.win.ZoteroContextPane.collapsed);
      }
      const box = this.doc.getElementById("zotero-context-pane");
      return box?.getAttribute("collapsed") === "true";
    }
    const itemPane = slot.paneContainer as CollapsibleElement;
    if (typeof itemPane.collapsed === "boolean") {
      return itemPane.collapsed;
    }
    return itemPane.getAttribute("collapsed") === "true";
  }

  private setSlotPaneCollapsed(slot: PanelSlot, collapsed: boolean): void {
    if (slot.kind === "reader") {
      if (this.win.ZoteroContextPane) {
        this.win.ZoteroContextPane.collapsed = collapsed;
        return;
      }
      const box = this.doc.getElementById("zotero-context-pane");
      box?.setAttribute("collapsed", collapsed ? "true" : "false");
      return;
    }
    const itemPane = slot.paneContainer as CollapsibleElement;
    if (typeof itemPane.collapsed === "boolean") {
      itemPane.collapsed = collapsed;
      return;
    }
    itemPane.setAttribute("collapsed", collapsed ? "true" : "false");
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
      this.postToSlot(slot, { channel: BRIDGE_CHANNEL, type: "host:focusInput" });
      this.flushPendingAttachments(slot);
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

  private ensureSlotIframeLoaded(slot: PanelSlot): void {
    if (slot.iframe) {
      return;
    }
    const iframe = this.doc.createElementNS(XHTML_NS, "iframe") as HTMLIFrameElement;
    iframe.id = `prism-${slot.kind}-sidebar-frame`;
    iframe.className = "prism-sidebar-frame";
    iframe.setAttribute(
      "src",
      `chrome://${PLUGIN_REF}/content/sidebar.html?slot=${slot.kind}&token=${encodeURIComponent(this.bridgeToken)}`,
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

  private resolveMessageTarget(
    source: MessageEventSource | null,
    sourceKind?: UiSourceKind,
  ): { slot?: PanelSlot; replyWin: Window | null } {
    if (sourceKind === "reader" || sourceKind === "library") {
      const slot = this.slots.get(sourceKind);
      const replyWin = slot?.iframe?.contentWindow ?? (source as Window | null) ?? null;
      return { slot, replyWin };
    }
    if (sourceKind === "settings") {
      const replyWin = this.getSettingsWindow() ?? ((source as Window | null) ?? null);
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
    }

    const fallbackSlot = this.getCurrentSlot();
    return {
      slot: fallbackSlot,
      replyWin: fallbackSlot?.iframe?.contentWindow ?? (source as Window | null) ?? null,
    };
  }

  private bindKeyboardShortcut(): void {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isToggleSidebarShortcut(event, this.isMac, this.getToggleShortcut())) {
        event.preventDefault();
        event.stopPropagation();
        this.toggle();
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
          '[data-id="zotero-pane"], #tab-zotero-pane, .tab-library, .tab[type="library"]',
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
      const readerSlot = this.slots.get("reader");
      const isPrismReaderOpen = Boolean(
        readerSlot?.active && !this.isSlotPaneCollapsed(readerSlot),
      );
      const targetTabId = String(id ?? "");
      const targetTabType = tabs._tabs?.find((t) => t.id === targetTabId)?.type;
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
          } else if (replyWin === this.settingsWin && !replyWin.closed) {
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
          });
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
          this.broadcastProviders();
          break;
        }
        case "ui:setStarterPrompts": {
          const sanitized = sanitizeStarterPrompts(data.starterPrompts);
          setPref("starterPrompts", JSON.stringify(sanitized));
          this.broadcastProviders();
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
        case "ui:checkForUpdates": {
          const currentVersion = Zotero.Prism?.data.info?.version ?? "1.0.0";
          void updateCheckerHost.checkNow({
            currentVersion,
            fetchImpl: this.getNonStreamingFetch(),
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
        case "ui:approveProposal": {
          void (async () => {
            try {
              const updated = await libraryMutationManager.commitProposal(data.proposalId, {
                selectedItemIds: data.selectedItemIds,
                selectedOccurrenceIndex: data.selectedOccurrenceIndex,
                fallbackProposal: data.proposal,
                onProgress: (progressProposal) => {
                  this.broadcastStreamMessage(replyWin, {
                    channel: BRIDGE_CHANNEL,
                    type: "host:proposalUpdated",
                    proposal: progressProposal,
                  });
                },
              });
              if (updated) {
                this.broadcastStreamMessage(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:proposalUpdated",
                  proposal: updated,
                });
              } else if (data.proposal) {
                this.broadcastStreamMessage(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:proposalUpdated",
                  proposal: {
                    ...data.proposal,
                    status: "pending",
                    applyingProgress: undefined,
                    error: "Proposal is no longer available in this session.",
                    updatedAt: Date.now(),
                  },
                });
              }
            } catch (err) {
              logger.error(err, `Unexpected error approving proposal ${data.proposalId}`);
              if (data.proposal) {
                this.broadcastStreamMessage(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:proposalUpdated",
                  proposal: {
                    ...data.proposal,
                    status: "pending",
                    applyingProgress: undefined,
                    error: err instanceof Error ? err.message : String(err),
                    updatedAt: Date.now(),
                  },
                });
              }
            }
          })();
          break;
        }
        case "ui:rejectProposal": {
          const updated = libraryMutationManager.rejectProposal(data.proposalId, data.proposal);
          if (updated) {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:proposalUpdated",
              proposal: updated,
            });
          }
          break;
        }
        case "ui:undoProposal": {
          void (async () => {
            const updated = await libraryMutationManager.undoProposal(
              data.proposalId,
              data.proposal,
            );
            if (updated) {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:proposalUpdated",
                proposal: updated,
              });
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
              const { results, collections, tags } =
                await annotationManager.searchLibraryAnnotations(data.query);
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
          void semanticIndexManager.indexLibraryTier1(Boolean(data.force));
          break;
        }
        case "ui:indexCurrentPaperTier2": {
          const ctx = detectReadingContext(this.win);
          const targetKey = data.itemKey ?? ctx.itemKey;
          if (targetKey) {
            void semanticIndexManager.indexItemTier2(this.win, targetKey);
          } else {
            this.broadcastSemanticIndexStatus();
          }
          break;
        }
        case "ui:indexCollectionTier2": {
          if (data.collectionKey) {
            void semanticIndexManager.indexCollectionTier2(this.win, data.collectionKey);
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
        case "ui:saveWebSearchConfig": {
          void (async () => {
            await saveWebSearchConfig(data.input);
            await this.broadcastEcosystemState();
          })();
          break;
        }
        case "ui:saveSkill": {
          void (async () => {
            await skillsManager.saveSkill(data.skill);
            await this.broadcastEcosystemState();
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
        case "ui:runExtraction": {
          void extractionManager.runBatchExtraction(
            this.win,
            {
              sourceKind: data.targetKind,
              sourceKey: data.sourceKey,
              sourceLabel: data.sourceLabel,
              columns: data.columns,
              providerId: data.providerId,
            },
            this.getProviderRuntime(),
            (table) => {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:extractionUpdated",
                table,
              });
            },
            (blocked) => {
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:privacyBlocked",
                blocked,
              });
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
        case "ui:saveChatStore": {
          const ctx = detectReadingContext(this.win);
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
            },
            ctx.libraryID,
          );
          break;
        }
        case "ui:deleteChatHistory": {
          void (async () => {
            const ctx = detectReadingContext(this.win);
            const { purgedItem } = await chatStoreManager.deleteSessionAndSync(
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
            );
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:saveImageNoteResult",
              ok: true,
              message: purgedItem
                ? "Chat history deleted and corresponding Zotero JSON item removed."
                : "Chat session deleted.",
            });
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
        case "ui:jumpToCitation": {
          void this.jumpToCitation(data.citation);
          break;
        }
        case "ui:openUrl": {
          if (/^https?:\/\//i.test(data.url)) {
            try {
              Zotero.launchURL(data.url);
            } catch (err) {
              logger.error(err, "Failed to open external URL");
            }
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
      await providerStore.saveProfile(input, Boolean(setActive));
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

      if (result.ok && result.models.length > 0) {
        this.modelsByProvider.set(profile.id, result.models);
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
          .slice(0, 32);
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
          compact[id] = models.slice(0, 24);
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
      const results = await searchLibraryMentions(query, ctx.libraryID);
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
  ): Promise<{ staticText: string; dynamicText: string }> {
    const context = detectReadingContext(this.win);
    // Split system prompt into an invariant static prefix (cached across turns on Claude/OpenAI/Gemini)
    // and volatile per-turn context (page number, quotes, mentions, active slash skills, dynamic evidence).
    const staticLines: string[] = [
      "You are Prism, a helpful, agentic AI research assistant embedded in the user's local Zotero desktop app.",
      "Each chat session is bound to the user's active paper for history & sync, AND in every chat you have full agent capabilities across the active paper, its collections, the entire Zotero library, and external literature/web discovery.",
      "Local Document Access & Verbatim Quoting: All PDFs, passages, and notes shown in context or returned by `read_paper_pages` are read directly from files the user already owns and has open locally in their personal Zotero library (often including the user's own manuscripts or study materials). When the user asks you to repeat, quote, copy, translate, proofread, or extract a sentence, paragraph, table, or equation from their locally opened paper, directly and faithfully reproduce the requested text from the extracted page text (call `read_paper_pages` first if the target paragraph is not in the initial excerpt) rather than refusing or unnecessarily paraphrasing.",
      "Format all responses in clean Markdown (using LaTeX `$...$` / `$$...$$` for mathematical expressions when helpful).",
      "Ground factual claims about the paper in its actual text, and if a section isn't yet in context, call `read_paper_pages` to read the full page before answering.",
      "For questions about the user's own library, collections, or notes, use hybrid multi-step retrieval freely from any chat: combine `search_library_metadata` (structured filters: title, author, year, venue, DOI, tag, collection), `semantic_search_library` (local Tier 1/Tier 2 vector + lexical search), `search_library_fulltext` (Zotero's built-in PDF full-text index), and `read_paper_pages` to inspect exact pages before citing.",
      "When the user asks you to highlight or annotate passages in a PDF, verify the exact verbatim sentences with `read_paper_pages` if needed and call `propose_pdf_annotations` with Zotero colors (yellow, blue, red, green, purple, orange, magenta, gray). Never claim annotations are already saved until the user clicks Approve in the inline Approval Card.",
      "You can also organize collections and the entire library (`update_metadata`, `manage_tags`, `assign_collections`, `create_note`, `edit_note`): only inspect tags/metadata issues (`list_library_taxonomy`, `inspect_library_metadata_issues`, `get_paper_notes`, `read_note_content`) when actually organizing or editing them—existing collections are already listed below—and emit a Preview-First proposal via the mutating tool. Never claim changes are already committed until the user clicks Approve.",
      "External Literature Discovery & Proactive Collection Filing: When the user explicitly asks to search the Internet, web, online, arXiv, or external sources, go DIRECTLY to your built-in Web Search tool (or `web_search` / `fetch_web_url` if needed) FIRST—do NOT search the local Zotero library or call `list_library_taxonomy` / `search_library_*` / `semantic_search_library` first (active paper metadata and collections are already provided below, and `propose_import_paper` automatically checks for duplicates). Whenever web discovery or the research context reveals important relevant papers not yet in the user's library, verify real bibliographic details from web search results (never fabricate papers or DOIs), ALWAYS classify each paper into appropriate collection(s) based on its actual content (research topic, methodology, and domain): first match the best existing collection(s) or subcollections from the hierarchical list below (a paper bridging two topics can be assigned to multiple collections via `collections`), and ONLY propose a new reusable collection name (optionally nested as `'Existing Parent / New Subcategory'`) when no existing collection genuinely fits—never invent overly narrow one-off collection names when an existing category fits. Also ALWAYS include `openAccessPdfUrl` whenever a direct full-text research paper PDF link (e.g. arXiv `/pdf/...`, OpenReview `/pdf?id=...`, ACL/CVF/PMLR/publisher OA paper PDF — NEVER presentation slides, posters, or talk decks) is found so Prism verifies, downloads, and attaches the actual paper PDF upon user approval.",
    ];
    const dynamicLines: string[] = [];

    if (activeNativeServerTools && activeNativeServerTools.length > 0) {
      const labels = activeNativeServerTools.map((k) => NATIVE_SERVER_TOOL_LABELS[k]).join(", ");
      staticLines.push(
        `Your provider's built-in tools (${labels}) are enabled alongside Zotero tools—use built-in Web Search directly when the user asks to search the Internet or web (and \`search_academic_papers\` when you want structured OpenAlex/arXiv/Crossref/Semantic Scholar/PubMed metadata & open-access PDF links), and use Zotero tools when reading or organizing the user's own papers and library.`,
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

    // Build full hierarchical collection tree once so both active paper metadata and library taxonomy show accurate paths
    let collectionTree: ReturnType<typeof buildCollectionPaths> = [];
    try {
      const targetLibId = context.libraryID ?? Zotero.Libraries.userLibraryID;
      const rawCols = Zotero.Collections.getByLibrary(targetLibId, true) ?? [];
      collectionTree = buildCollectionPaths(
        rawCols
          .filter((c) => c && !c.deleted)
          .map((c) => {
            const parentCol = c.parentID ? Zotero.Collections.get(c.parentID) : false;
            const childCount = (c.getChildItems?.(false) ?? []).filter(
              (it) => it && !it.deleted && it.isRegularItem?.(),
            ).length;
            return {
              id: c.id,
              key: c.key,
              name: c.name,
              parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
              itemCount: childCount,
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

    if (request.includeActivePaper && context.title) {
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

    // Inject full hierarchical Zotero collections (paths + item counts) so the agent can accurately
    // classify & file newly imported papers into existing categories or nested subcategories.
    if (collectionTree.length > 0) {
      staticLines.push(
        "",
        "## User's Zotero Collections (hierarchical paths — prefer matching existing collections based on each paper's content)",
        ...collectionTree.slice(0, 80).map((c) => {
          const countLabel =
            typeof c.itemCount === "number" ? `, ${c.itemCount} paper${c.itemCount === 1 ? "" : "s"}` : "";
          return `- ${c.path} [collectionKey: ${c.key}${countLabel}]`;
        }),
      );
    }

    // Enabled research skills catalog stays in the static prefix; explicitly invoked turn skills go in dynamic context
    const allSkills = await skillsManager.listSkills();
    const enabledSkills = allSkills.filter((s) => s.enabled);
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
    if (request.attachedQuotes.length > 0) {
      dynamicLines.push("", "## Highlighted Passages Attached by User");
      request.attachedQuotes.forEach((quote, idx) => {
        const pageTag = quote.pageNumber ? ` (p. ${quote.pageNumber})` : "";
        dynamicLines.push(`[Excerpt ${idx + 1}${pageTag}]: "${quote.text}"`);
      });
    }

    if (externalFileSections && externalFileSections.length > 0) {
      dynamicLines.push("", "## External Files Attached by User", ...externalFileSections);
    }

    const mentionBlock = await hydrateMentionsForSystemPrompt(
      request.attachedMentions,
      context.libraryID,
    );
    if (mentionBlock) {
      dynamicLines.push(mentionBlock);
    }

    const lastUserMessage = [...request.messages].reverse().find((m) => m.role === "user");
    const lastUserText = (lastUserMessage?.parts ?? [])
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ");

    const explicit = extractExplicitSlashInvocations(lastUserText, enabledSkills, []);
    const activeSkillIdSet = new Set<string>([
      ...(request.activeSkillIds ?? []),
      ...explicit.matchedSkillIds,
    ]);

    if (activeSkillIdSet.size > 0) {
      dynamicLines.push("", "## Active Research Skills Invoked by User");
      for (const skill of enabledSkills) {
        if (!activeSkillIdSet.has(skill.id)) continue;
        dynamicLines.push(`### Skill: ${skill.name} (${skill.trigger})`);
        if (skill.disableTools) {
          dynamicLines.push("Tools: disabled (answer directly without invoking any tools)");
        } else if (skill.allowedTools && skill.allowedTools.length > 0) {
          dynamicLines.push(`Recommended tools: ${skill.allowedTools.join(", ")}`);
        }
        dynamicLines.push(skill.instructions);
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
        hasNativeWebSearch
          ? "The user explicitly asked to search the Internet / external literature. Start IMMEDIATELY with your built-in Web Search tool (or `search_academic_papers` / `fetch_web_url`). Do NOT call local Zotero library search or taxonomy tools (`list_library_taxonomy`, `search_library_papers`, `search_library_metadata`, `semantic_search_library`, `search_library_fulltext`) before searching online—the active paper's metadata and the user's collections are already provided above, and `propose_import_paper` automatically skips duplicates already in the library."
          : "The user explicitly asked to search the Internet / external literature. Start IMMEDIATELY with `search_academic_papers` (for research papers, DOIs & OA PDFs) or `web_search` (for general web / Wikipedia / mixed queries) and `fetch_web_url` if needed. Do NOT call local Zotero library search or taxonomy tools before searching online—the active paper's metadata and collections are already provided above, and `propose_import_paper` automatically skips duplicates.",
      );
    }

    if (evidenceContext && evidenceContext.sources.length > 0) {
      dynamicLines.push(
        buildCitationGroundingPrompt(evidenceContext.sources, {
          crossPaper: evidenceContext.crossPaper,
          scopeLabel: evidenceContext.scopeLabel,
        }),
      );
    }

    return {
      staticText: staticLines.join("\n").trim(),
      dynamicText: dynamicLines.join("\n").trim(),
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
    const summaries = providerStore.listSummaries();
    const routing = providerStore.getTaskRouting();
    let profile = providerStore.getProfile(request.providerId);

    // If this turn contains image inputs, honor any user-configured Vision / Multimodal routing profile,
    // or fall back to a vision-capable profile when the active chat model lacks vision (FR-1.3).
    if (profile && messagesContainImages(request.messages)) {
      const activeSummary = summaries.find((s) => s.id === profile?.id);
      const explicitVisionAssigned = Boolean(routing.vision);
      if (explicitVisionAssigned || (activeSummary && !activeSummary.capabilities.supportsVision)) {
        const visionResolved = resolveProviderForTask(
          "vision",
          summaries,
          profile.id,
          routing,
        );
        if (visionResolved.profile && visionResolved.profile.capabilities.supportsVision) {
          profile = providerStore.getProfile(visionResolved.profile.id) ?? profile;
        }
      }
    }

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

    const activeContext = detectReadingContext(this.win);

    // FR-14.2 & NFR-8: Enforce Local-Only Privacy Guardrail BEFORE any PDF upload or network call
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
      libraryID: activeContext.libraryID,
    });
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

    const lastUserMsg = [...request.messages].reverse().find((m) => m.role === "user");
    const userQueryText = (lastUserMsg?.parts ?? [])
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ")
      .trim();

    const runtime = this.getProviderRuntime();

    // 1. Native raw PDF upload path: when the provider/model inherently supports file/PDF upload
    //    (Claude Files API / inline document, OpenAI Responses Files API / input_file, Gemini Files API / inlineData),
    //    send the untouched raw PDF directly without pre-processing it into text!
    const pdfUploadStrategy = caps.supportsNativePdf ? (caps.pdfUploadStrategy ?? "none") : "none";
    let rawPdfData: RawPdfAttachmentData | null = null;
    let preparedNativePdf: PreparedProviderPdf | null = null;
    let nativePdfCacheKey: string | null = null;
    let nativePdfPaper: DefaultActivePaperAnchor | undefined;

    if (
      request.scope === "paper" &&
      request.includeActivePaper &&
      activeContext.itemKey &&
      pdfUploadStrategy !== "none"
    ) {
      rawPdfData = await readPdfAttachmentBytes(activeContext.itemKey, activeContext.libraryID);
      if (rawPdfData) {
        const uploaded = await prepareProviderPdfDocument({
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
        });
        if (uploaded) {
          preparedNativePdf = uploaded.prepared;
          nativePdfCacheKey = uploaded.cacheKey;
          nativePdfPaper = {
            itemKey: rawPdfData.paper.key,
            attachmentKey: rawPdfData.attachment.key,
            paperTitle: rawPdfData.title,
            authorYear:
              activeContext.authorsSummary && activeContext.year
                ? `${activeContext.authorsSummary} ${activeContext.year}`
                : (activeContext.authorsSummary ?? undefined),
          };
          logger.debug(
            `Attached raw PDF natively via ${preparedNativePdf.method} (${rawPdfData.filename}, ${Math.round(rawPdfData.bytes.byteLength / 1024)} KB) — skipped local text pre-processing.`,
          );
        }
      }
    }

    // Enforce effective context budget (defaults to model's full supported context window)
    const configuredMaxTokens = Math.max(
      4_000,
      resolveEffectiveContextTokens(profile.maxContextTokens, caps.contextWindow),
    );

    // Prepare any external files dragged/uploaded by the user from their PC:
    // - External PDFs -> native Files API upload on Claude/OpenAI/Gemini (no pre-processing),
    //   or `@opendocsg/pdf2md` Markdown conversion on other models
    // - External text/code/data files -> structured text sections in prompt context
    const externalNativePdfs: PreparedProviderPdf[] = [];
    const externalFilePromptSections: string[] = [];
    const externalCharBudget = Math.min(200_000, Math.max(24_000, configuredMaxTokens * 2));
    let usedExternalChars = 0;

    for (const extFile of request.attachedFiles ?? []) {
      if (extFile.kind === "pdf" && extFile.dataBase64) {
        try {
          const pdfBytes = decodeBase64ToUint8Array(extFile.dataBase64);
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
            });
            if (uploaded) {
              externalNativePdfs.push(uploaded.prepared);
              continue;
            }
          }
          // Non-native PDF provider (or native upload fallback): convert with `@opendocsg/pdf2md`
          const converted = await convertPdfBytesToMarkdownPages(pdfBytes);
          const mdText = converted.pages.length
            ? converted.pages
                .map((p) => `#### Page ${p.pageNumber}\n${p.text}`)
                .join("\n\n")
            : converted.fullMarkdown.trim();
          if (mdText && usedExternalChars < externalCharBudget) {
            const remaining = externalCharBudget - usedExternalChars;
            const clipped =
              mdText.length > remaining
                ? `${mdText.slice(0, remaining)}\n...[truncated due to context budget]`
                : mdText;
            usedExternalChars += clipped.length;
            externalFilePromptSections.push(
              `### External PDF: ${extFile.name} (${converted.totalPages || converted.pages.length || "?"} pages)\n${clipped}`,
            );
          }
        } catch (err) {
          logger.error(err, `Failed preparing external PDF "${extFile.name}"`);
        }
      } else if (extFile.kind === "text" && typeof extFile.textContent === "string") {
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
      }
    }

    let evidenceBundle = await buildTurnEvidenceCatalog(this.win, {
      scope: request.scope,
      includeActivePaper: request.includeActivePaper,
      skipActivePaperPreprocess: Boolean(preparedNativePdf),
      maxContextTokens: configuredMaxTokens,
      context: activeContext,
      attachedQuotes: request.attachedQuotes,
      attachedMentions: request.attachedMentions,
      userQuery: userQueryText,
    });
    const evidenceCatalog: EvidenceSource[] = [...evidenceBundle.sources];

    const enableNativeTools = this.getEnableProviderNativeTools();
    const enablePromptCaching = this.getEnablePromptCaching();
    const activeNativeTools =
      enableNativeTools && profile.category !== "other" && caps.supportsTools
        ? (caps.nativeServerTools ?? [])
        : [];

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
    );
    let systemMessage: LlmChatMessage = this.buildSystemMessageFromSegments(systemSegments);

    const estimateMsgTokens = (m: LlmChatMessage): number =>
      m.parts.reduce((acc, p) => {
        if (p.type === "text") return acc + estimateTokens(p.text);
        if (p.type === "image") return acc + 850;
        if (p.type === "pdf_document") return acc + (activeContext.estimatedPaperTokens || 8000);
        return acc + 250;
      }, 12);

    const systemTokens = estimateMsgTokens(systemMessage);
    const trimmedHistory = [...request.messages];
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

    let activeHistory = attachExternalPdfsToLastUserTurn(
      attachPdfToHistory(trimmedHistory, preparedNativePdf),
      externalNativePdfs,
    );

    // Hide any trailing `<!--prism-citations ... -->` manifest while streaming live tokens
    let rawStreamText = "";
    let emittedVisibleLength = 0;

    const expectsReasoning = Boolean(
      effectiveReasoningEffort && effectiveReasoningEffort !== "off",
    );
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
            text: "",
            reasoning: "",
            isReasoningActive: expectsReasoning,
            accumulatedReasoningMs: 0,
            activeReasoningSegmentStartAt: expectsReasoning ? Date.now() : null,
            toolActivities: [],
            proposals: [],
            ephemeralImages: [],
            ephemeralAudios: [],
          }
        : null;
    if (streamRun) {
      this.activeStreams.set(request.requestId, streamRun);
    }

    const markStreamReasoningStart = () => {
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
      logger.debug(
        `Chat request started: provider="${profile.name}", model="${profile.model}", reasoningEffort="${effectiveReasoningEffort ?? "default"}", nativeTools=${activeNativeTools.join(",") || "none"}, nativePdf=${preparedNativePdf?.method ?? "none"}, evidenceSources=${evidenceCatalog.length}, crossPaper=${evidenceBundle.crossPaper}`,
      );
      const enabledSkillsForTurn = (await skillsManager.listSkills()).filter((s) => s.enabled);
      const lastTurnUserText = (
        [...request.messages].reverse().find((m) => m.role === "user")?.parts ?? []
      )
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join(" ");
      const turnActiveSkillIds = new Set<string>([
        ...(request.activeSkillIds ?? []),
        ...extractExplicitSlashInvocations(lastTurnUserText, enabledSkillsForTurn, [])
          .matchedSkillIds,
      ]);
      const turnActiveSkills = enabledSkillsForTurn.filter((s) => turnActiveSkillIds.has(s.id));
      const suppressToolsForSkills =
        turnActiveSkills.length > 0 && turnActiveSkills.every((s) => s.disableTools === true);

      const mcpToolsSorted = [...mcpClientManager.getEnabledToolDefinitions()].sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      const effectiveNativeForTurn = suppressToolsForSkills ? false : enableNativeTools;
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
      const availableTools = [...filteredBuiltinTools, ...mcpToolsSorted];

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

      const runTurn = () =>
        runChatWithTools({
          profile,
          apiKey,
          messages: [systemMessage, ...activeHistory],
          reasoningEffort: effectiveReasoningEffort,
          tools: allowToolsForTurn ? availableTools : undefined,
          enableNativeTools: effectiveNativeForTurn,
          enablePromptCaching,
          promptCacheKey,
          geminiCachedContent: geminiExplicitCache?.cachedContentName,
          onGeminiCacheInvalidated: () => {
            if (geminiExplicitCache) {
              evictGeminiExplicitCache(geminiExplicitCache.cacheKey);
              geminiExplicitCache = null;
            }
          },
          executeTool: allowToolsForTurn
            ? (call) =>
                executeBuiltinZoteroTool(this.win, call, {
                  pinnedContext: activeContext,
                  providerBaseUrl: profile.baseUrl,
                  onEvidenceDiscovered: (discovered) => {
                    for (const src of discovered) {
                      evidenceCatalog.push({
                        ...src,
                        sourceId: `S${evidenceCatalog.length + 1}`,
                      });
                    }
                  },
                  onProposalCreated: (proposal) => {
                    if (streamRun) {
                      streamRun.proposals = upsertProposalList(streamRun.proposals, proposal);
                    }
                    this.broadcastStreamMessage(replyWin, {
                      channel: BRIDGE_CHANNEL,
                      type: "host:streamDelta",
                      requestId: request.requestId,
                      proposal,
                    });
                  },
                })
            : undefined,
          maxSteps: this.getMaxToolSteps(),
          signal: controller.signal,
          runtime,
          callbacks: {
            onReasoningStart: () => {
              markStreamReasoningStart();
              this.broadcastStreamMessage(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:streamDelta",
                requestId: request.requestId,
                reasoningStarted: true,
              });
            },
            onReasoningEnd: () => {
              markStreamReasoningEnd();
              this.broadcastStreamMessage(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:streamDelta",
                requestId: request.requestId,
                reasoningEnded: true,
              });
            },
            onReasoningDelta: (reasoningDelta) => {
              markStreamReasoningStart();
              if (streamRun) {
                streamRun.reasoning += reasoningDelta;
              }
              this.broadcastStreamMessage(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:streamDelta",
                requestId: request.requestId,
                reasoningDelta,
              });
            },
            onTextDelta: (textDelta) => {
              markStreamReasoningEnd();
              rawStreamText += textDelta;
              const visibleSoFar = stripStreamingCitationsBlock(rawStreamText);
              if (visibleSoFar.length > emittedVisibleLength) {
                const safeDelta = visibleSoFar.slice(emittedVisibleLength);
                emittedVisibleLength = visibleSoFar.length;
                if (streamRun) {
                  streamRun.text += safeDelta;
                }
                this.broadcastStreamMessage(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:streamDelta",
                  requestId: request.requestId,
                  textDelta: safeDelta,
                });
              }
            },
            onImageOutput: (image) => {
              if (streamRun) {
                streamRun.ephemeralImages.push(image);
              }
              this.broadcastStreamMessage(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:streamDelta",
                requestId: request.requestId,
                image,
              });
            },
            onAudioOutput: (audio) => {
              if (streamRun) {
                streamRun.ephemeralAudios.push(audio);
              }
              this.broadcastStreamMessage(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:streamDelta",
                requestId: request.requestId,
                audio,
              });
            },
            onServerToolActivity: (toolActivity) => {
              if (toolActivity.status === "running") {
                markStreamReasoningEnd();
              }
              if (streamRun) {
                streamRun.toolActivities = upsertToolActivity(streamRun.toolActivities, toolActivity);
              }
              this.broadcastStreamMessage(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:streamDelta",
                requestId: request.requestId,
                toolActivity,
              });
            },
            onToolStart: (call) => {
              markStreamReasoningEnd();
              const act = {
                id: call.id,
                name: call.name,
                status: "running" as const,
              };
              if (streamRun) {
                streamRun.toolActivities = upsertToolActivity(streamRun.toolActivities, act);
              }
              this.broadcastStreamMessage(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:streamDelta",
                requestId: request.requestId,
                toolActivity: act,
              });
            },
            onToolDone: (call, toolResult) => {
              const act = {
                id: call.id,
                name: call.name,
                status: (toolResult.isError ? "error" : "done") as "error" | "done",
              };
              if (streamRun) {
                streamRun.toolActivities = upsertToolActivity(streamRun.toolActivities, act);
              }
              this.broadcastStreamMessage(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:streamDelta",
                requestId: request.requestId,
                toolActivity: act,
              });
            },
            onToolFallback: (reason) => {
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
              this.broadcastStreamMessage(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:streamDelta",
                requestId: request.requestId,
                toolActivity: act,
              });
            },
          },
        });

      let result;
      try {
        result = await runTurn();
      } catch (firstErr) {
        const canRecoverNativePdf =
          Boolean(preparedNativePdf) &&
          emittedVisibleLength === 0 &&
          firstErr instanceof ProviderRequestError &&
          !controller.signal.aborted;

        if (canRecoverNativePdf) {
          const errMsg = firstErr.message;
          const isStaleFileError =
            Boolean(preparedNativePdf?.fileId || preparedNativePdf?.fileUri) &&
            (firstErr.code === "not_found" ||
              /file[_ -]?id|file.*not found|expired|permission_denied|no such file/i.test(errMsg));

          if (isStaleFileError && rawPdfData && nativePdfCacheKey) {
            // Cached provider file expired or was deleted: evict, re-upload once, and retry cleanly
            logger.debug(`Cached provider PDF expired (${errMsg}); re-uploading once.`);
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
              forceReupload: true,
            });
            if (reuploaded) {
              preparedNativePdf = reuploaded.prepared;
              activeHistory = attachExternalPdfsToLastUserTurn(
                attachPdfToHistory(trimmedHistory, preparedNativePdf),
                externalNativePdfs,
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
            // Provider/proxy rejected native raw PDF input: seamlessly fall back to `@opendocsg/pdf2md`
            logger.debug(
              `Native raw PDF rejected by ${profile.name} (${errMsg}); falling back to @opendocsg/pdf2md Markdown processor.`,
            );
            if (nativePdfCacheKey) {
              evictUploadedFileCache(nativePdfCacheKey);
            }
            preparedNativePdf = null;
            nativePdfPaper = undefined;
            activeHistory = trimmedHistory;
            // Also convert any external dropped PDFs via `@opendocsg/pdf2md` if they were attached natively
            if (externalNativePdfs.length > 0) {
              for (const extFile of request.attachedFiles ?? []) {
                if (extFile.kind !== "pdf" || !extFile.dataBase64) continue;
                try {
                  const converted = await convertPdfBytesToMarkdownPages(
                    decodeBase64ToUint8Array(extFile.dataBase64),
                  );
                  const mdText = converted.pages.length
                    ? converted.pages.map((p) => `#### Page ${p.pageNumber}\n${p.text}`).join("\n\n")
                    : converted.fullMarkdown.trim();
                  if (mdText && usedExternalChars < externalCharBudget) {
                    const remaining = externalCharBudget - usedExternalChars;
                    const clipped =
                      mdText.length > remaining
                        ? `${mdText.slice(0, remaining)}\n...[truncated due to context budget]`
                        : mdText;
                    usedExternalChars += clipped.length;
                    externalFilePromptSections.push(
                      `### External PDF: ${extFile.name} (${converted.totalPages || converted.pages.length || "?"} pages)\n${clipped}`,
                    );
                  }
                } catch {
                  // Ignore fallback conversion failure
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
            );
            systemMessage = this.buildSystemMessageFromSegments(systemSegments);
            result = await runTurn();
          } else {
            throw firstErr;
          }
        } else {
          throw firstErr;
        }
      }

      const { cleanMarkdown, citations } = extractStructuredCitations(
        result.text,
        evidenceCatalog,
        {
          crossPaper: evidenceBundle.crossPaper,
          defaultActivePaper:
            nativePdfPaper ??
            (activeContext.itemKey
              ? {
                  itemKey: activeContext.itemKey,
                  attachmentKey: activeContext.attachmentKey ?? undefined,
                  paperTitle: activeContext.title ?? undefined,
                }
              : undefined),
        },
      );

      let finalMarkdown = cleanMarkdown;
      if (result.webSources && result.webSources.length > 0) {
        const dedupedSources = deduplicateWebSources(result.webSources);
        const citedSources = dedupedSources.filter((src) => src.cited);
        const preferredSources = citedSources.length > 0 ? citedSources : dedupedSources;
        const linkedCanonicalUrls = new Set(
          extractHttpUrlsFromText(finalMarkdown).map((url) => canonicalizeWebSourceUrl(url)),
        );
        const unlinkedSources = preferredSources
          .filter(
            (src) =>
              !finalMarkdown.includes(src.url) &&
              !linkedCanonicalUrls.has(canonicalizeWebSourceUrl(src.url)),
          )
          .slice(0, 8);
        if (unlinkedSources.length > 0) {
          const linksLine = unlinkedSources
            .map((src) => {
              const safeTitle = src.title.replace(/[[\]()]/g, "").trim() || src.url;
              return `[${safeTitle}](${src.url})`;
            })
            .join(" · ");
          finalMarkdown = finalMarkdown.trim()
            ? `${finalMarkdown.trimEnd()}\n\n---\n**Sources:** ${linksLine}`
            : `**Sources:** ${linksLine}`;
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

      logger.debug(
        `Chat request finished: model="${profile.model}", effort="${request.reasoningEffort ?? "default"}", outputTokens=${result.usage?.outputTokens ?? 0}, citations=${citations.length}, webSources=${result.webSources?.length ?? 0}`,
      );
      this.broadcastStreamMessage(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:streamDone",
        requestId: request.requestId,
        usage: result.usage,
        reasoningDurationMs: result.reasoningDurationMs,
        model: profile.model,
        aborted: result.aborted,
        finalText: finalMarkdown,
        citations: citations.length > 0 ? citations : undefined,
      });

      if (streamRun) {
        this.queueBackgroundStreamSave(streamRun.storeKey, async () => {
          const storageMode = this.getStorageMode();
          const loaded = await chatStoreManager.loadStore(
            streamRun.storeKey,
            streamRun.scope,
            storageMode,
            streamRun.libraryID,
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
            chatStoreManager.scheduleSave(
              updated,
              storageMode,
              [],
              false,
              undefined,
              streamRun.libraryID,
            );
          }
        });
      }
    } catch (err) {
      markStreamReasoningEnd();
      this.activeStreams.delete(request.requestId);

      logger.error(err, `Chat stream failed for provider ${profile.name}`);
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

      if (streamRun) {
        this.queueBackgroundStreamSave(streamRun.storeKey, async () => {
          const storageMode = this.getStorageMode();
          const loaded = await chatStoreManager.loadStore(
            streamRun.storeKey,
            streamRun.scope,
            storageMode,
            streamRun.libraryID,
          );
          const updated = applyFailedStreamToStore(loaded.store, streamRun, {
            error: message,
            code,
            action,
          });
          if (updated) {
            chatStoreManager.scheduleSave(
              updated,
              storageMode,
              [],
              false,
              undefined,
              streamRun.libraryID,
            );
          }
        });
      }
    } finally {
      this.activeRequests.delete(request.requestId);
      this.activeStreams.delete(request.requestId);
    }
  }

  private async handleCompactContext(
    replyWin: Window,
    request: CompactContextRequest,
  ): Promise<void> {
    // Prioritize active chat provider when it supports native API compaction (OpenAI / Claude);
    // otherwise prefer the configured Fast / Cheap routed model (FR-1.3 & auto-compact spec).
    const activeProfile = providerStore.getProfile(request.providerId);
    const supportsNativeCompaction =
      activeProfile?.category === "openai" || activeProfile?.category === "claude";
    const summaries = providerStore.listSummaries();
    const fastResolved = resolveProviderForTask(
      "fast",
      summaries,
      request.providerId,
      providerStore.getTaskRouting(),
    );
    const profile = supportsNativeCompaction
      ? activeProfile
      : ((fastResolved.profile ? providerStore.getProfile(fastResolved.profile.id) : null) ??
        activeProfile);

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
      const result = await compactConversationWithProvider({
        profile,
        apiKey,
        messages: request.messages,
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
              textContent,
            },
            notice: `Attached external file "${fileName}".`,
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

  private broadcastStreamMessage(replyWin: Window, message: HostToUiMessage): void {
    const delivered = new Set<Window>();
    for (const slot of this.slots.values()) {
      const win = slot.iframe?.contentWindow;
      if (slot.uiReady && win) {
        delivered.add(win);
        this.postToWindow(win, message);
      }
    }
    if (replyWin && !delivered.has(replyWin)) {
      this.postToWindow(replyWin, message);
    }
  }

  private async handleLoadChatStore(
    replyWin: Window,
    storeKey: string,
    scope: "paper" | "collection" | "library",
  ): Promise<void> {
    try {
      const pendingSave = this.pendingStreamSaves.get(storeKey);
      if (pendingSave) {
        await pendingSave;
      }
      const storageMode = this.getStorageMode();
      const ctx = detectReadingContext(this.win);
      const { store, mergedConflict, mediaDataUrls } = await chatStoreManager.loadStore(
        storeKey,
        scope,
        storageMode,
        ctx.libraryID,
      );
      const activeRun = this.findActiveStreamByStoreKey(storeKey);
      const hydratedStore = activeRun ? overlayActiveStreamOnStore(store, activeRun) : store;
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:chatStoreLoaded",
        store: hydratedStore,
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

  private async handleExportSettingsBackup(replyWin: Window): Promise<void> {
    try {
      const allSkills = await skillsManager.listSkills();
      const backup = buildSecretFreeSettingsBackup({
        version: Zotero.Prism?.data.info?.version ?? "1.0.0",
        providers: providerStore.listProfiles(),
        activeProviderId: providerStore.getActiveProviderId(),
        taskRouting: providerStore.getTaskRouting(),
        effortByProvider: providerStore.getEffortByProvider(),
        preferences: {
          storageMode: this.getStorageMode(),
          fontSize: this.getFontSize(),
          uiFontSize: this.getUiFontSize(),
          toggleShortcut: this.getToggleShortcut(),
          maxToolSteps: this.getMaxToolSteps(),
          showCostEstimates: this.getShowCostEstimates(),
          autoCompactEnabled: this.getAutoCompactEnabled(),
          enableProviderNativeTools: this.getEnableProviderNativeTools(),
          enablePromptCaching: this.getEnablePromptCaching(),
          uiLocale: this.getUiLocale(),
          monthlySpendAlertUsd: usageLedgerManager.getMonthlyAlertUsd(),
          autoCheckUpdates: updateCheckerHost.isAutoCheckEnabled(),
        },
        researchPersona: this.getResearchPersona(),
        starterPrompts: this.getStarterPrompts(),
        privacyGuard: getPrivacyGuardConfig(),
        inboundMcpMode: inboundMcpServer.getStatus().mode,
        externalMcpServers: mcpClientManager.listServers(),
        allSkills,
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
      for (const [role, pid] of Object.entries(backup.taskRouting)) {
        if (pid) {
          remappedRouting[role as keyof TaskRoutingConfig] = idRemap[pid] ?? pid;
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
      setPref("enableProviderNativeTools", backup.preferences.enableProviderNativeTools);
      setPref("enablePromptCaching", backup.preferences.enablePromptCaching);
      setPref("uiLocale", backup.preferences.uiLocale);
      setPref("researchPersona", JSON.stringify(backup.researchPersona));
      setPref("starterPrompts", JSON.stringify(backup.starterPrompts));
      if (typeof backup.preferences.monthlySpendAlertUsd === "number") {
        usageLedgerManager.setMonthlyAlertUsd(backup.preferences.monthlySpendAlertUsd);
      }
      if (typeof backup.preferences.autoCheckUpdates === "boolean") {
        setPref("autoCheckUpdates", backup.preferences.autoCheckUpdates);
      }
      if (backup.privacyGuard) {
        savePrivacyGuardConfig(backup.privacyGuard);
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
      enableProviderNativeTools: this.getEnableProviderNativeTools(),
      enablePromptCaching: this.getEnablePromptCaching(),
      researchPersona: this.getResearchPersona(),
      libraryCollections: this.getLibraryCollectionsSnapshot(context.libraryID),
      uiLocale: this.getUiLocale(),
      zoteroLocale: this.getZoteroLocale(),
      starterPrompts: this.getStarterPrompts(),
      monthlySpendAlertUsd: usageLedgerManager.getMonthlyAlertUsd(),
      privacyGuard: getPrivacyGuardConfig(),
      spendDashboard: usageLedgerManager.getSnapshotSync(),
      updateState: updateCheckerHost.getState(Zotero.Prism?.data.info?.version ?? "1.0.0"),
      toggleShortcut: this.getToggleShortcut(),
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

  private async buildEcosystemState(): Promise<import("../core/types").EcosystemStateSnapshot> {
    const externalMcpServers = mcpClientManager.listServers();
    const skills = await skillsManager.listSkills();
    const slashCommands = await skillsManager.buildSlashCommands();
    return {
      inboundMcp: inboundMcpServer.getStatus(),
      externalMcpServers,
      webSearch: getWebSearchConfigSummary(),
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
    const refresh = () => {
      this.tryMountSlots();
      if (this.hasAnyActiveSlot()) {
        this.pushContext(false);
      }
    };

    try {
      this.notifierId = Zotero.Notifier.registerObserver(
        {
          notify: () => {
            refresh();
          },
        },
        ["tab", "item"],
        "prism-sidebar-context",
      );
    } catch (err) {
      logger.error(err, "Failed to register context notifier");
    }

    const onSelect = () => refresh();
    this.win.addEventListener("select", onSelect, true);
    this.disposers.push(() => this.win.removeEventListener("select", onSelect, true));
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
    });
    this.disposers.push(stopWatching);
  }

  private startContextPoll(): void {
    if (this.pollTimer !== null) {
      return;
    }
    this.pollTimer = this.win.setInterval(() => {
      if (this.hasAnyActiveSlot()) {
        this.pushContext(false);
      }
    }, 1000);
  }

  private stopContextPoll(): void {
    if (this.pollTimer !== null) {
      this.win.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private sendInitPayloadToWindow(targetWin: Window): void {
    const context = detectReadingContext(this.win);
    this.lastContextKey = JSON.stringify(context);

    const currentVersion = Zotero.Prism?.data.info?.version ?? "1.0.0";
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
      enableProviderNativeTools: this.getEnableProviderNativeTools(),
      enablePromptCaching: this.getEnablePromptCaching(),
      researchPersona: this.getResearchPersona(),
      libraryCollections: this.getLibraryCollectionsSnapshot(context.libraryID),
      uiLocale: this.getUiLocale(),
      zoteroLocale: this.getZoteroLocale(),
      starterPrompts: this.getStarterPrompts(),
      monthlySpendAlertUsd: usageLedgerManager.getMonthlyAlertUsd(),
      privacyGuard: getPrivacyGuardConfig(),
      spendDashboard: usageLedgerManager.getSnapshotSync(),
      updateState: updateCheckerHost.getState(currentVersion),
      toggleShortcut: this.getToggleShortcut(),
      providers: providerStore.listSummaries(),
      activeProviderId: providerStore.getActiveProviderId(),
      taskRouting: providerStore.getTaskRouting(),
      effortByProvider: providerStore.getEffortByProvider(),
      modelsByProvider: this.getModelsByProviderRecord(),
      context,
      theme: readZoteroTheme(this.win),
    });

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
      .getStatus({ key: context.itemKey, title: context.title })
      .then((status) => {
        this.postToWindow(targetWin, {
          channel: BRIDGE_CHANNEL,
          type: "host:semanticIndexStatus",
          status,
        });
      });
    void this.sendEcosystemStateToWindow(targetWin);

    if (targetWin === this.settingsWin && this.pendingSettingsPreset) {
      const preset = this.pendingSettingsPreset;
      this.pendingSettingsPreset = null;
      this.postToWindow(targetWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:openSettingsPreset",
        tab: preset.tab,
        newProviderCategory: preset.newProviderCategory,
      });
    }
  }

  private pushContext(force: boolean): void {
    const context = detectReadingContext(this.win);
    const serialized = JSON.stringify(context);
    if (!force && serialized === this.lastContextKey) {
      return;
    }
    this.lastContextKey = serialized;
    const nextPaperKey = context.itemKey ?? null;
    if (nextPaperKey !== this.lastActivePaperKey) {
      this.lastActivePaperKey = nextPaperKey;
      void cleanupGeminiExplicitCaches({
        exceptPaperKey: nextPaperKey ?? undefined,
        fetchImpl: this.getNonStreamingFetch(),
      });
    }
    if (context.source === "reader" && context.itemKey) {
      semanticIndexManager.notifyPaperOpened(this.win, context.itemKey);
    }
    const targetSlotKind: SlotKind = context.source === "reader" ? "reader" : "library";
    const hasTargetSlot = this.slots.has(targetSlotKind);
    for (const slot of this.slots.values()) {
      if (!slot.uiReady) {
        continue;
      }
      // Keep the reader and library sidebar slots isolated so switching to a collection/library
      // tab does not unload or disrupt an active reader chat session (and vice versa).
      if (hasTargetSlot && slot.kind !== targetSlotKind) {
        continue;
      }
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:contextUpdated",
        context,
      });
    }
  }

  private flushPendingAttachments(slot: PanelSlot): void {
    if (!slot.uiReady) {
      return;
    }
    if (this.pendingSelection) {
      const selection = this.pendingSelection;
      this.pendingSelection = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:attachSelection",
        ...selection,
      });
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
    if (this.pendingMultiPaperCompare) {
      const comparePayload = this.pendingMultiPaperCompare;
      this.pendingMultiPaperCompare = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:startMultiPaperCompare",
        ...comparePayload,
      });
    }
    if (this.pendingOpenExtraction) {
      const extPayload = this.pendingOpenExtraction;
      this.pendingOpenExtraction = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:openExtractionDrawer",
        preferredSourceId: extPayload.preferredSourceId,
        sources: extractionManager.listSources(this.win),
      });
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
  }): void {
    try {
      if (preset && (preset.tab || preset.newProviderCategory)) {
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
      const features = "chrome,centerscreen,resizable,dialog=no,width=840,height=680";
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

  private async jumpToCitation(citation: CitationAnchor): Promise<void> {
    await jumpToCitationAndHighlight(this.win, citation);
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
