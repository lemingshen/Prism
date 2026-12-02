/**
 * Device-local Global Chat Search Index Manager (Epic 12: FR-12.4).
 * Persists a lightweight search index at `<ZoteroProfileDir>/prism-cache/chat-search-index.json`
 * (never synced via WebDAV), updates incrementally on chat save/load/delete, and supports
 * full on-demand rebuild across both local cached stores and synced Zotero `_ai_chat_store`
 * attachments/notes.
 */

import { decodeStoreFromNoteHtmlParts } from "../core/chat/serialization";
import {
  buildGroupedChatHistory,
  createEmptyChatSearchIndex,
  getChatSearchStats,
  parseChatSearchIndex,
  removeStoreFromChatSearchIndex,
  searchChatIndex,
  upsertStoreInChatSearchIndex,
  type ChatSearchIndex,
  type ChatStoreIndexMeta,
} from "../core/chat/searchIndex";
import {
  CHAT_MEDIA_EXTS,
  collectReferencedMediaAssetIds,
  mergePaperChatStores,
  parsePaperChatStore,
} from "../core/chat/tree";
import {
  WORKSPACE_STORE_KEY,
  type ChatHistoryAttachmentFilter,
  type ChatHistoryOverview,
  type ChatHistorySortBy,
  type ChatSearchHitGroup,
  type ChatSearchScopeFilter,
  type ChatSearchStats,
  type PaperChatStore,
} from "../core/types";
import { logger } from "./logger";
import { getLocalProfileDir } from "./zoteroDbHelpers";

const PRISM_CHAT_STORE_TAG = "_ai_chat_store";
const PRISM_WORKSPACE_TAG = "_ai_research_workspace";
const PRISM_CHAT_FILENAME = "prism-chat-history.json";

interface GlobalIoUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  exists: (path: string) => Promise<boolean>;
  getChildren?: (path: string) => Promise<string[]>;
  makeDirectory: (
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
  remove?: (
    path: string,
    options?: { ignoreAbsent?: boolean; recursive?: boolean },
  ) => Promise<void>;
}

interface GlobalPathUtils {
  join: (...parts: string[]) => string;
}

function getIoUtils(): GlobalIoUtils | null {
  return (globalThis as unknown as { IOUtils?: GlobalIoUtils }).IOUtils ?? null;
}

function getPathUtils(): GlobalPathUtils | null {
  return (globalThis as unknown as { PathUtils?: GlobalPathUtils }).PathUtils ?? null;
}

interface ZoteroLibraryLike {
  libraryID: number;
  name?: string;
}

function getAllZoteroLibraries(): ZoteroLibraryLike[] {
  if (typeof Zotero === "undefined") return [];
  try {
    const libs = (
      Zotero.Libraries as unknown as { getAll?: () => ZoteroLibraryLike[] }
    ).getAll?.();
    if (Array.isArray(libs) && libs.length > 0) {
      return libs;
    }
  } catch {
    // Fallback to user library only
  }
  return [{ libraryID: Zotero.Libraries.userLibraryID }];
}

function getGroupLibraryName(libraryID: number | undefined): string | undefined {
  if (typeof Zotero === "undefined" || typeof libraryID !== "number") return undefined;
  if (libraryID === Zotero.Libraries.userLibraryID) return undefined;
  try {
    const lib = (
      Zotero.Libraries as unknown as { get?: (id: number) => ZoteroLibraryLike | null }
    ).get?.(libraryID);
    const name = typeof lib?.name === "string" ? lib.name.trim() : "";
    return name || undefined;
  } catch {
    return undefined;
  }
}

