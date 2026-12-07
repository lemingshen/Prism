/**
 * Host Orchestrator for Epic 42 — Prerequisite Reading Path Builder
 * (`/reading-path`, `FR-42.1`, `FR-42.2`, `FR-42.3`).
 *
 * - Enforces Fail-Closed Local-Only Privacy Guardrails (`FR-42.2`) BEFORE any PDF extraction,
 *   OpenAlex lookup, or LLM call: protected papers execute strictly offline (zero outbound
 *   OpenAlex calls, local LLM only) using PDF References + local Zotero library holdings.
 * - Extracts Background / Preliminaries / Related Work + References from the target PDF,
 *   optionally enriches referenced works & OA PDF links via zero-key OpenAlex, cross-matches
 *   every prerequisite against the live Zotero library, and topologically orders the learning
 *   ladder (`Level 1: Core Foundations -> Level 2: Direct Precursors -> Level 3: Target Paper`).
 * - Supports 1-click `Open Prism Brief` (instant cached read or on-demand generation) and
 *   delegates atomic OA PDF import to `libraryMutationManager.proposeImportPapers`.
 */

import {
  computeTitleSimilarity,
  extractArxivId,
  normalizeGraphDoi,
  normalizeOpenAlexId,
  normalizeOpenAlexWork,
  tokenizeGraphText,
  type ExternalWorkRecord,
} from "../core/citationGraph";
import {
  parseResearchPersonaPref,
  resolveActivePersonaForContext,
  resolveTargetResponseLanguage,
} from "../core/persona";
import { isLocalEndpointUrl } from "../core/providers/catalog";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel } from "../core/providers/routing";
import {
  buildReadingPathMessages,
  exportReadingPathToMarkdown,
  extractBackgroundAndReferencesFromPages,
  formatAuthorsYearCompact,
  parseAndVerifyReadingPathResponse,
  reconcileReadingPathWithLocalLibrary,
  type ReadingPathLocalLibraryItem,
  type ReadingPathPageInput,
  type ReadingPathTargetPaperMeta,
} from "../core/readingPath";
import type {
  CitationAnchor,
  PrismPaperBrief,
  ProviderProfile,
  ReadingPathPayload,
  ReadingPathPrivacyBlocked,
  ReadingPathProgressPhase,
  TokenUsage,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { getPref } from "../utils/prefs";
import {
  PRISM_BRIEF_TAG,
  PRISM_CANVAS_STORE_TAG,
  PRISM_COLLECTION_MEMORY_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { detectReadingContext } from "./contextDetector";
import { logger } from "./logger";
import { paperBriefManager } from "./paperBriefManager";
import { extractPaperBundle, formatAuthorYear } from "./pdfTextIndex";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { usageLedgerManager } from "./usageLedgerManager";
import { formatZoteroError } from "./zoteroDbHelpers";

const POLITE_EMAIL = "prism-plugin@users.noreply.github.com";
const OPENALEX_MAILTO_PARAM = `mailto=${encodeURIComponent(POLITE_EMAIL)}`;
const OPENALEX_SELECT_FIELDS =
  "id,ids,doi,title,display_name,publication_year,cited_by_count,referenced_works,primary_location,best_oa_location,open_access,authorships";
const OPENALEX_TIMEOUT_MS = 8_000;
const OPENALEX_STEP_LOOKUP_TIMEOUT_MS = 4_500;

export interface ReadingPathRunResult {
  ok: boolean;
  payload?: ReadingPathPayload;
  markdownSummary?: string;
  citations?: CitationAnchor[];
  modelLabel?: string;
  usage?: TokenUsage;
  aborted?: boolean;
  error?: string;
  privacyBlocked?: ReadingPathPrivacyBlocked;
}

function getSafeField(item: Zotero.Item, field: string): string {
  try {
    return String(item.getField?.(field) ?? "").trim();
  } catch {
    return "";
  }
}

function extractVenueString(item: Zotero.Item): string | undefined {
  for (const f of [
    "proceedingsTitle",
    "conferenceName",
    "publicationTitle",
    "bookTitle",
    "repository",
  ]) {
    const val = getSafeField(item, f);
    if (val) return val.slice(0, 140);
  }
  return undefined;
}

function extractYearNumber(item: Zotero.Item): number | undefined {
  const raw = getSafeField(item, "year") || getSafeField(item, "date");
  const m = raw.match(/\b(18|19|20)\d{2}\b/);
  if (!m?.[0]) return undefined;
  const yr = Number.parseInt(m[0], 10);
  return Number.isFinite(yr) ? yr : undefined;
}

function extractAuthorsList(item: Zotero.Item): string[] {
  try {
    const creators = (item.getCreators?.() ?? []) as Array<{
      firstName?: string;
      lastName?: string;
      name?: string;
    }>;
    return creators
      .map((c) => {
        const full = [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
        return full || String(c.name ?? "").trim();
      })
      .filter(Boolean)
      .slice(0, 10);
  } catch {
    return [];
  }
}

function findPdfAttachmentKey(item: Zotero.Item): string | undefined {
  try {
    const attIds = item.getAttachments?.() ?? [];
    for (const id of attIds) {
      const att = Zotero.Items.get(id);
      if (!att || att.deleted) continue;
      if (att.isPDFAttachment?.() || att.attachmentContentType === "application/pdf") {
        return att.key;
      }
    }
  } catch {
    // Non-fatal
  }
  return undefined;
}

function isInternalPrismItem(item: Zotero.Item): boolean {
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

function getItemCollectionKeysAndNames(item: Zotero.Item): {
  keys: string[];
  nameByKey: Record<string, string>;
} {
  const keys: string[] = [];
  const nameByKey: Record<string, string> = {};
  try {
    const colIds = item.getCollections?.() ?? [];
    for (const id of colIds) {
      const col = Zotero.Collections.get(id);
      if (col && typeof col === "object" && col.key) {
        keys.push(col.key);
        nameByKey[col.key] = col.name || col.key;
      }
    }
  } catch {
    // Non-fatal
  }
  return { keys, nameByKey };
}

function formatBriefFields(brief: PrismPaperBrief | null): {
  hasBrief: boolean;
  briefOneLiner?: string;
  briefCoreQuestion?: string;
  briefKeyMethod?: string;
  briefMainFindings?: string[];
} {
  if (!brief) return { hasBrief: false };
  const oneLiner = [brief.problem, brief.method]
    .filter(Boolean)
    .join(" — ")
    .slice(0, 260);
  return {
    hasBrief: true,
    briefOneLiner: oneLiner || brief.keyResults[0]?.slice(0, 260) || undefined,
    briefCoreQuestion: brief.problem || undefined,
    briefKeyMethod: brief.method || undefined,
    briefMainFindings:
      Array.isArray(brief.keyResults) && brief.keyResults.length > 0
        ? brief.keyResults.slice(0, 4)
        : undefined,
  };
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<unknown | null> {
  if (outerSignal?.aborted) return null;
  const localCtrl = new AbortController();
  const timer = setTimeout(() => {
    try {
      localCtrl.abort();
    } catch {
      // Ignore
    }
  }, timeoutMs);

  const onOuterAbort = () => {
    try {
      localCtrl.abort();
    } catch {
      // Ignore
    }
  };
  outerSignal?.addEventListener("abort", onOuterAbort, { once: true });

  try {
    const resp = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      signal: localCtrl.signal,
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    outerSignal?.removeEventListener("abort", onOuterAbort);
  }
}

class ReadingPathManager {
  private readonly activeControllers = new Map<string, AbortController>();

  public cancelRun(requestId: string): void {
    const ctrl = this.activeControllers.get(requestId);
    if (!ctrl) return;
    try {
      ctrl.abort();
    } catch {
      // Ignore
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

  private resolveProfile(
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
    return { profile, apiKey };
  }

  private resolveTargetItem(
    win: Window,
    itemKey?: string,
    libraryID?: number,
  ): Zotero.Item | null {
    if (typeof Zotero === "undefined") return null;

    const tryKey = (k: string, prefLib?: number): Zotero.Item | null => {
      if (!k) return null;
      const libs: number[] = [];
      if (typeof prefLib === "number") libs.push(prefLib);
      const userLib = Zotero.Libraries.userLibraryID;
      if (!libs.includes(userLib)) libs.push(userLib);
      try {
        for (const g of Zotero.Groups?.getAll?.() ?? []) {
          if (!libs.includes(g.libraryID)) libs.push(g.libraryID);
        }
      } catch {
        // Ignore
      }
      for (const lid of libs) {
        try {
          const raw = Zotero.Items.getByLibraryAndKey(lid, k);
          if (!raw || raw.deleted) continue;
          if (raw.isRegularItem?.()) return raw;
          if (raw.parentItem && !raw.parentItem.deleted && raw.parentItem.isRegularItem?.()) {
            return raw.parentItem;
          }
          return raw;
        } catch {
          // Continue
        }
      }
      return null;
    };

    if (itemKey) {
      const found = tryKey(itemKey, libraryID);
      if (found) return found;
    }

    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    if (ctx.itemKey) {
      const found = tryKey(ctx.itemKey, libraryID ?? ctx.libraryID);
      if (found) return found;
    }

    try {
      const zp = (win as Window & { ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] } })
        .ZoteroPane;
      const sel = zp?.getSelectedItems?.() ?? [];
      for (const raw of sel) {
        const reg = raw.isRegularItem?.() ? raw : raw.parentItem;
        if (reg && !reg.deleted && reg.isRegularItem?.()) return reg;
      }
    } catch {
      // Ignore
    }
    return null;
  }

  /**
   * Builds a fast local Zotero library snapshot for exact DOI/arXiv/title matching (`FR-42.1`).
   */
  private async collectLocalLibrarySnapshot(
    primaryLibraryID: number,
  ): Promise<ReadingPathLocalLibraryItem[]> {
    if (typeof Zotero === "undefined") return [];
    const results: ReadingPathLocalLibraryItem[] = [];
    const libs = new Set<number>([primaryLibraryID, Zotero.Libraries.userLibraryID]);

    for (const lid of libs) {
      let items: Zotero.Item[];
      try {
        items = await Zotero.Items.getAll(lid, true, false);
      } catch {
        try {
          items = await Zotero.Items.getAll(lid);
        } catch {
          items = [];
        }
      }
      for (const item of items) {
        if (!item || item.deleted) continue;
        if (!item.isRegularItem?.()) continue;
        if (isInternalPrismItem(item)) continue;
        const title = getSafeField(item, "title");
        if (!title) continue;
        const doi = normalizeGraphDoi(getSafeField(item, "DOI"));
        const url = getSafeField(item, "url") || undefined;
        const extra = getSafeField(item, "extra");
        const arxivId =
          extractArxivId(doi) ?? extractArxivId(url) ?? extractArxivId(extra);
        const attachmentKey = findPdfAttachmentKey(item);
        const cachedBrief = paperBriefManager.readCachedBriefSync(item);
        const briefFields = formatBriefFields(cachedBrief);
        const tags: string[] = [];
        try {
          for (const t of item.getTags?.() ?? []) {
            if (t?.tag && !t.tag.startsWith("_ai_")) tags.push(t.tag);
          }
        } catch {
          // Non-fatal
        }

        results.push({
          itemKey: item.key,
          libraryID: item.libraryID,
          title,
          authors: extractAuthorsList(item),
          year: extractYearNumber(item),
          venue: extractVenueString(item),
          doi,
          arxivId,
          url,
          tags,
          abstractText: getSafeField(item, "abstractNote").slice(0, 600) || undefined,
          attachmentKey,
          hasPdf: Boolean(attachmentKey),
          ...briefFields,
        });
      }
    }

    return results;
  }

  /**
   * Resolves the target paper's OpenAlex work and fetches up to 35 of its highest-impact
   * referenced works (strictly skipped when `privacyProtected` is true per `FR-42.2`).
   */
  private async fetchOpenAlexReferencedWorks(
    target: ReadingPathTargetPaperMeta,
    signal?: AbortSignal,
  ): Promise<{ works: ExternalWorkRecord[]; reachable: boolean }> {
    let rawWork: Record<string, unknown> | null = null;
    let reachable = false;

    const tryFetchWork = async (url: string): Promise<Record<string, unknown> | null> => {
      const json = await fetchJsonWithTimeout(url, OPENALEX_TIMEOUT_MS, signal);
      if (!json || typeof json !== "object") return null;
      reachable = true;
      const obj = json as Record<string, unknown>;
      if (Array.isArray(obj.results)) {
        for (const r of obj.results) {
          if (!r || typeof r !== "object") continue;
          const rec = r as { display_name?: string; title?: string; publication_year?: number };
          const title = String(rec.display_name || rec.title || "");
          if (
            title &&
            computeTitleSimilarity(title, target.title) >= 0.72 &&
            (!target.year ||
              typeof rec.publication_year !== "number" ||
              Math.abs(target.year - rec.publication_year) <= 2)
          ) {
            return r as Record<string, unknown>;
          }
        }
        return null;
      }
      if (typeof obj.id === "string") return obj;
      return null;
    };

    const normDoi = normalizeGraphDoi(target.doi);
    if (normDoi) {
      rawWork = await tryFetchWork(
        `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(normDoi)}?select=${OPENALEX_SELECT_FIELDS}&${OPENALEX_MAILTO_PARAM}`,
      );
    }

    if (!rawWork && target.arxivId) {
      rawWork = await tryFetchWork(
        `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(`10.48550/arXiv.${target.arxivId}`)}?select=${OPENALEX_SELECT_FIELDS}&${OPENALEX_MAILTO_PARAM}`,
      );
    }

    if (!rawWork && target.title.length >= 8) {
      const q = encodeURIComponent(target.title.slice(0, 180));
      rawWork = await tryFetchWork(
        `https://api.openalex.org/works?search=${q}&per-page=5&select=${OPENALEX_SELECT_FIELDS}&${OPENALEX_MAILTO_PARAM}`,
      );
    }

    if (!rawWork) {
      return { works: [], reachable };
    }

    const refUrls = Array.isArray(rawWork.referenced_works)
      ? (rawWork.referenced_works as unknown[])
          .map((id) => normalizeOpenAlexId(String(id ?? "")))
          .filter((id): id is string => Boolean(id))
      : [];

    if (refUrls.length === 0) {
      return { works: [], reachable: true };
    }

    // Batch fetch up to 45 referenced works in a single OpenAlex call, sorted by citation impact
    const batchIds = refUrls.slice(0, 45).join("|");
    const batchJson = await fetchJsonWithTimeout(
      `https://api.openalex.org/works?filter=openalex:${encodeURIComponent(batchIds)}&per-page=50&sort=cited_by_count:desc&select=${OPENALEX_SELECT_FIELDS}&${OPENALEX_MAILTO_PARAM}`,
      OPENALEX_TIMEOUT_MS,
      signal,
    );

    const works: ExternalWorkRecord[] = [];
    if (batchJson && typeof batchJson === "object" && Array.isArray((batchJson as { results?: unknown }).results)) {
      for (const item of (batchJson as { results: unknown[] }).results) {
        const normalized = normalizeOpenAlexWork(item);
        if (normalized && normalized.title) {
          works.push(normalized);
        }
      }
    }

    return { works, reachable: true };
  }

  /**
   * Enriches missing prerequisite steps lacking OA PDF URLs via bounded OpenAlex lookups
   * (strictly skipped when `offlineMode` or `privacyProtected`).
   */
  private async enrichMissingStepsOpenAccess(
    payload: ReadingPathPayload,
    localLibraryItems: readonly ReadingPathLocalLibraryItem[],
    signal?: AbortSignal,
  ): Promise<void> {
    if (payload.offlineMode || payload.privacyProtected) return;
    const candidates = payload.steps
      .filter((s) => !s.isTargetPaper && s.ownership === "missing" && !s.openAccessPdfUrl)
      .slice(0, 4);
    if (candidates.length === 0) return;

    await Promise.all(
      candidates.map(async (step) => {
        if (signal?.aborted) return;
        let json: unknown = null;
        if (step.doi) {
          json = await fetchJsonWithTimeout(
            `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(step.doi)}?select=${OPENALEX_SELECT_FIELDS}&${OPENALEX_MAILTO_PARAM}`,
            OPENALEX_STEP_LOOKUP_TIMEOUT_MS,
            signal,
          );
        }
        let work: ExternalWorkRecord | null = json ? normalizeOpenAlexWork(json) : null;
        if (!work && step.paperTitle.length >= 10) {
          const searchJson = await fetchJsonWithTimeout(
            `https://api.openalex.org/works?search=${encodeURIComponent(step.paperTitle.slice(0, 160))}&per-page=3&select=${OPENALEX_SELECT_FIELDS}&${OPENALEX_MAILTO_PARAM}`,
            OPENALEX_STEP_LOOKUP_TIMEOUT_MS,
            signal,
          );
          if (
            searchJson &&
            typeof searchJson === "object" &&
            Array.isArray((searchJson as { results?: unknown[] }).results)
          ) {
            for (const raw of (searchJson as { results: unknown[] }).results) {
              const candWork = normalizeOpenAlexWork(raw);
              if (
                candWork &&
                computeTitleSimilarity(candWork.title, step.paperTitle) >= 0.78 &&
                (!step.year || !candWork.year || Math.abs(step.year - candWork.year) <= 2)
              ) {
                work = candWork;
                break;
              }
            }
          }
        }
        if (!work) return;
        if (!step.doi && work.doi) step.doi = normalizeGraphDoi(work.doi);
        if (!step.arxivId && work.arxivId) step.arxivId = extractArxivId(work.arxivId);
        if (!step.venue && work.venue) step.venue = work.venue;
        if (!step.year && work.year) step.year = work.year;
        if ((!step.authors || step.authors.length === 0) && work.authors.length > 0) {
          step.authors = work.authors.slice(0, 8);
        }
        step.authorsYear =
          formatAuthorsYearCompact(step.authors, step.year) ?? step.authorsYear;
        if (!step.url && work.url) step.url = work.url;
        if (typeof work.citationCount === "number" && typeof step.citationCount !== "number") {
          step.citationCount = work.citationCount;
        }
        if (work.openAccessPdfUrl) {
          step.openAccessPdfUrl = work.openAccessPdfUrl;
        } else if (step.arxivId) {
          step.openAccessPdfUrl = `https://arxiv.org/pdf/${step.arxivId}.pdf`;
        }
      }),
    );

    // Re-match enriched canonical DOIs/arXiv IDs/titles against the user's Zotero library
    reconcileReadingPathWithLocalLibrary(payload, localLibraryItems);
  }

  /**
   * Picks the top relevant local Zotero library holdings to show inside the prompt so the LLM
   * prefers real foundational papers the user already owns.
   */
  private selectRelevantLocalLibraryForPrompt(
    target: ReadingPathTargetPaperMeta,
    allLocal: readonly ReadingPathLocalLibraryItem[],
    pdfRefs: readonly { title?: string; doi?: string; arxivId?: string }[],
    externalRefs: readonly ExternalWorkRecord[],
  ): ReadingPathLocalLibraryItem[] {
    const refDois = new Set<string>();
    const refArxivs = new Set<string>();
    const refTitles: string[] = [];
    for (const r of pdfRefs) {
      if (r.doi) refDois.add(normalizeGraphDoi(r.doi) ?? "");
      if (r.arxivId) refArxivs.add(r.arxivId);
      if (r.title) refTitles.push(r.title);
    }
    for (const w of externalRefs) {
      if (w.doi) refDois.add(normalizeGraphDoi(w.doi) ?? "");
      if (w.arxivId) refArxivs.add(w.arxivId);
      if (w.title) refTitles.push(w.title);
    }

    const targetTokens = new Set(
      tokenizeGraphText(`${target.title} ${target.abstractText ?? ""}`, true),
    );

    const scored: Array<{ item: ReadingPathLocalLibraryItem; score: number }> = [];
    for (const item of allLocal) {
      if (item.itemKey === target.itemKey) continue;
      let score = 0;
      if (item.doi && refDois.has(item.doi)) score += 100;
      if (item.arxivId && refArxivs.has(item.arxivId)) score += 100;
      if (score === 0 && refTitles.length > 0) {
        for (const rt of refTitles) {
          if (computeTitleSimilarity(item.title, rt) >= 0.78) {
            score += 85;
            break;
          }
        }
      }
      if (score === 0 && targetTokens.size > 0) {
        const itemTokens = tokenizeGraphText(item.title, true);
        let hits = 0;
        for (const tok of itemTokens) {
          if (targetTokens.has(tok)) hits += 1;
        }
        if (hits >= 2) {
          score += hits * 6 + (item.year && target.year && item.year < target.year ? 4 : 0);
        }
      }
      if (score > 0) {
        scored.push({ item, score });
      }
    }

    scored.sort((a, b) => b.score - a.score || (a.item.year ?? 9999) - (b.item.year ?? 9999));
    return scored.slice(0, 28).map((s) => s.item);
  }

  /**
   * Executes `/reading-path` for a single target paper (`FR-42.1`, `FR-42.2`, `FR-42.3`).
   */
  public async runReadingPath(params: {
    win: Window;
    requestId: string;
    itemKey?: string;
    libraryID?: number;
    focusHint?: string;
    overrideProviderId?: string;
    overrideModel?: string;
    runtime: ProviderRuntime;
    onProgress?: (phase: ReadingPathProgressPhase, detail?: string) => void;
  }): Promise<ReadingPathRunResult> {
    const { win, requestId, runtime, onProgress } = params;
    const ctrl = new AbortController();
    this.activeControllers.set(requestId, ctrl);

    try {
      onProgress?.("resolving");
      const resolvedAuth = this.resolveProfile(params.overrideProviderId, params.overrideModel);
      if (!resolvedAuth) {
        return {
          ok: false,
          error:
            "No AI provider configured. Open Prism Settings to configure an AI model or local provider.",
        };
      }
      const { profile, apiKey } = resolvedAuth;

      const item = this.resolveTargetItem(win, params.itemKey, params.libraryID);
      if (!item) {
        return {
          ok: false,
          error:
            "Open a paper in Zotero Reader or select/mention a paper to build a Prerequisite Reading Path (/reading-path).",
        };
      }

      const paperTitle = getSafeField(item, "title") || "Untitled Paper";
      const isLocalProvider = isLocalEndpointUrl(profile.baseUrl);

      // ── FR-42.2: Fail-Closed Privacy Guardrail check BEFORE PDF extraction, OpenAlex, or LLM ──
      // Probe with a synthetic cloud endpoint even when using a local provider so we strictly detect
      // protected papers and enforce ZERO outbound OpenAlex calls (`offlineMode = true`).
      const cloudProbeProfile: ProviderProfile = isLocalProvider
        ? { ...profile, baseUrl: "https://api.openai.com/v1" }
        : profile;
      const priv = await evaluatePrivacyForZoteroTargets({
        profile: cloudProbeProfile,
        items: [item],
        itemKeys: [item.key],
        libraryID: item.libraryID,
      });

      const privacyProtected = !priv.decision.allowed;

      if (privacyProtected && !isLocalProvider) {
        const summaries = providerStore.listSummaries();
        const localProviders = summaries
          .filter((s) => !s.capabilities.isEmbeddingModel && isLocalEndpointUrl(s.baseUrl))
          .map((s) => ({ id: s.id, name: s.name, model: s.model }));
        const matchedLabels: string[] = [];
        for (const m of priv.decision.matches) {
          for (const t of m.matchedTags) matchedLabels.push(`#${t}`);
          for (const c of m.matchedCollectionNames ?? m.matchedCollectionKeys) {
            matchedLabels.push(`[${c}]`);
          }
        }
        return {
          ok: false,
          error:
            "Blocked by Local-Only Privacy Guardrail. Switch to a local model (e.g., Ollama / LM Studio) to build the Prerequisite Reading Path strictly offline (zero OpenAlex calls).",
          privacyBlocked: {
            paperTitle,
            matchedLabels: Array.from(new Set(matchedLabels)),
            localProviders: localProviders.length > 0 ? localProviders : priv.localProviders,
          },
        };
      }

      // ── Phase 2: Extract PDF Background/References + Local Zotero Library Snapshot ──
      onProgress?.("extracting", paperTitle.slice(0, 64));
      let pages: ReadingPathPageInput[] = [];
      let resolvedTitle = paperTitle;
      let authorsYear = formatAuthorYear(item) ?? "";
      const pdfAttachmentKey = findPdfAttachmentKey(item);
      let attachmentKey: string | undefined = pdfAttachmentKey;

      const targetAuthors = extractAuthorsList(item);
      const targetYear = extractYearNumber(item);
      const targetVenue = extractVenueString(item);
      const targetDoi = normalizeGraphDoi(getSafeField(item, "DOI"));
      const targetUrl = getSafeField(item, "url") || undefined;
      const targetExtra = getSafeField(item, "extra");
      const targetArxivId =
        extractArxivId(targetDoi) ?? extractArxivId(targetUrl) ?? extractArxivId(targetExtra);
      const targetAbstract = getSafeField(item, "abstractNote") || undefined;

      try {
        const bundle = await extractPaperBundle(win, item, null, undefined, {
          maxPages: 60,
          signal: ctrl.signal,
        });
        pages = bundle.pages.map((p) => ({ pageNumber: p.pageNumber, text: p.text }));
        if (bundle.paperTitle) resolvedTitle = bundle.paperTitle;
        if (bundle.authorYear) authorsYear = bundle.authorYear;
        if (bundle.attachmentKey && !attachmentKey) attachmentKey = bundle.attachmentKey;
      } catch (extractErr) {
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        logger.debug(`ReadingPath PDF extraction fallback: ${formatZoteroError(extractErr)}`);
      }

      const targetMeta: ReadingPathTargetPaperMeta = {
        itemKey: item.key,
        attachmentKey,
        libraryID: item.libraryID,
        title: resolvedTitle,
        authors: targetAuthors,
        authorsYear: authorsYear || undefined,
        year: targetYear,
        venue: targetVenue,
        doi: targetDoi,
        arxivId: targetArxivId,
        abstractText: targetAbstract,
      };

      const extracted = extractBackgroundAndReferencesFromPages(pages);
      const localLibraryItems = await this.collectLocalLibrarySnapshot(item.libraryID);

      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      // ── Phase 3: Optional OpenAlex Referenced-Works Enrichment (SKIPPED when privacyProtected) ──
      let offlineMode = privacyProtected;
      let externalReferences: ExternalWorkRecord[] = [];
      if (!privacyProtected) {
        onProgress?.("enriching", `${localLibraryItems.length} library items`);
        try {
          const oaRes = await this.fetchOpenAlexReferencedWorks(targetMeta, ctrl.signal);
          externalReferences = oaRes.works;
          if (!oaRes.reachable && externalReferences.length === 0) {
            offlineMode = true;
          }
        } catch (oaErr) {
          if (ctrl.signal.aborted) return { ok: false, aborted: true };
          logger.debug(`ReadingPath OpenAlex fallback: ${formatZoteroError(oaErr)}`);
          offlineMode = true;
        }
      } else {
        onProgress?.("enriching", "Local-only offline mode");
      }

      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      // ── Phase 4: Build Ordered Learning Ladder via LLM + Topological Verification ──
      onProgress?.("building", profile.model);

      // Resolve active Research Persona & Per-Collection Instructions
      let personaText = "";
      let responseLanguage: string | undefined;
      try {
        const personaConfig = parseResearchPersonaPref(getPref("researchPersona", ""));
        const { keys: colKeys, nameByKey } = getItemCollectionKeysAndNames(item);
        const activePersona = resolveActivePersonaForContext(personaConfig, colKeys, nameByKey);
        const lang = resolveTargetResponseLanguage(personaConfig);
        if (!lang.isAuto && lang.promptLanguageName) {
          responseLanguage = lang.promptLanguageName;
        }
        if (activePersona.hasActiveInstructions) {
          const chunks: string[] = [];
          if (activePersona.globalText) chunks.push(activePersona.globalText);
          for (const mc of activePersona.matchedCollections) {
            chunks.push(`[Collection: ${mc.name}] ${mc.instructions}`);
          }
          personaText = chunks.join("\n\n").trim();
        }
      } catch {
        // Non-fatal
      }

      const promptLocalMatches = this.selectRelevantLocalLibraryForPrompt(
        targetMeta,
        localLibraryItems,
        extracted.references,
        externalReferences,
      );

      const messages = buildReadingPathMessages({
        target: targetMeta,
        extracted,
        externalReferences,
        localLibraryMatches: promptLocalMatches,
        focusHint: params.focusHint,
        personaContext: personaText || undefined,
        responseLanguage,
        offlineMode,
      });

      const llmRes = await streamChatCompletion({
        profile,
        apiKey,
        messages,
        reasoningEffort: "low",
        enableNativeTools: false,
        enablePromptCaching: true,
        maxTransientRetries: 2,
        signal: ctrl.signal,
        runtime,
        callbacks: {},
      });

      if (llmRes.aborted || ctrl.signal.aborted) return { ok: false, aborted: true };

      if (llmRes.usage) {
        try {
          void usageLedgerManager.recordUsage({
            profile,
            usage: llmRes.usage,
            kind: "chat",
          });
        } catch {
          // Non-fatal
        }
      }

      const payload = parseAndVerifyReadingPathResponse(llmRes.text, {
        id: `reading-path-${createUuid()}`,
        target: targetMeta,
        pages,
        extracted,
        localLibraryItems,
        externalReferences,
        focusHint: params.focusHint,
        offlineMode,
        privacyProtected,
      });

      // Opportunistically enrich missing steps' OA PDF URLs & re-match against local Zotero library
      if (!payload.offlineMode && !payload.privacyProtected) {
        try {
          await this.enrichMissingStepsOpenAccess(payload, localLibraryItems, ctrl.signal);
        } catch {
          // Non-fatal
        }
      }

      // Build clickable target-paper citation anchors for verified `[p. N]` jump chips
      const citations: CitationAnchor[] = [];
      let citIdx = 1;
      for (const step of payload.steps) {
        if (step.isTargetPaper || !step.citedOnPage) continue;
        citations.push({
          id: `rp-cit-${citIdx++}`,
          itemKey: targetMeta.itemKey,
          attachmentKey: targetMeta.attachmentKey,
          libraryID: targetMeta.libraryID,
          paperTitle: targetMeta.title,
          authorYear: targetMeta.authorsYear ?? "",
          pageNumber: step.citedOnPage,
          pageIndex: Math.max(0, step.citedOnPage - 1),
          quoteSnippet: step.citedQuote || step.paperTitle,
        });
      }

      return {
        ok: true,
        payload,
        markdownSummary: exportReadingPathToMarkdown(payload),
        citations,
        modelLabel: `${profile.name} · ${profile.model}`,
        usage: llmRes.usage,
      };
    } catch (err) {
      if (ctrl.signal.aborted) return { ok: false, aborted: true };
      logger.error(err, "ReadingPath failed");
      return { ok: false, error: formatZoteroError(err) };
    } finally {
      this.activeControllers.delete(requestId);
    }
  }

  /**
   * Returns a cached Prism Brief immediately or generates one on demand for an `in_library` step.
   */
  public async getOrGenerateBriefForStep(params: {
    win: Window;
    itemKey: string;
    libraryID?: number;
    runtime: ProviderRuntime;
  }): Promise<{
    ok: boolean;
    briefOneLiner?: string;
    briefCoreQuestion?: string;
    briefKeyMethod?: string;
    briefMainFindings?: string[];
    error?: string;
  }> {
    const item = this.resolveTargetItem(params.win, params.itemKey, params.libraryID);
    if (!item) {
      return { ok: false, error: "Could not find this paper in your Zotero library." };
    }

    const cached = paperBriefManager.readCachedBriefSync(item);
    if (cached) {
      const f = formatBriefFields(cached);
      return {
        ok: true,
        briefOneLiner: f.briefOneLiner,
        briefCoreQuestion: f.briefCoreQuestion,
        briefKeyMethod: f.briefKeyMethod,
        briefMainFindings: f.briefMainFindings,
      };
    }

    const res = await paperBriefManager.generateBrief(params.win, item, {
      runtime: params.runtime,
    });
    if (!res.ok || !res.brief) {
      return {
        ok: false,
        error: res.privacyBlocked
          ? "Blocked by Local-Only Privacy Guardrail. Configure a local model in Prism Settings to generate briefs for protected papers."
          : res.error || "Could not generate Prism Brief.",
      };
    }
    const f = formatBriefFields(res.brief);
    return {
      ok: true,
      briefOneLiner: f.briefOneLiner,
      briefCoreQuestion: f.briefCoreQuestion,
      briefKeyMethod: f.briefKeyMethod,
      briefMainFindings: f.briefMainFindings,
    };
  }
}

export const readingPathManager = new ReadingPathManager();
