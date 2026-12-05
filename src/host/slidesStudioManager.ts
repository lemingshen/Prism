/**
 * Host Manager for Epic 25 — Paper-to-Slides & Journal Club Studio (`/slides`).
 *
 * Responsibilities:
 * - Resolves 1–5 Zotero papers, reads Better BibTeX citekeys, and enforces fail-closed
 *   Local-Only Privacy Guardrails (`NFR-2`) before transmitting any paper text to cloud LLMs
 * - Automatically extracts real cropped PDF figures/tables offline (`FR-25.2`) by combining:
 *   1) Saved Zotero PDF image/area annotations (`annotationType === "image"`), and
 *   2) Automatic `Figure N` / `Table N` caption localization + offline Gecko PDF page rendering
 *      & canvas region cropping (`renderPaperPageImages`)
 * - Supports on-demand PDF page rendering & visual re-cropping (`recropFigureFromPage`)
 * - Generates full decks & regenerates individual slides using Prism's State-of-the-Art Slide
 *   Design Skill + automated visual/layout quality audit loop (`FR-25.1`, `FR-25.4`)
 * - Persists deck history strictly locally in `<ZoteroProfile>/prism-cache/slides-decks.v1.json`
 * - Exports 100% offline to PowerPoint (`.pptx`), LaTeX Beamer (`.tex` / `.zip`), Marp (`.md`),
 *   and stages `Save Deck to Zotero` behind atomic Approval Cards + Undo (`FR-25.3`, `NFR-4`)
 */

import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { buildPromptCacheKey, resolveApiStyle, resolveModelCapabilities } from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel, resolveProviderForTask } from "../core/providers/routing";
import { auditAndPolishSlideDeck } from "../core/slideDesignSkill";
import { exportSlideDeckToPptx } from "../core/slidesPptxExporter";
import {
  applySlideDeckAgentResponse,
  applySlideDeckCritiqueResponse,
  buildFallbackCitekey,
  buildSingleSlideRegenerateMessages,
  buildSlideDeckAgentChatMessages,
  buildSlideDeckCritiqueMessages,
  buildSlideDeckGenerationMessages,
  buildSlideDeckPlanningMessages,
  detectFigureAndTableCandidatesFromPages,
  exportDeckToBeamerBundleZip,
  exportDeckToBeamerTex,
  exportDeckToMarpMarkdown,
  exportDeckToSpeakerScriptMarkdown,
  parseSingleSlideResponse,
  parseSlideDeckAgentToolCalls,
  parseSlideDeckPlanResponse,
  parseSlideDeckResponse,
  resolveSlidesReasoningCapabilities,
  type SlidePaperPagesInput,
} from "../core/slidesStudio";
import type {
  ApprovalProposal,
  LlmMessagePart,
  PrismSlideDeck,
  ProviderProfile,
  SlideAgentDepth,
  SlideAgentExecutionTrace,
  SlideAgentStepRecord,
  SlideAgentToolActivity,
  SlideCropBox,
  SlideDeckAgentActionSummary,
  SlideDeckAgentChatRequest,
  SlideDeckHistorySummary,
  SlideDeckPlan,
  SlideDesignQualityReport,
  SlideExportFormat,
  SlideFigureCandidate,
  SlideItem,
  SlidesGenerateRequest,
  SlidesModelRouteOption,
  SlidesPrivacyBlocked,
  SlidesRecropFigureRequest,
  SlidesRegenerateSlideRequest,
  SlideSourcePaperMeta,
  SlidesStudioInitContext,
  SlidesStudioProgressPhase,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { getPref } from "../utils/prefs";
import {
  PRISM_BRIEF_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { detectReadingContext } from "./contextDetector";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import { renderPaperPageImages } from "./pdfCropCapture";
import {
  autoDetectFiguresOnSinglePdfPage,
  extractAccurateFiguresFromPdfPaper,
} from "./pdfFigureExtractor";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import {
  encodeBase64,
  formatZoteroError,
  getLocalProfileDir,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

const XHTML_NS = "http://www.w3.org/1999/xhtml";
const MAX_SLIDE_PAPERS = 5;
const MAX_CACHED_DECKS = 16;

interface IoUtilsLike {
  exists: (p: string) => Promise<boolean>;
  read: (p: string) => Promise<Uint8Array>;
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
  return cleaned || "prism-slides";
}

function extractBetterBibTexCitekey(item: Zotero.Item): string | undefined {
  try {
    const direct = String(item.getField?.("citationKey" as never) ?? "").trim();
    if (direct && /^[a-zA-Z0-9_.:-]+$/.test(direct)) return direct;
  } catch {
    // citationKey field not present on older Zotero schemas
  }
  try {
    const extra = String(item.getField?.("extra") ?? "");
    const m = extra.match(/^\s*Citation Key:\s*([a-zA-Z0-9_.:-]+)\s*$/im);
    if (m?.[1]) return m[1].trim();
  } catch {
    // Ignore extra read errors
  }
  return undefined;
}

function buildSourcePaperMeta(item: Zotero.Item): SlideSourcePaperMeta {
  const title = String(item.getField?.("title") ?? "Untitled Paper").trim();
  const authorsSummary = formatAuthorYear(item);
  const rawDate = String(item.getField?.("date") ?? "");
  const year = rawDate.match(/\b(19|20)\d{2}\b/)?.[0] ?? undefined;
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
    if (att && !att.deleted && (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf")) {
      attachmentKey = att.key;
      break;
    }
  }

  const citekey =
    extractBetterBibTexCitekey(item) ??
    buildFallbackCitekey(authorsSummary, year, title, item.key);

  return {
    itemKey: item.key,
    attachmentKey,
    title,
    authorsSummary,
    year,
    venue,
    citekey,
  };
}

/**
 * Crops a normalized `[0..1]` rectangle from a base64 image data URL using an offscreen XHTML
 * `<canvas>` inside Zotero's main window (`FR-25.2`).
 */
async function cropDataUrlWithBox(
  win: Window,
  dataUrl: string,
  box: SlideCropBox,
): Promise<{ dataUrl: string; mimeType: string; width: number; height: number } | null> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = win.document.createElementNS(XHTML_NS, "img") as HTMLImageElement;
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = dataUrl;
    });

    const natW = img.naturalWidth || img.width || 0;
    const natH = img.naturalHeight || img.height || 0;
    if (natW < 10 || natH < 10) return null;

    const sx = Math.max(0, Math.min(natW - 10, Math.round(box.x * natW)));
    const sy = Math.max(0, Math.min(natH - 10, Math.round(box.y * natH)));
    const sw = Math.max(10, Math.min(natW - sx, Math.round(box.w * natW)));
    const sh = Math.max(10, Math.min(natH - sy, Math.round(box.h * natH)));

    const maxDim = 1500;
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const outW = Math.max(1, Math.round(sw * scale));
    const outH = Math.max(1, Math.round(sh * scale));

    const canvas = win.document.createElementNS(XHTML_NS, "canvas") as HTMLCanvasElement;
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

    let croppedUrl = canvas.toDataURL("image/png");
    let mimeType = "image/png";
    if (croppedUrl.length > 680_000) {
      croppedUrl = canvas.toDataURL("image/jpeg", 0.9);
      mimeType = "image/jpeg";
    }
    return { dataUrl: croppedUrl, mimeType, width: outW, height: outH };
  } catch (err) {
    logger.debug(`cropDataUrlWithBox failed: ${formatZoteroError(err)}`);
    return null;
  }
}

/**
 * Reads any existing Zotero saved PDF image/area annotations (`annotationType === "image"`) from
 * a paper's primary PDF attachment so user-curated crops are automatically ready for slides (`FR-25.2`).
 */
async function collectSavedZoteroAreaFigures(
  paper: Zotero.Item,
  meta: SlideSourcePaperMeta,
): Promise<SlideFigureCandidate[]> {
  if (typeof Zotero === "undefined" || !meta.attachmentKey) return [];
  const io = getIoUtils();
  const annApi = (
    Zotero as unknown as {
      Annotations?: { getCacheImagePath?: (item: Zotero.Item) => string };
    }
  ).Annotations;
  if (!io || !annApi?.getCacheImagePath) return [];

  const att = Zotero.Items.getByLibraryAndKey(paper.libraryID, meta.attachmentKey);
  if (!att || att.deleted) return [];

  const out: SlideFigureCandidate[] = [];
  try {
    const anns = (
      att as Zotero.Item & { getAnnotations?: () => Zotero.Item[] }
    ).getAnnotations?.() ?? [];
    let count = 0;
    for (const ann of anns) {
      if (!ann || ann.deleted) continue;
      const aType = String(
        (ann as unknown as { annotationType?: string }).annotationType ?? "",
      ).toLowerCase();
      if (aType !== "image") continue;

      const cachePath = annApi.getCacheImagePath(ann);
      if (!cachePath || !(await io.exists(cachePath))) continue;
      const bytes = await io.read(cachePath);
      if (bytes.length === 0 || bytes.length > 2_500_000) continue;

      let pageNumber = 1;
      try {
        const rawPos = (ann as unknown as { annotationPosition?: unknown }).annotationPosition;
        const pos =
          typeof rawPos === "string"
            ? (JSON.parse(rawPos) as { pageIndex?: number })
            : (rawPos as { pageIndex?: number } | undefined);
        if (typeof pos?.pageIndex === "number" && pos.pageIndex >= 0) {
          pageNumber = pos.pageIndex + 1;
        }
      } catch {
        // Default page 1
      }

      count += 1;
      const comment = String(ann.annotationComment ?? "").trim();
      out.push({
        id: `zann-${ann.key}`,
        itemKey: meta.itemKey,
        attachmentKey: meta.attachmentKey,
        paperTitle: meta.title,
        pageNumber,
        label: comment ? comment.slice(0, 36) : `Saved Crop #${count}`,
        caption: comment || `Saved Zotero PDF crop from page ${pageNumber}`,
        source: "zotero-area-annotation",
        dataUrl: `data:image/png;base64,${encodeBase64(bytes)}`,
        mimeType: "image/png",
      });
      if (out.length >= 4) break;
    }
  } catch (err) {
    logger.debug(`collectSavedZoteroAreaFigures skipped: ${formatZoteroError(err)}`);
  }
  return out;
}

