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
import { parsePaperChatStore } from "../core/chat/tree";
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
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  private getIndexFilePath(): string | null {
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!pathUtils || !profileDir) return null;
    return pathUtils.join(profileDir, "prism-cache", "chat-search-index.json");
  }

  private async ensureLoaded(): Promise<ChatSearchIndex> {
    if (this.index) return this.index;
    if (this.loadingPromise) return this.loadingPromise;

    this.loadingPromise = (async () => {
      const io = getIoUtils();
      const indexPath = this.getIndexFilePath();
      if (io && indexPath) {
        try {
          if (await io.exists(indexPath)) {
            const raw = await io.readUTF8(indexPath);
            this.index = parseChatSearchIndex(JSON.parse(raw));
            return this.index;
          }
        } catch (err) {
          logger.debug(`Failed loading local chat search index, rebuilding: ${String(err)}`);
        }
      }
      this.index = createEmptyChatSearchIndex();
      // First-time lazy bootstrap from existing local cache + Zotero synced stores
      await this.rebuildIndexInternal();
      return this.index;
    })();

    try {
      return await this.loadingPromise;
    } finally {
      this.loadingPromise = null;
    }
  }

  private schedulePersist(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistNow();
    }, 600);
  }

  private async persistNow(): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    const indexPath = this.getIndexFilePath();
    if (!io || !pathUtils || !profileDir || !indexPath || !this.index) {
      return;
    }
    try {
      await io.makeDirectory(pathUtils.join(profileDir, "prism-cache"), {
        ignoreExisting: true,
        createAncestors: true,
      });
      await io.writeUTF8(indexPath, JSON.stringify(this.index));
    } catch (err) {
      logger.debug(`Failed writing local chat search index: ${String(err)}`);
    }
  }

  /**
   * Incrementally updates a single paper/workspace store in the device-local search index.
   */
  public async indexStore(store: PaperChatStore, libraryID?: number): Promise<void> {
    try {
      const current = await this.ensureLoaded();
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
      const current = await this.ensureLoaded();
      this.index = removeStoreFromChatSearchIndex(current, storeKey);
      this.schedulePersist();
    } catch (err) {
      logger.debug(`Non-fatal chat search index remove error: ${String(err)}`);
    }
  }

  private async rebuildIndexInternal(): Promise<ChatSearchIndex> {
    let nextIndex = createEmptyChatSearchIndex();
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();

    // 1. Scan local cached store JSON files (`<profileDir>/prism-cache/stores/*.json`)
    if (io?.getChildren && pathUtils && profileDir) {
      try {
        const storesDir = pathUtils.join(profileDir, "prism-cache", "stores");
        if (await io.exists(storesDir)) {
          const children = await io.getChildren(storesDir);
          for (const filePath of children) {
            if (!filePath.endsWith(".json")) continue;
            try {
              const raw = await io.readUTF8(filePath);
              const parsed = JSON.parse(raw) as unknown;
              const baseName = (filePath.split(/[\\/]/).pop() ?? "").replace(/\.json$/i, "");
              const parsedObj =
                parsed && typeof parsed === "object"
                  ? (parsed as { __prismCacheWrapper?: unknown; store?: unknown })
                  : null;
              const storePayload =
                parsedObj && parsedObj.__prismCacheWrapper !== undefined && parsedObj.store
                  ? parsedObj.store
                  : parsed;
              const store = parsePaperChatStore(storePayload, baseName);
              if (store) {
                const meta = await resolveMetaForStoreKey(store.paperItemKey);
                nextIndex = upsertStoreInChatSearchIndex(nextIndex, store, meta);
              }
            } catch {
              // Skip unreadable cache file
            }
          }
        }
      } catch (err) {
        logger.debug(`Local store directory scan skipped: ${String(err)}`);
      }
    }

    // 2. Scan synced Zotero items tagged `_ai_chat_store` (attachments & notes) across all
    // user & group libraries so chats synced from other devices via WebDAV / Zotero Sync are
    // immediately discoverable too!
    if (typeof Zotero !== "undefined") {
      try {
        const libraries = getAllZoteroLibraries();
        const notesByParent = new Map<
          string,
          { parent: Zotero.Item | null; storeKey: string; htmls: string[] }
        >();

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

            if (item.isAttachment?.() && io && pathUtils) {
              try {
                const storageDir = Zotero.Attachments.getStorageDirectory(item);
                const jsonPath = pathUtils.join(storageDir.path, PRISM_CHAT_FILENAME);
                const targetPath = (await io.exists(jsonPath))
                  ? jsonPath
                  : await item.getFilePathAsync?.();
                if (!targetPath || !(await io.exists(targetPath))) continue;
                const raw = await io.readUTF8(targetPath);
                const store = parsePaperChatStore(JSON.parse(raw), storeKey);
                if (store) {
                  const existing = nextIndex.stores[storeKey];
                  if (!existing || store.updatedAt >= existing.updatedAt) {
                    const meta = summarizeItemMeta(parent, storeKey);
                    nextIndex = upsertStoreInChatSearchIndex(nextIndex, store, meta);
                  }
                }
              } catch {
                // Skip unreadable attachment
              }
            } else if (item.isNote?.()) {
              const html = String(item.getNote?.() ?? "");
              if (html.includes("data-prism-payload")) {
                const bucket = notesByParent.get(storeKey) ?? { parent, storeKey, htmls: [] };
                bucket.htmls.push(html);
                notesByParent.set(storeKey, bucket);
              }
            }
          }
        }

        for (const bucket of notesByParent.values()) {
          const store = decodeStoreFromNoteHtmlParts(bucket.htmls, bucket.storeKey);
          if (store) {
            const existing = nextIndex.stores[bucket.storeKey];
            if (!existing || store.updatedAt > existing.updatedAt) {
              const meta = summarizeItemMeta(bucket.parent, bucket.storeKey);
              nextIndex = upsertStoreInChatSearchIndex(nextIndex, store, meta);
            }
          }
        }
      } catch (err) {
        logger.debug(`Zotero chat-store tag scan skipped: ${String(err)}`);
      }
    }

    this.index = nextIndex;
    await this.persistNow();
    return nextIndex;
  }

  public async rebuildIndex(): Promise<ChatSearchStats> {
    const rebuilt = await this.rebuildIndexInternal();
    return getChatSearchStats(rebuilt);
  }

  public async search(
    query: string,
    scopeFilter: ChatSearchScopeFilter = "all",
  ): Promise<{ groups: ChatSearchHitGroup[]; stats: ChatSearchStats }> {
    const idx = await this.ensureLoaded();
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
    const idx = await this.ensureLoaded();
    return buildGroupedChatHistory(idx, options);
  }

  public async rebuildAndGetOverview(options?: {
    query?: string;
    filter?: ChatHistoryAttachmentFilter;
    sortBy?: ChatHistorySortBy;
  }): Promise<ChatHistoryOverview> {
    const rebuilt = await this.rebuildIndexInternal();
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
