import {
  decodeStoreFromNoteHtmlParts,
  encodeStoreToNoteHtmlParts,
  exportSessionToMarkdown,
  exportSessionToZoteroNoteHtml,
} from "../core/chat/serialization";
import {
  collectReferencedMediaAssetIds,
  createEmptyStore,
  mergePaperChatStores,
  parsePaperChatStore,
  preserveExistingMediaRefsInStore,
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
  formatZoteroError,
  getLocalProfileDir,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

export const PRISM_CHAT_STORE_TAG = "_ai_chat_store";
export const PRISM_CHAT_MEDIA_TAG = "_ai_chat_media";
export const PRISM_WORKSPACE_TAG = "_ai_research_workspace";
export const PRISM_CHAT_FILENAME = "prism-chat-history.json";
export const PRISM_CHAT_MEDIA_PREFIX = "prism-media-";
const PRISM_WORKSPACE_TITLE = "[Prism AI Research Workspace]";
const DEFAULT_FLUSH_DEBOUNCE_MS = 1_200;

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

function mimeToExt(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("svg")) return "svg";
  if (lower.includes("pdf")) return "pdf";
  if (lower.includes("audio/mpeg")) return "mp3";
  if (lower.includes("audio/wav")) return "wav";
  if (lower.startsWith("text/") || lower.includes("json")) return "txt";
  return "bin";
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

export class ChatStoreManager {
  private readonly pendingFlushes = new Map<string, PendingFlushEntry>();
  private readonly inFlightWrites = new Map<string, Promise<void>>();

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

  private async writeLocalCache(store: PaperChatStore, wasSynced = false): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const cachePath = this.getLocalCacheFilePath(store.paperItemKey);
    const profileDir = getLocalProfileDir();
    if (!io || !pathUtils || !cachePath || !profileDir) {
      return;
    }
    try {
      const dirPath = pathUtils.join(profileDir, "prism-cache", "stores");
      await io.makeDirectory(dirPath, { ignoreExisting: true, createAncestors: true });
      const clean = sanitizeStoreForPersistence(store);
      await io.writeUTF8(
        cachePath,
        JSON.stringify({ __prismCacheWrapper: 1, wasSynced, store: clean }),
      );
    } catch (err) {
      logger.debug(`Failed to update local Prism cache for ${store.paperItemKey}: ${String(err)}`);
    }
  }

  /**
   * Resolves the Zotero parent item for a given storeKey:
   * - Regular paper key: returns the corresponding Zotero paper item (supports user & group libraries).
   * - `WORKSPACE_STORE_KEY`: finds or (when `createIfMissing` is true) creates the dedicated
   *   synced standalone `[Prism AI Research Workspace]` item (FR-2.5).
   */
  private async resolveHostItem(
    storeKey: string,
    createIfMissing: boolean,
    libraryIDOverride?: number,
  ): Promise<Zotero.Item | null> {
    if (typeof Zotero === "undefined") {
      return null;
    }
    const libraryID =
      storeKey === WORKSPACE_STORE_KEY
        ? Zotero.Libraries.userLibraryID
        : (libraryIDOverride ?? Zotero.Libraries.userLibraryID);

    if (storeKey !== WORKSPACE_STORE_KEY) {
      try {
        let item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, storeKey);
        if (!item && libraryIDOverride === undefined) {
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
          return null;
        }
        if (item.isAttachment?.() && item.parentItem) {
          return item.parentItem;
        }
        return item;
      } catch (err) {
        logger.error(err, `Failed to resolve paper item ${storeKey}`);
        return null;
      }
    }

    // Search for existing standalone Workspace item tagged `_ai_research_workspace`
    try {
      const search = new Zotero.Search({ libraryID });
      search.addCondition("tag", "is", PRISM_WORKSPACE_TAG);
      search.addCondition("deleted", "false");
      const ids = await search.search();
      for (const id of ids) {
        const candidate = Zotero.Items.get(id);
        if (candidate && candidate.isRegularItem?.() && !candidate.deleted) {
          return candidate;
        }
      }
    } catch (err) {
      logger.error(err, "Failed searching for Prism Research Workspace item");
    }

    if (!createIfMissing) {
      return null;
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
      await workspaceItem.saveTx();
      return workspaceItem;
    } catch (err) {
      logger.error(err, "Failed creating Prism Research Workspace item");
      return null;
    }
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

  private findChatStoreAttachment(parentItem: Zotero.Item): Zotero.Item | null {
    return this.findAllChatStoreAttachments(parentItem)[0] ?? null;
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
    const stem = filename.slice(PRISM_CHAT_MEDIA_PREFIX.length).replace(/\.[^.]+$/, "");
    return stem || null;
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
        const ext = mimeToExt(blob.mimeType);
        const filePath = pathUtils.join(dir, `${blob.assetId}.${ext}`);
        await io.write(filePath, decodeBase64(blob.dataBase64));
      }
    } catch (err) {
      logger.debug(`Failed to write local Prism media cache: ${formatZoteroError(err)}`);
    }
  }

  private async markAttachmentDirtyForSync(
    att: Zotero.Item,
    forceUpload = false,
  ): Promise<void> {
    try {
      const storageLocal = (
        Zotero as unknown as {
          Sync?: {
            Storage?: {
              Local?: {
                SYNC_STATE_TO_UPLOAD?: number;
                checkForUpdatedFiles?: (libraryID: number, itemIDs: number[]) => Promise<boolean>;
                updateSyncStates?: (
                  libraryID: number,
                  itemIDs: number[],
                  state: number,
                ) => Promise<void>;
              };
            };
          };
        }
      ).Sync?.Storage?.Local;

      let markedDirty = false;
      if (storageLocal?.checkForUpdatedFiles) {
        markedDirty = Boolean(await storageLocal.checkForUpdatedFiles(att.libraryID, [att.id]));
      }
      if ((!markedDirty || forceUpload) && typeof storageLocal?.updateSyncStates === "function") {
        const uploadState = storageLocal.SYNC_STATE_TO_UPLOAD ?? 0;
        await storageLocal.updateSyncStates(att.libraryID, [att.id], uploadState);
      }
    } catch (err) {
      logger.debug(`Non-fatal sync-state refresh warning: ${formatZoteroError(err)}`);
    }
  }

  /**
   * Persists every newly generated or pasted media blob as a first-class Zotero stored child
   * attachment (`_ai_chat_media`) so BOTH Zotero File Sync (ZFS) and WebDAV natively sync
   * images across devices in Attachment and Note chat storage modes.
   */
  private async syncMediaAttachments(
    parentItem: Zotero.Item,
    pendingMedia: PendingMediaBlob[],
  ): Promise<void> {
    if (pendingMedia.length === 0 || typeof Zotero === "undefined") {
      return;
    }
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    if (!io || !pathUtils) {
      return;
    }

    const existingIds = new Set<string>();
    for (const att of this.findAllChatMediaAttachments(parentItem)) {
      const id = this.extractAssetIdFromMediaAttachment(att);
      if (id) existingIds.add(id);
    }

    const tempDir = Zotero.getTempDirectory();
    for (const blob of pendingMedia) {
      if (!blob.assetId || !blob.dataBase64 || existingIds.has(blob.assetId)) {
        continue;
      }
      const ext = mimeToExt(blob.mimeType);
      const baseName = `${PRISM_CHAT_MEDIA_PREFIX}${blob.assetId}`;
      const tempPath = pathUtils.join(
        tempDir.path,
        `${baseName}-${Date.now()}.${ext}`,
      );
      try {
        await io.write(tempPath, decodeBase64(blob.dataBase64));
        const title = blob.model
          ? `Prism Image (${blob.model})`
          : blob.caption?.trim()
            ? `Prism Media · ${blob.caption.trim().slice(0, 60)}`
            : "Prism Chat Media";
        const mediaAtt = await Zotero.Attachments.importFromFile({
          file: tempPath,
          parentItemID: parentItem.id,
          title,
          contentType: blob.mimeType,
          fileBaseName: baseName,
        });
        if (mediaAtt) {
          if (!mediaAtt.hasTag?.(PRISM_CHAT_MEDIA_TAG)) {
            mediaAtt.addTag(PRISM_CHAT_MEDIA_TAG);
          }
          await this.markAttachmentDirtyForSync(mediaAtt, true);
          await mediaAtt.saveTx();
          existingIds.add(blob.assetId);
        }
      } catch (err) {
        logger.error(err, `Failed saving synced Zotero media attachment ${blob.assetId}`);
      } finally {
        await io.remove(tempPath, { ignoreAbsent: true }).catch(() => {});
      }
    }
  }

  private findChatStoreNotes(parentItem: Zotero.Item): Zotero.Item[] {
    const noteIds = parentItem.getNotes?.() ?? [];
    const notes: Zotero.Item[] = [];
    for (const id of noteIds) {
      const note = Zotero.Items.get(id);
      if (!note || note.deleted) continue;
      const hasTag = note.hasTag?.(PRISM_CHAT_STORE_TAG);
      const html = String(note.getNote?.() ?? "");
      if (hasTag || html.includes('data-prism-chat-store="1"')) {
        notes.push(note);
      }
    }
    notes.sort((a, b) => {
      const partA = Number(String(a.getNote?.() ?? "").match(/data-prism-part="(\d+)"/)?.[1] ?? 1);
      const partB = Number(String(b.getNote?.() ?? "").match(/data-prism-part="(\d+)"/)?.[1] ?? 1);
      return partA - partB;
    });
    return notes;
  }

  private async readFromAttachmentAdapter(
    parentItem: Zotero.Item,
    storeKey: string,
  ): Promise<{ store: PaperChatStore; storageDirPath: string | null } | null> {
    const att = this.findChatStoreAttachment(parentItem);
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    if (!att || !io || !pathUtils) {
      return null;
    }

    try {
      const storageDir = Zotero.Attachments.getStorageDirectory(att);
      const jsonPath = pathUtils.join(storageDir.path, PRISM_CHAT_FILENAME);
      if (!(await io.exists(jsonPath))) {
        const fallbackPath = await att.getFilePathAsync?.();
        if (!fallbackPath || !(await io.exists(fallbackPath))) {
          return null;
        }
        const raw = await io.readUTF8(fallbackPath);
        const parsed = parsePaperChatStore(JSON.parse(raw), storeKey);
        if (!parsed) return null;
        const fallbackDir = fallbackPath.replace(/[\\/][^\\/]+$/, "");
        return { store: parsed, storageDirPath: fallbackDir || storageDir.path };
      }

      const raw = await io.readUTF8(jsonPath);
      const parsed = parsePaperChatStore(JSON.parse(raw), storeKey);
      if (!parsed) {
        return null;
      }

      return { store: parsed, storageDirPath: storageDir.path };
    } catch (err) {
      logger.error(err, `Failed reading Prism attachment chat store for ${storeKey}`);
      return null;
    }
  }

  private async hydrateMediaAssets(
    parentItem: Zotero.Item | null,
    legacyStorageDirPath: string | null,
    store: PaperChatStore,
    pendingMedia?: PendingMediaBlob[],
  ): Promise<Record<string, string>> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const result: Record<string, string> = {};

    const mediaRefs = new Map<string, string>();
    for (const session of Object.values(store.sessions)) {
      for (const node of Object.values(session.nodes)) {
        for (const part of node.parts) {
          if (part.type === "media_ref") {
            mediaRefs.set(part.assetId, part.mimeType);
          } else if (part.type === "file_ref" && part.kind === "pdf" && part.assetId) {
            mediaRefs.set(part.assetId, part.mimeType || "application/pdf");
          }
        }
      }
    }
    if (mediaRefs.size === 0) {
      return result;
    }

    // 1. Hydrate from any in-memory pending media blobs first (instant during debounce/flush)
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

    // 2. Hydrate from first-class synced Zotero child media attachments (`_ai_chat_media`)
    if (parentItem) {
      const mediaAtts = this.findAllChatMediaAttachments(parentItem);
      const attByAssetId = new Map<string, Zotero.Item>();
      for (const att of mediaAtts) {
        const aid = this.extractAssetIdFromMediaAttachment(att);
        if (aid) attByAssetId.set(aid, att);
      }

      const storageLocal = (
        Zotero as unknown as {
          Sync?: {
            Storage?: {
              Local?: {
                downloadFile?: (itemID: number) => Promise<unknown>;
              };
            };
          };
        }
      ).Sync?.Storage?.Local;

      for (const [assetId, mimeType] of mediaRefs.entries()) {
        if (result[assetId]) continue;
        const att = attByAssetId.get(assetId);
        if (!att) continue;
        try {
          let filePath = (await att.getFilePathAsync?.()) || "";
          if (!filePath || !(await io.exists(filePath))) {
            // Trigger on-demand download from Zotero Storage / WebDAV if synced metadata exists
            if (typeof storageLocal?.downloadFile === "function") {
              await storageLocal.downloadFile(att.id).catch(() => {});
              filePath = (await att.getFilePathAsync?.()) || filePath;
            }
          }
          if (!filePath || !(await io.exists(filePath))) {
            const ext = mimeToExt(mimeType);
            const storageDir = Zotero.Attachments.getStorageDirectory(att);
            filePath = pathUtils.join(storageDir.path, `${PRISM_CHAT_MEDIA_PREFIX}${assetId}.${ext}`);
          }
          if (filePath && (await io.exists(filePath))) {
            const bytes = await io.read(filePath);
            result[assetId] = `data:${mimeType};base64,${encodeBase64(bytes)}`;
          }
        } catch {
          // Non-fatal: fall through to legacy/cache recovery
        }
      }
    }

    // 3. Fallback to legacy `storage/<CHAT_ATT_KEY>/media/` directory (pre-existing chats)
    if (legacyStorageDirPath) {
      for (const [assetId, mimeType] of mediaRefs.entries()) {
        if (result[assetId]) continue;
        try {
          const ext = mimeToExt(mimeType);
          const filePath = pathUtils.join(legacyStorageDirPath, "media", `${assetId}.${ext}`);
          if (await io.exists(filePath)) {
            const bytes = await io.read(filePath);
            result[assetId] = `data:${mimeType};base64,${encodeBase64(bytes)}`;
          }
        } catch {
          // Non-fatal
        }
      }
    }

    // 4. Fallback to device-local profile media cache (guards against abrupt plugin reload)
    const localMediaDir = this.getLocalMediaCacheDir();
    if (localMediaDir) {
      for (const [assetId, mimeType] of mediaRefs.entries()) {
        if (result[assetId]) continue;
        try {
          const ext = mimeToExt(mimeType);
          const filePath = pathUtils.join(localMediaDir, `${assetId}.${ext}`);
          if (await io.exists(filePath)) {
            const bytes = await io.read(filePath);
            result[assetId] = `data:${mimeType};base64,${encodeBase64(bytes)}`;
          }
        } catch {
          // Non-fatal
        }
      }
    }

    return result;
  }

  private readFromNoteAdapter(parentItem: Zotero.Item, storeKey: string): PaperChatStore | null {
    const notes = this.findChatStoreNotes(parentItem);
    if (notes.length === 0) {
      return null;
    }
    const htmlParts = notes.map((n) => String(n.getNote?.() ?? ""));
    return decodeStoreFromNoteHtmlParts(htmlParts, storeKey);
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

    const parentItem = await this.resolveHostItem(storeKey, false, libraryID);
    let syncedStore: PaperChatStore | null = null;
    let legacyStorageDirPath: string | null = null;

    if (parentItem) {
      const fromAttachment = await this.readFromAttachmentAdapter(parentItem, storeKey);
      const fromNote = this.readFromNoteAdapter(parentItem, storeKey);

      if (fromAttachment) {
        legacyStorageDirPath = fromAttachment.storageDirPath;
      }

      if (fromAttachment && fromNote) {
        syncedStore = mergePaperChatStores(fromAttachment.store, fromNote);
      } else if (storageMode === "attachment") {
        syncedStore = fromAttachment?.store ?? fromNote ?? null;
      } else {
        syncedStore = fromNote ?? fromAttachment?.store ?? null;
      }
    }

    let finalStore: PaperChatStore;
    let mergedConflict = false;

    if (localCache && syncedStore) {
      if (areStoresEquivalent(localCache, syncedStore)) {
        finalStore = syncedStore;
        await this.writeLocalCache(finalStore, true);
      } else {
        finalStore = mergePaperChatStores(localCache, syncedStore);
        mergedConflict = true;
        // Persist merged result back to both cache and synced Zotero item so conflict resolves everywhere
        await this.writeLocalCache(finalStore, false);
        this.scheduleSave(finalStore, storageMode, [], false, undefined, libraryID);
      }
    } else if (syncedStore) {
      finalStore = syncedStore;
      await this.writeLocalCache(finalStore, true);
    } else if (localCache && !localWasPreviouslySynced) {
      // Unsynced offline local store: preserve until synced
      finalStore = localCache;
    } else {
      // Either fresh item OR store was previously synced and deleted remotely on another device:
      // clear stale local cache so remote deletion is respected instead of resurrecting deleted chats.
      if (localCache && localWasPreviouslySynced) {
        const io = getIoUtils();
        const cachePath = this.getLocalCacheFilePath(storeKey);
        if (io && cachePath) {
          await io.remove(cachePath, { ignoreAbsent: true }).catch(() => {});
        }
      }
      finalStore = createEmptyStore(storeKey, defaultScope);
    }

    // Guarantee at least one active session exists
    if (Object.keys(finalStore.sessions).length === 0) {
      finalStore = createEmptyStore(storeKey, defaultScope);
    } else if (!finalStore.activeSessionId || !finalStore.sessions[finalStore.activeSessionId]) {
      const newest = Object.values(finalStore.sessions).sort((a, b) => b.updatedAt - a.updatedAt)[0];
      finalStore = { ...finalStore, activeSessionId: newest?.id ?? null };
    }

    if (hasStoreMeaningfulContent(finalStore)) {
      void chatSearchIndexManager.indexStore(finalStore, libraryID);
    }

    const mediaDataUrls = await this.hydrateMediaAssets(
      parentItem,
      legacyStorageDirPath,
      finalStore,
      pending?.pendingMedia,
    );

    return { store: finalStore, mergedConflict, mediaDataUrls };
  }

  /**
   * Writes local cache immediately for instant responsiveness, then debounces writing to
   * Zotero's synced stored attachment or child note to protect WebDAV quotas (FR-2.4).
   * Whenever new media blobs (`pendingMedia`) are included, flushes immediately so generated
   * images are committed as synced Zotero child attachments without waiting for the debounce.
   */
  public scheduleSave(
    store: PaperChatStore,
    storageMode: StorageMode,
    pendingMedia: PendingMediaBlob[] = [],
    immediate = false,
    onStatus?: (status: ChatSyncStatus) => void,
    libraryID?: number,
  ): void {
    const existing = this.pendingFlushes.get(store.paperItemKey);
    const mergedIncoming = existing
      ? preserveExistingMediaRefsInStore(store, existing.store)
      : store;
    const cleanStore = sanitizeStoreForPersistence(mergedIncoming);
    const storeKey = cleanStore.paperItemKey;

    // Fast non-synced local cache updates right away (marked unsynced until Zotero write completes)
    void this.writeLocalCache(cleanStore, false);
    if (pendingMedia.length > 0) {
      void this.writeLocalMediaCache(pendingMedia);
    }
    if (hasStoreMeaningfulContent(cleanStore)) {
      void chatSearchIndexManager.indexStore(cleanStore, libraryID);
    }

    if (existing?.timer) {
      clearTimeout(existing.timer);
    }

    const mediaById = new Map<string, PendingMediaBlob>();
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
      void this.executeFlush(storeKey);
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

    const previousWrite = this.inFlightWrites.get(storeKey) ?? Promise.resolve();
    const nextWrite = previousWrite
      .catch(() => {})
      .then(async () => {
        entry.onStatus?.({
          storeKey,
          state: "saving",
          storageMode: entry.storageMode,
        });

        try {
          if (entry.storageMode === "attachment") {
            await this.writeToAttachmentAdapter(entry.store, entry.pendingMedia, entry.libraryID);
          } else {
            await this.writeToNoteAdapter(entry.store, entry.pendingMedia, entry.libraryID);
          }
          await this.writeLocalCache(entry.store, true);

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
      });

    this.inFlightWrites.set(storeKey, nextWrite);
    await nextWrite;
  }

  /**
   * Mode A — Dedicated Stored Child Attachment (`storage/<ATT_KEY>/prism-chat-history.json`
   * + `media/<assetId>.<ext>`), explicitly marked modified for Zotero File Sync / WebDAV (FR-2.1).
   */
  private async writeToAttachmentAdapter(
    store: PaperChatStore,
    pendingMedia: PendingMediaBlob[],
    libraryID?: number,
  ): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    if (!io || !pathUtils || typeof Zotero === "undefined") {
      return;
    }

    const parentItem = await this.resolveHostItem(store.paperItemKey, true, libraryID);
    if (!parentItem) {
      return;
    }

    const jsonText = JSON.stringify(sanitizeStoreForPersistence(store), null, 2);
    let att = this.findChatStoreAttachment(parentItem);

    if (!att) {
      // Import via temporary file using Zotero.Attachments.importFromFile so Zotero creates a
      // genuine STORED child attachment (`LINK_MODE_IMPORTED_FILE`), never a linked file.
      const tempDir = Zotero.getTempDirectory();
      const tempPath = pathUtils.join(
        tempDir.path,
        `prism-chat-${store.paperItemKey}-${Date.now()}.json`,
      );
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
        await io.remove(tempPath, { ignoreAbsent: true }).catch(() => {});
      }
    } else {
      const storageDir = Zotero.Attachments.getStorageDirectory(att);
      await io.makeDirectory(storageDir.path, { ignoreExisting: true, createAncestors: true });
      const targetPath = pathUtils.join(storageDir.path, PRISM_CHAT_FILENAME);
      await io.writeUTF8(targetPath, jsonText);
    }

    // Persist any newly generated/pasted multimodal media as first-class synced Zotero child attachments
    if (pendingMedia.length > 0) {
      await this.syncMediaAttachments(parentItem, pendingMedia);
    }

    if (att) {
      if (!att.hasTag?.(PRISM_CHAT_STORE_TAG)) {
        att.addTag(PRISM_CHAT_STORE_TAG);
      }
      // Explicitly notify Zotero File Sync / WebDAV that the stored attachment folder changed (FR-2.1)
      await this.markAttachmentDirtyForSync(att, pendingMedia.length > 0);
      await att.saveTx();
    }
  }

  /**
   * Mode B — Tagged Child Note Adapter with automatic <180K char part rollover (FR-2.1 & FR-2.4).
   * Still persists generated/attached images as synced `_ai_chat_media` child attachments.
   */
  private async writeToNoteAdapter(
    store: PaperChatStore,
    pendingMedia: PendingMediaBlob[],
    libraryID?: number,
  ): Promise<void> {
    if (typeof Zotero === "undefined") {
      return;
    }

    const parentItem = await this.resolveHostItem(store.paperItemKey, true, libraryID);
    if (!parentItem) {
      return;
    }

    if (pendingMedia.length > 0) {
      await this.syncMediaAttachments(parentItem, pendingMedia);
    }

    const paperTitle = String(parentItem.getField?.("title") ?? "").trim() || undefined;
    const parts = encodeStoreToNoteHtmlParts(store, { paperTitle });
    const existingNotes = this.findChatStoreNotes(parentItem);

    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]!;
      const existing = existingNotes[i];
      if (existing) {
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
      }
    }

    // Remove obsolete trailing part notes if the chat history shrank
    for (let i = parts.length; i < existingNotes.length; i += 1) {
      const obsolete = existingNotes[i];
      if (obsolete) {
        await obsolete.eraseTx?.();
      }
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
  ): Promise<{ purgedItem: boolean }> {
    const cleanStore = sanitizeStoreForPersistence(updatedStore);
    const storeKey = cleanStore.paperItemKey;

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
    const pathUtils = getPathUtils();
    const hasRemaining = hasStoreMeaningfulContent(cleanStore);

    if (!hasRemaining) {
      // Remove local non-synced profile cache JSON
      const cachePath = this.getLocalCacheFilePath(storeKey);
      if (io && cachePath) {
        await io.remove(cachePath, { ignoreAbsent: true }).catch(() => {});
      }
      void chatSearchIndexManager.removeStore(storeKey);

      let purgedItem = false;
      const parentItem = await this.resolveHostItem(storeKey, false, libraryID);
      if (parentItem) {
        // Erase ALL matching stored JSON attachments (`prism-chat-history.json`) and their storage dirs
        const attachments = this.findAllChatStoreAttachments(parentItem);
        for (const att of attachments) {
          let storageDirPath: string | null = null;
          try {
            storageDirPath = Zotero.Attachments.getStorageDirectory(att)?.path ?? null;
          } catch {
            // Non-fatal: storage directory may already be missing
          }
          try {
            await att.eraseTx?.();
            purgedItem = true;
          } catch (err) {
            logger.error(err, `Failed erasing Prism JSON attachment for ${storeKey}`);
          }
          if (io && storageDirPath) {
            await io.remove(storageDirPath, { ignoreAbsent: true, recursive: true }).catch(() => {});
          }
        }
        // Erase ALL synced `_ai_chat_media` child attachments for this item/workspace
        const mediaAttachments = this.findAllChatMediaAttachments(parentItem);
        const localMediaDir = this.getLocalMediaCacheDir();
        for (const mAtt of mediaAttachments) {
          const assetId = this.extractAssetIdFromMediaAttachment(mAtt);
          let mStorageDirPath: string | null = null;
          try {
            mStorageDirPath = Zotero.Attachments.getStorageDirectory(mAtt)?.path ?? null;
          } catch {
            // Non-fatal
          }
          try {
            await mAtt.eraseTx?.();
            purgedItem = true;
          } catch (err) {
            logger.error(err, `Failed erasing Prism media attachment for ${storeKey}`);
          }
          if (io && mStorageDirPath) {
            await io.remove(mStorageDirPath, { ignoreAbsent: true, recursive: true }).catch(() => {});
          }
          if (io && pathUtils && localMediaDir && assetId) {
            for (const ext of ["png", "jpg", "webp", "gif", "svg", "mp3", "wav", "bin"]) {
              await io
                .remove(pathUtils.join(localMediaDir, `${assetId}.${ext}`), { ignoreAbsent: true })
                .catch(() => {});
            }
          }
        }
        // Erase any `_ai_chat_store` child notes
        const notes = this.findChatStoreNotes(parentItem);
        for (const note of notes) {
          try {
            await note.eraseTx?.();
            purgedItem = true;
          } catch (err) {
            logger.error(err, `Failed erasing Prism chat store note for ${storeKey}`);
          }
        }
        // If standalone workspace item now has no children left, erase it too
        if (storeKey === WORKSPACE_STORE_KEY) {
          const remainingAtts = parentItem.getAttachments?.() ?? [];
          const remainingNotes = parentItem.getNotes?.() ?? [];
          if (remainingAtts.length === 0 && remainingNotes.length === 0) {
            try {
              await parentItem.eraseTx?.();
              purgedItem = true;
            } catch (err) {
              logger.debug(`Could not erase empty Prism workspace item: ${String(err)}`);
            }
          }
        }
      }

      onStatus?.({
        storeKey,
        state: "idle",
        storageMode,
        detail: purgedItem
          ? "Deleted chat history and removed JSON store item."
          : "Deleted chat history.",
      });
      return { purgedItem };
    }

    // Remaining sessions exist: persist updated JSON immediately and prune orphaned media files
    this.scheduleSave(cleanStore, storageMode, [], true, onStatus, libraryID);
    const inFlight = this.inFlightWrites.get(storeKey);
    if (inFlight) {
      await inFlight.catch(() => {});
    }

    try {
      const parentItem = await this.resolveHostItem(storeKey, false, libraryID);
      const referencedIds = collectReferencedMediaAssetIds(cleanStore);
      const localMediaDir = this.getLocalMediaCacheDir();

      // Prune orphaned synced `_ai_chat_media` child attachments
      if (parentItem) {
        for (const mAtt of this.findAllChatMediaAttachments(parentItem)) {
          const assetId = this.extractAssetIdFromMediaAttachment(mAtt);
          if (assetId && !referencedIds.has(assetId)) {
            let mStorageDirPath: string | null = null;
            try {
              mStorageDirPath = Zotero.Attachments.getStorageDirectory(mAtt)?.path ?? null;
            } catch {
              // Non-fatal
            }
            await mAtt.eraseTx?.().catch(() => {});
            if (io && mStorageDirPath) {
              await io.remove(mStorageDirPath, { ignoreAbsent: true, recursive: true }).catch(() => {});
            }
            if (io && pathUtils && localMediaDir) {
              for (const ext of ["png", "jpg", "webp", "gif", "svg", "mp3", "wav", "bin"]) {
                await io
                  .remove(pathUtils.join(localMediaDir, `${assetId}.${ext}`), { ignoreAbsent: true })
                  .catch(() => {});
              }
            }
          }
        }
      }

      // Also prune legacy `storage/<CHAT_ATT_KEY>/media/` directory if present
      if (io?.getChildren && pathUtils && parentItem) {
        const att = this.findChatStoreAttachment(parentItem);
        if (att) {
          const storageDir = Zotero.Attachments.getStorageDirectory(att);
          const mediaDir = pathUtils.join(storageDir.path, "media");
          if (await io.exists(mediaDir)) {
            const children = await io.getChildren(mediaDir);
            for (const filePath of children) {
              const baseName = filePath.split(/[\\/]/).pop() ?? "";
              const assetId = baseName.replace(/\.[^.]+$/, "");
              if (assetId && !referencedIds.has(assetId)) {
                await io.remove(filePath, { ignoreAbsent: true }).catch(() => {});
              }
            }
          }
        }
      }
    } catch (err) {
      logger.debug(`Non-fatal media cleanup warning after session deletion: ${String(err)}`);
    }

    return { purgedItem: false };
  }

  /**
   * Tears down pending timers and flushes all queued stores cleanly on plugin shutdown (`NFR-2`).
   */
  public destroy(): void {
    chatSearchIndexManager.destroy();
    void this.flushAll().finally(() => {
      this.inFlightWrites.clear();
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
    const { store } = await this.loadStore(request.storeKey, "paper", storageMode, libraryID);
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
