/**
 * Host Manager for Structured Research Extraction Tables & Export Pipelines (Epic 9: FR-9.1 & FR-9.2).
 * - Resolves Zotero collections, selected library items, or active paper
 * - Runs batched, cancellable LLM extraction with per-cell page citations (using Fast or Active model)
 * - Exports tables & literature review drafts via native Zotero FilePicker to CSV, XLSX, Markdown, or DOCX
 */

import {
  buildExtractionPromptForPaper,
  exportExtractionTableToCsv,
  exportExtractionTableToMarkdown,
  exportExtractionTableToXlsx,
  exportLiteratureReviewToDocx,
  parseExtractionModelResponse,
} from "../core/extraction";
import {
  buildCollectionPaths,
  getDescendantCollectionKeys,
  resolveCollectionReferences,
} from "../core/libraryMutations";
import {
  lookupModelContextWindow,
  resolveApiStyle,
  resolveModelCapabilities,
} from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import {
  materializeProfileWithModel,
  resolveProviderForTask,
} from "../core/providers/routing";
import { redactSecrets } from "../core/redact";
import type {
  CitationAnchor,
  ExtractionColumn,
  ExtractionExportFormat,
  ExtractionRow,
  ExtractionSourceOption,
  ExtractionTableState,
  PrivacyBlockedEvent,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { PRISM_CHAT_MEDIA_TAG, PRISM_CHAT_STORE_TAG, PRISM_WORKSPACE_TAG } from "./chatStore";
import { detectReadingContext } from "./contextDetector";
import { extractPaperBundle, selectRelevantPagesFromBundle } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import { promptSaveFileCrossVersion } from "./zoteroDbHelpers";

function isInternalItem(item: Zotero.Item): boolean {
  try {
    return Boolean(
      item.hasTag?.(PRISM_CHAT_STORE_TAG) ||
        item.hasTag?.(PRISM_CHAT_MEDIA_TAG) ||
        item.hasTag?.(PRISM_WORKSPACE_TAG),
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

  private async resolveTargetPapers(
    win: Window,
    sourceKind: "collection" | "selected" | "active",
    sourceKey?: string,
  ): Promise<{ papers: Zotero.Item[]; label: string }> {
    const ctx = detectReadingContext(win);
    const libraryID = ctx.libraryID ?? Zotero.Libraries.userLibraryID;
    const papers: Zotero.Item[] = [];
    let label = "Selected Papers";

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

    return { papers: papers.slice(0, 35), label };
  }

  /**
   * Executes batched LLM research extraction with per-cell source citations (`FR-9.1`).
   */
  public async runBatchExtraction(
    win: Window,
    request: {
      sourceKind: "collection" | "selected" | "active";
      sourceKey?: string;
      sourceLabel?: string;
      columns: ExtractionColumn[];
      providerId?: string;
    },
    runtime: ProviderRuntime,
    onUpdate: (table: ExtractionTableState) => void,
    onPrivacyBlocked?: (blocked: PrivacyBlockedEvent) => void,
  ): Promise<ExtractionTableState> {
    this.cancelActiveRun();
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

    const table: ExtractionTableState = {
      id: `ext-${createUuid().slice(0, 10)}`,
      title: `Research Extraction — ${request.sourceLabel || label}`,
      sourceLabel: request.sourceLabel || label,
      columns: cleanCols,
      rows,
      running: true,
      completedCount: 0,
      totalCount: rows.length,
      createdAt: now,
      updatedAt: now,
    };

    const emit = () => {
      table.updatedAt = Date.now();
      this.latestTable = { ...table, rows: table.rows.map((r) => ({ ...r })) };
      onUpdate(this.latestTable);
    };

    // Resolve Fast or Active Chat provider profile (applying any concrete routed model override)
    const summaries = providerStore.listSummaries();
    const routing = providerStore.getTaskRouting();
    const cachedModels = providerStore.getCachedModelsByProvider();
    const preferredId = request.providerId ?? providerStore.getActiveProviderId();
    const resolvedTask = resolveProviderForTask(
      "fast",
      summaries,
      preferredId,
      routing,
      cachedModels,
    );
    const resolvedBase = resolvedTask.profile
      ? providerStore.getProfile(resolvedTask.profile.id)
      : null;
    const profile =
      (resolvedBase && resolvedTask.profile
        ? materializeProfileWithModel(resolvedBase, resolvedTask.profile.model)
        : null) ?? (preferredId ? providerStore.getProfile(preferredId) : null);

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
            columns: cleanCols,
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
        emit();

        try {
          const bundle = await extractPaperBundle(win, paper);
          const relevantPages = selectRelevantPagesFromBundle(bundle, columnQueryTerms, {
            maxPages: 5,
          });
          const prompt = buildExtractionPromptForPaper({
            paperTitle: row.paperTitle,
            authorsSummary: row.authorsSummary,
            year: row.year,
            venue: row.venue,
            pages: relevantPages,
            columns: cleanCols,
          });

          const res = await streamChatCompletion({
            profile,
            apiKey,
            messages: [
              { role: "system", parts: [{ type: "text", text: prompt.system }] },
              { role: "user", parts: [{ type: "text", text: prompt.user }] },
            ],
            reasoningEffort: effort,
            maxOutputTokens: 4096,
            signal: controller.signal,
            runtime,
          });

          if (res.usage) {
            void usageLedgerManager.recordUsage({
              profile,
              usage: res.usage,
              kind: "extraction",
            });
          }

          if (res.aborted || controller.signal.aborted) {
            row.status = "error";
            row.error = "Cancelled";
          } else {
            row.cells = parseExtractionModelResponse(res.text, cleanCols, {
              itemKey: row.itemKey,
              attachmentKey: bundle.attachmentKey ?? row.attachmentKey,
            });
            row.status = "done";
          }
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
      emit();
    }

    return this.latestTable!;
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
