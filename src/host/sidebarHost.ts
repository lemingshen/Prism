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
  resolveApiStyle,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import { messagesContainImages, resolveProviderForTask } from "../core/providers/routing";
import {
  fetchProviderModels,
  ProviderRequestError,
  runChatWithTools,
  streamChatCompletion,
  testProviderConnection,
  type FetchLike,
  type ProviderRuntime,
} from "../core/providers/client";
import { redactSecrets } from "../core/redact";
import {
  BRIDGE_CHANNEL,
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
  formatShortcutLabel,
  isToggleSidebarShortcut,
  normalizeShortcutSpec,
} from "../core/uiHelpers";
import { getPref, observePref, setPref } from "../utils/prefs";
import { annotationManager } from "./annotationManager";
import { BUILTIN_ZOTERO_TOOLS, executeBuiltinZoteroTool } from "./builtinTools";
import { chatStoreManager } from "./chatStore";
import { detectReadingContext } from "./contextDetector";
import { logger } from "./logger";
import { hydrateMentionsForSystemPrompt, searchLibraryMentions } from "./mentionSearch";
import { captureCurrentReaderPageImage, saveImageAsZoteroNote } from "./pdfCropCapture";
import { jumpToCitationAndHighlight } from "./pdfJumpAndHighlight";
import { buildTurnEvidenceCatalog } from "./pdfTextIndex";
import { providerStore } from "./providerStore";
import { readZoteroTheme, watchZoteroTheme } from "./themeSync";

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

  private pendingMention: {
    mention: MentionCandidate;
    switchScope?: ChatScope;
    focusInput?: boolean;
  } | null = null;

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
      observePref("storageMode", () => this.broadcastProviders()),
      observePref("maxToolSteps", () => this.broadcastProviders()),
      observePref("showCostEstimates", () => this.broadcastProviders()),
      observePref("toggleShortcut", () => {
        this.refreshSidenavTooltips();
        this.broadcastProviders();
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
    this.pendingMention = {
      mention,
      switchScope: options?.switchScope,
      focusInput: options?.focusInput ?? true,
    };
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
    void chatStoreManager.flushAll();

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
      setTimeout: (cb, ms) => this.win.setTimeout(cb, ms),
      clearTimeout: (handle) => this.win.clearTimeout(handle as number),
    };
  }

  /**
   * Native Zotero.HTTP.request adapter for non-streaming calls (Test Connection, Fetch Models,
   * Embeddings). Avoids cross-compartment fetch issues and honors Zotero's proxy/TLS/timeout settings.
   */
  private getNonStreamingFetch(timeoutMs = 15_000): FetchLike {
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

    return async (url: string, init?: RequestInit): Promise<Response> => {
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
          timeout: timeoutMs,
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

  private getMaxToolSteps(): number {
    return clampMaxToolSteps(Number(getPref<number | string>("maxToolSteps", 6)));
  }

  private getShowCostEstimates(): boolean {
    return Boolean(getPref<boolean>("showCostEstimates", true));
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
        case "ui:searchMentions": {
          void this.handleSearchMentions(replyWin, data.requestId, data.query);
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
            const updated = await annotationManager.commitAnnotationProposal(
              data.proposalId,
              data.selectedItemIds,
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
        case "ui:rejectProposal": {
          const updated = annotationManager.rejectAnnotationProposal(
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
          break;
        }
        case "ui:undoProposal": {
          void (async () => {
            const updated = await annotationManager.undoAnnotationProposal(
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
        case "ui:setTaskRouting": {
          providerStore.setTaskRouting(data.taskRouting);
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
          );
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
      this.broadcastProviders();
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

      const timeoutMs = Math.min(20_000, Math.max(5_000, profile.timeoutMs ?? 15_000));
      const result = await testProviderConnection({
        profile,
        apiKey,
        fetchImpl: this.getNonStreamingFetch(timeoutMs),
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
        fetchImpl: this.getNonStreamingFetch(15_000),
        runtime: this.getProviderRuntime(),
      });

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

  private async handleSearchMentions(
    replyWin: Window,
    requestId: string,
    query: string,
  ): Promise<void> {
    try {
      const results = await searchLibraryMentions(query);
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
  ): Promise<string> {
    const context = detectReadingContext(this.win);
    const lines: string[] = [
      "You are Prism, a helpful, concise, and rigorous AI research assistant embedded in Zotero.",
      "Format all responses in clean Markdown (using LaTeX `$...$` / `$$...$$` for mathematical expressions when helpful).",
      "Be honest about what you can and cannot verify from the provided paper context.",
      "When the user asks you to highlight or annotate passages in a PDF, verify the exact verbatim sentences with `read_paper_pages` if needed and call `propose_pdf_annotations` with Zotero colors (yellow, blue, red, green, purple, orange, magenta, gray). Never claim annotations are already saved until the user clicks Approve in the inline Approval Card.",
    ];

    if (request.scope === "paper" && request.includeActivePaper && context.title) {
      lines.push("", "## Active Paper Metadata");
      lines.push(`- Title: ${context.title}`);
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
            Zotero.Libraries.userLibraryID,
            context.itemKey,
          );
          if (item) {
            const abstractText = String(item.getField?.("abstractNote") ?? "").trim();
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
    } else if (request.scope === "collection" && context.collectionName) {
      lines.push("", `Active Zotero Collection: ${context.collectionName}`);
    }

    if (request.attachedQuotes.length > 0) {
      lines.push("", "## Highlighted Passages Attached by User");
      request.attachedQuotes.forEach((quote, idx) => {
        const pageTag = quote.pageNumber ? ` (p. ${quote.pageNumber})` : "";
        lines.push(`[Excerpt ${idx + 1}${pageTag}]: "${quote.text}"`);
      });
    }

    const mentionBlock = await hydrateMentionsForSystemPrompt(request.attachedMentions);
    if (mentionBlock) {
      lines.push(mentionBlock);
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

    // If this turn contains image inputs and the selected chat profile lacks vision,
    // automatically route to the configured Vision / Multimodal profile (FR-1.3).
    if (profile && messagesContainImages(request.messages)) {
      const activeSummary = summaries.find((s) => s.id === profile?.id);
      if (activeSummary && !activeSummary.capabilities.supportsVision) {
        const visionResolved = resolveProviderForTask(
          "vision",
          summaries,
          profile.id,
          routing,
        );
        if (visionResolved.profile && visionResolved.profile.capabilities.supportsVision) {
          profile = providerStore.getProfile(visionResolved.profile.id);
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

    const systemMessage: LlmChatMessage = {
      role: "system",
      parts: [
        {
          type: "text",
          text: await this.buildSystemPrompt(request, {
            sources: evidenceCatalog,
            crossPaper: evidenceBundle.crossPaper,
            scopeLabel: evidenceBundle.scopeLabel,
          }),
        },
      ],
    };

    // Hide any trailing `<!--prism-citations ... -->` manifest while streaming live tokens
    let rawStreamText = "";
    let emittedVisibleLength = 0;

    try {
      logger.debug(
        `Chat request started: provider="${profile.name}", model="${profile.model}", reasoningEffort="${request.reasoningEffort ?? "default"}", evidenceSources=${evidenceCatalog.length}, crossPaper=${evidenceBundle.crossPaper}`,
      );
      const result = await runChatWithTools({
        profile,
        apiKey,
        messages: [systemMessage, ...request.messages],
        reasoningEffort: request.reasoningEffort,
        tools: caps.supportsTools ? BUILTIN_ZOTERO_TOOLS : undefined,
        executeTool: caps.supportsTools
          ? (call) =>
              executeBuiltinZoteroTool(this.win, call, {
                onEvidenceDiscovered: (discovered) => {
                  for (const src of discovered) {
                    evidenceCatalog.push({
                      ...src,
                      sourceId: `S${evidenceCatalog.length + 1}`,
                    });
                  }
                },
                onProposalCreated: (proposal) => {
                  this.postToWindow(replyWin, {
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
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:streamDelta",
              requestId: request.requestId,
              reasoningStarted: true,
            });
          },
          onReasoningDelta: (reasoningDelta) => {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:streamDelta",
              requestId: request.requestId,
              reasoningDelta,
            });
          },
          onTextDelta: (textDelta) => {
            rawStreamText += textDelta;
            const visibleSoFar = stripStreamingCitationsBlock(rawStreamText);
            if (visibleSoFar.length > emittedVisibleLength) {
              const safeDelta = visibleSoFar.slice(emittedVisibleLength);
              emittedVisibleLength = visibleSoFar.length;
              this.postToWindow(replyWin, {
                channel: BRIDGE_CHANNEL,
                type: "host:streamDelta",
                requestId: request.requestId,
                textDelta: safeDelta,
              });
            }
          },
          onImageOutput: (image) => {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:streamDelta",
              requestId: request.requestId,
              image,
            });
          },
          onAudioOutput: (audio) => {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:streamDelta",
              requestId: request.requestId,
              audio,
            });
          },
          onToolStart: (call) => {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:streamDelta",
              requestId: request.requestId,
              toolActivity: {
                id: call.id,
                name: call.name,
                status: "running",
              },
            });
          },
          onToolDone: (call, toolResult) => {
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:streamDelta",
              requestId: request.requestId,
              toolActivity: {
                id: call.id,
                name: call.name,
                status: toolResult.isError ? "error" : "done",
              },
            });
          },
          onToolFallback: (reason) => {
            logger.debug(`Tool schema rejected by ${profile.name}; retrying without tools: ${reason}`);
            this.postToWindow(replyWin, {
              channel: BRIDGE_CHANNEL,
              type: "host:streamDelta",
              requestId: request.requestId,
              toolActivity: {
                id: `tool-fallback-${request.requestId}`,
                name: "tools unavailable (fallback)",
                status: "error",
                summary: reason,
              },
            });
          },
        },
      });

      const { cleanMarkdown, citations } = extractStructuredCitations(
        result.text,
        evidenceCatalog,
        { crossPaper: evidenceBundle.crossPaper },
      );

      logger.debug(
        `Chat request finished: model="${profile.model}", effort="${request.reasoningEffort ?? "default"}", outputTokens=${result.usage?.outputTokens ?? 0}, citations=${citations.length}`,
      );
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:streamDone",
        requestId: request.requestId,
        usage: result.usage,
        reasoningDurationMs: result.reasoningDurationMs,
        model: profile.model,
        aborted: result.aborted,
        finalText: cleanMarkdown,
        citations: citations.length > 0 ? citations : undefined,
      });
    } catch (err) {
      logger.error(err, `Chat stream failed for provider ${profile.name}`);
      const code = err instanceof ProviderRequestError ? err.code : "unknown";
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:streamError",
        requestId: request.requestId,
        code,
        error: message,
      });
    } finally {
      this.activeRequests.delete(request.requestId);
    }
  }

  private async handleCompactContext(
    replyWin: Window,
    request: CompactContextRequest,
  ): Promise<void> {
    // Prefer the configured Fast / Cheap routed model for compaction (FR-1.3),
    // falling back to the active chat model.
    const summaries = providerStore.listSummaries();
    const fastResolved = resolveProviderForTask(
      "fast",
      summaries,
      request.providerId,
      providerStore.getTaskRouting(),
    );
    const profile =
      (fastResolved.profile ? providerStore.getProfile(fastResolved.profile.id) : null) ??
      providerStore.getProfile(request.providerId);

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

    const compactPrompt: LlmChatMessage = {
      role: "system",
      parts: [
        {
          type: "text",
          text: [
            "You are compacting an ongoing academic paper Q&A conversation to save context window tokens.",
            "Produce a concise, structured Markdown summary preserving:",
            "1. Paper concepts, equations, terminology, and findings already discussed.",
            "2. Key answers, conclusions, and any page numbers or citations referenced.",
            "3. Open questions or active lines of inquiry.",
            "Be dense and accurate—omit pleasantries and repetition.",
          ].join("\n"),
        },
      ],
    };

    const transcriptText = request.messages
      .map((m) => {
        const body = m.parts
          .filter((p): p is { type: "text"; text: string } => p.type === "text")
          .map((p) => p.text)
          .join("\n")
          .trim();
        return body ? `**${m.role.toUpperCase()}:** ${body}` : "";
      })
      .filter(Boolean)
      .join("\n\n");

    const userPrompt: LlmChatMessage = {
      role: "user",
      parts: [
        {
          type: "text",
          text: `Compact the following conversation into a concise continuation summary:\n\n${transcriptText}`,
        },
      ],
    };

    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const caps = resolveModelCapabilities(
      profile.category,
      apiStyle,
      profile.model,
      profile.reasoningEffortsOverride,
      profile.baseUrl,
      profile.capabilitiesOverride,
    );
    const compactEffort = caps.reasoningEfforts.includes("off")
      ? "off"
      : caps.reasoningEfforts.includes("low")
        ? "low"
        : undefined;

    const controller = new this.win.AbortController();
    this.activeRequests.set(request.requestId, controller);

    try {
      const result = await streamChatCompletion({
        profile,
        apiKey,
        messages: [compactPrompt, userPrompt],
        reasoningEffort: compactEffort,
        maxOutputTokens: 2048,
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
      const summary = result.text.trim();
      if (!summary) {
        throw new Error("Model returned an empty compaction summary.");
      }
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:compactResult",
        requestId: request.requestId,
        ok: true,
        summary,
        model: profile.model,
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

  private async handleLoadChatStore(
    replyWin: Window,
    storeKey: string,
    scope: "paper" | "collection" | "library",
  ): Promise<void> {
    try {
      const storageMode = this.getStorageMode();
      const { store, mergedConflict, mediaDataUrls } = await chatStoreManager.loadStore(
        storeKey,
        scope,
        storageMode,
      );
      this.postToWindow(replyWin, {
        channel: BRIDGE_CHANNEL,
        type: "host:chatStoreLoaded",
        store,
        storageMode,
        mergedConflict,
        mediaDataUrls,
      });
    } catch (err) {
      logger.error(err, `Failed to load chat store for ${storeKey}`);
    }
  }

  private async handleExportChat(
    replyWin: Window,
    request: import("../core/types").ChatExportRequest,
  ): Promise<void> {
    const result = await chatStoreManager.exportSession(this.win, request, this.getStorageMode());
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
      storageMode: this.getStorageMode(),
      fontSize: this.getFontSize(),
      maxToolSteps: this.getMaxToolSteps(),
      showCostEstimates: this.getShowCostEstimates(),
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
      maxContextTokens: getPref<number>("maxContextTokens", 32000),
      maxToolSteps: this.getMaxToolSteps(),
      showCostEstimates: this.getShowCostEstimates(),
      toggleShortcut: this.getToggleShortcut(),
      providers: providerStore.listSummaries(),
      activeProviderId: providerStore.getActiveProviderId(),
      taskRouting: providerStore.getTaskRouting(),
      effortByProvider: providerStore.getEffortByProvider(),
      context,
      theme: readZoteroTheme(this.win),
    });
  }

  private pushContext(force: boolean): void {
    const context = detectReadingContext(this.win);
    const serialized = JSON.stringify(context);
    if (!force && serialized === this.lastContextKey) {
      return;
    }
    this.lastContextKey = serialized;
    for (const slot of this.slots.values()) {
      if (slot.uiReady) {
        this.postToSlot(slot, {
          channel: BRIDGE_CHANNEL,
          type: "host:contextUpdated",
          context,
        });
      }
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
    if (this.pendingMention) {
      const mentionPayload = this.pendingMention;
      this.pendingMention = null;
      this.postToSlot(slot, {
        channel: BRIDGE_CHANNEL,
        type: "host:attachMention",
        ...mentionPayload,
      });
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
