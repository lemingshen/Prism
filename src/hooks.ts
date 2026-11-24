import type { BootstrapInfo } from "./addon";
import { PLUGIN_ID, PLUGIN_NAME } from "./core/config";
import { annotationManager } from "./host/annotationManager";
import { chatStoreManager } from "./host/chatStore";
import { computeWorkerClient } from "./host/computeWorkerClient";
import { extractionManager } from "./host/extractionManager";
import { libraryMutationManager } from "./host/libraryMutationManager";
import { logger } from "./host/logger";
import { mcpClientManager } from "./host/mcpClientManager";
import { inboundMcpServer } from "./host/mcpServer";
import {
  buildMentionCandidateFromCollection,
  buildMentionCandidateFromItem,
} from "./host/mentionSearch";
import {
  captureAnnotationCropImage,
  captureCurrentReaderPageImage,
  type ReaderAnnotationLike,
  type ZoteroReaderLike,
} from "./host/pdfCropCapture";
import { clearPaperTextCache } from "./host/pdfTextIndex";
import { semanticIndexManager } from "./host/semanticIndexManager";
import { SidebarHost } from "./host/sidebarHost";
import { skillsManager } from "./host/skillsManager";

function getAddon() {
  return Zotero.Prism;
}

function getActiveMainWindow(): Window | undefined {
  return Zotero.getMainWindow?.() as Window | undefined;
}

function getActiveSidebarHost(): SidebarHost | undefined {
  const addon = getAddon();
  if (!addon) {
    return undefined;
  }
  const activeWin = getActiveMainWindow();
  if (activeWin) {
    const host = addon.data.sidebarHosts.get(activeWin);
    if (host) {
      return host;
    }
  }
  return addon.data.sidebarHosts.values().next().value;
}

function createReaderPopupButton(
  doc: Document,
  label: string,
  primary: boolean,
  onClick: () => void,
): HTMLButtonElement {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  btn.style.cssText = primary
    ? "padding:4px 9px;border-radius:6px;" +
      "border:1px solid var(--accent-blue30, rgba(64,114,229,0.4));" +
      "background:var(--accent-blue10, rgba(64,114,229,0.14));" +
      "color:var(--accent-blue, #4072e5);font-size:11.5px;font-weight:600;cursor:pointer;"
    : "padding:4px 8px;border-radius:6px;" +
      "border:1px solid var(--color-border, rgba(128,128,128,0.28));" +
      "background:transparent;color:inherit;font-size:11.5px;font-weight:500;cursor:pointer;";
  btn.addEventListener("click", onClick);
  return btn;
}

function createReaderDragChip(
  doc: Document,
  label: string,
  onDragStart: (e: DragEvent) => void,
): HTMLSpanElement {
  const chip = doc.createElement("span");
  chip.textContent = label;
  chip.draggable = true;
  chip.title = "Drag into Prism chat input box to attach as context";
  chip.style.cssText =
    "display:inline-flex;align-items:center;padding:4px 8px;border-radius:6px;" +
    "border:1px dashed var(--accent-blue30, rgba(64,114,229,0.45));" +
    "background:var(--fill-quinary, rgba(128,128,128,0.08));" +
    "color:inherit;font-size:11.5px;font-weight:500;cursor:grab;user-select:none;";
  chip.addEventListener("dragstart", onDragStart);
  return chip;
}

