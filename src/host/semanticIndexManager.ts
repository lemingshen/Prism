/**
 * Local Semantic Vector Index Manager & Incremental Sync-Aware Indexer (Epic 6: FR-6.2, FR-6.3, FR-6.4).
 *
 * - Stores vectors exclusively inside `<Zotero.Profile.dir>/prism-cache/semantic-index.v1.json`
 *   (NEVER synced via WebDAV; rebuilt locally per device).
 * - Tier 1 (Fast, Default): titles, abstracts, child notes, and PDF annotations.
 * - Tier 2 (On-Demand / Opt-In): overlapping page-indexed full-text PDF chunks for selected
 *   collections or papers as they are opened.
 * - Incremental Sync-Aware Indexing: subscribes to `Zotero.Notifier` (`item` add/modify/delete)
 *   and updates changed items asynchronously in debounced background batches without freezing UI.
 */

import {
  buildCollectionPaths,
  getDescendantCollectionKeys,
  resolveCollectionReferences,
} from "../core/libraryMutations";
import { isLocalEndpointUrl, isPrivacyGuardActive } from "../core/privacyGuard";
import { generateEmbeddings, type FetchLike, type ProviderRuntime } from "../core/providers/client";
import {
  materializeProfileWithModel,
  resolveProviderForTask,
} from "../core/providers/routing";
import {
  buildTier1DocumentText,
  createEmptySemanticIndex,
  hashTextContent,
  normalizeVector,
  parseLocalSemanticIndex,
  type SemanticSearchOptions,
} from "../core/semanticIndex";
import { computeWorkerClient } from "./computeWorkerClient";
import type {
  LocalSemanticIndexData,
  ProviderProfile,
  SemanticChunk,
  SemanticIndexStatus,
  SemanticSearchHit,
} from "../core/types";
import { redactSecrets } from "../core/redact";
import { getPref, setPref } from "../utils/prefs";
import {
  PRISM_BRIEF_TAG,
  PRISM_CANVAS_STORE_TAG,
  PRISM_COLLECTION_MEMORY_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { logger } from "./logger";
import { extractPaperBundle, filterReferencesFromPages } from "./pdfTextIndex";
import {
  getPrivacyGuardConfig,
  isZoteroItemBlockedForCloudProvider,
  listLibraryCollectionsWithHierarchyStrict,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import { formatZoteroError, getLocalProfileDir } from "./zoteroDbHelpers";

const INDEX_FILENAME = "semantic-index.v1.json";
const EMBED_BATCH_SIZE = 12;
const NOTIFIER_DEBOUNCE_MS = 2_500;

interface GlobalIoUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  exists: (path: string) => Promise<boolean>;
  makeDirectory: (
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
  remove: (path: string, options?: { ignoreAbsent?: boolean }) => Promise<void>;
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

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isInternalItem(item: Zotero.Item): boolean {
  try {
    if (
      item.hasTag?.(PRISM_CHAT_STORE_TAG) ||
      item.hasTag?.(PRISM_CHAT_MEDIA_TAG) ||
      item.hasTag?.(PRISM_WORKSPACE_TAG) ||
      item.hasTag?.(PRISM_BRIEF_TAG) ||
      item.hasTag?.(PRISM_CANVAS_STORE_TAG) ||
      item.hasTag?.(PRISM_COLLECTION_MEMORY_TAG)
    ) {
      return true;
    }
    if (item.isNote?.()) {
      return String(item.getNote?.() ?? "").includes('data-prism-chat-store="1"');
    }
  } catch {
    // Non-fatal
  }
  return false;
}

function yieldToUi(ms = 16): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getNonStreamingZoteroFetch(): FetchLike {
  const zoteroHttp =
    typeof Zotero !== "undefined"
      ? (
          Zotero as unknown as {
            HTTP?: {
              request?: (
                method: string,
                url: string,
                options: Record<string, unknown>,
              ) => Promise<{ status: number; responseText?: string }>;
            };
          }
        ).HTTP
      : undefined;

  if (!zoteroHttp || typeof zoteroHttp.request !== "function") {
    return fetch;
  }

  const requestFn = zoteroHttp.request.bind(zoteroHttp);
  return async (url: string, init?: RequestInit): Promise<Response> => {
    // Allow local Ollama / LM Studio embeddings even when Zotero is in Work Offline mode
    if (isLocalEndpointUrl(url) && typeof fetch === "function") {
      try {
        return await fetch(url, init);
      } catch {
        // Fall through to Zotero.HTTP.request if native fetch cannot reach endpoint
      }
    }

    const method = (init?.method ?? "POST").toUpperCase();
    const headers: Record<string, string> = {};
    if (init?.headers) {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
        headers[k] = String(v);
      }
    }
    const body = typeof init?.body === "string" ? init.body : undefined;
    let cancelFn: (() => void) | null = null;
    const onAbort = () => {
      try {
        cancelFn?.();
      } catch {
        // Ignore
      }
    };
    if (init?.signal) {
      if (init.signal.aborted) throw new Error("Embedding request aborted");
      init.signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const xhr = await requestFn(method, url, {
        headers,
        body,
        timeout: 0,
        noCache: true,
        successCodes: false,
        cancellerReceiver: (fn: () => void) => {
          cancelFn = fn;
        },
      });
      const status = Number(xhr?.status ?? 0);
      const text = typeof xhr?.responseText === "string" ? xhr.responseText : "";
      if (status === 0) {
        throw new Error(`Could not reach embedding endpoint ${url}.`);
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

function getPaperMetadataSnapshot(paper: Zotero.Item): {
  itemKey: string;
  attachmentKey?: string;
  paperTitle: string;
  authorsSummary: string;
  year?: string;
  venue?: string;
  doi?: string;
  tags: string[];
  collectionKeys: string[];
  abstractText: string;
  notes: string[];
  annotations: Array<{ text?: string; comment?: string; pageNumber?: number }>;
} {
  const paperTitle = String(paper.getField?.("title") ?? "Untitled").trim();
  const authorsSummary = (paper.getCreators?.() ?? [])
    .map((c) => [c.firstName, c.lastName].filter(Boolean).join(" ").trim())
    .filter(Boolean)
    .join(", ");
  const year = String(paper.getField?.("date") ?? "").match(/\b(19|20)\d{2}\b/)?.[0];
  let venue: string | undefined;
  for (const field of ["publicationTitle", "proceedingsTitle", "conferenceName", "bookTitle"]) {
    try {
      const v = String(paper.getField?.(field) ?? "").trim();
      if (v) {
        venue = v;
        break;
      }
    } catch {
      // Skip unsupported field
    }
  }
  const doi = String(paper.getField?.("DOI") ?? "").trim() || undefined;
  const tags = (paper.getTags?.() ?? [])
    .map((t) => t.tag)
    .filter((t) => Boolean(t) && !t.startsWith("_ai_"));

  const collectionKeys: string[] = [];
  for (const colId of paper.getCollections?.() ?? []) {
    const col = Zotero.Collections.get(colId);
    if (col && !col.deleted) collectionKeys.push(col.key);
  }

  const abstractText = String(paper.getField?.("abstractNote") ?? "").trim();
  const notes: string[] = [];
  for (const nid of (paper.getNotes?.() ?? []).slice(0, 8)) {
    const note = Zotero.Items.get(nid);
    if (note && !note.deleted && !isInternalItem(note)) {
      const txt = stripHtml(String(note.getNote?.() ?? ""));
      if (txt) notes.push(txt);
    }
  }

  let attachmentKey: string | undefined;
  const annotations: Array<{ text?: string; comment?: string; pageNumber?: number }> = [];
  for (const aid of paper.getAttachments?.() ?? []) {
    const att = Zotero.Items.get(aid);
    if (!att || att.deleted || isInternalItem(att)) continue;
    const isPdf = att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf";
    if (isPdf && !attachmentKey) {
      attachmentKey = att.key;
    }
    if (isPdf) {
      for (const ann of (att.getAnnotations?.() ?? []).slice(0, 16)) {
        const pNum = Number.parseInt(String(ann.annotationPageLabel ?? ""), 10);
        annotations.push({
          text: String(ann.annotationText ?? "").trim(),
          comment: String(ann.annotationComment ?? "").trim(),
          pageNumber: Number.isFinite(pNum) && pNum > 0 ? pNum : undefined,
        });
      }
    }
  }

  return {
    itemKey: paper.key,
    attachmentKey,
    paperTitle,
    authorsSummary,
    year,
    venue,
    doi,
    tags,
    collectionKeys,
    abstractText,
    notes,
    annotations,
  };
}

function resolveRegularParentFromAnyItem(item: Zotero.Item | false | null | undefined): Zotero.Item | null {
  if (!item || item.deleted || isInternalItem(item)) return null;
  if (item.isRegularItem?.()) return item;
  const parent = item.parentItem;
  if (parent && !parent.deleted && !isInternalItem(parent)) {
    if (parent.isRegularItem?.()) return parent;
    const grand = parent.parentItem;
    if (grand && !grand.deleted && grand.isRegularItem?.() && !isInternalItem(grand)) {
      return grand;
    }
  }
  return null;
}

class SemanticIndexManager {
  private index: LocalSemanticIndexData | null = null;
  private loadPromise: Promise<LocalSemanticIndexData> | null = null;
  private isIndexing = false;
  private cancelRequested = false;
  private activeAbortController: AbortController | null = null;
  private progressCurrent = 0;
  private progressTotal = 0;
  private progressLabel = "";
  private lastError: string | undefined;
  private skippedProtectedCount = 0;

  private notifierId: string | null = null;
  private dirtyItemIds = new Set<number>();
  private deletedItemKeys = new Set<string>();
  private incrementalTimer: ReturnType<typeof setTimeout> | null = null;
  private isFlushingIncremental = false;
  private autoIndexTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingAutoItemKey: string | null = null;
  private readonly statusListeners = new Set<(status: SemanticIndexStatus) => void>();

  public subscribeStatus(listener: (status: SemanticIndexStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emitStatus(): void {
    const status = this.getStatusSync();
    for (const listener of this.statusListeners) {
      try {
        listener(status);
      } catch {
        // Ignore subscriber failure
      }
    }
  }

  private getProfileIndexPath(): string | null {
    const pathUtils = getPathUtils();
    if (!pathUtils) return null;
    // Strictly Zotero Profile directory (device-local, NEVER synced via WebDAV per FR-6.2)
    const profileDir = getLocalProfileDir();
    if (!profileDir) return null;
    return pathUtils.join(profileDir, "prism-cache", INDEX_FILENAME);
  }

  public clearError(): void {
    if (this.lastError) {
      this.lastError = undefined;
      this.emitStatus();
    }
  }

  public async ensureLoaded(): Promise<LocalSemanticIndexData> {
    if (this.index) return this.index;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      const io = getIoUtils();
      const indexPath = this.getProfileIndexPath();
      if (!io || !indexPath) {
        this.index = createEmptySemanticIndex();
        return this.index;
      }
      try {
        if (await io.exists(indexPath)) {
          const raw = await io.readUTF8(indexPath);
          this.index = parseLocalSemanticIndex(JSON.parse(raw));
        } else {
          this.index = createEmptySemanticIndex();
        }
      } catch (err) {
        logger.debug(`Resetting unreadable local Prism semantic index: ${String(err)}`);
        this.index = createEmptySemanticIndex();
      }
      return this.index;
    })();

    try {
      return await this.loadPromise;
    } finally {
      this.loadPromise = null;
    }
  }

  private async saveIndexToDisk(): Promise<void> {
    if (!this.index) return;
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const indexPath = this.getProfileIndexPath();
    if (!io || !pathUtils || !indexPath) return;
    try {
      const profileDir = getLocalProfileDir();
      if (profileDir) {
        await io.makeDirectory(pathUtils.join(profileDir, "prism-cache"), {
          ignoreExisting: true,
          createAncestors: true,
        });
      }
      this.index.updatedAt = Date.now();
      await io.writeUTF8(indexPath, JSON.stringify(this.index));
    } catch (err) {
      logger.error(err, "Failed saving local Prism semantic index");
    }
  }

  public getAutoIndexTier2OnOpen(): boolean {
    return Boolean(getPref<boolean>("autoIndexTier2OnOpen", false));
  }

  public setAutoIndexTier2OnOpen(enabled: boolean): void {
    setPref("autoIndexTier2OnOpen", Boolean(enabled));
    this.emitStatus();
  }

  private resolveEmbeddingProfile(): { profile: ProviderProfile; apiKey: string } | null {
    const summaries = providerStore.listSummaries();
    const routing = providerStore.getTaskRouting();
    const cachedModels = providerStore.getCachedModelsByProvider();
    const activeId = providerStore.getActiveProviderId();
    const resolved = resolveProviderForTask(
      "embedding",
      summaries,
      activeId,
      routing,
      cachedModels,
    );
    if (!resolved.profile) return null;
    const baseProfile = providerStore.getProfile(resolved.profile.id);
    if (!baseProfile) return null;
    const profile = materializeProfileWithModel(baseProfile, resolved.profile.model);
    const apiKey = providerStore.resolveApiKey(profile.id);
    if (profile.apiKeyRequired !== false && !apiKey) return null;
    return { profile, apiKey };
  }

  private resolveLibraryId(libraryIDOverride?: number | null): number {
    return typeof libraryIDOverride === "number" && Number.isFinite(libraryIDOverride) && libraryIDOverride > 0
      ? libraryIDOverride
      : Zotero.Libraries.userLibraryID;
  }

  private listCollections(libraryIDOverride?: number | null): Array<{ key: string; name: string }> {
    if (typeof Zotero === "undefined") return [];
    const out: Array<{ key: string; name: string }> = [];
    try {
      const libraryID = this.resolveLibraryId(libraryIDOverride);
      const rawCols = (Zotero.Collections.getByLibrary(libraryID, true) ?? [])
        .filter((c) => Boolean(c && !c.deleted))
        .map((c) => {
          const parentCol = c.parentID ? Zotero.Collections.get(c.parentID) : false;
          return {
            key: c.key,
            name: c.name,
            parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
          };
        });
      for (const c of buildCollectionPaths(rawCols)) {
        out.push({ key: c.key, name: c.path });
      }
      out.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      // Non-fatal
    }
    return out;
  }

  public getStatusSync(activePaper?: {
    key?: string | null;
    title?: string | null;
    libraryID?: number | null;
  }): SemanticIndexStatus {
    const resolved = this.resolveEmbeddingProfile();
    const data = this.index ?? createEmptySemanticIndex();
    const chunks = Object.values(data.chunks);
    const tier1Items = new Set(chunks.filter((c) => c.tier === "tier1").map((c) => c.itemKey));
    const tier2Items = new Set(chunks.filter((c) => c.tier === "tier2").map((c) => c.itemKey));

    let state: SemanticIndexStatus["state"];
    if (this.isIndexing) {
      state = "indexing";
    } else if (!resolved) {
      state = "unconfigured";
    } else if (this.lastError) {
      state = "error";
    } else if (chunks.length > 0) {
      state = "ready";
    } else {
      state = "idle";
    }

    return {
      state,
      embeddingModel: resolved?.profile.model ?? data.embeddingModel,
      embeddingProviderName: resolved?.profile.name ?? null,
      dimensions: data.dimensions,
      tier1ItemCount: tier1Items.size,
      tier2ItemCount: tier2Items.size,
      totalChunks: chunks.length,
      autoIndexTier2OnOpen: this.getAutoIndexTier2OnOpen(),
      collections: this.listCollections(activePaper?.libraryID),
      activePaperKey: activePaper?.key ?? null,
      activePaperTitle: activePaper?.title ?? null,
      progressCurrent: this.isIndexing ? this.progressCurrent : undefined,
      progressTotal: this.isIndexing ? this.progressTotal : undefined,
      progressLabel: this.isIndexing ? this.progressLabel : undefined,
      lastIndexedAt: chunks.length > 0 ? data.updatedAt : undefined,
      lastError: this.lastError,
      skippedProtectedCount: this.skippedProtectedCount > 0 ? this.skippedProtectedCount : undefined,
    };
  }

  public async getStatus(activePaper?: {
    key?: string | null;
    title?: string | null;
    libraryID?: number | null;
  }): Promise<SemanticIndexStatus> {
    await this.ensureLoaded();
    return this.getStatusSync(activePaper);
  }

  private async embedBatch(
    profile: ProviderProfile,
    apiKey: string,
    texts: string[],
    signal?: AbortSignal,
  ): Promise<{ vectors: number[][]; dimensions: number }> {
    const runtime: ProviderRuntime = {
      fetch: getNonStreamingZoteroFetch(),
      AbortController: typeof AbortController === "function" ? AbortController : undefined,
    };
    const res = await generateEmbeddings({
      profile,
      apiKey,
      inputs: texts,
      signal,
      fetchImpl: runtime.fetch,
      runtime,
    });
    const estimatedInputTokens = Math.max(
      1,
      Math.round(texts.reduce((sum, txt) => sum + txt.length, 0) / 4),
    );
    void usageLedgerManager.recordUsage({
      profile,
      inputTokens: estimatedInputTokens,
      outputTokens: 0,
      kind: "embedding",
    });
    return {
      vectors: res.vectors.map((v) => normalizeVector(v)),
      dimensions: res.dimensions,
    };
  }

  private ensureModelCompatibility(data: LocalSemanticIndexData, profile: ProviderProfile): void {
    const modelChanged =
      (data.embeddingModel && data.embeddingModel !== profile.model) ||
      (data.embeddingProfileId && data.embeddingProfileId !== profile.id);
    if (modelChanged) {
      data.chunks = {};
      data.tier2IndexedItemKeys = [];
      data.dimensions = 0;
    }
    data.embeddingProfileId = profile.id;
    data.embeddingModel = profile.model;
  }

  /**
   * Builds or incrementally updates Tier 1 embeddings (titles, abstracts, notes, annotations)
   * across the entire user library (`FR-6.2` Tier 1).
   */
  public async indexLibraryTier1(
    force = false,
    libraryIDOverride?: number | null,
  ): Promise<SemanticIndexStatus> {
    if (this.isIndexing) {
      return this.getStatusSync({ libraryID: libraryIDOverride });
    }
    const resolved = this.resolveEmbeddingProfile();
    if (!resolved) {
      this.lastError =
        "No embedding model configured. Assign an Ollama or BYOK embedding profile under Model Routing.";
      this.emitStatus();
      return this.getStatusSync({ libraryID: libraryIDOverride });
    }

    const data = await this.ensureLoaded();
    if (force) {
      data.chunks = {};
      data.tier2IndexedItemKeys = [];
      data.dimensions = 0;
    }
    this.ensureModelCompatibility(data, resolved.profile);

    this.isIndexing = true;
    this.cancelRequested = false;
    this.lastError = undefined;
    this.activeAbortController = typeof AbortController === "function" ? new AbortController() : null;

    try {
      const libraryID = this.resolveLibraryId(libraryIDOverride);
      const itemsApi = Zotero.Items as unknown as {
        getAll?: (
          libId: number,
          onlyTopLevel?: boolean,
          includeDeleted?: boolean,
          asIDs?: boolean,
        ) => Promise<Zotero.Item[]>;
      };
      const allTop =
        typeof itemsApi.getAll === "function"
          ? await itemsApi.getAll(libraryID, true, false, false)
          : [];
      const papers = allTop.filter(
        (it) => it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it),
      );

      // Prune chunks belonging to items no longer present in library
      const activeKeys = new Set(papers.map((p) => p.key));
      for (const [cid, chunk] of Object.entries(data.chunks)) {
        if (!activeKeys.has(chunk.itemKey)) {
          delete data.chunks[cid];
        }
      }
      data.tier2IndexedItemKeys = data.tier2IndexedItemKeys.filter((k) => activeKeys.has(k));

      const toEmbed: Array<{
        chunkId: string;
        meta: ReturnType<typeof getPaperMetadataSnapshot>;
        docText: string;
        contentHash: string;
      }> = [];

      const privacyConfig = getPrivacyGuardConfig();
      const enforceCloudPrivacy =
        isPrivacyGuardActive(privacyConfig) &&
        privacyConfig.blockCloudEmbeddings &&
        !isLocalEndpointUrl(resolved.profile.baseUrl);
      const hierarchy = enforceCloudPrivacy
        ? listLibraryCollectionsWithHierarchyStrict(libraryID)
        : undefined;
      this.skippedProtectedCount = 0;

      for (const paper of papers) {
        if (
          enforceCloudPrivacy &&
          isZoteroItemBlockedForCloudProvider(paper, resolved.profile.baseUrl, {
            config: privacyConfig,
            allCollections: hierarchy?.collections,
            hierarchyFailed: hierarchy?.failed,
            forEmbedding: true,
          })
        ) {
          this.skippedProtectedCount += 1;
          // Ensure protected items have no stale chunks from an earlier cloud embedding run
          for (const [cid, chunk] of Object.entries(data.chunks)) {
            if (chunk.itemKey === paper.key) {
              delete data.chunks[cid];
            }
          }
          data.tier2IndexedItemKeys = data.tier2IndexedItemKeys.filter((k) => k !== paper.key);
          continue;
        }
        const meta = getPaperMetadataSnapshot(paper);
        const docText = buildTier1DocumentText({
          title: meta.paperTitle,
          authorsSummary: meta.authorsSummary,
          year: meta.year,
          venue: meta.venue,
          tags: meta.tags,
          abstractText: meta.abstractText,
          notes: meta.notes,
          annotations: meta.annotations,
        });
        if (!docText.trim()) continue;
        const contentHash = hashTextContent(docText);
        const chunkId = `${meta.itemKey}:t1`;
        const existing = data.chunks[chunkId];
        if (!force && existing && existing.contentHash === contentHash && existing.vector.length > 0) {
          continue;
        }
        toEmbed.push({ chunkId, meta, docText, contentHash });
      }

      this.progressCurrent = 0;
      this.progressTotal = toEmbed.length;
      this.progressLabel =
        toEmbed.length > 0
          ? `Indexing ${toEmbed.length} paper${toEmbed.length === 1 ? "" : "s"} (Tier 1)…`
          : "All papers up to date";
      this.emitStatus();

      for (let i = 0; i < toEmbed.length; i += EMBED_BATCH_SIZE) {
        if (this.cancelRequested) break;
        const batch = toEmbed.slice(i, i + EMBED_BATCH_SIZE);
        const { vectors, dimensions } = await this.embedBatch(
          resolved.profile,
          resolved.apiKey,
          batch.map((b) => b.docText),
          this.activeAbortController?.signal,
        );
        if (dimensions > 0) data.dimensions = dimensions;

        const now = Date.now();
        batch.forEach((entry, idx) => {
          const vec = vectors[idx];
          if (!vec || vec.length === 0) return;
          data.chunks[entry.chunkId] = {
            id: entry.chunkId,
            itemKey: entry.meta.itemKey,
            attachmentKey: entry.meta.attachmentKey,
            tier: "tier1",
            paperTitle: entry.meta.paperTitle,
            authorsSummary: entry.meta.authorsSummary,
            year: entry.meta.year,
            venue: entry.meta.venue,
            doi: entry.meta.doi,
            tags: entry.meta.tags,
            collectionKeys: entry.meta.collectionKeys,
            text: entry.docText.slice(0, 1400),
            contentHash: entry.contentHash,
            vector: vec,
            updatedAt: now,
          };
        });

        this.progressCurrent = Math.min(toEmbed.length, i + batch.length);
        this.emitStatus();
        await yieldToUi(16);
      }

      await this.saveIndexToDisk();
    } catch (err) {
      if (!this.cancelRequested) {
        logger.error(err, "Tier 1 semantic indexing failed");
        this.lastError = redactSecrets(formatZoteroError(err));
      }
    } finally {
      this.isIndexing = false;
      this.activeAbortController = null;
      this.progressLabel = "";
      this.emitStatus();
    }

    return this.getStatusSync();
  }

  /**
   * Indexes full-text PDF chunks for a single paper (`FR-6.2` Tier 2 on-demand / on-open).
   */
  public async indexItemTier2(
    win: Window,
    itemKey: string,
    libraryIDOverride?: number | null,
  ): Promise<SemanticIndexStatus> {
    if (this.isIndexing) return this.getStatusSync({ libraryID: libraryIDOverride });
    const resolved = this.resolveEmbeddingProfile();
    if (!resolved) {
      this.lastError =
        "No embedding model configured. Assign an Ollama or BYOK embedding profile under Model Routing.";
      this.emitStatus();
      return this.getStatusSync({ libraryID: libraryIDOverride });
    }

    const data = await this.ensureLoaded();
    this.ensureModelCompatibility(data, resolved.profile);

    const libraryID = this.resolveLibraryId(libraryIDOverride);
    const paper = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
    const regular = resolveRegularParentFromAnyItem(paper);
    if (!regular) return this.getStatusSync({ libraryID });

    // FR-14.2 & NFR-8: Never transmit privacy-protected items to a cloud embedding API
    const privacyConfig = getPrivacyGuardConfig();
    if (
      isPrivacyGuardActive(privacyConfig) &&
      privacyConfig.blockCloudEmbeddings &&
      !isLocalEndpointUrl(resolved.profile.baseUrl)
    ) {
      const hierarchy = listLibraryCollectionsWithHierarchyStrict(libraryID);
      if (
        isZoteroItemBlockedForCloudProvider(regular, resolved.profile.baseUrl, {
          config: privacyConfig,
          allCollections: hierarchy.collections,
          hierarchyFailed: hierarchy.failed,
          forEmbedding: true,
        })
      ) {
        this.skippedProtectedCount = Math.max(1, this.skippedProtectedCount);
        this.emitStatus();
        return this.getStatusSync({ libraryID });
      }
    }

    this.isIndexing = true;
    this.cancelRequested = false;
    this.lastError = undefined;
    this.activeAbortController = typeof AbortController === "function" ? new AbortController() : null;

    try {
      await this.indexSinglePaperTier2Internal(win, regular, data, resolved.profile, resolved.apiKey);
      await this.saveIndexToDisk();
    } catch (err) {
      if (!this.cancelRequested) {
        logger.error(err, `Tier 2 semantic indexing failed for ${itemKey}`);
        this.lastError = redactSecrets(formatZoteroError(err));
      }
    } finally {
      this.isIndexing = false;
      this.activeAbortController = null;
      this.progressLabel = "";
      this.emitStatus();
    }

    return this.getStatusSync({ libraryID });
  }

  /**
   * Indexes full-text PDF chunks for every paper in a Zotero collection (`FR-6.2` Tier 2).
   */
  public async indexCollectionTier2(
    win: Window,
    collectionKey: string,
    libraryIDOverride?: number | null,
  ): Promise<SemanticIndexStatus> {
    if (this.isIndexing) return this.getStatusSync({ libraryID: libraryIDOverride });
    const resolved = this.resolveEmbeddingProfile();
    if (!resolved) {
      this.lastError =
        "No embedding model configured. Assign an Ollama or BYOK embedding profile under Model Routing.";
      this.emitStatus();
      return this.getStatusSync({ libraryID: libraryIDOverride });
    }

    const data = await this.ensureLoaded();
    this.ensureModelCompatibility(data, resolved.profile);

    const libraryID = this.resolveLibraryId(libraryIDOverride);
    const trimmedRef = collectionKey.trim();
    const allCols = (Zotero.Collections.getByLibrary(libraryID, true) ?? []).filter(
      (c) => Boolean(c && !c.deleted),
    );
    const rawColMeta = allCols.map((c) => {
      const parentCol = c.parentID ? Zotero.Collections.get(c.parentID) : false;
      return {
        key: c.key,
        name: c.name,
        parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
      };
    });
    let rawCol = Zotero.Collections.getByLibraryAndKey(libraryID, trimmedRef);
    if (!rawCol || typeof rawCol !== "object") {
      const resolved = resolveCollectionReferences([trimmedRef], rawColMeta, {
        createIfMissing: false,
      });
      const matchedKey = resolved.matched[0]?.key;
      if (matchedKey) {
        rawCol =
          Zotero.Collections.getByLibraryAndKey(libraryID, matchedKey) ||
          allCols.find((c) => c.key === matchedKey) ||
          false;
      }
    }
    if (!rawCol || typeof rawCol !== "object") {
      this.lastError = "Selected collection could not be found.";
      this.emitStatus();
      return this.getStatusSync({ libraryID });
    }

    const descendantKeys = getDescendantCollectionKeys(rawCol.key, rawColMeta);
    const colByKey = new Map(allCols.map((c) => [c.key, c]));
    const seenPaperIds = new Set<number>();
    const papers: Zotero.Item[] = [];
    for (const ck of descendantKeys) {
      const targetCol = colByKey.get(ck) ?? Zotero.Collections.getByLibraryAndKey(libraryID, ck);
      if (!targetCol || typeof targetCol !== "object") continue;
      for (const it of targetCol.getChildItems?.(false) ?? []) {
        if (!it || it.deleted || !it.isRegularItem?.() || isInternalItem(it)) continue;
        if (seenPaperIds.has(it.id)) continue;
        seenPaperIds.add(it.id);
        papers.push(it);
      }
    }

    const privacyConfig = getPrivacyGuardConfig();
    const enforceCloudPrivacy =
      isPrivacyGuardActive(privacyConfig) &&
      privacyConfig.blockCloudEmbeddings &&
      !isLocalEndpointUrl(resolved.profile.baseUrl);
    const hierarchy = enforceCloudPrivacy
      ? listLibraryCollectionsWithHierarchyStrict(libraryID)
      : undefined;

    const allowedPapers: Zotero.Item[] = [];
    let skippedHere = 0;
    for (const paper of papers) {
      if (
        enforceCloudPrivacy &&
        isZoteroItemBlockedForCloudProvider(paper, resolved.profile.baseUrl, {
          config: privacyConfig,
          allCollections: hierarchy?.collections,
          hierarchyFailed: hierarchy?.failed,
          forEmbedding: true,
        })
      ) {
        skippedHere += 1;
        continue;
      }
      allowedPapers.push(paper);
    }
    if (skippedHere > 0) {
      this.skippedProtectedCount = Math.max(this.skippedProtectedCount, skippedHere);
    }
    if (allowedPapers.length === 0) {
      this.emitStatus();
      return this.getStatusSync();
    }

    this.isIndexing = true;
    this.cancelRequested = false;
    this.lastError = undefined;
    this.activeAbortController = typeof AbortController === "function" ? new AbortController() : null;

    try {
      this.progressTotal = allowedPapers.length;
      this.progressCurrent = 0;
      for (let i = 0; i < allowedPapers.length; i += 1) {
        if (this.cancelRequested) break;
        const paper = allowedPapers[i]!;
        this.progressLabel = `Tier 2 PDF: ${String(paper.getField?.("title") ?? "").slice(0, 38)}…`;
        this.progressCurrent = i;
        this.emitStatus();

        await this.indexSinglePaperTier2Internal(
          win,
          paper,
          data,
          resolved.profile,
          resolved.apiKey,
          false,
        );
        this.progressCurrent = i + 1;
        this.emitStatus();
        await yieldToUi(20);
      }
      await this.saveIndexToDisk();
    } catch (err) {
      if (!this.cancelRequested) {
        logger.error(err, `Collection Tier 2 indexing failed for ${collectionKey}`);
        this.lastError = redactSecrets(formatZoteroError(err));
      }
    } finally {
      this.isIndexing = false;
      this.activeAbortController = null;
      this.progressLabel = "";
      this.emitStatus();
    }

    return this.getStatusSync();
  }

  private async indexSinglePaperTier2Internal(
    win: Window,
    paper: Zotero.Item,
    data: LocalSemanticIndexData,
    profile: ProviderProfile,
    apiKey: string,
    trackChunkProgress = true,
  ): Promise<void> {
    const meta = getPaperMetadataSnapshot(paper);
    const bundle = await extractPaperBundle(win, paper);
    const excludeRefs = Boolean(getPref<boolean>("excludeReferencesFromRag", true));
    const pagesForRag = excludeRefs
      ? filterReferencesFromPages(bundle.pages, { enabled: true }).pages
      : bundle.pages;
    const candidates = await computeWorkerClient.chunkPdfPages(pagesForRag);
    if (candidates.length === 0) return;

    // Remove stale Tier 2 chunks for this paper whose IDs won't survive
    const keepIds = new Set<string>();
    const pending: Array<{ chunkId: string; pageNumber: number; text: string; contentHash: string }> = [];

    for (const c of candidates) {
      const chunkId = `${meta.itemKey}:p${c.pageNumber}:c${c.chunkIndex}`;
      keepIds.add(chunkId);
      const existing = data.chunks[chunkId];
      if (existing && existing.contentHash === c.contentHash && existing.vector.length > 0) {
        continue;
      }
      pending.push({ chunkId, pageNumber: c.pageNumber, text: c.text, contentHash: c.contentHash });
    }

    for (const [cid, chunk] of Object.entries(data.chunks)) {
      if (chunk.itemKey === meta.itemKey && chunk.tier === "tier2" && !keepIds.has(cid)) {
        delete data.chunks[cid];
      }
    }

    if (trackChunkProgress) {
      this.progressCurrent = 0;
      this.progressTotal = pending.length;
      this.progressLabel = `Tier 2 PDF chunks (${meta.paperTitle.slice(0, 32)}…)`;
      this.emitStatus();
    }

    for (let i = 0; i < pending.length; i += EMBED_BATCH_SIZE) {
      if (this.cancelRequested) break;
      const batch = pending.slice(i, i + EMBED_BATCH_SIZE);
      const { vectors, dimensions } = await this.embedBatch(
        profile,
        apiKey,
        batch.map((b) => `${meta.paperTitle} (p. ${b.pageNumber})\n${b.text}`),
        this.activeAbortController?.signal,
      );
      if (dimensions > 0) data.dimensions = dimensions;

      const now = Date.now();
      batch.forEach((entry, idx) => {
        const vec = vectors[idx];
        if (!vec || vec.length === 0) return;
        const chunk: SemanticChunk = {
          id: entry.chunkId,
          itemKey: meta.itemKey,
          attachmentKey: bundle.attachmentKey ?? meta.attachmentKey,
          tier: "tier2",
          pageNumber: entry.pageNumber,
          paperTitle: meta.paperTitle,
          authorsSummary: meta.authorsSummary,
          year: meta.year,
          venue: meta.venue,
          doi: meta.doi,
          tags: meta.tags,
          collectionKeys: meta.collectionKeys,
          text: entry.text.slice(0, 1400),
          contentHash: entry.contentHash,
          vector: vec,
          updatedAt: now,
        };
        data.chunks[entry.chunkId] = chunk;
      });

      if (trackChunkProgress) {
        this.progressCurrent = Math.min(pending.length, i + batch.length);
        this.emitStatus();
      }
      await yieldToUi(16);
    }

    if (!data.tier2IndexedItemKeys.includes(meta.itemKey)) {
      data.tier2IndexedItemKeys.push(meta.itemKey);
    }
  }

  /**
   * Automatically queues on-open Tier 2 PDF indexing when the opt-in setting is active (`FR-6.2`).
   * Debounced so rapid paper/tab switching never launches redundant PDF extraction & embedding runs.
   */
  public notifyPaperOpened(
    win: Window,
    itemKey: string | null,
    libraryIDOverride?: number | null,
  ): void {
    if (this.autoIndexTimer !== null) {
      clearTimeout(this.autoIndexTimer);
      this.autoIndexTimer = null;
    }
    this.pendingAutoItemKey = itemKey;
    if (!itemKey || !this.getAutoIndexTier2OnOpen() || this.isIndexing) return;
    if (!this.resolveEmbeddingProfile()) return;

    this.autoIndexTimer = setTimeout(() => {
      this.autoIndexTimer = null;
      if (this.pendingAutoItemKey !== itemKey || this.isIndexing) return;
      void (async () => {
        const data = await this.ensureLoaded();
        if (this.pendingAutoItemKey !== itemKey || this.isIndexing) return;
        if (data.tier2IndexedItemKeys.includes(itemKey)) return;
        await this.indexItemTier2(win, itemKey, libraryIDOverride);
      })();
    }, 2500);
  }

  public cancelIndexing(): void {
    this.cancelRequested = true;
    try {
      this.activeAbortController?.abort();
    } catch {
      // Ignore abort errors
    }
  }

  public async clearIndex(): Promise<SemanticIndexStatus> {
    this.cancelIndexing();
    this.index = createEmptySemanticIndex();
    this.lastError = undefined;
    const io = getIoUtils();
    const indexPath = this.getProfileIndexPath();
    if (io && indexPath) {
      await io.remove(indexPath, { ignoreAbsent: true }).catch(() => {});
    }
    this.emitStatus();
    return this.getStatusSync();
  }

  /**
   * Executes hybrid dense-vector + lexical RRF search across Tier 1 & Tier 2 local chunks (`FR-6.2`, `FR-6.4`).
   * Automatically embeds the query if an embedding profile is configured and vectors exist; otherwise
   * degrades gracefully to lexical search with an actionable status hint.
   */
  public async hybridSearch(
    query: string,
    options?: SemanticSearchOptions,
  ): Promise<{
    hits: SemanticSearchHit[];
    mode: "hybrid-vector" | "lexical-only" | "empty-index";
    embeddingModel: string | null;
    indexedPapers: number;
    note?: string;
  }> {
    const data = await this.ensureLoaded();
    const chunkList = Object.values(data.chunks);
    const indexedPapers = new Set(chunkList.map((c) => c.itemKey)).size;

    if (chunkList.length === 0) {
      const resolved = this.resolveEmbeddingProfile();
      return {
        hits: [],
        mode: "empty-index",
        embeddingModel: resolved?.profile.model ?? null,
        indexedPapers: 0,
        note: resolved
          ? "Local semantic index has not been built yet. Open Prism Settings → Semantic Index to build Tier 1 (fast library index), or use `search_library_metadata` / `search_library_fulltext`."
          : "No embedding provider is configured yet. Configure an Ollama or BYOK embedding model in Prism Settings → Model Routing, or use `search_library_metadata` / `search_library_fulltext`.",
      };
    }

    const resolved = this.resolveEmbeddingProfile();
    let queryVector: number[] | null = null;
    let mode: "hybrid-vector" | "lexical-only" = "lexical-only";
    let note: string | undefined;

    if (
      resolved &&
      (!data.embeddingModel || data.embeddingModel === resolved.profile.model) &&
      data.dimensions > 0
    ) {
      try {
        const { vectors } = await this.embedBatch(resolved.profile, resolved.apiKey, [query]);
        if (vectors[0] && vectors[0].length === data.dimensions) {
          queryVector = vectors[0];
          mode = "hybrid-vector";
        }
      } catch (err) {
        logger.debug(`Query embedding failed, falling back to lexical index search: ${String(err)}`);
        note = "Embedding API unreachable; ranked local index lexically.";
      }
    }

    let effectiveOptions = options;
    if (
      options?.collectionKey?.trim() &&
      (!options.collectionKeys || options.collectionKeys.length === 0) &&
      typeof Zotero !== "undefined"
    ) {
      try {
        const libId = this.resolveLibraryId();
        const rawCols = (Zotero.Collections.getByLibrary(libId, true) ?? [])
          .filter((c) => Boolean(c && !c.deleted))
          .map((c) => {
            const parentCol = c.parentID ? Zotero.Collections.get(c.parentID) : false;
            return {
              key: c.key,
              name: c.name,
              parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
            };
          });
        const resolvedCol = resolveCollectionReferences([options.collectionKey.trim()], rawCols, {
          createIfMissing: false,
        });
        const matchedKey = resolvedCol.matched[0]?.key ?? options.collectionKey.trim();
        effectiveOptions = {
          ...options,
          collectionKey: matchedKey,
          collectionKeys: getDescendantCollectionKeys(matchedKey, rawCols),
        };
      } catch {
        // Keep original options on error
      }
    }

    const hits = await computeWorkerClient.searchSemanticIndex(
      data,
      query,
      queryVector,
      effectiveOptions,
    );
    return {
      hits,
      mode,
      embeddingModel: data.embeddingModel,
      indexedPapers,
      note,
    };
  }

  /**
   * Subscribes to `Zotero.Notifier` (`item` add/modify/delete) for incremental sync-aware
   * background re-indexing without blocking the UI (`FR-6.3`).
   */
  public startNotifier(): void {
    if (this.notifierId || typeof Zotero === "undefined" || !Zotero.Notifier?.registerObserver) {
      return;
    }
    try {
      this.notifierId = Zotero.Notifier.registerObserver(
        {
          notify: (event: string, type: string, ids: Array<number | string>, extraData?: Record<string, unknown>) => {
            if (type !== "item") return;
            if (event === "delete" || event === "trash") {
              for (const rawId of ids) {
                const extra = extraData?.[String(rawId)] as { old?: { key?: string } } | undefined;
                if (extra?.old?.key) {
                  this.deletedItemKeys.add(extra.old.key);
                } else {
                  const numId = Number(rawId);
                  if (Number.isFinite(numId)) this.dirtyItemIds.add(numId);
                }
              }
              this.scheduleIncrementalFlush();
              return;
            }
            if (event === "add" || event === "modify" || event === "refresh") {
              for (const rawId of ids) {
                const numId = Number(rawId);
                if (Number.isFinite(numId)) this.dirtyItemIds.add(numId);
              }
              this.scheduleIncrementalFlush();
            }
          },
        },
        ["item"],
        "prism-semantic-index-sync",
      );
      logger.debug("Registered Prism incremental semantic index Zotero.Notifier observer");
    } catch (err) {
      logger.error(err, "Failed registering semantic index notifier");
    }
  }

  private scheduleIncrementalFlush(): void {
    if (this.incrementalTimer !== null) {
      clearTimeout(this.incrementalTimer);
    }
    this.incrementalTimer = setTimeout(() => {
      this.incrementalTimer = null;
      void this.flushIncrementalQueue();
    }, NOTIFIER_DEBOUNCE_MS);
  }

  private async flushIncrementalQueue(): Promise<void> {
    if (this.isIndexing || this.isFlushingIncremental) return;
    if (this.dirtyItemIds.size === 0 && this.deletedItemKeys.size === 0) return;

    // Fast-exit before loading JSON from disk or querying credentials when no local index exists yet
    if (!this.index) {
      const io = getIoUtils();
      const indexPath = this.getProfileIndexPath();
      if (!io || !indexPath || !(await io.exists(indexPath))) {
        this.dirtyItemIds.clear();
        this.deletedItemKeys.clear();
        return;
      }
    }

    this.isFlushingIncremental = true;
    try {
      const resolved = this.resolveEmbeddingProfile();
      if (!resolved && this.deletedItemKeys.size === 0) {
        this.dirtyItemIds.clear();
        return;
      }
      const data = await this.ensureLoaded();
      let mutated = false;

      // 1. Remove explicitly deleted keys even if no embedding model is active
      if (this.deletedItemKeys.size > 0) {
        const toRemoveSet = new Set(this.deletedItemKeys);
        this.deletedItemKeys.clear();
        for (const [cid, chunk] of Object.entries(data.chunks)) {
          if (toRemoveSet.has(chunk.itemKey)) {
            delete data.chunks[cid];
            mutated = true;
          }
        }
        const beforeLen = data.tier2IndexedItemKeys.length;
        data.tier2IndexedItemKeys = data.tier2IndexedItemKeys.filter((k) => !toRemoveSet.has(k));
        if (data.tier2IndexedItemKeys.length !== beforeLen) mutated = true;
      }

      const pendingIds = Array.from(this.dirtyItemIds);
      this.dirtyItemIds.clear();

      // Only run incremental background embedding if the user has already initialized the index
      // and has a compatible embedding profile configured
      if (
        resolved &&
        pendingIds.length > 0 &&
        Object.keys(data.chunks).length > 0 &&
        (!data.embeddingModel || data.embeddingModel === resolved.profile.model)
      ) {
        const affectedPapers = new Map<string, Zotero.Item>();
        let inspected = 0;
        for (const id of pendingIds) {
          const raw = Zotero.Items.get(id);
          if (!raw || raw.deleted) continue;
          if (isInternalItem(raw)) continue;
          const parent = resolveRegularParentFromAnyItem(raw);
          if (parent) affectedPapers.set(parent.key, parent);
          inspected += 1;
          if (inspected % 40 === 0) {
            await yieldToUi(0);
          }
        }

        const toEmbed: Array<{
          chunkId: string;
          meta: ReturnType<typeof getPaperMetadataSnapshot>;
          docText: string;
          contentHash: string;
        }> = [];

        const privacyConfig = getPrivacyGuardConfig();
        const enforceCloudPrivacy =
          isPrivacyGuardActive(privacyConfig) &&
          privacyConfig.blockCloudEmbeddings &&
          !isLocalEndpointUrl(resolved.profile.baseUrl);
        const hierarchyByLibrary = new Map<
          number,
          ReturnType<typeof listLibraryCollectionsWithHierarchyStrict>
        >();
        const protectedToRemove = new Set<string>();

        let processedPapers = 0;
        for (const paper of affectedPapers.values()) {
          const paperLibraryId =
            typeof paper.libraryID === "number" && paper.libraryID > 0
              ? paper.libraryID
              : Zotero.Libraries.userLibraryID;
          let hierarchy = hierarchyByLibrary.get(paperLibraryId);
          if (enforceCloudPrivacy && !hierarchy) {
            hierarchy = listLibraryCollectionsWithHierarchyStrict(paperLibraryId);
            hierarchyByLibrary.set(paperLibraryId, hierarchy);
          }
          if (
            enforceCloudPrivacy &&
            isZoteroItemBlockedForCloudProvider(paper, resolved.profile.baseUrl, {
              config: privacyConfig,
              allCollections: hierarchy?.collections,
              hierarchyFailed: hierarchy?.failed,
              forEmbedding: true,
            })
          ) {
            protectedToRemove.add(paper.key);
            this.skippedProtectedCount = Math.max(1, this.skippedProtectedCount);
            continue;
          }
          const meta = getPaperMetadataSnapshot(paper);
          const docText = buildTier1DocumentText({
            title: meta.paperTitle,
            authorsSummary: meta.authorsSummary,
            year: meta.year,
            venue: meta.venue,
            tags: meta.tags,
            abstractText: meta.abstractText,
            notes: meta.notes,
            annotations: meta.annotations,
          });
          if (!docText.trim()) continue;
          const contentHash = hashTextContent(docText);
          const chunkId = `${meta.itemKey}:t1`;
          if (data.chunks[chunkId]?.contentHash === contentHash) continue;
          toEmbed.push({ chunkId, meta, docText, contentHash });
          processedPapers += 1;
          if (processedPapers % 20 === 0) {
            await yieldToUi(0);
          }
        }

        if (protectedToRemove.size > 0) {
          for (const [cid, chunk] of Object.entries(data.chunks)) {
            if (protectedToRemove.has(chunk.itemKey)) {
              delete data.chunks[cid];
              mutated = true;
            }
          }
          const beforeT2 = data.tier2IndexedItemKeys.length;
          data.tier2IndexedItemKeys = data.tier2IndexedItemKeys.filter(
            (k) => !protectedToRemove.has(k),
          );
          if (data.tier2IndexedItemKeys.length !== beforeT2) mutated = true;
        }

        if (toEmbed.length > 0) {
          try {
            for (let i = 0; i < toEmbed.length; i += EMBED_BATCH_SIZE) {
              const batch = toEmbed.slice(i, i + EMBED_BATCH_SIZE);
              const { vectors, dimensions } = await this.embedBatch(
                resolved.profile,
                resolved.apiKey,
                batch.map((b) => b.docText),
              );
              if (dimensions > 0) data.dimensions = dimensions;
              const now = Date.now();
              batch.forEach((entry, idx) => {
                const vec = vectors[idx];
                if (!vec || vec.length === 0) return;
                data.chunks[entry.chunkId] = {
                  id: entry.chunkId,
                  itemKey: entry.meta.itemKey,
                  attachmentKey: entry.meta.attachmentKey,
                  tier: "tier1",
                  paperTitle: entry.meta.paperTitle,
                  authorsSummary: entry.meta.authorsSummary,
                  year: entry.meta.year,
                  venue: entry.meta.venue,
                  doi: entry.meta.doi,
                  tags: entry.meta.tags,
                  collectionKeys: entry.meta.collectionKeys,
                  text: entry.docText.slice(0, 1400),
                  contentHash: entry.contentHash,
                  vector: vec,
                  updatedAt: now,
                };
                mutated = true;
              });
              await yieldToUi(16);
            }
            logger.debug(`Incremental semantic index updated ${toEmbed.length} changed paper(s)`);
          } catch (err) {
            logger.debug(`Incremental background embedding skipped: ${String(err)}`);
          }
        }
      }

      if (mutated) {
        await this.saveIndexToDisk();
        this.emitStatus();
      }
    } finally {
      this.isFlushingIncremental = false;
      if (this.dirtyItemIds.size > 0 || this.deletedItemKeys.size > 0) {
        this.scheduleIncrementalFlush();
      }
    }
  }

  /**
   * Returns stored Tier 1 embedding vectors for a subset of Zotero item keys (read-only),
   * enabling Epic 29 Field Pulse to compute watched-collection semantic centroids locally.
   */
  public async getTier1VectorsByItemKeys(itemKeys: string[]): Promise<{
    vectors: Map<string, number[]>;
    dimensions: number;
    embeddingModel: string | null;
    hasIndex: boolean;
  }> {
    const data = await this.ensureLoaded();
    const wanted = new Set(itemKeys);
    const vectors = new Map<string, number[]>();
    let totalTier1 = 0;
    for (const chunk of Object.values(data.chunks)) {
      if (chunk.tier !== "tier1") continue;
      totalTier1 += 1;
      if (wanted.has(chunk.itemKey) && Array.isArray(chunk.vector) && chunk.vector.length > 0) {
        vectors.set(chunk.itemKey, chunk.vector);
      }
    }
    return {
      vectors,
      dimensions: data.dimensions,
      embeddingModel: data.embeddingModel,
      hasIndex: totalTier1 > 0 && data.dimensions > 0,
    };
  }

  /**
   * Embeds public candidate paper texts (titles + abstracts) using the currently configured
   * embedding profile when it matches the local Tier 1 index model & dimensions.
   * Gracefully returns `null` if no compatible embedding profile is configured or reachable.
   */
  public async embedTextsForLocalRerank(
    texts: string[],
    signal?: AbortSignal,
  ): Promise<{ vectors: number[][]; embeddingModel: string } | null> {
    if (texts.length === 0) return null;
    const data = await this.ensureLoaded();
    if (data.dimensions <= 0 || Object.keys(data.chunks).length === 0) {
      return null;
    }
    const resolved = this.resolveEmbeddingProfile();
    if (!resolved) return null;
    if (data.embeddingModel && data.embeddingModel !== resolved.profile.model) {
      return null;
    }

    try {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
        if (signal?.aborted) return null;
        const batch = texts.slice(i, i + EMBED_BATCH_SIZE);
        const { vectors } = await this.embedBatch(resolved.profile, resolved.apiKey, batch, signal);
        for (const v of vectors) {
          out.push(v && v.length === data.dimensions ? v : []);
        }
        await yieldToUi(10);
      }
      return {
        vectors: out,
        embeddingModel: resolved.profile.model,
      };
    } catch (err) {
      logger.debug(`Field Pulse candidate embedding skipped (falling back to BM25): ${String(err)}`);
      return null;
    }
  }

  public destroy(): void {
    this.cancelIndexing();
    if (this.autoIndexTimer !== null) {
      clearTimeout(this.autoIndexTimer);
      this.autoIndexTimer = null;
    }
    this.pendingAutoItemKey = null;
    if (this.incrementalTimer !== null) {
      clearTimeout(this.incrementalTimer);
      this.incrementalTimer = null;
    }
    this.dirtyItemIds.clear();
    this.deletedItemKeys.clear();
    if (this.notifierId) {
      try {
        Zotero.Notifier.unregisterObserver(this.notifierId);
      } catch {
        // Ignore teardown errors
      }
      this.notifierId = null;
    }
    this.statusListeners.clear();
  }
}

export const semanticIndexManager = new SemanticIndexManager();
