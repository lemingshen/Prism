/**
 * Host runtime for Epic 44 — Living Collection Knowledge Hub (Cross-Chat Project Memory).
 *
 * - Persists collection memory hubs inside Prism's synced Zotero Workspace stored attachment
 *   (`prism-collection-memory.v1.json`, tagged `_ai_collection_memory`) with conflict-free UUID
 *   LWW + tombstone merge (`mergeCollectionMemoryStores`) and a fast device-local mirror in
 *   `<ZoteroProfile>/prism-cache/collection-memory.v1.json`.
 * - Enforces fail-closed Privacy Guardrail isolation (`FR-44.3`) before injecting
 *   `<collection_memory>` into any cloud-bound chat request.
 * - Supports Markdown, Obsidian YAML frontmatter, and native Zotero Note exports.
 */

import {
  clampCollectionMemoryMaxChars,
  createEmptyCollectionMemoryStore,
  deleteCollectionMemoryItem,
  exportCollectionMemoryToMarkdown,
  exportCollectionMemoryToZoteroNoteHtml,
  mergeCollectionMemoryStores,
  sanitizeCollectionMemoryStore,
  serializeCollectionMemoryPrompt,
  setCollectionMemoryGlobalEnabled,
  setCollectionMemoryHubEnabled,
  updateCollectionMemoryHubSettings,
  upsertCollectionMemoryItems,
  type CollectionMemoryPrivacyFilter,
  type SerializedCollectionMemoryResult,
} from "../core/collectionMemory";
import {
  evaluatePrivacyGuardrail,
  expandProtectedCollectionKeys,
  isLocalEndpointUrl,
  isPrivacyGuardActive,
} from "../core/privacyGuard";
import type {
  CollectionMemoryDraftInput,
  CollectionMemoryExportFormat,
  CollectionMemoryHub,
  CollectionMemoryItem,
  CollectionMemoryStore,
  PrivacyInspectableItem,
} from "../core/types";
import { PRISM_COLLECTION_MEMORY_TAG, PRISM_WORKSPACE_TAG } from "./chatStore";
import { logger } from "./logger";
import {
  getPrivacyGuardConfig,
  inspectZoteroItemSnapshot,
  listLibraryCollectionsWithHierarchyStrict,
} from "./privacyGuardHost";
import {
  eraseZoteroItemsPermanently,
  formatZoteroError,
  getLocalProfileDir,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

const MEMORY_ATTACHMENT_FILENAME = "prism-collection-memory.v1.json";
const MEMORY_ATTACHMENT_TITLE = "Prism Collection Knowledge Hub";
const MEMORY_LOCAL_CACHE_FILENAME = "collection-memory.v1.json";
const PRISM_WORKSPACE_TITLE = "[Prism AI Research Workspace]";
const SAVE_DEBOUNCE_MS = 900;

interface GlobalIoUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<void>;
  exists: (path: string) => Promise<boolean>;
  makeDirectory: (
    path: string,
    opts?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
  remove: (path: string, opts?: { ignoreAbsent?: boolean; recursive?: boolean }) => Promise<void>;
  setModificationTime?: (path: string, modTime?: number) => Promise<number>;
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

function slugifyFilename(name: string): string {
  const cleaned = name
    .normalize("NFKC")
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 64);
  return cleaned || "collection-memory";
}

class CollectionMemoryManager {
  private cachedStore: CollectionMemoryStore | null = null;
  private pendingStoreToSave: CollectionMemoryStore | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlightSync: Promise<void> | null = null;
  private lastRemoteLoadAt = 0;

  private getLocalCachePath(): string | null {
    const profileDir = getLocalProfileDir();
    const pu = getPathUtils();
    if (!profileDir || !pu) return null;
    return pu.join(profileDir, "prism-cache", MEMORY_LOCAL_CACHE_FILENAME);
  }

  private async readLocalCache(): Promise<CollectionMemoryStore | null> {
    const io = getIoUtils();
    const path = this.getLocalCachePath();
    if (!io || !path) return null;
    try {
      if (!(await io.exists(path))) return null;
      const raw = await io.readUTF8(path);
      return sanitizeCollectionMemoryStore(JSON.parse(raw) as unknown);
    } catch (err) {
      logger.debug(`Collection Memory local cache read skipped: ${formatZoteroError(err)}`);
      return null;
    }
  }

  private async writeLocalCache(store: CollectionMemoryStore): Promise<void> {
    const io = getIoUtils();
    const pu = getPathUtils();
    const profileDir = getLocalProfileDir();
    const path = this.getLocalCachePath();
    if (!io || !pu || !profileDir || !path) return;
    try {
      const dir = pu.join(profileDir, "prism-cache");
      await io.makeDirectory(dir, { ignoreExisting: true, createAncestors: true });
      await io.writeUTF8(path, JSON.stringify(store));
    } catch (err) {
      logger.debug(`Collection Memory local cache write failed: ${formatZoteroError(err)}`);
    }
  }

  private async resolveWorkspaceItems(createIfMissing: boolean): Promise<Zotero.Item[]> {
    if (typeof Zotero === "undefined") return [];
    const libraryID = Zotero.Libraries.userLibraryID;
    try {
      const search = new Zotero.Search({ libraryID });
      search.addCondition("tag", "is", PRISM_WORKSPACE_TAG);
      search.addCondition("deleted", "false");
      const ids = await search.search();
      const found: Zotero.Item[] = [];
      for (const id of ids) {
        const item = Zotero.Items.get(id);
        if (item && item.isRegularItem?.() && !item.deleted) {
          found.push(item);
        }
      }
      found.sort((a, b) => {
        const da = String(a.dateAdded ?? "");
        const db = String(b.dateAdded ?? "");
        if (da !== db) return da.localeCompare(db);
        return String(a.key ?? "").localeCompare(String(b.key ?? ""));
      });
      if (found.length > 0 || !createIfMissing) {
        return found;
      }

      const workspaceItem = new Zotero.Item("document");
      workspaceItem.libraryID = libraryID;
      workspaceItem.setField("title", PRISM_WORKSPACE_TITLE);
      workspaceItem.addTag(PRISM_WORKSPACE_TAG);
      await workspaceItem.saveTx();
      return [workspaceItem];
    } catch (err) {
      logger.debug(`Collection Memory workspace lookup failed: ${formatZoteroError(err)}`);
      return [];
    }
  }

  private findMemoryAttachments(parentItem: Zotero.Item): Zotero.Item[] {
    const out: Zotero.Item[] = [];
    try {
      for (const attId of parentItem.getAttachments?.() ?? []) {
        const att = Zotero.Items.get(attId);
        if (!att || att.deleted) continue;
        const fname = String(att.attachmentFilename ?? "").trim().toLowerCase();
        if (
          att.hasTag?.(PRISM_COLLECTION_MEMORY_TAG) ||
          fname === MEMORY_ATTACHMENT_FILENAME.toLowerCase() ||
          fname.startsWith("prism-collection-memory")
        ) {
          out.push(att);
        }
      }
    } catch {
      // Ignore
    }
    return out;
  }

  private async ensureAttachmentDownloaded(att: Zotero.Item): Promise<string | null> {
    const io = getIoUtils();
    const pu = getPathUtils();
    if (!io || !pu || typeof Zotero === "undefined") return null;

    const resolvePath = async (): Promise<string | null> => {
      try {
        const direct = (await att.getFilePathAsync?.()) || "";
        if (direct && (await io.exists(direct))) return direct;
      } catch {
        // Fallback below
      }
      try {
        const dir = Zotero.Attachments.getStorageDirectory(att);
        const candidates = [
          String(att.attachmentFilename ?? "").trim(),
          MEMORY_ATTACHMENT_FILENAME,
        ].filter(Boolean);
        for (const name of candidates) {
          const full = pu.join(dir.path, name);
          if (await io.exists(full)) return full;
        }
      } catch {
        // Not downloaded yet
      }
      return null;
    };

    const state = (att as Zotero.Item & { attachmentSyncState?: number | string })
      .attachmentSyncState;
    const storageLocal = (
      Zotero as unknown as {
        Sync?: {
          Runner?: { downloadFile?: (item: Zotero.Item) => Promise<unknown> };
          Storage?: {
            Local?: {
              SYNC_STATE_TO_DOWNLOAD?: number;
              SYNC_STATE_FORCE_DOWNLOAD?: number;
            };
          };
        };
      }
    ).Sync;
    const toDownload = storageLocal?.Storage?.Local?.SYNC_STATE_TO_DOWNLOAD ?? 1;
    const forceDownload = storageLocal?.Storage?.Local?.SYNC_STATE_FORCE_DOWNLOAD ?? 4;
    const needsDownload =
      state === "to_download" ||
      state === "force_download" ||
      state === toDownload ||
      state === forceDownload;

    const existing = await resolvePath();
    if (existing && !needsDownload) return existing;

    try {
      if (typeof storageLocal?.Runner?.downloadFile === "function") {
        await storageLocal.Runner.downloadFile(att);
      }
    } catch (err) {
      logger.debug(`Collection Memory attachment download skipped: ${formatZoteroError(err)}`);
    }

    return (await resolvePath()) ?? existing;
  }

  private async markAttachmentDirtyForSync(att: Zotero.Item): Promise<void> {
    try {
      const mutableAtt = att as Zotero.Item & {
        attachmentSyncState?: number | string;
        updateSynced?: (synced: boolean, skipDB?: boolean) => Promise<void>;
      };
      const storageLocal = (
        Zotero as unknown as {
          Sync?: {
            Storage?: {
              Local?: {
                SYNC_STATE_TO_UPLOAD?: number;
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
      try {
        mutableAtt.attachmentSyncState = "to_upload";
      } catch {
        try {
          mutableAtt.attachmentSyncState = uploadState;
        } catch {
          // Ignore read-only shim
        }
      }
      await att.saveTx({ skipDateModifiedUpdate: false });

      // Zotero File Sync 2-argument API: updateSyncStates(items, syncState)
      if (typeof storageLocal?.updateSyncStates === "function") {
        await storageLocal.updateSyncStates([att], uploadState);
      }
      if (typeof mutableAtt.updateSynced === "function") {
        await mutableAtt.updateSynced(false).catch(() => {});
      }
    } catch (err) {
      logger.debug(`Collection Memory sync mark warning: ${formatZoteroError(err)}`);
    }
  }

  private async readSyncedStoreFromWorkspace(): Promise<CollectionMemoryStore | null> {
    const io = getIoUtils();
    if (!io || typeof Zotero === "undefined") return null;
    const workspaces = await this.resolveWorkspaceItems(false);
    let merged: CollectionMemoryStore | null = null;
    for (const ws of workspaces) {
      for (const att of this.findMemoryAttachments(ws)) {
        try {
          const path = await this.ensureAttachmentDownloaded(att);
          if (!path) continue;
          const raw = await io.readUTF8(path);
          const parsed = sanitizeCollectionMemoryStore(JSON.parse(raw) as unknown);
          merged = merged ? mergeCollectionMemoryStores(merged, parsed) : parsed;
        } catch (err) {
          logger.debug(`Collection Memory synced attachment read skipped: ${formatZoteroError(err)}`);
        }
      }
    }
    return merged;
  }

  private async writeSyncedStoreToWorkspace(
    store: CollectionMemoryStore,
  ): Promise<CollectionMemoryStore> {
    const io = getIoUtils();
    const pu = getPathUtils();
    if (!io || !pu || typeof Zotero === "undefined") {
      return store;
    }

    const workspaces = await this.resolveWorkspaceItems(true);
    const primary = workspaces[0];
    if (!primary) return store;

    let mergedStore = store;
    const remote = await this.readSyncedStoreFromWorkspace();
    if (remote) {
      mergedStore = mergeCollectionMemoryStores(store, remote);
    }

    const jsonText = JSON.stringify(mergedStore);
    const allAtts = this.findMemoryAttachments(primary);
    let att: Zotero.Item | null = allAtts[0] ?? null;

    if (!att) {
      const tempDir = Zotero.getTempDirectory();
      const stageSubDir = pu.join(
        tempDir.path,
        `prism-mem-stage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
      const tempPath = pu.join(stageSubDir, MEMORY_ATTACHMENT_FILENAME);
      await io.makeDirectory(stageSubDir, { ignoreExisting: true, createAncestors: true });
      await io.writeUTF8(tempPath, jsonText);
      try {
        att = await Zotero.Attachments.importFromFile({
          file: tempPath,
          parentItemID: primary.id,
          title: MEMORY_ATTACHMENT_TITLE,
          contentType: "application/json",
          fileBaseName: "prism-collection-memory.v1",
        });
      } finally {
        await io.remove(stageSubDir, { ignoreAbsent: true, recursive: true }).catch(() => {});
      }
    } else {
      const storageDir = Zotero.Attachments.getStorageDirectory(att);
      await io.makeDirectory(storageDir.path, { ignoreExisting: true, createAncestors: true });
      const registeredPath = (await att.getFilePathAsync?.().catch(() => "")) || "";
      const fallbackName = String(att.attachmentFilename ?? "").trim() || MEMORY_ATTACHMENT_FILENAME;
      const targetPath = registeredPath || pu.join(storageDir.path, fallbackName);
      await io.writeUTF8(targetPath, jsonText);

      // Bump mtime past Zotero's 1-second checkFileModTime tolerance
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

    if (att) {
      if (!att.hasTag?.(PRISM_COLLECTION_MEMORY_TAG)) {
        att.addTag(PRISM_COLLECTION_MEMORY_TAG);
      }
      await this.markAttachmentDirtyForSync(att);
    }

    if (allAtts.length > 1) {
      const dupIds = allAtts
        .slice(1)
        .filter((d) => d.id !== att?.id)
        .map((d) => d.id);
      if (dupIds.length > 0) {
        await eraseZoteroItemsPermanently(dupIds).catch(() => {});
      }
    }

    return mergedStore;
  }

  public getCachedStoreSnapshot(): CollectionMemoryStore {
    return this.pendingStoreToSave ?? this.cachedStore ?? createEmptyCollectionMemoryStore(0);
  }

  public async loadStore(forceRemoteSync = false): Promise<CollectionMemoryStore> {
    const now = Date.now();
    const shouldCheckRemote =
      forceRemoteSync || !this.cachedStore || now - this.lastRemoteLoadAt > 20_000;

    const [local, remote] = await Promise.all([
      this.cachedStore ? Promise.resolve(null) : this.readLocalCache(),
      shouldCheckRemote ? this.readSyncedStoreFromWorkspace() : Promise.resolve(null),
    ]);
    if (shouldCheckRemote) {
      this.lastRemoteLoadAt = now;
    }

    const inMemory = this.pendingStoreToSave ?? this.cachedStore;
    let finalStore: CollectionMemoryStore | null = null;
    for (const candidate of [inMemory, local, remote]) {
      if (!candidate) continue;
      finalStore = finalStore ? mergeCollectionMemoryStores(finalStore, candidate) : candidate;
    }

    if (!finalStore) {
      finalStore = createEmptyCollectionMemoryStore(now);
    } else if (remote || local) {
      await this.writeLocalCache(finalStore);
    }

    this.cachedStore = finalStore;
    return finalStore;
  }

  private scheduleSyncSave(store: CollectionMemoryStore, immediate = false): void {
    const clean = sanitizeCollectionMemoryStore(store);
    this.cachedStore = clean;
    this.pendingStoreToSave = clean;
    void this.writeLocalCache(clean);

    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (immediate) {
      void this.flushSyncSave();
      return;
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flushSyncSave();
    }, SAVE_DEBOUNCE_MS);
  }

  public async flushSyncSave(): Promise<void> {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.pendingStoreToSave) return;
    if (this.inFlightSync) {
      await this.inFlightSync;
      if (this.pendingStoreToSave) {
        await this.flushSyncSave();
      }
      return;
    }

    const toWrite = this.pendingStoreToSave;
    this.pendingStoreToSave = null;

    const run = (async () => {
      try {
        const merged = await this.writeSyncedStoreToWorkspace(toWrite);
        this.cachedStore = merged;
        await this.writeLocalCache(merged);
      } catch (err) {
        logger.error(err, "Collection Memory synced attachment save failed");
      }
    })();

    this.inFlightSync = run;
    try {
      await run;
    } finally {
      if (this.inFlightSync === run) {
        this.inFlightSync = null;
      }
    }
  }

  /**
   * Resolves a Zotero collection name cleanly for display & persistence.
   */
  public resolveCollectionName(collectionKey: string, libraryID?: number): string {
    if (typeof Zotero === "undefined") return collectionKey;
    try {
      const libId = libraryID ?? Zotero.Libraries.userLibraryID;
      const col = Zotero.Collections.getByLibraryAndKey?.(libId, collectionKey);
      if (col && !col.deleted && col.name) {
        return col.name;
      }
    } catch {
      // Fallback below
    }
    return this.getCachedStoreSnapshot().hubs[collectionKey]?.collectionName || collectionKey;
  }

  /**
   * Stamps live privacy provenance (`sourceCollectionKeys`, `capturedFromProtectedSource`)
   * onto drafts before persisting so protected-source items stay clearly marked even across devices.
   */
  private async stampPrivacyProvenance(
    collectionKey: string,
    drafts: CollectionMemoryDraftInput[],
    libraryID?: number,
  ): Promise<CollectionMemoryDraftInput[]> {
    const config = getPrivacyGuardConfig();
    if (!isPrivacyGuardActive(config) || typeof Zotero === "undefined") {
      return drafts;
    }

    const libId = libraryID ?? Zotero.Libraries.userLibraryID;
    const hierarchy = listLibraryCollectionsWithHierarchyStrict(libId);
    const expandedProtected = hierarchy.failed
      ? new Set(config.protectedCollectionKeys)
      : expandProtectedCollectionKeys(config.protectedCollectionKeys, hierarchy.collections);
    const targetCollectionProtected = expandedProtected.has(collectionKey);

    const out: CollectionMemoryDraftInput[] = [];
    for (const draft of drafts) {
      let protectedSource = Boolean(draft.capturedFromProtectedSource || targetCollectionProtected);
      const colKeys = new Set<string>(draft.sourceCollectionKeys ?? []);

      if (draft.sourceItemKey) {
        try {
          const itemLibId = draft.sourceLibraryId ?? libId;
          const item = await Zotero.Items.getByLibraryAndKeyAsync(itemLibId, draft.sourceItemKey);
          const snap = inspectZoteroItemSnapshot(
            item || null,
            draft.sourceItemKey,
            config.protectedCollectionKeys.length > 0,
          );
          for (const ck of snap.collectionKeys ?? []) {
            colKeys.add(ck);
          }
          const decision = evaluatePrivacyGuardrail({
            config,
            providerBaseUrl: "https://api.openai.com/v1",
            items: [snap],
            touchedCollectionKeys: [...colKeys],
            allCollections: hierarchy.collections,
            ...(hierarchy.failed
              ? {
                  inspectionErrors: [
                    {
                      itemKey: draft.sourceItemKey,
                      reason: hierarchy.error || "Collection hierarchy unavailable.",
                    },
                  ],
                }
              : {}),
          });
          if (!decision.allowed) {
            protectedSource = true;
          }
        } catch {
          // If metadata check fails while guard is active, conservatively mark protected
          protectedSource = true;
        }
      }

      out.push({
        ...draft,
        ...(colKeys.size > 0
          ? { sourceCollectionKeys: Array.from(colKeys).sort((a, b) => a.localeCompare(b)) }
          : {}),
        ...(protectedSource ? { capturedFromProtectedSource: true } : {}),
      });
    }
    return out;
  }

  public async upsertItems(params: {
    collectionKey: string;
    collectionName?: string;
    libraryID?: number;
    drafts: CollectionMemoryDraftInput[];
  }): Promise<{ store: CollectionMemoryStore; savedItems: CollectionMemoryItem[] }> {
    const current = await this.loadStore(false);
    const resolvedName =
      params.collectionName?.trim() ||
      this.resolveCollectionName(params.collectionKey, params.libraryID);
    const stamped = await this.stampPrivacyProvenance(
      params.collectionKey,
      params.drafts,
      params.libraryID,
    );
    const result = upsertCollectionMemoryItems(current, {
      collectionKey: params.collectionKey,
      collectionName: resolvedName,
      libraryID: params.libraryID,
      drafts: stamped,
    });
    if (result.savedItems.length > 0) {
      this.scheduleSyncSave(result.store);
    }
    return result;
  }

  public async deleteItem(collectionKey: string, itemId: string): Promise<CollectionMemoryStore> {
    const current = await this.loadStore(false);
    const next = deleteCollectionMemoryItem(current, collectionKey, itemId);
    if (next !== current) {
      this.scheduleSyncSave(next);
    }
    return next;
  }

  public async toggleHubEnabled(
    collectionKey: string,
    enabled: boolean,
    collectionName?: string,
  ): Promise<CollectionMemoryStore> {
    const current = await this.loadStore(false);
    const resolvedName = collectionName?.trim() || this.resolveCollectionName(collectionKey);
    const next = setCollectionMemoryHubEnabled(current, collectionKey, enabled, resolvedName);
    this.scheduleSyncSave(next);
    return next;
  }

  public async toggleGlobalEnabled(enabled: boolean): Promise<CollectionMemoryStore> {
    const current = await this.loadStore(false);
    const next = setCollectionMemoryGlobalEnabled(current, enabled);
    this.scheduleSyncSave(next);
    return next;
  }

  public async updateHubSettings(
    collectionKey: string,
    updates: { maxPromptChars?: number; collectionName?: string },
  ): Promise<CollectionMemoryStore> {
    const current = await this.loadStore(false);
    const next = updateCollectionMemoryHubSettings(current, collectionKey, {
      ...updates,
      ...(updates.maxPromptChars !== undefined
        ? { maxPromptChars: clampCollectionMemoryMaxChars(updates.maxPromptChars) }
        : {}),
    });
    this.scheduleSyncSave(next);
    return next;
  }

  /**
   * Builds a strictly bounded, deterministic, fail-closed `<collection_memory>` system prompt
   * prefix for any chat touching `activeCollectionKeys` (`FR-44.1` & `FR-44.3`).
   */
  public async buildSafeCollectionMemoryPromptForChat(params: {
    activeCollectionKeys: string[];
    providerBaseUrl?: string;
    libraryID?: number;
  }): Promise<SerializedCollectionMemoryResult> {
    const store = await this.loadStore(false);
    const uniqueKeys = Array.from(
      new Set(params.activeCollectionKeys.map((k) => k.trim()).filter(Boolean)),
    ).sort((a, b) => a.localeCompare(b));

    const candidateHubs: CollectionMemoryHub[] = uniqueKeys
      .map((k) => store.hubs[k])
      .filter((h): h is CollectionMemoryHub => Boolean(h && h.enabled && h.items.length > 0));

    if (!store.globalEnabled || candidateHubs.length === 0) {
      return serializeCollectionMemoryPrompt({ hubs: [], globalEnabled: store.globalEnabled });
    }

    const isLocalProvider = Boolean(
      params.providerBaseUrl && isLocalEndpointUrl(params.providerBaseUrl),
    );
    const config = getPrivacyGuardConfig();

    if (isLocalProvider || !isPrivacyGuardActive(config)) {
      return serializeCollectionMemoryPrompt({
        hubs: candidateHubs,
        globalEnabled: store.globalEnabled,
        privacyFilter: { isLocalProvider: true },
      });
    }

    // Cloud provider with active Privacy Guardrail -> strict fail-closed inspection (`FR-44.3`)
    const libId =
      params.libraryID ??
      (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
    const hierarchyLookup = listLibraryCollectionsWithHierarchyStrict(libId);
    if (hierarchyLookup.failed) {
      return serializeCollectionMemoryPrompt({
        hubs: candidateHubs,
        globalEnabled: store.globalEnabled,
        privacyFilter: {
          isLocalProvider: false,
          failClosedAllCloud: true,
        },
      });
    }

    const protectedCollectionKeys = expandProtectedCollectionKeys(
      config.protectedCollectionKeys,
      hierarchyLookup.collections,
    );
    const protectedItemKeys = new Set<string>();
    const unverifiedItemKeys = new Set<string>();

    // Inspect every referenced sourceItemKey across candidate hubs
    const uniqueSourceTargets = new Map<string, number>();
    for (const hub of candidateHubs) {
      if (protectedCollectionKeys.has(hub.collectionKey)) continue;
      for (const item of hub.items) {
        if (item.sourceItemKey && !item.capturedFromProtectedSource) {
          uniqueSourceTargets.set(item.sourceItemKey, item.sourceLibraryId ?? hub.libraryID ?? libId);
        }
      }
    }

    for (const [itemKey, itemLibId] of uniqueSourceTargets.entries()) {
      try {
        const zItem = await Zotero.Items.getByLibraryAndKeyAsync(itemLibId, itemKey);
        const snap: PrivacyInspectableItem = inspectZoteroItemSnapshot(
          zItem || null,
          itemKey,
          config.protectedCollectionKeys.length > 0,
        );
        if (snap.metadataAmbiguous) {
          unverifiedItemKeys.add(itemKey);
          continue;
        }
        const decision = evaluatePrivacyGuardrail({
          config,
          providerBaseUrl: params.providerBaseUrl || "https://api.openai.com/v1",
          items: [snap],
          touchedCollectionKeys: snap.collectionKeys ?? [],
          allCollections: hierarchyLookup.collections,
        });
        if (!decision.allowed) {
          protectedItemKeys.add(itemKey);
        }
      } catch {
        unverifiedItemKeys.add(itemKey);
      }
    }

    const privacyFilter: CollectionMemoryPrivacyFilter = {
      isLocalProvider: false,
      protectedCollectionKeys,
      protectedItemKeys,
      unverifiedItemKeys,
    };

    return serializeCollectionMemoryPrompt({
      hubs: candidateHubs,
      globalEnabled: store.globalEnabled,
      privacyFilter,
    });
  }

  /**
   * Exports a collection's Knowledge Hub to Markdown, Obsidian YAML Markdown, or a native Zotero Note.
   */
  public async exportHub(
    pickerWin: Window,
    collectionKey: string,
    format: CollectionMemoryExportFormat,
  ): Promise<{ ok: boolean; cancelled?: boolean; message: string }> {
    const store = await this.loadStore(false);
    const hub = store.hubs[collectionKey];
    if (!hub || hub.items.length === 0) {
      return { ok: false, message: "No memory entries to export for this collection." };
    }

    const slug = slugifyFilename(hub.collectionName);

    if (format === "zotero_note") {
      if (typeof Zotero === "undefined") {
        return { ok: false, message: "Zotero runtime unavailable." };
      }
      try {
        const libId = hub.libraryID ?? Zotero.Libraries.userLibraryID;
        const note = new Zotero.Item("note");
        note.libraryID = libId;
        note.setNote(exportCollectionMemoryToZoteroNoteHtml(hub));
        note.addTag("prism-project-memory");
        const col = Zotero.Collections.getByLibraryAndKey?.(libId, collectionKey);
        if (col && !col.deleted) {
          note.addToCollection(col.id);
        }
        await note.saveTx();
        return {
          ok: true,
          message: `Saved Collection Knowledge Hub note to "${hub.collectionName}".`,
        };
      } catch (err) {
        return {
          ok: false,
          message: `Failed saving Zotero Note: ${formatZoteroError(err)}`,
        };
      }
    }

    const isObsidian = format === "obsidian";
    const md = exportCollectionMemoryToMarkdown(hub, { obsidianFrontmatter: isObsidian });
    const res = await promptSaveFileCrossVersion(pickerWin, {
      title: isObsidian
        ? `Export Obsidian Project Memory — ${hub.collectionName}`
        : `Export Project Memory (.md) — ${hub.collectionName}`,
      filterLabel: "Markdown (*.md)",
      filterPattern: "*.md",
      defaultExtension: "md",
      defaultFileName: isObsidian ? `${slug}-project-memory.md` : `${slug}-knowledge-hub.md`,
      data: md,
    });
    return {
      ok: res.ok,
      cancelled: /cancel/i.test(res.message),
      message: res.message,
    };
  }
}

export const collectionMemoryManager = new CollectionMemoryManager();
