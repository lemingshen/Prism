/**
 * Host Manager for Epic 26 — Live SOTA & Pareto Benchmark Explorer (`/benchmark`).
 *
 * Responsibilities:
 * - Resolves 1–40 Zotero papers from explicit item keys, a Zotero collection (with
 *   descendants fallback), active library selection, or active PDF reader
 * - Supports instant zero-LLM conversion from any Research Extraction Matrix snapshot
 *   or saved extraction history entry (`buildBenchmarkDatasetFromMatrix`)
 * - Enforces fail-closed Local-Only Privacy Guardrails (`NFR-2`) before transmitting
 *   any paper text to cloud LLMs, returning local provider recovery options if blocked
 * - Runs batched, cancellable multi-paper quantitative benchmark extraction with exact
 *   PDF page, table label, and verbatim snippet provenance (`FR-26.1`, `FR-26.2`)
 * - Harmonizes units & surfaces comparability warnings (`unit_ambiguity`, `mixed_splits`)
 * - Persists benchmark history strictly locally in `<ZoteroProfile>/prism-cache/benchmark-explorer.v1.json`
 * - Exports 100% offline to SVG, high-DPI PNG, CSV, Python Matplotlib (`.py`), LaTeX PGFPlots
 *   (`.tex`), and stages `Save to Zotero` behind atomic Approval Cards + Undo (`FR-26.3`, `NFR-4`)
 */

