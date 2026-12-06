/**
 * Host Manager for Epic 36 — Hybrid Zotero + Web Autonomous Deep Research (`/deep-research`)
 * (`FR-36.1`, `FR-36.2`, `FR-36.3`).
 *
 * Orchestrates the cooperative multi-stage autonomous research pipeline:
 *  - Stage 0 (Privacy Pre-Flight): Enforces fail-closed Local-Only Privacy Guardrails (`FR-36.3`).
 *    Protected collections or matched items block cloud LLMs (offering 1-click switch to local LLM)
 *    and automatically lock local LLM runs to `library_only` (zero outbound web queries).
 *  - Stage 1 (Plan): Breaks the topic into 4–7 structured sub-questions & academic search queries
 *    (supporting interactive user review/edit before execution).
 *  - Stage 2 (Iterative Retrieval): Searches local Tier 1 + Tier 2 Semantic Index (with native
 *    Zotero lexical fallback if the index is unbuilt or sparse) AND (when permitted) zero-key
 *    academic APIs (OpenAlex, arXiv, Semantic Scholar, PubMed, Crossref).
 *  - Stage 3 (Deep Reading & Evidence Ledger): Reads top Zotero PDFs page-by-page via
 *    `extractPaperBundle` to accumulate verified `zotero_pdf` page quotes alongside `web_paper`
 *    findings, writing deterministic checkpoints to `<ZoteroProfile>/prism-cache/deep-research/`.
 *  - Stage 4 (Gap Check & Synthesis): Runs 1 targeted follow-up retrieval round for under-covered
 *    sub-questions, then synthesizes an exhaustively cited long-form report with prompt-cache
 *    reuse (`enablePromptCaching: true`) and clean `AbortController` partial-ledger preservation.
 */

