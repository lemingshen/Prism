/**
 * Host Manager for Controlled-Vocabulary Tag Taxonomy, Batch Controlled Auto-Tagging,
 * and Atomic Tag Hygiene / Synonym Consolidation (Epic 48: FR-48.1, FR-48.2, FR-48.3).
 *
 * Guarantees:
 * - Zero-LLM library tag harvesting & deterministic offline tag hygiene scanning
 * - Fail-closed Privacy Guardrails on every cloud LLM / embedding call
 * - Atomic Zotero DB transactions (`runTransactionWithTagRetry`) with 1-click Undo snapshots
 *   for both Controlled Auto-Tag Approval Cards and Tag Hygiene merges/orphan prunes
 */

import { isLocalEndpointUrl } from "../core/privacyGuard";
import {
  generateEmbeddings,
  streamChatCompletion,
  type ProviderRuntime,
} from "../core/providers/client";
import {
  materializeProfileWithModel,
  resolveProviderForTask,
} from "../core/providers/routing";
import {
  analyzeLibraryTagHygiene,
  buildAiTagSynonymPrompt,
  buildControlledAutoTagMarkdownSummary,
  buildControlledTagPrompt,
  DEFAULT_TAG_TAXONOMY_CONFIG,
  findEmbeddingTagSynonymClusters,
  MAX_CONTROLLED_TAG_BATCH_ITEMS,
  parseAiTagSynonymResponse,
  sanitizeTagTaxonomyConfig,
  validateControlledTagAssignments,
  type ControlledTagPaperInput,
} from "../core/tagTaxonomy";
import type {
  ApprovalProposal,
  ControlledAutoTagProgressPhase,
  ControlledAutoTagRunStats,
  HarvestedLibraryTag,
  PrivacyBlockedEvent,
  ProviderProfile,
  TagHygieneReport,
  TagHygieneUndoSnapshot,
  TagTaxonomyConfig,
  TokenUsage,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { getPref, setPref } from "../utils/prefs";
import {
  PRISM_BRIEF_TAG,
  PRISM_CANVAS_STORE_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_COLLECTION_MEMORY_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import { paperBriefManager } from "./paperBriefManager";
import { extractPaperBundle } from "./pdfTextIndex";
import {
  evaluatePrivacyForZoteroTargets,
  getPrivacyGuardConfig,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import { formatZoteroError, runTransactionWithTagRetry } from "./zoteroDbHelpers";

const TAG_TAXONOMY_PREF_KEY = "tagTaxonomy";
const MAX_HARVESTED_TAGS = 2000;
const BATCH_CHUNK_SIZE = 10;
const MAX_UNDO_HISTORY = 12;

interface InternalHygieneUndoRecord {
  meta: TagHygieneUndoSnapshot;
  itemDeltas: Array<{
    itemKey: string;
    addedTags: string[];
    removedTags: string[];
  }>;
}

function isInternalItem(item: Zotero.Item): boolean {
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

function isItemReadOnly(item: Zotero.Item): boolean {
  try {
    return typeof item.isEditable === "function" && !item.isEditable();
  } catch {
    return false;
  }
}

async function saveItemInsideTx(item: Zotero.Item): Promise<void> {
  const dbApi = Zotero.DB as unknown as { executeTransaction?: unknown };
  const saveable = item as Zotero.Item & { save?: () => Promise<number> };
  if (typeof dbApi?.executeTransaction === "function" && typeof saveable.save === "function") {
    await saveable.save();
  } else {
    await item.saveTx();
  }
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function formatAuthorsShort(item: Zotero.Item): string {
  try {
    const creators = (item.getCreators?.() ?? []) as Array<{
      lastName?: string;
      firstName?: string;
      name?: string;
    }>;
    const names = creators
      .map((c) => (c.lastName || c.name || c.firstName || "").trim())
      .filter(Boolean);
    if (names.length === 0) return "";
    if (names.length === 1) return names[0]!;
    if (names.length === 2) return `${names[0]} & ${names[1]}`;
    return `${names[0]} et al.`;
  } catch {
    return "";
  }
}

function addTokenUsage(a: TokenUsage | undefined, b: TokenUsage | undefined): TokenUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  const inputTokens = (a.inputTokens ?? 0) + (b.inputTokens ?? 0);
  const outputTokens = (a.outputTokens ?? 0) + (b.outputTokens ?? 0);
  return {
    inputTokens,
    outputTokens,
    ...(a.estimatedCostUsd !== undefined || b.estimatedCostUsd !== undefined
      ? { estimatedCostUsd: (a.estimatedCostUsd ?? 0) + (b.estimatedCostUsd ?? 0) }
      : {}),
  };
}

class TagTaxonomyManager {
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly undoHistory = new Map<string, InternalHygieneUndoRecord>();

  public loadConfig(): TagTaxonomyConfig {
    try {
      const raw = getPref(TAG_TAXONOMY_PREF_KEY, "");
      if (typeof raw === "string" && raw.trim()) {
        return sanitizeTagTaxonomyConfig(JSON.parse(raw));
      }
    } catch (err) {
      logger.debug(`Failed to parse saved tagTaxonomy pref: ${formatZoteroError(err)}`);
    }
    return { ...DEFAULT_TAG_TAXONOMY_CONFIG, facets: [] };
  }

  public saveConfig(config: TagTaxonomyConfig): TagTaxonomyConfig {
    const sanitized = sanitizeTagTaxonomyConfig({
      ...config,
      updatedAt: Date.now(),
    });
    setPref(TAG_TAXONOMY_PREF_KEY, JSON.stringify(sanitized));
    return sanitized;
  }

  public cancel(requestId: string): boolean {
    const ctrl = this.activeControllers.get(requestId);
    if (!ctrl) return false;
    ctrl.abort();
    this.activeControllers.delete(requestId);
    return true;
  }

  public cancelAll(): void {
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort();
    }
    this.activeControllers.clear();
  }

  /**
   * Zero-LLM frequency-ranked scan of all user tags in a Zotero library (`FR-48.1`).
   */
  public async harvestLibraryTags(
    rawLibraryID?: number,
  ): Promise<{
    libraryID: number;
    totalTags: number;
    totalApplications: number;
    tags: HarvestedLibraryTag[];
  }> {
    if (typeof Zotero === "undefined") {
      return { libraryID: 1, totalTags: 0, totalApplications: 0, tags: [] };
    }
    const libraryID = rawLibraryID ?? Zotero.Libraries.userLibraryID;
    const tagCounts = new Map<string, number>();
    let usedSql = false;

    try {
      const dbApi = (
        Zotero as unknown as {
          DB?: {
            queryAsync?: (
              sql: string,
              params?: unknown[],
            ) => Promise<Array<{ name?: string; cnt?: number }>>;
          };
        }
      ).DB;
      if (typeof dbApi?.queryAsync === "function") {
        const rows = await dbApi.queryAsync(
          `SELECT T.name AS name, COUNT(DISTINCT IT.itemID) AS cnt
           FROM tags T
           JOIN itemTags IT ON IT.tagID = T.tagID
           JOIN items I ON I.itemID = IT.itemID
           LEFT JOIN deletedItems D ON D.itemID = I.itemID
           JOIN itemTypes ITY ON ITY.itemTypeID = I.itemTypeID
           WHERE I.libraryID = ?
             AND D.itemID IS NULL
             AND ITY.typeName NOT IN ('attachment', 'note', 'annotation')
             AND T.name NOT LIKE '\\_ai\\_%' ESCAPE '\\'
           GROUP BY T.tagID
           ORDER BY cnt DESC, T.name ASC
           LIMIT ?`,
          [libraryID, MAX_HARVESTED_TAGS],
        );
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const name = String(row?.name ?? "").trim();
            const cnt = Number(row?.cnt ?? 0);
            if (name && !name.startsWith("_ai_") && cnt > 0) {
              tagCounts.set(name, cnt);
            }
          }
          usedSql = true;
        }
      }
    } catch (err) {
      logger.debug(`SQL tag harvest fell back to item scan: ${formatZoteroError(err)}`);
      usedSql = false;
    }

    if (!usedSql) {
      const itemsApi = Zotero.Items as unknown as {
        getAll?: (
          libId: number,
          onlyTopLevel?: boolean,
          includeDeleted?: boolean,
          asIDs?: boolean,
        ) => Promise<Zotero.Item[]>;
      };
      const allItems =
        typeof itemsApi.getAll === "function"
          ? await itemsApi.getAll(libraryID, true, false, false)
          : [];
      let scanned = 0;
      for (const item of allItems) {
        if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) continue;
        for (const t of item.getTags?.() ?? []) {
          const name = String(t?.tag ?? "").trim();
          if (!name || name.startsWith("_ai_")) continue;
          tagCounts.set(name, (tagCounts.get(name) ?? 0) + 1);
        }
        scanned += 1;
        if (scanned % 150 === 0) await yieldToUi();
      }
    }

    const tags: HarvestedLibraryTag[] = Array.from(tagCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, MAX_HARVESTED_TAGS);
    const totalApplications = tags.reduce((sum, t) => sum + t.count, 0);

    return {
      libraryID,
      totalTags: tags.length,
      totalApplications,
      tags,
    };
  }

  /**
   * 100% offline deterministic Tag Hygiene analysis (`FR-48.3`).
   */
  public async scanLibraryTagHygiene(rawLibraryID?: number): Promise<TagHygieneReport> {
    const harvested = await this.harvestLibraryTags(rawLibraryID);
    const config = this.loadConfig();
    return analyzeLibraryTagHygiene(harvested.tags, config, harvested.libraryID);
  }

  /**
   * Optional AI semantic synonym pass (`FR-48.3`):
   * Supports BOTH local/configured embedding model clustering AND Fast LLM synonym analysis,
   * while strictly honoring Privacy Guardrails (excluding protected tag names from cloud calls).
   */
  public async runAiSemanticSynonymPass(input: {
    libraryID?: number;
    mode?: "auto" | "fast_llm" | "embedding";
    modelsByProvider?: Record<string, string[]>;
    runtime?: ProviderRuntime;
  }): Promise<{
    ok: boolean;
    report?: TagHygieneReport;
    aiAssistMode?: "fast_llm" | "embedding";
    aiAssistModel?: string;
    aiSkippedProtectedCount?: number;
    error?: string;
  }> {
    const harvested = await this.harvestLibraryTags(input.libraryID);
    const config = this.loadConfig();
    const baseReport = analyzeLibraryTagHygiene(harvested.tags, config, harvested.libraryID);

    if (harvested.tags.length < 2) {
      return { ok: true, report: baseReport };
    }

    const alreadyMergedSources = new Set<string>();
    for (const m of baseReport.mergeSuggestions) {
      for (const s of m.sourceTags) alreadyMergedSources.add(s.name);
    }

    const privacyConfig = getPrivacyGuardConfig();
    const protectedTagRules = new Set(
      (privacyConfig.protectedTags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean),
    );
    const filterTagsForProvider = (
      tags: HarvestedLibraryTag[],
      profile: ProviderProfile,
    ): { safeTags: HarvestedLibraryTag[]; skipped: number } => {
      if (isLocalEndpointUrl(profile.baseUrl) || protectedTagRules.size === 0) {
        return { safeTags: tags, skipped: 0 };
      }
      const safeTags: HarvestedLibraryTag[] = [];
      let skipped = 0;
      for (const t of tags) {
        if (protectedTagRules.has(t.name.toLowerCase())) {
          skipped += 1;
          continue;
        }
        safeTags.push(t);
      }
      return { safeTags, skipped };
    };

    const requestedMode = input.mode ?? "auto";

    // Option A: Local / configured Embedding model (preferred when requested or local in auto mode)
    const summaries = providerStore.listSummaries();
    const taskRouting = providerStore.getTaskRouting();
    const activeProviderId = providerStore.getActiveProviderId();
    const embedResolved = resolveProviderForTask(
      "embedding",
      summaries,
      activeProviderId,
      taskRouting,
    );
    const embedBaseProfile = embedResolved.profile
      ? providerStore.getProfile(embedResolved.profile.id)
      : null;
    const embedProfile =
      embedBaseProfile && embedResolved.profile
        ? materializeProfileWithModel(embedBaseProfile, embedResolved.profile.model)
        : null;
    const embedApiKey = embedProfile ? providerStore.resolveApiKey(embedProfile.id) : "";
    const embedReady = Boolean(
      embedProfile &&
        (embedProfile.apiKeyRequired === false || Boolean(embedApiKey?.trim())) &&
        Boolean(taskRouting.embedding),
    );

    const tryEmbedding =
      embedReady &&
      (requestedMode === "embedding" ||
        (requestedMode === "auto" && embedProfile && isLocalEndpointUrl(embedProfile.baseUrl)));

    if (tryEmbedding && embedProfile) {
      try {
        const { safeTags, skipped } = filterTagsForProvider(
          harvested.tags.filter((t) => !alreadyMergedSources.has(t.name)).slice(0, 160),
          embedProfile,
        );
        if (safeTags.length >= 2) {
          const embedRes = await generateEmbeddings({
            profile: embedProfile,
            apiKey: embedApiKey,
            inputs: safeTags.map((t) => t.name.replace(/[/_-]+/g, " ")),
            runtime: input.runtime,
          });
          const tagVectors = safeTags
            .map((t, idx) => ({ name: t.name, vector: embedRes.vectors[idx] ?? [] }))
            .filter((tv) => tv.vector.length > 0);
          const aiMerges = findEmbeddingTagSynonymClusters({
            tagVectors,
            harvestedTags: harvested.tags,
            taxonomy: config,
            excludeSourceNames: alreadyMergedSources,
          });
          return {
            ok: true,
            report: {
              ...baseReport,
              mergeSuggestions: [...baseReport.mergeSuggestions, ...aiMerges],
            },
            aiAssistMode: "embedding",
            aiAssistModel: `${embedProfile.name} (${embedProfile.model})`,
            aiSkippedProtectedCount: skipped,
          };
        }
      } catch (err) {
        if (requestedMode === "embedding") {
          return {
            ok: false,
            report: baseReport,
            error: `Embedding synonym pass failed: ${formatZoteroError(err)}`,
          };
        }
        logger.debug(`Embedding tag synonym pass fell back to Fast LLM: ${formatZoteroError(err)}`);
      }
    }

    // Option B: Fast / Cheap LLM route (or active chat route)
    const fastResolved = paperBriefManager.resolveFastProfile({
      modelsByProvider: input.modelsByProvider,
    });
    if (!fastResolved) {
      return {
        ok: false,
        report: baseReport,
        error: "Configure an AI provider or embedding model in Settings to run the AI semantic synonym pass.",
      };
    }

    const { safeTags, skipped } = filterTagsForProvider(
      harvested.tags.filter((t) => !alreadyMergedSources.has(t.name)),
      fastResolved.profile,
    );
    if (safeTags.length < 2) {
      return {
        ok: true,
        report: baseReport,
        aiAssistMode: "fast_llm",
        aiAssistModel: `${fastResolved.profile.name} (${fastResolved.profile.model})`,
        aiSkippedProtectedCount: skipped,
      };
    }

    try {
      const prompts = buildAiTagSynonymPrompt(safeTags, config);
      const streamRes = await streamChatCompletion({
        profile: fastResolved.profile,
        apiKey: fastResolved.apiKey,
        messages: [
          { role: "system", parts: [{ type: "text", text: prompts.system }] },
          { role: "user", parts: [{ type: "text", text: prompts.user }] },
        ],
        maxOutputTokens: 2048,
        maxTransientRetries: 1,
        runtime: input.runtime,
      });

      if (streamRes.usage) {
        void usageLedgerManager.recordUsage({
          profile: fastResolved.profile,
          usage: streamRes.usage,
        });
      }

      const aiMerges = parseAiTagSynonymResponse({
        rawText: streamRes.text || "",
        harvestedTags: harvested.tags,
        taxonomy: config,
        excludeSourceNames: alreadyMergedSources,
      });

      return {
        ok: true,
        report: {
          ...baseReport,
          mergeSuggestions: [...baseReport.mergeSuggestions, ...aiMerges],
        },
        aiAssistMode: "fast_llm",
        aiAssistModel: `${fastResolved.profile.name} (${fastResolved.profile.model})`,
        aiSkippedProtectedCount: skipped,
      };
    } catch (err) {
      return {
        ok: false,
        report: baseReport,
        error: `AI semantic synonym pass failed: ${formatZoteroError(err)}`,
      };
    }
  }

  /**
   * Resolves all regular non-internal items in `libraryID` carrying at least one of `sourceTagNames`.
   */
  private async findItemsWithTags(
    libraryID: number,
    sourceTagNames: string[],
  ): Promise<Zotero.Item[]> {
    const cleanNames = Array.from(new Set(sourceTagNames.map((t) => t.trim()).filter(Boolean)));
    if (cleanNames.length === 0) return [];

    let itemIds: number[] = [];
    try {
      const dbApi = (
        Zotero as unknown as {
          DB?: {
            columnQueryAsync?: (sql: string, params?: unknown[]) => Promise<number[]>;
          };
        }
      ).DB;
      if (typeof dbApi?.columnQueryAsync === "function") {
        const placeholders = cleanNames.map(() => "?").join(", ");
        const ids = await dbApi.columnQueryAsync(
          `SELECT DISTINCT I.itemID
           FROM items I
           JOIN itemTags IT ON IT.itemID = I.itemID
           JOIN tags T ON T.tagID = IT.tagID
           LEFT JOIN deletedItems D ON D.itemID = I.itemID
           JOIN itemTypes ITY ON ITY.itemTypeID = I.itemTypeID
           WHERE I.libraryID = ?
             AND D.itemID IS NULL
             AND ITY.typeName NOT IN ('attachment', 'note', 'annotation')
             AND T.name IN (${placeholders})`,
          [libraryID, ...cleanNames],
        );
        if (Array.isArray(ids)) {
          itemIds = ids.map(Number).filter((n) => Number.isFinite(n) && n > 0);
        }
      }
    } catch (err) {
      logger.debug(`SQL item lookup for tag consolidation fell back: ${formatZoteroError(err)}`);
    }

    const items: Zotero.Item[] = [];
    if (itemIds.length > 0) {
      for (const id of itemIds) {
        const item = Zotero.Items.get(id);
        if (item && !item.deleted && item.isRegularItem?.() && !isInternalItem(item)) {
          items.push(item);
        }
      }
      return items;
    }

    // Fallback scan
    const targetLower = new Set(cleanNames.map((n) => n.toLowerCase()));
    const itemsApi = Zotero.Items as unknown as {
      getAll?: (
        libId: number,
        onlyTopLevel?: boolean,
        includeDeleted?: boolean,
        asIDs?: boolean,
      ) => Promise<Zotero.Item[]>;
    };
    const allItems =
      typeof itemsApi.getAll === "function"
        ? await itemsApi.getAll(libraryID, true, false, false)
        : [];
    for (const item of allItems) {
      if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) continue;
      const tags = item.getTags?.() ?? [];
      if (tags.some((t) => targetLower.has(String(t?.tag ?? "").toLowerCase()))) {
        items.push(item);
      }
    }
    return items;
  }

  private storeUndoRecord(record: InternalHygieneUndoRecord): void {
    this.undoHistory.set(record.meta.snapshotId, record);
    if (this.undoHistory.size > MAX_UNDO_HISTORY) {
      const oldestKey = this.undoHistory.keys().next().value;
      if (oldestKey) this.undoHistory.delete(oldestKey);
    }
  }

  /**
   * Atomically renames/merges source tags into canonical target tags across Zotero
   * with a full reverse snapshot for 1-click Undo (`FR-48.3`).
   */
  public async applyTagConsolidation(input: {
    libraryID?: number;
    merges: Array<{ sourceTags: string[]; targetTag: string }>;
  }): Promise<{
    ok: boolean;
    affectedItemCount: number;
    mergedTagCount: number;
    undoSnapshot?: TagHygieneUndoSnapshot;
    error?: string;
  }> {
    if (typeof Zotero === "undefined") {
      return { ok: false, affectedItemCount: 0, mergedTagCount: 0, error: "Zotero host unavailable." };
    }
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;

    // Build source -> target map
    const renameMap = new Map<string, string>();
    const allTargetTags: string[] = [];
    for (const merge of input.merges) {
      const target = merge.targetTag.trim();
      if (!target || target.startsWith("_ai_")) continue;
      for (const rawSrc of merge.sourceTags) {
        const src = rawSrc.trim();
        if (!src || src === target || src.startsWith("_ai_")) continue;
        renameMap.set(src, target);
      }
      allTargetTags.push(target);
    }
    if (renameMap.size === 0) {
      return {
        ok: false,
        affectedItemCount: 0,
        mergedTagCount: 0,
        error: "Select at least one valid tag merge to apply.",
      };
    }

    const candidateItems = await this.findItemsWithTags(libraryID, Array.from(renameMap.keys()));
    if (candidateItems.length === 0) {
      return {
        ok: false,
        affectedItemCount: 0,
        mergedTagCount: 0,
        error: "No Zotero items currently match the selected source tags.",
      };
    }

    const itemKeys = candidateItems.map((it) => it.key);
    const deltas: Array<{ itemKey: string; addedTags: string[]; removedTags: string[] }> = [];
    let readOnlyHit = false;

    try {
      await runTransactionWithTagRetry(allTargetTags, async () => {
        deltas.length = 0;
        readOnlyHit = false;
        for (const key of itemKeys) {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
          if (!item || item.deleted || isInternalItem(item)) continue;
          if (isItemReadOnly(item)) {
            readOnlyHit = true;
            continue;
          }
          const currentTags = (item.getTags?.() ?? []).map((t) => t.tag).filter(Boolean);
          const remainingExact = new Set<string>(currentTags);
          const remainingLowerCounts = new Map<string, number>();
          for (const t of currentTags) {
            const low = t.toLowerCase();
            remainingLowerCounts.set(low, (remainingLowerCounts.get(low) ?? 0) + 1);
          }
          const added: string[] = [];
          const removed: string[] = [];

          for (const tag of currentTags) {
            const nextTarget = renameMap.get(tag);
            if (!nextTarget) continue;
            item.removeTag(tag);
            removed.push(tag);
            remainingExact.delete(tag);
            const oldLow = tag.toLowerCase();
            const oldCount = remainingLowerCounts.get(oldLow) ?? 0;
            if (oldCount <= 1) remainingLowerCounts.delete(oldLow);
            else remainingLowerCounts.set(oldLow, oldCount - 1);

            const nextLow = nextTarget.toLowerCase();
            if (
              !remainingExact.has(nextTarget) &&
              (remainingLowerCounts.get(nextLow) ?? 0) === 0
            ) {
              item.addTag(nextTarget);
              added.push(nextTarget);
              remainingExact.add(nextTarget);
              remainingLowerCounts.set(nextLow, 1);
            }
          }

          if (added.length > 0 || removed.length > 0) {
            deltas.push({ itemKey: item.key, addedTags: added, removedTags: removed });
            await saveItemInsideTx(item);
          }
        }
      });
    } catch (err) {
      return {
        ok: false,
        affectedItemCount: 0,
        mergedTagCount: 0,
        error: `Tag consolidation failed: ${formatZoteroError(err)}`,
      };
    }

    if (deltas.length === 0) {
      return {
        ok: false,
        affectedItemCount: 0,
        mergedTagCount: 0,
        error: readOnlyHit
          ? "Cannot consolidate tags because this library or item is read-only."
          : "No items required modification.",
      };
    }

    const snapshot: TagHygieneUndoSnapshot = {
      snapshotId: `hyg-undo-${createUuid().slice(0, 10)}`,
      libraryID,
      appliedAt: Date.now(),
      description: `Consolidated ${renameMap.size} tag${renameMap.size === 1 ? "" : "s"} across ${deltas.length} item${deltas.length === 1 ? "" : "s"}`,
      affectedItemCount: deltas.length,
      mergedTagCount: renameMap.size,
    };
    this.storeUndoRecord({ meta: snapshot, itemDeltas: deltas });

    return {
      ok: true,
      affectedItemCount: deltas.length,
      mergedTagCount: renameMap.size,
      undoSnapshot: snapshot,
    };
  }

  /**
   * Atomically removes selected orphan tags across Zotero with 1-click Undo (`FR-48.3`).
   */
  public async pruneOrphanTags(input: {
    libraryID?: number;
    tags: string[];
  }): Promise<{
    ok: boolean;
    affectedItemCount: number;
    mergedTagCount: number;
    undoSnapshot?: TagHygieneUndoSnapshot;
    error?: string;
  }> {
    if (typeof Zotero === "undefined") {
      return { ok: false, affectedItemCount: 0, mergedTagCount: 0, error: "Zotero host unavailable." };
    }
    const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
    const targetTags = Array.from(
      new Set(input.tags.map((t) => t.trim()).filter((t) => Boolean(t) && !t.startsWith("_ai_"))),
    );
    if (targetTags.length === 0) {
      return { ok: false, affectedItemCount: 0, mergedTagCount: 0, error: "No orphan tags selected." };
    }
    const targetSet = new Set(targetTags);
    const candidateItems = await this.findItemsWithTags(libraryID, targetTags);
    if (candidateItems.length === 0) {
      return { ok: false, affectedItemCount: 0, mergedTagCount: 0, error: "No items carry the selected tags." };
    }

    const itemKeys = candidateItems.map((it) => it.key);
    const deltas: Array<{ itemKey: string; addedTags: string[]; removedTags: string[] }> = [];

    try {
      await runTransactionWithTagRetry([], async () => {
        deltas.length = 0;
        for (const key of itemKeys) {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
          if (!item || item.deleted || isInternalItem(item) || isItemReadOnly(item)) continue;
          const removed: string[] = [];
          for (const t of item.getTags?.() ?? []) {
            if (t?.tag && targetSet.has(t.tag)) {
              item.removeTag(t.tag);
              removed.push(t.tag);
            }
          }
          if (removed.length > 0) {
            deltas.push({ itemKey: item.key, addedTags: [], removedTags: removed });
            await saveItemInsideTx(item);
          }
        }
      });
    } catch (err) {
      return {
        ok: false,
        affectedItemCount: 0,
        mergedTagCount: 0,
        error: `Orphan tag removal failed: ${formatZoteroError(err)}`,
      };
    }

    if (deltas.length === 0) {
      return { ok: false, affectedItemCount: 0, mergedTagCount: 0, error: "No items were modified." };
    }

    const snapshot: TagHygieneUndoSnapshot = {
      snapshotId: `hyg-undo-${createUuid().slice(0, 10)}`,
      libraryID,
      appliedAt: Date.now(),
      description: `Removed ${targetTags.length} orphan tag${targetTags.length === 1 ? "" : "s"} across ${deltas.length} item${deltas.length === 1 ? "" : "s"}`,
      affectedItemCount: deltas.length,
      mergedTagCount: targetTags.length,
    };
    this.storeUndoRecord({ meta: snapshot, itemDeltas: deltas });

    return {
      ok: true,
      affectedItemCount: deltas.length,
      mergedTagCount: targetTags.length,
      undoSnapshot: snapshot,
    };
  }

  /**
   * 1-click atomic Undo for any Tag Hygiene consolidation or orphan tag prune (`FR-48.3`).
   */
  public async undoTagConsolidation(snapshotId: string): Promise<{
    ok: boolean;
    affectedItemCount: number;
    error?: string;
  }> {
    const record = this.undoHistory.get(snapshotId);
    if (!record) {
      return {
        ok: false,
        affectedItemCount: 0,
        error: "Undo snapshot expired or already restored.",
      };
    }

    const restoredTags = record.itemDeltas.flatMap((d) => d.removedTags);
    let restoredCount = 0;

    try {
      await runTransactionWithTagRetry(restoredTags, async () => {
        restoredCount = 0;
        for (const delta of record.itemDeltas) {
          const item = await Zotero.Items.getByLibraryAndKeyAsync(
            record.meta.libraryID,
            delta.itemKey,
          );
          if (!item || item.deleted || isItemReadOnly(item)) continue;
          for (const added of delta.addedTags) {
            item.removeTag(added);
          }
          for (const removed of delta.removedTags) {
            if (!item.hasTag?.(removed)) {
              item.addTag(removed);
            }
          }
          await saveItemInsideTx(item);
          restoredCount += 1;
        }
      });
    } catch (err) {
      return {
        ok: false,
        affectedItemCount: 0,
        error: `Undo failed: ${formatZoteroError(err)}`,
      };
    }

    this.undoHistory.delete(snapshotId);
    return { ok: true, affectedItemCount: restoredCount };
  }

  /**
   * Runs Controlled-Vocabulary Auto-Tagging on 1–50 Zotero items (`FR-48.2`),
   * using Fast/Cheap model route (or explicit override), enforcing fail-closed Privacy Guardrails,
   * validating via `validateControlledTagAssignments`, and staging a facet-grouped native
   * `ApprovalProposal` (`kind: "manage_tags"` with per-tag `controlledTags` + 1-click Undo).
   */
  public async runControlledAutoTag(input: {
    win: Window;
    requestId: string;
    itemKeys: string[];
    libraryID?: number;
    userInstruction?: string;
    overrideProviderId?: string;
    overrideModel?: string;
    modelsByProvider?: Record<string, string[]>;
    runtime?: ProviderRuntime;
    onProgress?: (phase: ControlledAutoTagProgressPhase, completed?: number, total?: number, detail?: string) => void;
  }): Promise<{
    ok: boolean;
    aborted?: boolean;
    proposal?: ApprovalProposal;
    markdownSummary?: string;
    modelLabel?: string;
    usage?: TokenUsage;
    stats?: ControlledAutoTagRunStats;
    error?: string;
    privacyBlocked?: PrivacyBlockedEvent;
  }> {
    if (typeof Zotero === "undefined") {
      return { ok: false, error: "Zotero host unavailable." };
    }

    const controller = new AbortController();
    this.activeControllers.set(input.requestId, controller);

    try {
      const libraryID = input.libraryID ?? Zotero.Libraries.userLibraryID;
      const uniqueKeys = Array.from(
        new Set(input.itemKeys.map((k) => k.trim()).filter(Boolean)),
      ).slice(0, MAX_CONTROLLED_TAG_BATCH_ITEMS);

      input.onProgress?.("preparing", 0, uniqueKeys.length, "Loading papers & tag taxonomy…");

      const items: Zotero.Item[] = [];
      for (const key of uniqueKeys) {
        const raw = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
        if (!raw || raw.deleted) continue;
        const item = raw.isAttachment?.() || raw.isNote?.() ? (raw.parentItem ?? null) : raw;
        if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) continue;
        if (!items.some((existing) => existing.key === item.key)) {
          items.push(item);
        }
      }

      if (items.length === 0) {
        return { ok: false, error: "No valid Zotero papers were selected for Controlled Auto-Tagging." };
      }

      // Resolve Fast/Cheap route (falls back to active chat profile) unless explicit override provided
      const primaryRoute = paperBriefManager.resolveFastProfile({
        overrideProviderId: input.overrideProviderId,
        overrideModel: input.overrideModel,
        modelsByProvider: input.modelsByProvider,
      });
      const localOptions = paperBriefManager.collectLocalFastOptions(input.modelsByProvider);
      const localFallback = localOptions[0];

      if (!primaryRoute) {
        return {
          ok: false,
          error: "Configure an AI provider in Prism Settings before running Controlled Auto-Tag.",
        };
      }

      // Fail-closed Privacy Guardrail evaluation on every item BEFORE any network call
      const standardItems: Zotero.Item[] = [];
      const protectedItems: Zotero.Item[] = [];
      let samplePrivacyBlocked: PrivacyBlockedEvent | undefined;

      for (const item of items) {
        const privRes = await evaluatePrivacyForZoteroTargets({
          profile: primaryRoute.profile,
          itemKeys: [item.key],
          libraryID,
        });
        if (privRes.decision.allowed) {
          standardItems.push(item);
        } else {
          protectedItems.push(item);
          if (!samplePrivacyBlocked) {
            samplePrivacyBlocked = {
              operation: "chat",
              requestId: input.requestId,
              providerId: primaryRoute.profile.id,
              providerName: primaryRoute.profile.name,
              reason: privRes.decision.reason ?? "protected_item",
              matches: privRes.decision.matches,
              localProviders: localOptions.map((opt) => ({
                id: opt.profileId,
                name: opt.providerName,
                model: opt.model,
              })),
            };
          }
        }
      }

      let localRoute: ReturnType<typeof paperBriefManager.resolveFastProfile> = null;
      if (protectedItems.length > 0 && localFallback) {
        const candidate = paperBriefManager.resolveFastProfile({
          overrideProviderId: localFallback.profileId,
          overrideModel: localFallback.model,
          modelsByProvider: input.modelsByProvider,
        });
        if (candidate && isLocalEndpointUrl(candidate.profile.baseUrl)) {
          localRoute = candidate;
        }
      }

      // If ALL selected papers are protected and no local provider is available, fail closed cleanly
      if (standardItems.length === 0 && !localRoute) {
        return {
          ok: false,
          error: "Controlled Auto-Tag was blocked by Local-Only Privacy Guardrails. Switch to a local provider (Ollama / LM Studio) to tag protected items.",
          privacyBlocked: samplePrivacyBlocked,
        };
      }

      const skippedProtectedCount = localRoute ? 0 : protectedItems.length;
      const taxonomy = this.loadConfig();
      const hasFacets = taxonomy.facets.some((f) => f.tags.length > 0);
      const libraryTopTags = hasFacets
        ? undefined
        : (await this.harvestLibraryTags(libraryID)).tags.slice(0, 100);

      // Extract lightweight evidence snippets (title, abstract, and page 1-2 excerpt when abstract is sparse)
      input.onProgress?.("extracting", 0, items.length, "Extracting paper abstracts & metadata…");
      const buildPaperInput = async (item: Zotero.Item, index: number): Promise<ControlledTagPaperInput> => {
        const title = String(item.getField?.("title") ?? "Untitled").trim() || "Untitled";
        const rawDate = String(item.getField?.("year") || item.getField?.("date") || "").trim();
        const year = rawDate.match(/\b(19|20)\d{2}\b/)?.[0];
        const venue = String(
          item.getField?.("publicationTitle") ||
            item.getField?.("proceedingsTitle") ||
            item.getField?.("conferenceName") ||
            item.getField?.("repository") ||
            "",
        ).trim();
        const abstractSnippet = String(item.getField?.("abstractNote") ?? "").trim();
        const existingTags = (item.getTags?.() ?? [])
          .map((t) => t.tag)
          .filter((t) => Boolean(t) && !t.startsWith("_ai_"));

        let pdfExcerpt: string | undefined;
        // Read first 1-2 PDF pages only when abstract is absent/short so batch tagging stays fast
        if (abstractSnippet.length < 120 && !controller.signal.aborted) {
          try {
            const bundle = await extractPaperBundle(input.win, item, null, [1, 2], {
              maxPages: 2,
              skipPdf2Md: true,
              signal: controller.signal,
            });
            if (bundle?.pages?.length) {
              pdfExcerpt = bundle.pages
                .slice(0, 2)
                .map((p) => p.text)
                .join("\n")
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 1200);
            }
          } catch {
            // Non-fatal PDF excerpt skip
          }
        }

        input.onProgress?.("extracting", index + 1, items.length, title);
        return {
          itemKey: item.key,
          title,
          authors: formatAuthorsShort(item) || undefined,
          year,
          venue: venue || undefined,
          abstractSnippet: abstractSnippet || undefined,
          pdfExcerpt,
          existingTags,
        };
      };

      const standardInputs: ControlledTagPaperInput[] = [];
      const protectedInputs: ControlledTagPaperInput[] = [];
      let extractedIdx = 0;
      for (const item of standardItems) {
        if (controller.signal.aborted) return { ok: false, aborted: true };
        standardInputs.push(await buildPaperInput(item, extractedIdx++));
        if (extractedIdx % 5 === 0) await yieldToUi();
      }
      if (localRoute) {
        for (const item of protectedItems) {
          if (controller.signal.aborted) return { ok: false, aborted: true };
          protectedInputs.push(await buildPaperInput(item, extractedIdx++));
          if (extractedIdx % 5 === 0) await yieldToUi();
        }
      }

      const allValidatedChanges: Array<{
        itemKey: string;
        addTags: string[];
        controlledTags: NonNullable<ApprovalProposal["tagDiffs"]>[number]["controlledTags"];
      }> = [];

      const aggregateStats: ControlledAutoTagRunStats = {
        totalPapers: items.length,
        taggedPapers: 0,
        canonicalCount: 0,
        synonymCount: 0,
        newCandidateCount: 0,
        droppedStrictCount: 0,
        skippedProtectedCount,
        usedFallbackLibraryVocabulary: !hasFacets,
      };
      let totalUsage: TokenUsage | undefined;
      let classifiedCount = 0;
      const totalToClassify = standardInputs.length + protectedInputs.length;
      const usedModels = new Set<string>();
      let firstParseError: string | undefined;

      const runBatchGroup = async (
        batchInputs: ControlledTagPaperInput[],
        route: NonNullable<ReturnType<typeof paperBriefManager.resolveFastProfile>>,
      ) => {
        for (let offset = 0; offset < batchInputs.length; offset += BATCH_CHUNK_SIZE) {
          if (controller.signal.aborted) return;
          const chunk = batchInputs.slice(offset, offset + BATCH_CHUNK_SIZE);
          input.onProgress?.(
            "classifying",
            classifiedCount,
            totalToClassify,
            `Classifying ${classifiedCount + 1}–${Math.min(totalToClassify, classifiedCount + chunk.length)} of ${totalToClassify} via ${route.profile.model}…`,
          );

          const prompts = buildControlledTagPrompt({
            papers: chunk,
            taxonomy,
            libraryTopTags,
            userInstruction: input.userInstruction,
          });

          const streamRes = await streamChatCompletion({
            profile: route.profile,
            apiKey: route.apiKey,
            messages: [
              { role: "system", parts: [{ type: "text", text: prompts.system }] },
              { role: "user", parts: [{ type: "text", text: prompts.user }] },
            ],
            maxOutputTokens: Math.min(4096, Math.max(1200, chunk.length * 360)),
            maxTransientRetries: 2,
            signal: controller.signal,
            runtime: input.runtime,
          });

          usedModels.add(route.profile.model);
          totalUsage = addTokenUsage(totalUsage, streamRes.usage);
          if (streamRes.usage) {
            void usageLedgerManager.recordUsage({
              profile: route.profile,
              usage: streamRes.usage,
            });
          }

          input.onProgress?.("validating", classifiedCount + chunk.length, totalToClassify, "Validating against taxonomy…");
          const validated = validateControlledTagAssignments({
            rawText: streamRes.text || "",
            papers: chunk,
            taxonomy,
            libraryTopTags,
            idPrefix: `ctag-${createUuid().slice(0, 6)}`,
          });
          if (validated.parseError && !firstParseError) {
            firstParseError = validated.parseError;
          }

          aggregateStats.taggedPapers += validated.stats.taggedPapers;
          aggregateStats.canonicalCount += validated.stats.canonicalCount;
          aggregateStats.synonymCount += validated.stats.synonymCount;
          aggregateStats.newCandidateCount += validated.stats.newCandidateCount;
          aggregateStats.droppedStrictCount += validated.stats.droppedStrictCount;

          for (const res of validated.results) {
            allValidatedChanges.push({
              itemKey: res.itemKey,
              addTags: res.addTags,
              controlledTags: res.controlledTags,
            });
          }

          classifiedCount += chunk.length;
        }
      };

      if (standardInputs.length > 0) {
        await runBatchGroup(standardInputs, primaryRoute);
      }
      if (protectedInputs.length > 0 && localRoute) {
        await runBatchGroup(protectedInputs, localRoute);
      }

      if (controller.signal.aborted) {
        return { ok: false, aborted: true };
      }

      const modelLabel = Array.from(usedModels).join(" + ") || primaryRoute.profile.model;
      const markdownSummary = buildControlledAutoTagMarkdownSummary({
        stats: aggregateStats,
        strictMode: taxonomy.strictMode,
        modelLabel,
      });

      if (allValidatedChanges.length === 0) {
        if (firstParseError && aggregateStats.droppedStrictCount === 0) {
          return {
            ok: false,
            error: `${firstParseError} Try retrying or switching to a stronger model.`,
            modelLabel,
            usage: totalUsage,
            stats: aggregateStats,
          };
        }
        return {
          ok: true,
          markdownSummary,
          modelLabel,
          usage: totalUsage,
          stats: aggregateStats,
        };
      }

      input.onProgress?.("staging", totalToClassify, totalToClassify, "Preparing Batch Tag Approval Card…");
      const proposed = await libraryMutationManager.proposeManageTags({
        title: `Controlled Auto-Tag (${allValidatedChanges.length} ${allValidatedChanges.length === 1 ? "paper" : "papers"})`,
        summary: hasFacets
          ? taxonomy.strictMode
            ? "Strict taxonomy mode — only canonical & synonym-mapped tags included."
            : "Grouped by facet — canonical & synonym matches checked; new candidates unchecked by default."
          : "Reusing your existing Zotero library tag vocabulary — new candidates unchecked by default.",
        libraryID,
        changes: allValidatedChanges,
      });

      if (proposed.error && !proposed.proposal) {
        return {
          ok: true,
          markdownSummary: `${markdownSummary}\n\n> ${proposed.error}`,
          modelLabel,
          usage: totalUsage,
          stats: aggregateStats,
        };
      }

      return {
        ok: true,
        proposal: proposed.proposal,
        markdownSummary,
        modelLabel,
        usage: totalUsage,
        stats: aggregateStats,
      };
    } catch (err) {
      if (controller.signal.aborted) {
        return { ok: false, aborted: true };
      }
      return {
        ok: false,
        error: `Controlled Auto-Tag failed: ${formatZoteroError(err)}`,
      };
    } finally {
      this.activeControllers.delete(input.requestId);
    }
  }
}

export const tagTaxonomyManager = new TagTaxonomyManager();
