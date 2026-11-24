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
  extractStructuredCitations,
  stripStreamingCitationsBlock,
  type EvidenceSource,
} from "../core/citations";
import { PLUGIN_NAME, PLUGIN_REF } from "../core/config";
import {
  clampFontSize,
  clampMaxToolSteps,
  clampUiFontSize,
  NATIVE_SERVER_TOOL_LABELS,
  resolveApiStyle,
  resolveEffectiveContextTokens,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import { messagesContainImages, resolveProviderForTask } from "../core/providers/routing";
import {
  compactConversationWithProvider,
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
import { extractExplicitSlashInvocations } from "../core/skills";
import {
  BRIDGE_CHANNEL,
  WORKSPACE_STORE_KEY,
  type ChatScope,
  type ChatStreamRequest,
  type CitationAnchor,
  type CompactContextRequest,
  type HostToUiMessage,
  type LlmChatMessage,
  type MentionCandidate,
  type ProviderSaveInput,
  type StorageMode,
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
import { getPref, observePref, setPref } from "../utils/prefs";
import { annotationManager } from "./annotationManager";
import { BUILTIN_ZOTERO_TOOLS, executeBuiltinZoteroTool } from "./builtinTools";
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
import { captureCurrentReaderPageImage, saveImageAsZoteroNote } from "./pdfCropCapture";
import { jumpToCitationAndHighlight } from "./pdfJumpAndHighlight";
import { buildTurnEvidenceCatalog } from "./pdfTextIndex";
import { providerStore } from "./providerStore";
import { semanticIndexManager } from "./semanticIndexManager";
import { skillsManager } from "./skillsManager";
import { readZoteroTheme, watchZoteroTheme } from "./themeSync";
import { encodeBase64, isLocalEndpointUrl } from "./zoteroDbHelpers";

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

  private pendingSelection: {
    text: string;
    pageNumber: number | null;
    itemKey: string | null;
    attachmentKey: string | null;
    autoPrompt?: string;
    focusInput?: boolean;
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

  private readonly disposers: Array<() => void> = [];

  constructor(win: Window) {
    this.win = win as ZoteroHostWindow;
    this.doc = win.document;
    this.isMac = detectPlatform() === "mac";
  }

  public mount(): void {
    this.injectStyles();
    this.tryMountSlots();
    this.bindKeyboardShortcut();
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
      observePref("toggleShortcut", () => {
        this.refreshSidenavTooltips();
        this.broadcastProviders();
      }),
      semanticIndexManager.subscribeStatus(() => {
        this.broadcastSemanticIndexStatus();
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
          if (init?.body !== undefined) nativeInit.body = init.body;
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

  private getToggleShortcut(): string {
    return normalizeShortcutSpec(getPref<string>("toggleShortcut", DEFAULT_TOGGLE_SHORTCUT));
  }

  private refreshSidenavTooltips(): void {
    const label = `${PLUGIN_NAME} AI (${formatShortcutLabel(this.getToggleShortcut(), this.isMac)})`;
    for (const slot of this.slots.values()) {
      slot.button.setAttribute("aria-label", label);
      slot.button.setAttribute("title", label);
      slot.button.setAttribute("tooltiptext", label);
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
    const button = this.doc.createElementNS(XHTML_NS, "div") as HTMLDivElement;
    button.id = `prism-${kind}-sidenav-btn`;
    button.className = "btn prism-sidenav-btn";
    button.setAttribute("tabindex", "0");
    button.setAttribute("role", "tab");
    button.setAttribute("aria-selected", "false");
    button.setAttribute("aria-label", `${PLUGIN_NAME} AI (${shortcutLabel})`);
    button.setAttribute("title", `${PLUGIN_NAME} AI (${shortcutLabel})`);
    button.setAttribute("tooltiptext", `${PLUGIN_NAME} AI (${shortcutLabel})`);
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

    button.addEventListener("click", onButtonClick);
    button.addEventListener("keydown", onButtonKeyDown);
    sidenav.addEventListener("click", onSidenavCaptureClick, true);

    slot.disposers.push(
      () => button.removeEventListener("click", onButtonClick),
      () => button.removeEventListener("keydown", onButtonKeyDown),
      () => sidenav.removeEventListener("click", onSidenavCaptureClick, true),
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
          this.openSettingsWindow();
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
        case "ui:searchMentions": {
          void this.handleSearchMentions(replyWin, data.requestId, data.query);
          break;
        }
        case "ui:resolveDroppedItems": {
          void this.handleResolveDroppedItems(replyWin, data.rawData);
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
            const updated = await libraryMutationManager.commitProposal(data.proposalId, {
              selectedItemIds: data.selectedItemIds,
              selectedOccurrenceIndex: data.selectedOccurrenceIndex,
              fallbackProposal: data.proposal,
            });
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
   * (non-blocking) and caches them for instant switching in both Sidebar & Settings.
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
      let updated = false;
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
              updated = true;
            }
          } catch (err) {
            logger.debug(`Background SOTA model fetch skipped for "${profile.name}": ${String(err)}`);
          }
        }),
      );
      if (updated) {
        this.broadcastProviders();
      }
    })();

    try {
      await this.modelsRefreshPromise;
    } finally {
      this.modelsRefreshPromise = null;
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

  private async buildSystemPrompt(
    request: ChatStreamRequest,
    evidenceContext?: {
      sources: EvidenceSource[];
      crossPaper: boolean;
      scopeLabel?: string;
    },
    activeNativeServerTools?: import("../core/types").NativeServerToolKind[],
  ): Promise<string> {
    const context = detectReadingContext(this.win);
    const lines: string[] = [
      "You are Prism, an agentic, rigorous AI research assistant embedded in Zotero.",
      "Each chat session is bound to the user's active paper for history & sync, AND in every chat you have full agent capabilities across the active paper, its collections, the entire Zotero library, and external literature/web discovery.",
      "Format all responses in clean Markdown (using LaTeX `$...$` / `$$...$$` for mathematical expressions when helpful).",
      "Be honest about what you can and cannot verify from the provided paper context.",
      "For questions about the user's own library, collections, or notes, use hybrid multi-step retrieval freely from any chat: combine `search_library_metadata` (structured filters: title, author, year, venue, DOI, tag, collection), `semantic_search_library` (local Tier 1/Tier 2 vector + lexical search), `search_library_fulltext` (Zotero's built-in PDF full-text index), and `read_paper_pages` to inspect exact pages before citing.",
      "When the user asks you to highlight or annotate passages in a PDF, verify the exact verbatim sentences with `read_paper_pages` if needed and call `propose_pdf_annotations` with Zotero colors (yellow, blue, red, green, purple, orange, magenta, gray). Never claim annotations are already saved until the user clicks Approve in the inline Approval Card.",
      "You can also organize collections and the entire library (`update_metadata`, `manage_tags`, `assign_collections`, `create_note`, `edit_note`): only inspect tags/metadata issues (`list_library_taxonomy`, `inspect_library_metadata_issues`, `get_paper_notes`, `read_note_content`) when actually organizing or editing them—existing collections are already listed below—and emit a Preview-First proposal via the mutating tool. Never claim changes are already committed until the user clicks Approve.",
      "External Literature Discovery & Proactive Collection Filing: When the user explicitly asks to search the Internet, web, online, arXiv, or external sources, go DIRECTLY to your built-in Web Search tool (or `web_search` / `fetch_web_url` if needed) FIRST—do NOT search the local Zotero library or call `list_library_taxonomy` / `search_library_*` / `semantic_search_library` first (active paper metadata and collections are already provided below, and `propose_import_paper` automatically checks for duplicates). Whenever web discovery or the research context reveals important relevant papers not yet in the user's library, verify real bibliographic details from web search results (never fabricate papers or DOIs), match each paper to the most appropriate Zotero collection below (or suggest a clear new `collectionName` if none fits), and proactively call `propose_import_paper` with `collectionKey`/`collectionName` and a concise `reason` so the user gets an inline Approval Card to import with one click (nothing is ever written without user approval).",
    ];
    if (activeNativeServerTools && activeNativeServerTools.length > 0) {
      const labels = activeNativeServerTools.map((k) => NATIVE_SERVER_TOOL_LABELS[k]).join(", ");
      lines.push(
        `Your provider's built-in tools (${labels}) are enabled alongside Zotero tools—use built-in Web Search directly when the user asks to search the Internet or web (without scanning the local library first), and use Zotero tools when reading or organizing the user's own papers and library.`,
      );
    }

    if (request.includeActivePaper && context.title) {
      lines.push("", "## Active Paper Metadata");
      lines.push(`- Title: ${context.title}`);
      if (context.itemKey) lines.push(`- Zotero Item Key: ${context.itemKey}`);
      if (context.authorsSummary) lines.push(`- Authors: ${context.authorsSummary}`);
      if (context.year) lines.push(`- Year: ${context.year}`);
      if (context.currentPage) {
        lines.push(
          `- Reader Position: Page ${context.currentPage}${context.totalPages ? ` of ${context.totalPages}` : ""}`,
        );
      }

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
            if (venue) lines.push(`- Venue: ${venue}`);
            if (doi) lines.push(`- DOI: ${doi}`);
            if (abstractText) {
              lines.push(`- Abstract: ${abstractText.slice(0, 3000)}`);
            }
          }
        } catch {
          // Non-fatal metadata enrichment failure
        }
      }

      if (context.viewportPassage) {
        lines.push(
          "",
          `## Visible Reader Viewport Passage (Page ${context.currentPage ?? "?"})`,
          context.viewportPassage,
        );
      }
    }
    if (context.collectionName) {
      lines.push("", `Active Zotero Collection: ${context.collectionName}`);
    }

    // Inject a compact list of existing Zotero collections so the agent can immediately
    // classify & file newly discovered papers into appropriate collections.
    try {
      const targetLibId = context.libraryID ?? Zotero.Libraries.userLibraryID;
      const rawCols = Zotero.Collections.getByLibrary(targetLibId, true) ?? [];
      const activeCols = rawCols.filter((c) => c && !c.deleted).slice(0, 35);
      if (activeCols.length > 0) {
        lines.push(
          "",
          "## User's Zotero Collections (for filing imported or organized papers)",
          ...activeCols.map((c) => `- ${c.name} [collectionKey: ${c.key}]`),
        );
      }
    } catch {
      // Non-fatal collection snapshot failure
    }

    if (request.attachedQuotes.length > 0) {
      lines.push("", "## Highlighted Passages Attached by User");
      request.attachedQuotes.forEach((quote, idx) => {
        const pageTag = quote.pageNumber ? ` (p. ${quote.pageNumber})` : "";
        lines.push(`[Excerpt ${idx + 1}${pageTag}]: "${quote.text}"`);
      });
    }

    const mentionBlock = await hydrateMentionsForSystemPrompt(
      request.attachedMentions,
      context.libraryID,
    );
    if (mentionBlock) {
      lines.push(mentionBlock);
    }

    // Active custom/builtin skills & explicit `/` tool directives (FR-8.5)
    const allSkills = await skillsManager.listSkills();
    const enabledSkills = allSkills.filter((s) => s.enabled);
    const lastUserMessage = [...request.messages].reverse().find((m) => m.role === "user");
    const lastUserText = (lastUserMessage?.parts ?? [])
      .filter((p): p is { type: "text"; text: string } => p.type === "text")
      .map((p) => p.text)
      .join(" ");

    const allKnownToolNames = [
      ...BUILTIN_ZOTERO_TOOLS.map((t) => t.name),
      ...mcpClientManager.getEnabledToolDefinitions().map((t) => t.name),
      ...(activeNativeServerTools ?? []),
    ];
    const explicit = extractExplicitSlashInvocations(lastUserText, enabledSkills, allKnownToolNames);
    const activeSkillIdSet = new Set<string>([
      ...(request.activeSkillIds ?? []),
      ...explicit.matchedSkillIds,
    ]);
    const preferredTools = Array.from(
      new Set([...(request.preferredToolNames ?? []), ...explicit.matchedToolNames]),
    );

    if (activeSkillIdSet.size > 0) {
      lines.push("", "## Active Research Skills Invoked by User");
      for (const skill of enabledSkills) {
        if (!activeSkillIdSet.has(skill.id)) continue;
        lines.push(`### Skill: ${skill.name} (${skill.trigger})`);
        if (skill.allowedTools && skill.allowedTools.length > 0) {
          lines.push(`Recommended tools: ${skill.allowedTools.join(", ")}`);
        }
        lines.push(skill.instructions);
      }
    } else if (enabledSkills.length > 0) {
      lines.push(
        "",
        "## Available Specialized Research Skills (call `load_skill` if relevant)",
        ...enabledSkills.slice(0, 12).map((s) => `- \`${s.trigger}\` (${s.name}): ${s.description}`),
      );
    }

    if (preferredTools.length > 0) {
      lines.push(
        "",
        `The user explicitly referenced tool(s): ${preferredTools.map((t) => `\`${t}\``).join(", ")}. Prefer using them when appropriate.`,
      );
    }

    const pastedUrls = extractHttpUrlsFromText(lastUserText);
    if (pastedUrls.length > 0) {
      lines.push(
        "",
        `The user included web URL(s): ${pastedUrls.join(", ")}. You may call \`fetch_web_url\` to extract their full text directly.`,
      );
    }

    if (isExplicitExternalSearchQuery(lastUserText)) {
      lines.push(
        "",
        "## Direct Internet / External Search Instruction",
        "The user explicitly asked to search the Internet / external literature. Start IMMEDIATELY with your built-in Web Search tool (or `web_search` / `fetch_web_url`). Do NOT call local Zotero library search or taxonomy tools (`list_library_taxonomy`, `search_library_papers`, `search_library_metadata`, `semantic_search_library`, `search_library_fulltext`) before searching online—the active paper's metadata and the user's collections are already provided above, and `propose_import_paper` automatically skips duplicates already in the library.",
      );
    }

    if (evidenceContext && evidenceContext.sources.length > 0) {
      lines.push(
        buildCitationGroundingPrompt(evidenceContext.sources, {
          crossPaper: evidenceContext.crossPaper,
          scopeLabel: evidenceContext.scopeLabel,
        }),
      );
    }

    return lines.join("\n");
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
        error: "No active LLM provider selected. Add a provider in Prism Settings first.",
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

    const apiKey = providerStore.resolveApiKey(profile.id);
    if (profile.apiKeyRequired !== false && !apiKey) {
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:streamError",
        requestId: request.requestId,
        code: "auth",
        error: `No API key saved for "${profile.name}". Open Prism Settings to enter your API key.`,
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

    const activeContext = detectReadingContext(this.win);
    const evidenceBundle = await buildTurnEvidenceCatalog(this.win, {
      scope: request.scope,
      includeActivePaper: request.includeActivePaper,
      context: activeContext,
      attachedQuotes: request.attachedQuotes,
      attachedMentions: request.attachedMentions,
      userQuery: userQueryText,
    });
    const evidenceCatalog: EvidenceSource[] = [...evidenceBundle.sources];

    const enableNativeTools = this.getEnableProviderNativeTools();
    const activeNativeTools =
      enableNativeTools && profile.category !== "other" && caps.supportsTools
        ? (caps.nativeServerTools ?? [])
        : [];

    const systemMessage: LlmChatMessage = {
      role: "system",
      parts: [
        {
          type: "text",
          text: await this.buildSystemPrompt(
            request,
            {
              sources: evidenceCatalog,
              crossPaper: evidenceBundle.crossPaper,
              scopeLabel: evidenceBundle.scopeLabel,
            },
            activeNativeTools,
          ),
        },
      ],
    };

    // Enforce effective context budget (defaults to model's full supported context window)
    const configuredMaxTokens = Math.max(
      4_000,
      resolveEffectiveContextTokens(profile.maxContextTokens, caps.contextWindow),
    );
    const estimateMsgTokens = (m: LlmChatMessage): number =>
      m.parts.reduce((acc, p) => {
        if (p.type === "text") return acc + estimateTokens(p.text);
        if (p.type === "image") return acc + 850;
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
        `Chat request started: provider="${profile.name}", model="${profile.model}", reasoningEffort="${effectiveReasoningEffort ?? "default"}", nativeTools=${activeNativeTools.join(",") || "none"}, evidenceSources=${evidenceCatalog.length}, crossPaper=${evidenceBundle.crossPaper}`,
      );
      const availableTools = [
        ...BUILTIN_ZOTERO_TOOLS,
        ...mcpClientManager.getEnabledToolDefinitions(),
      ];
      const result = await runChatWithTools({
        profile,
        apiKey,
        messages: [systemMessage, ...trimmedHistory],
        reasoningEffort: effectiveReasoningEffort,
        tools: caps.supportsTools ? availableTools : undefined,
        enableNativeTools,
        executeTool: caps.supportsTools
          ? (call) =>
              executeBuiltinZoteroTool(this.win, call, {
                pinnedContext: activeContext,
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
        runtime: this.getProviderRuntime(),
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

      const { cleanMarkdown, citations } = extractStructuredCitations(
        result.text,
        evidenceCatalog,
        { crossPaper: evidenceBundle.crossPaper },
      );

      let finalMarkdown = cleanMarkdown;
      if (result.webSources && result.webSources.length > 0) {
        const unlinkedSources = result.webSources
          .filter((src) => !finalMarkdown.includes(src.url))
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
   * Resolves dragged Zotero library items, annotations, PDFs, collections, or `zotero://` URIs
   * dropped directly into the chat input composer as context pills.
   */
  private async handleResolveDroppedItems(replyWin: Window, rawData: string): Promise<void> {
    if (typeof Zotero === "undefined" || !rawData.trim()) return;
    const libraryID = Zotero.Libraries.userLibraryID;
    const attachedKeys = new Set<string>();

    const attachByItem = async (item: Zotero.Item | false | null | undefined) => {
      if (!item || item.deleted || attachedKeys.has(item.key)) return;
      attachedKeys.add(item.key);

      // Dragged Zotero PDF annotation -> handle BOTH framed image annotations and text highlights
      if (item.isAnnotation?.()) {
        const annType = String(
          (item as unknown as { annotationType?: string }).annotationType ?? "",
        ).toLowerCase();
        const parentAtt = item.parentItem;
        const paperKey = parentAtt?.parentItem?.key ?? parentAtt?.key ?? null;
        const pageLabel = Number.parseInt(String(item.annotationPageLabel ?? ""), 10);

        if (annType === "image") {
          try {
            const annApi = (
              Zotero as unknown as {
                Annotations?: { getCacheImagePath?: (it: Zotero.Item) => string };
              }
            ).Annotations;
            const io = (
              globalThis as unknown as {
                IOUtils?: {
                  exists: (p: string) => Promise<boolean>;
                  read: (p: string) => Promise<Uint8Array>;
                };
              }
            ).IOUtils;
            const imgPath = annApi?.getCacheImagePath?.(item);
            if (imgPath && io && (await io.exists(imgPath))) {
              const bytes = await io.read(imgPath);
              const base64 = encodeBase64(bytes);
              const caption = String(item.annotationComment ?? "").trim() ||
                (Number.isFinite(pageLabel) && pageLabel > 0
                  ? `Framed figure (p. ${pageLabel})`
                  : "Framed figure");
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:attachMedia",
                mimeType: "image/png",
                dataBase64: base64,
                name: caption,
                caption,
              });
              return;
            }
          } catch (err) {
            logger.debug(`Could not read cached image annotation on drop: ${String(err)}`);
          }
          // Fallback: capture active reader viewport crop if cache image unavailable
          const fallbackCrop = captureCurrentReaderPageImage(this.win);
          if (fallbackCrop) {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:attachMedia",
              ...fallbackCrop,
            });
            return;
          }
        }

        const text = String(item.annotationText ?? item.annotationComment ?? "").trim();
        if (text) {
          this.postToWindow(replyWin, {
            channel: BRIDGE_CHANNEL,
            type: "host:attachSelection",
            text,
            pageNumber: Number.isFinite(pageLabel) && pageLabel > 0 ? pageLabel : null,
            itemKey: paperKey,
            attachmentKey: parentAtt?.key ?? null,
          });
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
      }
    };

    try {
      // 1. Native Zotero drag-and-drop JSON (`zotero/item`, `zotero/annotation`, or `application/x-prism-annotation`)
      if (rawData.trim().startsWith("{") || rawData.trim().startsWith("[")) {
        try {
          const parsed = JSON.parse(rawData) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            const obj = parsed as {
              kind?: string;
              mimeType?: string;
              dataBase64?: string;
              name?: string;
              caption?: string;
              pdfCropRef?: {
                attachmentKey: string;
                pageIndex: number;
                rect: [number, number, number, number];
              };
              annotationKey?: string;
              annotation?: { key?: string; id?: string; text?: string; comment?: string; pageLabel?: string };
              key?: string;
              itemIDs?: Array<number | string>;
              ids?: Array<number | string>;
            };
            if (obj.kind === "image_crop") {
              if (typeof obj.dataBase64 === "string" && obj.dataBase64.length > 0) {
                this.postToWindow(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:attachMedia",
                  mimeType: obj.mimeType || "image/png",
                  dataBase64: obj.dataBase64,
                  name: obj.name || "Framed PDF figure",
                  caption: obj.caption || obj.name || "Framed PDF figure",
                  pdfCropRef: obj.pdfCropRef,
                });
                return;
              }
              if (obj.annotationKey) {
                await attachByItem(
                  await Zotero.Items.getByLibraryAndKeyAsync(libraryID, obj.annotationKey),
                );
                if (attachedKeys.size > 0) return;
              }
              const crop = captureCurrentReaderPageImage(this.win);
              if (crop) {
                this.postToWindow(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:attachMedia",
                  ...crop,
                });
                return;
              }
            }
            const directKey = obj.annotation?.key ?? obj.annotationKey ?? obj.key;
            if (typeof directKey === "string" && directKey.trim()) {
              await attachByItem(
                await Zotero.Items.getByLibraryAndKeyAsync(libraryID, directKey.trim()),
              );
              if (attachedKeys.size > 0) return;
            }
            if (obj.annotation?.text || obj.annotation?.comment) {
              const annText = String(obj.annotation.text ?? obj.annotation.comment ?? "").trim();
              const pageNum = Number.parseInt(String(obj.annotation.pageLabel ?? ""), 10);
              if (annText) {
                this.postToWindow(replyWin, {
                  channel: BRIDGE_CHANNEL,
                  type: "host:attachSelection",
                  text: annText,
                  pageNumber: Number.isFinite(pageNum) && pageNum > 0 ? pageNum : null,
                  itemKey: null,
                  attachmentKey: null,
                });
                return;
              }
            }
          }
          const idList: Array<number | string> = Array.isArray(parsed)
            ? parsed
            : Array.isArray((parsed as { itemIDs?: unknown }).itemIDs)
              ? ((parsed as { itemIDs: Array<number | string> }).itemIDs)
              : Array.isArray((parsed as { ids?: unknown }).ids)
                ? ((parsed as { ids: Array<number | string> }).ids)
                : [];
          for (const rawId of idList.slice(0, 8)) {
            const num = Number(rawId);
            if (Number.isFinite(num) && num > 0) {
              await attachByItem(Zotero.Items.get(num));
            } else if (typeof rawId === "string" && rawId.trim()) {
              await attachByItem(
                await Zotero.Items.getByLibraryAndKeyAsync(libraryID, rawId.trim()),
              );
            }
          }
          if (attachedKeys.size > 0) return;
        } catch {
          // Fall through to URI/key parsing
        }
      }

      // 2. `zotero://select/library/items/<KEY>` or `zotero://open-pdf/library/items/<KEY>` or collections
      for (const m of rawData.matchAll(/zotero:\/\/(?:select|open-pdf)\/[^/\s]+\/items\/([A-Z0-9]{8})/gi)) {
        const key = m[1]?.toUpperCase();
        if (key) {
          await attachByItem(await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key));
        }
      }
      for (const m of rawData.matchAll(/zotero:\/\/select\/[^/\s]+\/collections\/([A-Z0-9]{8})/gi)) {
        const colKey = m[1]?.toUpperCase();
        if (colKey) {
          const col = Zotero.Collections.getByLibraryAndKey(libraryID, colKey);
          if (col && typeof col === "object" && !col.deleted) {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:attachMention",
              mention: buildMentionCandidateFromCollection(col),
              focusInput: true,
            });
            attachedKeys.add(colKey);
          }
        }
      }

      // 3. Comma/newline-separated numeric item IDs (Zotero tree drag format)
      if (attachedKeys.size === 0 && /^\s*\d+(?:[\s,]+\d+)*\s*$/.test(rawData)) {
        for (const token of rawData.trim().split(/[\s,]+/).slice(0, 8)) {
          const num = Number(token);
          if (Number.isFinite(num) && num > 0) {
            await attachByItem(Zotero.Items.get(num));
          }
        }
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

  private broadcastProviders(): void {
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
    const summaries = providerStore.listSummaries();
    const activeId = providerStore.getActiveProviderId();
    const activeSummary = summaries.find((p) => p.id === activeId) ?? summaries[0];
    const activeNativeTools =
      this.getEnableProviderNativeTools() && activeSummary && activeSummary.category !== "other"
        ? (activeSummary.capabilities.nativeServerTools ?? [])
        : [];
    const slashCommands = await skillsManager.buildSlashCommands(
      BUILTIN_ZOTERO_TOOLS,
      externalMcpServers,
      activeNativeTools,
    );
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

    this.postToWindow(targetWin, {
      channel: BRIDGE_CHANNEL,
      type: "host:init",
      version: Zotero.Prism?.data.info?.version ?? "0.1.0",
      platform: detectPlatform(),
      storageMode: this.getStorageMode(),
      fontSize: this.getFontSize(),
      uiFontSize: this.getUiFontSize(),
      maxContextTokens: getPref<number>("maxContextTokens", 0),
      maxToolSteps: this.getMaxToolSteps(),
      showCostEstimates: this.getShowCostEstimates(),
      autoCompactEnabled: this.getAutoCompactEnabled(),
      enableProviderNativeTools: this.getEnableProviderNativeTools(),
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
  }

  private pushContext(force: boolean): void {
    const context = detectReadingContext(this.win);
    const serialized = JSON.stringify(context);
    if (!force && serialized === this.lastContextKey) {
      return;
    }
    this.lastContextKey = serialized;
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

  public openSettingsWindow(): void {
    try {
      const existing = this.getSettingsWindow();
      if (existing) {
        existing.focus();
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