function summarizeItemMeta(
  item: Zotero.Item | null | undefined,
  storeKey: string,
): ChatStoreIndexMeta {
  if (storeKey === WORKSPACE_STORE_KEY) {
    return { paperTitle: "Research Workspace" };
  }
  if (!item || item.deleted) {
    return { paperTitle: storeKey };
  }
  const title = String(item.getField?.("title") ?? "").trim() || storeKey;
  let authorsYear: string | undefined;
  try {
    const creators = item.getCreators?.() ?? [];
    const first = creators[0]?.lastName || creators[0]?.firstName || "";
    const rawDate = String(item.getField?.("date") ?? "");
    const year = rawDate.match(/\b(19|20)\d{2}\b/)?.[0] ?? "";
    if (first && year) {
      authorsYear = creators.length > 2 ? `${first} et al. ${year}` : `${first} ${year}`;
    } else if (first) {
      authorsYear = creators.length > 2 ? `${first} et al.` : first;
    } else if (year) {
      authorsYear = year;
    }
  } catch {
    authorsYear = undefined;
  }
  const libraryID = typeof item.libraryID === "number" ? item.libraryID : undefined;
  const libraryName = getGroupLibraryName(libraryID);
  return {
    paperTitle: title,
    authorsYear,
    libraryID,
    libraryName,
  };
}

async function resolveMetaForStoreKey(
  storeKey: string,
  libraryID?: number,
): Promise<ChatStoreIndexMeta> {
  if (storeKey === WORKSPACE_STORE_KEY) {
    return { paperTitle: "Research Workspace" };
  }
  if (typeof Zotero === "undefined") {
    return { paperTitle: storeKey };
  }
  try {
    const candidateLibIds: number[] = [];
    if (typeof libraryID === "number") {
      candidateLibIds.push(libraryID);
    }
    const userLibId = Zotero.Libraries.userLibraryID;
    if (!candidateLibIds.includes(userLibId)) {
      candidateLibIds.push(userLibId);
    }
    for (const lib of getAllZoteroLibraries()) {
      if (!candidateLibIds.includes(lib.libraryID)) {
        candidateLibIds.push(lib.libraryID);
      }
    }
    for (const targetLib of candidateLibIds) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(targetLib, storeKey);
      if (item && !item.deleted) {
        const regular = item.isAttachment?.() && item.parentItem ? item.parentItem : item;
        return summarizeItemMeta(regular, storeKey);
      }
    }
  } catch {
    // Fallback below
  }
  return { paperTitle: storeKey };
}

class ChatSearchIndexManager {
  private index: ChatSearchIndex | null = null;
  private loadingPromise: Promise<ChatSearchIndex> | null = null;
  private rebuildPromise: Promise<ChatSearchIndex> | null = null;
  private persistPromise: Promise<void> | null = null;
  private persistDirty = false;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private hasBootstrappedFromZotero = false;