import {
  buildBenchmarkDatasetFromMatrix,
  buildBenchmarkExtractionMessages,
  finalizeBenchmarkDataset,
  parseBenchmarkExtractionBatch,
  type BenchmarkPaperPagesInput,
} from "../core/benchmarkExplorer";
import { buildPromptCacheKey, resolveApiStyle, resolveModelCapabilities } from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel, resolveProviderForTask } from "../core/providers/routing";
import type {
  ApprovalProposal,
  BenchmarkDataPoint,
  BenchmarkExplorerDataset,
  BenchmarkExportFormat,
  BenchmarkExtractRequest,
  BenchmarkHistorySummary,
  BenchmarkInitContext,
  BenchmarkPrivacyBlocked,
  BenchmarkProgressPhase,
  BenchmarkSourcePaperMeta,
  ExtractionTableState,
  ProviderProfile,
  SlidesModelRouteOption,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import {
  PRISM_BRIEF_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { detectReadingContext } from "./contextDetector";
import { extractionManager } from "./extractionManager";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import {
  decodeBase64,
  formatZoteroError,
  getLocalProfileDir,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

const MAX_BENCHMARK_PAPERS = 40;
const MAX_CACHED_DATASETS = 24;
const BENCHMARK_BATCH_SIZE = 3;

interface IoUtilsLike {
  exists: (p: string) => Promise<boolean>;
  readUTF8: (p: string) => Promise<string>;
  writeUTF8: (p: string, data: string) => Promise<number>;
  makeDirectory: (
    p: string,
    opts?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
}

interface PathUtilsLike {
  join: (...parts: string[]) => string;
}

function getIoUtils(): IoUtilsLike | undefined {
  return (globalThis as unknown as { IOUtils?: IoUtilsLike }).IOUtils;
}

function getPathUtils(): PathUtilsLike | undefined {
  return (globalThis as unknown as { PathUtils?: PathUtilsLike }).PathUtils;
}

function isInternalItem(item: Zotero.Item | null | undefined): boolean {
  if (!item) return true;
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

function sanitizeFileSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56);
  return cleaned || "prism-benchmark";
}

function buildSourcePaperMeta(item: Zotero.Item): BenchmarkSourcePaperMeta {
  const title = String(item.getField?.("title") ?? "Untitled Paper").trim();
  const authorsSummary = formatAuthorYear(item) ?? "";
  const rawDate = String(item.getField?.("date") ?? "");
  const yearMatch = rawDate.match(/\b(19|20)\d{2}\b/);
  const year = yearMatch ? Number.parseInt(yearMatch[0], 10) : undefined;
  const venue =
    String(
      item.getField?.("publicationTitle") ||
        item.getField?.("proceedingsTitle") ||
        item.getField?.("conferenceName") ||
        "",
    ).trim() || undefined;

  let attachmentKey: string | undefined;
  for (const attId of item.getAttachments?.() ?? []) {
    const att = Zotero.Items.get(attId);
    if (
      att &&
      !att.deleted &&
      (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")
    ) {
      attachmentKey = att.key;
      break;
    }
  }

  let tags: string[] | undefined;
  try {
    const rawTags = item.getTags?.() ?? [];
    const cleaned = rawTags
      .map((t) => String(t?.tag ?? "").trim())
      .filter((t) => Boolean(t) && !t.startsWith("_prism"));
    if (cleaned.length > 0) tags = cleaned.slice(0, 12);
  } catch {
    // Ignore tag extraction issues
  }

  return {
    itemKey: item.key,
    attachmentKey,
    title,
    authorsSummary,
    year: Number.isFinite(year) ? year : undefined,
    venue,
    tags,
    hasPdf: Boolean(attachmentKey),
  };
}

function summarizeDataset(d: BenchmarkExplorerDataset): BenchmarkHistorySummary {
  return {
    id: d.id,
    title: d.title,
    sourceKind: d.sourceKind,
    paperCount: d.sourcePaperKeys.length,
    pointCount: d.points.length,
    primaryDataset: d.defaultDataset ?? d.datasets[0],
    primaryMetric: d.defaultMetric ?? d.metrics[0],
    updatedAt: d.updatedAt,
  };
}

class BenchmarkExplorerManager {
  private readonly activeControllers = new Map<string, AbortController>();
  private datasetCache: BenchmarkExplorerDataset[] | null = null;

  public cancelRun(requestId: string): void {
    const ctrl = this.activeControllers.get(requestId);
    if (!ctrl) return;
    try {
      ctrl.abort();
    } catch {
      // Ignore abort errors
    }
    this.activeControllers.delete(requestId);
  }

  public cancelAll(): void {
    for (const ctrl of this.activeControllers.values()) {
      try {
        ctrl.abort();
      } catch {
        // Ignore
      }
    }
    this.activeControllers.clear();
  }

  private getHistoryCachePath(): string | null {
    const profileDir = getLocalProfileDir();
    const pathUtils = getPathUtils();
    if (!profileDir || !pathUtils) return null;
    return pathUtils.join(profileDir, "prism-cache", "benchmark-explorer.v1.json");
  }

  private async ensureDatasetsLoaded(): Promise<BenchmarkExplorerDataset[]> {
    if (this.datasetCache) return this.datasetCache;
    const io = getIoUtils();
    const filePath = this.getHistoryCachePath();
    if (!io || !filePath) {
      this.datasetCache = [];
      return this.datasetCache;
    }
    try {
      if (await io.exists(filePath)) {
        const raw = await io.readUTF8(filePath);
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          this.datasetCache = parsed.filter(
            (d): d is BenchmarkExplorerDataset =>
              Boolean(
                d &&
                  typeof d === "object" &&
                  typeof (d as BenchmarkExplorerDataset).id === "string" &&
                  Array.isArray((d as BenchmarkExplorerDataset).points),
              ),
          );
          return this.datasetCache;
        }
      }
    } catch (err) {
      logger.debug(`Failed loading benchmark cache: ${formatZoteroError(err)}`);
    }
    this.datasetCache = [];
    return this.datasetCache;
  }

  private async flushDatasetsToDisk(): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    const filePath = this.getHistoryCachePath();
    if (!io || !pathUtils || !profileDir || !filePath || !this.datasetCache) return;
    try {
      await io.makeDirectory(pathUtils.join(profileDir, "prism-cache"), {
        ignoreExisting: true,
        createAncestors: true,
      });
      await io.writeUTF8(filePath, JSON.stringify(this.datasetCache.slice(0, MAX_CACHED_DATASETS)));
    } catch (err) {
      logger.debug(`Failed writing benchmark cache: ${formatZoteroError(err)}`);
    }
  }

  public async listHistorySummaries(): Promise<BenchmarkHistorySummary[]> {
    const list = await this.ensureDatasetsLoaded();
    return [...list].sort((a, b) => b.updatedAt - a.updatedAt).map(summarizeDataset);
  }

  public async loadDatasetById(datasetId: string): Promise<BenchmarkExplorerDataset | undefined> {
    const list = await this.ensureDatasetsLoaded();
    return list.find((d) => d.id === datasetId);
  }

  public async saveDatasetLocal(
    dataset: BenchmarkExplorerDataset,
  ): Promise<BenchmarkHistorySummary[]> {
    const list = await this.ensureDatasetsLoaded();
    const updated: BenchmarkExplorerDataset = { ...dataset, updatedAt: Date.now() };
    const idx = list.findIndex((d) => d.id === dataset.id);
    if (idx >= 0) {
      list[idx] = updated;
    } else {
      list.unshift(updated);
    }
    list.sort((a, b) => b.updatedAt - a.updatedAt);
    this.datasetCache = list.slice(0, MAX_CACHED_DATASETS);
    await this.flushDatasetsToDisk();
    return this.listHistorySummaries();
  }

  public async deleteDatasetLocal(datasetId: string): Promise<BenchmarkHistorySummary[]> {
    const list = await this.ensureDatasetsLoaded();
    this.datasetCache = list.filter((d) => d.id !== datasetId);
    await this.flushDatasetsToDisk();
    return this.listHistorySummaries();
  }

  private buildAvailableModelRoutes(): {
    availableModels: SlidesModelRouteOption[];
    activeProviderId: string | null;
    activeModel: string | null;
  } {
    const summaries = providerStore.listSummaries();
    const cachedByProvider = providerStore.getCachedModelsByProvider();
    const routes: SlidesModelRouteOption[] = [];
    const seen = new Set<string>();

    for (const summary of summaries) {
      const profile = providerStore.getProfile(summary.id);
      if (!profile) continue;
      const apiStyle = resolveApiStyle(profile.category, profile.apiStyle);
      const modelCandidates = new Set<string>();
      if (profile.model?.trim()) modelCandidates.add(profile.model.trim());
      for (const m of cachedByProvider[profile.id] ?? []) {
        if (m.trim()) modelCandidates.add(m.trim());
      }
      for (const modelId of modelCandidates) {
        const routeKey = `${profile.id}::${modelId}`;
        if (seen.has(routeKey)) continue;
        seen.add(routeKey);
        const caps = resolveModelCapabilities(
          profile.category,
          apiStyle,
          modelId,
          profile.reasoningEffortsOverride,
          profile.baseUrl,
          profile.capabilitiesOverride,
        );
        routes.push({
          routeKey,
          providerId: profile.id,
          providerName: profile.name,
          model: modelId,
          isLocal: profile.apiKeyRequired === false,
          supportsReasoningEffort: (caps.reasoningEfforts?.length ?? 0) > 1,
        });
      }
    }

    const activeId = providerStore.getActiveProviderId();
    const routing = providerStore.getTaskRouting();
    const resolved = resolveProviderForTask("chat", summaries, activeId, routing);

    return {
      availableModels: routes,
      activeProviderId: resolved.profile?.id ?? activeId ?? null,
      activeModel: resolved.profile?.model ?? null,
    };
  }

  private resolveChatProfile(
    overrideProviderId?: string,
    overrideModel?: string,
  ): { profile: ProviderProfile; apiKey: string } | null {
    let profile: ProviderProfile | null = null;
    if (overrideProviderId) {
      const base = providerStore.getProfile(overrideProviderId);
      if (base) {
        profile = overrideModel ? materializeProfileWithModel(base, overrideModel) : base;
      }
    }
    if (!profile) {
      const summaries = providerStore.listSummaries();
      const routing = providerStore.getTaskRouting();
      const activeId = providerStore.getActiveProviderId();
      const resolved = resolveProviderForTask("chat", summaries, activeId, routing);
      if (resolved.profile) {
        const base = providerStore.getProfile(resolved.profile.id);
        if (base) profile = materializeProfileWithModel(base, resolved.profile.model);
      }
    }
    if (!profile) {
      const activeId = providerStore.getActiveProviderId();
      if (activeId) profile = providerStore.getProfile(activeId);
    }
    if (!profile) return null;

    const apiKey = providerStore.resolveApiKey(profile.id) ?? "";
    if (profile.apiKeyRequired !== false && !apiKey.trim()) {
      throw new Error(
        `API key is not configured for ${profile.name}. Open Prism Settings to configure an API key or select a local model.`,
      );
    }
    return { profile, apiKey };
  }

  private resolveTargetPapers(
    win: Window,
    opts?: {
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
    },
  ): { items: Zotero.Item[]; libraryID: number; collectionName?: string } {
    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    const libraryID =
      opts?.libraryID ??
      ctx.libraryID ??
      (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);

    if (typeof Zotero === "undefined") {
      return { items: [], libraryID };
    }

    const out: Zotero.Item[] = [];
    const seen = new Set<string>();
    const addItem = (raw?: Zotero.Item | null) => {
      if (!raw || raw.deleted || out.length >= MAX_BENCHMARK_PAPERS) return;
      const reg = raw.isRegularItem?.()
        ? raw
        : raw.parentItem?.isRegularItem?.()
          ? raw.parentItem
          : null;
      if (!reg || reg.deleted || isInternalItem(reg) || seen.has(reg.key)) return;
      seen.add(reg.key);
      out.push(reg);
    };

    let collectionName: string | undefined;

    if (opts?.collectionKey) {
      try {
        const col = Zotero.Collections.getByLibraryAndKey(libraryID, opts.collectionKey);
        if (col) {
          collectionName = String(col.name ?? "").trim() || undefined;
          const collectFrom = (c: Zotero.Collection) => {
            if (out.length >= MAX_BENCHMARK_PAPERS) return;
            for (const item of c.getChildItems?.() ?? []) {
              addItem(item);
              if (out.length >= MAX_BENCHMARK_PAPERS) break;
            }
            if (out.length < MAX_BENCHMARK_PAPERS) {
              for (const childCol of c.getChildCollections?.() ?? []) {
                collectFrom(childCol);
                if (out.length >= MAX_BENCHMARK_PAPERS) break;
              }
            }
          };
          collectFrom(col);
        }
      } catch (err) {
        logger.debug(`Benchmark collection resolution failed: ${formatZoteroError(err)}`);
      }
    }

    for (const key of opts?.itemKeys ?? []) {
      if (out.length >= MAX_BENCHMARK_PAPERS) break;
      const found = Zotero.Items.getByLibraryAndKey(libraryID, key);
      if (found) addItem(found);
    }

    // Fallback to selected items in ZoteroPane
    if (out.length === 0) {
      const zWin = win as Window & { ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] } };
      for (const sel of zWin.ZoteroPane?.getSelectedItems?.() ?? []) {
        addItem(sel);
        if (out.length >= MAX_BENCHMARK_PAPERS) break;
      }
    }

    // Fallback to active reader paper
    if (out.length === 0 && ctx.itemKey) {
      const found = Zotero.Items.getByLibraryAndKey(libraryID, ctx.itemKey);
      if (found) addItem(found);
    }

    return { items: out, libraryID, collectionName };
  }

  public async searchSourcePapers(
    win: Window,
    query: string,
    libraryIDOverride?: number,
  ): Promise<{ papers: BenchmarkSourcePaperMeta[]; error?: string }> {
    if (typeof Zotero === "undefined") {
      return { papers: [] };
    }
    try {
      const ctx = detectReadingContext(win, { includeViewportPassage: false });
      const libraryID =
        libraryIDOverride ?? ctx.libraryID ?? Zotero.Libraries.userLibraryID;
      const trimmed = query.trim();

      const search = new Zotero.Search({ libraryID });
      search.addCondition("itemType", "isNot", "attachment");
      search.addCondition("itemType", "isNot", "note");
      search.addCondition("itemType", "isNot", "annotation");
      if (trimmed) {
        search.addCondition("quicksearch-titleCreatorYear", "contains", trimmed);
      }
      const ids = await search.search();
      const sliceIds = trimmed ? ids.slice(0, 80) : ids.slice(-60).reverse();
      const loaded = sliceIds.length > 0 ? await Zotero.Items.getAsync(sliceIds) : [];

      const results: Array<{ meta: BenchmarkSourcePaperMeta; score: number }> = [];
      const seen = new Set<string>();
      const needle = trimmed.toLowerCase();

      for (const item of loaded) {
        if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) continue;
        if (seen.has(item.key)) continue;
        seen.add(item.key);
        const meta = buildSourcePaperMeta(item);
        let score = meta.hasPdf ? 20 : 0;
        if (needle) {
          const tLower = meta.title.toLowerCase();
          if (tLower === needle) score += 100;
          else if (tLower.startsWith(needle)) score += 60;
          else if (tLower.includes(needle)) score += 40;
          else if (meta.authorsSummary.toLowerCase().includes(needle)) score += 30;
          else if (meta.year && String(meta.year).includes(needle)) score += 15;
        }
        results.push({ meta, score });
      }

      results.sort((a, b) => b.score - a.score);
      return { papers: results.slice(0, 40).map((r) => r.meta) };
    } catch (err) {
      logger.debug(`Benchmark source paper search warning: ${formatZoteroError(err)}`);
      return { papers: [], error: formatZoteroError(err) };
    }
  }

  public async buildInitContext(
    win: Window,
    opts?: {
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      focusHint?: string;
      sourceLabel?: string;
      matrixSnapshot?: ExtractionTableState;
      datasetId?: string;
    },
  ): Promise<BenchmarkInitContext> {
    const { items, libraryID, collectionName } = this.resolveTargetPapers(win, {
      itemKeys: opts?.itemKeys,
      collectionKey: opts?.collectionKey,
      libraryID: opts?.libraryID,
    });
    const sourcePapers = items.map(buildSourcePaperMeta);
    const modelMeta = this.buildAvailableModelRoutes();
    const savedMatrices = await extractionManager.listHistorySummaries();

    let initialDataset: BenchmarkExplorerDataset | undefined;
    if (opts?.matrixSnapshot && opts.matrixSnapshot.rows.length > 0) {
      const converted = buildBenchmarkDatasetFromMatrix(
        opts.matrixSnapshot,
        `bench-matrix-${createUuid().slice(0, 10)}`,
      );
      await this.saveDatasetLocal(converted);
      initialDataset = converted;
    } else if (opts?.datasetId) {
      initialDataset = await this.loadDatasetById(opts.datasetId);
    }

    const history = await this.listHistorySummaries();

    return {
      libraryID,
      sourcePapers:
        sourcePapers.length > 0
          ? sourcePapers
          : initialDataset?.sourcePapers ?? [],
      sourceLabel:
        opts?.sourceLabel ||
        collectionName ||
        opts?.matrixSnapshot?.sourceLabel ||
        undefined,
      focusHint: opts?.focusHint,
      availableModels: modelMeta.availableModels,
      activeProviderId: modelMeta.activeProviderId,
      activeModel: modelMeta.activeModel,
      savedMatrices,
      history,
      initialDataset,
    };
  }

  public async importFromSavedMatrix(
    matrixId: string,
  ): Promise<{ ok: boolean; dataset?: BenchmarkExplorerDataset; error?: string }> {
    try {
      const table = await extractionManager.getHistoryTable(matrixId);
      if (!table) {
        return { ok: false, error: "Saved Research Extraction Matrix was not found." };
      }
      const dataset = buildBenchmarkDatasetFromMatrix(
        table,
        `bench-matrix-${createUuid().slice(0, 10)}`,
      );
      await this.saveDatasetLocal(dataset);
      return { ok: true, dataset };
    } catch (err) {
      return { ok: false, error: formatZoteroError(err) };
    }
  }

  public async extractBenchmarkDataset(params: {
    win: Window;
    request: BenchmarkExtractRequest;
    runtime: ProviderRuntime;
    onProgress?: (update: {
      phase: BenchmarkProgressPhase;
      completed: number;
      total: number;
      detail?: string;
    }) => void;
  }): Promise<{
    ok: boolean;
    dataset?: BenchmarkExplorerDataset;
    aborted?: boolean;
    error?: string;
    privacyBlocked?: BenchmarkPrivacyBlocked;
  }> {
    const { win, request, runtime, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(request.requestId, ctrl);

    try {
      const resolvedAuth = this.resolveChatProfile(
        request.overrideProviderId,
        request.overrideModel,
      );
      if (!resolvedAuth) {
        return {
          ok: false,
          error: "No AI provider configured. Open Prism Settings to add a model first.",
        };
      }
      const { profile, apiKey } = resolvedAuth;

      onProgress?.({
        phase: "resolving",
        completed: 0,
        total: Math.max(1, request.itemKeys.length),
        detail: "Resolving Zotero papers & verifying privacy rules…",
      });

      const { items, libraryID } = this.resolveTargetPapers(win, {
        itemKeys: request.itemKeys,
        libraryID: request.libraryID,
      });
      if (items.length === 0) {
        return {
          ok: false,
          error: "No Zotero papers selected. Search and add 1–40 papers to build a benchmark frontier.",
        };
      }

      // Fail-Closed Local-Only Privacy Guardrail (NFR-2)
      const privacyEval = await evaluatePrivacyForZoteroTargets({ profile, items, libraryID });
      if (!privacyEval.decision.allowed) {
        return {
          ok: false,
          error:
            privacyEval.decision.reason === "metadata_ambiguous"
              ? "Privacy Guardrail could not verify item protection metadata (fail-closed)."
              : "Blocked by Local-Only Privacy Guardrail. Switch to a local provider (e.g., Ollama) to extract benchmarks from protected papers.",
          privacyBlocked: {
            providerId: profile.id,
            providerName: profile.name,
            model: profile.model,
            reason: privacyEval.decision.reason ?? "protected_item",
            matches: privacyEval.decision.matches,
            localProviders: privacyEval.localProviders,
          },
        };
      }

      // Phase 1: Read PDF full text (with abstract fallback for metadata-only papers)
      const paperInputs: BenchmarkPaperPagesInput[] = [];
      for (let i = 0; i < items.length; i += 1) {
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        const item = items[i]!;
        const meta = buildSourcePaperMeta(item);
        onProgress?.({
          phase: "reading",
          completed: i + 1,
          total: items.length,
          detail: `Reading ${i + 1}/${items.length}: ${meta.title.slice(0, 52)}`,
        });

        let pages: Array<{ pageNumber: number; text: string }> = [];
        try {
          const bundle = await extractPaperBundle(win, item, null, undefined, {
            maxPages: 35,
            signal: ctrl.signal,
          });
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          if (!meta.attachmentKey && bundle.attachmentKey) {
            meta.attachmentKey = bundle.attachmentKey;
            meta.hasPdf = true;
          }
          pages = bundle.pages.map((p) => ({
            pageNumber: p.pageNumber,
            text: p.text,
          }));
        } catch (err) {
          logger.debug(`PDF extraction fallback for ${meta.itemKey}: ${formatZoteroError(err)}`);
        }

        if (pages.length === 0) {
          const abs = String(item.getField?.("abstractNote") ?? "").trim();
          pages = [
            {
              pageNumber: 1,
              text: abs
                ? `Abstract:\n${abs}`
                : `Title: ${meta.title}\nAuthors: ${meta.authorsSummary}`,
            },
          ];
        }

        paperInputs.push({ meta, pages });
      }

      // Phase 2: Batched Quantitative LLM Extraction
      const batches: BenchmarkPaperPagesInput[][] = [];
      for (let i = 0; i < paperInputs.length; i += BENCHMARK_BATCH_SIZE) {
        batches.push(paperInputs.slice(i, i + BENCHMARK_BATCH_SIZE));
      }

      const allRawPoints: BenchmarkDataPoint[] = [];
      const seenDatasets = new Set<string>();
      const seenMetrics = new Set<string>();
      let suggestedTitle: string | undefined;
      let batchErrors = 0;
      let lastErrorMsg = "";

      for (let bIdx = 0; bIdx < batches.length; bIdx += 1) {
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        const batch = batches[bIdx]!;
        onProgress?.({
          phase: "extracting",
          completed: bIdx + 1,
          total: batches.length,
          detail: `Extracting quantitative tables · batch ${bIdx + 1}/${batches.length} (${profile.model})`,
        });

        try {
          const messages = buildBenchmarkExtractionMessages({
            papers: batch,
            focusHint: request.focusHint,
            existingTaxonomy:
              seenDatasets.size > 0 || seenMetrics.size > 0
                ? {
                    datasets: Array.from(seenDatasets),
                    metrics: Array.from(seenMetrics),
                  }
                : undefined,
          });
          const promptCacheKey = buildPromptCacheKey(
            `${profile.id}|${profile.model}|bench|${batch.map((p) => p.meta.itemKey).join("-")}`,
            "prism-benchmark-v1",
          );
          const res = await streamChatCompletion({
            profile,
            apiKey,
            messages,
            signal: ctrl.signal,
            enableNativeTools: false,
            enablePromptCaching: true,
            promptCacheKey,
            maxOutputTokens: 4_096,
            maxTransientRetries: 2,
            runtime,
          });
          if (res.aborted || ctrl.signal.aborted) {
            return { ok: false, aborted: true };
          }
          if (res.usage) {
            void usageLedgerManager.recordUsage({ profile, usage: res.usage, kind: "chat" });
          }

          const parsed = parseBenchmarkExtractionBatch(
            res.text,
            batch.map((p) => p.meta),
            `bpt-b${bIdx + 1}`,
          );
          if (!suggestedTitle && parsed.title) {
            suggestedTitle = parsed.title;
          }
          for (const pt of parsed.points) {
            if (pt.dataset) seenDatasets.add(pt.dataset);
            if (pt.metric) seenMetrics.add(pt.metric);
          }
          allRawPoints.push(...parsed.points);
        } catch (err) {
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          batchErrors += 1;
          lastErrorMsg = formatZoteroError(err);
          logger.debug(`Benchmark batch ${bIdx + 1} failed: ${lastErrorMsg}`);
        }
      }

      if (allRawPoints.length === 0 && batchErrors === batches.length && lastErrorMsg) {
        return { ok: false, error: lastErrorMsg };
      }

      // Phase 3: Harmonize units, audit comparability, compute default frontier
      onProgress?.({
        phase: "normalizing",
        completed: 1,
        total: 1,
        detail: "Harmonizing units, detecting mixed splits & computing frontiers…",
      });

      const datasetTitle =
        suggestedTitle ||
        (request.sourceLabel
          ? `${request.sourceLabel} — Benchmark Explorer`
          : items.length === 1
            ? `${paperInputs[0]!.meta.title.slice(0, 48)} — Benchmarks`
            : `Benchmark Frontier (${items.length} Papers)`);

      const dataset = finalizeBenchmarkDataset({
        id: `bench-${createUuid().slice(0, 10)}`,
        title: datasetTitle,
        subtitle: request.focusHint?.trim() || undefined,
        sourceKind: "llm_extract",
        sourceLabel: request.sourceLabel,
        sourcePapers: paperInputs.map((p) => p.meta),
        rawPoints: allRawPoints,
        model: profile.model,
        providerName: profile.name,
      });

      await this.saveDatasetLocal(dataset);
      onProgress?.({
        phase: "done",
        completed: 1,
        total: 1,
        detail: `Extracted ${dataset.points.length} quantitative points across ${dataset.datasets.length} benchmark(s).`,
      });

      return { ok: true, dataset };
    } catch (err) {
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      logger.error(err, "Benchmark Explorer extraction failed");
      return { ok: false, error: formatZoteroError(err) };
    } finally {
      this.activeControllers.delete(request.requestId);
    }
  }

  public async exportBenchmarkFile(
    win: Window,
    params: {
      format: BenchmarkExportFormat;
      filenameBase: string;
      content?: string;
      pngDataUrl?: string;
    },
  ): Promise<{ ok: boolean; cancelled?: boolean; message: string }> {
    const slug = sanitizeFileSlug(params.filenameBase);

    if (params.format === "png") {
      const m = params.pngDataUrl?.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
      if (!m?.[1]) {
        return { ok: false, message: "Could not encode high-DPI PNG image." };
      }
      const bytes = decodeBase64(m[1]);
      return promptSaveFileCrossVersion(win, {
        title: "Export High-DPI Chart Image (.png)",
        defaultFileName: `${slug}.png`,
        defaultExtension: "png",
        filterLabel: "PNG Image (*.png)",
        filterPattern: "*.png",
        data: bytes,
      });
    }

    const text = params.content ?? "";
    if (params.format === "svg") {
      return promptSaveFileCrossVersion(win, {
        title: "Export Vector Chart (.svg)",
        defaultFileName: `${slug}.svg`,
        defaultExtension: "svg",
        filterLabel: "SVG Vector Graphic (*.svg)",
        filterPattern: "*.svg",
        data: text,
      });
    }

    if (params.format === "csv") {
      return promptSaveFileCrossVersion(win, {
        title: "Export Normalized Benchmark Dataset (.csv)",
        defaultFileName: `${slug}.csv`,
        defaultExtension: "csv",
        filterLabel: "CSV Spreadsheet (*.csv)",
        filterPattern: "*.csv",
        data: text,
      });
    }

    if (params.format === "matplotlib_py") {
      return promptSaveFileCrossVersion(win, {
        title: "Export Python Matplotlib Script (.py)",
        defaultFileName: `${slug}_plot.py`,
        defaultExtension: "py",
        filterLabel: "Python Script (*.py)",
        filterPattern: "*.py",
        data: text,
      });
    }

    return promptSaveFileCrossVersion(win, {
      title: "Export LaTeX PGFPlots Figure (.tex)",
      defaultFileName: `${slug}_pgfplots.tex`,
      defaultExtension: "tex",
      filterLabel: "LaTeX Source (*.tex)",
      filterPattern: "*.tex",
      data: text,
    });
  }

  public async proposeSaveBenchmarkToZotero(params: {
    format: "svg" | "csv";
    content: string;
    title: string;
    targetItemKey?: string | null;
    libraryID?: number;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    const slug = sanitizeFileSlug(params.title);
    const bytes = new TextEncoder().encode(params.content);
    const isSvg = params.format === "svg";
    return libraryMutationManager.proposeAttachFile({
      filename: isSvg ? `${slug}.svg` : `${slug}.csv`,
      mimeType: isSvg ? "image/svg+xml" : "text/csv",
      bytes,
      targetItemKey: params.targetItemKey ?? null,
      tag: "Prism Benchmark",
      libraryID: params.libraryID,
    });
  }
}

export const benchmarkExplorerManager = new BenchmarkExplorerManager();
