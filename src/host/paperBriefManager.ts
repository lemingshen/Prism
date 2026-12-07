/**
 * Host Manager for Persistent "Prism Brief" Cards (Epic 16: FR-16.1–FR-16.3).
 *
 * - Generates structured `PrismPaperBrief` cards via the user's `fast` routed model, honoring
 *   `responseLanguage` and enforcing fail-closed `PrivacyGuard` BEFORE any paper content leaves
 *   the device (protected items never auto-generate via cloud models and offer local-model options).
 * - Persists briefs persistently across restarts and synced devices via a lightweight Zotero Data
 *   Sync child note tagged `_ai_prism_brief` (zero WebDAV/File Sync quota, works in personal &
 *   Group Libraries) mirrored to a fast in-memory + `<profileDir>/prism-cache/briefs/` cache.
 * - Detects PDF/abstract changes cleanly via device-independent `sourceHash` so synced devices
 *   never falsely show stale warnings while actual PDF updates surface a one-click refresh pill.
 */

import {
  buildPaperBriefPrompts,
  computeBriefSourceHash,
  decodeBriefFromNoteHtml,
  encodeBriefToNoteHtml,
  isBriefStale,
  parsePaperBriefRecord,
  parsePaperBriefResponse,
  pickNewestPaperBrief,
  PRISM_BRIEF_TAG,
} from "../core/paperBrief";
import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { evaluatePrivacyGuardrail, isLocalEndpointUrl } from "../core/privacyGuard";
import {
  lookupModelContextWindow,
  resolveApiStyle,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import {
  collectActiveModelsForRouting,
  materializeProfileWithModel,
  resolveProviderForTask,
} from "../core/providers/routing";
import { redactSecrets } from "../core/redact";
import type { PrismPaperBrief, PrivacyMatchDetail, ProviderProfile } from "../core/types";
import { getPref } from "../utils/prefs";
import {
  PRISM_CANVAS_STORE_TAG,
  PRISM_COLLECTION_MEMORY_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { logger } from "./logger";
import { readCachedOcrForAttachment, statPdfAttachmentFile } from "./pdfOcrCache";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import {
  getPrivacyGuardConfig,
  inspectZoteroItemSnapshot,
  listLibraryCollectionsWithHierarchyStrict,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import {
  eraseZoteroItemsPermanently,
  formatZoteroError,
  getLocalProfileDir,
  runTransactionWithTagRetry,
} from "./zoteroDbHelpers";

const MAX_BRIEF_EXCERPT_CHARS = 12_000;
const MAX_MEM_CACHE_ENTRIES = 128;
const SELF_WRITE_TTL_MS = 4_000;

interface LocalIoUtilsLike {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  exists: (path: string) => Promise<boolean>;
  makeDirectory: (
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
}

interface LocalPathUtilsLike {
  join: (...parts: string[]) => string;
}

function getIoUtils(): LocalIoUtilsLike | null {
  const io = (globalThis as unknown as { IOUtils?: LocalIoUtilsLike }).IOUtils;
  return io && typeof io.readUTF8 === "function" && typeof io.writeUTF8 === "function" ? io : null;
}

function getPathUtils(): LocalPathUtilsLike | null {
  const pu = (globalThis as unknown as { PathUtils?: LocalPathUtilsLike }).PathUtils;
  return pu && typeof pu.join === "function" ? pu : null;
}

export interface PaperBriefLocalModelOption {
  profileId: string;
  providerName: string;
  model: string;
}

export interface PaperBriefPrivacyBlock {
  providerName: string;
  model: string;
  matches: PrivacyMatchDetail[];
  localOptions: PaperBriefLocalModelOption[];
}

export interface PaperBriefLookupResult {
  brief: PrismPaperBrief | null;
  sourceHash: string;
  isStale: boolean;
}

export interface PaperBriefGenerateResult {
  ok: boolean;
  brief?: PrismPaperBrief;
  sourceHash?: string;
  error?: string;
  aborted?: boolean;
  skippedAutoDueToPrivacy?: boolean;
  privacyBlocked?: PaperBriefPrivacyBlock;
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

function findPrimaryPdfAttachment(paper: Zotero.Item): Zotero.Item | null {
  try {
    for (const id of paper.getAttachments?.() ?? []) {
      const att = Zotero.Items.get(id);
      if (!att || att.deleted || isInternalPrismItem(att)) continue;
      const mime = String(att.attachmentContentType ?? "").toLowerCase();
      if (att.isPDFAttachment?.() || mime === "application/pdf") {
        return att;
      }
    }
  } catch {
    // Ignore attachment lookup errors
  }
  return null;
}

function buildSmartPaperExcerpt(pages: ReadonlyArray<{ pageNumber: number; text: string }>): string {
  if (pages.length === 0) return "";
  const sorted = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const full = sorted
    .map((p) => `[Page ${p.pageNumber}]\n${p.text.trim()}`)
    .filter((s) => s.length > 10)
    .join("\n\n");
  if (full.length <= MAX_BRIEF_EXCERPT_CHARS) {
    return full;
  }

  // Sample opening pages (Abstract/Intro/Method ~65%) + closing pages (Results/Limitations/Conclusion ~35%)
  const headBudget = Math.floor(MAX_BRIEF_EXCERPT_CHARS * 0.65);
  const tailBudget = MAX_BRIEF_EXCERPT_CHARS - headBudget - 40;
  const head = full.slice(0, headBudget).trimEnd();
  const tail = full.slice(-tailBudget).trimStart();
  return `${head}\n\n[… middle pages omitted for brevity …]\n\n${tail}`;
}

class PaperBriefManager {
  private readonly memCache = new Map<string, PrismPaperBrief | null>();
  private readonly inFlightControllers = new Map<string, AbortController>();
  private readonly inFlightPromises = new Map<string, Promise<PaperBriefGenerateResult>>();
  private readonly recentSelfWrittenNoteIds = new Map<number, number>();
  private readonly autoAttemptedKeys = new Set<string>();
  private activeAutoGenCount = 0;
  private notifierId: string | null = null;
  private syncListeners = new Set<(parentItemKey: string, libraryID: number) => void>();

  public isAutoGenBusy(): boolean {
    return this.activeAutoGenCount > 0;
  }

  public isItemPaneBriefEnabled(): boolean {
    return Boolean(getPref<boolean>("enableItemPaneBrief", true));
  }

  public isAutoGenerateBriefEnabled(): boolean {
    return Boolean(getPref<boolean>("autoGenerateBriefOnSelect", false));
  }

  public isGenerating(itemKey: string): boolean {
    return this.inFlightPromises.has(itemKey);
  }

  public hasAutoAttempted(itemKey: string): boolean {
    return this.autoAttemptedKeys.has(itemKey);
  }

  public markAutoAttempted(itemKey: string): void {
    this.autoAttemptedKeys.add(itemKey);
    if (this.autoAttemptedKeys.size > 400) {
      const first = this.autoAttemptedKeys.values().next().value;
      if (first) this.autoAttemptedKeys.delete(first);
    }
  }

  public clearAutoAttempted(itemKey?: string): void {
    if (itemKey) {
      this.autoAttemptedKeys.delete(itemKey);
    } else {
      this.autoAttemptedKeys.clear();
    }
  }

  public cancelGeneration(itemKey: string): void {
    const ctrl = this.inFlightControllers.get(itemKey);
    if (!ctrl) return;
    try {
      ctrl.abort();
    } catch {
      // Ignore abort errors
    }
    this.inFlightControllers.delete(itemKey);
    this.inFlightPromises.delete(itemKey);
  }

  public subscribeSyncUpdates(
    listener: (parentItemKey: string, libraryID: number) => void,
  ): () => void {
    this.syncListeners.add(listener);
    this.ensureSyncNotifier();
    return () => {
      this.syncListeners.delete(listener);
    };
  }

  private ensureSyncNotifier(): void {
    if (this.notifierId || typeof Zotero === "undefined" || !Zotero.Notifier?.registerObserver) {
      return;
    }
    try {
      this.notifierId = Zotero.Notifier.registerObserver(
        {
          notify: (event: string, type: string, ids: Array<number | string>) => {
            if (type !== "item" || (event !== "add" && event !== "modify" && event !== "trash")) {
              return;
            }
            const now = Date.now();
            if (this.recentSelfWrittenNoteIds.size > 32) {
              for (const [k, exp] of this.recentSelfWrittenNoteIds) {
                if (exp <= now) this.recentSelfWrittenNoteIds.delete(k);
              }
            }
            for (const rawId of ids) {
              const id = Number(rawId);
              if (!Number.isInteger(id) || id <= 0) continue;
              const suppressUntil = this.recentSelfWrittenNoteIds.get(id);
              if (suppressUntil && suppressUntil > now) {
                continue;
              }
              const note = Zotero.Items.get(id);
              if (!note || !note.isNote?.()) continue;
              // Check lightweight tag first; avoid synchronous note.getNote() HTML scans on ordinary notes during bulk sync
              const isBriefNote =
                typeof note.hasTag === "function"
                  ? Boolean(note.hasTag(PRISM_BRIEF_TAG))
                  : String(note.getNote?.() ?? "").includes('data-prism-brief="1"');
              if (!isBriefNote) continue;

              const parent = note.parentItem;
              const parentKey = parent?.key?.trim();
              if (!parentKey) continue;
              this.memCache.delete(parentKey);
              for (const fn of this.syncListeners) {
                try {
                  fn(parentKey, parent?.libraryID ?? note.libraryID);
                } catch {
                  // Ignore listener errors
                }
              }
            }
          },
        },
        ["item"],
        "prism-paper-brief",
        50,
      );
    } catch (err) {
      logger.debug(`PaperBrief sync notifier skipped: ${formatZoteroError(err)}`);
    }
  }

  public destroy(): void {
    for (const ctrl of this.inFlightControllers.values()) {
      try {
        ctrl.abort();
      } catch {
        // Ignore teardown abort errors
      }
    }
    this.inFlightControllers.clear();
    this.inFlightPromises.clear();
    this.memCache.clear();
    this.recentSelfWrittenNoteIds.clear();
    this.autoAttemptedKeys.clear();
    this.syncListeners.clear();

    if (this.notifierId && typeof Zotero !== "undefined" && Zotero.Notifier?.unregisterObserver) {
      try {
        Zotero.Notifier.unregisterObserver(this.notifierId);
      } catch {
        // Ignore notifier teardown errors
      }
    }
    this.notifierId = null;
  }

  /**
   * Resolves an Item Pane selection to its regular paper item (returns `null` for standalone
   * notes, annotations, or Prism internal storage items).
   */
  public resolveTargetPaperItem(rawItem: Zotero.Item | null | undefined): Zotero.Item | null {
    if (!rawItem || rawItem.deleted || isInternalPrismItem(rawItem)) {
      return null;
    }
    if (rawItem.isRegularItem?.()) {
      return rawItem;
    }
    if (rawItem.isAttachment?.()) {
      const parent = rawItem.parentItem;
      if (parent && !parent.deleted && parent.isRegularItem?.() && !isInternalPrismItem(parent)) {
        return parent;
      }
    }
    return null;
  }

  private getLocalCachePath(itemKey: string): string | null {
    const profileDir = getLocalProfileDir();
    const pu = getPathUtils();
    if (!profileDir || !pu) return null;
    const safeKey = itemKey.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80) || "unknown";
    return pu.join(profileDir, "prism-cache", "briefs", `${safeKey}.json`);
  }

  private setMemCache(itemKey: string, brief: PrismPaperBrief | null): void {
    if (this.memCache.size >= MAX_MEM_CACHE_ENTRIES && !this.memCache.has(itemKey)) {
      const oldest = this.memCache.keys().next().value;
      if (oldest) this.memCache.delete(oldest);
    }
    this.memCache.set(itemKey, brief);
  }

  private async readLocalDiskCache(itemKey: string): Promise<PrismPaperBrief | null> {
    const io = getIoUtils();
    const cachePath = this.getLocalCachePath(itemKey);
    if (!io || !cachePath) return null;
    try {
      if (!(await io.exists(cachePath))) return null;
      const raw = await io.readUTF8(cachePath);
      return parsePaperBriefRecord(JSON.parse(raw) as unknown, itemKey);
    } catch {
      return null;
    }
  }

  private async writeLocalDiskCache(brief: PrismPaperBrief): Promise<void> {
    const io = getIoUtils();
    const cachePath = this.getLocalCachePath(brief.itemKey);
    const profileDir = getLocalProfileDir();
    const pu = getPathUtils();
    if (!io || !cachePath || !profileDir || !pu) return;
    try {
      const dir = pu.join(profileDir, "prism-cache", "briefs");
      await io.makeDirectory(dir, { ignoreExisting: true, createAncestors: true });
      await io.writeUTF8(cachePath, JSON.stringify(brief));
    } catch (err) {
      logger.debug(`Failed writing local brief cache for ${brief.itemKey}: ${formatZoteroError(err)}`);
    }
  }

  private findBriefChildNotes(paper: Zotero.Item): Zotero.Item[] {
    const out: Zotero.Item[] = [];
    try {
      for (const noteId of paper.getNotes?.(false) ?? []) {
        const note = Zotero.Items.get(noteId);
        if (!note || note.deleted) continue;
        // Prism always tags brief notes with `_ai_prism_brief`; avoid reading full HTML of unrelated/chat notes
        const hasTag = typeof note.hasTag === "function";
        if (hasTag) {
          if (note.hasTag(PRISM_BRIEF_TAG)) {
            out.push(note);
          }
          continue;
        }
        if (String(note.getNote?.() ?? "").includes('data-prism-brief="1"')) {
          out.push(note);
        }
      }
    } catch {
      // Ignore note lookup errors
    }
    return out;
  }

  /**
   * Computes a device-independent fingerprint (`sourceHash`) representing the paper's current
   * PDF attachment + abstract metadata state.
   */
  public async computeCurrentSourceHash(paper: Zotero.Item): Promise<string> {
    const title = String(paper.getField?.("title") ?? "").trim();
    const abstractNote = String(paper.getField?.("abstractNote") ?? "").trim();
    const pdfAtt = findPrimaryPdfAttachment(paper);

    let attachmentHash = "";
    let fileSize = 0;
    let ocrUpdatedAt = 0;

    if (pdfAtt) {
      const rawHash = (pdfAtt as unknown as { attachmentHash?: string }).attachmentHash;
      if (typeof rawHash === "string" && rawHash.trim()) {
        attachmentHash = rawHash.trim();
      }
      let fp: Awaited<ReturnType<typeof statPdfAttachmentFile>> | undefined;
      if (!attachmentHash) {
        fp = await statPdfAttachmentFile(pdfAtt);
        if (fp?.fileSize) {
          fileSize = fp.fileSize;
        }
      }
      const ocrRec = await readCachedOcrForAttachment(pdfAtt, { fingerprint: fp ?? undefined });
      if (ocrRec?.updatedAt) {
        ocrUpdatedAt = ocrRec.updatedAt;
      }
    }

    return computeBriefSourceHash({
      itemKey: paper.key,
      title,
      abstractNote,
      attachmentKey: pdfAtt?.key,
      attachmentHash,
      fileSize,
      attachmentFilename: pdfAtt ? String(pdfAtt.attachmentFilename ?? "") : undefined,
      ocrUpdatedAt,
    });
  }

  /**
   * Synchronously checks in-memory + synced child notes for instant zero-flicker rendering,
   * then enriches with device-local fallback & exact `sourceHash` asynchronously.
   */
  public readCachedBriefSync(paper: Zotero.Item): PrismPaperBrief | null {
    if (this.memCache.has(paper.key)) {
      return this.memCache.get(paper.key) ?? null;
    }
    const noteBriefs = this.findBriefChildNotes(paper).map((n) =>
      decodeBriefFromNoteHtml(String(n.getNote?.() ?? ""), paper.key),
    );
    const best = pickNewestPaperBrief(noteBriefs);
    this.setMemCache(paper.key, best);
    return best;
  }

  /**
   * Loads the freshest cached/synced brief for `paper` and computes whether the underlying PDF
   * or abstract has changed since generation (`FR-16.3`).
   */
  public async loadCachedBrief(paper: Zotero.Item): Promise<PaperBriefLookupResult> {
    const syncCandidate = this.readCachedBriefSync(paper);
    const diskCandidate = await this.readLocalDiskCache(paper.key);
    const best = pickNewestPaperBrief([syncCandidate, diskCandidate]);
    this.setMemCache(paper.key, best);
    // Avoid expensive PDF stat + OCR cache disk I/O when no brief exists yet (never stale)
    if (!best) {
      return {
        brief: null,
        sourceHash: "",
        isStale: false,
      };
    }
    const sourceHash = await this.computeCurrentSourceHash(paper);
    return {
      brief: best,
      sourceHash,
      isStale: isBriefStale(best, sourceHash),
    };
  }

  /**
   * Persists a generated brief both to the fast device-local cache AND as a synced Zotero child
   * note tagged `_ai_prism_brief` (consolidating duplicates from concurrent offline edits).
   */
  public async saveBrief(paper: Zotero.Item, brief: PrismPaperBrief): Promise<void> {
    this.setMemCache(paper.key, brief);
    await this.writeLocalDiskCache(brief);

    if (typeof Zotero === "undefined") return;
    // Skip Zotero note writes in read-only libraries (e.g. non-editable Group Libraries)
    try {
      const lib = Zotero.Libraries.get?.(paper.libraryID);
      if (lib && (lib as unknown as { editable?: boolean }).editable === false) {
        return;
      }
    } catch {
      // Proceed and handle DB write errors gracefully below
    }

    const paperTitle = String(paper.getField?.("title") ?? "").trim();
    const noteHtml = encodeBriefToNoteHtml(brief, paperTitle);

    try {
      const existingNotes = this.findBriefChildNotes(paper);
      const primary = existingNotes[0] ?? null;
      const duplicates = existingNotes.slice(1);

      let writtenId: number | undefined;
      await runTransactionWithTagRetry([PRISM_BRIEF_TAG], async () => {
        if (primary) {
          primary.setNote(noteHtml);
          if (!primary.hasTag?.(PRISM_BRIEF_TAG)) {
            primary.addTag(PRISM_BRIEF_TAG);
          }
          await primary.save();
          writtenId = primary.id;
        } else {
          const note = new Zotero.Item("note");
          note.libraryID = paper.libraryID;
          note.parentID = paper.id;
          note.setNote(noteHtml);
          note.addTag(PRISM_BRIEF_TAG);
          await note.save();
          writtenId = note.id;
        }
      });

      if (typeof writtenId === "number" && writtenId > 0) {
        this.recentSelfWrittenNoteIds.set(writtenId, Date.now() + SELF_WRITE_TTL_MS);
      }

      if (duplicates.length > 0) {
        for (const dup of duplicates) {
          this.recentSelfWrittenNoteIds.set(dup.id, Date.now() + SELF_WRITE_TTL_MS);
        }
        await eraseZoteroItemsPermanently(duplicates.map((d) => d.id)).catch(() => {});
      }
    } catch (err) {
      logger.debug(`Synced _ai_prism_brief note write fell back to local cache: ${formatZoteroError(err)}`);
    }
  }

  public collectLocalFastOptions(
    modelsByProvider?: Record<string, string[]>,
  ): PaperBriefLocalModelOption[] {
    const summaries = providerStore.listSummaries();
    const candidates = collectActiveModelsForRouting("fast", summaries, modelsByProvider);
    const out: PaperBriefLocalModelOption[] = [];
    const seen = new Set<string>();
    for (const opt of candidates) {
      if (!isLocalEndpointUrl(opt.baseUrl)) continue;
      if (opt.capabilities.isEmbeddingModel) continue;
      const key = `${opt.profileId}::${opt.model}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        profileId: opt.profileId,
        providerName: opt.providerName,
        model: opt.model,
      });
    }
    return out;
  }

  /**
   * Lightweight UI-only variant of `resolveFastProfile` that avoids fetching API key secrets
   * on every Item Info Pane render during rapid library navigation.
   */
  public resolveFastProfileSummary(options?: {
    overrideProviderId?: string;
    overrideModel?: string;
    modelsByProvider?: Record<string, string[]>;
  }): {
    profile: ProviderProfile;
    isLocal: boolean;
  } | null {
    const summaries = providerStore.listSummaries();
    if (summaries.length === 0) return null;

    let chosen: ProviderProfile | null = null;
    if (options?.overrideProviderId) {
      const base = providerStore.getProfile(options.overrideProviderId);
      if (base) {
        chosen = options.overrideModel
          ? materializeProfileWithModel(base, options.overrideModel)
          : base;
      }
    }

    if (!chosen) {
      const routing = providerStore.getTaskRouting();
      const activeId = providerStore.getActiveProviderId();
      const resolved = resolveProviderForTask(
        "fast",
        summaries,
        activeId,
        routing,
        options?.modelsByProvider,
      );
      if (resolved.profile) {
        const base = providerStore.getProfile(resolved.profile.id);
        if (base) {
          chosen = materializeProfileWithModel(base, resolved.profile.model);
        }
      }
    }

    if (!chosen) return null;
    return {
      profile: chosen,
      isLocal: isLocalEndpointUrl(chosen.baseUrl),
    };
  }

  public resolveFastProfile(options?: {
    overrideProviderId?: string;
    overrideModel?: string;
    modelsByProvider?: Record<string, string[]>;
  }): {
    profile: ProviderProfile;
    apiKey: string;
    caps: ReturnType<typeof resolveModelCapabilities>;
    isLocal: boolean;
  } | null {
    const base = this.resolveFastProfileSummary(options);
    if (!base) return null;
    const chosen = base.profile;
    const apiStyle = resolveApiStyle(chosen.category, chosen.apiStyle);
    const caps = resolveModelCapabilities(
      chosen.category,
      apiStyle,
      chosen.model,
      chosen.reasoningEffortsOverride,
      chosen.baseUrl,
      chosen.capabilitiesOverride,
      lookupModelContextWindow(chosen.modelContextWindows, chosen.model),
    );
    const apiKey = providerStore.resolveApiKey(chosen.id);
    return {
      profile: chosen,
      apiKey,
      caps,
      isLocal: base.isLocal,
    };
  }

  /**
   * Generates, validates, and persistently caches a structured `PrismPaperBrief` for `paper`
   * using the `fast` routed model while strictly enforcing `PrivacyGuard` (`FR-16.2` & `FR-16.3`).
   */
  public async generateBrief(
    win: Window,
    paper: Zotero.Item,
    options?: {
      autoTrigger?: boolean;
      overrideProviderId?: string;
      overrideModel?: string;
      modelsByProvider?: Record<string, string[]>;
      runtime?: ProviderRuntime;
    },
  ): Promise<PaperBriefGenerateResult> {
    const itemKey = paper.key;
    const existingPromise = this.inFlightPromises.get(itemKey);
    if (existingPromise) {
      return existingPromise;
    }

    const run = async (): Promise<PaperBriefGenerateResult> => {
      if (options?.autoTrigger) {
        this.activeAutoGenCount += 1;
      }
      try {
        return await this.runGenerateBriefInternal(win, paper, options);
      } finally {
        if (options?.autoTrigger) {
          this.activeAutoGenCount = Math.max(0, this.activeAutoGenCount - 1);
        }
      }
    };

    const promise = run().finally(() => {
      this.inFlightPromises.delete(itemKey);
    });
    this.inFlightPromises.set(itemKey, promise);
    return promise;
  }

  private async runGenerateBriefInternal(
    win: Window,
    paper: Zotero.Item,
    options?: {
      autoTrigger?: boolean;
      overrideProviderId?: string;
      overrideModel?: string;
      modelsByProvider?: Record<string, string[]>;
      runtime?: ProviderRuntime;
    },
  ): Promise<PaperBriefGenerateResult> {
    const itemKey = paper.key;
    const resolved = this.resolveFastProfile({
        overrideProviderId: options?.overrideProviderId,
        overrideModel: options?.overrideModel,
        modelsByProvider: options?.modelsByProvider,
      });
      if (!resolved) {
        return {
          ok: false,
          error: "No AI provider configured. Add a model in Prism Settings → API Providers.",
        };
      }
      if (resolved.profile.apiKeyRequired !== false && !resolved.apiKey) {
        return {
          ok: false,
          error: `API key missing for "${resolved.profile.name}". Configure it in Prism Settings.`,
        };
      }

      // Fail-closed Privacy Guardrail check BEFORE reading/sending any paper content
      const privacyConfig = getPrivacyGuardConfig();
      const hierarchy = listLibraryCollectionsWithHierarchyStrict(paper.libraryID);
      const baseInspected = inspectZoteroItemSnapshot(
        paper,
        paper.key,
        privacyConfig.protectedCollectionKeys.length > 0,
      );
      const inspectedItem =
        hierarchy.failed && privacyConfig.protectedCollectionKeys.length > 0
          ? {
              ...baseInspected,
              metadataAmbiguous: true,
              metadataError:
                hierarchy.error || "Unable to verify protected Zotero collection hierarchy.",
            }
          : baseInspected;
      const decision = evaluatePrivacyGuardrail({
        config: privacyConfig,
        providerBaseUrl: resolved.profile.baseUrl,
        items: [inspectedItem],
        allCollections: hierarchy.collections,
      });

      if (!decision.allowed) {
        const localOptions = this.collectLocalFastOptions(options?.modelsByProvider);
        return {
          ok: false,
          skippedAutoDueToPrivacy: Boolean(options?.autoTrigger),
          privacyBlocked: {
            providerName: resolved.profile.name,
            model: resolved.profile.model,
            matches: decision.matches,
            localOptions,
          },
        };
      }

      const AbortCtor =
        options?.runtime?.AbortController ??
        (win as Window & { AbortController?: typeof AbortController })?.AbortController ??
        globalThis.AbortController;
      const controller = new AbortCtor();
      this.inFlightControllers.set(itemKey, controller);

      try {
        const paperTitle = String(paper.getField?.("title") ?? "Untitled Paper").trim();
        const abstractNote = String(paper.getField?.("abstractNote") ?? "").trim();
        const venue = String(
          paper.getField?.("publicationTitle") ||
            paper.getField?.("proceedingsTitle") ||
            paper.getField?.("conferenceName") ||
            paper.getField?.("university") ||
            "",
        ).trim();
        const authorsYear = formatAuthorYear(paper);
        const sourceHash = await this.computeCurrentSourceHash(paper);

        let extractedExcerpt = "";
        try {
          const bundle = await extractPaperBundle(win, paper, undefined, undefined, {
            skipPdf2Md: true,
            maxPages: 16,
            signal: controller.signal,
          });
          if (bundle.extractionSource !== "metadata" && bundle.pages.length > 0) {
            extractedExcerpt = buildSmartPaperExcerpt(bundle.pages);
          }
        } catch (extractErr) {
          logger.debug(`Brief PDF extraction fallback to metadata/abstract: ${formatZoteroError(extractErr)}`);
        }

        if (!abstractNote && !extractedExcerpt && !paperTitle) {
          return {
            ok: false,
            error: "No abstract or PDF text is available for this item.",
          };
        }

        // Honor user's preferred response language (`FR-16.2`)
        const personaConfig = parseResearchPersonaPref(getPref<string>("researchPersona", ""));
        const targetLang = resolveTargetResponseLanguage(personaConfig);
        const languageCode = targetLang.isAuto
          ? "auto"
          : targetLang.preset === "custom"
            ? targetLang.displayLabel
            : targetLang.preset;
        const languageInstruction = targetLang.promptLanguageName
          ? `Write ALL JSON field values in ${targetLang.promptLanguageName} (keeping JSON property keys in English).`
          : "Write the JSON field values in the same language as the paper (keeping JSON property keys in English).";

        const prompts = buildPaperBriefPrompts({
          paperTitle,
          authorsYear,
          venue,
          abstractNote,
          extractedExcerpt,
          languageInstruction,
        });

        const preferredReasoningEffort = resolved.caps.reasoningEfforts.includes("off")
          ? "off"
          : resolved.caps.reasoningEfforts.includes("minimal")
            ? "minimal"
            : resolved.caps.reasoningEfforts.includes("low")
              ? "low"
              : undefined;

        const res = await streamChatCompletion({
          profile: resolved.profile,
          apiKey: resolved.apiKey,
          messages: [
            { role: "system", parts: [{ type: "text", text: prompts.system, cacheControl: true }] },
            { role: "user", parts: [{ type: "text", text: prompts.user }] },
          ],
          reasoningEffort: preferredReasoningEffort,
          enableNativeTools: false,
          enablePromptCaching: true,
          maxTransientRetries: 2,
          // Omit tight `maxOutputTokens` cap so reasoning/thinking models (GPT-5+, Claude,
          // Gemini 2.5/3, DeepSeek-R1) never exhaust tokens during thinking before emitting JSON.
          signal: controller.signal,
          runtime: options?.runtime,
        });

        if (res.aborted || controller.signal.aborted) {
          return { ok: false, aborted: true };
        }

        if (res.usage) {
          void usageLedgerManager
            .recordUsage({
              profile: resolved.profile,
              usage: res.usage,
              kind: "chat",
            })
            .catch(() => {});
        }

        const brief = parsePaperBriefResponse(res.text, {
          itemKey,
          model: resolved.profile.model,
          providerName: resolved.profile.name,
          language: languageCode,
          sourceHash,
          generatedAt: Date.now(),
        });
        if (!brief) {
          logger.debug(
            `Prism Brief parse failed for "${itemKey}" (${resolved.profile.name}/${resolved.profile.model}, len=${res.text.length}): ${res.text.slice(0, 280)}`,
          );
          return {
            ok: false,
            error:
              res.text.trim().length === 0
                ? "Model returned an empty response while generating the Prism Brief. Try regenerating."
                : "Model returned an unexpected format while generating the Prism Brief. Try regenerating.",
          };
        }

        await this.saveBrief(paper, brief);
        return { ok: true, brief, sourceHash };
      } catch (err) {
        if (controller.signal.aborted) {
          return { ok: false, aborted: true };
        }
        return {
          ok: false,
          error: redactSecrets(formatZoteroError(err)),
        };
      } finally {
        if (this.inFlightControllers.get(itemKey) === controller) {
          this.inFlightControllers.delete(itemKey);
        }
      }
  }
}

export const paperBriefManager = new PaperBriefManager();
