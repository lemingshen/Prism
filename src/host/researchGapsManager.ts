/**
 * Host Manager for Epic 39 — Verified Research Gap & Novelty Finder (`/research-gaps`)
 * (`FR-39.1`, `FR-39.2`, `FR-39.3`).
 *
 * - Resolves 2–30 regular papers from explicit selections, `@` mentions, Extraction Matrix rows,
 *   Contradiction Radar reports, Research Canvas cards, or a Zotero collection (incl. subcollections).
 * - Enforces Fail-Closed Local-Only Privacy Guardrail (`FR-39.3`) over ALL target papers (and any
 *   Tier 1 Semantic Index neighbor papers!) BEFORE extracting text or calling cloud LLMs.
 * - Extracts PDF page bundles with bounded concurrency (max 3), prioritizing Limitations/Future Work.
 * - Queries local Tier 1 Semantic Index (`semanticIndexManager.hybridSearch`) to surface newer
 *   in-library neighbors for Phase 2 Temporal Resolution Cross-Checking (preventing false "open gaps"
 *   already solved by newer papers elsewhere in the user's library).
 * - Drafts citation-grounded Grant / Introduction Proposal Motivation sections and exports full
 *   reports offline to `.md`, `.docx`, or Zotero Notes.
 */

import { exportLiteratureReviewToDocx } from "../core/extraction";
import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { isLocalEndpointUrl } from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel } from "../core/providers/routing";
import {
  buildResearchGapsMessages,
  buildResearchGapsProposalDraftMessages,
  exportResearchGapsToMarkdown,
  extractFourDigitYear,
  MAX_RESEARCH_GAPS_NEIGHBORS,
  MAX_RESEARCH_GAPS_PAPERS,
  MIN_RESEARCH_GAPS_PAPERS,
  parseAndGroundResearchGapsResponse,
  type ResearchGapPageTextInput,
  type ResearchGapPaperInput,
} from "../core/researchGaps";
import type {
  CitationAnchor,
  ContradictionRadarMatrixHint,
  ProviderProfile,
  ResearchGapPaperRef,
  ResearchGapsExportFormat,
  ResearchGapsPayload,
  ResearchGapsPrivacyBlocked,
  ResearchGapsProgressPhase,
  ResearchGapsProposalDraft,
  TokenUsage,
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
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { semanticIndexManager } from "./semanticIndexManager";
import { usageLedgerManager } from "./usageLedgerManager";
import { formatZoteroError, promptSaveFileCrossVersion } from "./zoteroDbHelpers";

const MAX_CONCURRENT_EXTRACTIONS = 3;

export interface ResearchGapsRunResult {
  ok: boolean;
  payload?: ResearchGapsPayload;
  markdownSummary?: string;
  citations?: CitationAnchor[];
  modelLabel?: string;
  usage?: TokenUsage;
  aborted?: boolean;
  error?: string;
  privacyBlocked?: ResearchGapsPrivacyBlocked;
}

export interface ResearchGapsDraftResult {
  ok: boolean;
  draft?: ResearchGapsProposalDraft;
  usage?: TokenUsage;
  error?: string;
}

function isInternalPrismItem(item: Zotero.Item | null | undefined): boolean {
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
    .slice(0, 60);
  return cleaned || "prism-research-gaps";
}

function buildShortPaperLabel(title: string, authorsYear?: string): string {
  const cleanTitle = (title || "Untitled Paper").trim();
  const colonIdx = cleanTitle.indexOf(":");
  const head =
    colonIdx > 1 && colonIdx <= 28
      ? cleanTitle.slice(0, colonIdx).trim()
      : cleanTitle.length > 42
        ? `${cleanTitle.slice(0, 40).trimEnd()}…`
        : cleanTitle;
  return authorsYear ? `${head} (${authorsYear})` : head;
}

function extractYearString(item: Zotero.Item | null): string | undefined {
  if (!item) return undefined;
  const rawDate = String(item.getField?.("date") ?? item.getField?.("year") ?? "").trim();
  const m = rawDate.match(/\b(19\d{2}|20\d{2})\b/);
  return m?.[1];
}

function extractVenueString(item: Zotero.Item | null): string | undefined {
  if (!item) return undefined;
  const fields = ["proceedingsTitle", "conferenceName", "publicationTitle", "bookTitle"];
  for (const f of fields) {
    const val = String(item.getField?.(f) ?? "").trim();
    if (val) return val.slice(0, 120);
  }
  return undefined;
}

function collectCollectionRegularItems(
  libraryID: number,
  collectionKey: string,
  maxItems: number,
): { items: Zotero.Item[]; collectionName: string; resolvedLibraryID: number } {
  if (typeof Zotero === "undefined") {
    return { items: [], collectionName: collectionKey, resolvedLibraryID: libraryID };
  }
  let resolvedLibraryID = libraryID;
  let rootCol = Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey);
  if (!rootCol || typeof rootCol !== "object") {
    const fallbackLibs: number[] = [];
    const userLib = Zotero.Libraries.userLibraryID;
    if (userLib !== libraryID) fallbackLibs.push(userLib);
    try {
      for (const g of Zotero.Groups?.getAll?.() ?? []) {
        if (g.libraryID !== libraryID && !fallbackLibs.includes(g.libraryID)) {
          fallbackLibs.push(g.libraryID);
        }
      }
    } catch {
      // Ignore group library enumeration failure
    }
    for (const lid of fallbackLibs) {
      try {
        const candidate = Zotero.Collections.getByLibraryAndKey(lid, collectionKey);
        if (candidate && typeof candidate === "object") {
          rootCol = candidate;
          resolvedLibraryID = lid;
          break;
        }
      } catch {
        // Try next library
      }
    }
  }
  if (!rootCol || typeof rootCol !== "object") {
    return { items: [], collectionName: collectionKey, resolvedLibraryID };
  }

  const visitedCols = new Set<string>();
  const seenKeys = new Set<string>();
  const items: Zotero.Item[] = [];
  const queue: Zotero.Collection[] = [rootCol];

  while (queue.length > 0 && items.length < maxItems) {
    const col = queue.shift()!;
    if (!col?.key || visitedCols.has(col.key)) continue;
    visitedCols.add(col.key);

    try {
      const childItems = col.getChildItems?.(false) ?? [];
      for (const it of childItems) {
        if (items.length >= maxItems) break;
        if (!it || it.deleted || !it.isRegularItem?.() || isInternalPrismItem(it)) continue;
        if (seenKeys.has(it.key)) continue;
        seenKeys.add(it.key);
        items.push(it);
      }
    } catch {
      // Ignore collection item lookup errors
    }

    try {
      const subCols = col.getChildCollections?.(false) ?? [];
      for (const sub of subCols) {
        if (sub?.key && !visitedCols.has(sub.key)) queue.push(sub);
      }
    } catch {
      // Ignore subcollection lookup errors
    }
  }

  return {
    items,
    collectionName: rootCol.name || collectionKey,
    resolvedLibraryID,
  };
}

