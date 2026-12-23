import type { BootstrapInfo } from "./addon";
import { PLUGIN_ID, PLUGIN_NAME } from "./core/config";
import { combineAnnotationTextAndComment } from "./core/dropParser";
import { isPrismOwnedWindowError } from "./core/errorReporter";
import {
  resolveUiLocale,
  sanitizeUiLocalePreference,
  t,
  type I18nKey,
  type ResolvedUiLocale,
} from "./core/i18n";
import {
  isLibraryActionVisibleForSelection,
  parseLibraryActionsPref,
  resolveEffectiveLibraryActions,
} from "./core/libraryActions";
import {
  buildExplainSelectionPrompt,
  buildTranslateSelectionPrompt,
  parseResearchPersonaPref,
} from "./core/persona";
import type { WebAiTargetId } from "./core/types";
import { getWebAiTargetLabel, parseWebAiHandoffPref } from "./core/webAiHandoff";
import { annotationManager } from "./host/annotationManager";
import { bilingualReaderManager } from "./host/bilingualReaderManager";
import {
  chatStoreManager,
  PRISM_BRIEF_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./host/chatStore";
import { computeWorkerClient } from "./host/computeWorkerClient";
import { credentialStore } from "./host/credentialStore";
import { errorReporterHost } from "./host/errorReporterHost";
import { extractionManager } from "./host/extractionManager";
import { fieldPulseManager } from "./host/fieldPulseManager";
import { itemPaneBriefSection } from "./host/itemPaneBriefSection";
import { libraryMutationManager } from "./host/libraryMutationManager";
import { logger } from "./host/logger";
import { mcpClientManager } from "./host/mcpClientManager";
import { mcpOAuthManager } from "./host/mcpOAuthManager";
import { inboundMcpServer } from "./host/mcpServer";
import {
  buildMentionCandidateFromCollection,
  buildMentionCandidateFromItem,
} from "./host/mentionSearch";
import { paperBriefManager } from "./host/paperBriefManager";
import {
  captureAnnotationCropImage,
  captureCurrentReaderPageImage,
  type ReaderAnnotationLike,
  type ZoteroReaderLike,
} from "./host/pdfCropCapture";
import { clearPaperTextCache } from "./host/pdfTextIndex";
import { pdfOcrManager } from "./host/pdfOcrManager";
import { providerFileCacheManager } from "./host/providerFileCacheManager";
import {
  createSelectionTranslateCard,
  ensureReaderPopupStyles,
} from "./host/readerSelectionTranslatePopup";
import { semanticIndexManager } from "./host/semanticIndexManager";
import { SidebarHost } from "./host/sidebarHost";
import { skillsManager } from "./host/skillsManager";
import { ensurePdfJsSandboxGlobals } from "./host/unpdfCompat";
import { updateCheckerHost } from "./host/updateCheckerHost";
import { usageLedgerManager } from "./host/usageLedgerManager";
import {
  resolveMainWindowFromContext,
  resolveZoteroPane,
  type ZoteroLibraryViewLike,
} from "./host/zotero11Compat";
import { getPref, observePref } from "./utils/prefs";

function getHostZoteroLocale(): string {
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

function getHostResolvedLocale(): ResolvedUiLocale {
  const pref = sanitizeUiLocalePreference(getPref<string>("uiLocale", "auto"));
  return resolveUiLocale(pref, getHostZoteroLocale());
}

function applyLocalizedMenuElem(
  menuElem: Element | undefined,
  _l10nId: string,
  i18nKey: I18nKey,
): void {
  if (!menuElem) return;
  try {
    const pref = sanitizeUiLocalePreference(getPref<string>("uiLocale", "auto"));
    const resolved = resolveUiLocale(pref, getHostZoteroLocale());
    const localizedLabel = t(resolved, i18nKey);
    // Remove data-l10n-id before setting `label` synchronously so Gecko's async DOMLocalization
    // never races with macOS native menu snapshots or overwrites `<menu>` child `<menupopup>`s.
    if (menuElem.hasAttribute("data-l10n-id")) {
      menuElem.removeAttribute("data-l10n-id");
    }
    menuElem.setAttribute("label", localizedLabel);
  } catch {
    // Never break menu popup opening
  }
}

function localizePrefsPane(doc: Document | null | undefined): void {
  if (!doc) return;
  try {
    const pref = sanitizeUiLocalePreference(getPref<string>("uiLocale", "auto"));
    const locale = resolveUiLocale(pref, getHostZoteroLocale());
    const isOverride = pref !== "auto";

    const setTextEl = (id: string, l10nId: string, key: I18nKey) => {
      const el = doc.getElementById(id);
      if (!el) return;
      if (isOverride) {
        el.removeAttribute("data-l10n-id");
        el.textContent = t(locale, key);
      } else {
        el.setAttribute("data-l10n-id", l10nId);
        el.textContent = t(locale, key);
      }
    };

    const setLabelEl = (id: string, l10nId: string, key: I18nKey) => {
      const el = doc.getElementById(id);
      if (!el) return;
      const label = t(locale, key);
      if (isOverride) {
        el.removeAttribute("data-l10n-id");
      } else {
        el.setAttribute("data-l10n-id", l10nId);
      }
      el.setAttribute("label", label);
    };

    setTextEl("prism-pref-title", "prism-prefs-title", "host.prefsTitle");
    setTextEl("prism-pref-intro", "prism-prefs-intro", "host.prefsIntro");
    setTextEl("prism-pref-storage-mode-label", "prism-prefs-storage-mode", "host.prefsStorageMode");
    setLabelEl(
      "prism-pref-storage-attachment",
      "prism-prefs-storage-attachment",
      "host.prefsStorageAttachment",
    );
    setLabelEl("prism-pref-storage-note", "prism-prefs-storage-note", "host.prefsStorageNote");
    setTextEl("prism-pref-font-size-label", "prism-prefs-font-size", "host.prefsFontSize");
    setLabelEl("prism-pref-font-size-default", "prism-prefs-default-size", "host.prefsDefaultSize");
    setTextEl("prism-pref-ui-font-size-label", "prism-prefs-ui-font-size", "host.prefsUiFontSize");
    setLabelEl(
      "prism-pref-ui-font-size-default",
      "prism-prefs-default-size",
      "host.prefsDefaultSize",
    );
    setLabelEl("prism-open-settings-window", "prism-prefs-open-settings", "host.prefsOpenWindow");
    setTextEl("prism-pref-window-desc", "prism-prefs-window-desc", "host.prefsWindowDesc");

    // Sync selected menulist display labels when an active menuitem's label changed
    for (const listId of [
      "prism-pref-storage-mode",
      "prism-pref-font-size",
      "prism-pref-ui-font-size",
    ]) {
      const menulist = doc.getElementById(listId) as
        | (Element & { selectedItem?: Element | null })
        | null;
      const selectedLabel = menulist?.selectedItem?.getAttribute("label");
      if (menulist && selectedLabel) {
        menulist.setAttribute("label", selectedLabel);
      }
    }
  } catch (err) {
    logger.debug(`localizePrefsPane warning: ${String(err)}`);
  }
}

function getTranslateSelectionPrompt(): string {
  const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
  return buildTranslateSelectionPrompt(persona);
}

function getExplainSelectionPrompt(): string {
  const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
  return buildExplainSelectionPrompt(persona);
}

function resolveSelectedRegularItems(
  rawItems: Zotero.Item[] | undefined,
  maxItems?: number,
): Zotero.Item[] {
  const out: Zotero.Item[] = [];
  const seenKeys = new Set<string>();
  for (const item of rawItems ?? []) {
    if (!item || item.deleted) continue;
    const resolved =
      item.isAttachment?.() || item.isNote?.() ? (item.parentItem ?? null) : item;
    if (!resolved || resolved.deleted || !resolved.isRegularItem?.()) continue;
    if (
      resolved.hasTag?.(PRISM_CHAT_STORE_TAG) ||
      resolved.hasTag?.(PRISM_WORKSPACE_TAG) ||
      resolved.hasTag?.(PRISM_BRIEF_TAG)
    ) {
      continue;
    }
    if (seenKeys.has(resolved.key)) continue;
    seenKeys.add(resolved.key);
    out.push(resolved);
    if (typeof maxItems === "number" && out.length >= maxItems) {
      break;
    }
  }
  return out;
}

function getAddon() {
  return Zotero.Prism;
}

function getActiveMainWindow(contextOrWin?: unknown): Window | undefined {
  const addon = getAddon();
  return resolveMainWindowFromContext(contextOrWin, addon?.data.sidebarHosts.keys());
}

function getActiveSidebarHost(contextOrWin?: unknown): SidebarHost | undefined {
  const addon = getAddon();
  if (!addon) {
    return undefined;
  }
  const activeWin = getActiveMainWindow(contextOrWin);
  if (activeWin) {
    const host = addon.data.sidebarHosts.get(activeWin);
    if (host) {
      return host;
    }
  }
  return addon.data.sidebarHosts.values().next().value;
}

function getSelectedLibraryItemsForMenu(
  contextItems: Zotero.Item[] | undefined,
  eventOrNode?: unknown,
): Zotero.Item[] {
  if (contextItems && contextItems.length > 0) {
    return contextItems;
  }
  const win = getActiveMainWindow(eventOrNode);
  return resolveZoteroPane(win)?.getSelectedItems?.() ?? [];
}

function getSelectedLibraryCollectionsForMenu(eventOrNode?: unknown): {
  host: SidebarHost | undefined;
  collections: Zotero.Collection[];
  primary: Zotero.Collection | null;
} {
  const win = getActiveMainWindow(eventOrNode);
  const host = getActiveSidebarHost(win ?? eventOrNode);
  const pane = resolveZoteroPane(win);
  const cols = pane?.getSelectedCollections?.() ?? [];
  const rawSingle = cols[0] ?? pane?.getSelectedCollection?.();
  const primary = rawSingle && typeof rawSingle === "object" ? rawSingle : null;
  const collections = cols.length > 0 ? cols : primary ? [primary] : [];
  return { host, collections, primary };
}

function createReaderPopupButton(
  doc: Document,
  label: string,
  primary: boolean,
  onClick: () => void,
  options?: {
    tooltip?: string;
    onDragStart?: (e: DragEvent) => void;
    spanFull?: boolean;
  },
): HTMLButtonElement {
  ensureReaderPopupStyles(doc);
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  btn.className = `prism-popup-btn${primary ? " is-primary" : ""}${options?.spanFull ? " is-span-2" : ""}`;
  if (options?.tooltip) {
    btn.title = options.tooltip;
  }
  if (options?.onDragStart) {
    btn.draggable = true;
    // Prevent Zotero's popup dismissal handler from cancelling HTML5 drag while keeping normal click intact
    btn.addEventListener("mousedown", (e) => {
      e.stopPropagation();
    });
    btn.addEventListener("dragstart", options.onDragStart);
  }
  btn.addEventListener("click", onClick);
  return btn;
}

let startupPrefDisposers: Array<() => void> = [];
let libraryItemMenuId: string | null = null;

function registerLibraryItemContextMenu(pluginID: string): void {
  const addon = getAddon();
  if (!addon || typeof Zotero.MenuManager?.registerMenu !== "function") {
    return;
  }

  if (libraryItemMenuId) {
    try {
      Zotero.MenuManager.unregisterMenu?.(libraryItemMenuId);
    } catch (err) {
      logger.debug(`Failed to unregister previous library item menu: ${String(err)}`);
    }
    addon.data.registeredMenuIds = addon.data.registeredMenuIds.filter(
      (id) => id !== libraryItemMenuId,
    );
    libraryItemMenuId = null;
  }

  const locale = getHostResolvedLocale();
  const config = parseLibraryActionsPref(getPref<string>("libraryActions", ""));
  const actions = resolveEffectiveLibraryActions(config, locale).filter((a) => a.enabled);

  type ItemMenuEntry = NonNullable<
    Parameters<typeof Zotero.MenuManager.registerMenu<"main/library/item">>[0]["menus"]
  >[number];

  const subMenus: ItemMenuEntry[] = [];

  for (const action of actions) {
    subMenus.push({
      menuType: "menuitem",
      onShowing: (event, context) => {
        try {
          if (context.menuElem) {
            context.menuElem.removeAttribute("data-l10n-id");
            context.menuElem.setAttribute("label", action.label);
          }
          const rawItems = getSelectedLibraryItemsForMenu(context.items, context.menuElem ?? event);
          const regular = resolveSelectedRegularItems(rawItems, 2);
          const effectiveCount = regular.length > 0 ? regular.length : Math.min(rawItems.length, 2);
          context.setVisible(isLibraryActionVisibleForSelection(action, effectiveCount));
        } catch {
          // Never break menu popup opening
        }
      },
      onCommand: (event, context) => {
        const ctxNode = context.menuElem ?? event;
        const host = getActiveSidebarHost(ctxNode);
        const rawItems = getSelectedLibraryItemsForMenu(context.items, ctxNode);
        const regular = resolveSelectedRegularItems(rawItems);
        const targetItems = regular.length > 0 ? regular : rawItems;
        if (!host || targetItems.length === 0) return;
        host.runLibraryAction(action, targetItems);
      },
    });
  }

  if (actions.length > 0) {
    subMenus.push({ menuType: "separator" });
  }

  subMenus.push(
    {
      menuType: "menuitem",
      l10nID: "prism-menu-ask-item",
      onShowing: (_event, context) => {
        applyLocalizedMenuElem(context.menuElem, "prism-menu-ask-item", "host.menuAskItem");
      },
      onCommand: (event, context) => {
        getActiveSidebarHost(context.menuElem ?? event)?.open();
      },
    },
    {
      menuType: "menuitem",
      l10nID: "prism-menu-add-to-chat",
      onShowing: (_event, context) => {
        applyLocalizedMenuElem(context.menuElem, "prism-menu-add-to-chat", "host.menuAddToChat");
      },
      onCommand: (event, context) => {
        const ctxNode = context.menuElem ?? event;
        const host = getActiveSidebarHost(ctxNode);
        const items = getSelectedLibraryItemsForMenu(context.items, ctxNode);
        if (!host || items.length === 0) return;
        for (const item of items.slice(0, 15)) {
          const mention = buildMentionCandidateFromItem(item);
          if (mention) {
            host.attachMentionAndOpen(mention, { focusInput: true });
          }
        }
      },
    },
    {
      menuType: "menuitem",
      l10nID: "prism-menu-send-to-canvas",
      onShowing: (_event, context) => {
        applyLocalizedMenuElem(
          context.menuElem,
          "prism-menu-send-to-canvas",
          "host.menuSendToCanvas",
        );
      },
      onCommand: (event, context) => {
        const ctxNode = context.menuElem ?? event;
        const host = getActiveSidebarHost(ctxNode);
        const rawItems = getSelectedLibraryItemsForMenu(context.items, ctxNode);
        const regular = resolveSelectedRegularItems(rawItems, 40);
        if (!host || regular.length === 0) return;
        host.openCanvasWindow({
          source: "items",
          itemKeys: regular.map((it) => it.key),
          libraryID: regular[0]?.libraryID,
        });
      },
    },
    {
      menuType: "menuitem",
      l10nID: "prism-menu-run-vision-ocr",
      onShowing: (event, context) => {
        applyLocalizedMenuElem(
          context.menuElem,
          "prism-menu-run-vision-ocr",
          "host.menuRunVisionOcr",
        );
        try {
          const rawItems = getSelectedLibraryItemsForMenu(context.items, context.menuElem ?? event);
          const regular = resolveSelectedRegularItems(rawItems, 2);
          const effectiveCount = regular.length > 0 ? regular.length : Math.min(rawItems.length, 2);
          context.setVisible(effectiveCount === 1);
        } catch {
          // Non-fatal menu visibility guard
        }
      },
      onCommand: (event, context) => {
        const ctxNode = context.menuElem ?? event;
        const host = getActiveSidebarHost(ctxNode);
        const rawItems = getSelectedLibraryItemsForMenu(context.items, ctxNode);
        const regular = resolveSelectedRegularItems(rawItems);
        const targetItem = regular[0] ?? rawItems[0];
        if (!host || !targetItem) return;
        host.triggerVisionOcrFromLibrary(targetItem);
      },
    },
  );

  // Epic 22 (FR-22.3): Opt-in "Open in Web AI ▸" submenu inside Library Prism Actions
  const webAiCfg = parseWebAiHandoffPref(getPref<string>("webAiHandoff", ""));
  if (webAiCfg.enabled) {
    const webAiTargets: Array<{ target: WebAiTargetId; label: string }> = [
      { target: "chatgpt", label: getWebAiTargetLabel("chatgpt") },
      { target: "claude", label: getWebAiTargetLabel("claude") },
      { target: "gemini", label: getWebAiTargetLabel("gemini") },
    ];
    if (webAiCfg.customUrl) {
      webAiTargets.push({
        target: "custom",
        label: getWebAiTargetLabel("custom", webAiCfg.customName),
      });
    }
    subMenus.push({
      menuType: "submenu",
      l10nID: "prism-menu-open-web-ai",
      onShowing: (_event, context) => {
        applyLocalizedMenuElem(
          context.menuElem,
          "prism-menu-open-web-ai",
          "host.menuOpenWebAi",
        );
      },
      menus: webAiTargets.map((entry) => ({
        menuType: "menuitem" as const,
        onShowing: (_event, context) => {
          if (context.menuElem) {
            context.menuElem.removeAttribute("data-l10n-id");
            context.menuElem.setAttribute("label", entry.label);
          }
        },
        onCommand: (event, context) => {
          const ctxNode = context.menuElem ?? event;
          const host = getActiveSidebarHost(ctxNode);
          const rawItems = getSelectedLibraryItemsForMenu(context.items, ctxNode);
          const regular = resolveSelectedRegularItems(rawItems);
          const targetItems = regular.length > 0 ? regular : rawItems;
          if (!host || targetItems.length === 0) return;
          void host.openInWebAi({
            target: entry.target,
            items: targetItems,
          });
        },
      })),
    });
  }

  subMenus.push(
    { menuType: "separator" },
    {
      menuType: "menuitem",
      l10nID: "prism-menu-add-custom-action",
      onShowing: (_event, context) => {
        applyLocalizedMenuElem(
          context.menuElem,
          "prism-menu-add-custom-action",
          "host.menuAddCustomAction",
        );
      },
      onCommand: (event, context) => {
        getActiveSidebarHost(context.menuElem ?? event)?.openSettingsWindow({
          tab: "general",
          anchorId: "general-library-actions",
          openAddLibraryAction: true,
        });
      },
    },
  );

  try {
    const registeredId = Zotero.MenuManager.registerMenu({
      menuID: "prism-library-item-context",
      pluginID,
      target: "main/library/item",
      menus: [
        {
          menuType: "submenu",
          l10nID: "prism-menu-actions-submenu",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-actions-submenu",
              "host.menuActionsSubmenu",
            );
          },
          menus: subMenus,
        },
      ],
    });
    if (typeof registeredId === "string" && registeredId.length > 0) {
      libraryItemMenuId = registeredId;
      addon.data.registeredMenuIds.push(registeredId);
    }
  } catch (err) {
    logger.error(err, "Failed to register Prism Actions library submenu");
  }
}

