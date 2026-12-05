/**
 * Host Manager for Structured Research Extraction Tables & Export Pipelines (Epic 9: FR-9.1 & FR-9.2).
 * - Resolves Zotero collections, selected library items, or active paper
 * - Runs batched, cancellable LLM extraction with per-cell page citations (using Fast or Active model)
 * - Exports tables & literature review drafts via native Zotero FilePicker to CSV, XLSX, Markdown, or DOCX
 */

import {
  buildCustomSelectionLabel,
  buildExtractionPromptForPaper,
  createEmptyExtractionHistoryStore,
  deleteExtractionHistoryEntry,
  exportExtractionTableToCsv,
  exportExtractionTableToMarkdown,
  exportExtractionTableToXlsx,
  exportLiteratureReviewToDocx,
  MAX_EXTRACTION_PAPERS,
  parseExtractionHistoryStore,
  parseExtractionModelResponseDetailed,
  renameExtractionHistoryEntry,
  selectExtractionPagesForPaper,
  sortExtractionHistorySummaries,
  summarizeExtractionTable,
  togglePinExtractionHistoryEntry,
  upsertExtractionHistory,
  type ExtractionHistoryStoreData,
} from "../core/extraction";
import {
  buildCollectionPaths,
  getDescendantCollectionKeys,
  resolveCollectionReferences,
} from "../core/libraryMutations";
import {
  formatCompactModelName,
  lookupModelContextWindow,
  resolveApiStyle,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import {
  materializeProfileWithModel,
  parseTaskRouteValue,
  resolveProviderForTask,
} from "../core/providers/routing";
import { redactSecrets } from "../core/redact";
import type {
  CitationAnchor,
  ExtractionCatalogSnapshot,
  ExtractionColumn,
  ExtractionExportFormat,
  ExtractionHistorySummary,
  ExtractionPaperItem,
  ExtractionRow,
  ExtractionSourceOption,
  ExtractionTableState,
  PrivacyBlockedEvent,
  ProviderProfile,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import {
  PRISM_BRIEF_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { detectReadingContext } from "./contextDetector";
import { logger } from "./logger";
import { extractPaperBundle } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import { getLocalProfileDir, promptSaveFileCrossVersion } from "./zoteroDbHelpers";

const EXTRACTION_HISTORY_FILENAME = "extraction-history.v1.json";

interface GlobalIoUtils {
  readUTF8: (path: string) => Promise<string>;
  writeUTF8: (path: string, data: string) => Promise<number>;
  exists: (path: string) => Promise<boolean>;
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

function isInternalItem(item: Zotero.Item): boolean {
  try {
    return Boolean(
      item.hasTag?.(PRISM_CHAT_STORE_TAG) ||
        item.hasTag?.(PRISM_CHAT_MEDIA_TAG) ||
        item.hasTag?.(PRISM_WORKSPACE_TAG) ||
        item.hasTag?.(PRISM_BRIEF_TAG),
    );
  } catch {
    return false;
  }
}

function summarizeAuthors(item: Zotero.Item): string {
  try {
    return (item.getCreators?.() ?? [])
      .map((c) => [c.firstName, c.lastName].filter(Boolean).join(" ").trim())
      .filter(Boolean)
      .join(", ");
  } catch {
    return "";
  }
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "prism-extraction"
  );
}

async function promptSaveFile(
  win: Window,
  options: {
    title: string;
    defaultFileName: string;
    defaultExtension: string;
    filterLabel: string;
    filterPattern: string;
    data: string | Uint8Array;
  },
): Promise<{ ok: boolean; message: string }> {
  const res = await promptSaveFileCrossVersion(win, options);
  return { ok: res.ok, message: res.message };
}

class ExtractionManager {
  private activeAbort: AbortController | null = null;
  private latestTable: ExtractionTableState | null = null;
  private historyStore: ExtractionHistoryStoreData | null = null;
  private historyLoadPromise: Promise<ExtractionHistoryStoreData> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  private getHistoryPath(): string | null {
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!pathUtils || !profileDir) return null;
    return pathUtils.join(profileDir, "prism-cache", EXTRACTION_HISTORY_FILENAME);
  }

  private async ensureHistoryLoaded(): Promise<ExtractionHistoryStoreData> {
    if (this.historyStore) return this.historyStore;
    if (this.historyLoadPromise) return this.historyLoadPromise;

    this.historyLoadPromise = (async () => {
      const io = getIoUtils();
      const filePath = this.getHistoryPath();
      if (io && filePath) {
        try {
          if (await io.exists(filePath)) {
            const raw = await io.readUTF8(filePath);
            this.historyStore = parseExtractionHistoryStore(JSON.parse(raw));
            return this.historyStore;
          }
        } catch (err) {
          logger.debug(`Failed loading extraction history, starting fresh: ${String(err)}`);
        }
      }
      this.historyStore = createEmptyExtractionHistoryStore();
      return this.historyStore;
    })();

    try {
      return await this.historyLoadPromise;
    } finally {
      this.historyLoadPromise = null;
    }
  }

  private async persistHistoryNow(): Promise<void> {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    const store = this.historyStore;
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    const filePath = this.getHistoryPath();
    if (!store || !io || !pathUtils || !profileDir || !filePath) return;

    try {
      const cacheDir = pathUtils.join(profileDir, "prism-cache");
      await io.makeDirectory(cacheDir, { ignoreExisting: true, createAncestors: true });
      await io.writeUTF8(filePath, JSON.stringify(store));
    } catch (err) {
      logger.debug(`Failed persisting extraction history: ${String(err)}`);
    }
  }

  private schedulePersistHistory(): void {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persistHistoryNow();
    }, 350);
  }

  public getHistorySummariesSync(): ExtractionHistorySummary[] {
    const store = this.historyStore ?? createEmptyExtractionHistoryStore();
    const pinnedSet = new Set(store.pinnedIds);
    const summaries = store.tables.map((t) =>
      summarizeExtractionTable(
        this.latestTable && this.latestTable.id === t.id ? this.latestTable : t,
        pinnedSet.has(t.id),
      ),
    );
    if (this.latestTable && !store.tables.some((t) => t.id === this.latestTable!.id)) {
      summaries.unshift(summarizeExtractionTable(this.latestTable, false));
    }
    return sortExtractionHistorySummaries(summaries);
  }

  public async listHistorySummaries(): Promise<ExtractionHistorySummary[]> {
    await this.ensureHistoryLoaded();
    return this.getHistorySummariesSync();
  }

  public async getHistoryTable(id: string): Promise<ExtractionTableState | null> {
    const store = await this.ensureHistoryLoaded();
    if (this.latestTable && this.latestTable.id === id) {
      return this.latestTable;
    }
    const found = store.tables.find((t) => t.id === id) ?? null;
    if (found) {
      this.latestTable = { ...found, rows: found.rows.map((r) => ({ ...r })) };
      return this.latestTable;
    }
    return null;
  }

  public async renameHistoryTable(
    id: string,
    title: string,
  ): Promise<{
    ok: boolean;
    table?: ExtractionTableState;
    summaries: ExtractionHistorySummary[];
  }> {
    const store = await this.ensureHistoryLoaded();
    const res = renameExtractionHistoryEntry(store, id, title);
    if (!res.updated) {
      return { ok: false, summaries: this.getHistorySummariesSync() };
    }
    this.historyStore = res.store;
    if (this.latestTable?.id === id) {
      this.latestTable = { ...res.updated, rows: res.updated.rows.map((r) => ({ ...r })) };
    }
    await this.persistHistoryNow();
    return {
      ok: true,
      table: res.updated,
      summaries: this.getHistorySummariesSync(),
    };
  }

  public async togglePinHistoryTable(id: string): Promise<ExtractionHistorySummary[]> {
    const store = await this.ensureHistoryLoaded();
    this.historyStore = togglePinExtractionHistoryEntry(store, id);
    await this.persistHistoryNow();
    return this.getHistorySummariesSync();
  }

  public async deleteHistoryTable(id: string): Promise<{
    summaries: ExtractionHistorySummary[];
    deletedActive: boolean;
  }> {
    const store = await this.ensureHistoryLoaded();
    this.historyStore = deleteExtractionHistoryEntry(store, id);
    const deletedActive = this.latestTable?.id === id;
    if (deletedActive) {
      this.latestTable = null;
    }
    await this.persistHistoryNow();
    return {
      summaries: this.getHistorySummariesSync(),
      deletedActive,
    };
  }

  public async clearHistory(): Promise<ExtractionHistorySummary[]> {
    await this.ensureHistoryLoaded();
    const runningTable = this.latestTable?.running ? this.latestTable : null;
    this.historyStore = runningTable
      ? upsertExtractionHistory(createEmptyExtractionHistoryStore(), runningTable)
      : createEmptyExtractionHistoryStore();
    if (!runningTable) {
      this.latestTable = null;
    }
    await this.persistHistoryNow();
    return this.getHistorySummariesSync();
  }

  public getLatestTable(): ExtractionTableState | null {
    return this.latestTable;
  }

  public cancelActiveRun(): void {
    try {
      this.activeAbort?.abort();
    } catch {
      // Ignore abort errors
    }
    this.activeAbort = null;
  }

  /**
   * Lists selectable sources (Current Selection, Active Paper, and all user Collections) (`FR-9.1`).
   */
  public listSources(win: Window): ExtractionSourceOption[] {
    if (typeof Zotero === "undefined") return [];
    const out: ExtractionSourceOption[] = [];
    const ctx = detectReadingContext(win);

    try {
      const zWin = win as Window & {
        ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] };
      };
      const selected = (zWin.ZoteroPane?.getSelectedItems?.() ?? []).filter(
        (it) => it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it),
      );
      if (selected.length > 0) {
        out.push({
          id: "selected",
          kind: "selected",
          label: `Selected Papers in Library (${selected.length})`,
          paperCount: selected.length,
        });
      }
    } catch {
      // Non-fatal
    }

    if (ctx.itemKey && ctx.title) {
      out.push({
        id: `active:${ctx.itemKey}`,
        kind: "active",
        key: ctx.itemKey,
        label: `Active Paper: ${ctx.title.slice(0, 40)}${ctx.title.length > 40 ? "…" : ""}`,
        paperCount: 1,
      });
    }

    try {
      const libraryID = ctx.libraryID ?? Zotero.Libraries.userLibraryID;
      const cols = (Zotero.Collections.getByLibrary(libraryID, true) ?? []).filter(
        (col) => Boolean(col && !col.deleted),
      );
      const colByKey = new Map(cols.map((col) => [col.key, col]));
      const rawCols = cols.map((col) => {
        const parentCol = col.parentID ? Zotero.Collections.get(col.parentID) : false;
        return {
          key: col.key,
          name: col.name,
          parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
        };
      });
      const resolvedPaths = buildCollectionPaths(rawCols).sort((a, b) =>
        a.path.localeCompare(b.path),
      );
      for (const colMeta of resolvedPaths) {
        const descendantKeys = getDescendantCollectionKeys(colMeta.key, rawCols);
        const seenIds = new Set<number>();
        for (const ck of descendantKeys) {
          const targetCol = colByKey.get(ck);
          if (!targetCol) continue;
          for (const it of targetCol.getChildItems?.(false) ?? []) {
            if (it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it)) {
              seenIds.add(it.id);
            }
          }
        }
        if (seenIds.size > 0) {
          out.push({
            id: `col:${colMeta.key}`,
            kind: "collection",
            key: colMeta.key,
            label: `${colMeta.path} (${seenIds.size})`,
            paperCount: seenIds.size,
          });
        }
      }
    } catch {
      // Non-fatal
    }

    return out;
  }

  /**
   * Builds the full selectable paper catalog for the standalone Extraction Matrix window,
   * including hierarchical collection memberships, PDF attachment detection, Zotero selection,
   * and active reader/library paper metadata so users can freely pick any 2+ papers to compare.
   */
  public async buildCatalog(win: Window): Promise<ExtractionCatalogSnapshot> {
    const sources = this.listSources(win);
    if (typeof Zotero === "undefined") {
      return {
        papers: [],
        sources,
        selectedItemKeys: [],
        activeItemKey: null,
        totalLibraryCount: 0,
      };
    }

    const ctx = detectReadingContext(win);
    const libraryID = ctx.libraryID ?? Zotero.Libraries.userLibraryID;
    const selectedItemKeys: string[] = [];
    const selectedKeySet = new Set<string>();

    try {
      const zWin = win as Window & {
        ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] };
      };
      for (const it of zWin.ZoteroPane?.getSelectedItems?.() ?? []) {
        if (!it || it.deleted || isInternalItem(it)) continue;
        const regular = it.isAttachment?.() && it.parentItem ? it.parentItem : it;
        if (regular && !regular.deleted && regular.isRegularItem?.() && !selectedKeySet.has(regular.key)) {
          selectedKeySet.add(regular.key);
          selectedItemKeys.push(regular.key);
        }
      }
    } catch {
      // Non-fatal
    }

    // Build collection ID -> key and key -> ancestor keys maps for hierarchical filtering
    const colIdToKey = new Map<number, string>();
    const colKeyToParentKey = new Map<string, string | undefined>();
    try {
      const cols = (Zotero.Collections.getByLibrary(libraryID, true) ?? []).filter(
        (col) => Boolean(col && !col.deleted),
      );
      for (const col of cols) {
        colIdToKey.set(col.id, col.key);
      }
      for (const col of cols) {
        const parentKey = col.parentID ? colIdToKey.get(col.parentID) : undefined;
        colKeyToParentKey.set(col.key, parentKey);
      }
    } catch {
      // Non-fatal
    }

    const expandCollectionAncestors = (directIds: number[]): string[] => {
      const keys = new Set<string>();
      for (const cid of directIds) {
        let curKey = colIdToKey.get(cid);
        let guard = 0;
        while (curKey && guard < 16) {
          keys.add(curKey);
          curKey = colKeyToParentKey.get(curKey);
          guard += 1;
        }
      }
      return Array.from(keys);
    };

    const regularItems: Zotero.Item[] = [];
    try {
      const itemsApi = Zotero.Items as unknown as {
        getAll?: (
          libId: number,
          onlyTopLevel?: boolean,
          includeDeleted?: boolean,
          asIDs?: boolean,
        ) => Promise<Array<Zotero.Item | number>>;
      };
      const rawItems =
        typeof itemsApi?.getAll === "function"
          ? await itemsApi.getAll(libraryID, true, false, false)
          : [];
      for (const entry of rawItems) {
        const item = typeof entry === "number" ? Zotero.Items.get(entry) : entry;
        if (!item || typeof item !== "object" || item.deleted) continue;
        if (!item.isRegularItem?.() || isInternalItem(item)) continue;
        regularItems.push(item);
      }
    } catch {
      // Non-fatal
    }

    const totalLibraryCount = regularItems.length;

    // Sort: Zotero-selected first, active paper next, then newest modified/added
    const activeKey = ctx.itemKey ?? null;
    const itemSortStamp = (item: Zotero.Item): number => {
      try {
        const modified = String(item.getField?.("dateModified") ?? item.dateModified ?? "");
        const added = String(item.getField?.("dateAdded") ?? item.dateAdded ?? "");
        const ts = Date.parse(modified || added);
        return Number.isFinite(ts) ? ts : 0;
      } catch {
        return 0;
      }
    };

    const sortedItems = [...regularItems].sort((a, b) => {
      const aSel = selectedKeySet.has(a.key) ? 1 : 0;
      const bSel = selectedKeySet.has(b.key) ? 1 : 0;
      if (aSel !== bSel) return bSel - aSel;
      const aAct = activeKey && a.key === activeKey ? 1 : 0;
      const bAct = activeKey && b.key === activeKey ? 1 : 0;
      if (aAct !== bAct) return bAct - aAct;
      return itemSortStamp(b) - itemSortStamp(a);
    });

    const cappedItems = sortedItems.slice(0, 1500);

    // Batch-hydrate child attachment IDs so `hasPdf` & `attachmentKey` are fast and reliable
    const allAttIds = Array.from(
      new Set(
        cappedItems.flatMap((it) =>
          (it.getAttachments?.() ?? []).filter(
            (id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0,
          ),
        ),
      ),
    );
    const hydratedAttachments = new Map<number, Zotero.Item>();
    if (allAttIds.length > 0) {
      const itemsApi = Zotero.Items as unknown as {
        getAsync?: (ids: number[]) => Promise<Zotero.Item[]>;
      };
      if (typeof itemsApi.getAsync === "function") {
        try {
          const loaded = await itemsApi.getAsync(allAttIds);
          if (Array.isArray(loaded)) {
            for (const att of loaded) {
              if (att && typeof att === "object" && typeof att.id === "number") {
                hydratedAttachments.set(att.id, att);
              }
            }
          }
        } catch {
          // Fall back to synchronous Zotero.Items.get
        }
      }
    }

    const papers: ExtractionPaperItem[] = cappedItems.map((item) => {
      const title = String(item.getField?.("title") ?? "Untitled").trim() || "Untitled";
      const rawDate = String(item.getField?.("date") ?? "");
      const year = rawDate.match(/\b(19|20)\d{2}\b/)?.[0];

      let venue: string | undefined;
      for (const field of [
        "publicationTitle",
        "proceedingsTitle",
        "conferenceName",
        "bookTitle",
        "publisher",
      ]) {
        try {
          const val = String(item.getField?.(field) ?? "").trim();
          if (val) {
            venue = val;
            break;
          }
        } catch {
          // Field unsupported by this item type
        }
      }

      let attachmentKey: string | undefined;
      try {
        for (const attId of item.getAttachments?.() ?? []) {
          const att = hydratedAttachments.get(attId) ?? Zotero.Items.get(attId);
          if (
            att &&
            !att.deleted &&
            (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")
          ) {
            attachmentKey = att.key;
            break;
          }
        }
      } catch {
        // Ignore attachment scan failure
      }

      let tags: string[] = [];
      try {
        tags = (item.getTags?.() ?? [])
          .map((tObj) => (typeof tObj === "string" ? tObj : String(tObj?.tag ?? "")).trim())
          .filter((tg) => Boolean(tg) && !tg.startsWith("_ai_"));
      } catch {
        // Keep empty tags on metadata read failure
      }

      let collectionKeys: string[] = [];
      try {
        const directColIds = (item.getCollections?.() ?? []).filter(
          (id): id is number => typeof id === "number",
        );
        collectionKeys = expandCollectionAncestors(directColIds);
      } catch {
        // Keep empty collectionKeys on metadata read failure
      }

      return {
        itemKey: item.key,
        title,
        authorsSummary: summarizeAuthors(item),
        year,
        venue,
        tags,
        collectionKeys,
        hasPdf: Boolean(attachmentKey),
        attachmentKey,
        isZoteroSelected: selectedKeySet.has(item.key),
        isActivePaper: Boolean(activeKey && item.key === activeKey),
      };
    });

    return {
      papers,
      sources,
      selectedItemKeys,
      activeItemKey: activeKey,
      totalLibraryCount,
    };
  }

  private async resolveTargetPapers(
    win: Window,
    sourceKind: "items" | "collection" | "selected" | "active",
    sourceKey?: string,
    itemKeys?: string[],
  ): Promise<{ papers: Zotero.Item[]; label: string }> {
    const ctx = detectReadingContext(win);
    const libraryID = ctx.libraryID ?? Zotero.Libraries.userLibraryID;
    const papers: Zotero.Item[] = [];
    let label = "Selected Papers";

    if (sourceKind === "items" && Array.isArray(itemKeys) && itemKeys.length > 0) {
      const seenKeys = new Set<string>();
      for (const rawKey of itemKeys) {
        const key = String(rawKey ?? "").trim();
        if (!key || seenKeys.has(key)) continue;
        seenKeys.add(key);
        try {
          let it = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
          if (!it && libraryID !== Zotero.Libraries.userLibraryID) {
            it = await Zotero.Items.getByLibraryAndKeyAsync(Zotero.Libraries.userLibraryID, key);
          }
          if (!it || it.deleted || isInternalItem(it)) continue;
          const regular = it.isAttachment?.() && it.parentItem ? it.parentItem : it;
          if (regular && !regular.deleted && regular.isRegularItem?.() && !isInternalItem(regular)) {
            if (!papers.some((p) => p.key === regular.key)) {
              papers.push(regular);
            }
          }
        } catch {
          // Ignore missing/unresolvable item key
        }
        if (papers.length >= MAX_EXTRACTION_PAPERS) break;
      }
      label = buildCustomSelectionLabel(
        papers.map((p) => String(p.getField?.("title") ?? "Untitled")),
      );
      return { papers, label };
    }

    if (sourceKind === "collection" && sourceKey) {
      const allCols = (Zotero.Collections.getByLibrary(libraryID, true) ?? []).filter(
        (c) => Boolean(c && !c.deleted),
      );
      const colByKey = new Map(allCols.map((c) => [c.key, c]));
      const rawCols = allCols.map((c) => {
        const parentCol = c.parentID ? Zotero.Collections.get(c.parentID) : false;
        return {
          key: c.key,
          name: c.name,
          parentKey: parentCol && typeof parentCol === "object" ? parentCol.key : undefined,
        };
      });
      let col = Zotero.Collections.getByLibraryAndKey(libraryID, sourceKey);
      if (!col || typeof col !== "object") {
        const resolved = resolveCollectionReferences([sourceKey.trim()], rawCols, {
          createIfMissing: false,
        });
        const matchedKey = resolved.matched[0]?.key;
        if (matchedKey) {
          col = colByKey.get(matchedKey) ?? Zotero.Collections.getByLibraryAndKey(libraryID, matchedKey);
        }
      }
      if (col && typeof col === "object") {
        const pathByKey = new Map(buildCollectionPaths(rawCols).map((c) => [c.key, c.path]));
        label = `Collection: ${pathByKey.get(col.key) ?? col.name}`;
        const descendantKeys = getDescendantCollectionKeys(col.key, rawCols);
        const seenIds = new Set<number>();
        for (const ck of descendantKeys) {
          const targetCol = colByKey.get(ck) ?? Zotero.Collections.getByLibraryAndKey(libraryID, ck);
          if (!targetCol || typeof targetCol !== "object") continue;
          for (const it of targetCol.getChildItems?.(false) ?? []) {
            if (!it || it.deleted || !it.isRegularItem?.() || isInternalItem(it)) continue;
            if (seenIds.has(it.id)) continue;
            seenIds.add(it.id);
            papers.push(it);
          }
        }
      }
    } else if (sourceKind === "selected") {
      const zWin = win as Window & {
        ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] };
      };
      for (const it of zWin.ZoteroPane?.getSelectedItems?.() ?? []) {
        if (it && !it.deleted && it.isRegularItem?.() && !isInternalItem(it)) {
          papers.push(it);
        }
      }
      label = `Selected Papers (${papers.length})`;
    } else if (sourceKind === "active") {
      const targetKey = sourceKey || ctx.itemKey;
      if (targetKey) {
        const it = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, targetKey);
        if (it && !it.deleted && !isInternalItem(it)) {
          const regular = it.isAttachment?.() && it.parentItem ? it.parentItem : it;
          papers.push(regular);
          label = String(regular.getField?.("title") ?? "Active Paper");
        }
      }
    }

    return { papers: papers.slice(0, MAX_EXTRACTION_PAPERS), label };
  }

  /**
   * Resolves the concrete LLM profile + model for matrix extraction:
   * - When the user explicitly selects a model (`modelRoute` = `"profileId::modelId"` or legacy
   *   `providerId`), ALWAYS honor that exact provider & model directly without letting
   *   `taskRouting.fast` override the user's choice.
   * - When left on Auto (empty), resolve via the `"fast"` task route (falling back to active chat).
   */
  private resolveExtractionProfile(request: {
    modelRoute?: string;
    providerId?: string;
  }): ProviderProfile | null {
    const rawOverride = (request.modelRoute ?? request.providerId ?? "").trim();
    if (rawOverride) {
      const parsed = parseTaskRouteValue(rawOverride);
      if (parsed) {
        const base = providerStore.getProfile(parsed.profileId);
        if (base) {
          return materializeProfileWithModel(base, parsed.model);
        }
      }
      const direct = providerStore.getProfile(rawOverride);
      if (direct) {
        return direct;
      }
    }

    const summaries = providerStore.listSummaries();
    const routing = providerStore.getTaskRouting();
    const cachedModels = providerStore.getCachedModelsByProvider();
    const activeId = providerStore.getActiveProviderId();
    const resolvedTask = resolveProviderForTask("fast", summaries, activeId, routing, cachedModels);
    const resolvedBase = resolvedTask.profile
      ? providerStore.getProfile(resolvedTask.profile.id)
      : null;
    return (
      (resolvedBase && resolvedTask.profile
        ? materializeProfileWithModel(resolvedBase, resolvedTask.profile.model)
        : null) ?? (activeId ? providerStore.getProfile(activeId) : null)
    );
  }

  /**
   * Extracts structured JSON cells for one paper row using context-aware full-paper / priority page
   * selection, full native output token headroom (never choking reasoning models at 4096 tokens),
   * resilient JSON repair, an automatic 1-shot retry on empty/unparseable output, and honest
   * error reporting so failed parses are never silently marked `✓ Done` with "Not reported".
   */
  private async extractSinglePaperRow(options: {
    win: Window;
    paper: Zotero.Item;
    row: ExtractionRow;
    columns: ExtractionColumn[];
    columnQueryTerms: string;
    profile: ProviderProfile;
    apiKey: string;
    contextWindowTokens: number;
    reasoningEffort: import("../core/types").ReasoningEffort | undefined;
    signal: AbortSignal;
    runtime: ProviderRuntime;
  }): Promise<void> {
    const {
      win,
      paper,
      row,
      columns,
      columnQueryTerms,
      profile,
      apiKey,
      contextWindowTokens,
      reasoningEffort,
      signal,
      runtime,
    } = options;

    const bundle = await extractPaperBundle(win, paper);
    const relevantPages = selectExtractionPagesForPaper(bundle.pages, columnQueryTerms, {
      contextWindowTokens,
    });
    const resolvedAttachmentKey = bundle.attachmentKey ?? row.attachmentKey;
    if (resolvedAttachmentKey) {
      row.attachmentKey = resolvedAttachmentKey;
    }
    if (relevantPages.length === 0) {
      row.status = "error";
      row.error = "No readable text pages were extracted from this paper.";
      return;
    }
    const validPages = new Set(relevantPages.map((p) => p.pageNumber));

    const runAttempt = async (strictRetry: boolean) => {
      const prompt = buildExtractionPromptForPaper({
        paperTitle: row.paperTitle,
        authorsSummary: row.authorsSummary,
        year: row.year,
        venue: row.venue,
        pages: relevantPages,
        columns,
        strictRetry,
      });

      const res = await streamChatCompletion({
        profile,
        apiKey,
        messages: [
          { role: "system", parts: [{ type: "text", text: prompt.system }] },
          { role: "user", parts: [{ type: "text", text: prompt.user }] },
        ],
        reasoningEffort,
        maxTransientRetries: 2,
        // Omit tight `maxOutputTokens` cap so reasoning/thinking models (e.g. DeepSeek Flash,
        // Gemini 3, Claude Opus, GPT-5+) never exhaust output tokens during thinking before
        // emitting the structured JSON payload.
        signal,
        runtime,
      });

      if (res.usage) {
        void usageLedgerManager.recordUsage({
          profile,
          usage: res.usage,
          kind: "extraction",
        });
      }
      return res;
    };

    let res = await runAttempt(false);
    if (res.aborted || signal.aborted) {
      row.status = "error";
      row.error = "Cancelled";
      return;
    }

    let parsed = parseExtractionModelResponseDetailed(res.text, columns, {
      itemKey: row.itemKey,
      attachmentKey: resolvedAttachmentKey,
      validPages,
    });

    // Automatic 1-shot corrective retry if JSON parsing failed OR truncated partial recovery dropped columns
    if (
      (!parsed.parsedOk || (parsed.recoveredFromPartial && parsed.matchedColumns < columns.length)) &&
      !signal.aborted
    ) {
      logger.debug(
        `Matrix extraction parse miss for "${row.paperTitle}" (${profile.model}; empty=${parsed.emptyResponse}, partial=${parsed.recoveredFromPartial}, matched=${parsed.matchedColumns}/${columns.length}, stop=${res.stopReason ?? "none"}) — retrying once with strict JSON reminder.`,
      );
      const retryRes = await runAttempt(true);
      if (retryRes.aborted || signal.aborted) {
        row.status = "error";
        row.error = "Cancelled";
        return;
      }
      const retryParsed = parseExtractionModelResponseDetailed(retryRes.text, columns, {
        itemKey: row.itemKey,
        attachmentKey: resolvedAttachmentKey,
        validPages,
      });
      // Keep whichever attempt successfully parsed more columns (prefer non-partial full parse on tie)
      if (
        !parsed.parsedOk ||
        (retryParsed.parsedOk &&
          (retryParsed.matchedColumns > parsed.matchedColumns ||
            (retryParsed.matchedColumns === parsed.matchedColumns && !retryParsed.recoveredFromPartial)))
      ) {
        res = retryRes;
        parsed = retryParsed;
      }
    }

    if (parsed.parsedOk) {
      row.cells = parsed.cells;
      row.error = undefined;
      row.status = "done";
      return;
    }

    // Never silently stamp `done` with fake "Not reported" cells when JSON parsing failed!
    row.status = "error";
    if (parsed.emptyResponse && res.reasoning.trim()) {
      row.error =
        "Model spent its output on hidden reasoning without returning JSON. Try switching to another model.";
    } else if (parsed.emptyResponse) {
      row.error = "Model returned an empty response. Click Retry or try another model.";
    } else {
      const stopNote = res.stopReason ? ` (stop: ${res.stopReason})` : "";
      row.error = `Could not parse structured JSON from model output${stopNote}. Click Retry or try another model.`;
    }
    logger.debug(
      `Matrix extraction failed for "${row.paperTitle}" using ${profile.model}: ${row.error} | preview="${redactSecrets(res.text.slice(0, 180))}"`,
    );
  }

  /**
   * Executes batched LLM research extraction with per-cell source citations (`FR-9.1`).
   */
  public async runBatchExtraction(
    win: Window,
    request: {
      sourceKind: "items" | "collection" | "selected" | "active";
      sourceKey?: string;
      sourceLabel?: string;
      itemKeys?: string[];
      columns: ExtractionColumn[];
      providerId?: string;
      modelRoute?: string;
    },
    runtime: ProviderRuntime,
    onUpdate: (table: ExtractionTableState) => void,
    onPrivacyBlocked?: (blocked: PrivacyBlockedEvent) => void,
    onHistoryChange?: (summaries: ExtractionHistorySummary[]) => void,
  ): Promise<ExtractionTableState> {
    this.cancelActiveRun();
    await this.ensureHistoryLoaded();
    const controller = new win.AbortController();
    this.activeAbort = controller;

    const cleanCols = request.columns
      .map((c, idx) => ({
        id: c.id.trim() || `col-${idx + 1}`,
        name: c.name.trim() || `Column ${idx + 1}`,
        instruction: c.instruction.trim() || c.name.trim(),
      }))
      .slice(0, 12);

    const { papers, label } = await this.resolveTargetPapers(
      win,
      request.sourceKind,
      request.sourceKey,
      request.itemKeys,
    );

    const now = Date.now();
    // Batch-hydrate all candidate child attachments so unloaded items resolve their PDF attachmentKey reliably
    const allAttachmentIds = Array.from(
      new Set(
        papers.flatMap((paper) =>
          (paper.getAttachments?.() ?? []).filter(
            (id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0,
          ),
        ),
      ),
    );
    const hydratedAttachments = new Map<number, Zotero.Item>();
    if (allAttachmentIds.length > 0) {
      const itemsApi = Zotero.Items as unknown as {
        getAsync?: (ids: number[]) => Promise<Zotero.Item[]>;
      };
      if (typeof itemsApi.getAsync === "function") {
        try {
          const loaded = await itemsApi.getAsync(allAttachmentIds);
          if (Array.isArray(loaded)) {
            for (const att of loaded) {
              if (att && typeof att === "object" && typeof att.id === "number") {
                hydratedAttachments.set(att.id, att);
              }
            }
          }
        } catch {
          // Fall back to synchronous lookup below
        }
      }
    }

    const rows: ExtractionRow[] = papers.map((paper) => {
      const rawDate = String(paper.getField?.("date") ?? "");
      const year = rawDate.match(/\b(19|20)\d{2}\b/)?.[0];
      const attIds = paper.getAttachments?.() ?? [];
      let attachmentKey: string | undefined;
      for (const id of attIds) {
        const att = hydratedAttachments.get(id) ?? Zotero.Items.get(id);
        if (att && !att.deleted && (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")) {
          attachmentKey = att.key;
          break;
        }
      }
      let venue: string | undefined;
      for (const field of ["publicationTitle", "proceedingsTitle", "conferenceName", "bookTitle", "publisher"]) {
        try {
          const val = String(paper.getField?.(field) ?? "").trim();
          if (val) {
            venue = val;
            break;
          }
        } catch {
          // Field not valid on this Zotero itemType
        }
      }
      return {
        itemKey: paper.key,
        attachmentKey,
        paperTitle: String(paper.getField?.("title") ?? "Untitled").trim(),
        authorsSummary: summarizeAuthors(paper),
        year,
        venue,
        doi: String(paper.getField?.("DOI") ?? "").trim() || undefined,
        status: "pending",
        cells: {},
      };
    });

    const profile = this.resolveExtractionProfile(request);
    const modelLabel = profile
      ? `${profile.name} · ${formatCompactModelName(profile.model)}`
      : undefined;

    const finalLabel = request.sourceLabel?.trim() || label;
    const table: ExtractionTableState = {
      id: `ext-${createUuid().slice(0, 10)}`,
      title: `Research Extraction — ${finalLabel}`,
      sourceLabel: finalLabel,
      modelLabel,
      columns: cleanCols,
      rows,
      running: true,
      completedCount: 0,
      totalCount: rows.length,
      createdAt: now,
      updatedAt: now,
    };

    const emit = (persistImmediate = false) => {
      table.updatedAt = Date.now();
      this.latestTable = { ...table, rows: table.rows.map((r) => ({ ...r })) };
      if (this.latestTable.rows.length > 0 && this.historyStore) {
        this.historyStore = upsertExtractionHistory(this.historyStore, this.latestTable);
        if (persistImmediate) {
          void this.persistHistoryNow();
        } else {
          this.schedulePersistHistory();
        }
        onHistoryChange?.(this.getHistorySummariesSync());
      }
      onUpdate(this.latestTable);
    };

    if (!profile || cleanCols.length === 0 || rows.length === 0) {
      table.running = false;
      for (const r of table.rows) {
        r.status = "error";
        r.error = !profile
          ? "Configure an active LLM provider in Prism Settings first."
          : "No papers or extraction columns selected.";
      }
      emit();
      return this.latestTable!;
    }

    // FR-14.2 & NFR-8: Enforce Local-Only Privacy Guardrail BEFORE any extraction network calls
    const privacyCheck = await evaluatePrivacyForZoteroTargets({
      profile,
      items: papers,
      touchedCollectionKeys:
        request.sourceKind === "collection" && request.sourceKey ? [request.sourceKey] : [],
    });
    if (!privacyCheck.decision.allowed) {
      table.running = false;
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
      onPrivacyBlocked?.({
        operation: "extraction",
        providerId: profile.id,
        providerName: profile.name,
        reason: privacyCheck.decision.reason ?? "protected_item",
        matches: privacyCheck.decision.matches,
        localProviders: privacyCheck.localProviders,
        retryContext: {
          extractionRequest: {
            sourceKind: request.sourceKind,
            sourceKey: request.sourceKey,
            sourceLabel: request.sourceLabel,
            itemKeys: request.itemKeys,
            columns: cleanCols,
            modelRoute: request.modelRoute,
          },
        },
      });
      return this.latestTable ?? table;
    }

    const apiKey = providerStore.resolveApiKey(profile.id);
    if (profile.apiKeyRequired !== false && !apiKey) {
      table.running = false;
      for (const r of table.rows) {
        r.status = "error";
        r.error = `No API key saved for "${profile.name}".`;
      }
      emit();
      return this.latestTable!;
    }

    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const caps = resolveModelCapabilities(
      profile.category,
      apiStyle,
      profile.model,
      profile.reasoningEffortsOverride,
      profile.baseUrl,
      profile.capabilitiesOverride,
      lookupModelContextWindow(profile.modelContextWindows, profile.model),
    );
    const effort = caps.reasoningEfforts.includes("off")
      ? "off"
      : caps.reasoningEfforts.includes("minimal")
        ? "minimal"
        : caps.reasoningEfforts.includes("low")
          ? "low"
          : undefined;

    emit();

    const columnQueryTerms = cleanCols.map((c) => `${c.name} ${c.instruction}`).join(" ");
    const CONCURRENCY = 2;
    let nextIdx = 0;

    const worker = async () => {
      while (nextIdx < papers.length && !controller.signal.aborted) {
        const idx = nextIdx++;
        const paper = papers[idx]!;
        const row = table.rows[idx]!;
        row.status = "extracting";
        row.error = undefined;
        emit();

        try {
          await this.extractSinglePaperRow({
            win,
            paper,
            row,
            columns: cleanCols,
            columnQueryTerms,
            profile,
            apiKey,
            contextWindowTokens: caps.contextWindow,
            reasoningEffort: effort,
            signal: controller.signal,
            runtime,
          });
        } catch (err) {
          row.status = "error";
          row.error = redactSecrets(err instanceof Error ? err.message : String(err));
        }

        table.completedCount += 1;
        emit();
      }
    };

    try {
      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, papers.length) }, () => worker()),
      );
    } finally {
      table.running = false;
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
      emit(true);
    }

    return this.latestTable!;
  }

  /**
   * Re-runs extraction for a single paper row inside an existing matrix without wiping other rows.
   */
  public async retryExtractionRow(
    win: Window,
    request: {
      tableId: string;
      itemKey: string;
      providerId?: string;
      modelRoute?: string;
    },
    runtime: ProviderRuntime,
    onUpdate: (table: ExtractionTableState) => void,
    onPrivacyBlocked?: (blocked: PrivacyBlockedEvent) => void,
    onHistoryChange?: (summaries: ExtractionHistorySummary[]) => void,
  ): Promise<ExtractionTableState | null> {
    if (this.activeAbort) {
      return this.latestTable;
    }
    const store = await this.ensureHistoryLoaded();
    const baseTable =
      (this.latestTable?.id === request.tableId ? this.latestTable : null) ??
      store.tables.find((t) => t.id === request.tableId) ??
      null;
    if (!baseTable) return null;

    const rowIndex = baseTable.rows.findIndex((r) => r.itemKey === request.itemKey);
    if (rowIndex === -1) return baseTable;

    const profile = this.resolveExtractionProfile(request);
    const table: ExtractionTableState = {
      ...baseTable,
      columns: baseTable.columns.map((c) => ({ ...c })),
      rows: baseTable.rows.map((r) => ({ ...r, cells: { ...r.cells } })),
      running: true,
    };
    const row = table.rows[rowIndex]!;

    const emit = (persistImmediate = false) => {
      table.updatedAt = Date.now();
      table.completedCount = table.rows.filter(
        (r) => r.status === "done" || r.status === "error",
      ).length;
      this.latestTable = { ...table, rows: table.rows.map((r) => ({ ...r })) };
      if (this.historyStore) {
        this.historyStore = upsertExtractionHistory(this.historyStore, this.latestTable);
        if (persistImmediate) {
          void this.persistHistoryNow();
        } else {
          this.schedulePersistHistory();
        }
        onHistoryChange?.(this.getHistorySummariesSync());
      }
      onUpdate(this.latestTable);
    };

    if (!profile) {
      table.running = false;
      row.status = "error";
      row.error = "Configure an active LLM provider in Prism Settings first.";
      emit(true);
      return this.latestTable;
    }

    const { papers } = await this.resolveTargetPapers(win, "items", undefined, [request.itemKey]);
    const paper = papers[0];
    if (!paper) {
      table.running = false;
      row.status = "error";
      row.error = "Paper item could not be found in Zotero.";
      emit(true);
      return this.latestTable;
    }

    const privacyCheck = await evaluatePrivacyForZoteroTargets({
      profile,
      items: [paper],
      touchedCollectionKeys: [],
    });
    if (!privacyCheck.decision.allowed) {
      table.running = false;
      onPrivacyBlocked?.({
        operation: "extraction",
        providerId: profile.id,
        providerName: profile.name,
        reason: privacyCheck.decision.reason ?? "protected_item",
        matches: privacyCheck.decision.matches,
        localProviders: privacyCheck.localProviders,
        retryContext: {
          extractionRequest: {
            sourceKind: "items",
            sourceLabel: table.sourceLabel,
            itemKeys: table.rows.map((r) => r.itemKey),
            columns: table.columns,
            modelRoute: request.modelRoute,
          },
        },
      });
      return this.latestTable ?? table;
    }

    const apiKey = providerStore.resolveApiKey(profile.id);
    if (profile.apiKeyRequired !== false && !apiKey) {
      table.running = false;
      row.status = "error";
      row.error = `No API key saved for "${profile.name}".`;
      emit(true);
      return this.latestTable;
    }

    const controller = new win.AbortController();
    this.activeAbort = controller;
    table.modelLabel = `${profile.name} · ${formatCompactModelName(profile.model)}`;
    row.status = "extracting";
    row.error = undefined;
    emit();

    const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
    const caps = resolveModelCapabilities(
      profile.category,
      apiStyle,
      profile.model,
      profile.reasoningEffortsOverride,
      profile.baseUrl,
      profile.capabilitiesOverride,
      lookupModelContextWindow(profile.modelContextWindows, profile.model),
    );
    const effort = caps.reasoningEfforts.includes("off")
      ? "off"
      : caps.reasoningEfforts.includes("minimal")
        ? "minimal"
        : caps.reasoningEfforts.includes("low")
          ? "low"
          : undefined;
    const columnQueryTerms = table.columns.map((c) => `${c.name} ${c.instruction}`).join(" ");

    try {
      await this.extractSinglePaperRow({
        win,
        paper,
        row,
        columns: table.columns,
        columnQueryTerms,
        profile,
        apiKey,
        contextWindowTokens: caps.contextWindow,
        reasoningEffort: effort,
        signal: controller.signal,
        runtime,
      });
    } catch (err) {
      row.status = "error";
      row.error = redactSecrets(err instanceof Error ? err.message : String(err));
    } finally {
      table.running = false;
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
      emit(true);
    }

    return this.latestTable;
  }

  /**
   * Exports a Research Extraction Table to CSV, Excel `.xlsx`, Markdown, or citation-aware `.docx` (`FR-9.2`).
   */
  public async exportTable(
    win: Window,
    table: ExtractionTableState,
    format: ExtractionExportFormat,
  ): Promise<{ ok: boolean; format: ExtractionExportFormat; message: string }> {
    const slug = sanitizeSlug(table.title);

    if (format === "csv") {
      const csv = exportExtractionTableToCsv(table);
      const res = await promptSaveFile(win, {
        title: "Export Extraction Table as CSV",
        defaultFileName: `${slug}.csv`,
        defaultExtension: "csv",
        filterLabel: "CSV Spreadsheet (*.csv)",
        filterPattern: "*.csv",
        data: csv,
      });
      return { ...res, format };
    }

    if (format === "xlsx") {
      const xlsxBytes = exportExtractionTableToXlsx(table);
      const res = await promptSaveFile(win, {
        title: "Export Extraction Table as Excel (.xlsx)",
        defaultFileName: `${slug}.xlsx`,
        defaultExtension: "xlsx",
        filterLabel: "Excel Workbook (*.xlsx)",
        filterPattern: "*.xlsx",
        data: xlsxBytes,
      });
      return { ...res, format };
    }

    const { markdown, citations } = exportExtractionTableToMarkdown(table);

    if (format === "markdown") {
      const res = await promptSaveFile(win, {
        title: "Export Synthesis Table as Markdown",
        defaultFileName: `${slug}.md`,
        defaultExtension: "md",
        filterLabel: "Markdown (*.md)",
        filterPattern: "*.md",
        data: markdown,
      });
      return { ...res, format };
    }

    const docxBytes = exportLiteratureReviewToDocx(markdown, {
      title: table.title,
      citations,
    });
    const res = await promptSaveFile(win, {
      title: "Export Literature Review Table as Word (.docx)",
      defaultFileName: `${slug}.docx`,
      defaultExtension: "docx",
      filterLabel: "Word Document (*.docx)",
      filterPattern: "*.docx",
      data: docxBytes,
    });
    return { ...res, format };
  }

  /**
   * Exports any literature review draft or chat session as a citation-aware `.docx` (`FR-9.2`).
   */
  public async exportReviewDraftDocx(
    win: Window,
    input: { title: string; markdown: string; citations?: CitationAnchor[] },
  ): Promise<{ ok: boolean; format: ExtractionExportFormat; message: string }> {
    const slug = sanitizeSlug(input.title || "prism-literature-review");
    const docxBytes = exportLiteratureReviewToDocx(input.markdown, {
      title: input.title,
      citations: input.citations,
    });
    const res = await promptSaveFile(win, {
      title: "Export Literature Review as Word (.docx)",
      defaultFileName: `${slug}.docx`,
      defaultExtension: "docx",
      filterLabel: "Word Document (*.docx)",
      filterPattern: "*.docx",
      data: docxBytes,
    });
    return { ...res, format: "docx" };
  }

  /**
   * Exports a single assistant reply or literature draft as a standalone `.md` file.
   */
  public async exportReviewDraftMarkdown(
    win: Window,
    input: { title: string; markdown: string },
  ): Promise<{ ok: boolean; format: ExtractionExportFormat; message: string }> {
    const slug = sanitizeSlug(input.title || "prism-response");
    const res = await promptSaveFile(win, {
      title: "Export Response as Markdown (.md)",
      defaultFileName: `${slug}.md`,
      defaultExtension: "md",
      filterLabel: "Markdown (*.md)",
      filterPattern: "*.md",
      data: input.markdown,
    });
    return { ...res, format: "markdown" };
  }
}

export const extractionManager = new ExtractionManager();