import {
  buildDeepResearchPlanMessages,
  buildDeepResearchSynthesisMessages,
  buildPartialCancelledDeepResearchReport,
  createFallbackDeepResearchSubQuestions,
  DEFAULT_DEEP_RESEARCH_BUDGET,
  deduplicateExternalPapersAgainstLibrary,
  exportDeepResearchToMarkdown,
  finalizeDeepResearchReport,
  identifyGapSubQuestions,
  mergeDeepResearchEvidence,
  parseDeepResearchPlanResponse,
  refreshSubQuestionEvidenceCounts,
  resolveDeepResearchEffectivePrivacy,
  sanitizeUserEditedSubQuestions,
  selectBestPdfExcerptForSubQuestion,
  serializeDeepResearchCheckpoint,
  type DeepResearchCheckpoint,
  type LibraryHoldingFingerprint,
} from "../core/deepResearch";
import { exportLiteratureReviewToDocx } from "../core/extraction";
import { getDescendantCollectionKeys } from "../core/libraryMutations";
import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { isLocalEndpointUrl } from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel, parseTaskRouteValue } from "../core/providers/routing";
import type {
  CitationAnchor,
  DeepResearchEvidenceItem,
  DeepResearchExportFormat,
  DeepResearchExternalPaperCandidate,
  DeepResearchOutputFormat,
  DeepResearchPlan,
  DeepResearchPrivacyBlocked,
  DeepResearchReport,
  DeepResearchScope,
  DeepResearchStage,
  DeepResearchSubQuestion,
  DeepResearchTraceStep,
  ProviderProfile,
  TokenUsage,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { getPref } from "../utils/prefs";
import { buildAcademicCopyPayload } from "./academicExportHost";
import { runAcademicPaperSearch } from "./externalDiscovery";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import {
  evaluatePrivacyForZoteroTargets,
  listConfiguredLocalChatProviders,
  listLibraryCollectionsWithHierarchyStrict,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { semanticIndexManager } from "./semanticIndexManager";
import { usageLedgerManager } from "./usageLedgerManager";
import {
  formatZoteroError,
  getLocalProfileDir,
  promptSaveFileCrossVersion,
} from "./zoteroDbHelpers";

const ACADEMIC_API_SOURCES = [
  "openalex",
  "arxiv",
  "semantic_scholar",
  "pubmed",
  "crossref",
];

interface LocalIoUtilsLike {
  writeUTF8: (path: string, data: string) => Promise<number>;
  makeDirectory: (
    path: string,
    options?: { ignoreExisting?: boolean; createAncestors?: boolean },
  ) => Promise<void>;
}

interface LocalPathUtilsLike {
  join: (...parts: string[]) => string;
}

function getIoUtils(): LocalIoUtilsLike | null {
  const g = globalThis as unknown as { IOUtils?: LocalIoUtilsLike };
  return g.IOUtils && typeof g.IOUtils.writeUTF8 === "function" ? g.IOUtils : null;
}

function getPathUtils(): LocalPathUtilsLike | null {
  const g = globalThis as unknown as { PathUtils?: LocalPathUtilsLike };
  return g.PathUtils && typeof g.PathUtils.join === "function" ? g.PathUtils : null;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function sanitizeFileSlug(raw: string): string {
  const cleaned = (raw || "deep-research")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return cleaned || "deep-research";
}

function extractItemYear(item: Zotero.Item): number | undefined {
  try {
    const raw = String(item.getField?.("year") || item.getField?.("date") || "").trim();
    const m = raw.match(/\b(19|20)\d{2}\b/);
    return m ? Number(m[0]) : undefined;
  } catch {
    return undefined;
  }
}

function extractItemArxivId(item: Zotero.Item): string | undefined {
  try {
    const fields = [
      String(item.getField?.("url") ?? ""),
      String(item.getField?.("extra") ?? ""),
      String(item.getField?.("DOI") ?? ""),
    ].join(" ");
    const m = fields.match(/(\d{4}\.\d{4,5})/i);
    return m?.[1];
  } catch {
    return undefined;
  }
}

function extractItemAuthors(item: Zotero.Item): string[] {
  try {
    return (item.getCreators?.() ?? [])
      .map((c) => {
        const raw = c as unknown as { firstName?: string; lastName?: string; name?: string };
        if (raw.name?.trim()) return raw.name.trim();
        return [raw.firstName, raw.lastName].filter(Boolean).join(" ").trim();
      })
      .filter(Boolean)
      .slice(0, 8);
  } catch {
    return [];
  }
}

function tokenizeQuery(q: string): string[] {
  return (q || "")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function scoreLexicalMatch(text: string, queryTokens: readonly string[]): number {
  if (!text || queryTokens.length === 0) return 0;
  const lower = text.toLowerCase();
  let hits = 0;
  for (const tok of queryTokens) {
    if (lower.includes(tok)) hits += 1;
  }
  return hits / queryTokens.length;
}

function formatExternalBibTeXEntries(papers: readonly DeepResearchExternalPaperCandidate[]): string {
  const entries: string[] = [];
  const usedKeys = new Set<string>();
  for (const p of papers) {
    const firstAuthor = (p.authors[0] || "web")
      .split(/\s+/)
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, "") || "web";
    const yearStr = p.year ? String(p.year) : "nd";
    const firstWord = (p.title.match(/[a-zA-Z]{4,}/)?.[0] || "paper").toLowerCase();
    let citekey = `${firstAuthor}${yearStr}${firstWord}`;
    let idx = 2;
    while (usedKeys.has(citekey)) {
      citekey = `${firstAuthor}${yearStr}${firstWord}${idx}`;
      idx += 1;
    }
    usedKeys.add(citekey);
    const fields: string[] = [
      `  title = {${p.title.replace(/[{}]/g, "")}}`,
    ];
    if (p.authors.length > 0) {
      fields.push(`  author = {${p.authors.join(" and ").replace(/[{}]/g, "")}}`);
    }
    if (p.year) {
      fields.push(`  year = {${p.year}}`);
    }
    if (p.venue) {
      fields.push(`  journal = {${p.venue.replace(/[{}]/g, "")}}`);
    }
    if (p.doi) {
      fields.push(`  doi = {${p.doi}}`);
    }
    if (p.url) {
      fields.push(`  url = {${p.url}}`);
    }
    entries.push(`@article{${citekey},\n${fields.join(",\n")}\n}`);
  }
  return entries.join("\n\n");
}

export interface DeepResearchCollectionOption {
  key: string;
  name: string;
  path: string;
  itemCount?: number;
}

export interface DeepResearchProgressSnapshot {
  stage: DeepResearchStage;
  detail?: string;
  trace: DeepResearchTraceStep[];
  subQuestions: DeepResearchSubQuestion[];
  zoteroPaperCount: number;
  webPaperCount: number;
  pdfsReadCount: number;
  evidenceCount: number;
  privacyLockedToLocal: boolean;
}

export interface DeepResearchPlanResult {
  ok: boolean;
  plan?: DeepResearchPlan;
  collections?: DeepResearchCollectionOption[];
  privacyBlocked?: DeepResearchPrivacyBlocked;
  error?: string;
}

export interface DeepResearchRunResult {
  ok: boolean;
  aborted?: boolean;
  report?: DeepResearchReport;
  markdownSummary?: string;
  citations?: CitationAnchor[];
  modelLabel?: string;
  usage?: TokenUsage;
  error?: string;
  privacyBlocked?: DeepResearchPrivacyBlocked;
}

interface LocalCandidatePaper {
  item: Zotero.Item;
  itemKey: string;
  libraryID: number;
  title: string;
  authorsYear: string;
  authors: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  abstractNote: string;
  matchedSubQuestionIds: Set<string>;
  bestScore: number;
  snippet?: string;
  bestPageNumber?: number;
}

class DeepResearchManager {
  private readonly activeControllers = new Map<string, AbortController>();

  public cancelRun(requestId: string): void {
    const ctrl = this.activeControllers.get(requestId);
    if (ctrl) {
      ctrl.abort();
      this.activeControllers.delete(requestId);
    }
  }

  public cancelAll(): void {
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort();
    }
    this.activeControllers.clear();
  }

  /**
   * Lists hierarchical Zotero collections for the Pre-Flight Scope modal.
   */
  public listAvailableCollections(libraryID?: number): DeepResearchCollectionOption[] {
    if (typeof Zotero === "undefined") return [];
    const libId = libraryID ?? Zotero.Libraries.userLibraryID;
    const lookup = listLibraryCollectionsWithHierarchyStrict(libId);
    if (lookup.failed) return [];

    const byKey = new Map(lookup.collections.map((c) => [c.key, c]));
    const buildPath = (key: string): string => {
      const parts: string[] = [];
      let curr = byKey.get(key);
      let guard = 0;
      while (curr && guard < 10) {
        parts.unshift(curr.name);
        curr = curr.parentKey ? byKey.get(curr.parentKey) : undefined;
        guard += 1;
      }
      return parts.join(" / ");
    };

    const out: DeepResearchCollectionOption[] = [];
    for (const c of lookup.collections) {
      let itemCount: number | undefined;
      try {
        const colObj = Zotero.Collections.getByLibraryAndKey(libId, c.key);
        if (colObj && typeof colObj === "object") {
          itemCount = colObj.getChildItems?.(true)?.length;
        }
      } catch {
        itemCount = undefined;
      }
      out.push({
        key: c.key,
        name: c.name,
        path: buildPath(c.key) || c.name,
        itemCount,
      });
    }
    out.sort((a, b) => a.path.localeCompare(b.path));
    return out;
  }

  private resolvePrimaryProfile(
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
      if (activeId) {
        profile = providerStore.getProfile(activeId);
      }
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

  private resolvePlannerProfile(
    primary: { profile: ProviderProfile; apiKey: string; isLocalEndpoint: boolean },
    mustStayLocal: boolean,
  ): { profile: ProviderProfile; apiKey: string } {
    const requireLocal = mustStayLocal || primary.isLocalEndpoint;
    try {
      const routing = providerStore.getTaskRouting();
      const fastTarget = parseTaskRouteValue(routing.fast);
      if (fastTarget) {
        const base = providerStore.getProfile(fastTarget.profileId);
        if (base) {
          const fastIsLocal = isLocalEndpointUrl(base.baseUrl);
          if (!requireLocal || fastIsLocal) {
            const fastProfile = fastTarget.model
              ? materializeProfileWithModel(base, fastTarget.model)
              : base;
            const fastKey = providerStore.resolveApiKey(fastProfile.id) ?? "";
            if (fastProfile.apiKeyRequired === false || fastKey.trim()) {
              return { profile: fastProfile, apiKey: fastKey };
            }
          }
        }
      }
    } catch {
      // Fall back to primary profile
    }
    return { profile: primary.profile, apiKey: primary.apiKey };
  }

  private getResponseLanguageInstruction(): string | undefined {
    try {
      const persona = parseResearchPersonaPref(getPref("researchPersona", ""));
      const targetLang = resolveTargetResponseLanguage(persona);
      if (!targetLang.isAuto && targetLang.promptLanguageName) {
        return `Write the research plan sub-questions, report headings, analytical prose, and table labels in ${targetLang.promptLanguageName} (keep verbatim paper quotes, paper titles, LaTeX math, citation badges [1], and academic search keywords in English/original form where appropriate).`;
      }
    } catch {
      // Ignore persona error
    }
    return undefined;
  }

  private async writeCheckpoint(checkpoint: DeepResearchCheckpoint): Promise<void> {
    const io = getIoUtils();
    const pu = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!io || !pu || !profileDir) return;
    try {
      const dir = pu.join(profileDir, "prism-cache", "deep-research");
      await io.makeDirectory(dir, { ignoreExisting: true, createAncestors: true });
      const safeId = checkpoint.plan.id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
      const filePath = pu.join(dir, `${safeId}.json`);
      await io.writeUTF8(filePath, serializeDeepResearchCheckpoint(checkpoint));
    } catch (err) {
      logger.debug(`DeepResearch checkpoint write skipped: ${formatZoteroError(err)}`);
    }
  }

  private async evaluateScopePrivacy(params: {
    profile: ProviderProfile;
    isLocalEndpoint: boolean;
    requestedScope: DeepResearchScope;
    collectionKeys: string[];
    seedItemKeys?: string[];
    items?: Zotero.Item[];
    libraryID: number;
  }): Promise<{
    allowed: boolean;
    effectiveScope: DeepResearchScope;
    allowExternalWeb: boolean;
    privacyLockedToLocal: boolean;
    privacyReasons: string[];
    privacyBlocked?: DeepResearchPrivacyBlocked;
  }> {
    // Always probe with a non-local URL so `evaluatePrivacyForZoteroTargets` never short-circuits
    // when the user's LLM is local (Ollama / LM Studio) — FR-36.3 MUST still detect protected
    // collections/items so external academic web search is forcibly disabled!
    const externalProbeProfile: ProviderProfile = {
      ...params.profile,
      baseUrl: "https://api.openalex.org",
    };
    const evalRes = await evaluatePrivacyForZoteroTargets({
      profile: externalProbeProfile,
      items: params.items,
      itemKeys: params.seedItemKeys,
      touchedCollectionKeys: params.collectionKeys,
      libraryID: params.libraryID,
    });

    const protectedMatches = evalRes.decision.matches.map((m) => ({
      itemKey: m.itemKey,
      title: m.title,
      reason: m.reason,
    }));
    const privacyCheckFailed = evalRes.decision.reason === "metadata_ambiguous";

    const policy = resolveDeepResearchEffectivePrivacy({
      requestedScope: params.requestedScope,
      isLocalLlm: params.isLocalEndpoint,
      protectedMatches,
      privacyCheckFailed,
    });

    if (!policy.allowed) {
      const localProviders =
        evalRes.localProviders.length > 0
          ? evalRes.localProviders
          : listConfiguredLocalChatProviders();
      return {
        ...policy,
        privacyBlocked: {
          providerName: params.profile.name,
          model: params.profile.model,
          blockedItems:
            evalRes.decision.matches.length > 0
              ? evalRes.decision.matches.map((m) => ({
                  itemKey: m.itemKey,
                  title: m.title,
                  reasons: m.reason ? [m.reason] : ["Protected by Local-Only Privacy Guardrail"],
                }))
              : [
                  {
                    itemKey: "scope",
                    title: "Protected Research Scope",
                    reasons: policy.privacyReasons,
                  },
                ],
          localProviders,
        },
      };
    }

    return policy;
  }

  private resolveCollectionNames(collectionKeys: readonly string[], libraryID: number): string[] {
    if (typeof Zotero === "undefined" || collectionKeys.length === 0) return [];
    const names: string[] = [];
    for (const key of collectionKeys) {
      try {
        const col = Zotero.Collections.getByLibraryAndKey(libraryID, key);
        if (col && typeof col === "object" && col.name) {
          names.push(col.name);
        }
      } catch {
        // Ignore missing collection
      }
    }
    return names;
  }

  private expandCollectionHierarchy(collectionKeys: readonly string[], libraryID: number): string[] {
    if (collectionKeys.length === 0) return [];
    const lookup = listLibraryCollectionsWithHierarchyStrict(libraryID);
    if (lookup.failed) return [...collectionKeys];
    const allCols = lookup.collections.map((c) => ({
      key: c.key,
      name: c.name,
      parentKey: c.parentKey ?? undefined,
    }));
    const expanded = new Set<string>();
    for (const ck of collectionKeys) {
      for (const desc of getDescendantCollectionKeys(ck, allCols)) {
        expanded.add(desc);
      }
    }
    return Array.from(expanded);
  }

  private async collectLibraryHoldings(
    libraryID: number,
    expandedCollectionKeys: readonly string[],
  ): Promise<{
    items: Zotero.Item[];
    fingerprints: LibraryHoldingFingerprint[];
  }> {
    if (typeof Zotero === "undefined") {
      return { items: [], fingerprints: [] };
    }
    const itemsMap = new Map<string, Zotero.Item>();

    if (expandedCollectionKeys.length > 0) {
      for (const ck of expandedCollectionKeys) {
        try {
          const col = Zotero.Collections.getByLibraryAndKey(libraryID, ck);
          if (!col || typeof col !== "object") continue;
          const children = col.getChildItems?.(false) ?? [];
          for (const it of children) {
            if (!it || it.deleted || !it.isRegularItem?.()) continue;
            itemsMap.set(it.key, it);
          }
        } catch {
          // Skip unavailable collection
        }
      }
    } else {
      try {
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
        for (const it of allTop) {
          if (!it || it.deleted || !it.isRegularItem?.()) continue;
          itemsMap.set(it.key, it);
        }
      } catch (err) {
        logger.debug(`DeepResearch collectLibraryHoldings fallback: ${formatZoteroError(err)}`);
      }
    }

    const items = Array.from(itemsMap.values());
    const fingerprints: LibraryHoldingFingerprint[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i]!;
      const title = String(it.getField?.("title") ?? "").trim();
      if (!title) continue;
      fingerprints.push({
        itemKey: it.key,
        title,
        doi: String(it.getField?.("DOI") ?? "").trim() || undefined,
        arxivId: extractItemArxivId(it),
        year: extractItemYear(it),
      });
      if (i > 0 && i % 250 === 0) {
        await yieldToEventLoop();
      }
    }

    return { items, fingerprints };
  }

  private buildCandidateFromZoteroItem(
    item: Zotero.Item,
    subQuestionId: string,
    score: number,
    snippet?: string,
    pageNumber?: number,
  ): LocalCandidatePaper {
    const title = String(item.getField?.("title") ?? "Untitled Paper").trim();
    const abstractNote = String(item.getField?.("abstractNote") ?? "").trim();
    const venue = String(
      item.getField?.("publicationTitle") ||
        item.getField?.("proceedingsTitle") ||
        item.getField?.("conferenceName") ||
        "",
    ).trim();
    const doi = String(item.getField?.("DOI") ?? "").trim() || undefined;
    return {
      item,
      itemKey: item.key,
      libraryID: item.libraryID,
      title,
      authorsYear: formatAuthorYear(item) ?? "",
      authors: extractItemAuthors(item),
      year: extractItemYear(item),
      venue: venue || undefined,
      doi,
      arxivId: extractItemArxivId(item),
      abstractNote,
      matchedSubQuestionIds: new Set([subQuestionId]),
      bestScore: score,
      snippet,
      bestPageNumber: pageNumber,
    };
  }

  private async retrieveLocalCandidatesForSubQuestions(params: {
    subQuestions: readonly DeepResearchSubQuestion[];
    scopedCollectionKeys: readonly string[];
    expandedCollectionKeys: readonly string[];
    seedItemKeys?: readonly string[];
    libraryID: number;
    allScopedItems: readonly Zotero.Item[];
    signal: AbortSignal;
    existingMap?: Map<string, LocalCandidatePaper>;
  }): Promise<Map<string, LocalCandidatePaper>> {
    const candidates = params.existingMap ?? new Map<string, LocalCandidatePaper>();
    const byKey = new Map(params.allScopedItems.map((it) => [it.key, it]));

    // 1. Always include explicit seed items (e.g. selected papers from Library right-click)
    for (const key of params.seedItemKeys ?? []) {
      if (params.signal.aborted) break;
      let it = byKey.get(key);
      if (!it && typeof Zotero !== "undefined") {
        try {
          const loaded = await Zotero.Items.getByLibraryAndKeyAsync(params.libraryID, key);
          if (loaded && !loaded.deleted) {
            it = loaded.isAttachment?.() && loaded.parentItem ? loaded.parentItem : loaded;
          }
        } catch {
          it = undefined;
        }
      }
      if (!it || !it.isRegularItem?.()) continue;
      const firstSqId = params.subQuestions[0]?.id ?? "sq-1";
      const existing = candidates.get(it.key);
      if (existing) {
        existing.matchedSubQuestionIds.add(firstSqId);
        existing.bestScore = Math.max(existing.bestScore, 1.0);
      } else {
        candidates.set(it.key, this.buildCandidateFromZoteroItem(it, firstSqId, 1.0));
      }
    }

    // 2. Tier 1 + Tier 2 Semantic Index search per sub-question
    for (const sq of params.subQuestions) {
      if (params.signal.aborted) break;
      const queryText = sq.searchQueries[0] || sq.question;
      try {
        const semRes = await semanticIndexManager.hybridSearch(queryText, {
          limit: 8,
          collectionKey:
            params.scopedCollectionKeys.length === 1 ? params.scopedCollectionKeys[0] : undefined,
          collectionKeys:
            params.expandedCollectionKeys.length > 0 ? [...params.expandedCollectionKeys] : undefined,
        });
        for (const hit of semRes.hits) {
          let it = byKey.get(hit.itemKey);
          if (!it && typeof Zotero !== "undefined") {
            try {
              const loaded = await Zotero.Items.getByLibraryAndKeyAsync(params.libraryID, hit.itemKey);
              if (loaded && !loaded.deleted && loaded.isRegularItem?.()) {
                it = loaded;
              }
            } catch {
              it = undefined;
            }
          }
          if (!it) continue;
          const prev = candidates.get(it.key);
          if (prev) {
            prev.matchedSubQuestionIds.add(sq.id);
            if (hit.hybridScore > prev.bestScore) {
              prev.bestScore = hit.hybridScore;
              if (hit.snippet) prev.snippet = hit.snippet;
              if (hit.pageNumber) prev.bestPageNumber = hit.pageNumber;
            }
          } else {
            candidates.set(
              it.key,
              this.buildCandidateFromZoteroItem(
                it,
                sq.id,
                hit.hybridScore,
                hit.snippet,
                hit.pageNumber,
              ),
            );
          }
        }
      } catch (err) {
        logger.debug(`DeepResearch semantic hybridSearch fallback: ${formatZoteroError(err)}`);
      }

      // 3. Native Zotero lexical fallback if semantic index was empty or yielded < 3 items for this SQ
      const sqCount = Array.from(candidates.values()).filter((c) =>
        c.matchedSubQuestionIds.has(sq.id),
      ).length;
      if (sqCount < 3 && params.allScopedItems.length > 0) {
        const tokens = tokenizeQuery(`${sq.question} ${sq.searchQueries.join(" ")}`);
        const scored: Array<{ item: Zotero.Item; score: number }> = [];
        for (let i = 0; i < params.allScopedItems.length; i += 1) {
          if (params.signal.aborted) break;
          const it = params.allScopedItems[i]!;
          const title = String(it.getField?.("title") ?? "");
          const abs = String(it.getField?.("abstractNote") ?? "");
          const tags = (it.getTags?.() ?? []).map((t) => String(t?.tag ?? "")).join(" ");
          const score =
            scoreLexicalMatch(title, tokens) * 1.8 +
            scoreLexicalMatch(abs, tokens) +
            scoreLexicalMatch(tags, tokens) * 0.6;
          if (score >= 0.25) {
            scored.push({ item: it, score });
          }
          if (i > 0 && i % 200 === 0) {
            await yieldToEventLoop();
          }
        }
        scored.sort((a, b) => b.score - a.score);
        for (const entry of scored.slice(0, 6)) {
          const prev = candidates.get(entry.item.key);
          if (prev) {
            prev.matchedSubQuestionIds.add(sq.id);
            prev.bestScore = Math.max(prev.bestScore, entry.score);
          } else {
            candidates.set(
              entry.item.key,
              this.buildCandidateFromZoteroItem(entry.item, sq.id, entry.score),
            );
          }
        }
      }
      await yieldToEventLoop();
    }

    return candidates;
  }

  /**
   * Stage 1 Pre-Flight Plan Preparation (`FR-36.1`, `FR-36.3`):
   * Checks privacy guardrails first, then generates 4–7 editable sub-questions so the user
   * can review/edit/reorder/prune before executing the full autonomous research loop.
   */
  public async preparePlan(params: {
    requestId: string;
    topic: string;
    scope: DeepResearchScope;
    format: DeepResearchOutputFormat;
    collectionKeys?: string[];
    seedItemKeys?: string[];
    libraryID?: number;
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
  }): Promise<DeepResearchPlanResult> {
    const libraryID =
      params.libraryID ?? (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
    const collections = this.listAvailableCollections(libraryID);
    const collectionKeys = (params.collectionKeys ?? []).filter(Boolean);
    const collectionNames = this.resolveCollectionNames(collectionKeys, libraryID);

    try {
      const primary = this.resolvePrimaryProfile(params.overrideProviderId, params.overrideModel);
      if (!primary) {
        return {
          ok: false,
          collections,
          error:
            "No active AI model configured. Open Prism Settings → API Providers to configure a model.",
        };
      }

      const privacy = await this.evaluateScopePrivacy({
        profile: primary.profile,
        isLocalEndpoint: primary.isLocalEndpoint,
        requestedScope: params.scope,
        collectionKeys,
        seedItemKeys: params.seedItemKeys,
        libraryID,
      });

      if (!privacy.allowed) {
        return {
          ok: false,
          collections,
          privacyBlocked: privacy.privacyBlocked,
        };
      }

      const seedTitles: string[] = [];
      if (typeof Zotero !== "undefined" && params.seedItemKeys?.length) {
        for (const key of params.seedItemKeys.slice(0, 8)) {
          try {
            const it = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
            if (it && typeof it === "object") {
              const title = String(it.getField?.("title") ?? "").trim();
              if (title) seedTitles.push(title);
            }
          } catch {
            // Ignore seed title lookup failure
          }
        }
      }

      const planner = this.resolvePlannerProfile(
        primary,
        privacy.privacyLockedToLocal || privacy.effectiveScope === "library_only",
      );
      const messages = buildDeepResearchPlanMessages({
        topic: params.topic,
        scope: privacy.effectiveScope,
        format: params.format,
        collectionNames,
        seedTitles,
        languageInstruction: this.getResponseLanguageInstruction(),
      });

      let subQuestions: DeepResearchSubQuestion[];
      try {
        const llmRes = await streamChatCompletion({
          profile: planner.profile,
          apiKey: planner.apiKey,
          messages,
          reasoningEffort: "low",
          enableNativeTools: false,
          enablePromptCaching: false,
          maxTransientRetries: 1,
          runtime: params.runtime,
        });
        if (llmRes.usage) {
          void usageLedgerManager.recordUsage({
            profile: planner.profile,
            usage: llmRes.usage,
            kind: "chat",
          });
        }
        subQuestions = parseDeepResearchPlanResponse(
          llmRes.text,
          params.topic,
          params.format,
          DEFAULT_DEEP_RESEARCH_BUDGET,
        );
      } catch (err) {
        logger.debug(`DeepResearch plan LLM fallback to deterministic templates: ${formatZoteroError(err)}`);
        subQuestions = createFallbackDeepResearchSubQuestions(params.topic, params.format);
      }

      const plan: DeepResearchPlan = {
        id: `drplan-${createUuid()}`,
        topic: params.topic.trim(),
        scope: params.scope,
        effectiveScope: privacy.effectiveScope,
        format: params.format,
        collectionKeys,
        collectionNames,
        seedItemKeys: params.seedItemKeys,
        subQuestions,
        privacyLockedToLocal: privacy.privacyLockedToLocal,
        privacyReasons: privacy.privacyReasons.length > 0 ? privacy.privacyReasons : undefined,
        createdAt: Date.now(),
      };

      return { ok: true, plan, collections };
    } catch (err) {
      return {
        ok: false,
        collections,
        error: formatZoteroError(err),
      };
    }
  }

  /**
   * Executes the full autonomous multi-stage Deep Research pipeline (`FR-36.1`, `FR-36.2`, `FR-36.3`).
   */
  public async runDeepResearch(params: {
    win: Window;
    requestId: string;
    topic: string;
    scope: DeepResearchScope;
    format: DeepResearchOutputFormat;
    collectionKeys?: string[];
    seedItemKeys?: string[];
    libraryID?: number;
    subQuestions?: DeepResearchSubQuestion[];
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
    onProgress?: (snapshot: DeepResearchProgressSnapshot) => void;
  }): Promise<DeepResearchRunResult> {
    const { win, requestId, runtime, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(requestId, ctrl);
    const startedAt = Date.now();

    const libraryID =
      params.libraryID ?? (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
    const scopedCollectionKeys = (params.collectionKeys ?? []).filter(Boolean);
    const collectionNames = this.resolveCollectionNames(scopedCollectionKeys, libraryID);
    const expandedCollectionKeys = this.expandCollectionHierarchy(scopedCollectionKeys, libraryID);

    const trace: DeepResearchTraceStep[] = [];
    let subQuestions: DeepResearchSubQuestion[] = params.subQuestions?.length
      ? sanitizeUserEditedSubQuestions(params.subQuestions, params.topic, params.format)
      : [];
    let evidenceLedger: DeepResearchEvidenceItem[] = [];
    let discoveredExternalPapers: DeepResearchExternalPaperCandidate[] = [];
    let zoteroPaperCount = 0;
    let webPaperCount = 0;
    let pdfsReadCount = 0;
    let followUpRoundRan = false;
    let effectiveScope: DeepResearchScope = params.scope;
    let allowExternalWeb = params.scope !== "library_only";
    let privacyLockedToLocal = false;
    let privacyReasons: string[] = [];
    let modelLabel: string | undefined;

    const planId = `dr-${createUuid()}`;
    const buildCurrentPlan = (): DeepResearchPlan => ({
      id: planId,
      topic: params.topic.trim(),
      scope: params.scope,
      effectiveScope,
      format: params.format,
      collectionKeys: scopedCollectionKeys,
      collectionNames,
      seedItemKeys: params.seedItemKeys,
      subQuestions: subQuestions.length > 0
        ? subQuestions
        : createFallbackDeepResearchSubQuestions(params.topic, params.format),
      privacyLockedToLocal,
      privacyReasons: privacyReasons.length > 0 ? privacyReasons : undefined,
      createdAt: startedAt,
    });

    const emitProgress = (stage: DeepResearchStage, detail?: string) => {
      onProgress?.({
        stage,
        detail,
        trace: [...trace],
        subQuestions: [...subQuestions],
        zoteroPaperCount,
        webPaperCount,
        pdfsReadCount,
        evidenceCount: evidenceLedger.length,
        privacyLockedToLocal,
      });
    };

    const pushTrace = (
      stage: DeepResearchStage,
      label: string,
      status: DeepResearchTraceStep["status"],
      detail?: string,
      count?: number,
    ): string => {
      const id = `tr-${trace.length + 1}`;
      trace.push({ id, stage, label, detail, status, count, timestamp: Date.now() });
      emitProgress(stage, detail || label);
      return id;
    };

    const updateTrace = (
      id: string,
      patch: Partial<Pick<DeepResearchTraceStep, "status" | "detail" | "count" | "label">>,
      stage: DeepResearchStage,
    ) => {
      const idx = trace.findIndex((t) => t.id === id);
      if (idx >= 0) {
        trace[idx] = { ...trace[idx]!, ...patch };
      }
      emitProgress(stage, patch.detail || trace[idx]?.detail);
    };

    const buildPartialResult = (): DeepResearchRunResult => {
      const refreshedSq = refreshSubQuestionEvidenceCounts(
        subQuestions.length > 0
          ? subQuestions
          : createFallbackDeepResearchSubQuestions(params.topic, params.format),
        evidenceLedger,
      );
      const partial = buildPartialCancelledDeepResearchReport({
        id: planId,
        plan: buildCurrentPlan(),
        subQuestions: refreshedSq,
        evidenceLedger,
        discoveredExternalPapers,
        trace,
        zoteroPaperCount,
        webPaperCount,
        pdfsReadCount,
        followUpRoundRan,
        libraryID,
        model: modelLabel,
        durationMs: Date.now() - startedAt,
      });
      return {
        ok: true,
        aborted: true,
        report: partial.report,
        markdownSummary: partial.report.reportMarkdown,
        citations: partial.citations,
        modelLabel,
      };
    };

    try {
      // ── Stage 0: Profile & Fail-Closed Privacy Pre-Flight (FR-36.3) ────────
      const trResolve = pushTrace(
        "resolving",
        "Checking scope & privacy guardrails",
        "running",
        "Verifying active model and Local-Only Privacy Guardrails…",
      );

      const primary = this.resolvePrimaryProfile(params.overrideProviderId, params.overrideModel);
      if (!primary) {
        return {
          ok: false,
          error:
            "No active AI model configured. Open Prism Settings → API Providers to configure a model.",
        };
      }
      modelLabel = `${primary.profile.name} · ${primary.profile.model}`;

      const preflightPrivacy = await this.evaluateScopePrivacy({
        profile: primary.profile,
        isLocalEndpoint: primary.isLocalEndpoint,
        requestedScope: params.scope,
        collectionKeys: scopedCollectionKeys,
        seedItemKeys: params.seedItemKeys,
        libraryID,
      });

      if (!preflightPrivacy.allowed) {
        return {
          ok: false,
          privacyBlocked: preflightPrivacy.privacyBlocked,
        };
      }

      effectiveScope = preflightPrivacy.effectiveScope;
      allowExternalWeb = preflightPrivacy.allowExternalWeb;
      privacyLockedToLocal = preflightPrivacy.privacyLockedToLocal;
      privacyReasons = [...preflightPrivacy.privacyReasons];

      updateTrace(
        trResolve,
        {
          status: "done",
          detail: privacyLockedToLocal
            ? "Privacy Guardrail active — locked to Zotero Library Only (100% local)"
            : allowExternalWeb
              ? "Hybrid Zotero Library + Open Academic Web ready"
              : "Private Zotero Library Only mode ready",
        },
        "resolving",
      );

      if (ctrl.signal.aborted) return buildPartialResult();

      // ── Stage 1: Research Plan Decomposition ───────────────────────────────
      if (subQuestions.length === 0) {
        const trPlan = pushTrace(
          "planning",
          "Decomposing research plan",
          "running",
          "Generating 4–7 structured sub-questions and scholarly queries…",
        );
        const planner = this.resolvePlannerProfile(
          primary,
          privacyLockedToLocal || effectiveScope === "library_only",
        );
        const planMessages = buildDeepResearchPlanMessages({
          topic: params.topic,
          scope: effectiveScope,
          format: params.format,
          collectionNames,
          languageInstruction: this.getResponseLanguageInstruction(),
        });
        try {
          const planRes = await streamChatCompletion({
            profile: planner.profile,
            apiKey: planner.apiKey,
            messages: planMessages,
            reasoningEffort: "low",
            enableNativeTools: false,
            enablePromptCaching: false,
            maxTransientRetries: 1,
            signal: ctrl.signal,
            runtime,
          });
          if (planRes.aborted || ctrl.signal.aborted) return buildPartialResult();
          if (planRes.usage) {
            void usageLedgerManager.recordUsage({
              profile: planner.profile,
              usage: planRes.usage,
              kind: "chat",
            });
          }
          subQuestions = parseDeepResearchPlanResponse(
            planRes.text,
            params.topic,
            params.format,
            DEFAULT_DEEP_RESEARCH_BUDGET,
          );
        } catch (err) {
          if (ctrl.signal.aborted) return buildPartialResult();
          logger.debug(`DeepResearch planner fallback: ${formatZoteroError(err)}`);
          subQuestions = createFallbackDeepResearchSubQuestions(params.topic, params.format);
        }
        updateTrace(
          trPlan,
          {
            status: "done",
            count: subQuestions.length,
            detail: `Planned ${subQuestions.length} focused research sub-questions`,
          },
          "planning",
        );
      } else {
        pushTrace(
          "planning",
          "Using approved research plan",
          "done",
          `${subQuestions.length} user-reviewed sub-questions locked in`,
          subQuestions.length,
        );
      }

      if (ctrl.signal.aborted) return buildPartialResult();

      // ── Stage 2A: Local Zotero Library Retrieval (Tier 1 + Tier 2 + Lexical Fallback)
      const trLib = pushTrace(
        "retrieving_library",
        "Searching Zotero library",
        "running",
        "Scanning Tier 1 + Tier 2 Semantic Index and library metadata…",
      );

      const { items: allScopedItems, fingerprints: libraryFingerprints } =
        await this.collectLibraryHoldings(libraryID, expandedCollectionKeys);

      if (ctrl.signal.aborted) return buildPartialResult();

      const localCandidatesMap = await this.retrieveLocalCandidatesForSubQuestions({
        subQuestions,
        scopedCollectionKeys,
        expandedCollectionKeys,
        seedItemKeys: params.seedItemKeys,
        libraryID,
        allScopedItems,
        signal: ctrl.signal,
      });

      if (ctrl.signal.aborted) return buildPartialResult();

      const rankedLocal = Array.from(localCandidatesMap.values())
        .sort((a, b) => {
          if (b.matchedSubQuestionIds.size !== a.matchedSubQuestionIds.size) {
            return b.matchedSubQuestionIds.size - a.matchedSubQuestionIds.size;
          }
          return b.bestScore - a.bestScore;
        })
        .slice(0, DEFAULT_DEEP_RESEARCH_BUDGET.maxLocalPapers);

      // Re-check FR-36.3 Privacy Guardrail on EVERY matched local item BEFORE PDF reading or Web search!
      if (rankedLocal.length > 0) {
        const matchedPrivacy = await this.evaluateScopePrivacy({
          profile: primary.profile,
          isLocalEndpoint: primary.isLocalEndpoint,
          requestedScope: effectiveScope,
          collectionKeys: scopedCollectionKeys,
          items: rankedLocal.map((c) => c.item),
          libraryID,
        });
        if (!matchedPrivacy.allowed) {
          return {
            ok: false,
            privacyBlocked: matchedPrivacy.privacyBlocked,
          };
        }
        if (matchedPrivacy.privacyLockedToLocal) {
          effectiveScope = "library_only";
          allowExternalWeb = false;
          privacyLockedToLocal = true;
          privacyReasons = Array.from(
            new Set([...privacyReasons, ...matchedPrivacy.privacyReasons]),
          );
        }
      }

      zoteroPaperCount = rankedLocal.length;
      updateTrace(
        trLib,
        {
          status: "done",
          count: zoteroPaperCount,
          detail:
            zoteroPaperCount > 0
              ? `Matched ${zoteroPaperCount} Zotero papers${privacyLockedToLocal ? " (Privacy Guardrail locked to local-only)" : ""}`
              : "No matching local Zotero papers found in scope",
        },
        "retrieving_library",
      );

      // ── Stage 3 (Part 1): Deep PDF Reading of Top Local Zotero Papers ─────
      if (rankedLocal.length > 0) {
        const topForDeepRead = rankedLocal.slice(0, DEFAULT_DEEP_RESEARCH_BUDGET.maxDeepReadPdfs);
        const trRead = pushTrace(
          "reading_pdfs",
          `Reading ${topForDeepRead.length} Zotero PDFs`,
          "running",
          `Extracting page-anchored passages across ${topForDeepRead.length} papers…`,
          0,
        );

        const localEvidence: DeepResearchEvidenceItem[] = [];
        for (let idx = 0; idx < topForDeepRead.length; idx += 1) {
          if (ctrl.signal.aborted) return buildPartialResult();
          const cand = topForDeepRead[idx]!;
          const sqIds = Array.from(cand.matchedSubQuestionIds);
          const primarySq =
            subQuestions.find((s) => s.id === sqIds[0]) ?? subQuestions[0];
          const matchQuery = primarySq
            ? `${primarySq.question} ${primarySq.searchQueries.join(" ")}`
            : params.topic;

          let pages: Array<{ pageNumber: number; text: string }> = [];
          let attachmentKey: string | undefined;
          try {
            const bundle = await extractPaperBundle(win, cand.item, null, undefined, {
              skipPdf2Md: true,
              maxPages: 28,
              signal: ctrl.signal,
            });
            if (bundle && bundle.pages.length > 0) {
              pages = bundle.pages.map((p) => ({ pageNumber: p.pageNumber, text: p.text }));
              attachmentKey = bundle.attachmentKey ?? undefined;
            }
          } catch (err) {
            logger.debug(`DeepResearch PDF extract fallback (${cand.itemKey}): ${formatZoteroError(err)}`);
          }

          if (ctrl.signal.aborted) return buildPartialResult();

          if (pages.length > 0) {
            pdfsReadCount += 1;
            // Extract up to 2 grounded passages for multi-question papers
            const targetSqs = sqIds.slice(0, 2);
            for (const sqId of targetSqs) {
              const sqObj = subQuestions.find((s) => s.id === sqId);
              const qStr = sqObj
                ? `${sqObj.question} ${sqObj.searchQueries.join(" ")}`
                : matchQuery;
              const best = selectBestPdfExcerptForSubQuestion(pages, qStr);
              if (best) {
                localEvidence.push({
                  id: `ev-z-${cand.itemKey}-p${best.pageNumber}`,
                  origin: "zotero_pdf",
                  subQuestionIds: [sqId],
                  title: cand.title,
                  authorsYear: cand.authorsYear,
                  authors: cand.authors,
                  year: cand.year,
                  venue: cand.venue,
                  doi: cand.doi,
                  arxivId: cand.arxivId,
                  itemKey: cand.itemKey,
                  attachmentKey,
                  libraryID: cand.libraryID,
                  pageNumber: best.pageNumber,
                  quoteSnippet: best.quoteSnippet,
                  keyFinding: best.keyFinding,
                  verified: best.verified,
                  alreadyInZotero: true,
                });
              }
            }
          } else if (cand.snippet || cand.abstractNote) {
            const snippet = (cand.snippet || cand.abstractNote).slice(0, 420);
            localEvidence.push({
              id: `ev-z-${cand.itemKey}-abs`,
              origin: "zotero_pdf",
              subQuestionIds: sqIds.length > 0 ? sqIds : [subQuestions[0]?.id ?? "sq-1"],
              title: cand.title,
              authorsYear: cand.authorsYear,
              authors: cand.authors,
              year: cand.year,
              venue: cand.venue,
              doi: cand.doi,
              arxivId: cand.arxivId,
              itemKey: cand.itemKey,
              libraryID: cand.libraryID,
              pageNumber: cand.bestPageNumber ?? 1,
              quoteSnippet: snippet,
              keyFinding: snippet,
              verified: false,
              alreadyInZotero: true,
            });
          }

          evidenceLedger = mergeDeepResearchEvidence(evidenceLedger, localEvidence);
          updateTrace(
            trRead,
            {
              count: pdfsReadCount,
              detail: `Read ${idx + 1}/${topForDeepRead.length}: ${cand.title.slice(0, 56)}`,
            },
            "reading_pdfs",
          );
          await yieldToEventLoop();
        }

        // Also retain lightweight metadata evidence for remaining ranked local items beyond maxDeepReadPdfs
        for (const extraCand of rankedLocal.slice(DEFAULT_DEEP_RESEARCH_BUDGET.maxDeepReadPdfs)) {
          if (!extraCand.abstractNote && !extraCand.snippet) continue;
          const snip = (extraCand.snippet || extraCand.abstractNote).slice(0, 380);
          evidenceLedger = mergeDeepResearchEvidence(evidenceLedger, [
            {
              id: `ev-z-${extraCand.itemKey}-meta`,
              origin: "zotero_pdf",
              subQuestionIds: Array.from(extraCand.matchedSubQuestionIds),
              title: extraCand.title,
              authorsYear: extraCand.authorsYear,
              authors: extraCand.authors,
              year: extraCand.year,
              venue: extraCand.venue,
              doi: extraCand.doi,
              arxivId: extraCand.arxivId,
              itemKey: extraCand.itemKey,
              libraryID: extraCand.libraryID,
              pageNumber: extraCand.bestPageNumber ?? 1,
              quoteSnippet: snip,
              keyFinding: snip,
              verified: false,
              alreadyInZotero: true,
            },
          ]);
        }

        updateTrace(
          trRead,
          {
            status: "done",
            count: pdfsReadCount,
            detail: `Deep-read ${pdfsReadCount} Zotero PDFs (${evidenceLedger.length} grounded passages)`,
          },
          "reading_pdfs",
        );
      }

      if (ctrl.signal.aborted) return buildPartialResult();

      // ── Stage 2B: Open Academic Web Retrieval (ONLY if allowExternalWeb === true) ─
      const rawExternalCandidates: DeepResearchExternalPaperCandidate[] = [];

      const runWebSearchPass = async (
        targetSqs: readonly DeepResearchSubQuestion[],
        limitPerQuery: number,
        reasonPrefix: string,
      ) => {
        if (!allowExternalWeb || privacyLockedToLocal) return;
        for (const sq of targetSqs) {
          if (ctrl.signal.aborted) break;
          if (rawExternalCandidates.length >= DEFAULT_DEEP_RESEARCH_BUDGET.maxWebPapers * 2) break;
          const q = sq.searchQueries[0] || sq.question;
          try {
            const webRes = await runAcademicPaperSearch(q, {
              sources: ACADEMIC_API_SOURCES,
              limit: limitPerQuery,
            });
            if (ctrl.signal.aborted) break;
            const webEvidenceBatch: DeepResearchEvidenceItem[] = [];
            for (const hit of webRes.hits) {
              if (!hit.title?.trim()) continue;
              const authorsList = Array.isArray(hit.authors)
                ? hit.authors.map((a) => String(a).trim()).filter(Boolean).slice(0, 6)
                : [];
              const authorsYear = [
                authorsList[0]
                  ? `${authorsList[0]}${authorsList.length > 1 ? " et al." : ""}`
                  : "",
                hit.year ? String(hit.year) : "",
              ]
                .filter(Boolean)
                .join(", ");

              rawExternalCandidates.push({
                id: `ext-${createUuid()}`,
                title: hit.title.trim(),
                authors: authorsList,
                year: hit.year,
                venue: hit.venue,
                doi: hit.doi,
                arxivId: hit.arxivId,
                url: hit.url,
                openAccessPdfUrl: hit.openAccessPdfUrl,
                abstractText: hit.snippet?.trim() || undefined,
                sourceEngine: hit.source,
                reason: `${reasonPrefix}: ${sq.question.slice(0, 120)}`,
                alreadyInZotero: false,
              });

              webEvidenceBatch.push({
                id: `ev-w-${createUuid().slice(0, 10)}`,
                origin: "web_paper",
                subQuestionIds: [sq.id],
                title: hit.title.trim(),
                authorsYear: authorsYear || undefined,
                authors: authorsList,
                year: hit.year,
                venue: hit.venue,
                doi: hit.doi,
                arxivId: hit.arxivId,
                url: hit.url,
                openAccessPdfUrl: hit.openAccessPdfUrl,
                sourceEngine: hit.source,
                quoteSnippet: (hit.snippet || hit.title).slice(0, 380),
                keyFinding: (hit.snippet || hit.title).slice(0, 420),
                verified: Boolean(hit.doi || hit.arxivId || hit.openAccessPdfUrl),
                alreadyInZotero: false,
              });
            }
            if (webEvidenceBatch.length > 0) {
              evidenceLedger = mergeDeepResearchEvidence(evidenceLedger, webEvidenceBatch);
            }
          } catch (err) {
            logger.debug(`DeepResearch web search error (${sq.id}): ${formatZoteroError(err)}`);
          }
          await yieldToEventLoop();
        }
      };

      if (allowExternalWeb && !privacyLockedToLocal) {
        const trWeb = pushTrace(
          "retrieving_web",
          "Cross-checking open academic databases",
          "running",
          "Querying OpenAlex, arXiv, Semantic Scholar, PubMed & Crossref…",
        );
        await runWebSearchPass(subQuestions, 4, "Matched sub-question");
        if (ctrl.signal.aborted) return buildPartialResult();

        discoveredExternalPapers = deduplicateExternalPapersAgainstLibrary(
          rawExternalCandidates,
          libraryFingerprints,
        ).slice(0, DEFAULT_DEEP_RESEARCH_BUDGET.maxWebPapers);
        webPaperCount = discoveredExternalPapers.length;

        updateTrace(
          trWeb,
          {
            status: "done",
            count: webPaperCount,
            detail: `Discovered ${webPaperCount} academic web papers (${discoveredExternalPapers.filter((p) => !p.alreadyInZotero).length} new to Zotero)`,
          },
          "retrieving_web",
        );
      } else {
        pushTrace(
          "retrieving_web",
          "External web search disabled",
          "skipped",
          privacyLockedToLocal
            ? "Blocked automatically by Local-Only Privacy Guardrails"
            : "Zotero Library Only scope selected",
        );
      }

      if (ctrl.signal.aborted) return buildPartialResult();

      // Persist mid-run deterministic checkpoint before Gap Check
      await this.writeCheckpoint({
        schemaVersion: 1,
        savedAt: Date.now(),
        plan: buildCurrentPlan(),
        stage: "gap_check",
        subQuestions,
        evidenceLedger,
        discoveredExternalPapers,
        trace,
        zoteroPaperCount,
        webPaperCount,
        pdfsReadCount,
        followUpRoundRan,
      });

      // ── Stage 4A: Gap Check & 1 Targeted Follow-Up Retrieval Round ─────────
      const gapQuestions = identifyGapSubQuestions(subQuestions, evidenceLedger, 2);
      const filledGapIds = new Set<string>();
      if (gapQuestions.length > 0 && DEFAULT_DEEP_RESEARCH_BUDGET.maxFollowUpRounds >= 1) {
        followUpRoundRan = true;
        const trGap = pushTrace(
          "gap_check",
          `Running gap check (${gapQuestions.length} sparse sub-questions)`,
          "running",
          "Expanding targeted follow-up queries for under-covered angles…",
        );

        const gapSqsExpanded = gapQuestions.slice(0, 3).map((sq) => ({
          ...sq,
          searchQueries: [sq.searchQueries[1] || `${params.topic} ${sq.question.slice(0, 60)}`],
        }));

        // Local follow-up retrieval
        const beforeEvidenceCount = evidenceLedger.length;
        const extraLocalMap = await this.retrieveLocalCandidatesForSubQuestions({
          subQuestions: gapSqsExpanded,
          scopedCollectionKeys,
          expandedCollectionKeys,
          libraryID,
          allScopedItems,
          signal: ctrl.signal,
          existingMap: new Map(localCandidatesMap),
        });
        if (ctrl.signal.aborted) return buildPartialResult();

        const newlyMatchedLocal = Array.from(extraLocalMap.values()).filter(
          (c) => !localCandidatesMap.has(c.itemKey),
        );
        if (newlyMatchedLocal.length > 0) {
          const extraPriv = await this.evaluateScopePrivacy({
            profile: primary.profile,
            isLocalEndpoint: primary.isLocalEndpoint,
            requestedScope: effectiveScope,
            collectionKeys: scopedCollectionKeys,
            items: newlyMatchedLocal.map((c) => c.item),
            libraryID,
          });
          if (!extraPriv.allowed) {
            return { ok: false, privacyBlocked: extraPriv.privacyBlocked };
          }
          if (extraPriv.privacyLockedToLocal) {
            effectiveScope = "library_only";
            allowExternalWeb = false;
            privacyLockedToLocal = true;
            privacyReasons = Array.from(new Set([...privacyReasons, ...extraPriv.privacyReasons]));
          }

          for (const extraCand of newlyMatchedLocal.slice(0, 3)) {
            if (ctrl.signal.aborted) return buildPartialResult();
            const snip = (extraCand.snippet || extraCand.abstractNote || extraCand.title).slice(0, 400);
            evidenceLedger = mergeDeepResearchEvidence(evidenceLedger, [
              {
                id: `ev-z-gap-${extraCand.itemKey}`,
                origin: "zotero_pdf",
                subQuestionIds: Array.from(extraCand.matchedSubQuestionIds),
                title: extraCand.title,
                authorsYear: extraCand.authorsYear,
                authors: extraCand.authors,
                year: extraCand.year,
                venue: extraCand.venue,
                doi: extraCand.doi,
                arxivId: extraCand.arxivId,
                itemKey: extraCand.itemKey,
                libraryID: extraCand.libraryID,
                pageNumber: extraCand.bestPageNumber ?? 1,
                quoteSnippet: snip,
                keyFinding: snip,
                verified: false,
                alreadyInZotero: true,
              },
            ]);
          }
          zoteroPaperCount = Math.max(zoteroPaperCount, extraLocalMap.size);
        }

        // Targeted web follow-up (ONLY if still permitted)
        if (allowExternalWeb && !privacyLockedToLocal) {
          await runWebSearchPass(gapSqsExpanded, 3, "Gap-check follow-up");
          if (ctrl.signal.aborted) return buildPartialResult();
          discoveredExternalPapers = deduplicateExternalPapersAgainstLibrary(
            rawExternalCandidates,
            libraryFingerprints,
          ).slice(0, DEFAULT_DEEP_RESEARCH_BUDGET.maxWebPapers);
          webPaperCount = discoveredExternalPapers.length;
        }

        for (const gq of gapQuestions) {
          const nowCount = evidenceLedger.filter((e) => e.subQuestionIds.includes(gq.id)).length;
          if (nowCount > 0) filledGapIds.add(gq.id);
        }

        updateTrace(
          trGap,
          {
            status: "done",
            count: Math.max(0, evidenceLedger.length - beforeEvidenceCount),
            detail: `Gap check added ${Math.max(0, evidenceLedger.length - beforeEvidenceCount)} evidence entries across ${gapQuestions.length} sub-questions`,
          },
          "gap_check",
        );
      }

      subQuestions = refreshSubQuestionEvidenceCounts(subQuestions, evidenceLedger, filledGapIds);

      if (ctrl.signal.aborted) return buildPartialResult();

      // Save pre-synthesis checkpoint
      await this.writeCheckpoint({
        schemaVersion: 1,
        savedAt: Date.now(),
        plan: buildCurrentPlan(),
        stage: "synthesizing",
        subQuestions,
        evidenceLedger,
        discoveredExternalPapers,
        trace,
        zoteroPaperCount,
        webPaperCount,
        pdfsReadCount,
        followUpRoundRan,
      });

      // ── Stage 4B: Long-Form Grounded Synthesis (with Prompt Cache Reuse) ───
      const trSynth = pushTrace(
        "synthesizing",
        "Synthesizing publication-grade report",
        "running",
        `Synthesizing ${evidenceLedger.length} evidence entries with ${primary.profile.model}…`,
      );

      const synthBuilt = buildDeepResearchSynthesisMessages({
        topic: params.topic,
        format: params.format,
        effectiveScope,
        collectionNames,
        subQuestions,
        evidenceLedger,
        languageInstruction: this.getResponseLanguageInstruction(),
      });

      const llmRes = await streamChatCompletion({
        profile: primary.profile,
        apiKey: primary.apiKey,
        messages: synthBuilt.messages,
        reasoningEffort: "medium",
        enableNativeTools: false,
        enablePromptCaching: true,
        maxTransientRetries: 2,
        signal: ctrl.signal,
        runtime,
      });

      if (llmRes.aborted || ctrl.signal.aborted) {
        return buildPartialResult();
      }

      if (llmRes.usage) {
        void usageLedgerManager.recordUsage({
          profile: primary.profile,
          usage: llmRes.usage,
          kind: "chat",
        });
      }

      updateTrace(
        trSynth,
        {
          status: "done",
          detail: "Drafted structured synthesis report",
        },
        "synthesizing",
      );

      // ── Stage 4C: Citation Grounding & Final Assembly ──────────────────────
      const trGround = pushTrace(
        "grounding",
        "Grounding Zotero [N] & web citations",
        "running",
        "Linking local Zotero PDF page anchors and external paper metadata…",
      );

      const finalized = finalizeDeepResearchReport({
        id: planId,
        plan: buildCurrentPlan(),
        rawReportMarkdown: llmRes.text,
        subQuestions,
        evidenceLedger,
        zoteroEvidenceByNumber: synthBuilt.zoteroEvidenceByNumber,
        zoteroEvidenceSources: synthBuilt.zoteroEvidenceSources,
        webEvidenceSources: synthBuilt.webEvidenceSources,
        discoveredExternalPapers,
        trace,
        zoteroPaperCount,
        webPaperCount,
        pdfsReadCount,
        followUpRoundRan,
        libraryID,
        model: modelLabel,
        usage: llmRes.usage,
        durationMs: Date.now() - startedAt,
      });

      updateTrace(
        trGround,
        {
          status: "done",
          count: finalized.citations.length,
          detail: `Verified ${finalized.citations.length} Zotero PDF citation anchors`,
        },
        "grounding",
      );

      // Refresh trace on final report with completed grounding step
      finalized.report.trace = [...trace];

      return {
        ok: true,
        report: finalized.report,
        markdownSummary: finalized.report.reportMarkdown,
        citations: finalized.citations,
        modelLabel,
        usage: llmRes.usage,
      };
    } catch (err) {
      if (ctrl.signal.aborted) {
        return buildPartialResult();
      }
      logger.error(err, "Deep Research run failed");
      return {
        ok: false,
        error: formatZoteroError(err),
      };
    } finally {
      this.activeControllers.delete(requestId);
    }
  }

  /**
   * Exports a Deep Research report to Markdown (`.md`), Word (`.docx`), Overleaf LaTeX,
   * Obsidian Markdown, Cited BibTeX (`.bib`), or a standalone Zotero Note (`FR-36.2`).
   */
  public async exportReport(params: {
    win: Window;
    report: DeepResearchReport;
    citations?: CitationAnchor[];
    format: DeepResearchExportFormat;
    copyToClipboard: (text: string) => void;
  }): Promise<{
    ok: boolean;
    format: DeepResearchExportFormat;
    cancelled?: boolean;
    message: string;
  }> {
    const { win, report, format, copyToClipboard } = params;
    const citations =
      params.citations && params.citations.length > 0
        ? params.citations
        : report.evidenceLedger
            .map((e) => e.citation)
            .filter((c): c is CitationAnchor => Boolean(c));
    const fallbackItemKeys = Array.from(
      new Set(
        report.evidenceLedger
          .filter((e) => e.origin === "zotero_pdf" && e.itemKey)
          .map((e) => e.itemKey!),
      ),
    );
    const fullMarkdown = exportDeepResearchToMarkdown(report);
    const slug = sanitizeFileSlug(report.title || report.topic);

    if (format === "markdown") {
      const res = await promptSaveFileCrossVersion(win, {
        title: "Export Deep Research Report (Markdown)",
        defaultFileName: `${slug}.md`,
        defaultExtension: "md",
        filterLabel: "Markdown (*.md)",
        filterPattern: "*.md",
        data: fullMarkdown,
      });
      return { ...res, format };
    }

    if (format === "docx") {
      const docxBytes = exportLiteratureReviewToDocx(fullMarkdown, {
        title: report.title,
        citations,
      });
      const res = await promptSaveFileCrossVersion(win, {
        title: "Export Deep Research Report (Word .docx)",
        defaultFileName: `${slug}.docx`,
        defaultExtension: "docx",
        filterLabel: "Word Document (*.docx)",
        filterPattern: "*.docx",
        data: docxBytes,
      });
      return { ...res, format };
    }

    if (format === "latex" || format === "obsidian") {
      const res = await buildAcademicCopyPayload({
        format,
        markdown: report.reportMarkdown,
        citations,
        fallbackItemKeys,
        libraryID: report.libraryID,
      });
      if (res.ok && res.text) {
        copyToClipboard(res.text);
      }
      return { ok: res.ok, format, message: res.message };
    }

    if (format === "bibtex") {
      const zoteroBib = await buildAcademicCopyPayload({
        format: "bibtex",
        markdown: report.reportMarkdown,
        citations,
        fallbackItemKeys,
        libraryID: report.libraryID,
      });
      const externalNew = report.discoveredExternalPapers.filter((p) => !p.alreadyInZotero);
      const extBib = externalNew.length > 0 ? formatExternalBibTeXEntries(externalNew) : "";
      const combined = [zoteroBib.ok ? zoteroBib.text : "", extBib]
        .filter((chunk) => chunk.trim().length > 0)
        .join("\n\n");
      if (!combined) {
        return {
          ok: false,
          format,
          message: "No cited papers found to export as BibTeX.",
        };
      }
      copyToClipboard(combined);
      const totalCount =
        (zoteroBib.ok ? fallbackItemKeys.length : 0) + externalNew.length;
      return {
        ok: true,
        format,
        message: `Copied ${Math.max(1, totalCount)} BibTeX entries to clipboard.`,
      };
    }

    // Zotero Note
    const noteRes = await libraryMutationManager.saveReplyAsZoteroNote({
      title: report.title,
      markdown: fullMarkdown,
      standalone: true,
      citations,
      tags: ["Prism", "Deep Research"],
      libraryID: report.libraryID,
    });
    return {
      ok: noteRes.ok,
      format,
      message: noteRes.message,
    };
  }
}

export const deepResearchManager = new DeepResearchManager();