async function onStartup(info: BootstrapInfo): Promise<void> {
  const addon = getAddon();
  if (!addon) {
    return;
  }

  const pluginID = info.id || PLUGIN_ID;
  addon.data.info = info;
  errorReporterHost.init();
  await credentialStore.init();
  providerFileCacheManager.init();
  logger.debug(`Starting ${PLUGIN_NAME} v${info.version} (${__env__})`);

  try {
    addon.data.prefPaneId = await Zotero.PreferencePanes.register({
      pluginID,
      src: `${info.rootURI}content/preferences.xhtml`,
      label: PLUGIN_NAME,
      image: `${info.rootURI}content/icons/favicon.svg`,
    });
  } catch (err) {
    logger.error(err, "Failed to register preference pane");
  }

  // Register official Zotero menus: Tools bar, Library Item right-click, Collection right-click (FR-3.1 & FR-3.4)
  if (typeof Zotero.MenuManager?.registerMenu === "function") {
    const registerSafe = (spec: Parameters<typeof Zotero.MenuManager.registerMenu>[0]) => {
      try {
        const menuId = Zotero.MenuManager.registerMenu(spec);
        if (typeof menuId === "string" && menuId.length > 0) {
          addon.data.registeredMenuIds.push(menuId);
        }
      } catch (err) {
        logger.error(err, `Failed to register menu ${spec.menuID}`);
      }
    };

    registerSafe({
      menuID: "prism-tools-toggle-sidebar",
      pluginID,
      target: "main/menubar/tools",
      menus: [
        {
          menuType: "menuitem",
          l10nID: "prism-toggle-sidebar",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(context.menuElem, "prism-toggle-sidebar", "host.toggleSidebar");
          },
          onCommand: (event, context) => {
            getActiveSidebarHost(context.menuElem ?? event)?.toggle();
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-open-slides-studio",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-open-slides-studio",
              "host.openSlidesStudio",
            );
          },
          onCommand: (event, context) => {
            getActiveSidebarHost(context.menuElem ?? event)?.openSlidesStudioWindow();
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-open-benchmark-explorer",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-open-benchmark-explorer",
              "host.openBenchmarkExplorer",
            );
          },
          onCommand: (event, context) => {
            getActiveSidebarHost(context.menuElem ?? event)?.openBenchmarkExplorerWindow();
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-open-field-pulse",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-open-field-pulse",
              "host.openFieldPulse",
            );
          },
          onCommand: (event, context) => {
            getActiveSidebarHost(context.menuElem ?? event)?.openFieldPulseWindow();
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-open-research-canvas",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-open-research-canvas",
              "host.openResearchCanvas",
            );
          },
          onCommand: (event, context) => {
            getActiveSidebarHost(context.menuElem ?? event)?.openCanvasWindow();
          },
        },
      ],
    });

    registerLibraryItemContextMenu(pluginID);
    startupPrefDisposers.push(
      observePref("libraryActions", () => {
        registerLibraryItemContextMenu(pluginID);
      }),
      observePref("webAiHandoff", () => {
        registerLibraryItemContextMenu(pluginID);
      }),
      observePref("uiLocale", () => {
        registerLibraryItemContextMenu(pluginID);
      }),
    );

    registerSafe({
      menuID: "prism-library-collection-context",
      pluginID,
      target: "main/library/collection",
      menus: [
        {
          menuType: "menuitem",
          l10nID: "prism-menu-ask-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-ask-collection",
              "host.menuAskCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            host.attachMentionAndOpen(buildMentionCandidateFromCollection(col), {
              focusInput: true,
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-collection-memory",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-collection-memory",
              "host.menuCollectionMemory",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            host.openCollectionMemoryHub({
              collectionKey: col.key,
              collectionName: col.name,
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-open-graph-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-open-graph-collection",
              "host.menuOpenGraphCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            host.openCitationGraphWindow({
              collectionKey: col.key,
              selectionMode: "collection",
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-contradictions-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-contradictions-collection",
              "host.menuContradictionsCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            host.launchContradictionRadar({
              collectionKey: col.key,
              libraryID: col.libraryID,
              sourceLabel: `Collection: ${col.name}`,
              mentions: [buildMentionCandidateFromCollection(col)],
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-research-gaps-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-research-gaps-collection",
              "host.menuResearchGapsCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            host.launchResearchGaps({
              collectionKey: col.key,
              libraryID: col.libraryID,
              sourceLabel: `Collection: ${col.name}`,
              mentions: [buildMentionCandidateFromCollection(col)],
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-upgrade-preprints-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-upgrade-preprints-collection",
              "host.menuUpgradePreprintsCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            host.launchPreprintUpgrade({
              collectionKey: col.key,
              libraryID: col.libraryID,
              sourceLabel: `Collection: ${col.name}`,
              mentions: [buildMentionCandidateFromCollection(col)],
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-reading-queue-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-reading-queue-collection",
              "host.menuReadingQueueCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            host.launchReadingQueue({
              collectionKey: col.key,
              libraryID: col.libraryID,
              sourceLabel: `Collection: ${col.name}`,
              mentions: [buildMentionCandidateFromCollection(col)],
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-highlights-outline-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-highlights-outline-collection",
              "host.menuHighlightsOutlineCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            void host.launchHighlightsOutline({
              collectionKey: col.key,
              libraryID: col.libraryID,
              sourceLabel: `Collection: ${col.name}`,
              mentions: [buildMentionCandidateFromCollection(col)],
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-benchmark-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-benchmark-collection",
              "host.menuBenchmarkCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            host.openBenchmarkExplorerWindow({
              collectionKey: col.key,
              libraryID: col.libraryID,
              sourceLabel: col.name,
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-field-pulse-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-field-pulse-collection",
              "host.menuFieldPulseCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            host.openFieldPulseWindow({
              collectionKey: col.key,
              autoScan: true,
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-canvas-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-canvas-collection",
              "host.menuCanvasCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, primary: col } = getSelectedLibraryCollectionsForMenu(
              context.menuElem ?? event,
            );
            if (!host || !col) return;
            host.openCanvasWindow({
              source: "collection",
              collectionKey: col.key,
              libraryID: col.libraryID,
              boardTitle: col.name,
            });
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-deep-research-collection",
          onShowing: (_event, context) => {
            applyLocalizedMenuElem(
              context.menuElem,
              "prism-menu-deep-research-collection",
              "host.menuDeepResearchCollection",
            );
          },
          onCommand: (event, context) => {
            const { host, collections: validCols, primary: primaryCol } =
              getSelectedLibraryCollectionsForMenu(context.menuElem ?? event);
            if (!host || !primaryCol) return;
            host.launchDeepResearch({
              topic: validCols.length === 1 ? validCols[0]!.name : validCols.map((c) => c.name).join(" & "),
              scope: "collections_plus_web",
              collectionKeys: validCols.map((c) => c.key).filter(Boolean),
              collectionNames: validCols.map((c) => c.name).filter(Boolean),
              libraryID: primaryCol.libraryID,
            });
          },
        },
      ],
    });
  }

  // Register official Zotero Reader popup & context menu actions (FR-3.4 & FR-3.5)
  if (typeof Zotero.Reader?.registerEventListener === "function") {
    const registerReaderEvent = (type: string, handler: (event: unknown) => void) => {
      try {
        Zotero.Reader.registerEventListener(type as never, handler as never, pluginID);
        addon.data.readerEventHandlers.push({ type, handler });
      } catch (err) {
        logger.debug(`Reader event "${type}" registration skipped: ${String(err)}`);
      }
    };

    // 1. Reader Text Selection Popup: Ask Prism / Add to Chat / Explain
    const selectionHandler = (rawEvent: unknown) => {
      const event = rawEvent as {
        reader: ZoteroReaderLike;
        doc: Document;
        params: { annotation?: ReaderAnnotationLike };
        append: (node: HTMLElement) => void;
      };
      const annotation = event.params?.annotation;
      const selectedText = combineAnnotationTextAndComment(annotation?.text, annotation?.comment);
      const isArea = annotation?.type === "image" || annotation?.annotationType === "image";
      if (!selectedText && !isArea) {
        return;
      }

      const locale = getHostResolvedLocale();
      ensureReaderPopupStyles(event.doc);
      const root = event.doc.createElement("div");
      root.className = "prism-reader-popup-root";
      const row = event.doc.createElement("div");
      row.className = "prism-popup-actions-grid";

      if (isArea && annotation) {
        let cachedCrop: Awaited<ReturnType<typeof captureAnnotationCropImage>> = null;
        void captureAnnotationCropImage(event.reader, annotation).then((crop) => {
          cachedCrop = crop;
        });
        const onAreaDragStart = (dragEvent: DragEvent) => {
          const dt = dragEvent.dataTransfer;
          if (!dt) return;
          dt.effectAllowed = "copyMove";
          const rawAttachment = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
          const attachment = rawAttachment || null;
          const payload = cachedCrop
            ? {
                kind: "image_crop",
                mimeType: cachedCrop.mimeType,
                dataBase64: cachedCrop.dataBase64,
                name: cachedCrop.caption || cachedCrop.name,
                caption: cachedCrop.caption,
                pdfCropRef: cachedCrop.pdfCropRef,
                attachmentKey: attachment?.key ?? null,
              }
            : {
                kind: "image_crop",
                annotationKey:
                  (annotation as { key?: string; id?: string }).key ??
                  (annotation as { id?: string }).id,
                attachmentKey: attachment?.key ?? null,
                pageIndex: annotation.position?.pageIndex,
                rects: annotation.position?.rects,
              };
          dt.setData("application/x-prism-annotation", JSON.stringify(payload));
          dt.setData("text/plain", cachedCrop?.name ?? "Framed PDF figure");
        };

        row.appendChild(
          createReaderPopupButton(
            event.doc,
            t(locale, "host.readerAskPrism"),
            true,
            () => {
              void (async () => {
                const crop = cachedCrop ?? (await captureAnnotationCropImage(event.reader, annotation));
                if (crop) {
                  getActiveSidebarHost(event.doc)?.attachMediaAndOpen(crop);
                }
              })();
            },
            {
              tooltip: t(locale, "host.readerDragTooltip"),
              onDragStart: onAreaDragStart,
            },
          ),
        );
        row.appendChild(
          createReaderPopupButton(event.doc, t(locale, "host.readerXRayExplain"), false, () => {
            void (async () => {
              const crop = cachedCrop ?? (await captureAnnotationCropImage(event.reader, annotation));
              if (crop) {
                const rawAtt = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
                const att = rawAtt || null;
                const itemKey = att?.parentItem?.key ?? att?.key ?? null;
                const pageNumber =
                  typeof crop.pdfCropRef?.pageIndex === "number"
                    ? crop.pdfCropRef.pageIndex + 1
                    : typeof annotation.position?.pageIndex === "number"
                      ? annotation.position.pageIndex + 1
                      : null;
                getActiveSidebarHost(event.doc)?.startXRayFromReader({
                  ...crop,
                  itemKey,
                  pageNumber,
                  kindHint: "auto",
                });
              }
            })();
          }),
        );
        row.appendChild(
          createReaderPopupButton(
            event.doc,
            t(locale, "host.readerExplainFigure"),
            false,
            () => {
              void (async () => {
                const crop =
                  cachedCrop ?? (await captureAnnotationCropImage(event.reader, annotation));
                if (crop) {
                  getActiveSidebarHost(event.doc)?.attachMediaAndOpen({
                    ...crop,
                    autoPrompt: t(locale, "host.readerExplainFigurePrompt"),
                    sendImmediately: false,
                  });
                }
              })();
            },
            { spanFull: true },
          ),
        );
      } else if (selectedText) {
        const makePayload = (autoPrompt?: string) => {
          const rawAttachment = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
          const attachment = rawAttachment || null;
          const parentKey = attachment?.parentItem?.key ?? attachment?.key ?? null;
          const paperTitle = String(
            attachment?.parentItem?.getField?.("title") ?? attachment?.getField?.("title") ?? "",
          ).trim();
          const pageIdx = annotation?.position?.pageIndex;
          return {
            text: selectedText,
            pageNumber: typeof pageIdx === "number" ? pageIdx + 1 : null,
            itemKey: parentKey,
            attachmentKey: attachment?.key ?? null,
            paperTitle: paperTitle || undefined,
            autoPrompt,
          };
        };

        row.appendChild(
          createReaderPopupButton(
            event.doc,
            t(locale, "host.readerAskPrism"),
            true,
            () => {
              getActiveSidebarHost(event.doc)?.attachSelectionAndOpen({
                ...makePayload(),
                focusInput: true,
              });
            },
            {
              tooltip: t(locale, "host.readerDragTooltip"),
              onDragStart: (dragEvent) => {
                const dt = dragEvent.dataTransfer;
                if (!dt) return;
                dt.effectAllowed = "copyMove";
                const info = makePayload();
                dt.setData(
                  "application/x-prism-annotation",
                  JSON.stringify({
                    kind: "text",
                    text: info.text,
                    pageNumber: info.pageNumber ?? undefined,
                    paperTitle: info.paperTitle,
                    itemKey: info.itemKey ?? undefined,
                  }),
                );
                dt.setData("text/plain", info.text);
              },
            },
          ),
        );
        row.appendChild(
          createReaderPopupButton(
            event.doc,
            t(locale, "host.readerExplainSelection"),
            false,
            () => {
              getActiveSidebarHost(event.doc)?.attachSelectionAndOpen({
                ...makePayload(getExplainSelectionPrompt()),
                sendImmediately: true,
              });
            },
            {
              tooltip: t(locale, "host.readerExplainSelectionTooltip"),
            },
          ),
        );
        // Instant auto-translation card in Zotero Reader's text selection popup
        if (bilingualReaderManager.getConfig().selectionPopupAutoTranslate !== false) {
          const rawAttachment = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
          const attachment = rawAttachment || null;
          const pageIdx = annotation?.position?.pageIndex;
          const card = createSelectionTranslateCard({
            doc: event.doc,
            rawText: selectedText,
            locale,
            itemKey: attachment?.parentItem?.key ?? attachment?.key ?? null,
            attachmentKey: attachment?.key ?? null,
            libraryID: attachment?.libraryID,
            pageNumber: typeof pageIdx === "number" ? pageIdx + 1 : null,
            getMainWindow: () => getActiveMainWindow(event.doc),
            getProviderRuntime: () => getActiveSidebarHost(event.doc)?.getProviderRuntimeForHost(),
          });
          if (card) {
            root.appendChild(card);
          }
        }

        // Epic 22 (FR-22.3): Opt-in "Open in Web AI" target picker in Reader text selection popup
        const readerWebAiCfg = parseWebAiHandoffPref(getPref<string>("webAiHandoff", ""));
        const webAiEnabled = Boolean(readerWebAiCfg.enabled);

        row.appendChild(
          createReaderPopupButton(
            event.doc,
            t(locale, "bilingual.popupChatTranslateBtn"),
            false,
            () => {
              getActiveSidebarHost(event.doc)?.attachSelectionAndOpen({
                ...makePayload(getTranslateSelectionPrompt()),
                sendImmediately: true,
              });
            },
            {
              tooltip: t(locale, "host.menuTranslateSelection"),
              spanFull: !webAiEnabled,
            },
          ),
        );

        let webAiTray: HTMLDivElement | null = null;
        if (webAiEnabled) {
          webAiTray = event.doc.createElement("div");
          webAiTray.className = "prism-popup-webai-tray";
          webAiTray.addEventListener("mousedown", (e) => e.stopPropagation());
          webAiTray.addEventListener("pointerdown", (e) => e.stopPropagation());
          const targetItems: Array<{ id: WebAiTargetId; label: string }> = [
            { id: "chatgpt", label: getWebAiTargetLabel("chatgpt") },
            { id: "claude", label: getWebAiTargetLabel("claude") },
            { id: "gemini", label: getWebAiTargetLabel("gemini") },
          ];
          if (readerWebAiCfg.customUrl) {
            targetItems.push({
              id: "custom",
              label: getWebAiTargetLabel("custom", readerWebAiCfg.customName),
            });
          }
          for (const tgt of targetItems) {
            webAiTray.appendChild(
              createReaderPopupButton(event.doc, tgt.label, false, () => {
                const info = makePayload();
                void getActiveSidebarHost(event.doc)?.openInWebAi({
                  target: tgt.id,
                  itemKeys: info.itemKey ? [info.itemKey] : undefined,
                  selectedText: info.text,
                  pageNumber: info.pageNumber,
                });
              }),
            );
          }

          let expanded = false;
          const webAiToggleBtn = createReaderPopupButton(
            event.doc,
            `${t(locale, "bilingual.popupWebAiBtn")} ▾`,
            false,
            () => {
              expanded = !expanded;
              webAiTray?.classList.toggle("is-open", expanded);
            },
            {
              tooltip: t(locale, "host.menuOpenWebAi"),
            },
          );
          webAiToggleBtn.addEventListener("mousedown", (e) => {
            e.stopPropagation();
          });
          webAiToggleBtn.addEventListener("pointerdown", (e) => {
            e.stopPropagation();
          });
          row.appendChild(webAiToggleBtn);
        }

        root.appendChild(row);
        if (webAiTray) {
          root.appendChild(webAiTray);
        }
        event.append(root);
        return;
      }

      root.appendChild(row);
      event.append(root);
    };
    registerReaderEvent("renderTextSelectionPopup", selectionHandler);
    addon.data.readerSelectionHandler = selectionHandler;

    // 2. Reader Annotation Popup (clicking any saved PDF highlight OR area figure/table crop!)
    const annotationPopupHandler = (rawEvent: unknown) => {
      const event = rawEvent as {
        reader: ZoteroReaderLike;
        doc: Document;
        params: { annotation?: ReaderAnnotationLike };
        append: (node: HTMLElement) => void;
      };
      const annotation = event.params?.annotation;
      if (!annotation) return;

      const isArea = annotation.type === "image" || annotation.annotationType === "image";
      const annText = combineAnnotationTextAndComment(annotation.text, annotation.comment);
      if (!isArea && !annText) return;

      const locale = getHostResolvedLocale();
      ensureReaderPopupStyles(event.doc);
      const root = event.doc.createElement("div");
      root.className = "prism-reader-popup-root";
      const row = event.doc.createElement("div");
      row.className = "prism-popup-actions-grid";

      if (isArea) {
        let cachedCrop: Awaited<ReturnType<typeof captureAnnotationCropImage>> = null;
        void captureAnnotationCropImage(event.reader, annotation).then((crop) => {
          cachedCrop = crop;
        });
        const onAreaDragStart = (dragEvent: DragEvent) => {
          const dt = dragEvent.dataTransfer;
          if (!dt) return;
          dt.effectAllowed = "copyMove";
          const rawAttachment = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
          const attachment = rawAttachment || null;
          const payload = cachedCrop
            ? {
                kind: "image_crop",
                mimeType: cachedCrop.mimeType,
                dataBase64: cachedCrop.dataBase64,
                name: cachedCrop.caption || cachedCrop.name,
                caption: cachedCrop.caption,
                pdfCropRef: cachedCrop.pdfCropRef,
                attachmentKey: attachment?.key ?? null,
              }
            : {
                kind: "image_crop",
                annotationKey:
                  (annotation as { key?: string; id?: string }).key ??
                  (annotation as { id?: string }).id,
                attachmentKey: attachment?.key ?? null,
                pageIndex: annotation.position?.pageIndex,
                rects: annotation.position?.rects,
              };
          dt.setData("application/x-prism-annotation", JSON.stringify(payload));
          dt.setData("text/plain", cachedCrop?.name ?? "Framed PDF figure");
        };

        row.appendChild(
          createReaderPopupButton(
            event.doc,
            t(locale, "host.readerAskPrism"),
            true,
            () => {
              void (async () => {
                const crop = cachedCrop ?? (await captureAnnotationCropImage(event.reader, annotation));
                if (crop) {
                  getActiveSidebarHost(event.doc)?.attachMediaAndOpen(crop);
                }
              })();
            },
            {
              tooltip: t(locale, "host.readerDragTooltip"),
              onDragStart: onAreaDragStart,
            },
          ),
        );
        row.appendChild(
          createReaderPopupButton(event.doc, t(locale, "host.readerXRayExplain"), false, () => {
            void (async () => {
              const crop = cachedCrop ?? (await captureAnnotationCropImage(event.reader, annotation));
              if (crop) {
                const rawAtt = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
                const att = rawAtt || null;
                const itemKey = att?.parentItem?.key ?? att?.key ?? null;
                const pageNumber =
                  typeof crop.pdfCropRef?.pageIndex === "number"
                    ? crop.pdfCropRef.pageIndex + 1
                    : typeof annotation.position?.pageIndex === "number"
                      ? annotation.position.pageIndex + 1
                      : null;
                getActiveSidebarHost(event.doc)?.startXRayFromReader({
                  ...crop,
                  itemKey,
                  pageNumber,
                  kindHint: "auto",
                });
              }
            })();
          }),
        );
        row.appendChild(
          createReaderPopupButton(
            event.doc,
            t(locale, "host.readerExplainFigure"),
            false,
            () => {
              void (async () => {
                const crop =
                  cachedCrop ?? (await captureAnnotationCropImage(event.reader, annotation));
                if (crop) {
                  getActiveSidebarHost(event.doc)?.attachMediaAndOpen({
                    ...crop,
                    autoPrompt: t(locale, "host.readerExplainCropPrompt"),
                    sendImmediately: false,
                  });
                }
              })();
            },
            { spanFull: true },
          ),
        );
      } else {
        const buildQuoteMeta = () => {
          const rawAttachment = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
          const attachment = rawAttachment || null;
          const parentKey = attachment?.parentItem?.key ?? attachment?.key ?? null;
          const paperTitle = String(
            attachment?.parentItem?.getField?.("title") ?? attachment?.getField?.("title") ?? "",
          ).trim();
          const pageIdx = annotation.position?.pageIndex;
          const rawAnnCompat = annotation as typeof annotation & {
            color?: string;
            type?: string;
          };
          return {
            text: annText,
            pageNumber: typeof pageIdx === "number" ? pageIdx + 1 : null,
            itemKey: parentKey,
            attachmentKey: attachment?.key ?? null,
            sourceKind: "annotation" as const,
            annotationKey: annotation.key || undefined,
            annotationColor: rawAnnCompat.color || undefined,
            annotationType: rawAnnCompat.type || undefined,
            comment: annotation.comment?.trim() || undefined,
            paperTitle: paperTitle || undefined,
          };
        };
        row.appendChild(
          createReaderPopupButton(
            event.doc,
            t(locale, "host.readerAskPrism"),
            true,
            () => {
              getActiveSidebarHost(event.doc)?.attachSelectionAndOpen({
                ...buildQuoteMeta(),
                focusInput: true,
              });
            },
            {
              tooltip: t(locale, "host.readerDragTooltip"),
              onDragStart: (dragEvent) => {
                const dt = dragEvent.dataTransfer;
                if (!dt) return;
                dt.effectAllowed = "copyMove";
                const info = buildQuoteMeta();
                dt.setData(
                  "application/x-prism-annotation",
                  JSON.stringify({
                    kind: "text",
                    text: info.text,
                    pageNumber: info.pageNumber ?? undefined,
                    paperTitle: info.paperTitle,
                    itemKey: info.itemKey ?? undefined,
                  }),
                );
                dt.setData("text/plain", info.text);
              },
            },
          ),
        );
        row.appendChild(
          createReaderPopupButton(
            event.doc,
            t(locale, "host.readerExplainSelection"),
            false,
            () => {
              getActiveSidebarHost(event.doc)?.attachSelectionAndOpen({
                ...buildQuoteMeta(),
                autoPrompt: getExplainSelectionPrompt(),
                sendImmediately: true,
              });
            },
            {
              tooltip: t(locale, "host.readerExplainSelectionTooltip"),
            },
          ),
        );

        const rawAttachment = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
        const attachment = rawAttachment || null;
        const annPageIdx = annotation.position?.pageIndex;
        const annCardParams = {
          doc: event.doc,
          rawText: annotation.text?.trim() || annText,
          locale,
          itemKey: attachment?.parentItem?.key ?? attachment?.key ?? null,
          attachmentKey: attachment?.key ?? null,
          libraryID: attachment?.libraryID,
          pageNumber: typeof annPageIdx === "number" ? annPageIdx + 1 : null,
          annotationKey: annotation.key || null,
          getMainWindow: () => getActiveMainWindow(event.doc),
          getProviderRuntime: () => getActiveSidebarHost(event.doc)?.getProviderRuntimeForHost(),
        };

        const autoTranslateAnn = Boolean(bilingualReaderManager.getConfig().annotationPopupAutoTranslate);
        const aiTranslateBtn = createReaderPopupButton(
          event.doc,
          t(locale, "bilingual.popupChatTranslateBtn"),
          false,
          () => {
            getActiveSidebarHost(event.doc)?.attachSelectionAndOpen({
              ...buildQuoteMeta(),
              autoPrompt: getTranslateSelectionPrompt(),
              sendImmediately: true,
            });
          },
          {
            tooltip: t(locale, "host.menuTranslateSelection"),
            spanFull: autoTranslateAnn,
          },
        );
        row.appendChild(aiTranslateBtn);

        if (autoTranslateAnn) {
          const card = createSelectionTranslateCard(annCardParams);
          if (card) {
            root.appendChild(card);
          }
        } else {
          let mountedCard: HTMLDivElement | null = null;
          const quickBtn = createReaderPopupButton(
            event.doc,
            t(locale, "bilingual.popupQuickTranslateBtn"),
            false,
            () => {
              if (mountedCard) return;
              const card = createSelectionTranslateCard(annCardParams);
              if (card) {
                mountedCard = card;
                root.insertBefore(card, row);
                quickBtn.style.display = "none";
                aiTranslateBtn.classList.add("is-span-2");
              }
            },
            {
              tooltip: t(locale, "bilingual.popupQuickTranslateTooltip"),
            },
          );
          quickBtn.addEventListener("mousedown", (e) => {
            e.stopPropagation();
          });
          quickBtn.addEventListener("pointerdown", (e) => {
            e.stopPropagation();
          });
          row.appendChild(quickBtn);
        }
      }

      root.appendChild(row);
      event.append(root);
    };
    registerReaderEvent("renderAnnotationPopup", annotationPopupHandler);

    // 3. Official Zotero 7+ Reader Context Menus (View + Annotation right-click)
    const readerViewMenuHandler = (rawEvent: unknown) => {
      const event = rawEvent as {
        reader: ZoteroReaderLike;
        params?: { ids?: string[] };
        append: (item: { label: string; onCommand: () => void }) => void;
      };
      if (typeof event.append !== "function") return;
      const locale = getHostResolvedLocale();

      event.append({
        label: t(locale, "host.readerAskPrism"),
        onCommand: () => {
          getActiveSidebarHost(event.reader?._iframeWindow)?.open();
        },
      });
      event.append({
        label: t(locale, "host.readerCapturePage"),
        onCommand: () => {
          const win = getActiveMainWindow(event.reader?._iframeWindow);
          if (!win) return;
          const crop = captureCurrentReaderPageImage(win);
          if (crop) {
            getActiveSidebarHost(win)?.attachMediaAndOpen({
              ...crop,
              autoPrompt: t(locale, "host.readerCapturePagePrompt"),
              sendImmediately: false,
            });
          } else {
            getActiveSidebarHost(win)?.open();
          }
        },
      });
    };
    registerReaderEvent("createViewContextMenu", readerViewMenuHandler);
    registerReaderEvent("renderContextMenu", readerViewMenuHandler);

    // 4. Official Zotero 7+ Reader Annotation Context Menu (right-click any highlight, area, added text, or note)
    const annotationContextMenuHandler = (rawEvent: unknown) => {
      const event = rawEvent as {
        reader: ZoteroReaderLike;
        params?: { ids?: string[]; currentID?: string };
        append: (item: { label: string; onCommand: () => void }) => void;
      };
      if (typeof event.append !== "function") return;
      const ids = event.params?.ids?.length
        ? event.params.ids
        : event.params?.currentID
          ? [event.params.currentID]
          : [];
      if (ids.length === 0) return;
      const locale = getHostResolvedLocale();

      const resolveAnnotationPageNumber = (annItem: Zotero.Item): number | null => {
        try {
          const rawPos = (annItem as unknown as { annotationPosition?: unknown }).annotationPosition;
          const parsedPos =
            typeof rawPos === "string" && rawPos.trim()
              ? (JSON.parse(rawPos) as { pageIndex?: unknown })
              : rawPos && typeof rawPos === "object"
                ? (rawPos as { pageIndex?: unknown })
                : null;
          if (typeof parsedPos?.pageIndex === "number" && Number.isFinite(parsedPos.pageIndex)) {
            return Math.max(1, Math.floor(parsedPos.pageIndex) + 1);
          }
        } catch {
          // Fall back to page label
        }
        const labelNum = Number.parseInt(String(annItem.annotationPageLabel ?? ""), 10);
        return Number.isFinite(labelNum) && labelNum > 0 ? labelNum : null;
      };

      const askSelectedLabel =
        ids.length > 1
          ? t(locale, "host.readerAskSelectedAnnotationsPlural", { count: ids.length })
          : t(locale, "host.readerAskSelectedAnnotation");

      event.append({
        label: askSelectedLabel,
        onCommand: () => {
          void (async () => {
            const host = getActiveSidebarHost(event.reader?._iframeWindow);
            if (!host) return;
            const rawAtt = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
            const att = rawAtt || null;
            const libId = att?.libraryID ?? Zotero.Libraries.userLibraryID;
            for (const key of ids.slice(0, 15)) {
              const annItem = await Zotero.Items.getByLibraryAndKeyAsync(libId, key);
              if (!annItem || annItem.deleted) continue;
              const annType = String(
                (annItem as unknown as { annotationType?: string }).annotationType ?? "",
              ).toLowerCase();
              if (annType === "image") {
                let parsedPos: { pageIndex?: number; rects?: number[][] } | undefined;
                try {
                  const rawPos = (annItem as unknown as { annotationPosition?: unknown })
                    .annotationPosition;
                  parsedPos =
                    typeof rawPos === "string"
                      ? (JSON.parse(rawPos) as { pageIndex?: number; rects?: number[][] })
                      : (rawPos as { pageIndex?: number; rects?: number[][] } | undefined);
                } catch {
                  parsedPos = undefined;
                }
                const crop = await captureAnnotationCropImage(event.reader, {
                  key: annItem.key,
                  type: "image",
                  comment: String(annItem.annotationComment ?? "").trim() || undefined,
                  position: parsedPos,
                });
                if (crop) {
                  host.attachMediaAndOpen(crop);
                  continue;
                }
              }
              const text = combineAnnotationTextAndComment(
                annItem.annotationText,
                annItem.annotationComment,
              );
              if (text) {
                host.attachSelectionAndOpen({
                  text,
                  pageNumber: resolveAnnotationPageNumber(annItem),
                  itemKey: att?.parentItem?.key ?? att?.key ?? null,
                  attachmentKey: att?.key ?? null,
                  sourceKind: "annotation",
                  annotationKey: annItem.key,
                  annotationColor: String(annItem.annotationColor ?? "").trim() || undefined,
                  annotationType: annType || undefined,
                  comment: String(annItem.annotationComment ?? "").trim() || undefined,
                  focusInput: true,
                });
              }
            }
          })();
        },
      });
      event.append({
        label: t(locale, "host.readerXRayExplain"),
        onCommand: () => {
          void (async () => {
            const host = getActiveSidebarHost(event.reader?._iframeWindow);
            if (!host) return;
            const rawAtt = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
            const att = rawAtt || null;
            const libId = att?.libraryID ?? Zotero.Libraries.userLibraryID;
            const itemKey = att?.parentItem?.key ?? att?.key ?? null;
            const firstKey = ids[0];
            if (!firstKey) return;
            const annItem = await Zotero.Items.getByLibraryAndKeyAsync(libId, firstKey);
            if (!annItem || annItem.deleted) return;
            const annType = String(
              (annItem as unknown as { annotationType?: string }).annotationType ?? "",
            ).toLowerCase();
            if (annType === "image") {
              let parsedPos: { pageIndex?: number; rects?: number[][] } | undefined;
              try {
                const rawPos = (annItem as unknown as { annotationPosition?: unknown })
                  .annotationPosition;
                parsedPos =
                  typeof rawPos === "string"
                    ? (JSON.parse(rawPos) as { pageIndex?: number; rects?: number[][] })
                    : (rawPos as { pageIndex?: number; rects?: number[][] } | undefined);
              } catch {
                parsedPos = undefined;
              }
              const crop = await captureAnnotationCropImage(event.reader, {
                key: annItem.key,
                type: "image",
                comment: String(annItem.annotationComment ?? "").trim() || undefined,
                position: parsedPos,
              });
              if (crop) {
                host.startXRayFromReader({
                  ...crop,
                  itemKey,
                  pageNumber:
                    typeof crop.pdfCropRef?.pageIndex === "number"
                      ? crop.pdfCropRef.pageIndex + 1
                      : typeof parsedPos?.pageIndex === "number"
                        ? parsedPos.pageIndex + 1
                        : null,
                  kindHint: "auto",
                });
                return;
              }
            }
            const text = combineAnnotationTextAndComment(
              annItem.annotationText,
              annItem.annotationComment,
            );
            if (text) {
              const pageNum = Number.parseInt(String(annItem.annotationPageLabel ?? ""), 10);
              host.startXRayFromReader({
                selectedText: text,
                pageNumber: Number.isFinite(pageNum) && pageNum > 0 ? pageNum : null,
                itemKey,
                kindHint: "equation",
              });
            }
          })();
        },
      });
      event.append({
        label: t(locale, "host.menuExplainSelection"),
        onCommand: () => {
          void (async () => {
            const host = getActiveSidebarHost(event.reader?._iframeWindow);
            if (!host) return;
            const rawAtt = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
            const att = rawAtt || null;
            const libId = att?.libraryID ?? Zotero.Libraries.userLibraryID;
            const texts: string[] = [];
            let firstPage: number | null = null;
            for (const key of ids.slice(0, 5)) {
              const annItem = await Zotero.Items.getByLibraryAndKeyAsync(libId, key);
              if (!annItem || annItem.deleted) continue;
              const text = combineAnnotationTextAndComment(
                annItem.annotationText,
                annItem.annotationComment,
              );
              if (text) {
                texts.push(text);
                if (firstPage === null) {
                  const pageNum = Number.parseInt(String(annItem.annotationPageLabel ?? ""), 10);
                  if (Number.isFinite(pageNum) && pageNum > 0) {
                    firstPage = pageNum;
                  }
                }
              }
            }
            if (texts.length > 0) {
              host.attachSelectionAndOpen({
                text: texts.join("\n\n"),
                pageNumber: firstPage,
                itemKey: att?.parentItem?.key ?? att?.key ?? null,
                attachmentKey: att?.key ?? null,
                autoPrompt: getExplainSelectionPrompt(),
                sendImmediately: true,
              });
            }
          })();
        },
      });
      event.append({
        label: t(locale, "host.menuTranslateSelection"),
        onCommand: () => {
          void (async () => {
            const host = getActiveSidebarHost(event.reader?._iframeWindow);
            if (!host) return;
            const rawAtt = event.reader?.itemID ? Zotero.Items.get(event.reader.itemID) : false;
            const att = rawAtt || null;
            const libId = att?.libraryID ?? Zotero.Libraries.userLibraryID;
            const texts: string[] = [];
            let firstPage: number | null = null;
            for (const key of ids.slice(0, 5)) {
              const annItem = await Zotero.Items.getByLibraryAndKeyAsync(libId, key);
              if (!annItem || annItem.deleted) continue;
              const text = combineAnnotationTextAndComment(
                annItem.annotationText,
                annItem.annotationComment,
              );
              if (text) {
                texts.push(text);
                if (firstPage === null) {
                  const pageNum = Number.parseInt(String(annItem.annotationPageLabel ?? ""), 10);
                  if (Number.isFinite(pageNum) && pageNum > 0) {
                    firstPage = pageNum;
                  }
                }
              }
            }
            if (texts.length > 0) {
              host.attachSelectionAndOpen({
                text: texts.join("\n\n"),
                pageNumber: firstPage,
                itemKey: att?.parentItem?.key ?? att?.key ?? null,
                attachmentKey: att?.key ?? null,
                autoPrompt: getTranslateSelectionPrompt(),
                sendImmediately: true,
              });
            }
          })();
        },
      });
    };
    registerReaderEvent("createAnnotationContextMenu", annotationContextMenuHandler);
  }

  addon.data.itemPaneBriefSectionId = itemPaneBriefSection.register(pluginID, {
    getModelsByProvider: () => getActiveSidebarHost()?.getModelsByProviderSnapshot() ?? {},
    getProviderRuntime: () => getActiveSidebarHost()?.getProviderRuntimeForHost(),
    openFollowUpInPrism: (paper, sourceWin) => {
      getActiveSidebarHost(sourceWin)?.openForPaper(paper);
    },
    openSettingsProviders: (sourceWin) => {
      getActiveSidebarHost(sourceWin)?.openSettingsWindow({ tab: "providers" });
    },
  });

  semanticIndexManager.startNotifier();
  fieldPulseManager.startWeeklyScheduler();
  inboundMcpServer.syncWithPrefs();
  mcpOAuthManager.registerCallbackEndpoint();
  mcpClientManager.restoreCachedTools();
  addon.data.initialized = true;
}