class ResearchGapsManager {
  private readonly activeControllers = new Map<string, AbortController>();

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
        // Ignore abort errors
      }
    }
    this.activeControllers.clear();
  }

  private resolveProfile(
    overrideProviderId?: string,
    overrideModel?: string,
  ): { profile: ProviderProfile; apiKey: string; isLocalEndpoint: boolean } | null {
    let profile: ProviderProfile | null = null;
    if (overrideProviderId) {
      const base = providerStore.getProfile(overrideProviderId);
      if (base) {
        profile = overrideModel ? materializeProfileWithModel(base, overrideModel) : base;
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
        `API key is not configured for ${profile.name}. Open Prism Settings to add a key or select a local model.`,
      );
    }

    return {
      profile,
      apiKey,
      isLocalEndpoint: isLocalEndpointUrl(profile.baseUrl),
    };
  }

  private resolveItemByKey(itemKey: string, preferredLibID?: number): Zotero.Item | null {
    if (typeof Zotero === "undefined" || !itemKey) return null;
    const libs: number[] = [];
    if (typeof preferredLibID === "number") libs.push(preferredLibID);
    const userLib = Zotero.Libraries.userLibraryID;
    if (!libs.includes(userLib)) libs.push(userLib);

    for (const lid of libs) {
      try {
        const raw = Zotero.Items.getByLibraryAndKey(lid, itemKey);
        if (!raw || raw.deleted || isInternalPrismItem(raw)) continue;
        if (raw.isRegularItem?.()) return raw;
        if (raw.parentItem && !raw.parentItem.deleted && raw.parentItem.isRegularItem?.()) {
          return raw.parentItem;
        }
      } catch {
        // Try next library
      }
    }

    try {
      for (const g of Zotero.Groups?.getAll?.() ?? []) {
        if (libs.includes(g.libraryID)) continue;
        const raw = Zotero.Items.getByLibraryAndKey(g.libraryID, itemKey);
        if (!raw || raw.deleted || isInternalPrismItem(raw)) continue;
        if (raw.isRegularItem?.()) return raw;
        if (raw.parentItem && !raw.parentItem.deleted && raw.parentItem.isRegularItem?.()) {
          return raw.parentItem;
        }
      }
    } catch {
      // Ignore group lookup error
    }
    return null;
  }

  private resolveTargetItems(
    win: Window,
    params: {
      itemKeys?: string[];
      collectionKey?: string;
      libraryID?: number;
      sourceLabel?: string;
    },
  ): { items: Zotero.Item[]; scopeLabel: string; libraryID: number; resolvedCollectionKey?: string } {
    const userLib = typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1;
    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    const baseLib = params.libraryID ?? ctx.libraryID ?? userLib;

    // 1. Explicit itemKeys (mentions, Library multi-select, Canvas, Radar, Extraction Matrix)
    if (params.itemKeys && params.itemKeys.length > 0) {
      const seen = new Set<string>();
      const items: Zotero.Item[] = [];
      for (const k of params.itemKeys) {
        if (items.length >= MAX_RESEARCH_GAPS_PAPERS) break;
        if (!k || seen.has(k)) continue;
        const it = this.resolveItemByKey(k, baseLib);
        if (it && !seen.has(it.key)) {
          seen.add(it.key);
          items.push(it);
        }
      }
      const resolvedLib = items[0]?.libraryID ?? baseLib;
      return {
        items,
        scopeLabel: params.sourceLabel || `${items.length} Selected Papers`,
        libraryID: resolvedLib,
      };
    }

    // 2. Explicit collectionKey
    if (params.collectionKey) {
      const { items, collectionName, resolvedLibraryID } = collectCollectionRegularItems(
        baseLib,
        params.collectionKey,
        MAX_RESEARCH_GAPS_PAPERS,
      );
      return {
        items,
        scopeLabel: params.sourceLabel || `Collection: ${collectionName}`,
        libraryID: resolvedLibraryID,
        resolvedCollectionKey: params.collectionKey,
      };
    }

    // 3. Fallback: Zotero Library Pane multi-selection (>= 2 papers)
    try {
      const zp = (win as Window & { ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] } })
        .ZoteroPane;
      const sel = (zp?.getSelectedItems?.() ?? [])
        .map((it) => (it.isRegularItem?.() ? it : it.parentItem))
        .filter((it): it is Zotero.Item => Boolean(it && !it.deleted && it.isRegularItem?.() && !isInternalPrismItem(it)));
      const deduped: Zotero.Item[] = [];
      const seen = new Set<string>();
      for (const it of sel) {
        if (deduped.length >= MAX_RESEARCH_GAPS_PAPERS) break;
        if (seen.has(it.key)) continue;
        seen.add(it.key);
        deduped.push(it);
      }
      if (deduped.length >= MIN_RESEARCH_GAPS_PAPERS) {
        return {
          items: deduped,
          scopeLabel: params.sourceLabel || `${deduped.length} Selected Papers`,
          libraryID: deduped[0]?.libraryID ?? baseLib,
        };
      }
    } catch {
      // Ignore selection lookup error
    }

    // 4. Fallback: Active Zotero Collection
    if (ctx.collectionKey) {
      const { items, collectionName, resolvedLibraryID } = collectCollectionRegularItems(
        baseLib,
        ctx.collectionKey,
        MAX_RESEARCH_GAPS_PAPERS,
      );
      return {
        items,
        scopeLabel: params.sourceLabel || `Collection: ${collectionName}`,
        libraryID: resolvedLibraryID,
        resolvedCollectionKey: ctx.collectionKey,
      };
    }

    return { items: [], scopeLabel: params.sourceLabel || "Research Gaps", libraryID: baseLib };
  }

  private getResponseLanguageInstruction(): string | undefined {
    try {
      const persona = parseResearchPersonaPref(getPref("researchPersona", ""));
      const targetLang = resolveTargetResponseLanguage(persona);
      if (!targetLang.isAuto && targetLang.promptLanguageName) {
        return `Write all natural-language titles, gap summaries, remaining sub-gaps, resolution explanations, candidate hypotheses, and validation checklists in ${targetLang.promptLanguageName} (keep JSON keys, enum values, itemKey values, and verbatim PDF quotes in their original form).`;
      }
    } catch {
      // Ignore persona lookup error
    }
    return undefined;
  }

  private async extractSinglePaper(
    win: Window,
    item: Zotero.Item,
    signal: AbortSignal,
    options: { isLibraryNeighbor?: boolean; matrixHint?: ContradictionRadarMatrixHint },
  ): Promise<ResearchGapPaperInput> {
    let pages: ResearchGapPageTextInput[] = [];
    let paperTitle = String(item.getField?.("title") ?? "").trim() || "Untitled Paper";
    let authorsYear = formatAuthorYear(item) ?? "";
    let attachmentKey: string | undefined;
    const abstractText = String(item.getField?.("abstractNote") ?? "").trim() || undefined;

    try {
      const bundle = await extractPaperBundle(win, item, null, undefined, {
        maxPages: 40,
        signal,
      });
      pages = bundle.pages.map((p) => ({
        pageNumber: p.pageNumber,
        text: p.text,
      }));
      if (bundle.paperTitle) paperTitle = bundle.paperTitle;
      if (bundle.authorYear) authorsYear = bundle.authorYear;
      if (bundle.attachmentKey) attachmentKey = bundle.attachmentKey;
    } catch (err) {
      if (signal.aborted) throw err;
      logger.debug(`ResearchGaps PDF extraction warning for ${item.key}: ${String(err)}`);
    }

    if (pages.length === 0 && abstractText) {
      pages = [{ pageNumber: 1, text: abstractText }];
    }

    const ref: ResearchGapPaperRef = {
      itemKey: item.key,
      attachmentKey,
      libraryID: item.libraryID,
      title: paperTitle,
      authorsYear,
      shortLabel: buildShortPaperLabel(paperTitle, authorsYear || undefined),
      year: extractYearString(item),
      venue: extractVenueString(item),
      pageCount: pages.length > 0 ? pages[pages.length - 1]!.pageNumber : undefined,
      ...(options.isLibraryNeighbor ? { isLibraryNeighbor: true } : {}),
    };

    return {
      ref,
      abstractText,
      matrixHint: options.matrixHint,
      pages,
    };
  }

  /**
   * Queries the local Tier 1 Semantic Index to surface newer in-library neighbor papers
   * outside the immediate selection so Phase 2 can catch limitations already solved by
   * a newer paper elsewhere in the user's Zotero library (strictly honoring Privacy Guardrails).
   */
  private async discoverNewerLibraryNeighbors(params: {
    targetItems: Zotero.Item[];
    profile: ProviderProfile;
    focusQuery?: string;
    libraryID: number;
    signal: AbortSignal;
  }): Promise<Zotero.Item[]> {
    try {
      if (params.signal.aborted) return [];
      const targetKeys = new Set(params.targetItems.map((it) => it.key));
      const targetYears = params.targetItems
        .map((it) => extractFourDigitYear(extractYearString(it)))
        .filter((y): y is number => y !== null);
      const minTargetYear = targetYears.length > 0 ? Math.min(...targetYears) : 2000;

      const seedTitles = params.targetItems
        .slice(0, 6)
        .map((it) => String(it.getField?.("title") ?? "").trim())
        .filter(Boolean)
        .join(" ; ");
      const query = [params.focusQuery?.trim(), seedTitles].filter(Boolean).join(" — ").slice(0, 500);
      if (!query) return [];

      const searchRes = await semanticIndexManager.hybridSearch(query, {
        limit: 20,
        tier: "tier1",
        yearFrom: minTargetYear,
      });
      if (params.signal.aborted || !searchRes.hits || searchRes.hits.length === 0) return [];

      const candidateItems: Array<{
        item: Zotero.Item;
        year: number;
        score: number;
        combined: number;
      }> = [];
      const seen = new Set<string>(targetKeys);
      for (const hit of searchRes.hits) {
        if (!hit.itemKey || seen.has(hit.itemKey)) continue;
        seen.add(hit.itemKey);
        const item = this.resolveItemByKey(hit.itemKey, params.libraryID);
        if (!item) continue;
        const yr = extractFourDigitYear(extractYearString(item));
        // Only consider neighbors published at or after the oldest paper in the set
        if (yr !== null && yr >= minTargetYear) {
          const recencyBonus = Math.min(0.18, Math.max(0, (yr - minTargetYear) * 0.03));
          candidateItems.push({
            item,
            year: yr,
            score: hit.hybridScore,
            combined: hit.hybridScore + recencyBonus,
          });
        }
      }

      // Balance semantic relevance and temporal recency so unrelated recent papers never drown out topical matches
      candidateItems.sort((a, b) => b.combined - a.combined || b.year - a.year || b.score - a.score);
      const topCandidates = candidateItems.slice(0, MAX_RESEARCH_GAPS_NEIGHBORS).map((c) => c.item);
      if (topCandidates.length === 0) return [];

      // Filter out any privacy-protected neighbor when running on a cloud endpoint (fail-closed)
      const safeNeighbors: Zotero.Item[] = [];
      for (const nb of topCandidates) {
        if (params.signal.aborted) break;
        const priv = await evaluatePrivacyForZoteroTargets({
          profile: params.profile,
          items: [nb],
          itemKeys: [nb.key],
          libraryID: nb.libraryID,
        });
        if (priv.decision.allowed) {
          safeNeighbors.push(nb);
        }
        if (safeNeighbors.length >= 6) break;
      }
      return safeNeighbors;
    } catch (err) {
      logger.debug(`ResearchGaps semantic neighbor lookup skipped: ${String(err)}`);
      return [];
    }
  }

  public async runResearchGaps(params: {
    win: Window;
    requestId: string;
    itemKeys?: string[];
    collectionKey?: string;
    libraryID?: number;
    focusQuery?: string;
    sourceLabel?: string;
    matrixHints?: ContradictionRadarMatrixHint[];
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
    onProgress?: (
      phase: ResearchGapsProgressPhase,
      completed?: number,
      total?: number,
      detail?: string,
    ) => void;
  }): Promise<ResearchGapsRunResult> {
    const { win, requestId, runtime, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(requestId, ctrl);

    try {
      onProgress?.("resolving", 0, 1);
      const resolvedAuth = this.resolveProfile(params.overrideProviderId, params.overrideModel);
      if (!resolvedAuth) {
        return {
          ok: false,
          error:
            "No AI provider configured. Open Prism Settings to configure an AI model or local provider.",
        };
      }
      const { profile, apiKey, isLocalEndpoint } = resolvedAuth;

      const { items, scopeLabel, libraryID, resolvedCollectionKey } = this.resolveTargetItems(win, {
        itemKeys: params.itemKeys,
        collectionKey: params.collectionKey,
        libraryID: params.libraryID,
        sourceLabel: params.sourceLabel,
      });

      if (items.length < MIN_RESEARCH_GAPS_PAPERS) {
        return {
          ok: false,
          error: `Select at least ${MIN_RESEARCH_GAPS_PAPERS} papers or choose a collection with 2+ papers to run Research Gap Finder (/research-gaps).`,
        };
      }

      // ── FR-39.3 Fail-Closed Privacy Guardrail over ALL target items ────────────────────
      const privRes = await evaluatePrivacyForZoteroTargets({
        profile,
        items,
        itemKeys: items.map((it) => it.key),
        touchedCollectionKeys: resolvedCollectionKey ? [resolvedCollectionKey] : undefined,
        libraryID,
      });

      if (!privRes.decision.allowed) {
        const summaries = providerStore.listSummaries();
        const localProviders = summaries
          .filter((s) => !s.capabilities.isEmbeddingModel && isLocalEndpointUrl(s.baseUrl))
          .map((s) => ({ id: s.id, name: s.name, model: s.model }));
        const fallbackLocals = localProviders.length > 0 ? localProviders : privRes.localProviders;

        const blockedItems = privRes.decision.matches.map((m) => ({
          itemKey: m.itemKey,
          title: m.title,
          reasons: [
            ...m.matchedTags,
            ...(m.matchedCollectionNames ?? m.matchedCollectionKeys),
            ...(m.reason ? [m.reason] : []),
          ],
        }));

        return {
          ok: false,
          error:
            "Blocked by Local-Only Privacy Guardrail. One or more papers in this selection/collection are protected — switch to a local provider (e.g., Ollama) to find research gaps offline.",
          privacyBlocked: {
            providerName: profile.name,
            model: profile.model,
            blockedItems:
              blockedItems.length > 0
                ? blockedItems
                : [
                    {
                      itemKey: resolvedCollectionKey || items[0]!.key,
                      title: scopeLabel,
                      reasons: ["Protected by Local-Only Privacy Guardrail"],
                    },
                  ],
            localProviders: fallbackLocals,
          },
        };
      }

      const privacyLocalOnly = isLocalEndpoint || privRes.decision.matches.length > 0;

      // ── Phase 1: Bounded-Concurrency PDF Extraction ────────────────────────────────────
      const hintByKey = new Map<string, ContradictionRadarMatrixHint>();
      for (const h of params.matrixHints ?? []) {
        if (h.itemKey) hintByKey.set(h.itemKey, h);
      }

      const neighborItems = await this.discoverNewerLibraryNeighbors({
        targetItems: items,
        profile,
        focusQuery: params.focusQuery,
        libraryID,
        signal: ctrl.signal,
      });

      const totalToExtract = items.length + neighborItems.length;
      let extractedCount = 0;
      onProgress?.("extracting", 0, totalToExtract, scopeLabel);

      const targetPapers: ResearchGapPaperInput[] = [];
      const neighborPapers: ResearchGapPaperInput[] = [];

      const queueTasks: Array<() => Promise<void>> = [
        ...items.map((it) => async () => {
          if (ctrl.signal.aborted) return;
          const res = await this.extractSinglePaper(win, it, ctrl.signal, {
            matrixHint: hintByKey.get(it.key),
          });
          targetPapers.push(res);
          extractedCount += 1;
          onProgress?.("extracting", extractedCount, totalToExtract, res.ref.shortLabel);
        }),
        ...neighborItems.map((it) => async () => {
          if (ctrl.signal.aborted) return;
          const res = await this.extractSinglePaper(win, it, ctrl.signal, {
            isLibraryNeighbor: true,
          });
          neighborPapers.push(res);
          extractedCount += 1;
          onProgress?.("extracting", extractedCount, totalToExtract, res.ref.shortLabel);
        }),
      ];

      let cursor = 0;
      const runWorker = async () => {
        while (cursor < queueTasks.length && !ctrl.signal.aborted) {
          const idx = cursor++;
          await queueTasks[idx]!();
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(MAX_CONCURRENT_EXTRACTIONS, queueTasks.length) }, () =>
          runWorker(),
        ),
      );

      if (ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }

      // ── Phase 2: Verbatim Limitation Mining + Temporal Resolution Cross-Check ──────────
      onProgress?.(
        "mining",
        targetPapers.length,
        totalToExtract,
        neighborPapers.length > 0
          ? `${targetPapers.length} papers + ${neighborPapers.length} library neighbors`
          : `${targetPapers.length} papers`,
      );

      const messages = buildResearchGapsMessages({
        scopeLabel,
        targetPapers,
        neighborPapers,
        focusQuery: params.focusQuery,
        responseLanguageInstruction: this.getResponseLanguageInstruction(),
      });

      onProgress?.(
        "cross_checking",
        targetPapers.length,
        totalToExtract,
        `${profile.name} · ${profile.model}`,
      );

      const llmRes = await streamChatCompletion({
        profile,
        apiKey,
        messages,
        reasoningEffort: "medium",
        enableNativeTools: false,
        enablePromptCaching: true,
        maxTransientRetries: 2,
        signal: ctrl.signal,
        runtime,
        callbacks: {},
      });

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

      // ── Ground Every Limitation & Resolution Quote Verbatim Across All PDFs ────────────
      onProgress?.(
        "verifying",
        totalToExtract,
        totalToExtract,
        "Verifying limitation & resolution quotes across PDFs…",
      );

      const modelLabel = `${profile.name} · ${profile.model}`;
      const { payload, citations } = parseAndGroundResearchGapsResponse({
        id: `gaps-${createUuid().slice(0, 12)}`,
        rawText: llmRes.text,
        scopeLabel,
        libraryID,
        focusQuery: params.focusQuery,
        targetPapers,
        neighborPapers,
        model: modelLabel,
        privacyLocalOnly,
      });

      if (payload.themes.length === 0) {
        return {
          ok: false,
          error:
            "The model did not return structured research gap themes. Click Regenerate or try a stronger model.",
        };
      }

      const { markdown: markdownSummary } = exportResearchGapsToMarkdown(payload);

      return {
        ok: true,
        payload,
        markdownSummary,
        citations,
        modelLabel,
        usage: llmRes.usage,
      };
    } catch (err) {
      if (ctrl.signal.aborted) {
        return { ok: false, aborted: true };
      }
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`ResearchGaps run error: ${msg}`);
      return { ok: false, error: msg };
    } finally {
      this.activeControllers.delete(requestId);
    }
  }

  public async draftProposalMotivation(params: {
    payload: ResearchGapsPayload;
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
  }): Promise<ResearchGapsDraftResult> {
    try {
      const resolvedAuth = this.resolveProfile(params.overrideProviderId, params.overrideModel);
      if (!resolvedAuth) {
        return { ok: false, error: "No AI provider configured." };
      }
      const { profile, apiKey } = resolvedAuth;

      // Fail-closed Privacy Guardrail over all referenced papers
      const privRes = await evaluatePrivacyForZoteroTargets({
        profile,
        itemKeys: params.payload.papers.map((p) => p.itemKey),
        libraryID: params.payload.libraryID,
      });
      if (!privRes.decision.allowed) {
        return {
          ok: false,
          error:
            "Drafting blocked by Local-Only Privacy Guardrail. Switch to a local model to draft offline.",
        };
      }

      const { messages, citations } = buildResearchGapsProposalDraftMessages({
        payload: params.payload,
        responseLanguageInstruction: this.getResponseLanguageInstruction(),
      });

      const llmRes = await streamChatCompletion({
        profile,
        apiKey,
        messages,
        reasoningEffort: "medium",
        enableNativeTools: false,
        enablePromptCaching: true,
        maxTransientRetries: 2,
        runtime: params.runtime,
        callbacks: {},
      });

      if (llmRes.usage) {
        void usageLedgerManager.recordUsage({
          profile,
          usage: llmRes.usage,
          kind: "chat",
        });
      }

      const markdown = llmRes.text.trim();
      if (!markdown) {
        return { ok: false, error: "Model returned an empty draft." };
      }

      return {
        ok: true,
        draft: {
          markdown,
          citations,
          generatedAt: Date.now(),
          model: `${profile.name} · ${profile.model}`,
        },
        usage: llmRes.usage,
      };
    } catch (err) {
      return { ok: false, error: formatZoteroError(err) };
    }
  }

  public async exportReport(
    win: Window,
    payload: ResearchGapsPayload,
    format: ResearchGapsExportFormat,
  ): Promise<{
    ok: boolean;
    format: ResearchGapsExportFormat;
    cancelled?: boolean;
    message: string;
  }> {
    const { markdown, citations } = exportResearchGapsToMarkdown(payload);
    const slug = sanitizeFileSlug(payload.title);

    if (format === "markdown") {
      const res = await promptSaveFileCrossVersion(win, {
        title: "Export Verified Research Gaps (Markdown)",
        defaultFileName: `${slug}.md`,
        defaultExtension: "md",
        filterLabel: "Markdown (*.md)",
        filterPattern: "*.md",
        data: markdown,
      });
      return { ...res, format };
    }

    if (format === "docx") {
      const docxBytes = exportLiteratureReviewToDocx(markdown, {
        title: payload.title,
        citations,
      });
      const res = await promptSaveFileCrossVersion(win, {
        title: "Export Verified Research Gaps (Word .docx)",
        defaultFileName: `${slug}.docx`,
        defaultExtension: "docx",
        filterLabel: "Word Document (*.docx)",
        filterPattern: "*.docx",
        data: docxBytes,
      });
      return { ...res, format };
    }

    const noteRes = await libraryMutationManager.saveReplyAsZoteroNote({
      title: payload.title,
      markdown,
      standalone: true,
      citations,
      tags: ["Prism", "Research Gaps"],
      libraryID: payload.libraryID,
    });
    return {
      ok: noteRes.ok,
      format,
      message: noteRes.message,
    };
  }
}

export const researchGapsManager = new ResearchGapsManager();
