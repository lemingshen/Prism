import {
  decodeStoreFromNoteHtmlParts,
  encodeStoreToNoteHtmlParts,
  exportSessionToMarkdown,
  exportSessionToZoteroNoteHtml,
} from "../core/chat/serialization";
import {
  CHAT_MEDIA_EXTS,
  collectReferencedMediaAssetIds,
  createEmptyStore,
  mergePaperChatStores,
  parsePaperChatStore,
  preserveExistingMediaRefsInStore,
  resolveChatMediaExt,
  sanitizeStoreForPersistence,
} from "../core/chat/tree";
import {
  WORKSPACE_STORE_KEY,
  type ChatExportRequest,
  type ChatExportResult,
  type ChatScope,
  type ChatSyncStatus,
  type PaperChatStore,
  type PendingMediaBlob,
  type StorageMode,
} from "../core/types";
import { chatSearchIndexManager } from "./chatSearchIndexManager";
import { logger } from "./logger";
import {
  decodeBase64,
  encodeBase64,
  eraseZoteroItemsPermanently,
  formatZoteroError,
  getLocalProfileDir,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

export const PRISM_CHAT_STORE_TAG = "_ai_chat_store";
export const PRISM_CHAT_MEDIA_TAG = "_ai_chat_media";
export const PRISM_WORKSPACE_TAG = "_ai_research_workspace";
export const PRISM_BRIEF_TAG = "_ai_prism_brief";
export const PRISM_CANVAS_STORE_TAG = "_ai_canvas_store";
export const PRISM_COLLECTION_MEMORY_TAG = "_ai_collection_memory";
export const PRISM_CHAT_FILENAME = "prism-chat-history.json";
export const PRISM_CHAT_MEDIA_PREFIX = "prism-media-";
const PRISM_WORKSPACE_TITLE = "[Prism AI Research Workspace]";
const DEFAULT_FLUSH_DEBOUNCE_MS = 1_200;
const SELF_WRITE_SUPPRESS_TTL_MS = 4_000;

interface PendingFlushEntry {
  store: PaperChatStore;
  storageMode: StorageMode;
  libraryID?: number;
  pendingMedia: PendingMediaBlob[];
  timer: ReturnType<typeof setTimeout> | null;
  onStatus?: (status: ChatSyncStatus) => void;
}

interface GlobalIoUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  read: (path: string) => Promise<Uint8Array>;
  write: (path: string, data: Uint8Array) => Promise<number>;
  exists: (path: string) => Promise<boolean>;
  getChildren?: (path: string) => Promise<string[]>;
  makeDirectory: (path: string, options?: { ignoreExisting?: boolean; createAncestors?: boolean }) => Promise<void>;
  remove: (path: string, options?: { ignoreAbsent?: boolean; recursive?: boolean }) => Promise<void>;
  setModificationTime?: (path: string, modTime?: number) => Promise<number>;
}

interface GlobalPathUtils {
  join: (...parts: string[]) => string;
}

function getIoUtils(): GlobalIoUtils | null {
  const g = globalThis as unknown as { IOUtils?: GlobalIoUtils };
  return g.IOUtils ?? null;
}

function getPathUtils(): GlobalPathUtils | null {
  const g = globalThis as unknown as { PathUtils?: GlobalPathUtils };
  return g.PathUtils ?? null;
}

function mimeToExt(mimeType: string, filename?: string): string {
  return resolveChatMediaExt(mimeType, filename);
}

function sanitizeFileSlug(raw: string): string {
  return (
    raw
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "prism-chat"
  );
}

function hasStoreMeaningfulContent(store: PaperChatStore): boolean {
  for (const session of Object.values(store.sessions)) {
    if (Object.keys(session.nodes).length > 0) {
      return true;
    }
  }
  return Object.keys(store.sessions).length > 1;
}

function areStoresEquivalent(a: PaperChatStore, b: PaperChatStore): boolean {
  try {
    return (
      JSON.stringify(sanitizeStoreForPersistence(a)) ===
      JSON.stringify(sanitizeStoreForPersistence(b))
    );
  } catch {
    return false;
  }
}

export type HydrateMediaMode = "none" | "active-visuals" | "all";

export interface LoadStoreOptions {
  /**
   * Controls which media/file assets are eagerly hydrated as base64 data URLs:
   * - `"none"`: skip all media disk reads & base64 encoding (for internal host mutations/exports).
   * - `"active-visuals"`: only hydrate visual/audio `media_ref` parts on the active session's active
   *   branch (never multi-MB `file_ref` binaries or inactive sessions/branches).
   * - `"all"`: hydrate every referenced media/file asset across all sessions (legacy full mode).
   */
  hydrateMedia?: HydrateMediaMode;
}

export class ChatStoreManager {
  private readonly pendingFlushes = new Map<string, PendingFlushEntry>();
  private readonly inFlightWrites = new Map<string, Promise<void>>();
  private readonly recentSelfWrittenItemIds = new Map<number, number>();
  private activeSelfWriteCount = 0;
  private readonly healedAttachmentFingerprints = new Map<number, string>();
  private readonly localCacheWriteSeq = new Map<string, number>();
  /**
   * In-memory buffer of pending user/assistant media blobs recorded during `localOnly` mid-stream
   * saves so fast completions/errors never race with `writeLocalMediaCache` disk I/O and ALWAYS
   * upload every uploaded/generated file as a synced Zotero `_ai_chat_media` attachment.
   */
  private readonly bufferedLocalMedia = new Map<string, Map<string, PendingMediaBlob>>();

  private async runSelfWrite<T>(fn: () => Promise<T>): Promise<T> {
    this.activeSelfWriteCount += 1;
    try {
      return await fn();
    } finally {
      this.activeSelfWriteCount = Math.max(0, this.activeSelfWriteCount - 1);
    }
  }

  public isSelfWriteActive(): boolean {
    return this.activeSelfWriteCount > 0;
  }

  private markItemSelfWritten(itemId: number | undefined): void {
    if (typeof itemId !== "number" || !Number.isInteger(itemId) || itemId <= 0) return;
    const now = Date.now();
    this.recentSelfWrittenItemIds.set(itemId, now + SELF_WRITE_SUPPRESS_TTL_MS);
    if (this.recentSelfWrittenItemIds.size > 200) {
      for (const [id, exp] of this.recentSelfWrittenItemIds.entries()) {
        if (exp <= now) {
          this.recentSelfWrittenItemIds.delete(id);
        }
      }
    }
  }

  /**
   * Returns `true` when `itemId` was just written/erased locally by Prism (or a local Prism write
   * is currently executing) so `Zotero.Notifier` observers ignore self-triggered echoes.
   */
  public isRecentSelfWrittenItem(itemId: number): boolean {
    if (this.activeSelfWriteCount > 0) return true;
    const exp = this.recentSelfWrittenItemIds.get(itemId);
    if (exp === undefined) return false;
    if (Date.now() > exp) {
      this.recentSelfWrittenItemIds.delete(itemId);
      return false;
    }
    return true;
  }

  /**
   * Returns `true` if a store has an unsynced pending debounce write or in-flight Zotero write.
   */
  public hasPendingLocalWrite(storeKey: string): boolean {
    return this.pendingFlushes.has(storeKey) || this.inFlightWrites.has(storeKey);
  }

  /**
   * Resolves raw bytes for a stored chat media/file asset by `assetId` (checking in-memory pending
   * buffers, local profile media cache, and synced Zotero `_ai_chat_media` child attachments).
   * Used by multi-turn sandbox file mounting (FR-14.3) and Save-to-Zotero (FR-14.2).
   */
  public async readStoredMediaBytes(
    storeKey: string,
    scope: ChatScope,
    assetId: string,
    mimeType: string,
    filename?: string,
    libraryID?: number,
  ): Promise<Uint8Array | null> {
    if (!assetId) return null;

    // 1. Check in-memory pending flush & buffered local media first (zero disk I/O)
    const pendingBlob =
      this.pendingFlushes.get(storeKey)?.pendingMedia.find((b) => b.assetId === assetId) ??
      this.bufferedLocalMedia.get(storeKey)?.get(assetId);
    if (pendingBlob?.dataBase64) {
      try {
        return decodeBase64(pendingBlob.dataBase64);
      } catch {
        // Fall through
      }
    }

    // 2. Check device-local profile media cache (fast local read)
    const localMediaDir = this.getLocalMediaCacheDir();
    if (localMediaDir) {
      const localBytes = await this.readMediaBytesFromDir(localMediaDir, assetId, mimeType, filename);
      if (localBytes && localBytes.byteLength > 0) {
        return localBytes;
      }
    }

    // 3. Fall back to synced Zotero `_ai_chat_media` child attachments (triggers on-demand download if remote)
    const io = getIoUtils();
    if (!io || typeof Zotero === "undefined") return null;
    try {
      const targetLib = libraryID ?? Zotero.Libraries.userLibraryID;
      const { all: parents } = await this.resolveHostItems(storeKey, false, targetLib);
      const ext = mimeToExt(mimeType, filename);
      for (const parent of parents) {
        for (const att of this.findAllChatMediaAttachments(parent)) {
          if (this.extractAssetIdFromMediaAttachment(att) !== assetId) continue;
          const filePath = await this.ensureAttachmentFileDownloaded(
            att,
            `${PRISM_CHAT_MEDIA_PREFIX}${assetId}.${ext}`,
          );
          if (filePath) {
            const bytes = await io.read(filePath);
            if (bytes && bytes.byteLength > 0) return bytes;
          }
        }
      }
    } catch (err) {
      logger.debug(`readStoredMediaBytes failed for asset "${assetId}": ${formatZoteroError(err)}`);
    }
    return null;
  }