async function onMainWindowLoad(win: Window): Promise<void> {
  const addon = getAddon();
  if (!addon || !addon.data.alive || !addon.markWindowLoaded(win)) {
    return;
  }

  ensurePdfJsSandboxGlobals(win);

  // Capture unhandled Prism-originated runtime errors on the Zotero main window
  // (strictly filtered to Prism bundles so unrelated Zotero/plugin errors are ignored)
  const onWinError = (event: ErrorEvent) => {
    try {
      const errObj = event.error instanceof Error ? event.error : null;
      const filename = typeof event.filename === "string" ? event.filename : "";
      const stack = errObj?.stack ?? "";
      const message = errObj?.message || event.message || "";
      if (!isPrismOwnedWindowError(filename, stack, message)) return;
      errorReporterHost.captureError({
        source: "host-window",
        name: errObj?.name || "Error",
        message,
        stack: stack || (filename ? `${filename}:${event.lineno ?? 0}:${event.colno ?? 0}` : undefined),
        context: "Unhandled Zotero main window error",
      });
    } catch {
      // Never break Zotero window error propagation
    }
  };
  const onWinUnhandledRejection = (event: PromiseRejectionEvent) => {
    try {
      const reason = event.reason;
      const errObj = reason instanceof Error ? reason : null;
      const stack = errObj?.stack ?? "";
      const message = errObj?.message ?? (typeof reason === "string" ? reason : "");
      if (!isPrismOwnedWindowError("", stack, message)) return;
      errorReporterHost.captureError({
        source: "host-window",
        name: errObj?.name || "UnhandledRejection",
        message: message || String(reason ?? "Unhandled promise rejection"),
        stack: stack || undefined,
        context: "Unhandled Zotero main window promise rejection",
      });
    } catch {
      // Never break Zotero rejection propagation
    }
  };
  win.addEventListener("error", onWinError);
  win.addEventListener("unhandledrejection", onWinUnhandledRejection);
  addon.registerWindowCleanup(win, () => {
    win.removeEventListener("error", onWinError);
    win.removeEventListener("unhandledrejection", onWinUnhandledRejection);
  });

  try {
    const xulWin = win as Window & {
      MozXULElement?: { insertFTLIfNeeded?: (ftl: string) => void };
    };
    xulWin.MozXULElement?.insertFTLIfNeeded?.("prism.ftl");
  } catch (err) {
    logger.error(err, "Failed to load prism.ftl into main window");
  }

  try {
    const sidebarHost = new SidebarHost(win);
    sidebarHost.mount();
    addon.data.sidebarHosts.set(win, sidebarHost);
  } catch (err) {
    logger.error(err, "Failed to mount Prism sidebar host");
  }
}