class SlidesStudioManager {
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly paperPagesCache = new Map<string, SlidePaperPagesInput[]>();
  private deckCache: PrismSlideDeck[] | null = null;

  private getPaperCacheKey(itemKeys: readonly string[], libraryID?: number): string {
    return `${libraryID ?? 0}:${[...itemKeys].sort().join(",")}`;
  }

  private setPaperCache(key: string, inputs: SlidePaperPagesInput[]): void {
    if (this.paperPagesCache.size >= 8) {
      const oldest = this.paperPagesCache.keys().next().value;
      if (oldest) this.paperPagesCache.delete(oldest);
    }
    this.paperPagesCache.set(key, inputs);
  }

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
    return pathUtils.join(profileDir, "prism-cache", "slides-decks.v1.json");
  }

  private async ensureDecksLoaded(): Promise<PrismSlideDeck[]> {
    if (this.deckCache) return this.deckCache;
    const io = getIoUtils();
    const filePath = this.getHistoryCachePath();
    if (!io || !filePath) {
      this.deckCache = [];
      return this.deckCache;
    }
    try {
      if (await io.exists(filePath)) {
        const raw = await io.readUTF8(filePath);
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          this.deckCache = parsed.filter(
            (d): d is PrismSlideDeck =>
              Boolean(d && typeof d === "object" && typeof (d as PrismSlideDeck).id === "string"),
          );
          return this.deckCache;
        }
      }
    } catch (err) {
      logger.debug(`Failed loading slides cache: ${formatZoteroError(err)}`);
    }
    this.deckCache = [];
    return this.deckCache;
  }

  private async flushDecksToDisk(): Promise<void> {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    const filePath = this.getHistoryCachePath();
    if (!io || !pathUtils || !profileDir || !filePath || !this.deckCache) return;
    try {
      await io.makeDirectory(pathUtils.join(profileDir, "prism-cache"), {
        ignoreExisting: true,
        createAncestors: true,
      });
      await io.writeUTF8(filePath, JSON.stringify(this.deckCache.slice(0, MAX_CACHED_DECKS)));
    } catch (err) {
      logger.debug(`Failed writing slides cache: ${formatZoteroError(err)}`);
    }
  }

  public async listHistorySummaries(): Promise<SlideDeckHistorySummary[]> {
    const decks = await this.ensureDecksLoaded();
    return [...decks]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((d) => ({
        id: d.id,
        title: d.title,
        preset: d.preset,
        theme: d.theme,
        slideCount: d.slides.length,
        figureCount: d.figures.length,
        sourcePaperKeys: d.sourcePaperKeys,
        updatedAt: d.updatedAt,
      }));
  }

  public async loadDeckById(deckId: string): Promise<PrismSlideDeck | undefined> {
    const decks = await this.ensureDecksLoaded();
    return decks.find((d) => d.id === deckId);
  }

  public async saveDeckLocal(deck: PrismSlideDeck): Promise<SlideDeckHistorySummary[]> {
    const decks = await this.ensureDecksLoaded();
    const updated: PrismSlideDeck = { ...deck, updatedAt: Date.now() };
    const idx = decks.findIndex((d) => d.id === deck.id);
    if (idx >= 0) {
      decks[idx] = updated;
    } else {
      decks.unshift(updated);
    }
    decks.sort((a, b) => b.updatedAt - a.updatedAt);
    this.deckCache = decks.slice(0, MAX_CACHED_DECKS);
    await this.flushDecksToDisk();
    return this.listHistorySummaries();
  }

  public async deleteDeckLocal(deckId: string): Promise<SlideDeckHistorySummary[]> {
    const decks = await this.ensureDecksLoaded();
    this.deckCache = decks.filter((d) => d.id !== deckId);
    await this.flushDecksToDisk();
    return this.listHistorySummaries();
  }

  public async duplicateDeckLocal(deckId: string): Promise<{
    history: SlideDeckHistorySummary[];
    duplicatedDeck?: PrismSlideDeck;
  }> {
    const source = await this.loadDeckById(deckId);
    if (!source) {
      return { history: await this.listHistorySummaries() };
    }
    const now = Date.now();
    const copy: PrismSlideDeck = {
      ...source,
      id: `deck-${createUuid().slice(0, 10)}`,
      title: `${source.title} (Copy)`.slice(0, 160),
      slides: source.slides.map((s) => ({
        ...s,
        id: `slide-${createUuid().slice(0, 8)}`,
      })),
      agentMessages: [],
      createdAt: now,
      updatedAt: now,
    };
    const history = await this.saveDeckLocal(copy);
    return { history, duplicatedDeck: copy };
  }

  /**
   * Searches regular Zotero library items for the in-studio Source Paper Picker
   * so Slides Studio operates as a fully independent Zotero workspace component.
   */
  public async searchSourcePapers(
    win: Window,
    query: string,
    libraryIDOverride?: number,
  ): Promise<{ papers: SlideSourcePaperMeta[]; error?: string }> {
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
      const sliceIds = trimmed ? ids.slice(0, 60) : ids.slice(-45).reverse();
      const loaded = sliceIds.length > 0 ? await Zotero.Items.getAsync(sliceIds) : [];

      const results: Array<{ meta: SlideSourcePaperMeta; score: number }> = [];
      const seen = new Set<string>();
      const needle = trimmed.toLowerCase();

      for (const item of loaded) {
        if (!item || item.deleted || !item.isRegularItem?.() || isInternalItem(item)) continue;
        if (seen.has(item.key)) continue;
        seen.add(item.key);
        const meta = buildSourcePaperMeta(item);
        let score = meta.attachmentKey ? 20 : 0;
        if (needle) {
          const tLower = meta.title.toLowerCase();
          if (tLower === needle) score += 100;
          else if (tLower.startsWith(needle)) score += 60;
          else if (tLower.includes(needle)) score += 40;
          else if ((meta.authorsSummary ?? "").toLowerCase().includes(needle)) score += 30;
          else if ((meta.year ?? "").includes(needle)) score += 15;
        }
        results.push({ meta, score });
      }

      results.sort((a, b) => b.score - a.score);
      return { papers: results.slice(0, 28).map((r) => r.meta) };
    } catch (err) {
      logger.debug(`Slides source paper search warning: ${formatZoteroError(err)}`);
      return { papers: [], error: formatZoteroError(err) };
    }
  }

  private buildAvailableModelRoutes(): {
    availableModels: SlidesModelRouteOption[];
    activeProviderId: string | null;
    activeModel: string | null;
    activeReasoningEffort: import("../core/types").ReasoningEffort | undefined;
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
    const effProviderId = resolved.profile?.id ?? activeId ?? null;
    const effModel = resolved.profile?.model ?? null;
    const effortMap = providerStore.getEffortByProvider();
    const activeReasoningEffort = effProviderId ? effortMap[effProviderId] : undefined;

    return {
      availableModels: routes,
      activeProviderId: effProviderId,
      activeModel: effModel,
      activeReasoningEffort,
    };
  }

  private resolveTargetPapers(
    win: Window,
    itemKeys?: string[],
    libraryIDOverride?: number,
  ): { items: Zotero.Item[]; libraryID: number } {
    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    const libraryID =
      libraryIDOverride ??
      ctx.libraryID ??
      (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);

    if (typeof Zotero === "undefined") {
      return { items: [], libraryID };
    }

    const out: Zotero.Item[] = [];
    const seen = new Set<string>();
    const addKey = (key?: string | null) => {
      if (!key || seen.has(key) || out.length >= MAX_SLIDE_PAPERS) return;
      const raw = Zotero.Items.getByLibraryAndKey(libraryID, key);
      if (!raw || raw.deleted) return;
      const reg = raw.isRegularItem?.()
        ? raw
        : raw.parentItem?.isRegularItem?.()
          ? raw.parentItem
          : null;
      if (!reg || reg.deleted || isInternalItem(reg) || seen.has(reg.key)) return;
      seen.add(reg.key);
      out.push(reg);
    };

    for (const k of itemKeys ?? []) addKey(k);
    if (out.length === 0 && ctx.itemKey) addKey(ctx.itemKey);

    if (out.length === 0) {
      const zWin = win as Window & { ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] } };
      for (const sel of zWin.ZoteroPane?.getSelectedItems?.() ?? []) {
        if (out.length >= MAX_SLIDE_PAPERS) break;
        const reg = sel.isRegularItem?.()
          ? sel
          : sel.parentItem?.isRegularItem?.()
            ? sel.parentItem
            : null;
        if (reg && !reg.deleted && !isInternalItem(reg) && !seen.has(reg.key)) {
          seen.add(reg.key);
          out.push(reg);
        }
      }
    }

    return { items: out, libraryID };
  }

  public async buildInitContext(
    win: Window,
    opts?: {
      itemKeys?: string[];
      libraryID?: number;
      focusHint?: string;
      seedContextSummary?: string;
      deckId?: string;
    },
  ): Promise<SlidesStudioInitContext> {
    const { items, libraryID } = this.resolveTargetPapers(win, opts?.itemKeys, opts?.libraryID);
    const sourcePapers = items.map(buildSourcePaperMeta);
    const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
    const resolvedLang = resolveTargetResponseLanguage(persona);
    const defaultLanguage = resolvedLang.promptLanguageName || "auto";
    const history = await this.listHistorySummaries();
    const initialDeck = opts?.deckId ? await this.loadDeckById(opts.deckId) : undefined;
    const modelMeta = this.buildAvailableModelRoutes();

    return {
      libraryID,
      sourcePapers,
      defaultLanguage,
      focusHint: opts?.focusHint,
      seedContextSummary: opts?.seedContextSummary,
      history,
      initialDeck,
      availableModels: modelMeta.availableModels,
      activeProviderId: modelMeta.activeProviderId,
      activeModel: modelMeta.activeModel,
      activeReasoningEffort: modelMeta.activeReasoningEffort,
    };
  }

  private resolveChatProfile(overrideProviderId?: string, overrideModel?: string): {
    profile: ProviderProfile;
    apiKey: string;
  } | null {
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

  /**
   * Interactive Plan-First Stage: Extracts paper pages, auto-crops figures, and runs Pass 1
   * high-reasoning narrative Storyboard Planning so the user can inspect, reorder, edit, and
   * approve the blueprint before Pass 2/3 slide execution (Gamma / Manus / Paper2Slides style).
   */
  public async planDeck(params: {
    win: Window;
    request: SlidesGenerateRequest;
    runtime: ProviderRuntime;
    onProgress?: (update: {
      phase: SlidesStudioProgressPhase;
      detail?: string;
      percent?: number;
      steps?: SlideAgentStepRecord[];
      reasoningDelta?: string;
      planPreview?: SlideDeckPlan;
    }) => void;
  }): Promise<{
    ok: boolean;
    plan?: SlideDeckPlan;
    figures?: SlideFigureCandidate[];
    sourcePapers?: SlideSourcePaperMeta[];
    visionInspectedFigures?: number;
    reasoning?: string;
    steps?: SlideAgentStepRecord[];
    aborted?: boolean;
    error?: string;
    privacyBlocked?: SlidesPrivacyBlocked;
  }> {
    const { win, request, runtime, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(request.requestId, ctrl);
    const agentDepth: SlideAgentDepth = request.agentDepth ?? "deep";

    const steps: SlideAgentStepRecord[] = [
      { phase: "extracting", label: "Deep paper reading", status: "pending" },
      { phase: "cropping", label: "Figure & table recognition", status: "pending" },
      { phase: "planning", label: "Narrative reasoning & storyboard plan", status: "pending" },
    ];
    const stepStartTimes = new Map<SlidesStudioProgressPhase, number>();
    const snapshotSteps = () => steps.map((s) => ({ ...s }));

    const beginStep = (phase: SlidesStudioProgressPhase, detail: string, percent: number) => {
      stepStartTimes.set(phase, Date.now());
      for (const s of steps) {
        if (s.phase === phase) {
          s.status = "active";
          s.detail = detail;
        }
      }
      onProgress?.({ phase, detail, percent, steps: snapshotSteps() });
    };

    const finishStep = (phase: SlidesStudioProgressPhase, detail?: string) => {
      const started = stepStartTimes.get(phase);
      const dur = started ? Math.max(1, Date.now() - started) : undefined;
      for (const s of steps) {
        if (s.phase === phase) {
          s.status = "done";
          if (detail) s.detail = detail;
          if (dur !== undefined) s.durationMs = dur;
        }
      }
    };

    let accumulatedReasoning = "";
    let pendingReasoningChunk = "";
    let lastReasoningFlushAt = 0;
    const flushReasoning = (force = false) => {
      if (!pendingReasoningChunk) return;
      const now = Date.now();
      if (!force && now - lastReasoningFlushAt < 180) return;
      const chunk = pendingReasoningChunk;
      pendingReasoningChunk = "";
      lastReasoningFlushAt = now;
      onProgress?.({
        phase: "planning",
        percent: 78,
        steps: snapshotSteps(),
        reasoningDelta: chunk,
      });
    };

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
      const { items, libraryID } = this.resolveTargetPapers(win, request.itemKeys, request.libraryID);
      if (items.length === 0) {
        return {
          ok: false,
          error: "No Zotero papers selected. Search & pick 1–5 papers in Studio first.",
        };
      }

      const privacyEval = await evaluatePrivacyForZoteroTargets({ profile, items, libraryID });
      if (!privacyEval.decision.allowed) {
        return {
          ok: false,
          error:
            privacyEval.decision.reason === "metadata_ambiguous"
              ? "Privacy Guardrail could not verify item protection metadata (fail-closed)."
              : "Blocked by Local-Only Privacy Guardrail. Switch to a local provider (e.g., Ollama) to plan slides for this paper.",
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

      const preferredEffort =
        request.overrideReasoningEffort ?? (agentDepth === "deep" ? "high" : "medium");
      const { reasoningEffort, supportsVision } = resolveSlidesReasoningCapabilities(
        profile,
        preferredEffort,
      );
      const promptCacheKey = buildPromptCacheKey(
        `${profile.id}|${profile.model}|${items.map((i) => i.key).join("-")}|${request.preset}|${request.theme}`,
        "prism-slides-v1",
      );

      beginStep("extracting", `${items.length} paper(s)`, 18);
      const paperInputs: SlidePaperPagesInput[] = [];
      let totalPages = 0;
      for (const item of items) {
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        const meta = buildSourcePaperMeta(item);
        const bundle = await extractPaperBundle(win, item, null, undefined, {
          maxPages: 45,
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        meta.totalPages = bundle.totalPages ?? bundle.pages.length;
        totalPages += bundle.pages.length;
        if (!meta.attachmentKey && bundle.attachmentKey) {
          meta.attachmentKey = bundle.attachmentKey;
        }
        paperInputs.push({ meta, pages: bundle.pages });
      }
      this.setPaperCache(
        this.getPaperCacheKey(
          items.map((i) => i.key),
          libraryID,
        ),
        paperInputs,
      );
      finishStep("extracting", `${items.length} paper(s) · ${totalPages} pages`);

      beginStep("cropping", "Recognizing figure & table bounds from PDF geometry…", 44);
      const allFigures = await this.extractFiguresForPapers(win, items, paperInputs, libraryID, ctrl.signal);
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      finishStep(
        "cropping",
        allFigures.length > 0
          ? `${allFigures.length} figure(s) cropped${supportsVision ? " · vision enabled" : ""}`
          : "No figures detected",
      );

      const effortTag = reasoningEffort ? ` · ${reasoningEffort} reasoning` : "";
      beginStep("planning", `${profile.name} · ${profile.model}${effortTag}`, 72);

      const { messages: planMessages, visionInspectedFigures } = buildSlideDeckPlanningMessages({
        papers: paperInputs,
        figures: allFigures,
        preset: request.preset,
        theme: request.theme,
        customAccentHex: request.customAccentHex,
        audienceTone: request.audienceTone,
        visualDensity: request.visualDensity,
        targetLanguage: request.targetLanguage,
        customInstructions: request.customInstructions,
        seedContextSummary: request.seedContextSummary,
        attachFigureImages: supportsVision,
      });

      const planRes = await streamChatCompletion({
        profile,
        apiKey,
        messages: planMessages,
        signal: ctrl.signal,
        reasoningEffort,
        enableNativeTools: false,
        enablePromptCaching: true,
        promptCacheKey,
        maxOutputTokens: 4_096,
        maxTransientRetries: 2,
        runtime,
        callbacks: {
          onReasoningDelta: (delta) => {
            if (!delta) return;
            if (accumulatedReasoning.length < 4_500) accumulatedReasoning += delta;
            pendingReasoningChunk += delta;
            flushReasoning(false);
          },
        },
      });
      flushReasoning(true);
      if (planRes.aborted || ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }
      if (planRes.usage) {
        void usageLedgerManager.recordUsage({ profile, usage: planRes.usage, kind: "chat" });
      }

      const plan = parseSlideDeckPlanResponse(planRes.text, allFigures);
      if (!plan || plan.slideBlueprints.length === 0) {
        return {
          ok: false,
          error:
            "Could not parse a structured Storyboard Blueprint from the model output. Please retry or switch models.",
        };
      }

      finishStep(
        "planning",
        `${plan.slideBlueprints.length} slides planned${visionInspectedFigures > 0 ? ` · ${visionInspectedFigures} visuals inspected` : ""}`,
      );

      return {
        ok: true,
        plan,
        figures: allFigures,
        sourcePapers: paperInputs.map((p) => p.meta),
        visionInspectedFigures,
        reasoning: (planRes.reasoning || accumulatedReasoning).trim() || undefined,
        steps: snapshotSteps(),
      };
    } catch (err) {
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      logger.error(err, "Slide deck storyboard planning failed");
      return { ok: false, error: formatZoteroError(err) };
    } finally {
      this.activeControllers.delete(request.requestId);
    }
  }

  private async extractFiguresForPapers(
    win: Window,
    items: Zotero.Item[],
    paperInputs: SlidePaperPagesInput[],
    libraryID: number,
    signal: AbortSignal,
  ): Promise<SlideFigureCandidate[]> {
    const allFigures: SlideFigureCandidate[] = [];

    for (let i = 0; i < items.length; i += 1) {
      if (signal.aborted) return allFigures;
      const savedFigs = await collectSavedZoteroAreaFigures(items[i]!, paperInputs[i]!.meta);
      allFigures.push(...savedFigs);
    }

    const captionCandidates = detectFigureAndTableCandidatesFromPages(paperInputs, 16);
    const pagesByItem = new Map<string, Set<number>>();
    for (const cand of captionCandidates) {
      let set = pagesByItem.get(cand.itemKey);
      if (!set) {
        set = new Set<number>();
        pagesByItem.set(cand.itemKey, set);
      }
      set.add(cand.pageNumber);
    }

    const maxPerPaper = Math.max(3, Math.floor(10 / Math.max(1, paperInputs.length)));
    for (const pInput of paperInputs) {
      if (signal.aborted) return allFigures;
      const candPages = Array.from(pagesByItem.get(pInput.meta.itemKey) ?? []);
      const targetPages = candPages.length > 0 ? candPages : [1, 2, 3];
      const accurateFigs = await extractAccurateFiguresFromPdfPaper({
        win,
        meta: pInput.meta,
        candidatePages: targetPages,
        libraryID,
        maxFigures: maxPerPaper,
        signal,
      });

      if (accurateFigs.length > 0) {
        allFigures.push(...accurateFigs);
        continue;
      }

      const fallbackCands = captionCandidates
        .filter((c) => c.itemKey === pInput.meta.itemKey)
        .slice(0, 4);
      if (fallbackCands.length > 0) {
        const pageNums = Array.from(new Set(fallbackCands.map((c) => c.pageNumber))).slice(0, 4);
        const res = await renderPaperPageImages(win, pInput.meta.itemKey, pageNums, libraryID);
        const renderedMap = new Map<number, string>();
        for (const entry of res.rendered) {
          renderedMap.set(
            entry.pageNumber,
            `data:${entry.image.mimeType};base64,${entry.image.dataBase64}`,
          );
        }
        for (const cand of fallbackCands) {
          if (signal.aborted) return allFigures;
          const pageUrl = renderedMap.get(cand.pageNumber);
          if (!pageUrl || !cand.cropBox) continue;
          const cropped = await cropDataUrlWithBox(win, pageUrl, cand.cropBox);
          if (cropped) {
            allFigures.push({
              ...cand,
              dataUrl: cropped.dataUrl,
              mimeType: cropped.mimeType,
              width: cropped.width,
              height: cropped.height,
            });
          }
        }
      }
    }

    return allFigures;
  }

  public async generateDeck(params: {
    win: Window;
    request: SlidesGenerateRequest;
    runtime: ProviderRuntime;
    onProgress?: (update: {
      phase: SlidesStudioProgressPhase;
      detail?: string;
      percent?: number;
      steps?: SlideAgentStepRecord[];
      reasoningDelta?: string;
      planPreview?: SlideDeckPlan;
      critiquePreview?: string;
    }) => void;
  }): Promise<{
    ok: boolean;
    deck?: PrismSlideDeck;
    aborted?: boolean;
    error?: string;
    privacyBlocked?: SlidesPrivacyBlocked;
  }> {
    const { win, request, runtime, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(request.requestId, ctrl);
    const runStartedAt = Date.now();
    const agentDepth: SlideAgentDepth = request.agentDepth ?? "deep";

    const steps: SlideAgentStepRecord[] = [
      { phase: "extracting", label: "Deep paper reading", status: "pending" },
      { phase: "cropping", label: "Figure & table recognition", status: "pending" },
      { phase: "planning", label: "Narrative reasoning & storyboard plan", status: "pending" },
      { phase: "designing", label: "Grounded slide execution", status: "pending" },
      {
        phase: "critiquing",
        label: "Editorial self-critique & refinement",
        status: agentDepth === "deep" ? "pending" : "skipped",
      },
      { phase: "auditing", label: "Citation & visual quality audit", status: "pending" },
    ];
    const stepStartTimes = new Map<SlidesStudioProgressPhase, number>();
    const snapshotSteps = () => steps.map((s) => ({ ...s }));

    const beginStep = (
      phase: SlidesStudioProgressPhase,
      detail: string,
      percent: number,
      extra?: { planPreview?: SlideDeckPlan; critiquePreview?: string },
    ) => {
      stepStartTimes.set(phase, Date.now());
      for (const s of steps) {
        if (s.phase === phase) {
          s.status = "active";
          s.detail = detail;
        }
      }
      onProgress?.({
        phase,
        detail,
        percent,
        steps: snapshotSteps(),
        ...extra,
      });
    };

    const finishStep = (phase: SlidesStudioProgressPhase, detail?: string) => {
      const started = stepStartTimes.get(phase);
      const dur = started ? Math.max(1, Date.now() - started) : undefined;
      for (const s of steps) {
        if (s.phase === phase) {
          s.status = "done";
          if (detail) s.detail = detail;
          if (dur !== undefined) s.durationMs = dur;
        }
      }
    };

    let accumulatedReasoning = "";
    let pendingReasoningChunk = "";
    let lastReasoningFlushAt = 0;
    let activeStreamPhase: SlidesStudioProgressPhase = "planning";
    let activeStreamPercent = 48;
    let activeStreamDetail = "";

    const flushReasoningStream = (force = false) => {
      if (!pendingReasoningChunk) return;
      const now = Date.now();
      if (!force && now - lastReasoningFlushAt < 180) return;
      const chunk = pendingReasoningChunk;
      pendingReasoningChunk = "";
      lastReasoningFlushAt = now;
      onProgress?.({
        phase: activeStreamPhase,
        detail: activeStreamDetail,
        percent: activeStreamPercent,
        steps: snapshotSteps(),
        reasoningDelta: chunk,
      });
    };

    const appendReasoningDelta = (delta: string) => {
      if (!delta) return;
      if (accumulatedReasoning.length < 4_500) {
        accumulatedReasoning += delta;
      }
      pendingReasoningChunk += delta;
      flushReasoningStream(false);
    };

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
      const { items, libraryID } = this.resolveTargetPapers(win, request.itemKeys, request.libraryID);
      if (items.length === 0) {
        return {
          ok: false,
          error: "No Zotero papers selected. Open a PDF or select 1–5 papers first.",
        };
      }

      // ── NFR-2 Fail-Closed Privacy Guardrail BEFORE extracting or sending paper contents ──
      const privacyEval = await evaluatePrivacyForZoteroTargets({
        profile,
        items,
        libraryID,
      });
      if (!privacyEval.decision.allowed) {
        return {
          ok: false,
          error:
            privacyEval.decision.reason === "metadata_ambiguous"
              ? "Privacy Guardrail could not verify item protection metadata (fail-closed)."
              : "Blocked by Local-Only Privacy Guardrail. Switch to a local provider (e.g., Ollama) to generate slides for this paper.",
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

      const preferredEffort =
        request.overrideReasoningEffort ?? (agentDepth === "deep" ? "high" : "medium");
      const { reasoningEffort, supportsVision } = resolveSlidesReasoningCapabilities(
        profile,
        preferredEffort,
      );
      const promptCacheKey = buildPromptCacheKey(
        `${profile.id}|${profile.model}|${items.map((i) => i.key).join("-")}|${request.preset}|${request.theme}`,
        "prism-slides-v1",
      );

      // ── Stage 1: Extract full text pages across source papers (reuse cache when continuing from Plan-First) ──
      const cacheKey = this.getPaperCacheKey(
        items.map((i) => i.key),
        libraryID,
      );
      let paperInputs: SlidePaperPagesInput[] = [];
      const cachedPaperInputs = request.approvedPlan ? this.paperPagesCache.get(cacheKey) : undefined;
      if (cachedPaperInputs && cachedPaperInputs.length > 0) {
        paperInputs = cachedPaperInputs;
        const cachedPages = paperInputs.reduce((acc, p) => acc + p.pages.length, 0);
        finishStep("extracting", `${items.length} paper(s) · ${cachedPages} pages (cached)`);
      } else {
        beginStep("extracting", `${items.length} paper(s)`, 10);
        let totalExtractedPages = 0;
        for (const item of items) {
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          const meta = buildSourcePaperMeta(item);
          const bundle = await extractPaperBundle(win, item, null, undefined, {
            maxPages: 45,
            signal: ctrl.signal,
          });
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          meta.totalPages = bundle.totalPages ?? bundle.pages.length;
          totalExtractedPages += bundle.pages.length;
          if (!meta.attachmentKey && bundle.attachmentKey) {
            meta.attachmentKey = bundle.attachmentKey;
          }
          paperInputs.push({ meta, pages: bundle.pages });
        }
        this.setPaperCache(cacheKey, paperInputs);
        finishStep("extracting", `${items.length} paper(s) · ${totalExtractedPages} pages`);
      }

      // ── Stage 2: Automatic multi-signal PDF figure/table recognition & tight cropping ───────
      let allFigures: SlideFigureCandidate[];
      if (request.approvedPlan && Array.isArray(request.cachedFigures)) {
        allFigures = [...request.cachedFigures];
        finishStep(
          "cropping",
          allFigures.length > 0
            ? `${allFigures.length} figure(s) ready from blueprint`
            : "No figures selected",
        );
      } else {
        beginStep("cropping", "Recognizing figure & table bounds from PDF geometry…", 24);
        allFigures = await this.extractFiguresForPapers(win, items, paperInputs, libraryID, ctrl.signal);
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        finishStep(
          "cropping",
          allFigures.length > 0
            ? `${allFigures.length} figure(s) cropped${supportsVision ? " · vision enabled" : ""}`
            : "No figures detected",
        );
      }

      const sharedPromptInput = {
        papers: paperInputs,
        figures: allFigures,
        preset: request.preset,
        theme: request.theme,
        customAccentHex: request.customAccentHex,
        audienceTone: request.audienceTone,
        visualDensity: request.visualDensity,
        targetLanguage: request.targetLanguage,
        customInstructions: request.customInstructions,
        seedContextSummary: request.seedContextSummary,
        attachFigureImages: supportsVision,
      };

      // ── Stage 3 (Pass 1): Deep Reasoning & Narrative Storyboard Planning (or use User-Approved Blueprint) ──
      const effortTag = reasoningEffort ? ` · ${reasoningEffort} reasoning` : "";
      let plan: SlideDeckPlan | null = null;
      let rawPlanNotes = "";
      let visionInspectedFigures = supportsVision ? Math.min(allFigures.length, 6) : 0;

      if (request.approvedPlan) {
        plan = request.approvedPlan;
        finishStep(
          "planning",
          `${plan.slideBlueprints.length} slides approved by researcher`,
        );
      } else {
        activeStreamPhase = "planning";
        activeStreamPercent = 40;
        activeStreamDetail = `${profile.name} · ${profile.model}${effortTag}`;
        beginStep("planning", activeStreamDetail, activeStreamPercent);

        const builtPlan = buildSlideDeckPlanningMessages(sharedPromptInput);
        visionInspectedFigures = builtPlan.visionInspectedFigures;

        try {
          const planRes = await streamChatCompletion({
            profile,
            apiKey,
            messages: builtPlan.messages,
            signal: ctrl.signal,
            reasoningEffort,
            enableNativeTools: false,
            enablePromptCaching: true,
            promptCacheKey,
            maxOutputTokens: 4_096,
            maxTransientRetries: 2,
            runtime,
            callbacks: {
              onReasoningDelta: (delta) => appendReasoningDelta(delta),
            },
          });
          flushReasoningStream(true);
          if (planRes.aborted || ctrl.signal.aborted) {
            return { ok: false, aborted: true };
          }
          if (planRes.usage) {
            void usageLedgerManager.recordUsage({ profile, usage: planRes.usage, kind: "chat" });
          }
          plan = parseSlideDeckPlanResponse(planRes.text, allFigures);
          if (!plan && planRes.text.trim()) {
            rawPlanNotes = planRes.text.trim();
          }
          finishStep(
            "planning",
            plan
              ? `${plan.slideBlueprints.length} slides planned${visionInspectedFigures > 0 ? ` · ${visionInspectedFigures} visuals inspected` : ""}`
              : "Narrative notes prepared",
          );
        } catch (planErr) {
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          logger.debug(`Slides planning pass soft-fallback: ${formatZoteroError(planErr)}`);
          finishStep("planning", "Proceeding directly to deck execution");
        }
      }

      // ── Stage 4 (Pass 2): Storyboard-Guided Grounded Slide Execution ──────────────────────
      activeStreamPhase = "designing";
      activeStreamPercent = agentDepth === "deep" ? 64 : 76;
      activeStreamDetail = `${profile.name} · ${profile.model}${effortTag}`;
      beginStep("designing", activeStreamDetail, activeStreamPercent, {
        ...(plan ? { planPreview: plan } : {}),
      });
      if (accumulatedReasoning.length > 0 && accumulatedReasoning.length < 4_200) {
        appendReasoningDelta("\n\n");
      }

      const execMessages = buildSlideDeckGenerationMessages({
        ...sharedPromptInput,
        plan,
        rawPlanNotes: plan ? undefined : rawPlanNotes,
      });

      const llmRes = await streamChatCompletion({
        profile,
        apiKey,
        messages: execMessages,
        signal: ctrl.signal,
        reasoningEffort,
        enableNativeTools: false,
        enablePromptCaching: true,
        promptCacheKey,
        maxOutputTokens: 12_288,
        maxTransientRetries: 2,
        runtime,
        callbacks: {
          onReasoningDelta: (delta) => appendReasoningDelta(delta),
        },
      });
      flushReasoningStream(true);

      if (llmRes.aborted || ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }

      if (llmRes.usage) {
        void usageLedgerManager.recordUsage({
          profile,
          usage: llmRes.usage,
          kind: "chat",
        });
      }

      const draftDeck = parseSlideDeckResponse(llmRes.text, {
        papers: paperInputs,
        figures: allFigures,
        preset: request.preset,
        theme: request.theme,
        customAccentHex: request.customAccentHex,
        audienceTone: request.audienceTone,
        visualDensity: request.visualDensity,
        targetLanguage: request.targetLanguage,
        model: profile.model,
        providerName: profile.name,
      });

      if (!draftDeck) {
        return {
          ok: false,
          error:
            "Could not parse structured slide deck from the model output. Please retry or switch to a stronger model.",
        };
      }
      finishStep("designing", `${draftDeck.slides.length} slides drafted`);

      // ── Stage 5 (Pass 3 — Deep Studio Agent): Editorial Self-Critique & Surgical Revision ─
      let finalDeck = draftDeck;
      let critiqueSummary: string | undefined;
      let strengths: string[] | undefined;
      let improvementsMade: string[] | undefined;
      let revisedSlideNumbers: number[] | undefined;

      if (agentDepth === "deep") {
        activeStreamPhase = "critiquing";
        activeStreamPercent = 84;
        activeStreamDetail = "Reviewing assertions, visual rhythm, citations & speaker notes…";
        beginStep("critiquing", activeStreamDetail, activeStreamPercent);
        if (accumulatedReasoning.length > 0 && accumulatedReasoning.length < 4_200) {
          appendReasoningDelta("\n\n");
        }

        try {
          const critiqueMessages = buildSlideDeckCritiqueMessages({
            ...sharedPromptInput,
            draftDeck,
            plan,
          });
          const critiqueRes = await streamChatCompletion({
            profile,
            apiKey,
            messages: critiqueMessages,
            signal: ctrl.signal,
            reasoningEffort,
            enableNativeTools: false,
            enablePromptCaching: true,
            promptCacheKey,
            maxOutputTokens: 8_192,
            maxTransientRetries: 2,
            runtime,
            callbacks: {
              onReasoningDelta: (delta) => appendReasoningDelta(delta),
            },
          });
          flushReasoningStream(true);
          if (critiqueRes.aborted || ctrl.signal.aborted) {
            return { ok: false, aborted: true };
          }
          if (critiqueRes.usage) {
            void usageLedgerManager.recordUsage({
              profile,
              usage: critiqueRes.usage,
              kind: "chat",
            });
          }

          const applied = applySlideDeckCritiqueResponse(draftDeck, critiqueRes.text, paperInputs);
          finalDeck = applied.deck;
          critiqueSummary = applied.critiqueSummary;
          if (applied.strengths.length > 0) strengths = applied.strengths;
          if (applied.improvementsMade.length > 0) improvementsMade = applied.improvementsMade;
          if (applied.revisedSlideNumbers.length > 0) {
            revisedSlideNumbers = applied.revisedSlideNumbers;
          }
          finishStep(
            "critiquing",
            applied.revisedSlideNumbers.length > 0
              ? `Refined ${applied.revisedSlideNumbers.length} slide(s) (#${applied.revisedSlideNumbers.join(", #")})`
              : "Editorial check passed",
          );
        } catch (critErr) {
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          logger.debug(`Slides self-critique pass soft-fallback: ${formatZoteroError(critErr)}`);
          finishStep("critiquing", "Kept drafted deck");
        }
      }

      // ── Stage 6: Final Deterministic Citation & Visual Layout Verification ───────────────
      beginStep("auditing", "Finalizing typography, layout diversity & PDF citations…", 95, {
        ...(critiqueSummary ? { critiquePreview: critiqueSummary } : {}),
      });
      const { deck: auditedDeck } = auditAndPolishSlideDeck(finalDeck);
      finishStep("auditing", `Score ${auditedDeck.qualityReport?.score ?? 90}/100`);

      const trace: SlideAgentExecutionTrace = {
        depth: agentDepth,
        reasoningEffort,
        visionInspectedFigures,
        totalDurationMs: Math.max(1, Date.now() - runStartedAt),
        ...(plan ? { plan } : {}),
        ...(critiqueSummary ? { critiqueSummary } : {}),
        ...(strengths ? { strengths } : {}),
        ...(improvementsMade ? { improvementsMade } : {}),
        ...(revisedSlideNumbers ? { revisedSlideNumbers } : {}),
        ...(accumulatedReasoning.trim()
          ? { reasoningExcerpt: accumulatedReasoning.trim().slice(0, 3_200) }
          : {}),
        steps: snapshotSteps(),
      };

      const deckWithTrace: PrismSlideDeck = {
        ...auditedDeck,
        agentTrace: trace,
        updatedAt: Date.now(),
      };

      onProgress?.({
        phase: "auditing",
        detail: `Score ${deckWithTrace.qualityReport?.score ?? 90}/100`,
        percent: 100,
        steps: snapshotSteps(),
        ...(plan ? { planPreview: plan } : {}),
        ...(critiqueSummary ? { critiquePreview: critiqueSummary } : {}),
      });

      await this.saveDeckLocal(deckWithTrace);
      return { ok: true, deck: deckWithTrace };
    } catch (err) {
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      logger.error(err, "Slide deck generation failed");
      return { ok: false, error: formatZoteroError(err) };
    } finally {
      this.activeControllers.delete(request.requestId);
    }
  }

  public async regenerateSingleSlide(params: {
    win: Window;
    request: SlidesRegenerateSlideRequest;
    runtime: ProviderRuntime;
  }): Promise<{
    ok: boolean;
    slide?: SlideItem;
    qualityReport?: SlideDesignQualityReport;
    error?: string;
    privacyBlocked?: SlidesPrivacyBlocked;
  }> {
    const { win, request, runtime } = params;
    const slideIndex = request.deck.slides.findIndex((s) => s.id === request.slideId);
    if (slideIndex < 0) {
      return { ok: false, error: "Slide not found in deck." };
    }

    const ctrl = new AbortController();
    this.activeControllers.set(request.requestId, ctrl);
    try {
      const resolvedAuth = this.resolveChatProfile(
        request.overrideProviderId,
        request.overrideModel,
      );
      if (!resolvedAuth) {
        return { ok: false, error: "No AI provider configured." };
      }
      const { profile, apiKey } = resolvedAuth;
      const { items, libraryID } = this.resolveTargetPapers(
        win,
        request.deck.sourcePaperKeys,
        request.libraryID,
      );

      // Fail-closed Privacy Guardrail on single-slide regeneration
      if (items.length > 0) {
        const privacyEval = await evaluatePrivacyForZoteroTargets({
          profile,
          items,
          libraryID,
        });
        if (!privacyEval.decision.allowed) {
          return {
            ok: false,
            error: "Blocked by Local-Only Privacy Guardrail. Select a local provider to refine this slide.",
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
      }

      const paperInputs: SlidePaperPagesInput[] = [];
      for (const item of items) {
        const meta = buildSourcePaperMeta(item);
        const bundle = await extractPaperBundle(win, item, null, undefined, {
          maxPages: 30,
          signal: ctrl.signal,
        });
        paperInputs.push({ meta, pages: bundle.pages });
      }

      const { reasoningEffort, supportsVision } = resolveSlidesReasoningCapabilities(
        profile,
        request.overrideReasoningEffort ?? "high",
      );
      const messages = buildSingleSlideRegenerateMessages({
        deck: request.deck,
        slideIndex,
        instruction: request.instruction,
        papers: paperInputs,
        attachFigureImage: supportsVision,
      });

      const llmRes = await streamChatCompletion({
        profile,
        apiKey,
        messages,
        signal: ctrl.signal,
        reasoningEffort,
        enableNativeTools: false,
        enablePromptCaching: true,
        maxTransientRetries: 2,
        runtime,
      });

      if (llmRes.aborted || ctrl.signal.aborted) {
        return { ok: false, error: "Cancelled." };
      }

      if (llmRes.usage) {
        void usageLedgerManager.recordUsage({ profile, usage: llmRes.usage, kind: "chat" });
      }

      const updatedSlide = parseSingleSlideResponse(llmRes.text, {
        originalSlide: request.deck.slides[slideIndex]!,
        slideIndex,
        figures: request.deck.figures,
        papers: paperInputs,
      });
      if (!updatedSlide) {
        return { ok: false, error: "Failed to parse updated slide output." };
      }

      const nextSlides = [...request.deck.slides];
      nextSlides[slideIndex] = updatedSlide;
      const audited = auditAndPolishSlideDeck({ ...request.deck, slides: nextSlides });
      await this.saveDeckLocal(audited.deck);

      return {
        ok: true,
        slide: audited.deck.slides[slideIndex] ?? updatedSlide,
        qualityReport: audited.report,
      };
    } catch (err) {
      logger.error(err, "Single-slide regeneration failed");
      return { ok: false, error: formatZoteroError(err) };
    } finally {
      this.activeControllers.delete(request.requestId);
    }
  }

  /**
   * Runs a multi-turn conversational Deck Studio Agent turn that can inspect the full deck,
   * answer paper-grounded questions, and apply atomic multi-slide adjustments (update, add,
   * delete, reorder slides, or update deck metadata/theme) with high reasoning, Vision,
   * warm prompt caching, and fail-closed Privacy Guardrails.
   */
  public async runDeckAgentChat(params: {
    win: Window;
    request: SlideDeckAgentChatRequest;
    runtime: ProviderRuntime;
    onEvent?: (ev: {
      phase: "reading" | "thinking" | "tooling" | "applying";
      detail?: string;
      reasoningDelta?: string;
      toolActivity?: SlideAgentToolActivity;
    }) => void;
  }): Promise<{
    ok: boolean;
    reply?: string;
    reasoning?: string;
    toolActivities?: SlideAgentToolActivity[];
    deck?: PrismSlideDeck;
    actions?: SlideDeckAgentActionSummary[];
    focusSlideIndex?: number;
    durationMs?: number;
    aborted?: boolean;
    error?: string;
    privacyBlocked?: SlidesPrivacyBlocked;
  }> {
    const { win, request, runtime, onEvent } = params;
    const startedAt = Date.now();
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
          error: "No AI provider configured. Open Prism Settings to connect a cloud key or local model.",
        };
      }
      const { profile, apiKey } = resolvedAuth;
      const { items, libraryID } = this.resolveTargetPapers(
        win,
        request.deck.sourcePaperKeys,
        request.libraryID,
      );

      // Fail-closed Privacy Guardrail before any paper or deck data leaves Zotero
      if (items.length > 0) {
        const privacyEval = await evaluatePrivacyForZoteroTargets({
          profile,
          items,
          libraryID,
        });
        if (!privacyEval.decision.allowed) {
          return {
            ok: false,
            error:
              privacyEval.decision.reason === "metadata_ambiguous"
                ? "Blocked by Local-Only Privacy Guardrail (could not verify item tags/collections)."
                : "Blocked by Local-Only Privacy Guardrail. Switch to a local provider (e.g., Ollama) to chat with the Deck Agent for this paper.",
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
      }

      onEvent?.({ phase: "reading", detail: "Loading paper & deck context…" });
      const cacheKey = this.getPaperCacheKey(
        items.map((i) => i.key),
        libraryID,
      );
      let paperInputs = this.paperPagesCache.get(cacheKey);
      if (!paperInputs) {
        paperInputs = [];
        for (const item of items) {
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          const meta = buildSourcePaperMeta(item);
          const bundle = await extractPaperBundle(win, item, null, undefined, {
            maxPages: 40,
            signal: ctrl.signal,
          });
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          meta.totalPages = bundle.totalPages ?? bundle.pages.length;
          if (!meta.attachmentKey && bundle.attachmentKey) {
            meta.attachmentKey = bundle.attachmentKey;
          }
          paperInputs.push({ meta, pages: bundle.pages });
        }
        if (paperInputs.length > 0) {
          this.setPaperCache(cacheKey, paperInputs);
        }
      }

      const { reasoningEffort, supportsVision } = resolveSlidesReasoningCapabilities(
        profile,
        request.overrideReasoningEffort ?? "high",
      );
      const { messages, visionInspectedFigures } = buildSlideDeckAgentChatMessages({
        deck: request.deck,
        activeSlideIndex: request.activeSlideIndex,
        message: request.message,
        history: request.history,
        papers: paperInputs,
        attachFigureImages: supportsVision,
      });

      const promptCacheKey = buildPromptCacheKey(
        `slides-agent|${profile.id}|${profile.model}|${request.deck.id}|${request.deck.sourcePaperKeys.join("-")}`,
        "prism-slides-agent-v1",
      );

      onEvent?.({
        phase: "thinking",
        detail:
          visionInspectedFigures > 0
            ? `Reasoning (${reasoningEffort ?? "standard"}) · ${visionInspectedFigures} figure(s) inspected`
            : `Reasoning (${reasoningEffort ?? "standard"})…`,
      });

      let reasoningBuffer = "";
      let pendingReasoningChunk = "";
      let lastReasoningEmit = 0;
      const flushReasoning = (force = false) => {
        if (!pendingReasoningChunk) return;
        const now = Date.now();
        if (!force && now - lastReasoningEmit < 110) return;
        lastReasoningEmit = now;
        const delta = pendingReasoningChunk;
        pendingReasoningChunk = "";
        onEvent?.({ phase: "thinking", reasoningDelta: delta });
      };

      const workingMessages = [...messages];
      const workingDeck: PrismSlideDeck = {
        ...request.deck,
        figures: [...request.deck.figures],
      };
      const toolActivities: SlideAgentToolActivity[] = [];
      const defaultPaperKey =
        workingDeck.sourcePaperKeys[0] ?? paperInputs[0]?.meta.itemKey;
      const MAX_AGENT_ROUNDS = 3;
      let finalText = "";
      let combinedReasoning = "";

      for (let round = 0; round < MAX_AGENT_ROUNDS; round += 1) {
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        const roundReasoningStart = reasoningBuffer.length;
        const llmRes = await streamChatCompletion({
          profile,
          apiKey,
          messages: workingMessages,
          signal: ctrl.signal,
          reasoningEffort,
          maxOutputTokens: 8_192,
          enableNativeTools: false,
          enablePromptCaching: true,
          promptCacheKey,
          maxTransientRetries: 2,
          onAttemptReset: () => {
            reasoningBuffer = reasoningBuffer.slice(0, roundReasoningStart);
            pendingReasoningChunk = "";
          },
          runtime,
          callbacks: {
            onReasoningDelta: (delta) => {
              if (!delta) return;
              reasoningBuffer += delta;
              pendingReasoningChunk += delta;
              flushReasoning(false);
            },
          },
        });
        flushReasoning(true);

        if (llmRes.aborted || ctrl.signal.aborted) {
          return { ok: false, aborted: true };
        }

        if (llmRes.usage) {
          void usageLedgerManager.recordUsage({ profile, usage: llmRes.usage, kind: "chat" });
        }
        if (llmRes.reasoning?.trim()) {
          combinedReasoning = combinedReasoning
            ? `${combinedReasoning}\n\n${llmRes.reasoning.trim()}`
            : llmRes.reasoning.trim();
        }
        finalText = llmRes.text;

        const toolCalls =
          round < MAX_AGENT_ROUNDS - 1
            ? parseSlideDeckAgentToolCalls(llmRes.text, defaultPaperKey)
            : [];
        if (toolCalls.length === 0) {
          break;
        }

        // Execute autonomous host research & figure-cropping tools
        workingMessages.push({
          role: "assistant",
          parts: [{ type: "text", text: llmRes.text }],
        });

        const toolResultParts: LlmMessagePart[] = [
          {
            type: "text",
            text: "## Host Tool Results (Now emit your final JSON with `reply` + `operations`)",
          },
        ];

        for (const call of toolCalls) {
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          const actId = `tool-${createUuid().slice(0, 6)}`;

          if (call.tool === "inspect_pdf_pages" && call.pages?.length) {
            const pagesLabel = call.pages.map((p) => `p. ${p}`).join(", ");
            const runningAct: SlideAgentToolActivity = {
              id: actId,
              tool: "inspect_pdf_pages",
              label: `Reading PDF ${pagesLabel}`,
              status: "running",
            };
            toolActivities.push(runningAct);
            onEvent?.({
              phase: "tooling",
              detail: runningAct.label,
              toolActivity: { ...runningAct },
            });

            let targetInput: SlidePaperPagesInput | undefined = paperInputs.find(
              (p) => p.meta.itemKey === call.itemKey,
            );
            const maxNeeded = Math.max(...call.pages);
            if (targetInput && maxNeeded > targetInput.pages.length) {
              const targetZoteroItem = items.find((it) => it.key === call.itemKey);
              if (targetZoteroItem) {
                const deeper = await extractPaperBundle(win, targetZoteroItem, null, undefined, {
                  maxPages: Math.min(80, maxNeeded + 5),
                  signal: ctrl.signal,
                });
                const refreshed: SlidePaperPagesInput = {
                  meta: targetInput.meta,
                  pages: deeper.pages,
                };
                targetInput = refreshed;
                paperInputs = paperInputs.map((p) =>
                  p.meta.itemKey === call.itemKey ? refreshed : p,
                );
                this.setPaperCache(cacheKey, paperInputs);
              }
            }

            const excerpts = call.pages.map((pn) => {
              const found = targetInput?.pages.find((pg) => pg.pageNumber === pn);
              return found
                ? `### [Page ${pn}] (${call.itemKey})\n${found.text.slice(0, 6_000)}`
                : `### [Page ${pn}] (${call.itemKey})\n(Page not available in extracted text.)`;
            });
            toolResultParts.push({ type: "text", text: excerpts.join("\n\n") });

            runningAct.status = "done";
            runningAct.detail = `${call.pages.length} page(s) loaded`;
            onEvent?.({ phase: "tooling", toolActivity: { ...runningAct } });
          } else if (call.tool === "detect_figures_on_page" && call.pageNumber) {
            const runningAct: SlideAgentToolActivity = {
              id: actId,
              tool: "detect_figures_on_page",
              label: `Auto-cropping figures on p. ${call.pageNumber}`,
              status: "running",
            };
            toolActivities.push(runningAct);
            onEvent?.({
              phase: "tooling",
              detail: runningAct.label,
              toolActivity: { ...runningAct },
            });

            const detected = await this.autoDetectFiguresOnPage(
              win,
              call.itemKey,
              call.pageNumber,
              libraryID,
            );
            if (detected.ok && detected.figures.length > 0) {
              const existingIds = new Set(workingDeck.figures.map((f) => f.id));
              for (const fig of detected.figures) {
                if (!existingIds.has(fig.id)) {
                  workingDeck.figures.push(fig);
                  existingIds.add(fig.id);
                }
              }
              const summary = detected.figures
                .map(
                  (f) =>
                    `- id: "${f.id}" | ${f.label} (p. ${f.pageNumber}) — ${f.caption}`,
                )
                .join("\n");
              toolResultParts.push({
                type: "text",
                text: `### Auto-Cropped Figures Added to Deck (Page ${call.pageNumber})\nYou may now reference these exact \`figureRefId\`s:\n${summary}`,
              });
              if (supportsVision) {
                for (const fig of detected.figures.slice(0, 2)) {
                  const m = fig.dataUrl?.match(
                    /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/,
                  );
                  if (m?.[1] && m[2] && m[2].length <= 600_000) {
                    toolResultParts.push({
                      type: "image",
                      mimeType: m[1] === "image/jpg" ? "image/jpeg" : m[1],
                      dataBase64: m[2],
                    });
                  }
                }
              }
              runningAct.status = "done";
              runningAct.detail = `${detected.figures.length} figure(s) cropped`;
            } else {
              toolResultParts.push({
                type: "text",
                text: `### Auto-Detect on Page ${call.pageNumber}\nNo distinct figure regions were detected (${detected.error ?? "text-only page"}). Consider using a native \`chart\`, \`timeline\`, or \`table\` slide instead.`,
              });
              runningAct.status = "done";
              runningAct.detail = "No figures found";
            }
            onEvent?.({ phase: "tooling", toolActivity: { ...runningAct } });
          } else if (call.tool === "render_page_for_vision" && call.pageNumber) {
            const runningAct: SlideAgentToolActivity = {
              id: actId,
              tool: "render_page_for_vision",
              label: `Visually inspecting PDF p. ${call.pageNumber}`,
              status: "running",
            };
            toolActivities.push(runningAct);
            onEvent?.({
              phase: "tooling",
              detail: runningAct.label,
              toolActivity: { ...runningAct },
            });

            const rendered = await this.renderPdfPageForPicker(
              win,
              call.itemKey,
              call.pageNumber,
              libraryID,
            );
            const targetInput = paperInputs.find((p) => p.meta.itemKey === call.itemKey);
            const pageText = targetInput?.pages.find(
              (pg) => pg.pageNumber === call.pageNumber,
            )?.text;
            if (rendered.ok && rendered.dataUrl && supportsVision) {
              const m = rendered.dataUrl.match(
                /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/,
              );
              toolResultParts.push({
                type: "text",
                text: `### Visual Snapshot of Page ${call.pageNumber} (${call.itemKey})${pageText ? `\nText layer excerpt:\n${pageText.slice(0, 3_500)}` : ""}`,
              });
              if (m?.[1] && m[2] && m[2].length <= 900_000) {
                toolResultParts.push({
                  type: "image",
                  mimeType: m[1] === "image/jpg" ? "image/jpeg" : m[1],
                  dataBase64: m[2],
                });
              }
              runningAct.status = "done";
              runningAct.detail = "Image attached";
            } else {
              toolResultParts.push({
                type: "text",
                text: `### Page ${call.pageNumber} (${call.itemKey}) Text Fallback\n${pageText ? pageText.slice(0, 5_000) : rendered.error || "Page image unavailable."}`,
              });
              runningAct.status = "done";
              runningAct.detail = supportsVision ? "Fallback to text" : "Text mode";
            }
            onEvent?.({ phase: "tooling", toolActivity: { ...runningAct } });
          }
        }

        workingMessages.push({ role: "user", parts: toolResultParts });
        onEvent?.({
          phase: "thinking",
          detail: "Synthesizing tool evidence into slide edits…",
        });
      }

      onEvent?.({ phase: "applying", detail: "Applying & auditing slide changes…" });

      const applied = applySlideDeckAgentResponse(
        workingDeck,
        finalText,
        paperInputs,
        request.activeSlideIndex,
      );

      const figuresAdded = workingDeck.figures.length > request.deck.figures.length;
      if (applied.changed || figuresAdded) {
        await this.saveDeckLocal(applied.deck);
      }

      return {
        ok: true,
        reply: applied.reply,
        reasoning: (combinedReasoning || reasoningBuffer).trim() || undefined,
        toolActivities: toolActivities.length > 0 ? toolActivities : undefined,
        deck: applied.deck,
        actions: applied.actions,
        focusSlideIndex: applied.focusSlideIndex,
        durationMs: Date.now() - startedAt,
      };
    } catch (err) {
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      logger.error(err, "Deck Studio Agent turn failed");
      return { ok: false, error: formatZoteroError(err) };
    } finally {
      this.activeControllers.delete(request.requestId);
    }
  }

  public async renderPdfPageForPicker(
    win: Window,
    itemKey: string,
    pageNumber: number,
    libraryID?: number,
  ): Promise<{
    ok: boolean;
    totalPages: number;
    dataUrl?: string;
    error?: string;
  }> {
    const res = await renderPaperPageImages(win, itemKey, [pageNumber], libraryID);
    const entry = res.rendered[0];
    if (!entry) {
      return {
        ok: false,
        totalPages: res.totalPages,
        error: res.error || `Could not render page ${pageNumber}.`,
      };
    }
    return {
      ok: true,
      totalPages: res.totalPages || Math.max(pageNumber, 1),
      dataUrl: `data:${entry.image.mimeType};base64,${entry.image.dataBase64}`,
    };
  }

  public async recropFigureFromPage(
    win: Window,
    req: SlidesRecropFigureRequest,
  ): Promise<{ ok: boolean; figure?: SlideFigureCandidate; error?: string }> {
    const rendered = await this.renderPdfPageForPicker(
      win,
      req.itemKey,
      req.pageNumber,
      req.libraryID,
    );
    if (!rendered.ok || !rendered.dataUrl) {
      return { ok: false, error: rendered.error || "Failed rendering source page." };
    }
    const cropped = await cropDataUrlWithBox(win, rendered.dataUrl, req.cropBox);
    if (!cropped) {
      return { ok: false, error: "Failed cropping selected region." };
    }

    const { items } = this.resolveTargetPapers(win, [req.itemKey], req.libraryID);
    const paperMeta = items[0] ? buildSourcePaperMeta(items[0]) : null;

    const figure: SlideFigureCandidate = {
      id: `crop-${createUuid().slice(0, 8)}`,
      itemKey: req.itemKey,
      attachmentKey: paperMeta?.attachmentKey,
      paperTitle: paperMeta?.title || "Paper",
      pageNumber: req.pageNumber,
      label: req.label?.trim() || `Page ${req.pageNumber} Crop`,
      caption: req.caption?.trim() || `Cropped region from page ${req.pageNumber}`,
      source: "custom-crop",
      cropBox: req.cropBox,
      dataUrl: cropped.dataUrl,
      mimeType: cropped.mimeType,
      width: cropped.width,
      height: cropped.height,
    };
    return { ok: true, figure };
  }

  public async autoDetectFiguresOnPage(
    win: Window,
    itemKey: string,
    pageNumber: number,
    libraryID?: number,
  ): Promise<{
    ok: boolean;
    totalPages: number;
    pageDataUrl?: string;
    figures: SlideFigureCandidate[];
    error?: string;
  }> {
    const { items, libraryID: resolvedLib } = this.resolveTargetPapers(win, [itemKey], libraryID);
    const paperMeta = items[0]
      ? buildSourcePaperMeta(items[0])
      : {
          itemKey,
          title: "Paper",
          citekey: itemKey,
        };
    return autoDetectFiguresOnSinglePdfPage({
      win,
      meta: paperMeta,
      pageNumber,
      libraryID: resolvedLib,
    });
  }

  public async exportDeck(
    win: Window,
    deck: PrismSlideDeck,
    format: SlideExportFormat,
  ): Promise<{ ok: boolean; cancelled?: boolean; message: string }> {
    const slug = sanitizeFileSlug(deck.title);

    if (format === "pptx") {
      const bytes = exportSlideDeckToPptx(deck);
      return promptSaveFileCrossVersion(win, {
        title: "Export PowerPoint Presentation (.pptx)",
        defaultFileName: `${slug}.pptx`,
        defaultExtension: "pptx",
        filterLabel: "PowerPoint Presentation (*.pptx)",
        filterPattern: "*.pptx",
        data: bytes,
      });
    }

    if (format === "beamer_tex") {
      const tex = exportDeckToBeamerTex(deck, { includeFigureFiles: true });
      return promptSaveFileCrossVersion(win, {
        title: "Export LaTeX Beamer (.tex)",
        defaultFileName: `${slug}-beamer.tex`,
        defaultExtension: "tex",
        filterLabel: "LaTeX Source (*.tex)",
        filterPattern: "*.tex",
        data: tex,
      });
    }

    if (format === "beamer_zip") {
      const zip = exportDeckToBeamerBundleZip(deck);
      return promptSaveFileCrossVersion(win, {
        title: "Export LaTeX Beamer Bundle (.zip with figures & .bib)",
        defaultFileName: `${slug}-beamer.zip`,
        defaultExtension: "zip",
        filterLabel: "ZIP Archive (*.zip)",
        filterPattern: "*.zip",
        data: zip,
      });
    }

    if (format === "speaker_script_md") {
      const script = exportDeckToSpeakerScriptMarkdown(deck);
      return promptSaveFileCrossVersion(win, {
        title: "Export Presenter Talk Script (.md)",
        defaultFileName: `${slug}-speaker-script.md`,
        defaultExtension: "md",
        filterLabel: "Markdown Talk Script (*.md)",
        filterPattern: "*.md",
        data: script,
      });
    }

    const marp = exportDeckToMarpMarkdown(deck, { embedFiguresAsDataUrls: true });
    return promptSaveFileCrossVersion(win, {
      title: "Export Marp / Reveal.js Markdown (.md)",
      defaultFileName: `${slug}-slides.md`,
      defaultExtension: "md",
      filterLabel: "Markdown Slides (*.md)",
      filterPattern: "*.md",
      data: marp,
    });
  }

  public async proposeSaveDeckToZotero(params: {
    deck: PrismSlideDeck;
    format: "pptx" | "marp_md";
    targetItemKey?: string | null;
    libraryID?: number;
  }): Promise<{ proposal?: ApprovalProposal; error?: string }> {
    const slug = sanitizeFileSlug(params.deck.title);
    const targetKey = params.targetItemKey ?? params.deck.sourcePaperKeys[0] ?? null;

    if (params.format === "pptx") {
      const bytes = exportSlideDeckToPptx(params.deck);
      return libraryMutationManager.proposeAttachFile({
        filename: `${slug}.pptx`,
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        bytes,
        targetItemKey: targetKey,
        tag: "Prism Slides",
        libraryID: params.libraryID,
      });
    }

    const md = exportDeckToMarpMarkdown(params.deck, { embedFiguresAsDataUrls: true });
    const bytes = new TextEncoder().encode(md);
    return libraryMutationManager.proposeAttachFile({
      filename: `${slug}-slides.md`,
      mimeType: "text/markdown",
      bytes,
      targetItemKey: targetKey,
      tag: "Prism Slides",
      libraryID: params.libraryID,
    });
  }
}

export const slidesStudioManager = new SlidesStudioManager();