  private getIndexFilePath(): string | null {
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!pathUtils || !profileDir) return null;
    return pathUtils.join(profileDir, "prism-cache", "chat-search-index.json");
  }

  private async ensureLoaded(options?: { allowColdRebuild?: boolean }): Promise<ChatSearchIndex> {
    if (this.index) {
      if (options?.allowColdRebuild && !this.hasBootstrappedFromZotero) {
        this.hasBootstrappedFromZotero = true;
        return this.rebuildIndexInternal({ allowRemoteDownloads: false });
      }
      return this.index;
    }
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = (async () => {
      const io = getIoUtils();
      const indexPath = this.getIndexFilePath();
      if (io && indexPath) {
        try {
          if (await io.exists(indexPath)) {
            const raw = await io.readUTF8(indexPath);
            this.index = parseChatSearchIndex(JSON.parse(raw));
            this.hasBootstrappedFromZotero = true;
            return this.index;
          }
        } catch (err) {
          logger.debug(`Failed loading local chat search index, rebuilding: ${String(err)}`);
        }
      }
      this.index = createEmptyChatSearchIndex();
      // Never block paper open/save with a synchronous multi-library full scan on cold start;
      // only run cold bootstrap when Global Search / All History explicitly opens.
      if (options?.allowColdRebuild) {
        this.hasBootstrappedFromZotero = true;
        await this.rebuildIndexInternal({ allowRemoteDownloads: false });
      }
      return this.index;
    })();

    try {
      return await this.loadingPromise;
    } finally {
      this.loadingPromise = null;
    }
  }

  private schedulePersist(): void {
    this.persistDirty = true;
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow();
    }, 2_500);
  }

  private async persistNow(): Promise<void> {
    if (this.persistPromise) {
      this.persistDirty = true;
      await this.persistPromise;
      return;
    }
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    const indexPath = this.getIndexFilePath();
    if (!io || !pathUtils || !profileDir || !indexPath || !this.index) {
      return;
    }
    this.persistDirty = false;
    const run = (async () => {
      try {
        await io.makeDirectory(pathUtils.join(profileDir, "prism-cache"), {
          ignoreExisting: true,
          createAncestors: true,
        });
        await io.writeUTF8(indexPath, JSON.stringify(this.index));
      } catch (err) {
        logger.debug(`Failed writing local chat search index: ${String(err)}`);
      }
    })();
    this.persistPromise = run;
    try {
      await run;
    } finally {
      this.persistPromise = null;
      if (this.persistDirty && !this.persistTimer) {
        this.schedulePersist();
      }
    }
  }

  /**
   * Incrementally updates a single paper/workspace store in the device-local search index.
   */
  public async indexStore(store: PaperChatStore, libraryID?: number): Promise<void> {
    try {
      const current = await this.ensureLoaded({ allowColdRebuild: false });
      const existing = current.stores[store.paperItemKey];
      const incomingSessions = Object.values(store.sessions);
      // Fast-path no-op check: avoid Zotero metadata lookups and multi-MB index disk rewrites
      // when opening a paper whose chat store is already indexed at the exact same timestamp.
      if (
        existing &&
        existing.updatedAt === store.updatedAt &&
        existing.sessions.length === incomingSessions.filter((s) => Object.keys(s.nodes).length > 0).length
      ) {
        return;
      }
      const meta = await resolveMetaForStoreKey(store.paperItemKey, libraryID);
      this.index = upsertStoreInChatSearchIndex(current, store, meta);
      this.schedulePersist();
    } catch (err) {
      logger.debug(`Non-fatal chat search index update error: ${String(err)}`);
    }
  }

  /**
   * Removes a purged paper/workspace store from the device-local search index.
   */
  public async removeStore(storeKey: string): Promise<void> {
    try {
      const current = await this.ensureLoaded({ allowColdRebuild: false });
      if (!(storeKey in current.stores)) return;
      this.index = removeStoreFromChatSearchIndex(current, storeKey);
      this.schedulePersist();
    } catch (err) {
      logger.debug(`Non-fatal chat search index remove error: ${String(err)}`);
    }
  }

  private async ensureAttachmentDownloadedForIndex(
    item: Zotero.Item,
    io: GlobalIoUtils,
    pathUtils: GlobalPathUtils,
  ): Promise<string | null> {
    const checkLocalPath = async (): Promise<string | null> => {
      try {
        const storageDir = Zotero.Attachments.getStorageDirectory(item);
        const jsonPath = pathUtils.join(storageDir.path, PRISM_CHAT_FILENAME);
        if (await io.exists(jsonPath)) return jsonPath;
      } catch {
        // Fall through to getFilePathAsync
      }
      try {
        const altPath = await item.getFilePathAsync?.();
        if (altPath && (await io.exists(altPath))) return altPath;
      } catch {
        // Not downloaded yet
      }
      return null;
    };

    const existing = await checkLocalPath();
    const syncState = (item as Zotero.Item & { attachmentSyncState?: number | string })
      .attachmentSyncState;
    const syncNs = (
      Zotero as unknown as {
        Sync?: {
          Runner?: {
            downloadFile?: (item: Zotero.Item) => Promise<unknown>;
          };
          Storage?: {
            Local?: {
              SYNC_STATE_TO_DOWNLOAD?: number;
              SYNC_STATE_FORCE_DOWNLOAD?: number;
              downloadFile?: (itemOrId: unknown) => Promise<unknown>;
              syncFile?: (itemOrId: unknown) => Promise<unknown>;
            };
          };
        };
      }
    ).Sync;
    const toDownload = syncNs?.Storage?.Local?.SYNC_STATE_TO_DOWNLOAD ?? 1;
    const forceDownload = syncNs?.Storage?.Local?.SYNC_STATE_FORCE_DOWNLOAD ?? 4;
    const needsFreshDownload =
      syncState === "to_download" ||
      syncState === "force_download" ||
      syncState === toDownload ||
      syncState === forceDownload;

    if (existing && !needsFreshDownload) return existing;

    // Support Zotero "Download files as needed" sync mode AND stale-file refresh via real API
    try {
      if (typeof syncNs?.Runner?.downloadFile === "function") {
        await syncNs.Runner.downloadFile(item).catch(() => {});
      } else if (typeof syncNs?.Storage?.Local?.downloadFile === "function") {
        try {
          await syncNs.Storage.Local.downloadFile(item.id);
        } catch {
          await syncNs.Storage.Local.downloadFile(item).catch(() => {});
        }
      } else if (typeof syncNs?.Storage?.Local?.syncFile === "function") {
        await syncNs.Storage.Local.syncFile(item).catch(() => {});
      }
    } catch {
      // Offline or sync unavailable
    }

    return (await checkLocalPath()) ?? existing;
  }

  private async removeStaleLocalCachedMedia(
    assetIds: Iterable<string>,
    io: GlobalIoUtils,
    pathUtils: GlobalPathUtils,
    profileDir: string,
  ): Promise<void> {
    if (!io.remove) return;
    const mediaDir = pathUtils.join(profileDir, "prism-cache", "media");
    const safeIds = new Set<string>();
    for (const assetId of assetIds) {
      const safeId = assetId.replace(/[^a-zA-Z0-9_-]/g, "");
      if (safeId) safeIds.add(safeId);
    }
    if (safeIds.size === 0) return;

    if (typeof io.getChildren === "function") {
      try {
        if (await io.exists(mediaDir)) {
          const children = await io.getChildren(mediaDir);
          for (const childPath of children) {
            const base = childPath.split(/[\\/]/).pop() ?? "";
            const stem = base.replace(/\.[^.]+$/, "");
            if (stem && safeIds.has(stem)) {
              await io.remove(childPath, { ignoreAbsent: true }).catch(() => {});
            }
          }
          return;
        }
      } catch {
        // Fall through to known extensions
      }
    }

    for (const safeId of safeIds) {
      for (const ext of CHAT_MEDIA_EXTS) {
        await io.remove(pathUtils.join(mediaDir, `${safeId}.${ext}`), { ignoreAbsent: true }).catch(() => {});
      }
    }
  }

  private async rebuildIndexInternal(options?: {
    allowRemoteDownloads?: boolean;
  }): Promise<ChatSearchIndex> {
    if (this.rebuildPromise) {
      return this.rebuildPromise;
    }
    const allowRemoteDownloads = options?.allowRemoteDownloads !== false;
    const run = (async (): Promise<ChatSearchIndex> => {
      const nextIndex = createEmptyChatSearchIndex();
      const io = getIoUtils();
      const pathUtils = getPathUtils();
      const profileDir = getLocalProfileDir();

      const syncedStoresByKey = new Map<
        string,
        { store: PaperChatStore; meta: ChatStoreIndexMeta }
      >();
      const syncedZoteroStoreKeys = new Set<string>();
      const hasZoteroRuntime = typeof Zotero !== "undefined";

      if (hasZoteroRuntime) {
        try {
          const libraries = getAllZoteroLibraries();
          const notesByStoreKey = new Map<
            string,
            { parent: Zotero.Item | null; storeKey: string; htmls: string[] }
          >();
          let scannedItems = 0;

          for (const lib of libraries) {
            const search = new Zotero.Search({ libraryID: lib.libraryID });
            search.addCondition("tag", "is", PRISM_CHAT_STORE_TAG);
            search.addCondition("deleted", "false");
            const ids = await search.search();

            for (const id of ids) {
              const item = Zotero.Items.get(id);
              if (!item || item.deleted) continue;
              const parent = item.parentItem ?? null;
              const isWorkspace = Boolean(parent?.hasTag?.(PRISM_WORKSPACE_TAG));
              const storeKey = isWorkspace ? WORKSPACE_STORE_KEY : (parent?.key ?? item.key);
              syncedZoteroStoreKeys.add(storeKey);

              if (item.isAttachment?.() && io && pathUtils) {
                try {
                  let targetPath: string | null = null;
                  if (allowRemoteDownloads) {
                    targetPath = await this.ensureAttachmentDownloadedForIndex(item, io, pathUtils);
                  } else {
                    try {
                      const storageDir = Zotero.Attachments.getStorageDirectory(item);
                      const jsonPath = pathUtils.join(storageDir.path, PRISM_CHAT_FILENAME);
                      if (await io.exists(jsonPath)) targetPath = jsonPath;
                    } catch {
                      // Fall through to getFilePathAsync
                    }
                    if (!targetPath) {
                      const altPath = await item.getFilePathAsync?.().catch(() => null);
                      if (altPath && (await io.exists(altPath))) targetPath = altPath;
                    }
                  }
                  if (!targetPath) continue;
                  const raw = await io.readUTF8(targetPath);
                  const store = parsePaperChatStore(JSON.parse(raw), storeKey);
                  if (store) {
                    const prev = syncedStoresByKey.get(storeKey);
                    const merged = prev ? mergePaperChatStores(prev.store, store) : store;
                    const meta = prev?.meta ?? summarizeItemMeta(parent, storeKey);
                    syncedStoresByKey.set(storeKey, { store: merged, meta });
                  }
                } catch {
                  // Skip unreadable attachment
                }
              } else if (item.isNote?.()) {
                const html = String(item.getNote?.() ?? "");
                if (html.includes("data-prism-payload")) {
                  const bucket = notesByStoreKey.get(storeKey) ?? { parent, storeKey, htmls: [] };
                  bucket.htmls.push(html);
                  notesByStoreKey.set(storeKey, bucket);
                }
              }
              scannedItems += 1;
              if (scannedItems % 6 === 0) {
                await new Promise<void>((resolve) => setTimeout(resolve, 0));
              }
            }
          }

          for (const bucket of notesByStoreKey.values()) {
            const store = decodeStoreFromNoteHtmlParts(bucket.htmls, bucket.storeKey);
            if (store) {
              const prev = syncedStoresByKey.get(bucket.storeKey);
              const merged = prev ? mergePaperChatStores(prev.store, store) : store;
              const meta = prev?.meta ?? summarizeItemMeta(bucket.parent, bucket.storeKey);
              syncedStoresByKey.set(bucket.storeKey, { store: merged, meta });
            }
          }
        } catch (err) {
          logger.debug(`Zotero chat-store tag scan skipped: ${String(err)}`);
        }
      }

      const finalStores = new Map<string, { store: PaperChatStore; meta: ChatStoreIndexMeta }>(
        syncedStoresByKey,
      );

      if (io?.getChildren && pathUtils && profileDir) {
        try {
          const storesDir = pathUtils.join(profileDir, "prism-cache", "stores");
          if (await io.exists(storesDir)) {
            const children = await io.getChildren(storesDir);
            let scannedFiles = 0;
            for (const filePath of children) {
              if (!filePath.endsWith(".json")) continue;
              try {
                const raw = await io.readUTF8(filePath);
                const parsed = JSON.parse(raw) as unknown;
                const baseName = (filePath.split(/[\\/]/).pop() ?? "").replace(/\.json$/i, "");
                const parsedObj =
                  parsed && typeof parsed === "object"
                    ? (parsed as {
                        __prismCacheWrapper?: unknown;
                        wasSynced?: unknown;
                        store?: unknown;
                      })
                    : null;
                const isWrapped = parsedObj !== null && parsedObj.__prismCacheWrapper !== undefined;
                const wasSynced = isWrapped ? Boolean(parsedObj.wasSynced) : false;
                const storePayload = isWrapped && parsedObj.store ? parsedObj.store : parsed;
                const localStore = parsePaperChatStore(storePayload, baseName);
                if (!localStore) continue;

                const storeKey = localStore.paperItemKey;
                if (hasZoteroRuntime && wasSynced && !syncedZoteroStoreKeys.has(storeKey)) {
                  const staleAssets = collectReferencedMediaAssetIds(localStore);
                  await io.remove?.(filePath, { ignoreAbsent: true }).catch(() => {});
                  if (staleAssets.size > 0) {
                    await this.removeStaleLocalCachedMedia(staleAssets, io, pathUtils, profileDir);
                  }
                  continue;
                }

                const existing = finalStores.get(storeKey);
                if (!existing) {
                  const meta = await resolveMetaForStoreKey(storeKey);
                  finalStores.set(storeKey, { store: localStore, meta });
                } else if (!wasSynced) {
                  finalStores.set(storeKey, {
                    store: mergePaperChatStores(localStore, existing.store),
                    meta: existing.meta,
                  });
                }
              } catch {
                // Skip unreadable cache file
              }
              scannedFiles += 1;
              if (scannedFiles % 8 === 0) {
                await new Promise<void>((resolve) => setTimeout(resolve, 0));
              }
            }
          }
        } catch (err) {
          logger.debug(`Local store directory scan skipped: ${String(err)}`);
        }
      }

      // O(N) direct map population instead of O(N^2) object spreads per store
      let builtCount = 0;
      for (const { store, meta } of finalStores.values()) {
        const upserted = upsertStoreInChatSearchIndex(
          { schemaVersion: 1, updatedAt: nextIndex.updatedAt, stores: {} },
          store,
          meta,
        );
        const entry = upserted.stores[store.paperItemKey];
        if (entry) {
          nextIndex.stores[store.paperItemKey] = entry;
        }
        builtCount += 1;
        if (builtCount % 12 === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      nextIndex.updatedAt = Date.now();
      this.index = nextIndex;
      this.hasBootstrappedFromZotero = true;
      await this.persistNow();
      return nextIndex;
    })();

    this.rebuildPromise = run;
    try {
      return await run;
    } finally {
      if (this.rebuildPromise === run) {
        this.rebuildPromise = null;
      }
    }
  }

  public async rebuildIndex(): Promise<ChatSearchStats> {
    const rebuilt = await this.rebuildIndexInternal({ allowRemoteDownloads: true });
    return getChatSearchStats(rebuilt);
  }

  public async search(
    query: string,
    scopeFilter: ChatSearchScopeFilter = "all",
  ): Promise<{ groups: ChatSearchHitGroup[]; stats: ChatSearchStats }> {
    const idx = await this.ensureLoaded({ allowColdRebuild: true });
    return {
      groups: searchChatIndex(idx, query, { limit: 35, maxMatchesPerSession: 3, scopeFilter }),
      stats: getChatSearchStats(idx),
    };
  }

  public async getGroupedOverview(options?: {
    query?: string;
    filter?: ChatHistoryAttachmentFilter;
    sortBy?: ChatHistorySortBy;
  }): Promise<ChatHistoryOverview> {
    const idx = await this.ensureLoaded({ allowColdRebuild: true });
    return buildGroupedChatHistory(idx, options);
  }

  public async rebuildAndGetOverview(options?: {
    query?: string;
    filter?: ChatHistoryAttachmentFilter;
    sortBy?: ChatHistorySortBy;
  }): Promise<ChatHistoryOverview> {
    const rebuilt = await this.rebuildIndexInternal({ allowRemoteDownloads: true });
    return buildGroupedChatHistory(rebuilt, options);
  }

  public destroy(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
      void this.persistNow();
    }
  }
}

export const chatSearchIndexManager = new ChatSearchIndexManager();