  private getLocalCacheFilePath(storeKey: string): string | null {
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!pathUtils || !profileDir) {
      return null;
    }
    const safeKey = storeKey.replace(/[^a-zA-Z0-9_-]/g, "_");
    return pathUtils.join(profileDir, "prism-cache", "stores", `${safeKey}.json`);
  }

  private async readLocalCache(
    storeKey: string,
  ): Promise<{ store: PaperChatStore; wasSynced: boolean } | null> {
    const io = getIoUtils();
    const cachePath = this.getLocalCacheFilePath(storeKey);
    if (!io || !cachePath) {
      return null;
    }
    try {
      if (!(await io.exists(cachePath))) {
        return null;
      }
      const raw = await io.readUTF8(cachePath);
      const parsed = JSON.parse(raw) as unknown;
      if (
        parsed &&
        typeof parsed === "object" &&
        "__prismCacheWrapper" in parsed &&
        (parsed as { __prismCacheWrapper?: unknown }).__prismCacheWrapper === 1
      ) {
        const wrapper = parsed as { store?: unknown; wasSynced?: boolean };
        const store = parsePaperChatStore(wrapper.store, storeKey);
        return store ? { store, wasSynced: Boolean(wrapper.wasSynced) } : null;
      }
      const legacy = parsePaperChatStore(parsed, storeKey);
      return legacy ? { store: legacy, wasSynced: false } : null;
    } catch (err) {
      logger.debug(`Failed to read local Prism cache for ${storeKey}: ${String(err)}`);
      return null;
    }
  }

  private async writeLocalCache(
    store: PaperChatStore,
    wasSynced = false,
    alreadySanitized = false,
  ): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const cachePath = this.getLocalCacheFilePath(store.paperItemKey);
    const profileDir = getLocalProfileDir();
    if (!io || !pathUtils || !cachePath || !profileDir) {
      return;
    }
    const seq = (this.localCacheWriteSeq.get(store.paperItemKey) ?? 0) + 1;
    this.localCacheWriteSeq.set(store.paperItemKey, seq);
    try {
      const dirPath = pathUtils.join(profileDir, "prism-cache", "stores");
      await io.makeDirectory(dirPath, { ignoreExisting: true, createAncestors: true });
      // Skip if a newer write superseded this one while making directory
      if (this.localCacheWriteSeq.get(store.paperItemKey) !== seq) {
        return;
      }
      const clean = alreadySanitized ? store : sanitizeStoreForPersistence(store);
      await io.writeUTF8(
        cachePath,
        JSON.stringify({ __prismCacheWrapper: 1, wasSynced, store: clean }),
      );
    } catch (err) {
      logger.debug(`Failed to update local Prism cache for ${store.paperItemKey}: ${String(err)}`);
    }
  }

  /**
   * Resolves all non-deleted `[Prism AI Research Workspace]` items sorted deterministically
   * (oldest `dateAdded`, then lexicographical `key`) so multiple devices always converge onto
   * the same canonical workspace item even if two were created offline.
   */
  private async resolveAllWorkspaceItems(libraryID: number): Promise<Zotero.Item[]> {
    if (typeof Zotero === "undefined") {
      return [];
    }
    try {
      const search = new Zotero.Search({ libraryID });
      search.addCondition("tag", "is", PRISM_WORKSPACE_TAG);
      search.addCondition("deleted", "false");
      const ids = await search.search();
      const found: Zotero.Item[] = [];
      for (const id of ids) {
        const candidate = Zotero.Items.get(id);
        if (candidate && candidate.isRegularItem?.() && !candidate.deleted) {
          found.push(candidate);
        }
      }
      found.sort((a, b) => {
        const da = String(a.dateAdded ?? "");
        const db = String(b.dateAdded ?? "");
        if (da !== db) return da.localeCompare(db);
        return String(a.key ?? "").localeCompare(String(b.key ?? ""));
      });
      return found;
    } catch (err) {
      logger.error(err, "Failed searching for Prism Research Workspace items");
      return [];
    }
  }

  /**
   * Resolves the Zotero parent item(s) for a given storeKey:
   * - Regular paper key: searches `libraryIDOverride` first and ALWAYS falls back across all
   *   user & group libraries so tab switches between libraries never silently drop saves.
   * - `WORKSPACE_STORE_KEY`: returns all matching synced `[Prism AI Research Workspace]` items
   *   (creating one when `createIfMissing` is true and none exist).
   */
  private async resolveHostItems(
    storeKey: string,
    createIfMissing: boolean,
    libraryIDOverride?: number,
  ): Promise<{ primary: Zotero.Item | null; all: Zotero.Item[] }> {
    if (typeof Zotero === "undefined") {
      return { primary: null, all: [] };
    }
    const libraryID =
      storeKey === WORKSPACE_STORE_KEY
        ? Zotero.Libraries.userLibraryID
        : (libraryIDOverride ?? Zotero.Libraries.userLibraryID);

    if (storeKey !== WORKSPACE_STORE_KEY) {
      try {
        let item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, storeKey);
        if (!item || item.deleted) {
          const allLibs =
            (
              Zotero.Libraries as unknown as {
                getAll?: () => Array<{ libraryID: number }>;
              }
            ).getAll?.() ?? [];
          for (const lib of allLibs) {
            if (lib.libraryID === libraryID) continue;
            const candidate = await Zotero.Items.getByLibraryAndKeyAsync(lib.libraryID, storeKey);
            if (candidate && !candidate.deleted) {
              item = candidate;
              break;
            }
          }
        }
        if (!item || item.deleted) {
          return { primary: null, all: [] };
        }
        const resolved = item.isAttachment?.() && item.parentItem ? item.parentItem : item;
        return { primary: resolved, all: [resolved] };
      } catch (err) {
        logger.error(err, `Failed to resolve paper item ${storeKey}`);
        return { primary: null, all: [] };
      }
    }

    const existingWorkspaces = await this.resolveAllWorkspaceItems(libraryID);
    if (existingWorkspaces.length > 0) {
      return { primary: existingWorkspaces[0]!, all: existingWorkspaces };
    }

    if (!createIfMissing) {
      return { primary: null, all: [] };
    }

    try {
      const workspaceItem = new Zotero.Item("document");
      workspaceItem.libraryID = libraryID;
      workspaceItem.setField("title", PRISM_WORKSPACE_TITLE);
      workspaceItem.setField(
        "abstractNote",
        "Dedicated Zotero item managed by Prism to sync Collection and Library-wide AI research conversations across your devices.",
      );
      workspaceItem.addTag(PRISM_WORKSPACE_TAG);
      await this.runSelfWrite(async () => {
        await workspaceItem.saveTx();
      });
      this.markItemSelfWritten(workspaceItem.id);
      return { primary: workspaceItem, all: [workspaceItem] };
    } catch (err) {
      logger.error(err, "Failed creating Prism Research Workspace item");
      return { primary: null, all: [] };
    }
  }

  private async resolveHostItem(
    storeKey: string,
    createIfMissing: boolean,
    libraryIDOverride?: number,
  ): Promise<Zotero.Item | null> {
    const { primary } = await this.resolveHostItems(storeKey, createIfMissing, libraryIDOverride);
    return primary;
  }

  private findAllChatStoreAttachments(parentItem: Zotero.Item): Zotero.Item[] {
    const attachmentIds = parentItem.getAttachments?.() ?? [];
    const matches: Zotero.Item[] = [];
    for (const id of attachmentIds) {
      const att = Zotero.Items.get(id);
      if (!att || att.deleted) continue;
      const isStored =
        att.attachmentLinkMode === Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
      if (!isStored) continue;
      const hasTag = att.hasTag?.(PRISM_CHAT_STORE_TAG);
      const filename = String(att.attachmentFilename ?? "");
      if (hasTag || filename === PRISM_CHAT_FILENAME) {
        matches.push(att);
      }
    }
    return matches;
  }

  private findAllChatMediaAttachments(parentItem: Zotero.Item): Zotero.Item[] {
    const attachmentIds = parentItem.getAttachments?.() ?? [];
    const matches: Zotero.Item[] = [];
    for (const id of attachmentIds) {
      const att = Zotero.Items.get(id);
      if (!att || att.deleted) continue;
      const isStored =
        att.attachmentLinkMode === Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
      if (!isStored) continue;
      const hasTag = att.hasTag?.(PRISM_CHAT_MEDIA_TAG);
      const filename = String(att.attachmentFilename ?? "");
      if (hasTag || filename.startsWith(PRISM_CHAT_MEDIA_PREFIX)) {
        matches.push(att);
      }
    }
    return matches;
  }

  private extractAssetIdFromMediaAttachment(att: Zotero.Item): string | null {
    const filename = String(att.attachmentFilename ?? "").trim();
    if (!filename.startsWith(PRISM_CHAT_MEDIA_PREFIX)) {
      return null;
    }
    const stem = filename
      .slice(PRISM_CHAT_MEDIA_PREFIX.length)
      .replace(/\.[^.]+$/, "")
      .replace(/\s*\(\d+\)$/, "");
    return stem || null;
  }

  private isAttachmentPendingDownload(att: Zotero.Item): boolean {
    const state = (att as Zotero.Item & { attachmentSyncState?: number | string })
      .attachmentSyncState;
    if (state === "to_download" || state === "force_download") {
      return true;
    }
    const storageLocal =
      typeof Zotero !== "undefined"
        ? (
            Zotero as unknown as {
              Sync?: {
                Storage?: {
                  Local?: {
                    SYNC_STATE_TO_DOWNLOAD?: number;
                    SYNC_STATE_FORCE_DOWNLOAD?: number;
                  };
                };
              };
            }
          ).Sync?.Storage?.Local
        : undefined;
    const toDownload = storageLocal?.SYNC_STATE_TO_DOWNLOAD ?? 1;
    const forceDownload = storageLocal?.SYNC_STATE_FORCE_DOWNLOAD ?? 4;
    return state === toDownload || state === forceDownload;
  }

  private async ensureAttachmentFileDownloaded(
    att: Zotero.Item,
    expectedFilename?: string,
  ): Promise<string | null> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    if (!io || !pathUtils) return null;

    const resolveExistingPath = async (): Promise<string | null> => {
      try {
        const directPath = (await att.getFilePathAsync?.()) || "";
        if (directPath && (await io.exists(directPath))) {
          return directPath;
        }
      } catch {
        // Fall through to storage directory probe
      }
      try {
        const storageDir = Zotero.Attachments.getStorageDirectory(att);
        const candidates = [
          String(att.attachmentFilename ?? "").trim(),
          expectedFilename,
        ].filter((c): c is string => Boolean(c));
        for (const name of candidates) {
          const p = pathUtils.join(storageDir.path, name);
          if (await io.exists(p)) {
            return p;
          }
        }
      } catch {
        // Storage directory not created locally yet
      }
      return null;
    };

    const existing = await resolveExistingPath();
    const needsFreshDownload = this.isAttachmentPendingDownload(att);
    if (existing && !needsFreshDownload) {
      return existing;
    }

    // Trigger on-demand download from Zotero File Sync / WebDAV:
    // - Primary real Zotero 7–10 API: `Zotero.Sync.Runner.downloadFile(item)` (replaces stale local files too!)
    // - Fallback shims for custom/test runtimes: `Zotero.Sync.Storage.Local.downloadFile` / `syncFile`
    try {
      const syncNs = (
        Zotero as unknown as {
          Sync?: {
            Runner?: {
              downloadFile?: (item: Zotero.Item) => Promise<unknown>;
            };
            Storage?: {
              Local?: {
                downloadFile?: (target: number | Zotero.Item) => Promise<unknown>;
                syncFile?: (target: Zotero.Item) => Promise<unknown>;
              };
            };
          };
        }
      ).Sync;

      if (typeof syncNs?.Runner?.downloadFile === "function") {
        await syncNs.Runner.downloadFile(att).catch(() => {});
      } else if (typeof syncNs?.Storage?.Local?.downloadFile === "function") {
        await syncNs.Storage.Local.downloadFile(att.id).catch(async () => {
          await syncNs.Storage?.Local?.downloadFile?.(att).catch(() => {});
        });
      } else if (typeof syncNs?.Storage?.Local?.syncFile === "function") {
        await syncNs.Storage.Local.syncFile(att).catch(() => {});
      }

      const afterDownload = await resolveExistingPath();
      if (afterDownload) {
        return afterDownload;
      }
    } catch {
      // Offline or file not uploaded yet
    }
    return existing;
  }

  private async eraseZoteroItemCleanly(item: Zotero.Item): Promise<boolean> {
    const io = getIoUtils();
    this.markItemSelfWritten(item.id);
    let storageDirPath: string | null = null;
    if (item.isAttachment?.()) {
      try {
        storageDirPath = Zotero.Attachments.getStorageDirectory(item)?.path ?? null;
      } catch {
        // Storage dir may already be absent
      }
    }
    let erased = false;
    try {
      const erasedIds = await eraseZoteroItemsPermanently([item.id]);
      erased = erasedIds.length > 0;
    } catch {
      try {
        await item.eraseTx?.();
        erased = true;
      } catch (err) {
        logger.error(err, `Failed erasing Prism Zotero item ${item.key}`);
      }
    }
    if (io && storageDirPath) {
      await io.remove(storageDirPath, { ignoreAbsent: true, recursive: true }).catch(() => {});
    }
    return erased;
  }

  private async removeLocalCachedMediaAssets(assetIds: Iterable<string>): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const localMediaDir = this.getLocalMediaCacheDir();
    if (!io || !pathUtils || !localMediaDir) return;
    const idSet = new Set<string>();
    for (const assetId of assetIds) {
      if (assetId) idSet.add(assetId);
    }
    if (idSet.size === 0) return;

    // When directory listing is available, delete EVERY file matching `<assetId>.*` regardless of extension
    if (typeof io.getChildren === "function") {
      try {
        if (await io.exists(localMediaDir)) {
          const children = await io.getChildren(localMediaDir);
          for (const childPath of children) {
            const base = childPath.split(/[\\/]/).pop() ?? "";
            const stem = base.replace(/\.[^.]+$/, "");
            if (stem && idSet.has(stem)) {
              await io.remove(childPath, { ignoreAbsent: true }).catch(() => {});
            }
          }
          return;
        }
      } catch {
        // Fall through to known-extension probing
      }
    }

    for (const assetId of idSet) {
      for (const ext of CHAT_MEDIA_EXTS) {
        await io
          .remove(pathUtils.join(localMediaDir, `${assetId}.${ext}`), { ignoreAbsent: true })
          .catch(() => {});
      }
    }
  }

  private async readMediaBytesFromDir(
    dir: string,
    assetId: string,
    mimeType: string,
    filename?: string,
  ): Promise<Uint8Array | null> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    if (!io || !pathUtils) return null;

    const preferredExt = mimeToExt(mimeType, filename);
    const fallbackMimeExt = mimeToExt(mimeType);
    const tried = new Set<string>();
    const tryExt = async (ext: string): Promise<Uint8Array | null> => {
      if (!ext || tried.has(ext)) return null;
      tried.add(ext);
      const candidate = pathUtils.join(dir, `${assetId}.${ext}`);
      try {
        if (await io.exists(candidate)) {
          const bytes = await io.read(candidate);
          if (bytes.byteLength > 0) return bytes;
        }
      } catch {
        // Continue probing
      }
      return null;
    };

    const direct = (await tryExt(preferredExt)) ?? (await tryExt(fallbackMimeExt));
    if (direct) return direct;

    // Scan directory for any arbitrary extension matching `<assetId>.*`
    if (typeof io.getChildren === "function") {
      try {
        if (await io.exists(dir)) {
          const children = await io.getChildren(dir);
          for (const childPath of children) {
            const base = childPath.split(/[\\/]/).pop() ?? "";
            const stem = base.replace(/\.[^.]+$/, "");
            if (stem === assetId) {
              const bytes = await io.read(childPath);
              if (bytes.byteLength > 0) return bytes;
            }
          }
          return null;
        }
      } catch {
        // Fall through to known extensions
      }
    }

    for (const ext of CHAT_MEDIA_EXTS) {
      const bytes = await tryExt(ext);
      if (bytes) return bytes;
    }
    return null;
  }

  private async readLocalOrLegacyMediaBytes(
    assetId: string,
    mimeType: string,
    legacyStorageDirs: string[],
    filename?: string,
  ): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    const pathUtils = getPathUtils();
    if (!pathUtils) return null;

    const dirsToTry: string[] = [];
    const localMediaDir = this.getLocalMediaCacheDir();
    if (localMediaDir) dirsToTry.push(localMediaDir);
    for (const sDir of legacyStorageDirs) {
      dirsToTry.push(pathUtils.join(sDir, "media"));
    }

    for (const dir of dirsToTry) {
      const bytes = await this.readMediaBytesFromDir(dir, assetId, mimeType, filename);
      if (bytes) {
        return { bytes, mimeType };
      }
    }
    return null;
  }

  private getLocalMediaCacheDir(): string | null {
    const profileDir = getLocalProfileDir();
    const pathUtils = getPathUtils();
    if (!profileDir || !pathUtils) return null;
    return pathUtils.join(profileDir, "prism-cache", "media");
  }

  private async writeLocalMediaCache(blobs: PendingMediaBlob[]): Promise<void> {
    if (blobs.length === 0) return;
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const dir = this.getLocalMediaCacheDir();
    if (!io || !pathUtils || !dir) return;
    try {
      await io.makeDirectory(dir, { ignoreExisting: true, createAncestors: true });
      for (const blob of blobs) {
        const ext = mimeToExt(blob.mimeType, blob.caption);
        const filePath = pathUtils.join(dir, `${blob.assetId}.${ext}`);
        await io.write(filePath, decodeBase64(blob.dataBase64));
      }
    } catch (err) {
      logger.debug(`Failed to write local Prism media cache: ${formatZoteroError(err)}`);
    }
  }

  private async markAttachmentDirtyForSync(
    att: Zotero.Item,
    forceUpload = true,
  ): Promise<void> {
    this.markItemSelfWritten(att.id);
    try {
      const mutableAtt = att as Zotero.Item & {
        attachmentSyncState?: number | string;
        _attachmentSyncState?: number;
        updateSynced?: (synced: boolean, skipDB?: boolean) => Promise<void>;
      };
      const storageLocal = (
        Zotero as unknown as {
          Sync?: {
            Storage?: {
              Local?: {
                SYNC_STATE_TO_UPLOAD?: number;
                checkForUpdatedFiles?: (libraryID: number, itemIDs?: number[]) => Promise<boolean>;
                updateSyncStates?: (
                  items: Zotero.Item[],
                  syncState: number | string,
                ) => Promise<void>;
              };
            };
          };
        }
      ).Sync?.Storage?.Local;

      const uploadState = storageLocal?.SYNC_STATE_TO_UPLOAD ?? 0;

      // 1. Commit any pending tags / metadata changes FIRST (`saveTx` also marks `items.synced = 0`,
      //    bumps `dateModified`, and updates `itemAttachments.syncState` whenever changed in memory).
      if (forceUpload) {
        try {
          mutableAtt.attachmentSyncState = "to_upload";
        } catch {
          try {
            mutableAtt.attachmentSyncState = uploadState;
          } catch {
            // Read-only in minimal test shims
          }
        }
      }
      await att.saveTx({ skipDateModifiedUpdate: false });

      // 2. Unconditionally write `itemAttachments.syncState = SYNC_STATE_TO_UPLOAD (0)` to SQLite
      //    AND synchronize `_attachmentSyncState` in Zotero's `_objectCache` using Zotero's real
      //    2-argument signature `updateSyncStates(items, syncState)` (storageLocal.js).
      //    Never rely on `checkForUpdatedFiles` after mutating `_attachmentSyncState` in memory,
      //    because `Zotero.Items.getAsync` returns the cached item and skips DB update when memory
      //    already reads `0` while SQLite still holds `2` (`SYNC_STATE_IN_SYNC`).
      if (forceUpload) {
        if (typeof storageLocal?.updateSyncStates === "function") {
          await storageLocal.updateSyncStates([att], uploadState);
        } else {
          const zDb = (
            Zotero as unknown as {
              DB?: { queryAsync?: (sql: string, params?: unknown) => Promise<unknown> };
            }
          ).DB;
          if (typeof zDb?.queryAsync === "function") {
            await zDb.queryAsync("UPDATE itemAttachments SET syncState=? WHERE itemID=?", [
              uploadState,
              att.id,
            ]);
          }
          mutableAtt._attachmentSyncState = uploadState;
        }
      } else if (typeof storageLocal?.checkForUpdatedFiles === "function") {
        await storageLocal.checkForUpdatedFiles(att.libraryID, [att.id]);
      }

      // 3. Ensure Zotero Data Sync also sees the attachment as unsynced
      if (typeof mutableAtt.updateSynced === "function") {
        await mutableAtt.updateSynced(false).catch(() => {});
      }
    } catch (err) {
      logger.debug(`Non-fatal sync-state refresh warning: ${formatZoteroError(err)}`);
    }
  }

  /**
   * Self-heals any existing Prism chat attachment whose on-disk JSON was updated previously while
   * SQLite remained `SYNC_STATE_IN_SYNC (2)` or missed the `_ai_chat_store` tag.
   */
  private async healStaleInSyncAttachment(att: Zotero.Item, contentSig?: string): Promise<void> {
    if (typeof Zotero === "undefined") return;
    const state = (att as Zotero.Item & { attachmentSyncState?: number | string })
      .attachmentSyncState;
    const sig = `${String(state ?? "")}:${contentSig ?? ""}`;
    if (contentSig && this.healedAttachmentFingerprints.get(att.id) === sig) return;
    if (contentSig) {
      this.healedAttachmentFingerprints.set(att.id, sig);
    }
    try {
      const storageLocal = (
        Zotero as unknown as {
          Sync?: {
            Storage?: {
              Local?: {
                SYNC_STATE_IN_SYNC?: number;
                checkForUpdatedFiles?: (libraryID: number, itemIDs?: number[]) => Promise<boolean>;
              };
            };
          };
        }
      ).Sync?.Storage?.Local;
      const inSync = storageLocal?.SYNC_STATE_IN_SYNC ?? 2;
      const missingTag = !att.hasTag?.(PRISM_CHAT_STORE_TAG);
      if (missingTag) {
        att.addTag(PRISM_CHAT_STORE_TAG);
        await this.markAttachmentDirtyForSync(att, true);
        return;
      }
      if (
        (state === inSync || state === "in_sync") &&
        typeof storageLocal?.checkForUpdatedFiles === "function"
      ) {
        await storageLocal.checkForUpdatedFiles(att.libraryID, [att.id]);
      }
    } catch {
      // Non-fatal background self-heal
    }
  }

  /**
   * Persists every newly generated, pasted, or un-uploaded media blob referenced by `store` as a
   * first-class Zotero stored child attachment (`_ai_chat_media`) with exact basename
   * `prism-media-<assetId>.<ext>` so BOTH Zotero File Sync (ZFS) and WebDAV natively sync images
   * and attached PDFs across devices in both Attachment and Note chat storage modes.
   * Also consolidates duplicate media attachments across devices/workspace items.
   */
  private async syncMediaAttachments(
    parentItem: Zotero.Item,
    store: PaperChatStore,
    pendingMedia: PendingMediaBlob[],
    extraParentItems: Zotero.Item[] = [],
    legacyStorageDirs: string[] = [],
  ): Promise<void> {
    if (typeof Zotero === "undefined") {
      return;
    }
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    if (!io || !pathUtils) {
      return;
    }

    const existingByAssetId = new Map<string, Zotero.Item>();
    const duplicateAttachments: Zotero.Item[] = [];
    for (const att of this.findAllChatMediaAttachments(parentItem)) {
      const id = this.extractAssetIdFromMediaAttachment(att);
      if (!id) continue;
      if (existingByAssetId.has(id)) {
        duplicateAttachments.push(att);
      } else {
        existingByAssetId.set(id, att);
      }
    }
    // Remove duplicate Zotero media attachments for the same assetId (from concurrent offline uploads)
    for (const dup of duplicateAttachments) {
      await this.eraseZoteroItemCleanly(dup);
    }

    // Collect metadata for all referenced assets in the store so self-healing can recover any
    // missing synced Zotero media attachment from local cache, legacy media dir, duplicate workspace items,
    // or inline UTF-8 `textContent` on `file_ref` parts.
    const referencedMeta = new Map<
      string,
      { mimeType: string; caption?: string; model?: string; textContent?: string }
    >();
    for (const session of Object.values(store.sessions)) {
      for (const node of Object.values(session.nodes)) {
        for (const part of node.parts) {
          if (part.type === "media_ref" && part.assetId) {
            referencedMeta.set(part.assetId, {
              mimeType: part.mimeType,
              caption: part.caption,
              model: part.model,
            });
          } else if (part.type === "xray_card" && part.payload.imageAssetId) {
            referencedMeta.set(part.payload.imageAssetId, {
              mimeType: part.payload.imageMimeType || "image/png",
              caption: part.payload.title,
              model: part.payload.model,
            });
          } else if (part.type === "file_ref" && part.assetId) {
            referencedMeta.set(part.assetId, {
              mimeType:
                part.mimeType ||
                (part.kind === "pdf"
                  ? "application/pdf"
                  : part.kind === "text"
                    ? "text/plain"
                    : "application/octet-stream"),
              caption: part.name,
              model: part.model,
              textContent: part.kind === "text" ? part.textContent : undefined,
            });
          }
        }
      }
    }

    const uploadQueue = new Map<
      string,
      { assetId: string; mimeType: string; bytes: Uint8Array; caption?: string; model?: string }
    >();

    for (const blob of pendingMedia) {
      if (!blob.assetId || !blob.dataBase64 || existingByAssetId.has(blob.assetId)) {
        continue;
      }
      uploadQueue.set(blob.assetId, {
        assetId: blob.assetId,
        mimeType: blob.mimeType,
        bytes: decodeBase64(blob.dataBase64),
        caption: blob.caption,
        model: blob.model,
      });
    }

    // Index media attachments sitting on duplicate workspace items so we migrate them cleanly
    const extraMediaByAssetId = new Map<string, Zotero.Item>();
    for (const extraParent of extraParentItems) {
      if (extraParent.id === parentItem.id) continue;
      for (const att of this.findAllChatMediaAttachments(extraParent)) {
        const id = this.extractAssetIdFromMediaAttachment(att);
        if (id && !existingByAssetId.has(id) && !extraMediaByAssetId.has(id)) {
          extraMediaByAssetId.set(id, att);
        }
      }
    }

    for (const [assetId, meta] of referencedMeta.entries()) {
      if (existingByAssetId.has(assetId) || uploadQueue.has(assetId)) {
        continue;
      }
      const extraAtt = extraMediaByAssetId.get(assetId);
      if (extraAtt) {
        const extraPath = await this.ensureAttachmentFileDownloaded(extraAtt);
        if (extraPath) {
          try {
            const bytes = await io.read(extraPath);
            if (bytes.byteLength > 0) {
              uploadQueue.set(assetId, {
                assetId,
                mimeType: meta.mimeType,
                bytes,
                caption: meta.caption,
                model: meta.model,
              });
              continue;
            }
          } catch {
            // Fall through to local/legacy recovery
          }
        }
      }
      const recovered = await this.readLocalOrLegacyMediaBytes(
        assetId,
        meta.mimeType,
        legacyStorageDirs,
        meta.caption,
      );
      if (recovered) {
        uploadQueue.set(assetId, {
          assetId,
          mimeType: recovered.mimeType,
          bytes: recovered.bytes,
          caption: meta.caption,
          model: meta.model,
        });
      } else if (typeof meta.textContent === "string" && meta.textContent.length > 0) {
        // Self-heal legacy or inline-only text `file_ref`s into synced Zotero attachments
        uploadQueue.set(assetId, {
          assetId,
          mimeType: meta.mimeType,
          bytes: new TextEncoder().encode(meta.textContent),
          caption: meta.caption,
          model: meta.model,
        });
      }
    }

    const storeBuffer = this.bufferedLocalMedia.get(store.paperItemKey);
    if (uploadQueue.size === 0) {
      if (storeBuffer) {
        for (const id of existingByAssetId.keys()) {
          storeBuffer.delete(id);
        }
        if (storeBuffer.size === 0) {
          this.bufferedLocalMedia.delete(store.paperItemKey);
        }
      }
      return;
    }

    const tempDir = Zotero.getTempDirectory();
    for (const item of uploadQueue.values()) {
      const ext = mimeToExt(item.mimeType, item.caption);
      const baseName = `${PRISM_CHAT_MEDIA_PREFIX}${item.assetId}`;
      // Place inside a unique subdirectory so the actual temp filename IS exact (`prism-media-<id>.<ext>`)
      // regardless of whether the Zotero version honors `fileBaseName` or derives the name from `file`.
      const stageSubDir = pathUtils.join(
        tempDir.path,
        `prism-media-stage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
      const tempPath = pathUtils.join(stageSubDir, `${baseName}.${ext}`);
      try {
        await io.makeDirectory(stageSubDir, { ignoreExisting: true, createAncestors: true });
        await io.write(tempPath, item.bytes);
        const lowerMime = item.mimeType.toLowerCase();
        const isImg = lowerMime.startsWith("image/");
        const isAudio = lowerMime.startsWith("audio/");
        const cleanCaption = item.caption?.trim().slice(0, 60);
        const title = isImg
          ? item.model
            ? `Prism Image (${item.model})`
            : cleanCaption
              ? `Prism Image · ${cleanCaption}`
              : "Prism Chat Image"
          : isAudio
            ? cleanCaption
              ? `Prism Audio · ${cleanCaption}`
              : "Prism Chat Audio"
            : cleanCaption
              ? item.model
                ? `Prism File · ${cleanCaption} (${item.model})`
                : `Prism File · ${cleanCaption}`
              : "Prism Chat File";
        const mediaAtt = await Zotero.Attachments.importFromFile({
          file: tempPath,
          parentItemID: parentItem.id,
          title,
          contentType: item.mimeType,
          fileBaseName: baseName,
        });
        if (mediaAtt) {
          this.markItemSelfWritten(mediaAtt.id);
          if (!mediaAtt.hasTag?.(PRISM_CHAT_MEDIA_TAG)) {
            mediaAtt.addTag(PRISM_CHAT_MEDIA_TAG);
          }
          await this.markAttachmentDirtyForSync(mediaAtt, true);
          existingByAssetId.set(item.assetId, mediaAtt);
          storeBuffer?.delete(item.assetId);
        }
      } catch (err) {
        logger.error(err, `Failed saving synced Zotero media attachment ${item.assetId}`);
      } finally {
        await io.remove(stageSubDir, { ignoreAbsent: true, recursive: true }).catch(() => {});
      }
    }

    if (storeBuffer) {
      for (const id of existingByAssetId.keys()) {
        storeBuffer.delete(id);
      }
      if (storeBuffer.size === 0) {
        this.bufferedLocalMedia.delete(store.paperItemKey);
      }
    }
  }

  /**
   * Prunes any synced `_ai_chat_media` Zotero child attachments, legacy `storage/<ATT>/media/`
   * files, and device-local `prism-cache/media/` files that are no longer referenced by any
   * remaining session in the chat store.
   */
  private async pruneOrphanedMedia(
    parentItems: Zotero.Item[],
    referencedIds: Set<string>,
    extraLocalAssetIdsToEvict?: Iterable<string>,
  ): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const evictedIds = new Set<string>();

    for (const parentItem of parentItems) {
      for (const mAtt of this.findAllChatMediaAttachments(parentItem)) {
        const assetId = this.extractAssetIdFromMediaAttachment(mAtt);
        if (assetId && !referencedIds.has(assetId)) {
          await this.eraseZoteroItemCleanly(mAtt);
          evictedIds.add(assetId);
        }
      }

      if (io?.getChildren && pathUtils) {
        for (const att of this.findAllChatStoreAttachments(parentItem)) {
          try {
            const storageDir = Zotero.Attachments.getStorageDirectory(att);
            const mediaDir = pathUtils.join(storageDir.path, "media");
            if (await io.exists(mediaDir)) {
              const children = await io.getChildren(mediaDir);
              for (const filePath of children) {
                const baseName = filePath.split(/[\\/]/).pop() ?? "";
                const assetId = baseName.replace(/\.[^.]+$/, "");
                if (assetId && !referencedIds.has(assetId)) {
                  await io.remove(filePath, { ignoreAbsent: true }).catch(() => {});
                  evictedIds.add(assetId);
                }
              }
            }
          } catch {
            // Non-fatal
          }
        }
      }
    }

    if (extraLocalAssetIdsToEvict) {
      for (const id of extraLocalAssetIdsToEvict) {
        if (id && !referencedIds.has(id)) {
          evictedIds.add(id);
        }
      }
    }

    if (evictedIds.size > 0) {
      await this.removeLocalCachedMediaAssets(evictedIds);
    }
  }

  private findChatStoreNotesWithHtml(
    parentItem: Zotero.Item,
  ): Array<{ note: Zotero.Item; html: string; part: number }> {
    const noteIds = parentItem.getNotes?.() ?? [];
    const entries: Array<{ note: Zotero.Item; html: string; part: number }> = [];
    for (const id of noteIds) {
      const note = Zotero.Items.get(id);
      if (!note || note.deleted) continue;
      // Avoid calling `note.getNote()` on unrelated brief notes; check tag first when available
      if (note.hasTag?.(PRISM_BRIEF_TAG)) continue;
      const hasTag = note.hasTag?.(PRISM_CHAT_STORE_TAG);
      if (!hasTag && typeof note.hasTag === "function") {
        // Fallback only for untagged legacy notes if parent has very few notes
        if (noteIds.length > 8) continue;
      }
      const html = String(note.getNote?.() ?? "");
      if (hasTag || html.includes('data-prism-chat-store="1"')) {
        const part = Number(html.match(/data-prism-part="(\d+)"/)?.[1] ?? 1);
        entries.push({ note, html, part });
      }
    }
    entries.sort((a, b) => a.part - b.part);
    return entries;
  }

  private findChatStoreNotes(parentItem: Zotero.Item): Zotero.Item[] {
    return this.findChatStoreNotesWithHtml(parentItem).map((e) => e.note);
  }

  private async readFromAttachmentAdapter(
    parentItem: Zotero.Item,
    storeKey: string,
    knownAttachments?: Zotero.Item[],
  ): Promise<{
    store: PaperChatStore;
    storageDirPaths: string[];
    attachmentCount: number;
  } | null> {
    const attachments = knownAttachments ?? this.findAllChatStoreAttachments(parentItem);
    const io = getIoUtils();
    if (attachments.length === 0 || !io) {
      return null;
    }

    let merged: PaperChatStore | null = null;
    const storageDirPaths: string[] = [];

    for (const att of attachments) {
      try {
        const filePath = await this.ensureAttachmentFileDownloaded(att, PRISM_CHAT_FILENAME);
        if (!filePath) continue;
        const raw = await io.readUTF8(filePath);
        const parsed = parsePaperChatStore(JSON.parse(raw), storeKey);
        if (!parsed) continue;
        void this.healStaleInSyncAttachment(att, `${raw.length}:${parsed.updatedAt}`);
        merged = merged ? mergePaperChatStores(merged, parsed) : parsed;
        const dir = filePath.replace(/[\\/][^\\/]+$/, "");
        if (dir) {
          storageDirPaths.push(dir);
        } else {
          try {
            storageDirPaths.push(Zotero.Attachments.getStorageDirectory(att).path);
          } catch {
            // Non-fatal
          }
        }
      } catch (err) {
        logger.error(err, `Failed reading Prism attachment chat store for ${storeKey}`);
      }
    }

    if (!merged) {
      return null;
    }
    return { store: merged, storageDirPaths, attachmentCount: attachments.length };
  }

  private async readSyncedStoreFromParents(
    parentItems: Zotero.Item[],
    storeKey: string,
  ): Promise<{
    store: PaperChatStore | null;
    legacyStorageDirs: string[];
    hasAnyStoreItem: boolean;
    hasAttachmentItem: boolean;
    hasNoteItem: boolean;
    needsConsolidation: boolean;
  }> {
    let merged: PaperChatStore | null = null;
    const legacyStorageDirs: string[] = [];
    let totalAttachments = 0;
    let totalNoteSets = 0;
    let hasDuplicateNoteParts = false;

    for (const parentItem of parentItems) {
      const attItems = this.findAllChatStoreAttachments(parentItem);
      const noteEntries = this.findChatStoreNotesWithHtml(parentItem);
      totalAttachments += attItems.length;
      if (noteEntries.length > 0) {
        totalNoteSets += 1;
        const seenParts = new Set<number>();
        for (const entry of noteEntries) {
          if (seenParts.has(entry.part)) {
            hasDuplicateNoteParts = true;
          }
          seenParts.add(entry.part);
        }
      }

      if (attItems.length > 0) {
        const fromAttachment = await this.readFromAttachmentAdapter(
          parentItem,
          storeKey,
          attItems,
        );
        if (fromAttachment) {
          legacyStorageDirs.push(...fromAttachment.storageDirPaths);
          merged = merged ? mergePaperChatStores(merged, fromAttachment.store) : fromAttachment.store;
        }
      }

      if (noteEntries.length > 0) {
        const fromNote = decodeStoreFromNoteHtmlParts(
          noteEntries.map((e) => e.html),
          storeKey,
        );
        if (fromNote) {
          merged = merged ? mergePaperChatStores(merged, fromNote) : fromNote;
        }
      }
    }

    const hasAnyStoreItem = totalAttachments > 0 || totalNoteSets > 0;
    const needsConsolidation =
      parentItems.length > 1 ||
      totalAttachments > 1 ||
      (totalAttachments > 0 && totalNoteSets > 0) ||
      hasDuplicateNoteParts;

    return {
      store: merged,
      legacyStorageDirs,
      hasAnyStoreItem,
      hasAttachmentItem: totalAttachments > 0,
      hasNoteItem: totalNoteSets > 0,
      needsConsolidation,
    };
  }

  private async hydrateMediaAssets(
    parentItems: Zotero.Item[],
    legacyStorageDirPaths: string[],
    store: PaperChatStore,
    pendingMedia?: PendingMediaBlob[],
    mode: HydrateMediaMode = "all",
    specificAssetIds?: Set<string>,
  ): Promise<Record<string, string>> {
    if (mode === "none") {
      return {};
    }
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const result: Record<string, string> = {};

    const mediaRefs = new Map<string, { mimeType: string; filename?: string }>();
    const collectFromNode = (node: PaperChatStore["sessions"][string]["nodes"][string]) => {
      for (const part of node.parts) {
        if (part.type === "media_ref") {
          if (!specificAssetIds || specificAssetIds.has(part.assetId)) {
            mediaRefs.set(part.assetId, { mimeType: part.mimeType, filename: part.caption });
          }
        } else if (part.type === "xray_card" && part.payload.imageAssetId) {
          if (!specificAssetIds || specificAssetIds.has(part.payload.imageAssetId)) {
            mediaRefs.set(part.payload.imageAssetId, {
              mimeType: part.payload.imageMimeType || "image/png",
              filename: part.payload.title,
            });
          }
        } else if (part.type === "file_ref" && part.assetId) {
          // Never eagerly base64-encode multi-MB binary `file_ref` attachments on paper open/switch
          // unless full hydration or explicit `specificAssetIds` was requested.
          if (mode === "active-visuals" && !specificAssetIds) {
            continue;
          }
          if (!specificAssetIds || specificAssetIds.has(part.assetId)) {
            mediaRefs.set(part.assetId, {
              mimeType:
                part.mimeType ||
                (part.kind === "pdf"
                  ? "application/pdf"
                  : part.kind === "text"
                    ? "text/plain"
                    : "application/octet-stream"),
              filename: part.name,
            });
          }
        }
      }
    };

    if (mode === "active-visuals" && !specificAssetIds) {
      const activeSession =
        (store.activeSessionId ? store.sessions[store.activeSessionId] : null) ??
        Object.values(store.sessions)[0] ??
        null;
      if (activeSession) {
        // Walk only the active branch nodes so opening a paper with 10 sessions / 50 images
        // doesn't read & base64-encode inactive sessions or archived branches.
        const visited = new Set<string>();
        let curId: string | null = activeSession.activeLeafId;
        while (curId && !visited.has(curId)) {
          visited.add(curId);
          const node = activeSession.nodes[curId];
          if (!node) break;
          collectFromNode(node);
          curId = node.parentId;
        }
      }
    } else {
      for (const session of Object.values(store.sessions)) {
        for (const node of Object.values(session.nodes)) {
          collectFromNode(node);
        }
      }
    }

    if (mediaRefs.size === 0) {
      return result;
    }

    // 1. Hydrate from any in-memory pending media blobs first (instant during debounce/flush/localOnly)
    if (pendingMedia && pendingMedia.length > 0) {
      for (const blob of pendingMedia) {
        if (mediaRefs.has(blob.assetId) && blob.dataBase64) {
          result[blob.assetId] = `data:${blob.mimeType};base64,${blob.dataBase64}`;
        }
      }
    }

    if (!io || !pathUtils) {
      return result;
    }

    // Check if anything still needs disk I/O
    const hasMissing = () => {
      for (const assetId of mediaRefs.keys()) {
        if (!result[assetId]) return true;
      }
      return false;
    };
    if (!hasMissing()) {
      return result;
    }

    // 2. Hydrate from first-class synced Zotero child media attachments (`_ai_chat_media`)
    if (parentItems.length > 0) {
      const attByAssetId = new Map<string, Zotero.Item>();
      for (const parentItem of parentItems) {
        for (const att of this.findAllChatMediaAttachments(parentItem)) {
          const aid = this.extractAssetIdFromMediaAttachment(att);
          if (aid && !attByAssetId.has(aid)) {
            attByAssetId.set(aid, att);
          }
        }
      }

      for (const [assetId, info] of mediaRefs.entries()) {
        if (result[assetId]) continue;
        const att = attByAssetId.get(assetId);
        if (!att) continue;
        try {
          const ext = mimeToExt(info.mimeType, info.filename);
          const filePath = await this.ensureAttachmentFileDownloaded(
            att,
            `${PRISM_CHAT_MEDIA_PREFIX}${assetId}.${ext}`,
          );
          if (filePath) {
            const bytes = await io.read(filePath);
            result[assetId] = `data:${info.mimeType};base64,${encodeBase64(bytes)}`;
          }
        } catch {
          // Non-fatal: fall through to legacy/cache recovery
        }
      }
    }

    if (!hasMissing()) {
      return result;
    }

    // Build directory child index once per fallback dir instead of scanning dir per missing asset
    const readFromIndexedDir = async (dirPath: string): Promise<void> => {
      if (!hasMissing()) return;
      if (typeof io.getChildren === "function") {
        try {
          if (!(await io.exists(dirPath))) return;
          const children = await io.getChildren(dirPath);
          const byStem = new Map<string, string>();
          for (const childPath of children) {
            const base = childPath.split(/[\\/]/).pop() ?? "";
            const stem = base.replace(/\.[^.]+$/, "");
            if (stem && !byStem.has(stem)) {
              byStem.set(stem, childPath);
            }
          }
          for (const [assetId, info] of mediaRefs.entries()) {
            if (result[assetId]) continue;
            const safeId = assetId.replace(/[^a-zA-Z0-9_-]/g, "");
            const fullPath = byStem.get(safeId);
            if (!fullPath) continue;
            try {
              const bytes = await io.read(fullPath);
              result[assetId] = `data:${info.mimeType};base64,${encodeBase64(bytes)}`;
            } catch {
              // Skip unreadable file
            }
          }
          return;
        } catch {
          // Fall through to legacy helper
        }
      }
      for (const [assetId, info] of mediaRefs.entries()) {
        if (result[assetId]) continue;
        const bytes = await this.readMediaBytesFromDir(
          dirPath,
          assetId,
          info.mimeType,
          info.filename,
        );
        if (bytes) {
          result[assetId] = `data:${info.mimeType};base64,${encodeBase64(bytes)}`;
        }
      }
    };

    // 3. Fallback to legacy `storage/<CHAT_ATT_KEY>/media/` directories
    for (const legacyStorageDirPath of legacyStorageDirPaths) {
      await readFromIndexedDir(pathUtils.join(legacyStorageDirPath, "media"));
    }

    // 4. Fallback to device-local profile media cache
    const localMediaDir = this.getLocalMediaCacheDir();
    if (localMediaDir) {
      await readFromIndexedDir(localMediaDir);
    }

    return result;
  }

  /**
   * Lazily hydrates a targeted set of media/file asset IDs for the UI (e.g., when switching to
   * another session/branch or expanding a preview).
   */
  public async hydrateSpecificAssets(
    storeKey: string,
    store: PaperChatStore,
    assetIds: string[],
    libraryID?: number,
  ): Promise<Record<string, string>> {
    const wanted = new Set(assetIds.filter(Boolean));
    if (wanted.size === 0) return {};
    const { all: parentItems } = await this.resolveHostItems(storeKey, false, libraryID);
    const pending = this.pendingFlushes.get(storeKey);
    const bufferedForKey = this.bufferedLocalMedia.get(storeKey);
    const inMemoryPendingMedia: PendingMediaBlob[] = [
      ...(pending?.pendingMedia ?? []),
      ...(bufferedForKey ? Array.from(bufferedForKey.values()) : []),
    ];
    return this.hydrateMediaAssets(parentItems, [], store, inMemoryPendingMedia, "all", wanted);
  }

  /**
   * Loads the chat store for a paper (or workspace), merging synced Zotero storage
   * with local cache deterministically if offline changes diverged across devices (FR-2.5 & FR-2.6).
   */
  public async loadStore(
    storeKey: string,
    defaultScope: ChatScope,
    storageMode: StorageMode,
    libraryID?: number,
    options?: LoadStoreOptions,
  ): Promise<{
    store: PaperChatStore;
    mergedConflict: boolean;
    mediaDataUrls: Record<string, string>;
  }> {
    // If there is an unsaved pending flush for this key, use its latest in-memory store immediately
    const pending = this.pendingFlushes.get(storeKey);
    const cachedRecord = pending ? null : await this.readLocalCache(storeKey);
    const localCache = pending?.store ?? cachedRecord?.store ?? null;
    const localWasPreviouslySynced = pending ? false : Boolean(cachedRecord?.wasSynced);

    const { all: parentItems } = await this.resolveHostItems(storeKey, false, libraryID);
    const {
      store: syncedStore,
      legacyStorageDirs,
      hasAnyStoreItem,
      needsConsolidation,
    } = parentItems.length > 0
      ? await this.readSyncedStoreFromParents(parentItems, storeKey)
      : {
          store: null,
          legacyStorageDirs: [],
          hasAnyStoreItem: false,
          needsConsolidation: false,
        };

    let finalStore: PaperChatStore;
    let mergedConflict = false;

    if (localCache && syncedStore) {
      if (areStoresEquivalent(localCache, syncedStore)) {
        finalStore = syncedStore;
        // Skip redundant local cache rewrite when already marked synced and identical
        if (!localWasPreviouslySynced) {
          await this.writeLocalCache(finalStore, true);
        }
        if (needsConsolidation) {
          this.scheduleSave(finalStore, storageMode, [], false, undefined, libraryID);
        }
      } else if (localWasPreviouslySynced) {
        finalStore = syncedStore;
        await this.writeLocalCache(finalStore, true);
        const staleLocalIds = collectReferencedMediaAssetIds(localCache);
        const keepIds = collectReferencedMediaAssetIds(finalStore);
        await this.pruneOrphanedMedia(parentItems, keepIds, staleLocalIds);
        if (needsConsolidation) {
          this.scheduleSave(finalStore, storageMode, [], false, undefined, libraryID);
        }
      } else {
        // Genuine concurrent offline edits on this device: merge deterministically with tombstones
        finalStore = mergePaperChatStores(localCache, syncedStore);
        const differsFromRemote = !areStoresEquivalent(finalStore, syncedStore);
        mergedConflict = differsFromRemote;
        await this.writeLocalCache(finalStore, !differsFromRemote);
        if (differsFromRemote || needsConsolidation) {
          this.scheduleSave(finalStore, storageMode, [], false, undefined, libraryID);
        }
      }
    } else if (syncedStore) {
      finalStore = syncedStore;
      await this.writeLocalCache(finalStore, true);
      if (needsConsolidation) {
        this.scheduleSave(finalStore, storageMode, [], false, undefined, libraryID);
      }
    } else if (localCache && (!localWasPreviouslySynced || hasAnyStoreItem)) {
      finalStore = localCache;
    } else {
      if (localCache && localWasPreviouslySynced) {
        const io = getIoUtils();
        const cachePath = this.getLocalCacheFilePath(storeKey);
        if (io && cachePath) {
          await io.remove(cachePath, { ignoreAbsent: true }).catch(() => {});
        }
        const staleMediaIds = collectReferencedMediaAssetIds(localCache);
        if (staleMediaIds.size > 0) {
          await this.removeLocalCachedMediaAssets(staleMediaIds);
        }
        void chatSearchIndexManager.removeStore(storeKey);
      }
      finalStore = createEmptyStore(storeKey, defaultScope);
    }

    // Guarantee at least one active session exists
    if (Object.keys(finalStore.sessions).length === 0) {
      finalStore = {
        ...createEmptyStore(storeKey, defaultScope),
        ...(finalStore.deletedSessions ? { deletedSessions: finalStore.deletedSessions } : {}),
      };
    } else if (!finalStore.activeSessionId || !finalStore.sessions[finalStore.activeSessionId]) {
      const newest = Object.values(finalStore.sessions).sort((a, b) => b.updatedAt - a.updatedAt)[0];
      finalStore = { ...finalStore, activeSessionId: newest?.id ?? null };
    }

    if (hasStoreMeaningfulContent(finalStore)) {
      void chatSearchIndexManager.indexStore(finalStore, libraryID);
    }

    const hydrateMode = options?.hydrateMedia ?? "all";
    const bufferedForKey = this.bufferedLocalMedia.get(storeKey);
    const inMemoryPendingMedia: PendingMediaBlob[] = [
      ...(pending?.pendingMedia ?? []),
      ...(bufferedForKey ? Array.from(bufferedForKey.values()) : []),
    ];
    const mediaDataUrls = await this.hydrateMediaAssets(
      parentItems,
      legacyStorageDirs,
      finalStore,
      inMemoryPendingMedia,
      hydrateMode,
    );

    return { store: finalStore, mergedConflict, mediaDataUrls };
  }

  /**
   * Writes local cache immediately for instant responsiveness, then debounces writing to
   * Zotero's synced stored attachment or child note to protect WebDAV quotas (FR-2.4).
   * Whenever new media blobs (`pendingMedia`) are included, flushes immediately so generated
   * images and files are committed as synced Zotero child attachments without waiting for the debounce.
   */
  public scheduleSave(
    store: PaperChatStore,
    storageMode: StorageMode,
    pendingMedia: PendingMediaBlob[] = [],
    immediate = false,
    onStatus?: (status: ChatSyncStatus) => void,
    libraryID?: number,
    options?: { localOnly?: boolean },
  ): void {
    const existing = this.pendingFlushes.get(store.paperItemKey);
    const mergedIncoming = existing
      ? preserveExistingMediaRefsInStore(store, existing.store)
      : store;
    const cleanStore = sanitizeStoreForPersistence(mergedIncoming);
    const storeKey = cleanStore.paperItemKey;

    // Retain all newly attached/generated media blobs in memory until Zotero sync commits them
    // so a `localOnly: true` mid-stream draft never races with disk cache I/O on completion/error.
    if (pendingMedia.length > 0) {
      let storeBuf = this.bufferedLocalMedia.get(storeKey);
      if (!storeBuf) {
        storeBuf = new Map<string, PendingMediaBlob>();
        this.bufferedLocalMedia.set(storeKey, storeBuf);
      }
      for (const blob of pendingMedia) {
        if (blob.assetId && blob.dataBase64) {
          storeBuf.set(blob.assetId, blob);
        }
      }
    }

    // Fast non-synced local cache updates right away (marked unsynced until Zotero write completes)
    void this.writeLocalCache(cleanStore, false, true);
    if (pendingMedia.length > 0) {
      void this.writeLocalMediaCache(pendingMedia);
    }
    // Skip re-indexing the global chat search JSON on transient `localOnly` mid-stream drafts
    if (!options?.localOnly && hasStoreMeaningfulContent(cleanStore)) {
      void chatSearchIndexManager.indexStore(cleanStore, libraryID);
    }

    if (options?.localOnly) {
      if (existing?.timer) {
        clearTimeout(existing.timer);
      }
      this.pendingFlushes.delete(storeKey);
      return;
    }

    if (existing?.timer) {
      clearTimeout(existing.timer);
    }

    const mediaById = new Map<string, PendingMediaBlob>();
    const buffered = this.bufferedLocalMedia.get(storeKey);
    if (buffered) {
      for (const blob of buffered.values()) {
        mediaById.set(blob.assetId, blob);
      }
    }
    for (const blob of existing?.pendingMedia ?? []) {
      mediaById.set(blob.assetId, blob);
    }
    for (const blob of pendingMedia) {
      mediaById.set(blob.assetId, blob);
    }
    const combinedMedia = Array.from(mediaById.values());
    const shouldFlushNow = immediate || combinedMedia.length > 0;

    const entry: PendingFlushEntry = {
      store: cleanStore,
      storageMode,
      libraryID: libraryID ?? existing?.libraryID,
      pendingMedia: combinedMedia,
      timer: null,
      onStatus: onStatus ?? existing?.onStatus,
    };

    if (shouldFlushNow) {
      this.pendingFlushes.set(storeKey, entry);
      // Coalesce overlapping immediate flushes: if a write is already running for this storeKey,
      // `executeFlush`'s finally hook will drain the latest pending entry once it finishes.
      if (!this.inFlightWrites.has(storeKey)) {
        void this.executeFlush(storeKey);
      }
      return;
    }

    entry.onStatus?.({
      storeKey,
      state: "saving",
      storageMode,
      detail: "Queued for Zotero sync…",
    });

    entry.timer = setTimeout(() => {
      void this.executeFlush(storeKey);
    }, DEFAULT_FLUSH_DEBOUNCE_MS);

    this.pendingFlushes.set(storeKey, entry);
  }

  private async executeFlush(storeKey: string): Promise<void> {
    if (this.inFlightWrites.has(storeKey)) {
      return;
    }
    const entry = this.pendingFlushes.get(storeKey);
    if (!entry) {
      return;
    }
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.pendingFlushes.delete(storeKey);

    // Avoid creating empty Zotero attachment/note clutter for untouched blank sessions
    if (!hasStoreMeaningfulContent(entry.store) && entry.pendingMedia.length === 0) {
      entry.onStatus?.({
        storeKey,
        state: "idle",
        storageMode: entry.storageMode,
      });
      return;
    }

    const nextWrite = (async () => {
      entry.onStatus?.({
        storeKey,
        state: "saving",
        storageMode: entry.storageMode,
      });

      try {
        // Pre-write merge guard: read any newer synced store on disk first so concurrent
        // background sync arrivals from another device are NEVER blindly overwritten, while
        // local `deletedSessions` tombstones keep intentional deletions intact.
        let storeToWrite = entry.store;
        const { primary: existingPrimary, all: existingParents } = await this.resolveHostItems(
          storeKey,
          false,
          entry.libraryID,
        );
        let legacyDirs: string[] = [];
        let skipStorageWrite = false;
        if (existingParents.length > 0) {
          const diskRead = await this.readSyncedStoreFromParents(existingParents, storeKey);
          legacyDirs = diskRead.legacyStorageDirs;
          if (diskRead.store) {
            const equivalent = areStoresEquivalent(storeToWrite, diskRead.store);
            const adapterMatches =
              entry.storageMode === "attachment"
                ? diskRead.hasAttachmentItem && !diskRead.hasNoteItem
                : diskRead.hasNoteItem && !diskRead.hasAttachmentItem;
            if (
              equivalent &&
              adapterMatches &&
              !diskRead.needsConsolidation &&
              entry.pendingMedia.length === 0
            ) {
              // No-op flush guard: skip redundant SQLite/WebDAV re-upload on unchanged stores
              skipStorageWrite = true;
            } else if (!equivalent) {
              storeToWrite = sanitizeStoreForPersistence(
                mergePaperChatStores(storeToWrite, diskRead.store),
              );
            }
          }
        }

        if (!skipStorageWrite) {
          await this.runSelfWrite(async () => {
            if (entry.storageMode === "attachment") {
              await this.writeToAttachmentAdapter(
                storeToWrite,
                entry.pendingMedia,
                entry.libraryID,
                existingPrimary ? existingParents : [],
                legacyDirs,
              );
            } else {
              await this.writeToNoteAdapter(
                storeToWrite,
                entry.pendingMedia,
                entry.libraryID,
                existingPrimary ? existingParents : [],
                legacyDirs,
              );
            }
          });
        }
        await this.writeLocalCache(storeToWrite, true, true);
        if (hasStoreMeaningfulContent(storeToWrite)) {
          void chatSearchIndexManager.indexStore(storeToWrite, entry.libraryID);
        }

        entry.onStatus?.({
          storeKey,
          state: "saved",
          storageMode: entry.storageMode,
          lastSavedAt: Date.now(),
        });
      } catch (err) {
        logger.error(err, `Failed persisting Prism chat store for ${storeKey}`);
        entry.onStatus?.({
          storeKey,
          state: "error",
          storageMode: entry.storageMode,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    })();

    this.inFlightWrites.set(storeKey, nextWrite);
    try {
      await nextWrite;
    } finally {
      if (this.inFlightWrites.get(storeKey) === nextWrite) {
        this.inFlightWrites.delete(storeKey);
      }
      // If another immediate save arrived while this write was in flight, coalesce into 1 follow-up flush
      const queued = this.pendingFlushes.get(storeKey);
      if (queued && !queued.timer) {
        void this.executeFlush(storeKey);
      }
    }
  }

  /**
   * Cleans up duplicate workspace items once their chat stores & media attachments have been
   * consolidated onto the canonical workspace item.
   */
  private async consolidateExtraWorkspaceItems(
    canonicalParent: Zotero.Item,
    allParents: Zotero.Item[],
  ): Promise<void> {
    if (allParents.length <= 1) return;
    for (const extra of allParents) {
      if (extra.id === canonicalParent.id) continue;
      for (const att of this.findAllChatStoreAttachments(extra)) {
        await this.eraseZoteroItemCleanly(att);
      }
      for (const mAtt of this.findAllChatMediaAttachments(extra)) {
        await this.eraseZoteroItemCleanly(mAtt);
      }
      for (const note of this.findChatStoreNotes(extra)) {
        await this.eraseZoteroItemCleanly(note);
      }
      const remainingAtts = extra.getAttachments?.() ?? [];
      const remainingNotes = extra.getNotes?.() ?? [];
      if (remainingAtts.length === 0 && remainingNotes.length === 0) {
        await this.eraseZoteroItemCleanly(extra);
      }
    }
  }

  /**
   * Mode A — Dedicated Stored Child Attachment (`storage/<ATT_KEY>/prism-chat-history.json`
   * + synced `_ai_chat_media` child attachments), explicitly marked dirty for Zotero File Sync /
   * WebDAV on every write (FR-2.1). Consolidates duplicate conflict attachments and removes
   * obsolete Note-mode `_ai_chat_store` notes after storage-mode switches.
   */
  private async writeToAttachmentAdapter(
    store: PaperChatStore,
    pendingMedia: PendingMediaBlob[],
    libraryID?: number,
    knownParents: Zotero.Item[] = [],
    legacyStorageDirs: string[] = [],
  ): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    if (!io || !pathUtils || typeof Zotero === "undefined") {
      return;
    }

    const resolved =
      knownParents.length > 0
        ? { primary: knownParents[0]!, all: knownParents }
        : await this.resolveHostItems(store.paperItemKey, true, libraryID);
    const parentItem = resolved.primary;
    if (!parentItem) {
      return;
    }

    const jsonText = JSON.stringify(sanitizeStoreForPersistence(store));
    const allAtts = this.findAllChatStoreAttachments(parentItem);
    let att: Zotero.Item | null = allAtts[0] ?? null;

    if (!att) {
      // Import via unique temp subdirectory with exact basename `prism-chat-history.json`
      // so Zotero creates a genuine STORED child attachment (`LINK_MODE_IMPORTED_FILE`).
      const tempDir = Zotero.getTempDirectory();
      const stageSubDir = pathUtils.join(
        tempDir.path,
        `prism-chat-stage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
      const tempPath = pathUtils.join(stageSubDir, PRISM_CHAT_FILENAME);
      await io.makeDirectory(stageSubDir, { ignoreExisting: true, createAncestors: true });
      await io.writeUTF8(tempPath, jsonText);
      try {
        att = await Zotero.Attachments.importFromFile({
          file: tempPath,
          parentItemID: parentItem.id,
          title: "Prism Chat History",
          contentType: "application/json",
          fileBaseName: "prism-chat-history",
        });
      } finally {
        await io.remove(stageSubDir, { ignoreAbsent: true, recursive: true }).catch(() => {});
      }
    } else {
      const storageDir = Zotero.Attachments.getStorageDirectory(att);
      await io.makeDirectory(storageDir.path, { ignoreExisting: true, createAncestors: true });
      // Always overwrite the exact file registered on `att` (`item.getFilePath()`), even if a
      // prior Zotero conflict renamed it (e.g. `prism-chat-history (1).json`), so Zotero's file
      // sync hash & mtime checks always inspect the file we just updated.
      const registeredPath = (await att.getFilePathAsync?.().catch(() => "")) || "";
      const fallbackName = String(att.attachmentFilename ?? "").trim() || PRISM_CHAT_FILENAME;
      const targetPath = registeredPath || pathUtils.join(storageDir.path, fallbackName);
      await io.writeUTF8(targetPath, jsonText);
      // Guard against Zotero's 1-second `checkFileModTime` tolerance on rapid back-to-back saves
      const syncedMtime = (att as Zotero.Item & { attachmentSyncedModificationTime?: number })
        .attachmentSyncedModificationTime;
      if (
        typeof syncedMtime === "number" &&
        Number.isFinite(syncedMtime) &&
        Math.floor(Date.now() / 1000) <= Math.floor(syncedMtime / 1000) &&
        typeof io.setModificationTime === "function"
      ) {
        await io.setModificationTime(targetPath, syncedMtime + 1500).catch(() => {});
      }
    }

    // Persist & self-heal all multimodal media referenced by this store as first-class synced Zotero attachments
    await this.syncMediaAttachments(
      parentItem,
      store,
      pendingMedia,
      resolved.all,
      legacyStorageDirs,
    );

    if (att) {
      this.markItemSelfWritten(att.id);
      if (!att.hasTag?.(PRISM_CHAT_STORE_TAG)) {
        att.addTag(PRISM_CHAT_STORE_TAG);
      }
      // Always force-mark modified JSON attachment dirty for Zotero File Sync / WebDAV upload
      await this.markAttachmentDirtyForSync(att, true);
    }

    // Consolidate any duplicate `_ai_chat_store` attachments (created offline on 2 devices)
    for (let i = 1; i < allAtts.length; i += 1) {
      const dup = allAtts[i];
      if (dup && dup.id !== att?.id) {
        await this.eraseZoteroItemCleanly(dup);
      }
    }

    // Remove obsolete `_ai_chat_store` notes if the user switched from Note mode -> Attachment mode
    for (const staleNote of this.findChatStoreNotes(parentItem)) {
      await this.eraseZoteroItemCleanly(staleNote);
    }

    // Prune any orphaned media attachments if tombstones dropped sessions during merge
    if (store.deletedSessions && Object.keys(store.deletedSessions).length > 0) {
      await this.pruneOrphanedMedia(resolved.all, collectReferencedMediaAssetIds(store));
    }

    if (store.paperItemKey === WORKSPACE_STORE_KEY) {
      await this.consolidateExtraWorkspaceItems(parentItem, resolved.all);
    }
  }

  /**
   * Mode B — Tagged Child Note Adapter with automatic <180K char part rollover (FR-2.1 & FR-2.4).
   * Still persists generated/attached images and PDFs as synced `_ai_chat_media` child attachments,
   * and removes obsolete Attachment-mode `_ai_chat_store` JSON attachments after migrating legacy media.
   */
  private async writeToNoteAdapter(
    store: PaperChatStore,
    pendingMedia: PendingMediaBlob[],
    libraryID?: number,
    knownParents: Zotero.Item[] = [],
    legacyStorageDirs: string[] = [],
  ): Promise<void> {
    if (typeof Zotero === "undefined") {
      return;
    }

    const resolved =
      knownParents.length > 0
        ? { primary: knownParents[0]!, all: knownParents }
        : await this.resolveHostItems(store.paperItemKey, true, libraryID);
    const parentItem = resolved.primary;
    if (!parentItem) {
      return;
    }

    // Sync & migrate all media BEFORE cleaning up any legacy JSON attachments
    await this.syncMediaAttachments(
      parentItem,
      store,
      pendingMedia,
      resolved.all,
      legacyStorageDirs,
    );

    const paperTitle = String(parentItem.getField?.("title") ?? "").trim() || undefined;
    const parts = encodeStoreToNoteHtmlParts(store, { paperTitle });
    const existingNotes = this.findChatStoreNotes(parentItem);

    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]!;
      const existing = existingNotes[i];
      if (existing) {
        this.markItemSelfWritten(existing.id);
        existing.setNote(part.html);
        if (!existing.hasTag?.(PRISM_CHAT_STORE_TAG)) {
          existing.addTag(PRISM_CHAT_STORE_TAG);
        }
        await existing.saveTx();
      } else {
        const note = new Zotero.Item("note");
        note.libraryID = parentItem.libraryID;
        note.parentKey = parentItem.key;
        note.setNote(part.html);
        note.addTag(PRISM_CHAT_STORE_TAG);
        await note.saveTx();
        this.markItemSelfWritten(note.id);
      }
    }

    // Remove obsolete trailing or duplicate conflict part notes
    for (let i = parts.length; i < existingNotes.length; i += 1) {
      const obsolete = existingNotes[i];
      if (obsolete) {
        await this.eraseZoteroItemCleanly(obsolete);
      }
    }

    // Remove obsolete `_ai_chat_store` JSON attachments if switched from Attachment mode -> Note mode
    for (const staleAtt of this.findAllChatStoreAttachments(parentItem)) {
      await this.eraseZoteroItemCleanly(staleAtt);
    }

    if (store.deletedSessions && Object.keys(store.deletedSessions).length > 0) {
      await this.pruneOrphanedMedia(resolved.all, collectReferencedMediaAssetIds(store));
    }

    if (store.paperItemKey === WORKSPACE_STORE_KEY) {
      await this.consolidateExtraWorkspaceItems(parentItem, resolved.all);
    }
  }

  /**
   * Flushes all pending debounced writes immediately (called on paper switch or window shutdown).
   */
  public async flushAll(): Promise<void> {
    const keys = Array.from(this.pendingFlushes.keys());
    await Promise.all(keys.map((key) => this.executeFlush(key)));
    await Promise.all(Array.from(this.inFlightWrites.values()).map((p) => p.catch(() => {})));
  }

  /**
   * Persists a session deletion cleanly:
   * - If no meaningful chat history remains for this item/workspace, ERASES the corresponding
   *   Zotero JSON attachment (`prism-chat-history.json`), `_ai_chat_store` child notes, local cache
   *   JSON file, and (if empty) the standalone workspace item.
   * - Otherwise immediately writes the updated JSON and prunes orphaned media assets.
   */
  public async deleteSessionAndSync(
    updatedStore: PaperChatStore,
    storageMode: StorageMode,
    onStatus?: (status: ChatSyncStatus) => void,
    libraryID?: number,
    options?: { deleteAll?: boolean; deletedSessionId?: string },
  ): Promise<{ purgedItem: boolean; finalStore: PaperChatStore }> {
    let cleanStore = sanitizeStoreForPersistence(updatedStore);
    const storeKey = cleanStore.paperItemKey;
    const deleteAll = Boolean(options?.deleteAll);

    // Ensure tombstone is recorded even if caller passed a store without `deletedSessions`
    if (options?.deletedSessionId && options.deletedSessionId !== "__all__") {
      const prevTs = cleanStore.deletedSessions?.[options.deletedSessionId] ?? 0;
      const tombstoneTs = Math.max(prevTs, cleanStore.updatedAt || Date.now());
      cleanStore = {
        ...cleanStore,
        deletedSessions: {
          ...(cleanStore.deletedSessions ?? {}),
          [options.deletedSessionId]: tombstoneTs,
        },
      };
    }

    // Cancel any queued debounced write for this storeKey so it can't resurrect the deleted session
    const queued = this.pendingFlushes.get(storeKey);
    if (queued?.timer) {
      clearTimeout(queued.timer);
    }
    this.pendingFlushes.delete(storeKey);

    // Wait for any in-flight write on this storeKey to settle first
    const prevWrite = this.inFlightWrites.get(storeKey);
    if (prevWrite) {
      await prevWrite.catch(() => {});
    }

    const io = getIoUtils();
    const { all: parentItems } = await this.resolveHostItems(storeKey, false, libraryID);
    const prevLocalCache = await this.readLocalCache(storeKey);
    const diskRead =
      parentItems.length > 0
        ? await this.readSyncedStoreFromParents(parentItems, storeKey)
        : { store: null, legacyStorageDirs: [], hasAnyStoreItem: false, needsConsolidation: false };

    // Collect all previously referenced media IDs so every orphaned file is cleaned up locally too
    const priorAssetIds = new Set<string>();
    if (prevLocalCache?.store) {
      for (const id of collectReferencedMediaAssetIds(prevLocalCache.store)) priorAssetIds.add(id);
    }
    if (diskRead.store) {
      for (const id of collectReferencedMediaAssetIds(diskRead.store)) priorAssetIds.add(id);
    }

    // Reconcile against any concurrent synced sessions from another device before deciding to purge
    if (diskRead.store) {
      if (deleteAll) {
        const clearTs = Math.max(cleanStore.updatedAt, Date.now());
        const extraTombstones: Record<string, number> = { ...(cleanStore.deletedSessions ?? {}) };
        for (const sid of Object.keys(diskRead.store.sessions)) {
          extraTombstones[sid] = Math.max(extraTombstones[sid] ?? 0, clearTs);
        }
        cleanStore = sanitizeStoreForPersistence({
          ...cleanStore,
          updatedAt: clearTs,
          deletedSessions: extraTombstones,
        });
      } else {
        cleanStore = sanitizeStoreForPersistence(mergePaperChatStores(cleanStore, diskRead.store));
      }
    }

    const hasRemaining = hasStoreMeaningfulContent(cleanStore);

    if (!hasRemaining) {
      this.bufferedLocalMedia.delete(storeKey);
      // Remove local non-synced profile cache JSON and all local cached media blobs
      const cachePath = this.getLocalCacheFilePath(storeKey);
      if (io && cachePath) {
        await io.remove(cachePath, { ignoreAbsent: true }).catch(() => {});
      }
      if (priorAssetIds.size > 0) {
        await this.removeLocalCachedMediaAssets(priorAssetIds);
      }
      await chatSearchIndexManager.removeStore(storeKey).catch(() => {});

      let purgedItem = false;
      await this.runSelfWrite(async () => {
        for (const parentItem of parentItems) {
          // Erase ALL matching stored JSON attachments (`prism-chat-history.json`) and their storage dirs
          for (const att of this.findAllChatStoreAttachments(parentItem)) {
            if (await this.eraseZoteroItemCleanly(att)) {
              purgedItem = true;
            }
          }
          // Erase ALL synced `_ai_chat_media` child attachments and their local cache files
          const mediaAssetIdsOnParent: string[] = [];
          for (const mAtt of this.findAllChatMediaAttachments(parentItem)) {
            const assetId = this.extractAssetIdFromMediaAttachment(mAtt);
            if (assetId) mediaAssetIdsOnParent.push(assetId);
            if (await this.eraseZoteroItemCleanly(mAtt)) {
              purgedItem = true;
            }
          }
          if (mediaAssetIdsOnParent.length > 0) {
            await this.removeLocalCachedMediaAssets(mediaAssetIdsOnParent);
          }
          // Erase ALL `_ai_chat_store` child notes
          for (const note of this.findChatStoreNotes(parentItem)) {
            if (await this.eraseZoteroItemCleanly(note)) {
              purgedItem = true;
            }
          }
          // If standalone workspace item now has no children left, erase it too
          if (storeKey === WORKSPACE_STORE_KEY) {
            const remainingAtts = parentItem.getAttachments?.() ?? [];
            const remainingNotes = parentItem.getNotes?.() ?? [];
            if (remainingAtts.length === 0 && remainingNotes.length === 0) {
              if (await this.eraseZoteroItemCleanly(parentItem)) {
                purgedItem = true;
              }
            }
          }
        }
      });

      onStatus?.({
        storeKey,
        state: "idle",
        storageMode,
        detail: purgedItem
          ? "Deleted chat history and removed synced Zotero items & attachments."
          : "Deleted chat history.",
      });
      return { purgedItem, finalStore: cleanStore };
    }

    // Remaining sessions exist: persist updated JSON (with deletion tombstone) immediately and prune orphaned media
    this.scheduleSave(cleanStore, storageMode, [], true, onStatus, libraryID);
    const inFlight = this.inFlightWrites.get(storeKey);
    if (inFlight) {
      await inFlight.catch(() => {});
    }

    const persistedCache = await this.readLocalCache(storeKey);
    const finalStore = persistedCache?.store ?? cleanStore;

    try {
      const referencedIds = collectReferencedMediaAssetIds(finalStore);
      const storeBuf = this.bufferedLocalMedia.get(storeKey);
      if (storeBuf) {
        for (const id of Array.from(storeBuf.keys())) {
          if (!referencedIds.has(id)) {
            storeBuf.delete(id);
          }
        }
        if (storeBuf.size === 0) {
          this.bufferedLocalMedia.delete(storeKey);
        }
      }
      await this.pruneOrphanedMedia(parentItems, referencedIds, priorAssetIds);
    } catch (err) {
      logger.debug(`Non-fatal media cleanup warning after session deletion: ${String(err)}`);
    }

    return { purgedItem: false, finalStore };
  }

  /**
   * Tears down pending timers and flushes all queued stores cleanly on plugin shutdown (`NFR-2`).
   */
  public destroy(): void {
    chatSearchIndexManager.destroy();
    void this.flushAll().finally(() => {
      this.inFlightWrites.clear();
      this.bufferedLocalMedia.clear();
      this.healedAttachmentFingerprints.clear();
      this.localCacheWriteSeq.clear();
    });
  }

  /**
   * Exports a session (active branch or full tree) to a Markdown file or clean Zotero Note (FR-2.7).
   */
  public async exportSession(
    win: Window,
    request: ChatExportRequest,
    storageMode: StorageMode,
    libraryID?: number,
  ): Promise<ChatExportResult> {
    const { store } = await this.loadStore(request.storeKey, "paper", storageMode, libraryID, {
      hydrateMedia: "none",
    });
    const session = store.sessions[request.sessionId];
    if (!session) {
      return {
        ok: false,
        format: request.format,
        message: "Session not found for export.",
      };
    }

    if (request.format === "zotero-note") {
      try {
        const parentItem = await this.resolveHostItem(request.storeKey, false, libraryID);
        const note = new Zotero.Item("note");
        note.libraryID = parentItem?.libraryID ?? Zotero.Libraries.userLibraryID;
        if (parentItem && request.storeKey !== WORKSPACE_STORE_KEY) {
          note.parentKey = parentItem.key;
        }
        const html = exportSessionToZoteroNoteHtml(session, {
          exportScope: request.exportScope,
          paperTitle: request.paperTitle,
        });
        note.setNote(html);
        note.addTag("Prism Export");
        await note.saveTx();
        return {
          ok: true,
          format: "zotero-note",
          message:
            parentItem && request.storeKey !== WORKSPACE_STORE_KEY
              ? `Saved "${session.title}" as a child Zotero note.`
              : `Saved "${session.title}" as a Zotero note.`,
        };
      } catch (err) {
        logger.error(err, "Failed exporting session to Zotero Note");
        return {
          ok: false,
          format: "zotero-note",
          message: err instanceof Error ? err.message : "Failed to save Zotero note.",
        };
      }
    }

    // Export to Markdown (.md) file via cross-version Zotero FilePicker (Zotero 7–10)
    const markdown = exportSessionToMarkdown(session, {
      exportScope: request.exportScope,
      paperTitle: request.paperTitle,
    });
    const saved = await promptSaveFileCrossVersion(win, {
      title: "Export Prism Chat as Markdown",
      defaultFileName: `${sanitizeFileSlug(session.title)}.md`,
      defaultExtension: "md",
      filterLabel: "Markdown Files",
      filterPattern: "*.md",
      data: markdown,
    });
    return {
      ok: saved.ok,
      format: "markdown-file",
      message: saved.ok
        ? `Exported "${session.title}" to ${saved.filePath?.split(/[\\/]/).pop() ?? "Markdown file"}.`
        : saved.message,
    };
  }
}

export const chatStoreManager = new ChatStoreManager();