async function onMainWindowUnload(win: Window): Promise<void> {
  const addon = getAddon();
  if (!addon) {
    return;
  }
  addon.runWindowCleanups(win);
}

async function onLibraryViewLoad(
  win: Window,
  libraryView: ZoteroLibraryViewLike,
): Promise<void> {
  const addon = getAddon();
  if (!addon || !addon.data.alive || !win) {
    return;
  }
  const host = addon.data.sidebarHosts.get(win);
  host?.mountLibraryView(libraryView);
}

async function onLibraryViewUnload(
  win: Window,
  libraryView: ZoteroLibraryViewLike,
): Promise<void> {
  const addon = getAddon();
  if (!addon || !win) {
    return;
  }
  const host = addon.data.sidebarHosts.get(win);
  host?.unmountLibraryView(libraryView);
}

function onShutdown(): void {
  const addon = getAddon();
  if (!addon) {
    return;
  }

  logger.debug(`Shutting down ${PLUGIN_NAME}`);
  addon.data.alive = false;
  addon.data.initialized = false;

  // Tear down per-window SidebarHosts first so in-flight streams abort cleanly before flushing stores
  const allWindows = new Set<Window>([
    ...addon.data.windowCleanups.keys(),
    ...addon.data.sidebarHosts.keys(),
    ...addon.data.loadedWindows.values(),
  ]);
  for (const win of allWindows) {
    addon.runWindowCleanups(win);
  }

  extractionManager.cancelActiveRun();
  fieldPulseManager.destroy();
  semanticIndexManager.destroy();
  inboundMcpServer.destroy();
  mcpOAuthManager.destroy();
  mcpClientManager.destroy();
  computeWorkerClient.terminate();
  chatStoreManager.destroy();
  libraryMutationManager.destroy();
  annotationManager.destroy();
  skillsManager.destroy();
  updateCheckerHost.destroy();
  usageLedgerManager.destroy();
  clearPaperTextCache();
  bilingualReaderManager.cancelAll();
  pdfOcrManager.destroy();
  itemPaneBriefSection.unregister();
  addon.data.itemPaneBriefSectionId = null;
  paperBriefManager.destroy();
  providerFileCacheManager.flushAndDestroy();
  credentialStore.resetCache();
  errorReporterHost.destroy();

  for (const entry of addon.data.readerEventHandlers) {
    try {
      Zotero.Reader?.unregisterEventListener?.(entry.type as never, entry.handler as never);
    } catch (err) {
      logger.error(err, `Failed to unregister reader event "${entry.type}"`);
    }
  }
  addon.data.readerEventHandlers = [];
  addon.data.readerSelectionHandler = null;

  for (const dispose of startupPrefDisposers) {
    try {
      dispose();
    } catch {
      // Ignore pref observer cleanup failure
    }
  }
  startupPrefDisposers = [];
  libraryItemMenuId = null;

  for (const menuId of addon.data.registeredMenuIds) {
    try {
      Zotero.MenuManager?.unregisterMenu?.(menuId);
    } catch (err) {
      logger.error(err, `Failed to unregister menu ${menuId}`);
    }
  }
  addon.data.registeredMenuIds = [];

  if (addon.data.prefPaneId) {
    try {
      Zotero.PreferencePanes?.unregister?.(addon.data.prefPaneId);
    } catch (err) {
      logger.error(err, "Failed to unregister preference pane");
    }
    addon.data.prefPaneId = null;
  }
}

function onPrefsEvent(event: string, data: { window: Window }): void {
  logger.debug(`Prefs event: ${event}`);
  if (event === "load" && data?.window) {
    const prefWin = data.window;
    localizePrefsPane(prefWin.document);
    // Keep Zotero Preferences pane in sync if the user changes Prism's language while open
    const dispose = observePref("uiLocale", () => {
      if (!prefWin.closed) {
        localizePrefsPane(prefWin.document);
      }
    });
    prefWin.addEventListener(
      "unload",
      () => {
        dispose();
      },
      { once: true },
    );
  }
}

function openSettingsWindow(): void {
  getActiveSidebarHost()?.openSettingsWindow();
}

export const hooks = {
  onStartup,
  onMainWindowLoad,
  onMainWindowUnload,
  onLibraryViewLoad,
  onLibraryViewUnload,
  onShutdown,
  onPrefsEvent,
  openSettingsWindow,
};
