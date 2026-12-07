/**
 * Host runtime for Epic 31 — Spatial "Research Canvas" Whiteboard (`FR-31.1`, `FR-31.2`, `FR-31.3`).
 *
 * - Persists Research Canvas boards in a synced Zotero Workspace stored attachment
 *   (`prism-research-canvas.v1.json`, tagged `_ai_canvas_store`) with deterministic conflict-free
 *   UUID + tombstone merging (`mergeCanvasStores`) and a fast device-local mirror in
 *   `<ZoteroProfile>/prism-cache/research-canvas.v1.json`.
 * - Resolves Zotero Library/Reader drag-and-drop payloads, Citation Graph / Contradiction Radar /
 *   Annotation handoffs, live Zotero Reader PDF jumps with sentence flash highlights, and
 *   lossless Obsidian `.canvas` (JSON Canvas 1.0) / SVG / Markdown import & export.
 * - Enforces fail-closed Privacy Guardrails (`FR-31.3`) across every item inside a canvas region
 *   before any cloud LLM call (`AI Auto-Cluster` / `Synthesize Selected Region`).
 */

import { classifyDropSnapshot, type DropDataSnapshot } from "../core/dropParser";
import { buildCollectionPaths } from "../core/libraryMutations";
import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { evaluatePrivacyGuardrail, isLocalEndpointUrl, isPrivacyGuardActive } from "../core/privacyGuard";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel, resolveProviderForTask } from "../core/providers/routing";
import {
  buildCanvasClusterLlmPrompt,
  buildCanvasSynthesisPrompt,
  buildContradictionRadarCanvasSeed,
  buildReadingPathCanvasSeed,
  clusterCanvasPapersLocal,
  createCanvasEdge,
  createEmptyCanvasStore,
  createFigureNode,
  createNoteNode,
  createPaperNode,
  createQuoteNode,
  exportCanvasToJsonCanvas1,
  exportCanvasToMarkdownOutline,
  exportCanvasToSvg,
  importCanvasFromJsonCanvas1,
  mergeCanvasStores,
  parseCanvasClusterLlmLabels,
  sanitizeCanvasStore,
} from "../core/researchCanvas";
import type {
  AnnotationSearchResult,
  CitationAnchor,
  PrivacyInspectableItem,
  ProviderProfile,
  ResearchCanvasBoard,
  ResearchCanvasClusterPlan,
  ResearchCanvasEdge,
  ResearchCanvasExportFormat,
  ResearchCanvasInitContext,
  ResearchCanvasNode,
  ResearchCanvasPaperCandidate,
  ResearchCanvasPrivacyBlock,
  ResearchCanvasSeedPayload,
  ResearchCanvasStore,
  ResearchCanvasSynthesisMode,
} from "../core/types";
import { getPref } from "../utils/prefs";
import {
  PRISM_BRIEF_TAG,
  PRISM_CANVAS_STORE_TAG,
  PRISM_COLLECTION_MEMORY_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { credentialStore } from "./credentialStore";
import { logger } from "./logger";
import { paperBriefManager } from "./paperBriefManager";
import { jumpToCitationAndHighlight } from "./pdfJumpAndHighlight";
import {
  getPrivacyGuardConfig,
  inspectZoteroItemSnapshot,
  listConfiguredLocalChatProviders,
  listLibraryCollectionsWithHierarchyStrict,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { semanticIndexManager } from "./semanticIndexManager";
import { usageLedgerManager } from "./usageLedgerManager";
import {
  encodeBase64,
  eraseZoteroItemsPermanently,
  formatZoteroError,
  getLocalProfileDir,
  promptOpenTextFileCrossVersion,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

const CANVAS_ATTACHMENT_FILENAME = "prism-research-canvas.v1.json";
const CANVAS_ATTACHMENT_TITLE = "Prism Research Canvas";
const CANVAS_LOCAL_CACHE_FILENAME = "research-canvas.v1.json";
const PRISM_WORKSPACE_TITLE = "[Prism AI Research Workspace]";
const SAVE_DEBOUNCE_MS = 1_100;

interface GlobalIoUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  read: (path: string) => Promise<Uint8Array>;
  exists: (path: string) => Promise<boolean>;
  makeDirectory: (
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
  remove: (path: string, options?: { ignoreAbsent?: boolean; recursive?: boolean }) => Promise<void>;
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

function isInternalPrismItem(item: Zotero.Item | null | undefined): boolean {
  if (!item) return true;
  try {
    return Boolean(
      item.hasTag?.(PRISM_CHAT_STORE_TAG) ||
        item.hasTag?.(PRISM_CHAT_MEDIA_TAG) ||
        item.hasTag?.(PRISM_WORKSPACE_TAG) ||
        item.hasTag?.(PRISM_BRIEF_TAG) ||
        item.hasTag?.(PRISM_CANVAS_STORE_TAG) ||
      item.hasTag?.(PRISM_COLLECTION_MEMORY_TAG),
    );
  } catch {
    return false;
  }
}

function extractItemAuthors(item: Zotero.Item): string[] {
  try {
    const creators = item.getCreators?.() ?? [];
    return creators
      .map((c) => {
        const last = String(c.lastName ?? "").trim();
        const first = String(c.firstName ?? "").trim();
        if (last && first) return `${first} ${last}`;
        return last || first || String((c as { name?: string }).name ?? "").trim();
      })
      .filter(Boolean)
      .slice(0, 8);
  } catch {
    return [];
  }
}

function extractItemYear(item: Zotero.Item): number | undefined {
  try {
    const raw = String(item.getField?.("date") ?? item.getField?.("year") ?? "").trim();
    const m = raw.match(/\b(19|20)\d{2}\b/);
    if (!m) return undefined;
    const yr = Number.parseInt(m[0], 10);
    return Number.isFinite(yr) ? yr : undefined;
  } catch {
    return undefined;
  }
}

function extractItemVenue(item: Zotero.Item): string | undefined {
  try {
    const fields = [
      "publicationTitle",
      "proceedingsTitle",
      "conferenceName",
      "bookTitle",
      "archive",
      "publisher",
    ];
    for (const f of fields) {
      const val = String(item.getField?.(f) ?? "").trim();
      if (val) return val;
    }
  } catch {
    // Ignore
  }
  return undefined;
}

function extractItemTags(item: Zotero.Item): string[] {
  try {
    return (item.getTags?.() ?? [])
      .map((t) => String(t?.tag ?? "").trim())
      .filter((t) => Boolean(t) && !t.startsWith("_ai_"))
      .slice(0, 12);
  } catch {
    return [];
  }
}

function findPrimaryPdfAttachment(item: Zotero.Item): Zotero.Item | null {
  try {
    for (const id of item.getAttachments?.() ?? []) {
      const att = Zotero.Items.get(id);
      if (!att || att.deleted || isInternalPrismItem(att)) continue;
      const mime = String(att.attachmentContentType ?? "").toLowerCase();
      if (att.isPDFAttachment?.() || mime === "application/pdf") {
        return att;
      }
    }
  } catch {
    // Ignore
  }
  return null;
}

function sanitizeFilenameSlug(name: string): string {
  return (
    name
      .trim()
      .replace(/[^a-zA-Z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "prism-research-canvas"
  );
}

function guessImageMimeFromPath(path: string): string | null {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  return null;
}

class ResearchCanvasManager {
  private cachedStore: ResearchCanvasStore | null = null;
  private lastSyncedAt: number | undefined;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingStoreToSave: ResearchCanvasStore | null = null;
  private pendingSaveCallbacks: Array<
    (res: { ok: boolean; syncedAt?: number; mergedConflictCount?: number; error?: string }) => void
  > = [];
  private inFlightSync: Promise<void> | null = null;

  // ── Local Mirror & Synced Zotero Attachment Persistence ────────────────────

  private getLocalCachePath(): string | null {
    const profileDir = getLocalProfileDir();
    const pu = getPathUtils();
    if (!profileDir || !pu) return null;
    return pu.join(profileDir, "prism-cache", CANVAS_LOCAL_CACHE_FILENAME);
  }

  private async readLocalCache(): Promise<ResearchCanvasStore | null> {
    const io = getIoUtils();
    const path = this.getLocalCachePath();
    if (!io || !path) return null;
    try {
      if (!(await io.exists(path))) return null;
      const raw = await io.readUTF8(path);
      return sanitizeCanvasStore(JSON.parse(raw) as unknown);
    } catch (err) {
      logger.debug(`Research Canvas local cache read skipped: ${formatZoteroError(err)}`);
      return null;
    }
  }

  private async writeLocalCache(store: ResearchCanvasStore): Promise<void> {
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
      logger.debug(`Research Canvas local cache write failed: ${formatZoteroError(err)}`);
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
      logger.debug(`Research Canvas workspace lookup failed: ${formatZoteroError(err)}`);
      return [];
    }
  }

  private findCanvasAttachments(parentItem: Zotero.Item): Zotero.Item[] {
    const out: Zotero.Item[] = [];
    try {
      for (const attId of parentItem.getAttachments?.() ?? []) {
        const att = Zotero.Items.get(attId);
        if (!att || att.deleted) continue;
        const fname = String(att.attachmentFilename ?? "").trim().toLowerCase();
        if (
          att.hasTag?.(PRISM_CANVAS_STORE_TAG) ||
          fname === CANVAS_ATTACHMENT_FILENAME.toLowerCase() ||
          fname.startsWith("prism-research-canvas")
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
          CANVAS_ATTACHMENT_FILENAME,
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
      logger.debug(`Research Canvas attachment download skipped: ${formatZoteroError(err)}`);
    }

    return (await resolvePath()) ?? existing;
  }

  private async markAttachmentDirtyForSync(att: Zotero.Item): Promise<void> {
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

      // Zotero real 2-argument signature `updateSyncStates(items, syncState)`
      if (typeof storageLocal?.updateSyncStates === "function") {
        await storageLocal.updateSyncStates([att], uploadState);
      }
      if (typeof mutableAtt.updateSynced === "function") {
        await mutableAtt.updateSynced(false).catch(() => {});
      }
    } catch (err) {
      logger.debug(`Research Canvas sync state mark warning: ${formatZoteroError(err)}`);
    }
  }

  private async readSyncedStoreFromWorkspace(): Promise<ResearchCanvasStore | null> {
    const io = getIoUtils();
    if (!io || typeof Zotero === "undefined") return null;
    const workspaces = await this.resolveWorkspaceItems(false);
    let merged: ResearchCanvasStore | null = null;
    for (const ws of workspaces) {
      for (const att of this.findCanvasAttachments(ws)) {
        try {
          const path = await this.ensureAttachmentDownloaded(att);
          if (!path) continue;
          const raw = await io.readUTF8(path);
          const parsed = sanitizeCanvasStore(JSON.parse(raw) as unknown);
          merged = merged ? mergeCanvasStores(merged, parsed).store : parsed;
        } catch (err) {
          logger.debug(`Research Canvas synced attachment read skipped: ${formatZoteroError(err)}`);
        }
      }
    }
    return merged;
  }

  private async writeSyncedStoreToWorkspace(
    store: ResearchCanvasStore,
  ): Promise<{ store: ResearchCanvasStore; conflictCount: number }> {
    const io = getIoUtils();
    const pu = getPathUtils();
    if (!io || !pu || typeof Zotero === "undefined") {
      return { store, conflictCount: 0 };
    }

    const workspaces = await this.resolveWorkspaceItems(true);
    const primary = workspaces[0];
    if (!primary) return { store, conflictCount: 0 };

    // Pre-write conflict-free merge so concurrent sync arrivals from another device are preserved
    let mergedStore = store;
    let conflictCount = 0;
    const remote = await this.readSyncedStoreFromWorkspace();
    if (remote) {
      const merged = mergeCanvasStores(store, remote);
      mergedStore = merged.store;
      conflictCount = merged.conflictCount;
    }

    const jsonText = JSON.stringify(mergedStore);
    const allAtts = this.findCanvasAttachments(primary);
    let att: Zotero.Item | null = allAtts[0] ?? null;

    if (!att) {
      const tempDir = Zotero.getTempDirectory();
      const stageSubDir = pu.join(
        tempDir.path,
        `prism-canvas-stage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
      const tempPath = pu.join(stageSubDir, CANVAS_ATTACHMENT_FILENAME);
      await io.makeDirectory(stageSubDir, { ignoreExisting: true, createAncestors: true });
      await io.writeUTF8(tempPath, jsonText);
      try {
        att = await Zotero.Attachments.importFromFile({
          file: tempPath,
          parentItemID: primary.id,
          title: CANVAS_ATTACHMENT_TITLE,
          contentType: "application/json",
          fileBaseName: "prism-research-canvas.v1",
        });
      } finally {
        await io.remove(stageSubDir, { ignoreAbsent: true, recursive: true }).catch(() => {});
      }
    } else {
      const storageDir = Zotero.Attachments.getStorageDirectory(att);
      await io.makeDirectory(storageDir.path, { ignoreExisting: true, createAncestors: true });
      const registeredPath = (await att.getFilePathAsync?.().catch(() => "")) || "";
      const fallbackName = String(att.attachmentFilename ?? "").trim() || CANVAS_ATTACHMENT_FILENAME;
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
      if (!att.hasTag?.(PRISM_CANVAS_STORE_TAG)) {
        att.addTag(PRISM_CANVAS_STORE_TAG);
      }
      await this.markAttachmentDirtyForSync(att);
    }

    // Consolidate duplicate canvas attachments created offline on multiple devices
    if (allAtts.length > 1) {
      const dupIds = allAtts
        .slice(1)
        .filter((d) => d.id !== att?.id)
        .map((d) => d.id);
      if (dupIds.length > 0) {
        await eraseZoteroItemsPermanently(dupIds).catch(() => {});
      }
    }

    return { store: mergedStore, conflictCount };
  }

  public async loadStore(): Promise<ResearchCanvasStore> {
    const [local, remote] = await Promise.all([
      this.readLocalCache(),
      this.readSyncedStoreFromWorkspace(),
    ]);

    const inMemory = this.pendingStoreToSave ?? this.cachedStore;
    let finalStore: ResearchCanvasStore | null = null;
    for (const candidate of [inMemory, local, remote]) {
      if (!candidate) continue;
      finalStore = finalStore ? mergeCanvasStores(finalStore, candidate).store : candidate;
    }

    if (!finalStore) {
      finalStore = createEmptyCanvasStore("Research Canvas");
    } else if (remote || local) {
      await this.writeLocalCache(finalStore);
    }

    this.cachedStore = finalStore;
    return finalStore;
  }

  public scheduleSaveStore(
    store: ResearchCanvasStore,
    onDone?: (res: {
      ok: boolean;
      syncedAt?: number;
      mergedConflictCount?: number;
      error?: string;
    }) => void,
  ): void {
    const clean = sanitizeCanvasStore(store);
    this.cachedStore = clean;
    this.pendingStoreToSave = clean;
    if (onDone) this.pendingSaveCallbacks.push(onDone);

    // Immediate fast local mirror write
    void this.writeLocalCache(clean);

    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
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
    const callbacks = this.pendingSaveCallbacks.splice(0, this.pendingSaveCallbacks.length);
    this.pendingStoreToSave = null;

    const run = (async () => {
      try {
        const { store, conflictCount } = await this.writeSyncedStoreToWorkspace(toWrite);
        this.cachedStore = store;
        this.lastSyncedAt = Date.now();
        await this.writeLocalCache(store);
        for (const cb of callbacks) {
          cb({ ok: true, syncedAt: this.lastSyncedAt, mergedConflictCount: conflictCount });
        }
      } catch (err) {
        const msg = formatZoteroError(err);
        logger.error(err, "Research Canvas synced attachment save failed");
        for (const cb of callbacks) {
          cb({ ok: false, error: msg });
        }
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

  // ── Library Collections, Search & Node Hydration ───────────────────────────

  private listCollections(): Array<{ key: string; name: string; path: string; itemCount: number }> {
    if (typeof Zotero === "undefined") return [];
    try {
      const libId = Zotero.Libraries.userLibraryID;
      const raw = Zotero.Collections.getByLibrary(libId, true) ?? [];
      const active = raw.filter((c) => c && !c.deleted);
      const byId = new Map(active.map((c) => [c.id, c]));
      const entries = active.map((c) => ({
        key: c.key,
        name: c.name,
        parentKey:
          typeof c.parentID === "number" ? byId.get(c.parentID)?.key : undefined,
      }));
      const pathMap = new Map(buildCollectionPaths(entries).map((entry) => [entry.key, entry.path]));
      return active
        .map((c) => {
          let itemCount: number;
          try {
            itemCount = (c.getChildItems?.(true, false) ?? []).length;
          } catch {
            itemCount = 0;
          }
          return {
            key: c.key,
            name: c.name,
            path: pathMap.get(c.key) ?? c.name,
            itemCount,
          };
        })
        .sort((a, b) => a.path.localeCompare(b.path));
    } catch {
      return [];
    }
  }

  private async resolveItemAcrossLibraries(
    itemKey: string,
    preferredLibraryId?: number,
  ): Promise<Zotero.Item | null> {
    if (typeof Zotero === "undefined" || !itemKey) return null;
    const primaryLib = preferredLibraryId ?? Zotero.Libraries.userLibraryID;
    try {
      const direct = await Zotero.Items.getByLibraryAndKeyAsync(primaryLib, itemKey);
      if (direct && !direct.deleted) return direct;
      const allLibs =
        (Zotero.Libraries as unknown as { getAll?: () => Array<{ libraryID: number }> }).getAll?.() ??
        [];
      for (const lib of allLibs) {
        if (lib.libraryID === primaryLib) continue;
        const hit = await Zotero.Items.getByLibraryAndKeyAsync(lib.libraryID, itemKey);
        if (hit && !hit.deleted) return hit;
      }
    } catch {
      // Ignore lookup errors
    }
    return null;
  }

  private buildPaperCandidate(item: Zotero.Item): ResearchCanvasPaperCandidate {
    const pdfAtt = findPrimaryPdfAttachment(item);
    const cachedBrief = paperBriefManager.readCachedBriefSync(item);
    return {
      itemKey: item.key,
      libraryID: item.libraryID,
      attachmentKey: pdfAtt?.key,
      title: String(item.getField?.("title") ?? item.key).trim() || item.key,
      authors: extractItemAuthors(item),
      year: extractItemYear(item),
      venue: extractItemVenue(item),
      tags: extractItemTags(item),
      doi: String(item.getField?.("DOI") ?? "").trim() || undefined,
      hasBrief: Boolean(cachedBrief),
    };
  }

  public async searchLibraryItems(
    query: string,
    collectionKey?: string,
    limit = 40,
  ): Promise<ResearchCanvasPaperCandidate[]> {
    if (typeof Zotero === "undefined") return [];
    const libId = Zotero.Libraries.userLibraryID;
    const q = query.trim().toLowerCase();
    try {
      let items: Zotero.Item[] = [];
      if (collectionKey) {
        const col = Zotero.Collections.getByLibraryAndKey(libId, collectionKey);
        if (col && !col.deleted) {
          items = col.getChildItems(false, false) ?? [];
        }
      } else {
        const search = new Zotero.Search({ libraryID: libId });
        search.addCondition("itemType", "isNot", "attachment");
        search.addCondition("itemType", "isNot", "note");
        search.addCondition("itemType", "isNot", "annotation");
        search.addCondition("deleted", "false");
        const ids = await search.search();
        items = (Zotero.Items.get(ids) ?? []) as Zotero.Item[];
      }

      const regular = items.filter(
        (it) => it && !it.deleted && it.isRegularItem?.() && !isInternalPrismItem(it),
      );
      const filtered = q
        ? regular.filter((it) => {
            const title = String(it.getField?.("title") ?? "").toLowerCase();
            const authors = extractItemAuthors(it).join(" ").toLowerCase();
            const tags = extractItemTags(it).join(" ").toLowerCase();
            const year = String(extractItemYear(it) ?? "");
            const venue = (extractItemVenue(it) ?? "").toLowerCase();
            return (
              title.includes(q) ||
              authors.includes(q) ||
              tags.includes(q) ||
              year.includes(q) ||
              venue.includes(q)
            );
          })
        : regular;

      filtered.sort((a, b) =>
        String(b.dateModified ?? b.dateAdded ?? "").localeCompare(
          String(a.dateModified ?? a.dateAdded ?? ""),
        ),
      );

      return filtered.slice(0, limit).map((it) => this.buildPaperCandidate(it));
    } catch (err) {
      logger.debug(`Research Canvas library search failed: ${formatZoteroError(err)}`);
      return [];
    }
  }

  private async hydratePaperNode(
    rawItem: Zotero.Item,
    x: number,
    y: number,
  ): Promise<ResearchCanvasNode | null> {
    const item =
      (rawItem.isAttachment?.() || rawItem.isNote?.()) && rawItem.parentItem
        ? rawItem.parentItem
        : rawItem;
    if (!item || item.deleted || !item.isRegularItem?.() || isInternalPrismItem(item)) {
      return null;
    }
    const pdfAtt = findPrimaryPdfAttachment(item);
    let brief = paperBriefManager.readCachedBriefSync(item);
    if (!brief) {
      try {
        const lookup = await paperBriefManager.loadCachedBrief(item);
        brief = lookup.brief;
      } catch {
        // Non-fatal
      }
    }
    const abstractNote = String(item.getField?.("abstractNote") ?? "").trim();
    return createPaperNode({
      x,
      y,
      itemKey: item.key,
      attachmentKey: pdfAtt?.key,
      libraryID: item.libraryID,
      title: String(item.getField?.("title") ?? item.key).trim() || item.key,
      authors: extractItemAuthors(item),
      year: extractItemYear(item),
      venue: extractItemVenue(item),
      tags: extractItemTags(item),
      doi: String(item.getField?.("DOI") ?? "").trim() || undefined,
      abstractSnippet: abstractNote ? abstractNote.slice(0, 360) : undefined,
      brief,
    });
  }

  private async readAnnotationImageDataUrl(
    annotationKey?: string,
    libraryID?: number,
    directFilePath?: string,
  ): Promise<string | undefined> {
    const io = getIoUtils();
    if (!io) return undefined;

    const tryRead = async (p?: string): Promise<string | undefined> => {
      if (!p) return undefined;
      try {
        if (!(await io.exists(p))) return undefined;
        const bytes = await io.read(p);
        if (bytes.byteLength === 0 || bytes.byteLength > 2_800_000) return undefined;
        const mime = guessImageMimeFromPath(p) ?? "image/png";
        return `data:${mime};base64,${encodeBase64(bytes)}`;
      } catch {
        return undefined;
      }
    };

    const direct = await tryRead(directFilePath);
    if (direct) return direct;

    if (annotationKey && typeof Zotero !== "undefined") {
      const annItem = await this.resolveItemAcrossLibraries(annotationKey, libraryID);
      if (annItem && !annItem.deleted) {
        const annApi = (
          Zotero as unknown as {
            Annotations?: { getCacheImagePath?: (item: Zotero.Item) => string };
          }
        ).Annotations;
        const cachePath = annApi?.getCacheImagePath?.(annItem);
        const fromCache = await tryRead(cachePath);
        if (fromCache) return fromCache;
      }
    }
    return undefined;
  }

  private async hydrateAnnotationNode(
    ann: AnnotationSearchResult,
    x: number,
    y: number,
  ): Promise<ResearchCanvasNode> {
    const authorYear = [ann.authorsSummary, ann.year].filter(Boolean).join(" ").trim() || undefined;
    if (ann.annotationType === "image") {
      const imageDataUrl = await this.readAnnotationImageDataUrl(ann.annotationKey, ann.libraryID);
      return createFigureNode({
        x,
        y,
        caption: ann.comment || `Figure crop (p.${ann.pageNumber || 1})`,
        imageDataUrl,
        itemKey: ann.itemKey,
        attachmentKey: ann.attachmentKey,
        libraryID: ann.libraryID,
        annotationKey: ann.annotationKey,
        pageNumber: ann.pageNumber || 1,
        pageIndex: ann.pageIndex,
        rects: ann.rects,
        paperTitle: ann.paperTitle,
        authorYear,
      });
    }
    return createQuoteNode({
      x,
      y,
      quoteText: ann.text || ann.comment || "Highlighted passage",
      comment: ann.text && ann.comment ? ann.comment : undefined,
      highlightColor: ann.color,
      itemKey: ann.itemKey,
      attachmentKey: ann.attachmentKey,
      libraryID: ann.libraryID,
      annotationKey: ann.annotationKey,
      pageNumber: ann.pageNumber || 1,
      pageIndex: ann.pageIndex,
      rects: ann.rects,
      paperTitle: ann.paperTitle,
      authorYear,
    });
  }

  public async hydrateItemsToNodes(input: {
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    dropX?: number;
    dropY?: number;
  }): Promise<{ nodes: ResearchCanvasNode[]; boardTitle?: string }> {
    if (typeof Zotero === "undefined") return { nodes: [] };
    const libId = input.libraryID ?? Zotero.Libraries.userLibraryID;
    const baseX = Math.round(input.dropX ?? 96);
    const baseY = Math.round(input.dropY ?? 96);

    const items: Zotero.Item[] = [];
    let boardTitle: string | undefined;

    if (input.collectionKey) {
      const col = Zotero.Collections.getByLibraryAndKey(libId, input.collectionKey);
      if (col && !col.deleted) {
        boardTitle = col.name;
        for (const it of col.getChildItems(false, false) ?? []) {
          if (it && !it.deleted && it.isRegularItem?.() && !isInternalPrismItem(it)) {
            items.push(it);
          }
          if (items.length >= 40) break;
        }
      }
    } else if (input.itemKeys && input.itemKeys.length > 0) {
      const seen = new Set<string>();
      for (const key of input.itemKeys.slice(0, 40)) {
        if (!key || seen.has(key)) continue;
        seen.add(key);
        const it = await this.resolveItemAcrossLibraries(key, libId);
        if (it && !it.deleted) items.push(it);
      }
    }

    const cols = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(Math.max(1, items.length)))));
    const nodes: ResearchCanvasNode[] = [];
    for (let i = 0; i < items.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const node = await this.hydratePaperNode(
        items[i]!,
        baseX + col * 340,
        baseY + row * 228,
      );
      if (node) nodes.push(node);
    }

    return { nodes, boardTitle };
  }

  public async resolveSeedPayload(seed?: ResearchCanvasSeedPayload): Promise<{
    nodes: ResearchCanvasNode[];
    edges: ResearchCanvasEdge[];
    boardTitle?: string;
    notice?: string;
  }> {
    if (!seed) return { nodes: [], edges: [] };

    // 1. Contradiction Radar -> Spatial Contradiction Canvas
    if (seed.source === "contradiction_radar" && seed.contradictionReport) {
      const built = buildContradictionRadarCanvasSeed(seed.contradictionReport);
      // Enrich paper cards with live cached Prism Briefs & PDF attachment keys
      for (const n of built.nodes) {
        if (n.kind === "paper" && n.itemKey) {
          const zItem = await this.resolveItemAcrossLibraries(n.itemKey, n.libraryID);
          if (zItem) {
            const pdfAtt = findPrimaryPdfAttachment(zItem);
            if (pdfAtt && !n.attachmentKey) n.attachmentKey = pdfAtt.key;
            const brief = paperBriefManager.readCachedBriefSync(zItem);
            if (brief) n.brief = brief;
            const venue = extractItemVenue(zItem);
            if (venue) n.venue = venue;
            const tags = extractItemTags(zItem);
            if (tags.length > 0) n.tags = tags;
          }
        }
      }
      return {
        nodes: built.nodes,
        edges: built.edges,
        boardTitle: seed.boardTitle || built.boardTitle,
      };
    }

    // 1b. Prerequisite Reading Path -> Ordered Left-to-Right Learning Ladder Canvas (FR-42.3)
    if (seed.source === "reading_path" && seed.readingPath) {
      const built = buildReadingPathCanvasSeed(seed.readingPath);
      for (const n of built.nodes) {
        if (n.kind === "paper" && n.itemKey) {
          const zItem = await this.resolveItemAcrossLibraries(n.itemKey, n.libraryID);
          if (zItem) {
            const pdfAtt = findPrimaryPdfAttachment(zItem);
            if (pdfAtt && !n.attachmentKey) n.attachmentKey = pdfAtt.key;
            const brief = paperBriefManager.readCachedBriefSync(zItem);
            if (brief) n.brief = brief;
            const venue = extractItemVenue(zItem);
            if (venue && !n.venue) n.venue = venue;
            const existingTags = n.tags ?? [];
            const zTags = extractItemTags(zItem);
            if (zTags.length > 0) {
              n.tags = Array.from(new Set([...existingTags, ...zTags])).slice(0, 6);
            }
          }
        }
      }
      return {
        nodes: built.nodes,
        edges: built.edges,
        boardTitle: seed.boardTitle || built.boardTitle,
      };
    }

    // 2. X-Ray Lens -> Figure / Equation Crop Card (plus LaTeX formula note if text-only)
    if (seed.source === "xray" && seed.xrayFigure) {
      const xf = seed.xrayFigure;
      let resolvedAttachmentKey = xf.attachmentKey;
      let resolvedPaperTitle = xf.paperTitle;
      let authorYear: string | undefined;
      if (xf.itemKey && typeof Zotero !== "undefined") {
        const zItem = await this.resolveItemAcrossLibraries(xf.itemKey, xf.libraryID);
        if (zItem && !zItem.deleted) {
          if (!resolvedAttachmentKey) resolvedAttachmentKey = findPrimaryPdfAttachment(zItem)?.key;
          if (!resolvedPaperTitle) {
            resolvedPaperTitle = String(zItem.getField?.("title") ?? "").trim() || undefined;
          }
          const authors = extractItemAuthors(zItem);
          const yr = extractItemYear(zItem);
          const first = authors[0]?.split(/\s+/).pop() || authors[0];
          authorYear = [first ? (authors.length > 1 ? `${first} et al.` : first) : "", yr]
            .filter(Boolean)
            .join(" ");
        }
      }
      const node = xf.imageDataUrl
        ? createFigureNode({
            x: 120,
            y: 120,
            width: 340,
            height: 268,
            caption: xf.caption,
            imageDataUrl: xf.imageDataUrl,
            itemKey: xf.itemKey,
            attachmentKey: resolvedAttachmentKey,
            libraryID: xf.libraryID,
            pageNumber: xf.pageNumber,
            paperTitle: resolvedPaperTitle,
            authorYear,
            color: "teal",
          })
        : createNoteNode({
            x: 120,
            y: 120,
            width: 340,
            height: 220,
            title: xf.caption,
            markdown: xf.latex ? `$$\n${xf.latex}\n$$` : xf.caption,
            color: "teal",
          });
      if (node.kind === "note") {
        node.itemKey = xf.itemKey;
        node.attachmentKey = resolvedAttachmentKey;
        node.libraryID = xf.libraryID;
        node.pageNumber = xf.pageNumber;
      }
      return {
        nodes: [node],
        edges: [],
        boardTitle: seed.boardTitle,
      };
    }

    // 3. Annotations -> Quote & Figure Cards
    if (seed.annotations && seed.annotations.length > 0) {
      const nodes: ResearchCanvasNode[] = [];
      const cols = Math.max(1, Math.min(3, seed.annotations.length));
      for (let i = 0; i < seed.annotations.length; i++) {
        const ann = seed.annotations[i]!;
        const x = 100 + (i % cols) * 320;
        const y = 100 + Math.floor(i / cols) * 240;
        nodes.push(await this.hydrateAnnotationNode(ann, x, y));
      }
      return {
        nodes,
        edges: [],
        boardTitle: seed.boardTitle,
      };
    }

    // 3. Collection / Library Items / Citation Graph / Paper Diff papers + semantic edges
    const hydrated = await this.hydrateItemsToNodes({
      itemKeys: seed.itemKeys,
      collectionKey: seed.collectionKey,
      libraryID: seed.libraryID,
      dropX: 96,
      dropY: 96,
    });
    const finalNodes: ResearchCanvasNode[] = [...hydrated.nodes];
    if (seed.source === "paper_diff" && finalNodes.length >= 2) {
      // Arrange Base Paper (A) left, Target Paper (B) right, and Delta Summary Note centered below
      finalNodes[0] = { ...finalNodes[0]!, x: 96, y: 96 };
      finalNodes[1] = { ...finalNodes[1]!, x: 476, y: 96 };
    }
    if (seed.paperDiffNote?.markdown) {
      finalNodes.push(
        createNoteNode({
          x: 196,
          y: 396,
          width: 420,
          height: 256,
          title: seed.paperDiffNote.title || "Paper Delta Summary",
          markdown: seed.paperDiffNote.markdown,
          color: "purple",
        }),
      );
    }
    const edges: ResearchCanvasEdge[] = [];
    if (seed.source === "research_gaps" && seed.researchGapNotes && seed.researchGapNotes.length > 0) {
      // Arrange cited Paper cards in a tidy top grid and place Open Gap & Hypothesis Note cards below
      const paperCols = Math.max(1, Math.min(4, finalNodes.length));
      const paperRowCount = finalNodes.length > 0 ? Math.ceil(finalNodes.length / paperCols) : 0;
      for (let i = 0; i < finalNodes.length; i++) {
        finalNodes[i] = {
          ...finalNodes[i]!,
          x: 96 + (i % paperCols) * 330,
          y: 96 + Math.floor(i / paperCols) * 260,
        };
      }
      const nodeIdByKey = new Map<string, string>();
      for (const n of finalNodes) {
        if (n.itemKey) nodeIdByKey.set(n.itemKey, n.id);
      }
      const gapStartY = paperRowCount > 0 ? 140 + paperRowCount * 270 : 96;
      const gapCols = Math.max(1, Math.min(3, seed.researchGapNotes.length));
      seed.researchGapNotes.forEach((gn, idx) => {
        const noteNode = createNoteNode({
          x: 96 + (idx % gapCols) * 410,
          y: gapStartY + Math.floor(idx / gapCols) * 310,
          width: 380,
          height: 276,
          title: gn.title,
          markdown: gn.markdown,
          color: gn.color ?? "green",
        });
        finalNodes.push(noteNode);
        const seenPair = new Set<string>();
        for (const itemKey of gn.linkedItemKeys) {
          const fromId = nodeIdByKey.get(itemKey);
          if (!fromId) continue;
          const pairKey = `${fromId}->${noteNode.id}`;
          if (seenPair.has(pairKey)) continue;
          seenPair.add(pairKey);
          edges.push(
            createCanvasEdge({
              fromNode: fromId,
              toNode: noteNode.id,
              relation: "inspired_by",
              label: "cites limitation",
            }),
          );
        }
        for (const itemKey of gn.resolutionItemKeys ?? []) {
          const fromId = nodeIdByKey.get(itemKey);
          if (!fromId) continue;
          const pairKey = `${fromId}->${noteNode.id}`;
          if (seenPair.has(pairKey)) continue;
          seenPair.add(pairKey);
          edges.push(
            createCanvasEdge({
              fromNode: fromId,
              toNode: noteNode.id,
              relation: "extends",
              label: "partially addresses",
            }),
          );
        }
      });
    }
    if (seed.graphEdges && seed.graphEdges.length > 0) {
      const nodeIdByItemKey = new Map<string, string>();
      for (const n of finalNodes) {
        if (n.itemKey) nodeIdByItemKey.set(n.itemKey, n.id);
      }
      const seenEdgeKeys = new Set<string>();
      for (const ge of seed.graphEdges) {
        const fromId = nodeIdByItemKey.get(ge.fromItemKey);
        const toId = nodeIdByItemKey.get(ge.toItemKey);
        if (!fromId || !toId || fromId === toId) continue;
        const dedup = `${fromId}->${toId}:${ge.relation}`;
        if (seenEdgeKeys.has(dedup)) continue;
        seenEdgeKeys.add(dedup);
        edges.push(
          createCanvasEdge({
            fromNode: fromId,
            toNode: toId,
            relation: ge.relation,
            label: ge.label,
          }),
        );
      }
    }

    return {
      nodes: finalNodes,
      edges,
      boardTitle: seed.boardTitle || hydrated.boardTitle,
    };
  }

  public async getInitContext(seed?: ResearchCanvasSeedPayload): Promise<ResearchCanvasInitContext> {
    const [store, collections, recentPapers, semStatus] = await Promise.all([
      this.loadStore(),
      Promise.resolve(this.listCollections()),
      this.searchLibraryItems("", undefined, 32),
      semanticIndexManager.getTier1VectorsByItemKeys([]).catch(() => ({ hasIndex: false })),
    ]);

    const activeRoute = this.resolveChatModelProfile();
    const privacyGuard = getPrivacyGuardConfig();
    const seeded = await this.resolveSeedPayload(seed);

    return {
      store,
      collections,
      recentPapers,
      hasSemanticIndex: Boolean(semStatus.hasIndex),
      activeModelLabel: activeRoute ? `${activeRoute.profile.name} · ${activeRoute.profile.model}` : undefined,
      privacyGuardActive: isPrivacyGuardActive(privacyGuard),
      pendingSeedNodes: seeded.nodes.length > 0 ? seeded.nodes : undefined,
      pendingSeedEdges: seeded.edges.length > 0 ? seeded.edges : undefined,
      pendingSeedBoardTitle: seeded.boardTitle,
      pendingSeedNotice: seeded.notice,
      lastSyncedAt: this.lastSyncedAt,
    };
  }

  // ── Drag-and-Drop Resolution (Zotero Library, Reader Highlights, Crops, Files) ──

  public async resolveDropSnapshot(
    snapshot: DropDataSnapshot,
    dropX: number,
    dropY: number,
  ): Promise<{ nodes: ResearchCanvasNode[]; notice?: string }> {
    const classified = classifyDropSnapshot(snapshot);
    const nodes: ResearchCanvasNode[] = [];
    let offsetIdx = 0;
    const nextPos = () => {
      const col = offsetIdx % 3;
      const row = Math.floor(offsetIdx / 3);
      offsetIdx += 1;
      return { x: Math.round(dropX + col * 324), y: Math.round(dropY + row * 224) };
    };

    // 1. Prism custom annotation payloads (text quotes & image crops from Reader)
    for (const pAnn of classified.prismAnnotations) {
      const pos = nextPos();
      if (pAnn.kind === "image_crop" || pAnn.dataBase64) {
        const mime = pAnn.mimeType || "image/png";
        const imageDataUrl = pAnn.dataBase64
          ? `data:${mime};base64,${pAnn.dataBase64}`
          : await this.readAnnotationImageDataUrl(pAnn.annotationKey);
        nodes.push(
          createFigureNode({
            x: pos.x,
            y: pos.y,
            caption: pAnn.caption || pAnn.name || `Figure crop${pAnn.pageNumber ? ` (p.${pAnn.pageNumber})` : ""}`,
            imageDataUrl,
            itemKey: pAnn.itemKey,
            attachmentKey: pAnn.attachmentKey ?? pAnn.pdfCropRef?.attachmentKey,
            annotationKey: pAnn.annotationKey,
            pageNumber: pAnn.pageNumber,
            pageIndex: pAnn.pageIndex ?? pAnn.pdfCropRef?.pageIndex,
            rects: pAnn.rects ?? (pAnn.pdfCropRef ? [pAnn.pdfCropRef.rect] : undefined),
            paperTitle: pAnn.paperTitle,
          }),
        );
      } else if (pAnn.text || pAnn.comment) {
        nodes.push(
          createQuoteNode({
            x: pos.x,
            y: pos.y,
            quoteText: pAnn.text || pAnn.comment || "",
            comment: pAnn.text && pAnn.comment ? pAnn.comment : undefined,
            itemKey: pAnn.itemKey,
            attachmentKey: pAnn.attachmentKey,
            annotationKey: pAnn.annotationKey,
            pageNumber: pAnn.pageNumber,
            pageIndex: pAnn.pageIndex,
            rects: pAnn.rects,
            paperTitle: pAnn.paperTitle,
          }),
        );
      }
    }

    // 2. Zotero Reader HTML `data-annotation` entries
    for (const hAnn of classified.zoteroHtmlAnnotations) {
      const pos = nextPos();
      let parentItemKey: string | undefined;
      let paperTitle: string | undefined;
      let authorYear: string | undefined;
      let libraryID: number | undefined;

      if (hAnn.attachmentKey) {
        const att = await this.resolveItemAcrossLibraries(hAnn.attachmentKey);
        const parent = att?.parentItem;
        if (parent && !parent.deleted) {
          parentItemKey = parent.key;
          libraryID = parent.libraryID;
          paperTitle = String(parent.getField?.("title") ?? "").trim() || undefined;
          const authors = extractItemAuthors(parent);
          const yr = extractItemYear(parent);
          const first = authors[0]?.split(/\s+/).pop() || authors[0];
          authorYear = [first ? (authors.length > 1 ? `${first} et al.` : first) : "", yr]
            .filter(Boolean)
            .join(" ");
        }
      }

      const pageNumber =
        hAnn.pageLabel && /^\d+$/.test(hAnn.pageLabel.trim())
          ? Number.parseInt(hAnn.pageLabel.trim(), 10)
          : typeof hAnn.pageIndex === "number"
            ? hAnn.pageIndex + 1
            : undefined;

      if (hAnn.annotationType === "image" || hAnn.imageFilePath || hAnn.imageSrc) {
        const imageDataUrl =
          hAnn.imageSrc && hAnn.imageSrc.startsWith("data:image/")
            ? hAnn.imageSrc
            : await this.readAnnotationImageDataUrl(hAnn.annotationKey, libraryID, hAnn.imageFilePath);
        nodes.push(
          createFigureNode({
            x: pos.x,
            y: pos.y,
            caption: hAnn.comment || `Figure crop${pageNumber ? ` (p.${pageNumber})` : ""}`,
            imageDataUrl,
            itemKey: parentItemKey,
            attachmentKey: hAnn.attachmentKey,
            libraryID,
            annotationKey: hAnn.annotationKey,
            pageNumber,
            pageIndex: hAnn.pageIndex,
            rects: hAnn.rects,
            paperTitle,
            authorYear,
          }),
        );
      } else if (hAnn.text || hAnn.comment) {
        nodes.push(
          createQuoteNode({
            x: pos.x,
            y: pos.y,
            quoteText: hAnn.text || hAnn.comment || "",
            comment: hAnn.text && hAnn.comment ? hAnn.comment : undefined,
            highlightColor: hAnn.color,
            itemKey: parentItemKey,
            attachmentKey: hAnn.attachmentKey,
            libraryID,
            annotationKey: hAnn.annotationKey,
            pageNumber,
            pageIndex: hAnn.pageIndex,
            rects: hAnn.rects,
            paperTitle,
            authorYear,
          }),
        );
      }
    }

    // 3. Zotero Library items, collections & direct annotation payloads / URIs
    const itemIdsOrKeys = new Set<string>(classified.zoteroUris.itemKeys);
    const collectionKeys = new Set<string>(classified.zoteroUris.collectionKeys);
    const annotationKeys = new Set<string>(classified.zoteroUris.annotationKeys);

    for (const zp of classified.zoteroPayloads) {
      const mime = zp.mimeType.toLowerCase();
      if (mime.includes("zotero/annotation") || mime.includes("zotero-annotations")) {
        const raw = zp.rawData.trim();
        try {
          const parsed = JSON.parse(raw) as unknown;
          const arr = Array.isArray(parsed)
            ? parsed
            : parsed && typeof parsed === "object" && Array.isArray((parsed as { annotations?: unknown[] }).annotations)
              ? (parsed as { annotations: unknown[] }).annotations
              : [parsed];
          for (const entry of arr) {
            if (!entry || typeof entry !== "object") continue;
            const rec = entry as {
              key?: string;
              id?: string;
              type?: string;
              annotationType?: string;
              text?: string;
              comment?: string;
              color?: string;
              pageLabel?: string;
              position?: { pageIndex?: number; rects?: number[][] };
              attachmentKey?: string;
              parentKey?: string;
            };
            const annKey = rec.key || rec.id;
            if (annKey && !rec.text && !rec.comment && (rec.type ?? rec.annotationType) !== "image") {
              annotationKeys.add(String(annKey));
              continue;
            }
            const aType = String(rec.type ?? rec.annotationType ?? "highlight").toLowerCase();
            const attKey = rec.attachmentKey || rec.parentKey;
            const pageIndex = typeof rec.position?.pageIndex === "number" ? rec.position.pageIndex : undefined;
            const pageNumber =
              rec.pageLabel && /^\d+$/.test(rec.pageLabel.trim())
                ? Number.parseInt(rec.pageLabel.trim(), 10)
                : pageIndex !== undefined
                  ? pageIndex + 1
                  : undefined;
            const pos = nextPos();
            if (aType === "image") {
              const imageDataUrl = await this.readAnnotationImageDataUrl(annKey);
              nodes.push(
                createFigureNode({
                  x: pos.x,
                  y: pos.y,
                  caption: rec.comment || `Figure crop${pageNumber ? ` (p.${pageNumber})` : ""}`,
                  imageDataUrl,
                  attachmentKey: attKey,
                  annotationKey: annKey,
                  pageNumber,
                  pageIndex,
                  rects: rec.position?.rects,
                }),
              );
            } else if (rec.text || rec.comment) {
              nodes.push(
                createQuoteNode({
                  x: pos.x,
                  y: pos.y,
                  quoteText: rec.text || rec.comment || "",
                  comment: rec.text && rec.comment ? rec.comment : undefined,
                  highlightColor: rec.color,
                  attachmentKey: attKey,
                  annotationKey: annKey,
                  pageNumber,
                  pageIndex,
                  rects: rec.position?.rects,
                }),
              );
            }
          }
        } catch {
          for (const part of raw.split(/[,\s]+/).filter(Boolean)) {
            annotationKeys.add(part);
          }
        }
      } else if (mime.includes("zotero/item")) {
        // Zotero drags comma-separated numeric item IDs or JSON objects
        const raw = zp.rawData.trim();
        if (raw.startsWith("[") || raw.startsWith("{")) {
          try {
            const parsed = JSON.parse(raw) as unknown;
            const arr = Array.isArray(parsed) ? parsed : [parsed];
            for (const entry of arr) {
              if (typeof entry === "number" || typeof entry === "string") {
                itemIdsOrKeys.add(String(entry));
              } else if (entry && typeof entry === "object") {
                const rec = entry as { id?: number | string; key?: string };
                if (rec.key) itemIdsOrKeys.add(rec.key);
                else if (rec.id !== undefined) itemIdsOrKeys.add(String(rec.id));
              }
            }
          } catch {
            // Ignore malformed JSON
          }
        } else {
          for (const part of raw.split(/[,\s]+/).filter(Boolean)) {
            itemIdsOrKeys.add(part);
          }
        }
      } else if (mime.includes("zotero/collection")) {
        for (const part of zp.rawData.split(/[,\s]+/).filter(Boolean)) {
          collectionKeys.add(part);
        }
      }
    }

    if (typeof Zotero !== "undefined") {
      // Resolve direct Zotero annotation keys dragged from Reader
      const alreadyAddedAnnKeys = new Set(
        nodes.map((n) => n.annotationKey).filter((k): k is string => Boolean(k)),
      );
      for (const aKey of annotationKeys) {
        if (alreadyAddedAnnKeys.has(aKey)) continue;
        const annItem = await this.resolveItemAcrossLibraries(aKey);
        if (!annItem || annItem.deleted || !annItem.isAnnotation?.()) continue;
        const att = annItem.parentItem;
        const paper = att?.parentItem;
        const aType = String(
          (annItem as unknown as { annotationType?: string }).annotationType ?? "highlight",
        ).toLowerCase();
        let pageIndex: number | undefined;
        let rects: number[][] | undefined;
        try {
          const rawPos = (annItem as unknown as { annotationPosition?: unknown }).annotationPosition;
          const posObj =
            typeof rawPos === "string"
              ? (JSON.parse(rawPos) as { pageIndex?: number; rects?: number[][] })
              : (rawPos as { pageIndex?: number; rects?: number[][] } | undefined);
          if (typeof posObj?.pageIndex === "number") pageIndex = posObj.pageIndex;
          if (Array.isArray(posObj?.rects)) rects = posObj.rects;
        } catch {
          // Ignore malformed annotationPosition
        }
        const pageLabel = String((annItem as unknown as { annotationPageLabel?: string }).annotationPageLabel ?? "").trim();
        const pageNumber =
          pageLabel && /^\d+$/.test(pageLabel)
            ? Number.parseInt(pageLabel, 10)
            : pageIndex !== undefined
              ? pageIndex + 1
              : undefined;
        const text = String((annItem as unknown as { annotationText?: string }).annotationText ?? "").trim();
        const comment = String(annItem.annotationComment ?? "").trim();
        const paperTitle = paper ? String(paper.getField?.("title") ?? "").trim() || undefined : undefined;
        const authors = paper ? extractItemAuthors(paper) : [];
        const yr = paper ? extractItemYear(paper) : undefined;
        const first = authors[0]?.split(/\s+/).pop() || authors[0];
        const authorYear = [first ? (authors.length > 1 ? `${first} et al.` : first) : "", yr]
          .filter(Boolean)
          .join(" ") || undefined;

        const pos = nextPos();
        if (aType === "image") {
          const imageDataUrl = await this.readAnnotationImageDataUrl(annItem.key, annItem.libraryID);
          nodes.push(
            createFigureNode({
              x: pos.x,
              y: pos.y,
              caption: comment || `Figure crop${pageNumber ? ` (p.${pageNumber})` : ""}`,
              imageDataUrl,
              itemKey: paper?.key,
              attachmentKey: att?.key,
              libraryID: annItem.libraryID,
              annotationKey: annItem.key,
              pageNumber,
              pageIndex,
              rects,
              paperTitle,
              authorYear,
            }),
          );
        } else if (text || comment) {
          nodes.push(
            createQuoteNode({
              x: pos.x,
              y: pos.y,
              quoteText: text || comment,
              comment: text && comment ? comment : undefined,
              highlightColor: String((annItem as unknown as { annotationColor?: string }).annotationColor ?? "") || undefined,
              itemKey: paper?.key,
              attachmentKey: att?.key,
              libraryID: annItem.libraryID,
              annotationKey: annItem.key,
              pageNumber,
              pageIndex,
              rects,
              paperTitle,
              authorYear,
            }),
          );
        }
      }
      const seenItemKeys = new Set<string>();
      for (const token of itemIdsOrKeys) {
        let zItem: Zotero.Item | null = null;
        if (/^\d+$/.test(token)) {
          const hit = Zotero.Items.get(Number.parseInt(token, 10));
          if (hit && !hit.deleted) zItem = hit;
        } else {
          zItem = await this.resolveItemAcrossLibraries(token);
        }
        if (!zItem || zItem.deleted) continue;
        const resolved =
          (zItem.isAttachment?.() || zItem.isNote?.()) && zItem.parentItem
            ? zItem.parentItem
            : zItem;
        if (!resolved || seenItemKeys.has(resolved.key)) continue;
        seenItemKeys.add(resolved.key);
        const pos = nextPos();
        const node = await this.hydratePaperNode(resolved, pos.x, pos.y);
        if (node) nodes.push(node);
      }

      for (const cToken of collectionKeys) {
        const col: Zotero.Collection | false | null = /^\d+$/.test(cToken)
          ? Zotero.Collections.get(Number.parseInt(cToken, 10))
          : Zotero.Collections.getByLibraryAndKey(Zotero.Libraries.userLibraryID, cToken);
        if (!col || typeof col !== "object" || col.deleted) continue;
        const hydrated = await this.hydrateItemsToNodes({
          collectionKey: col.key,
          dropX,
          dropY,
        });
        nodes.push(...hydrated.nodes);
      }
    }

    // 4. Inline Data URL images or dropped local image files
    for (const img of classified.inlineDataImages) {
      const pos = nextPos();
      nodes.push(
        createFigureNode({
          x: pos.x,
          y: pos.y,
          caption: img.name || "Dropped Figure",
          imageDataUrl: img.dataUrl,
        }),
      );
    }

    const io = getIoUtils();
    if (io) {
      for (const filePath of classified.localFilePaths.slice(0, 6)) {
        const mime = guessImageMimeFromPath(filePath);
        if (!mime) continue;
        try {
          if (!(await io.exists(filePath))) continue;
          const bytes = await io.read(filePath);
          if (bytes.byteLength === 0 || bytes.byteLength > 2_800_000) continue;
          const pos = nextPos();
          const name = filePath.split(/[\\/]/).pop() || "Image Crop";
          nodes.push(
            createFigureNode({
              x: pos.x,
              y: pos.y,
              caption: name,
              imageDataUrl: `data:${mime};base64,${encodeBase64(bytes)}`,
            }),
          );
        } catch {
          // Non-fatal
        }
      }
    }

    // 5. Plain text fallback -> Sticky Note / Quote card
    if (nodes.length === 0 && classified.plainText?.text) {
      const pos = nextPos();
      nodes.push(
        createNoteNode({
          x: pos.x,
          y: pos.y,
          markdown: classified.plainText.text.slice(0, 4_000),
        }),
      );
    }

    return { nodes };
  }

  // ── Live Zotero PDF Jump ───────────────────────────────────────────────────

  public async jumpToSource(
    mainWin: Window,
    target: {
      itemKey?: string;
      attachmentKey?: string;
      libraryID?: number;
      pageNumber?: number;
      pageIndex?: number;
      rects?: number[][];
      quoteText?: string;
    },
  ): Promise<void> {
    if (typeof Zotero === "undefined") return;
    try {
      let attachment: Zotero.Item | null = null;
      let paperItem: Zotero.Item | null = null;

      if (target.attachmentKey) {
        const found = await this.resolveItemAcrossLibraries(target.attachmentKey, target.libraryID);
        if (found && !found.deleted) {
          attachment = found;
          paperItem = found.parentItem ?? null;
        }
      }
      if (!attachment && target.itemKey) {
        paperItem = await this.resolveItemAcrossLibraries(target.itemKey, target.libraryID);
        if (paperItem && !paperItem.deleted) {
          attachment = findPrimaryPdfAttachment(paperItem);
        }
      }

      try {
        mainWin.focus();
      } catch {
        // Ignore window focus failures
      }

      if (attachment) {
        const pageNumber =
          typeof target.pageNumber === "number" && target.pageNumber >= 1
            ? target.pageNumber
            : typeof target.pageIndex === "number" && target.pageIndex >= 0
              ? target.pageIndex + 1
              : 1;

        if (target.quoteText || (target.rects && target.rects.length > 0)) {
          const validRects: Array<[number, number, number, number]> | undefined = target.rects
            ? target.rects
                .filter((r) => Array.isArray(r) && r.length >= 4)
                .map((r): [number, number, number, number] => [
                  r[0] ?? 0,
                  r[1] ?? 0,
                  r[2] ?? 0,
                  r[3] ?? 0,
                ])
            : undefined;
          const anchor: CitationAnchor = {
            id: `canvas-${attachment.key}-${pageNumber}`,
            itemKey: paperItem?.key ?? target.itemKey ?? attachment.key,
            libraryID: attachment.libraryID,
            attachmentKey: attachment.key,
            pageNumber,
            pageIndex: Math.max(0, pageNumber - 1),
            quoteSnippet: target.quoteText?.slice(0, 260) ?? "",
            rects: validRects && validRects.length > 0 ? validRects : undefined,
          };
          await jumpToCitationAndHighlight(mainWin, anchor);
          return;
        }

        await Zotero.Reader.open(attachment.id, { pageIndex: Math.max(0, pageNumber - 1) } as never);
        return;
      }

      // Fallback: select the item in Zotero's main library pane if it has no PDF attachment
      if (paperItem) {
        const zp = (
          mainWin as unknown as {
            ZoteroPane?: { selectItem?: (id: number) => Promise<void> | void };
          }
        ).ZoteroPane;
        await zp?.selectItem?.(paperItem.id);
      }
    } catch (err) {
      logger.error(err, "Research Canvas jumpToSource failed");
    }
  }

  // ── Privacy Guardrail & LLM Routing (`FR-31.3`) ────────────────────────────

  private resolveChatModelProfile(
    overrideProviderId?: string,
    overrideModel?: string,
    preferFast = false,
  ): { profile: ProviderProfile; apiKey: string } | null {
    const summaries = providerStore.listSummaries();
    const routing = providerStore.getTaskRouting();
    const modelsByProvider: Record<string, string[]> = {};
    for (const s of summaries) {
      const m = s.model?.trim();
      if (m) modelsByProvider[s.id] = [m];
    }

    let profile: ProviderProfile | null = null;
    if (overrideProviderId) {
      const base = providerStore.getProfile(overrideProviderId);
      if (base) {
        profile = overrideModel
          ? materializeProfileWithModel(base, overrideModel)
          : base;
      }
    }
    if (!profile) {
      const role = preferFast ? "fast" : "chat";
      const activeProviderId = providerStore.getActiveProviderId();
      let resolved = resolveProviderForTask(
        role,
        summaries,
        activeProviderId,
        routing,
        modelsByProvider,
      );
      if (!resolved.profile && role !== "chat") {
        resolved = resolveProviderForTask(
          "chat",
          summaries,
          activeProviderId,
          routing,
          modelsByProvider,
        );
      }
      if (resolved.profile) {
        const base = providerStore.getProfile(resolved.profile.id);
        if (base) {
          profile = materializeProfileWithModel(base, resolved.profile.model);
        }
      }
    }
    if (!profile) return null;

    const apiKey = credentialStore.getApiKey(profile.id) ?? "";
    const isLocal = isLocalEndpointUrl(profile.baseUrl);
    if (!apiKey && !isLocal && profile.apiKeyRequired !== false) {
      return null;
    }
    return { profile, apiKey };
  }

  private async evaluateCanvasPrivacy(
    nodes: ResearchCanvasNode[],
    profile: ProviderProfile,
  ): Promise<ResearchCanvasPrivacyBlock | null> {
    const config = getPrivacyGuardConfig();
    if (!isPrivacyGuardActive(config) || isLocalEndpointUrl(profile.baseUrl)) {
      return null;
    }

    // Collect every unique referenced Zotero item (including attachment-only quote/figure links)
    const keyMap = new Map<string, number | undefined>();
    for (const n of nodes) {
      if (n.deletedAt) continue;
      if (n.itemKey) {
        keyMap.set(n.itemKey, n.libraryID);
      } else if (n.attachmentKey) {
        keyMap.set(n.attachmentKey, n.libraryID);
      }
    }
    if (keyMap.size === 0) return null;

    const colLookup = listLibraryCollectionsWithHierarchyStrict();
    const requireCollectionCheck = config.protectedCollectionKeys.length > 0;
    const inspectable: PrivacyInspectableItem[] = [];
    for (const [itemKey, libId] of keyMap.entries()) {
      const zItem = await this.resolveItemAcrossLibraries(itemKey, libId);
      const baseSnap = inspectZoteroItemSnapshot(zItem, itemKey, requireCollectionCheck);
      inspectable.push(
        colLookup.failed && requireCollectionCheck
          ? {
              ...baseSnap,
              metadataAmbiguous: true,
              metadataError:
                colLookup.error || "Unable to verify protected Zotero collection hierarchy.",
            }
          : baseSnap,
      );
    }

    const decision = evaluatePrivacyGuardrail({
      config,
      providerBaseUrl: profile.baseUrl,
      items: inspectable,
      allCollections: colLookup.collections,
    });

    if (decision.allowed) return null;

    const localProviders = listConfiguredLocalChatProviders();
    return {
      providerName: profile.name,
      model: profile.model,
      matches: decision.matches,
      localOptions: localProviders.map((lp) => ({
        profileId: lp.id,
        providerName: lp.name,
        model: lp.model,
      })),
    };
  }

  // ── AI Spatial Actions: Auto-Cluster & Synthesize Selected Region ──────────

  public async runAutoCluster(input: {
    nodes: ResearchCanvasNode[];
    overrideProviderId?: string;
    overrideModel?: string;
    offlineOnly?: boolean;
    runtime: ProviderRuntime;
  }): Promise<{
    ok: boolean;
    clusters?: ResearchCanvasClusterPlan[];
    usedLlmLabels?: boolean;
    usedSemanticVectors?: boolean;
    privacyBlocked?: ResearchCanvasPrivacyBlock;
    error?: string;
  }> {
    const activeNodes = input.nodes.filter((n) => !n.deletedAt && n.kind !== "frame");
    if (activeNodes.length < 2) {
      return { ok: false, error: "Select or place at least 2 cards to auto-cluster." };
    }

    // Step 1: 100% local spatial clustering via Tier 1 Semantic Index vectors (or local TF-IDF fallback)
    const itemKeys = Array.from(
      new Set(activeNodes.map((n) => n.itemKey).filter((k): k is string => Boolean(k))),
    );
    const vecRes = await semanticIndexManager
      .getTier1VectorsByItemKeys(itemKeys)
      .catch(() => ({ vectors: new Map<string, number[]>(), hasIndex: false }));

    const { clusters: localClusters, usedSemanticVectors } = clusterCanvasPapersLocal(
      activeNodes,
      vecRes.vectors,
    );

    if (input.offlineOnly) {
      return {
        ok: true,
        clusters: localClusters,
        usedLlmLabels: false,
        usedSemanticVectors,
      };
    }

    const routed = this.resolveChatModelProfile(input.overrideProviderId, input.overrideModel, true);
    if (!routed) {
      // No LLM configured: gracefully succeed with deterministic offline clusters
      return {
        ok: true,
        clusters: localClusters,
        usedLlmLabels: false,
        usedSemanticVectors,
      };
    }

    // FR-31.3 fail-closed Privacy Guardrail check before sending cluster titles/briefs to cloud LLM
    const privacyBlocked = await this.evaluateCanvasPrivacy(activeNodes, routed.profile);
    if (privacyBlocked) {
      return {
        ok: false,
        clusters: localClusters,
        usedLlmLabels: false,
        usedSemanticVectors,
        privacyBlocked,
      };
    }

    try {
      const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
      const lang = resolveTargetResponseLanguage(persona);
      const { system, user } = buildCanvasClusterLlmPrompt(
        localClusters,
        activeNodes,
        lang.isAuto ? "auto" : (lang.promptLanguageName ?? "auto"),
      );
      const res = await streamChatCompletion({
        profile: routed.profile,
        apiKey: routed.apiKey,
        messages: [
          { role: "system", parts: [{ type: "text", text: system }] },
          { role: "user", parts: [{ type: "text", text: user }] },
        ],
        maxOutputTokens: 700,
        runtime: input.runtime,
        callbacks: {},
      });
      if (res.usage) {
        void usageLedgerManager.recordUsage({
          profile: routed.profile,
          usage: res.usage,
          kind: "chat",
        });
      }
      const labeled = parseCanvasClusterLlmLabels(res.text, localClusters);
      return {
        ok: true,
        clusters: labeled,
        usedLlmLabels: true,
        usedSemanticVectors,
      };
    } catch (err) {
      logger.debug(`Auto-cluster LLM labeling fell back to local titles: ${formatZoteroError(err)}`);
      return {
        ok: true,
        clusters: localClusters,
        usedLlmLabels: false,
        usedSemanticVectors,
      };
    }
  }

  public async runSynthesizeRegion(input: {
    nodes: ResearchCanvasNode[];
    edges: ResearchCanvasEdge[];
    mode: ResearchCanvasSynthesisMode;
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
  }): Promise<{
    ok: boolean;
    draftTitle?: string;
    draftMarkdown?: string;
    modelLabel?: string;
    privacyBlocked?: ResearchCanvasPrivacyBlock;
    error?: string;
  }> {
    const activeNodes = input.nodes.filter((n) => !n.deletedAt);
    if (activeNodes.length === 0) {
      return { ok: false, error: "Select at least one card to synthesize." };
    }

    const routed = this.resolveChatModelProfile(input.overrideProviderId, input.overrideModel, false);
    if (!routed) {
      return {
        ok: false,
        error: "No AI model with a valid API key or local endpoint is configured in Prism Settings.",
      };
    }

    // FR-31.3 fail-closed Privacy Guardrail check across every item in the lassoed region
    const privacyBlocked = await this.evaluateCanvasPrivacy(activeNodes, routed.profile);
    if (privacyBlocked) {
      return {
        ok: false,
        privacyBlocked,
      };
    }

    try {
      const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
      const lang = resolveTargetResponseLanguage(persona);
      const { system, user, defaultTitle } = buildCanvasSynthesisPrompt(
        activeNodes,
        input.edges,
        input.mode,
        lang.isAuto ? "auto" : (lang.promptLanguageName ?? "auto"),
      );

      const res = await streamChatCompletion({
        profile: routed.profile,
        apiKey: routed.apiKey,
        messages: [
          { role: "system", parts: [{ type: "text", text: system }] },
          { role: "user", parts: [{ type: "text", text: user }] },
        ],
        maxOutputTokens: 2_600,
        runtime: input.runtime,
        callbacks: {},
      });

      if (res.usage) {
        void usageLedgerManager.recordUsage({
          profile: routed.profile,
          usage: res.usage,
          kind: "chat",
        });
      }

      const draftMarkdown = res.text.trim();
      if (!draftMarkdown) {
        return { ok: false, error: "The model returned an empty synthesis." };
      }

      return {
        ok: true,
        draftTitle: defaultTitle,
        draftMarkdown,
        modelLabel: `${routed.profile.name} · ${routed.profile.model}`,
      };
    } catch (err) {
      logger.error(err, "Research Canvas region synthesis failed");
      return { ok: false, error: formatZoteroError(err) };
    }
  }

  // ── Export & Import (.canvas JSON Canvas 1.0, .svg, .md) ───────────────────

  public async exportCanvasFile(
    pickerWin: Window,
    board: ResearchCanvasBoard,
    format: ResearchCanvasExportFormat,
    darkMode = false,
  ): Promise<{ ok: boolean; cancelled?: boolean; message: string }> {
    const slug = sanitizeFilenameSlug(board.name);
    if (format === "json_canvas") {
      const doc = exportCanvasToJsonCanvas1(board);
      return promptSaveFileCrossVersion(pickerWin, {
        title: "Export Obsidian Canvas (.canvas)",
        filterLabel: "JSON Canvas 1.0 (*.canvas)",
        filterPattern: "*.canvas",
        defaultExtension: "canvas",
        defaultFileName: `${slug}.canvas`,
        data: JSON.stringify(doc, null, 2),
      });
    }
    if (format === "svg") {
      const svg = exportCanvasToSvg(board, { darkMode });
      return promptSaveFileCrossVersion(pickerWin, {
        title: "Export Research Canvas as SVG",
        filterLabel: "Scalable Vector Graphics (*.svg)",
        filterPattern: "*.svg",
        defaultExtension: "svg",
        defaultFileName: `${slug}.svg`,
        data: svg,
      });
    }
    const md = exportCanvasToMarkdownOutline(board);
    return promptSaveFileCrossVersion(pickerWin, {
      title: "Export Research Canvas Outline (.md)",
      filterLabel: "Markdown (*.md)",
      filterPattern: "*.md",
      defaultExtension: "md",
      defaultFileName: `${slug}.md`,
      data: md,
    });
  }

  public async importJsonCanvasFile(pickerWin: Window): Promise<{
    ok: boolean;
    cancelled?: boolean;
    board?: ResearchCanvasBoard;
    message: string;
  }> {
    const openRes = await promptOpenTextFileCrossVersion(pickerWin, {
      title: "Import JSON Canvas (.canvas)",
      filterLabel: "JSON Canvas (*.canvas; *.json)",
      filterPattern: "*.canvas; *.json",
    });
    if (!openRes.ok || !openRes.text) {
      const cancelled = /cancel/i.test(openRes.message);
      return { ok: false, cancelled, message: openRes.message };
    }

    try {
      const baseName =
        openRes.filePath
          ?.split(/[\\/]/)
          .pop()
          ?.replace(/\.(canvas|json)$/i, "") || "Imported Canvas";
      const board = importCanvasFromJsonCanvas1(openRes.text, baseName);

      // Re-hydrate live Zotero Prism Briefs & PDF keys for imported paper nodes when present locally
      for (const node of board.nodes) {
        if (node.kind === "paper" && node.itemKey) {
          const item = await this.resolveItemAcrossLibraries(node.itemKey, node.libraryID);
          if (item && !item.deleted) {
            const pdf = findPrimaryPdfAttachment(item);
            if (pdf && !node.attachmentKey) node.attachmentKey = pdf.key;
            if (!node.brief) {
              const brief = paperBriefManager.readCachedBriefSync(item);
              if (brief) node.brief = brief;
            }
          }
        }
      }

      return {
        ok: true,
        board,
        message: `Imported "${board.name}" (${board.nodes.length} cards, ${board.edges.length} edges).`,
      };
    } catch (err) {
      return { ok: false, message: formatZoteroError(err) };
    }
  }

  public destroy(): void {
    void this.flushSyncSave();
  }
}

export const researchCanvasManager = new ResearchCanvasManager();