async function onStartup(info: BootstrapInfo): Promise<void> {
  const addon = getAddon();
  if (!addon) {
    return;
  }

  const pluginID = info.id || PLUGIN_ID;
  addon.data.info = info;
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
          onCommand: () => {
            getActiveSidebarHost()?.toggle();
          },
        },
      ],
    });

    registerSafe({
      menuID: "prism-library-item-context",
      pluginID,
      target: "main/library/item",
      menus: [
        {
          menuType: "menuitem",
          l10nID: "prism-menu-ask-item",
          onCommand: () => {
            getActiveSidebarHost()?.open();
          },
        },
        {
          menuType: "menuitem",
          l10nID: "prism-menu-add-to-chat",
          onCommand: () => {
            const win = getActiveMainWindow() as
              | (Window & { ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] } })
              | undefined;
            const host = getActiveSidebarHost();
            const items = win?.ZoteroPane?.getSelectedItems?.() ?? [];
            if (!host || items.length === 0) return;
            for (const item of items.slice(0, 5)) {
              const mention = buildMentionCandidateFromItem(item);
              if (mention) {
                host.attachMentionAndOpen(mention, { focusInput: true });
              }
            }
          },
        },
      ],
    });

    registerSafe({
      menuID: "prism-library-collection-context",
      pluginID,
      target: "main/library/collection",
      menus: [
        {
          menuType: "menuitem",
          l10nID: "prism-menu-ask-collection",
          onCommand: () => {
            const win = getActiveMainWindow() as
              | (Window & {
                  ZoteroPane?: {
                    getSelectedCollections?: () => Zotero.Collection[];
                    getSelectedCollection?: () => Zotero.Collection | false | null;
                  };
                })
              | undefined;
            const host = getActiveSidebarHost();
            const col =
              win?.ZoteroPane?.getSelectedCollections?.()?.[0] ??
              win?.ZoteroPane?.getSelectedCollection?.();
            if (!host || !col || typeof col !== "object") return;
            host.attachMentionAndOpen(buildMentionCandidateFromCollection(col), {
              focusInput: true,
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
      const selectedText = annotation?.text?.trim();
      const isArea = annotation?.type === "image" || annotation?.annotationType === "image";
      if (!selectedText && !isArea) {
        return;
      }

      const row = event.doc.createElement("div");
      row.style.cssText = "display:flex;align-items:center;gap:6px;margin-top:6px;flex-wrap:wrap;";

      if (isArea && annotation) {
        let cachedCrop: Awaited<ReturnType<typeof captureAnnotationCropImage>> = null;
        void captureAnnotationCropImage(event.reader, annotation).then((crop) => {
          cachedCrop = crop;
        });
        row.appendChild(
          createReaderPopupButton(event.doc, "Explain figure/table", true, () => {
            void (async () => {
              const crop = cachedCrop ?? (await captureAnnotationCropImage(event.reader, annotation));
              if (crop) {
                getActiveSidebarHost()?.attachMediaAndOpen({
                  ...crop,
                  autoPrompt: "Explain this figure, table, or equation in detail.",
                  sendImmediately: false,
                });
              }
            })();
          }),
        );
        row.appendChild(
          createReaderPopupButton(event.doc, "Add to Chat", false, () => {
            void (async () => {
              const crop = cachedCrop ?? (await captureAnnotationCropImage(event.reader, annotation));
              if (crop) {
                getActiveSidebarHost()?.attachMediaAndOpen(crop);
              }
            })();
          }),
        );
        row.appendChild(
          createReaderDragChip(event.doc, "⋮⋮ Drag to Chat", (dragEvent) => {
            const dt = dragEvent.dataTransfer;
            if (!dt) return;
            dt.effectAllowed = "copy";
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
                  annotationKey: (annotation as { key?: string; id?: string }).key ?? (annotation as { id?: string }).id,
                  attachmentKey: attachment?.key ?? null,
                  pageIndex: annotation.position?.pageIndex,
                  rects: annotation.position?.rects,
                };
            dt.setData("application/x-prism-annotation", JSON.stringify(payload));
            dt.setData("text/plain", cachedCrop?.name ?? "Framed PDF figure");
          }),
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
          createReaderPopupButton(event.doc, "Ask Prism", true, () => {
            getActiveSidebarHost()?.attachSelectionAndOpen(makePayload());
          }),
        );
        row.appendChild(
          createReaderPopupButton(event.doc, "Add to Chat", false, () => {
            getActiveSidebarHost()?.attachSelectionAndOpen({
              ...makePayload(),
              focusInput: false,
            });
          }),
        );
        row.appendChild(
          createReaderDragChip(event.doc, "⋮⋮ Drag to Chat", (dragEvent) => {
            const dt = dragEvent.dataTransfer;
            if (!dt) return;
            dt.effectAllowed = "copy";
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
          }),
        );
      }

      event.append(row);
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
      const annText = annotation.text?.trim() || annotation.comment?.trim() || "";
      if (!isArea && !annText) return;

      const row = event.doc.createElement("div");
      row.style.cssText = "display:flex;align-items:center;gap:6px;margin-top:6px;flex-wrap:wrap;";

      if (isArea) {
        let cachedCrop: Awaited<ReturnType<typeof captureAnnotationCropImage>> = null;
        void captureAnnotationCropImage(event.reader, annotation).then((crop) => {
          cachedCrop = crop;
        });
        row.appendChild(
          createReaderPopupButton(event.doc, "Explain figure/table", true, () => {
            void (async () => {
              const crop = cachedCrop ?? (await captureAnnotationCropImage(event.reader, annotation));
              if (crop) {
                getActiveSidebarHost()?.attachMediaAndOpen({
                  ...crop,
                  autoPrompt: "Explain this cropped figure, table, or equation in detail.",
                  sendImmediately: false,
                });
              }
            })();
          }),
        );
        row.appendChild(
          createReaderPopupButton(event.doc, "Add to Chat", false, () => {
            void (async () => {
              const crop = cachedCrop ?? (await captureAnnotationCropImage(event.reader, annotation));
              if (crop) {
                getActiveSidebarHost()?.attachMediaAndOpen(crop);
              }
            })();
          }),
        );
        row.appendChild(
          createReaderDragChip(event.doc, "⋮⋮ Drag to Chat", (dragEvent) => {
            const dt = dragEvent.dataTransfer;
            if (!dt) return;
            dt.effectAllowed = "copy";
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
                  annotationKey: (annotation as { key?: string; id?: string }).key ?? (annotation as { id?: string }).id,
                  attachmentKey: attachment?.key ?? null,
                  pageIndex: annotation.position?.pageIndex,
                  rects: annotation.position?.rects,
                };
            dt.setData("application/x-prism-annotation", JSON.stringify(payload));
            dt.setData("text/plain", cachedCrop?.name ?? "Framed PDF figure");
          }),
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
          return {
            text: annText,
            pageNumber: typeof pageIdx === "number" ? pageIdx + 1 : null,
            itemKey: parentKey,
            attachmentKey: attachment?.key ?? null,
            paperTitle: paperTitle || undefined,
          };
        };
        row.appendChild(
          createReaderPopupButton(event.doc, "Ask Prism", true, () => {
            getActiveSidebarHost()?.attachSelectionAndOpen(buildQuoteMeta());
          }),
        );
        row.appendChild(
          createReaderDragChip(event.doc, "⋮⋮ Drag to Chat", (dragEvent) => {
            const dt = dragEvent.dataTransfer;
            if (!dt) return;
            dt.effectAllowed = "copy";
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
          }),
        );
      }

      event.append(row);
    };
    registerReaderEvent("renderAnnotationPopup", annotationPopupHandler);

    // 3. Reader Right-Click Context Menu: Ask Prism / Explain figure/table on current page
    const readerContextMenuHandler = (rawEvent: unknown) => {
      const event = rawEvent as {
        reader: ZoteroReaderLike;
        params?: { ids?: string[] };
        append: (item: { label: string; onCommand: () => void }) => void;
      };
      if (typeof event.append !== "function") return;

      event.append({
        label: "Ask Prism",
        onCommand: () => {
          getActiveSidebarHost()?.open();
        },
      });
      event.append({
        label: "Explain figure/table (capture page)",
        onCommand: () => {
          const win = getActiveMainWindow();
          if (!win) return;
          const crop = captureCurrentReaderPageImage(win);
          if (crop) {
            getActiveSidebarHost()?.attachMediaAndOpen({
              ...crop,
              autoPrompt: "Explain the key figure, table, or equation on this page.",
              sendImmediately: false,
            });
          } else {
            getActiveSidebarHost()?.open();
          }
        },
      });
    };
    registerReaderEvent("renderContextMenu", readerContextMenuHandler);
  }

  semanticIndexManager.startNotifier();
  inboundMcpServer.syncWithPrefs();
  mcpClientManager.restoreCachedTools();
  addon.data.initialized = true;
}

async function onMainWindowLoad(win: Window): Promise<void> {
  const addon = getAddon();
  if (!addon || !addon.data.alive || !addon.markWindowLoaded(win)) {
    return;
  }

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
  semanticIndexManager.destroy();
  inboundMcpServer.destroy();
  mcpClientManager.destroy();
  computeWorkerClient.terminate();
  chatStoreManager.destroy();
  libraryMutationManager.destroy();
  annotationManager.destroy();
  skillsManager.destroy();
  clearPaperTextCache();

  for (const entry of addon.data.readerEventHandlers) {
    try {
      Zotero.Reader?.unregisterEventListener?.(entry.type as never, entry.handler as never);
    } catch (err) {
      logger.error(err, `Failed to unregister reader event "${entry.type}"`);
    }
  }
  addon.data.readerEventHandlers = [];
  addon.data.readerSelectionHandler = null;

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

function onPrefsEvent(event: string, _data: { window: Window }): void {
  logger.debug(`Prefs event: ${event}`);
}

function openSettingsWindow(): void {
  getActiveSidebarHost()?.openSettingsWindow();
}

export const hooks = {
  onStartup,
  onMainWindowLoad,
  onMainWindowUnload,
  onShutdown,
  onPrefsEvent,
  openSettingsWindow,
};
