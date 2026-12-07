/**
 * Host runtime for Epic 29 — "Weekly Field Pulse" Personalized New-Paper Radar
 * (`FR-29.1`, `FR-29.2`, `FR-29.3`).
 *
 * - Builds strictly privacy-excluded Local Research Fingerprints from 1–5 watched Zotero
 *   collections (fail-closed when Privacy Guardrails are active; unpublished drafts lacking
 *   public scholarly identifiers never leave the machine).
 * - Queries zero-API-key academic sources (OpenAlex forward citations + search, arXiv,
 *   Semantic Scholar, PubMed) for papers published in the last 7 / 14 / 30 days.
 * - Deduplicates against the full Zotero library, re-ranks locally using Rocchio-adapted
 *   Tier 1 semantic centroids (or BM25 lexical + multi-signal taste scoring), optionally
 *   generates 1-line `fast` LLM relevance summaries, and persists cache & feedback strictly
 *   locally in `<ZoteroProfile>/prism-cache/field-pulse.v1.json` (never synced).
 * - Routes `Import to Zotero` directly into `libraryMutationManager.proposeImportPapers()`
 *   with automatic OA PDF resolution and target collection auto-filing.
 * - Runs an opt-in weekly background check (strictly OFF by default until enabled by user).
 */

import {
  isSafeHttpUrl,
  parseArXivAtomXml,
  parsePubMedSummaryResponse,
} from "../core/externalDiscovery";
import {
  ALL_FIELD_PULSE_SOURCES,
  buildCollectionFingerprints,
  buildFastLlmWhyItMattersPrompt,
  buildFeedbackEntryFromDigestItem,
  buildLibraryDeduplicationIndex,
  createEmptyFieldPulseCache,
  extractKeyTermsFromText,
  hasPublicPaperIdentifier,
  isCandidateDismissed,
  isCandidateInLibrary,
  isWeeklyAutoCheckDue,
  isWithinLookbackWindow,
  MAX_BOOKMARKS,
  MAX_FEEDBACK_HISTORY,
  mergeRawCandidates,
  normalizeFieldPulseArxivId,
  normalizeFieldPulseDoi,
  normalizeFieldPulsePmid,
  parseFastLlmWhyItMattersResponse,
  parseFieldPulsePref,
  rankFieldPulseCandidates,
  rerankDigestOffline,
  sanitizeFieldPulseCache,
  sanitizeFieldPulseConfig,
  summarizeTasteMemory,
  type FieldPulseLibraryPaperInput,
  type InternalCollectionProfile,
  type RawFieldPulseCandidate,
} from "../core/fieldPulse";
import { buildCollectionPaths } from "../core/libraryMutations";
import { parseResearchPersonaPref, resolveTargetResponseLanguage } from "../core/persona";
import { expandProtectedCollectionKeys, isPrivacyGuardActive } from "../core/privacyGuard";
import { streamChatCompletion, type ProviderRuntime } from "../core/providers/client";
import { materializeProfileWithModel, resolveProviderForTask } from "../core/providers/routing";
import { redactSecrets } from "../core/redact";
import type {
  ApprovalProposal,
  FieldPulseCacheFile,
  FieldPulseCitedLibraryRef,
  FieldPulseCollectionOption,
  FieldPulseConfig,
  FieldPulseDigestItem,
  FieldPulseDigestRun,
  FieldPulseDismissReason,
  FieldPulseInitContext,
  FieldPulseScanProgress,
  FieldPulseSeedWork,
  FieldPulseSourceId,
  FieldPulseSourceRunStatus,
  FieldPulseStatusSummary,
  FieldPulseTasteMemorySummary,
} from "../core/types";
import { createUuid } from "../core/uiHelpers";
import { getPref, setPref } from "../utils/prefs";
import {
  PRISM_BRIEF_TAG,
  PRISM_CANVAS_STORE_TAG,
  PRISM_COLLECTION_MEMORY_TAG,
  PRISM_CHAT_MEDIA_TAG,
  PRISM_CHAT_STORE_TAG,
  PRISM_WORKSPACE_TAG,
} from "./chatStore";
import { credentialStore } from "./credentialStore";
import { libraryMutationManager } from "./libraryMutationManager";
import { logger } from "./logger";
import {
  getPrivacyGuardConfig,
  inspectZoteroItemSnapshot,
  listLibraryCollectionsWithHierarchyStrict,
} from "./privacyGuardHost";
import { providerStore } from "./providerStore";
import { semanticIndexManager } from "./semanticIndexManager";
import { usageLedgerManager } from "./usageLedgerManager";
import { getLocalProfileDir } from "./zoteroDbHelpers";

const CACHE_FILENAME = "field-pulse.v1.json";
const FIELD_PULSE_PREF_KEY = "fieldPulseConfig";
const OPENALEX_MAILTO = "mailto=prism-plugin@users.noreply.github.com";
const OPENALEX_WORK_SELECT =
  "id,doi,title,display_name,publication_date,publication_year,cited_by_count,primary_location,open_access,authorships,abstract_inverted_index,referenced_works";
const STARTUP_CHECK_DELAY_MS = 45_000;
const PERIODIC_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6h cadence check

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

function isInternalPrismItem(item: Zotero.Item): boolean {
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

function formatIsoDateDaysAgo(days: number, nowMs = Date.now()): string {
  const d = new Date(nowMs - days * 86_400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatPubMedDateDaysAgo(days: number, nowMs = Date.now()): string {
  return formatIsoDateDaysAgo(days, nowMs).replace(/-/g, "/");
}

function parsePubMedPubDateToIso(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const months: Record<string, string> = {
    jan: "01",
    feb: "02",
    mar: "03",
    apr: "04",
    may: "05",
    jun: "06",
    jul: "07",
    aug: "08",
    sep: "09",
    oct: "10",
    nov: "11",
    dec: "12",
  };
  const m = trimmed.match(/^(\d{4})\s+([A-Za-z]{3})(?:\s+(\d{1,2}))?/);
  if (m) {
    const mon = months[m[2]!.toLowerCase()];
    if (mon) {
      const day = m[3] ? m[3].padStart(2, "0") : "01";
      return `${m[1]}-${mon}-${day}`;
    }
  }
  return undefined;
}

function reconstructOpenAlexAbstract(invertedIndex: unknown): string | undefined {
  if (!invertedIndex || typeof invertedIndex !== "object") return undefined;
  const entries = Object.entries(invertedIndex as Record<string, unknown>);
  if (entries.length === 0) return undefined;
  const words: string[] = [];
  for (const [word, positions] of entries) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (typeof pos === "number" && pos >= 0 && pos < 600) {
        words[pos] = word;
      }
    }
  }
  const text = words.filter(Boolean).join(" ").trim();
  return text ? text.slice(0, 1200) : undefined;
}

function normalizeOpenAlexShortId(rawId: string | undefined): string | undefined {
  if (!rawId) return undefined;
  const m = rawId.trim().match(/(W\d+)/i);
  return m?.[1]?.toUpperCase();
}

async function pulseHttpGet(
  url: string,
  options?: { headers?: Record<string, string>; timeoutMs?: number; signal?: AbortSignal },
): Promise<{ ok: boolean; status: number; text: string }> {
  if (options?.signal?.aborted) {
    return { ok: false, status: 0, text: "" };
  }
  const headers: Record<string, string> = {
    "User-Agent":
      "ZoteroPrism/1.8 (https://github.com/lemingshen/Prism; mailto:prism-plugin@users.noreply.github.com)",
    ...(options?.headers ?? {}),
  };
  const timeoutMs = options?.timeoutMs ?? 12_000;

  const zoteroHttp =
    typeof Zotero !== "undefined"
      ? (
          Zotero as unknown as {
            HTTP?: {
              request?: (
                m: string,
                u: string,
                opts: Record<string, unknown>,
              ) => Promise<{ status: number; responseText?: string }>;
            };
          }
        ).HTTP
      : undefined;

  if (zoteroHttp && typeof zoteroHttp.request === "function") {
    let cancelFn: (() => void) | null = null;
    const onAbort = () => {
      try {
        cancelFn?.();
      } catch {
        // Ignore
      }
    };
    if (options?.signal) {
      options.signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const res = await zoteroHttp.request("GET", url, {
        headers,
        timeout: timeoutMs,
        noCache: true,
        successCodes: false,
        cancellerReceiver: (fn: () => void) => {
          cancelFn = fn;
        },
      });
      const status = Number(res?.status ?? 0);
      return {
        ok: status >= 200 && status < 300,
        status,
        text: typeof res?.responseText === "string" ? res.responseText : "",
      };
    } catch {
      return { ok: false, status: 0, text: "" };
    } finally {
      options?.signal?.removeEventListener("abort", onAbort);
    }
  }

  try {
    const resp = await fetch(url, { method: "GET", headers, signal: options?.signal });
    return { ok: resp.ok, status: resp.status, text: await resp.text() };
  } catch {
    return { ok: false, status: 0, text: "" };
  }
}

function getProviderRuntime(): ProviderRuntime {
  const zoteroHttp =
    typeof Zotero !== "undefined"
      ? (
          Zotero as unknown as {
            HTTP?: {
              request?: (
                m: string,
                u: string,
                opts: Record<string, unknown>,
              ) => Promise<{ status: number; responseText?: string }>;
            };
          }
        ).HTTP
      : undefined;

  if (!zoteroHttp || typeof zoteroHttp.request !== "function") {
    return { fetch };
  }
  const reqFn = zoteroHttp.request.bind(zoteroHttp);
  return {
    fetch: async (url: string, init?: RequestInit): Promise<Response> => {
      const headers: Record<string, string> = {};
      if (init?.headers) {
        for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
          headers[k] = String(v);
        }
      }
      const res = await reqFn((init?.method ?? "POST").toUpperCase(), url, {
        headers,
        body: typeof init?.body === "string" ? init.body : undefined,
        timeout: 45_000,
        noCache: true,
        successCodes: false,
      });
      const status = Number(res?.status ?? 0);
      const text = typeof res?.responseText === "string" ? res.responseText : "";
      return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => text,
        json: async () => JSON.parse(text) as unknown,
      } as unknown as Response;
    },
  };
}

function parseOpenAlexWorkToCandidate(
  work: Record<string, unknown>,
  seedByOpenAlexId?: Map<string, FieldPulseSeedWork>,
): RawFieldPulseCandidate | null {
  const title = String(work.display_name ?? work.title ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!title) return null;

  const doi = normalizeFieldPulseDoi(typeof work.doi === "string" ? work.doi : undefined);
  const primaryLoc = work.primary_location as
    | {
        landing_page_url?: string;
        pdf_url?: string;
        source?: { display_name?: string };
      }
    | undefined;
  const openAccess = work.open_access as { oa_url?: string } | undefined;
  const rawPdf =
    (typeof primaryLoc?.pdf_url === "string" && isSafeHttpUrl(primaryLoc.pdf_url)
      ? primaryLoc.pdf_url.trim()
      : undefined) ??
    (typeof openAccess?.oa_url === "string" && isSafeHttpUrl(openAccess.oa_url)
      ? openAccess.oa_url.trim()
      : undefined);

  const landingUrl =
    (typeof primaryLoc?.landing_page_url === "string" && isSafeHttpUrl(primaryLoc.landing_page_url)
      ? primaryLoc.landing_page_url.trim()
      : undefined) ??
    (doi ? `https://doi.org/${doi}` : undefined) ??
    (typeof work.id === "string" ? work.id : "");
  if (!landingUrl) return null;

  const arxivId = normalizeFieldPulseArxivId(doi ?? landingUrl ?? rawPdf);
  const authors: string[] = [];
  if (Array.isArray(work.authorships)) {
    for (const a of work.authorships.slice(0, 10)) {
      const name = String(
        (a as { author?: { display_name?: string } })?.author?.display_name ?? "",
      ).trim();
      if (name) authors.push(name);
    }
  }

  const pubDate =
    typeof work.publication_date === "string" && /^\d{4}-\d{2}-\d{2}/.test(work.publication_date)
      ? work.publication_date.slice(0, 10)
      : undefined;
  const year = typeof work.publication_year === "number" ? work.publication_year : undefined;
  const venue = primaryLoc?.source?.display_name?.trim() || undefined;
  const citationCount =
    typeof work.cited_by_count === "number" ? work.cited_by_count : undefined;
  const abstractText = reconstructOpenAlexAbstract(work.abstract_inverted_index);

  const citesLibraryPapers: FieldPulseCitedLibraryRef[] = [];
  if (seedByOpenAlexId && seedByOpenAlexId.size > 0 && Array.isArray(work.referenced_works)) {
    const seen = new Set<string>();
    for (const refId of work.referenced_works) {
      const shortId = normalizeOpenAlexShortId(typeof refId === "string" ? refId : undefined);
      if (!shortId) continue;
      const seed = seedByOpenAlexId.get(shortId);
      if (seed && !seen.has(seed.itemKey)) {
        seen.add(seed.itemKey);
        citesLibraryPapers.push({
          itemKey: seed.itemKey,
          title: seed.title,
          year: seed.year,
          collectionKey: seed.collectionKey,
          collectionName: seed.collectionName,
        });
      }
    }
  }

  return {
    title,
    authors,
    publishedDate: pubDate,
    year,
    venue,
    abstractText,
    url: landingUrl,
    openAccessPdfUrl: rawPdf || (arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : undefined),
    doi,
    arxivId,
    citationCount,
    source: "openalex",
    citesLibraryPapers: citesLibraryPapers.length > 0 ? citesLibraryPapers : undefined,
  };
}

class FieldPulseManager {
  private cache: FieldPulseCacheFile | null = null;
  private cacheLoadPromise: Promise<FieldPulseCacheFile> | null = null;
  private activeScans = new Map<string, AbortController>();
  private scanningCount = 0;
  private statusListeners = new Set<(status: FieldPulseStatusSummary) => void>();
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private periodicTimer: ReturnType<typeof setInterval> | null = null;

  public subscribeStatus(listener: (status: FieldPulseStatusSummary) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private async emitStatus(): Promise<void> {
    if (this.statusListeners.size === 0) return;
    try {
      const summary = await this.getStatusSummary();
      for (const listener of this.statusListeners) {
        try {
          listener(summary);
        } catch {
          // Non-fatal
        }
      }
    } catch {
      // Non-fatal
    }
  }

  private getCacheFilePath(): string | null {
    const profileDir = getLocalProfileDir();
    const pathUtils = getPathUtils();
    if (!profileDir || !pathUtils) return null;
    return pathUtils.join(profileDir, "prism-cache", CACHE_FILENAME);
  }

  private async ensureCacheLoaded(): Promise<FieldPulseCacheFile> {
    if (this.cache) return this.cache;
    if (this.cacheLoadPromise) return this.cacheLoadPromise;
    this.cacheLoadPromise = (async () => {
      const io = getIoUtils();
      const filePath = this.getCacheFilePath();
      if (io && filePath) {
        try {
          if (await io.exists(filePath)) {
            const raw = await io.readUTF8(filePath);
            this.cache = sanitizeFieldPulseCache(JSON.parse(raw));
            return this.cache;
          }
        } catch (err) {
          logger.debug(`Field Pulse cache read fallback: ${String(err)}`);
        }
      }
      this.cache = createEmptyFieldPulseCache();
      return this.cache;
    })();
    try {
      return await this.cacheLoadPromise;
    } finally {
      this.cacheLoadPromise = null;
    }
  }

  private async saveCache(): Promise<void> {
    const io = getIoUtils();
    const filePath = this.getCacheFilePath();
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!io || !filePath || !pathUtils || !profileDir || !this.cache) return;
    try {
      const cacheDir = pathUtils.join(profileDir, "prism-cache");
      await io.makeDirectory(cacheDir, { ignoreExisting: true, createAncestors: true });
      await io.writeUTF8(filePath, JSON.stringify(this.cache));
    } catch (err) {
      logger.debug(`Field Pulse cache write failed: ${String(err)}`);
    }
  }

  public getConfig(): FieldPulseConfig {
    return parseFieldPulsePref(getPref<string>(FIELD_PULSE_PREF_KEY, ""));
  }

  private extractNonSensitivePersonaKeywords(watchedCollectionKeys: string[]): string[] {
    const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
    if (!persona.enabled) return [];
    const chunks: string[] = [];
    if (persona.globalInstructions.trim()) {
      chunks.push(persona.globalInstructions);
    }
    for (const ck of watchedCollectionKeys) {
      const ci = persona.collectionInstructions[ck];
      if (ci?.trim()) chunks.push(ci);
    }
    if (chunks.length === 0) return [];
    const { unigrams, bigrams } = extractKeyTermsFromText(chunks.join(" "));
    return Array.from(new Set([...bigrams.slice(0, 12), ...unigrams.slice(0, 16)]));
  }

  private listCollectionOptions(): {
    options: FieldPulseCollectionOption[];
    privacyGuardActive: boolean;
    hierarchyFailed: boolean;
    allCollections: Array<{ key: string; name: string; parentKey?: string | null }>;
  } {
    const privacyConfig = getPrivacyGuardConfig();
    const guardActive = isPrivacyGuardActive(privacyConfig);
    if (typeof Zotero === "undefined") {
      return {
        options: [],
        privacyGuardActive: guardActive,
        hierarchyFailed: false,
        allCollections: [],
      };
    }

    const libId = Zotero.Libraries.userLibraryID;
    const lookup = listLibraryCollectionsWithHierarchyStrict(libId);
    if (lookup.failed && guardActive) {
      return {
        options: [],
        privacyGuardActive: guardActive,
        hierarchyFailed: true,
        allCollections: [],
      };
    }

    const protectedCols = guardActive
      ? expandProtectedCollectionKeys(privacyConfig.protectedCollectionKeys, lookup.collections)
      : new Set<string>();
    const protectedTagsLower = new Set(
      guardActive ? privacyConfig.protectedTags.map((t) => t.trim().toLowerCase()) : [],
    );

    const paths = buildCollectionPaths(
      lookup.collections.map((c) => ({
        key: c.key,
        name: c.name,
        parentKey: c.parentKey ?? undefined,
      })),
    );
    const pathByKey = new Map(paths.map((p) => [p.key, p.path]));
    const rawCols = Zotero.Collections.getByLibrary(libId, true) ?? [];
    const colByKey = new Map<string, Zotero.Collection>();
    for (const c of rawCols) {
      if (c && !c.deleted) colByKey.set(c.key, c);
    }

    const options: FieldPulseCollectionOption[] = [];
    for (const entry of lookup.collections) {
      const zCol = colByKey.get(entry.key);
      const isProtected = guardActive && protectedCols.has(entry.key);
      let itemCount = 0;
      let publicItemCount = 0;

      if (zCol) {
        try {
          const childItems = zCol.getChildItems(false) ?? [];
          for (const it of childItems) {
            if (!it || it.deleted || !it.isRegularItem?.() || isInternalPrismItem(it)) continue;
            itemCount += 1;
            if (isProtected) continue;
            if (guardActive) {
              const snap = inspectZoteroItemSnapshot(it, it.key, true);
              if (snap.metadataAmbiguous) continue;
              const blockedByTag = (snap.tags ?? []).some((t) =>
                protectedTagsLower.has(t.trim().toLowerCase()),
              );
              const blockedByCol = (snap.collectionKeys ?? []).some((ck) => protectedCols.has(ck));
              if (blockedByTag || blockedByCol) continue;
            }
            const doi = String(it.getField?.("DOI") ?? "").trim();
            const url = String(it.getField?.("url") ?? "").trim();
            const extra = String(it.getField?.("extra") ?? "").trim();
            if (hasPublicPaperIdentifier({ doi, url, extra })) {
              publicItemCount += 1;
            }
          }
        } catch {
          // Non-fatal
        }
      }

      options.push({
        key: entry.key,
        name: entry.name,
        path: pathByKey.get(entry.key) ?? entry.name,
        itemCount,
        publicItemCount,
        isProtected,
        protectedReason: isProtected ? "Protected by Local-Only Privacy Guardrail" : undefined,
      });
    }

    options.sort((a, b) => a.path.localeCompare(b.path));
    return {
      options,
      privacyGuardActive: guardActive,
      hierarchyFailed: false,
      allCollections: lookup.collections,
    };
  }

  private resolveFastLlmProfile(): { profileLabel: string } | null {
    const routing = providerStore.getTaskRouting();
    const summaries = providerStore.listSummaries();
    const activeId = providerStore.getActiveProviderId();
    const resolved = resolveProviderForTask("fast", summaries, activeId, routing);
    if (!resolved.profile) return null;
    const full = providerStore.getProfile(resolved.profile.id);
    if (!full) return null;
    const mat = materializeProfileWithModel(full, resolved.profile.model);
    return { profileLabel: `${mat.name} · ${mat.model}` };
  }

  public async saveConfig(
    rawConfig: FieldPulseConfig,
    rerankCached = true,
  ): Promise<FieldPulseInitContext> {
    const { options } = this.listCollectionOptions();
    const protectedSet = new Set(options.filter((o) => o.isProtected).map((o) => o.key));
    const sanitized = sanitizeFieldPulseConfig(rawConfig);
    // Strictly strip any privacy-protected collection keys before saving
    sanitized.watchedCollectionKeys = sanitized.watchedCollectionKeys.filter(
      (k) => !protectedSet.has(k),
    );
    if (sanitized.watchedCollectionKeys.length === 0) {
      sanitized.autoCheckEnabled = false;
    }

    setPref(FIELD_PULSE_PREF_KEY, JSON.stringify(sanitized));

    const cache = await this.ensureCacheLoaded();
    if (rerankCached && cache.lastDigest && cache.lastDigest.items.length > 0) {
      const personaKeywords = sanitized.personalization.useResearchPersona
        ? this.extractNonSensitivePersonaKeywords(sanitized.watchedCollectionKeys)
        : undefined;
      cache.lastDigest = rerankDigestOffline(
        cache.lastDigest,
        sanitized,
        cache.dismissedPapers,
        cache.positiveFeedback,
        cache.bookmarkedPapers,
        personaKeywords,
      );
      await this.saveCache();
    }

    this.refreshWeeklyScheduler();
    await this.emitStatus();
    return this.getInitContext();
  }

  public async getStatusSummary(): Promise<FieldPulseStatusSummary> {
    const config = this.getConfig();
    const cache = await this.ensureCacheLoaded();
    const { options } = this.listCollectionOptions();
    const byKey = new Map(options.map((o) => [o.key, o]));
    const watchedCollectionLabels = config.watchedCollectionKeys
      .map((k) => {
        const found = byKey.get(k);
        return found && !found.isProtected ? { key: found.key, name: found.name } : null;
      })
      .filter((x): x is { key: string; name: string } => x !== null);

    const semStatus = semanticIndexManager.getStatusSync();
    const fastLlm = this.resolveFastLlmProfile();
    const digestItems = cache.lastDigest?.items ?? [];

    return {
      config,
      watchedCollectionLabels,
      lastCheckedAt: cache.lastCheckedAt,
      unreadCount: cache.unreadCount,
      digestItemCount: digestItems.length,
      topPreviewItems: digestItems.slice(0, 3).map((item) => ({
        id: item.id,
        title: item.title,
        relevanceScore: item.relevanceScore,
        matchedCollectionName: item.matchedCollectionName,
        publishedDate: item.publishedDate,
        hasOaPdf: Boolean(item.openAccessPdfUrl),
        citesCount: item.citesLibraryPapers.length,
        whyItMatters: item.whyItMatters,
      })),
      hasSemanticIndex: semStatus.tier1ItemCount > 0,
      hasFastLlmModel: Boolean(fastLlm),
      isScanning: this.scanningCount > 0,
    };
  }

  public async getInitContext(options?: {
    preselectCollectionKey?: string;
    autoScan?: boolean;
  }): Promise<FieldPulseInitContext> {
    const cache = await this.ensureCacheLoaded();
    let config = this.getConfig();
    const colInfo = this.listCollectionOptions();
    const protectedKeys = new Set(colInfo.options.filter((o) => o.isProtected).map((o) => o.key));

    // Automatically prune any newly protected collection keys from watched list
    const filteredWatched = config.watchedCollectionKeys.filter((k) => !protectedKeys.has(k));
    if (
      options?.preselectCollectionKey &&
      !protectedKeys.has(options.preselectCollectionKey) &&
      colInfo.options.some((o) => o.key === options.preselectCollectionKey) &&
      !filteredWatched.includes(options.preselectCollectionKey)
    ) {
      if (filteredWatched.length < 5) {
        filteredWatched.push(options.preselectCollectionKey);
      } else {
        filteredWatched[0] = options.preselectCollectionKey;
      }
      config = { ...config, watchedCollectionKeys: filteredWatched };
      setPref(FIELD_PULSE_PREF_KEY, JSON.stringify(config));
    } else if (filteredWatched.length !== config.watchedCollectionKeys.length) {
      config = {
        ...config,
        watchedCollectionKeys: filteredWatched,
        autoCheckEnabled: filteredWatched.length > 0 ? config.autoCheckEnabled : false,
      };
      setPref(FIELD_PULSE_PREF_KEY, JSON.stringify(config));
    }

    const semStatus = semanticIndexManager.getStatusSync();
    const fastLlm = this.resolveFastLlmProfile();
    const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
    const hasResearchPersona =
      persona.enabled &&
      (Boolean(persona.globalInstructions.trim()) ||
        Object.keys(persona.collectionInstructions).length > 0);

    const tasteSummary = summarizeTasteMemory(
      cache.positiveFeedback,
      cache.dismissedPapers,
      cache.bookmarkedPapers,
    );

    return {
      config,
      collections: colInfo.options,
      privacyGuardActive: colInfo.privacyGuardActive,
      lastCheckedAt: cache.lastCheckedAt,
      unreadCount: cache.unreadCount,
      digest: cache.lastDigest ?? null,
      bookmarkedPapers: cache.bookmarkedPapers,
      dismissedPapers: cache.dismissedPapers,
      tasteSummary,
      hasSemanticIndex: semStatus.tier1ItemCount > 0,
      semanticEmbeddingModel: semStatus.embeddingModel ?? undefined,
      hasFastLlmModel: Boolean(fastLlm),
      fastLlmModelLabel: fastLlm?.profileLabel,
      hasResearchPersona,
      isScanning: this.scanningCount > 0,
      autoScanOnOpen: options?.autoScan,
    };
  }

  public async markViewed(): Promise<FieldPulseStatusSummary> {
    const cache = await this.ensureCacheLoaded();
    cache.lastViewedAt = Date.now();
    if (cache.unreadCount > 0) {
      cache.unreadCount = 0;
      await this.saveCache();
      await this.emitStatus();
    }
    return this.getStatusSummary();
  }

  public cancelScan(requestId: string): void {
    const ctrl = this.activeScans.get(requestId);
    if (ctrl) {
      ctrl.abort();
      this.activeScans.delete(requestId);
    }
  }

  // ── Library Snapshot & Deduplication Collection ──────────────────────────────

  private async collectLibraryDataForWatchedCollections(
    watchedCollectionKeys: string[],
  ): Promise<{
    itemsByCollection: Record<string, FieldPulseLibraryPaperInput[]>;
    watchedCollectionsMeta: Array<{ key: string; name: string; path: string }>;
    allCollections: Array<{ key: string; name: string; parentKey?: string | null }>;
    libraryDedupeItems: Array<{
      title?: string;
      doi?: string;
      arxivId?: string;
      pmid?: string;
      url?: string;
      extra?: string;
    }>;
    embeddingModel: string | null;
    hierarchyFailed: boolean;
  }> {
    const colInfo = this.listCollectionOptions();
    if (colInfo.hierarchyFailed || typeof Zotero === "undefined") {
      return {
        itemsByCollection: {},
        watchedCollectionsMeta: [],
        allCollections: colInfo.allCollections,
        libraryDedupeItems: [],
        embeddingModel: null,
        hierarchyFailed: colInfo.hierarchyFailed,
      };
    }

    const libId = Zotero.Libraries.userLibraryID;
    const rawCols = Zotero.Collections.getByLibrary(libId, true) ?? [];
    const colByKey = new Map<string, Zotero.Collection>();
    for (const c of rawCols) {
      if (c && !c.deleted) colByKey.set(c.key, c);
    }
    const optByKey = new Map(colInfo.options.map((o) => [o.key, o]));

    const watchedCollectionsMeta: Array<{ key: string; name: string; path: string }> = [];
    const itemsByCollection: Record<string, FieldPulseLibraryPaperInput[]> = {};
    const allWatchedItemKeys: string[] = [];

    for (const colKey of watchedCollectionKeys) {
      const opt = optByKey.get(colKey);
      const zCol = colByKey.get(colKey);
      if (!opt || !zCol) continue;
      watchedCollectionsMeta.push({ key: opt.key, name: opt.name, path: opt.path });

      const entries: FieldPulseLibraryPaperInput[] = [];
      const childItems = zCol.getChildItems(false) ?? [];
      for (const it of childItems) {
        if (!it || it.deleted || !it.isRegularItem?.() || isInternalPrismItem(it)) continue;
        const snap = inspectZoteroItemSnapshot(it, it.key, true);
        const title = String(it.getField?.("title") ?? "").trim();
        if (!title) continue;

        const creators = it.getCreators?.() ?? [];
        const authors = creators
          .map((c) => {
            const nameFallback = (c as { name?: string }).name;
            return [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || nameFallback || "";
          })
          .filter(Boolean);
        const dateStr = String(it.getField?.("date") ?? "").trim();
        const yearMatch = dateStr.match(/\b(19|20)\d{2}\b/);
        const year = yearMatch ? Number(yearMatch[0]) : undefined;
        const venue =
          String(
            it.getField?.("publicationTitle") ||
              it.getField?.("conferenceName") ||
              it.getField?.("proceedingsTitle") ||
              "",
          ).trim() || undefined;
        const abstractText = String(it.getField?.("abstractNote") ?? "").trim() || undefined;
        const doi = String(it.getField?.("DOI") ?? "").trim() || undefined;
        const url = String(it.getField?.("url") ?? "").trim() || undefined;
        const extra = String(it.getField?.("extra") ?? "").trim() || undefined;

        const dateAddedRaw = String(it.dateAdded ?? "").trim();
        const dateAddedMs = dateAddedRaw ? Date.parse(dateAddedRaw) : undefined;

        // Collect local-only highlight/annotation snippets (used ONLY for local scoring, NEVER sent externally!)
        let localHighlightsText: string | undefined;
        let annotationCount = 0;
        if (!snap.metadataAmbiguous) {
          try {
            const hlParts: string[] = [];
            const attIds = it.getAttachments?.() ?? [];
            for (const attId of attIds.slice(0, 2)) {
              const att = Zotero.Items.get(attId);
              if (!att || att.deleted || !att.isPDFAttachment?.()) continue;
              const anns = att.getAnnotations?.() ?? [];
              annotationCount += anns.length;
              for (const ann of anns.slice(0, 10)) {
                const txt = String(ann.annotationText ?? "").trim();
                const cmt = String(ann.annotationComment ?? "").trim();
                if (txt) hlParts.push(txt.slice(0, 160));
                if (cmt) hlParts.push(cmt.slice(0, 120));
              }
            }
            if (hlParts.length > 0) {
              localHighlightsText = hlParts.join(" ").slice(0, 1400);
            }
          } catch {
            // Non-fatal
          }
        }

        allWatchedItemKeys.push(it.key);
        entries.push({
          itemKey: it.key,
          title,
          authors,
          year,
          venue,
          abstractText,
          tags: snap.tags ?? [],
          collectionKeys: snap.collectionKeys ?? [colKey],
          doi,
          url,
          extra,
          localHighlightsText,
          annotationCount,
          dateAddedMs: Number.isFinite(dateAddedMs) ? dateAddedMs : undefined,
          metadataAmbiguous: snap.metadataAmbiguous,
        });
      }
      itemsByCollection[colKey] = entries;
    }

    // Attach Tier 1 local semantic index vectors if available
    const tier1 = await semanticIndexManager.getTier1VectorsByItemKeys(allWatchedItemKeys);
    if (tier1.vectors.size > 0) {
      for (const list of Object.values(itemsByCollection)) {
        for (const entry of list) {
          const vec = tier1.vectors.get(entry.itemKey);
          if (vec) entry.tier1Vector = vec;
        }
      }
    }

    // Build full-library deduplication list so papers already in Zotero never appear in digest
    const libraryDedupeItems: Array<{
      title?: string;
      doi?: string;
      arxivId?: string;
      pmid?: string;
      url?: string;
      extra?: string;
    }> = [];
    try {
      const allRegular = await Zotero.Items.getAll(libId, true, false, false);
      for (const it of allRegular ?? []) {
        if (!it || it.deleted || !it.isRegularItem?.() || isInternalPrismItem(it)) continue;
        libraryDedupeItems.push({
          title: String(it.getField?.("title") ?? "").trim(),
          doi: String(it.getField?.("DOI") ?? "").trim() || undefined,
          url: String(it.getField?.("url") ?? "").trim() || undefined,
          extra: String(it.getField?.("extra") ?? "").trim() || undefined,
        });
      }
    } catch (err) {
      logger.debug(`Library dedupe scan fallback: ${String(err)}`);
    }

    return {
      itemsByCollection,
      watchedCollectionsMeta,
      allCollections: colInfo.allCollections,
      libraryDedupeItems,
      embeddingModel: tier1.embeddingModel,
      hierarchyFailed: false,
    };
  }

  // ── Zero-Key Academic Discovery Source Runners (FR-29.2) ────────────────────

  private async queryOpenAlexForwardCitations(
    seedWorks: FieldPulseSeedWork[],
    fromDateIso: string,
    signal: AbortSignal,
  ): Promise<{
    candidates: RawFieldPulseCandidate[];
    seedByOaId: Map<string, FieldPulseSeedWork>;
    ok: boolean;
    error?: string;
  }> {
    const emptySeedMap = new Map<string, FieldPulseSeedWork>();
    const doisToResolve: Array<{ doi: string; seed: FieldPulseSeedWork }> = [];
    const seenDoi = new Set<string>();
    for (const seed of seedWorks.slice(0, 16)) {
      const doi = seed.doi ?? (seed.arxivId ? `10.48550/arxiv.${seed.arxivId}` : undefined);
      if (!doi || seenDoi.has(doi)) continue;
      seenDoi.add(doi);
      doisToResolve.push({ doi, seed });
    }
    if (doisToResolve.length === 0) {
      return { candidates: [], seedByOaId: emptySeedMap, ok: true };
    }

    const doiFilter = doisToResolve
      .slice(0, 15)
      .map((d) => `https://doi.org/${d.doi}`)
      .join("|");
    const resolveUrl =
      `https://api.openalex.org/works?filter=doi:${encodeURIComponent(doiFilter)}` +
      `&per-page=25&select=id,doi&${OPENALEX_MAILTO}`;
    const res = await pulseHttpGet(resolveUrl, {
      headers: { Accept: "application/json" },
      timeoutMs: 12_000,
      signal,
    });
    if (!res.ok) {
      return {
        candidates: [],
        seedByOaId: emptySeedMap,
        ok: false,
        error: `OpenAlex seed lookup HTTP ${res.status}`,
      };
    }

    const seedByOaId = new Map<string, FieldPulseSeedWork>();
    try {
      const parsed = JSON.parse(res.text) as { results?: Array<{ id?: string; doi?: string }> };
      const seedByDoi = new Map(doisToResolve.map((d) => [d.doi.toLowerCase(), d.seed]));
      for (const row of parsed.results ?? []) {
        const shortId = normalizeOpenAlexShortId(row.id);
        const normDoi = normalizeFieldPulseDoi(row.doi);
        if (!shortId || !normDoi) continue;
        const matchedSeed = seedByDoi.get(normDoi);
        if (matchedSeed) seedByOaId.set(shortId, matchedSeed);
      }
    } catch {
      return { candidates: [], seedByOaId: emptySeedMap, ok: false, error: "Invalid OpenAlex JSON" };
    }

    if (seedByOaId.size === 0) {
      return { candidates: [], seedByOaId, ok: true };
    }

    const oaIds = Array.from(seedByOaId.keys()).slice(0, 15);
    const citesUrl =
      `https://api.openalex.org/works?filter=cites:${encodeURIComponent(oaIds.join("|"))},from_publication_date:${fromDateIso}` +
      `&sort=publication_date:desc&per-page=40&select=${OPENALEX_WORK_SELECT}&${OPENALEX_MAILTO}`;
    const citesRes = await pulseHttpGet(citesUrl, {
      headers: { Accept: "application/json" },
      timeoutMs: 14_000,
      signal,
    });
    if (!citesRes.ok) {
      return {
        candidates: [],
        seedByOaId,
        ok: false,
        error: `OpenAlex citations HTTP ${citesRes.status}`,
      };
    }

    const candidates: RawFieldPulseCandidate[] = [];
    try {
      const parsed = JSON.parse(citesRes.text) as { results?: Array<Record<string, unknown>> };
      for (const work of parsed.results ?? []) {
        const cand = parseOpenAlexWorkToCandidate(work, seedByOaId);
        if (cand) candidates.push(cand);
      }
    } catch {
      return {
        candidates: [],
        seedByOaId,
        ok: false,
        error: "Invalid OpenAlex citations JSON",
      };
    }
    return { candidates, seedByOaId, ok: true };
  }

  private async queryOpenAlexTopicsAndAuthors(
    queries: string[],
    followedAuthors: string[],
    fromDateIso: string,
    signal: AbortSignal,
    seedByOaId?: Map<string, FieldPulseSeedWork>,
  ): Promise<{ candidates: RawFieldPulseCandidate[]; ok: boolean; error?: string }> {
    const candidates: RawFieldPulseCandidate[] = [];
    let anyOk = false;
    let lastErr: string | undefined;

    for (const query of queries.slice(0, 4)) {
      if (signal.aborted) break;
      const url =
        `https://api.openalex.org/works?search=${encodeURIComponent(query)}` +
        `&filter=from_publication_date:${fromDateIso}&sort=relevance_score:desc` +
        `&per-page=18&select=${OPENALEX_WORK_SELECT}&${OPENALEX_MAILTO}`;
      const res = await pulseHttpGet(url, {
        headers: { Accept: "application/json" },
        timeoutMs: 12_000,
        signal,
      });
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
        continue;
      }
      anyOk = true;
      try {
        const parsed = JSON.parse(res.text) as { results?: Array<Record<string, unknown>> };
        for (const work of parsed.results ?? []) {
          const cand = parseOpenAlexWorkToCandidate(work, seedByOaId);
          if (cand) candidates.push(cand);
        }
      } catch {
        // Skip malformed chunk
      }
    }

    for (const author of followedAuthors.slice(0, 3)) {
      if (signal.aborted) break;
      const url =
        `https://api.openalex.org/works?filter=raw_author_name.search:${encodeURIComponent(author)},from_publication_date:${fromDateIso}` +
        `&sort=publication_date:desc&per-page=10&select=${OPENALEX_WORK_SELECT}&${OPENALEX_MAILTO}`;
      const res = await pulseHttpGet(url, {
        headers: { Accept: "application/json" },
        timeoutMs: 11_000,
        signal,
      });
      if (!res.ok) continue;
      anyOk = true;
      try {
        const parsed = JSON.parse(res.text) as { results?: Array<Record<string, unknown>> };
        for (const work of parsed.results ?? []) {
          const cand = parseOpenAlexWorkToCandidate(work, seedByOaId);
          if (cand) candidates.push(cand);
        }
      } catch {
        // Non-fatal
      }
    }

    return {
      candidates,
      ok: anyOk || (queries.length === 0 && followedAuthors.length === 0),
      error: anyOk ? undefined : lastErr,
    };
  }

  private async queryArXivRecent(
    queries: string[],
    followedAuthors: string[],
    signal: AbortSignal,
  ): Promise<{ candidates: RawFieldPulseCandidate[]; ok: boolean; error?: string }> {
    const candidates: RawFieldPulseCandidate[] = [];
    let anyOk = false;
    let lastErr: string | undefined;

    const searchSpecs: string[] = [];
    for (const q of queries.slice(0, 3)) {
      const tokens = q
        .split(/\s+/)
        .map((t) => t.replace(/["()]/g, "").trim())
        .filter((t) => t.length >= 3)
        .slice(0, 3);
      if (tokens.length > 0) {
        searchSpecs.push(tokens.map((t) => `all:${encodeURIComponent(t)}`).join("+AND+"));
      }
    }
    for (const author of followedAuthors.slice(0, 2)) {
      const clean = author.replace(/["()]/g, "").trim();
      if (clean) searchSpecs.push(`au:%22${encodeURIComponent(clean)}%22`);
    }

    for (const spec of searchSpecs) {
      if (signal.aborted) break;
      const url = `https://export.arxiv.org/api/query?search_query=${spec}&start=0&max_results=18&sortBy=submittedDate&sortOrder=descending`;
      const res = await pulseHttpGet(url, {
        headers: { Accept: "application/atom+xml, application/xml, text/xml" },
        timeoutMs: 12_000,
        signal,
      });
      if (!res.ok) {
        lastErr = `HTTP ${res.status}`;
        continue;
      }
      anyOk = true;
      const hits = parseArXivAtomXml(res.text);
      for (const hit of hits) {
        candidates.push({
          title: hit.title,
          authors: hit.authors ?? [],
          publishedDate: hit.publishedDate?.slice(0, 10),
          year: hit.year,
          venue: hit.venue ?? "arXiv",
          abstractText: hit.snippet,
          url: hit.url,
          openAccessPdfUrl: hit.openAccessPdfUrl,
          doi: hit.doi,
          arxivId: hit.arxivId,
          source: "arxiv",
        });
      }
    }

    return {
      candidates,
      ok: anyOk || searchSpecs.length === 0,
      error: anyOk ? undefined : lastErr,
    };
  }

  private async querySemanticScholarRecent(
    queries: string[],
    lookbackDays: number,
    signal: AbortSignal,
  ): Promise<{ candidates: RawFieldPulseCandidate[]; ok: boolean; error?: string }> {
    const candidates: RawFieldPulseCandidate[] = [];
    let anyOk = false;
    let lastErr: string | undefined;
    const minYear = new Date(Date.now() - (lookbackDays + 5) * 86_400_000).getUTCFullYear();
    const fields =
      "paperId,title,year,publicationDate,authors,venue,citationCount,url,externalIds,openAccessPdf,abstract";

    for (const q of queries.slice(0, 2)) {
      if (signal.aborted) break;
      const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(q)}&limit=16&year=${minYear}-&fields=${fields}`;
      const res = await pulseHttpGet(url, {
        headers: { Accept: "application/json" },
        timeoutMs: 11_000,
        signal,
      });
      if (!res.ok) {
        lastErr = res.status === 429 ? "Rate limited (HTTP 429)" : `HTTP ${res.status}`;
        continue;
      }
      anyOk = true;
      try {
        const parsed = JSON.parse(res.text) as { data?: Array<Record<string, unknown>> };
        for (const obj of parsed.data ?? []) {
          const title = String(obj.title ?? "").replace(/\s+/g, " ").trim();
          if (!title) continue;
          const ext =
            obj.externalIds && typeof obj.externalIds === "object"
              ? (obj.externalIds as Record<string, unknown>)
              : undefined;
          const doi = normalizeFieldPulseDoi(typeof ext?.DOI === "string" ? ext.DOI : undefined);
          const arxivId = normalizeFieldPulseArxivId(
            typeof ext?.ArXiv === "string" ? ext.ArXiv : undefined,
          );
          const pmid = normalizeFieldPulsePmid(
            typeof ext?.PubMed === "string" ? ext.PubMed : undefined,
          );
          const paperUrl =
            (typeof obj.url === "string" && obj.url.trim()) ||
            (doi ? `https://doi.org/${doi}` : "") ||
            (arxivId ? `https://arxiv.org/abs/${arxivId}` : "");
          if (!paperUrl) continue;
          const authors = Array.isArray(obj.authors)
            ? obj.authors
                .map((a) => String((a as { name?: string })?.name ?? "").trim())
                .filter(Boolean)
                .slice(0, 10)
            : [];
          const oaPdfRaw = (obj.openAccessPdf as { url?: string } | undefined)?.url?.trim();
          const openAccessPdfUrl =
            oaPdfRaw && isSafeHttpUrl(oaPdfRaw)
              ? oaPdfRaw
              : arxivId
                ? `https://arxiv.org/pdf/${arxivId}.pdf`
                : undefined;

          candidates.push({
            title,
            authors,
            publishedDate:
              typeof obj.publicationDate === "string" &&
              /^\d{4}-\d{2}-\d{2}/.test(obj.publicationDate)
                ? obj.publicationDate.slice(0, 10)
                : undefined,
            year: typeof obj.year === "number" ? obj.year : undefined,
            venue: typeof obj.venue === "string" && obj.venue.trim() ? obj.venue.trim() : undefined,
            abstractText:
              typeof obj.abstract === "string" ? obj.abstract.trim().slice(0, 1200) : undefined,
            url: paperUrl,
            openAccessPdfUrl,
            doi,
            arxivId,
            pmid,
            citationCount: typeof obj.citationCount === "number" ? obj.citationCount : undefined,
            source: "semantic_scholar",
          });
        }
      } catch {
        // Non-fatal
      }
    }

    return {
      candidates,
      ok: anyOk || queries.length === 0,
      error: anyOk ? undefined : lastErr,
    };
  }

  private async queryPubMedRecent(
    queries: string[],
    lookbackDays: number,
    signal: AbortSignal,
  ): Promise<{ candidates: RawFieldPulseCandidate[]; ok: boolean; error?: string }> {
    const candidates: RawFieldPulseCandidate[] = [];
    let anyOk = false;
    let lastErr: string | undefined;
    const minDate = formatPubMedDateDaysAgo(lookbackDays + 2);

    for (const q of queries.slice(0, 2)) {
      if (signal.aborted) break;
      const searchUrl =
        `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json` +
        `&sort=pub+date&retmax=14&mindate=${encodeURIComponent(minDate)}&datetype=pdat&term=${encodeURIComponent(q)}`;
      const searchRes = await pulseHttpGet(searchUrl, {
        headers: { Accept: "application/json" },
        timeoutMs: 11_000,
        signal,
      });
      if (!searchRes.ok) {
        lastErr = `HTTP ${searchRes.status}`;
        continue;
      }
      anyOk = true;
      let ids: string[];
      try {
        const sJson = JSON.parse(searchRes.text) as { esearchresult?: { idlist?: string[] } };
        ids = (sJson.esearchresult?.idlist ?? []).filter(Boolean).slice(0, 14);
      } catch {
        continue;
      }
      if (ids.length === 0) continue;

      const sumUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${encodeURIComponent(ids.join(","))}`;
      const sumRes = await pulseHttpGet(sumUrl, {
        headers: { Accept: "application/json" },
        timeoutMs: 11_000,
        signal,
      });
      if (!sumRes.ok) continue;
      try {
        const hits = parsePubMedSummaryResponse(JSON.parse(sumRes.text));
        for (const hit of hits) {
          const pmid = normalizeFieldPulsePmid(hit.url);
          candidates.push({
            title: hit.title,
            authors: hit.authors ?? [],
            publishedDate: parsePubMedPubDateToIso(hit.publishedDate),
            year: hit.year,
            venue: hit.venue,
            abstractText: hit.snippet,
            url: hit.url,
            openAccessPdfUrl: hit.openAccessPdfUrl,
            doi: hit.doi,
            pmid,
            source: "pubmed",
          });
        }
      } catch {
        // Non-fatal
      }
    }

    return {
      candidates,
      ok: anyOk || queries.length === 0,
      error: anyOk ? undefined : lastErr,
    };
  }

  // ── Full Field Pulse Scan Pipeline ──────────────────────────────────────────

  public async runScan(params: {
    requestId: string;
    configOverride?: FieldPulseConfig;
    onProgress?: (progress: FieldPulseScanProgress) => void;
    silentBackground?: boolean;
  }): Promise<{
    ok: boolean;
    digest?: FieldPulseDigestRun;
    tasteSummary?: FieldPulseTasteMemorySummary;
    aborted?: boolean;
    error?: string;
  }> {
    const ctrl = new AbortController();
    this.activeScans.set(params.requestId, ctrl);
    this.scanningCount += 1;
    if (!params.silentBackground) {
      void this.emitStatus();
    }

    const emitProg = (
      phase: FieldPulseScanProgress["phase"],
      percent: number,
      detail?: string,
      sourceStatuses?: FieldPulseSourceRunStatus[],
    ) => {
      params.onProgress?.({
        requestId: params.requestId,
        phase,
        percent,
        detail,
        sourceStatuses,
      });
    };

    try {
      const config = sanitizeFieldPulseConfig(params.configOverride ?? this.getConfig());
      if (params.configOverride) {
        const { options: colOpts } = this.listCollectionOptions();
        const protectedSet = new Set(colOpts.filter((o) => o.isProtected).map((o) => o.key));
        config.watchedCollectionKeys = config.watchedCollectionKeys.filter(
          (k) => !protectedSet.has(k),
        );
        if (config.watchedCollectionKeys.length === 0) {
          config.autoCheckEnabled = false;
        }
        setPref(FIELD_PULSE_PREF_KEY, JSON.stringify(config));
      }

      if (config.watchedCollectionKeys.length === 0) {
        return {
          ok: false,
          error: "Select 1–5 Zotero collections to build your Field Pulse fingerprint first.",
        };
      }

      const cache = await this.ensureCacheLoaded();
      const privacyConfig = getPrivacyGuardConfig();

      // ── Phase 1: Local Research Fingerprint (Strict Privacy Filter) ────────
      emitProg("fingerprinting", 12, "Building privacy-safe local research fingerprint…");
      const libData = await this.collectLibraryDataForWatchedCollections(
        config.watchedCollectionKeys,
      );
      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      if (libData.hierarchyFailed && isPrivacyGuardActive(privacyConfig)) {
        return {
          ok: false,
          error:
            "Fail-closed Privacy Guardrail: could not verify Zotero collection hierarchy before querying external sources.",
        };
      }

      const fpResult = buildCollectionFingerprints({
        watchedCollections: libData.watchedCollectionsMeta,
        allCollections: libData.allCollections,
        itemsByCollection: libData.itemsByCollection,
        privacyConfig,
        boostTopics: config.personalization.boostTopics,
      });

      const profiles: InternalCollectionProfile[] = fpResult.profiles;
      if (profiles.length === 0) {
        return {
          ok: false,
          error:
            "All selected collections are protected by your Local-Only Privacy Guardrail. Choose non-protected collections to scan public sources.",
        };
      }

      const allPublicQueries = Array.from(
        new Set([
          ...profiles.flatMap((p) => p.fingerprint.publicQueries),
          ...config.personalization.boostTopics
            .slice(0, 3)
            .map((t) => t.trim())
            .filter((t) => t.length >= 3),
        ]),
      ).slice(0, 6);

      const allSeedWorks = profiles
        .flatMap((p) => p.fingerprint.seedWorks)
        .sort((a, b) => b.weight - a.weight)
        .slice(0, 16);

      if (allPublicQueries.length === 0 && allSeedWorks.length === 0) {
        return {
          ok: false,
          error:
            "No public scholarly papers (with DOI, arXiv ID, PMID, or public URL) were found in the watched collections. Add custom Boost Topics or watch a collection with published papers.",
        };
      }

      const enabled = new Set<FieldPulseSourceId>(
        config.enabledSources.length > 0 ? config.enabledSources : ALL_FIELD_PULSE_SOURCES,
      );
      const fromDateIso = formatIsoDateDaysAgo(config.lookbackDays + 1);
      const sourceStatuses: FieldPulseSourceRunStatus[] = [];
      const rawCandidates: RawFieldPulseCandidate[] = [];

      // ── Phase 2: Forward Citation Radar (OpenAlex) ─────────────────────────
      let oaCitationCount = 0;
      let oaOk = false;
      let oaErr: string | undefined;
      let resolvedSeedByOaId: Map<string, FieldPulseSeedWork> | undefined;
      if (enabled.has("openalex") && allSeedWorks.length > 0) {
        emitProg(
          "querying_citations",
          28,
          `Checking papers citing ${allSeedWorks.length} key references in your collections…`,
        );
        const citRes = await this.queryOpenAlexForwardCitations(
          allSeedWorks,
          fromDateIso,
          ctrl.signal,
        );
        if (ctrl.signal.aborted) return { ok: false, aborted: true };
        rawCandidates.push(...citRes.candidates);
        oaCitationCount = citRes.candidates.length;
        oaOk = citRes.ok;
        oaErr = citRes.error;
        resolvedSeedByOaId = citRes.seedByOaId;
      }

      // ── Phase 3: Zero-Key Multi-Source Topic & Author Queries ──────────────
      emitProg(
        "querying_topics",
        48,
        `Scanning ${Array.from(enabled).join(", ")} for the last ${config.lookbackDays} days…`,
      );

      const parallelTasks: Array<Promise<void>> = [];

      if (enabled.has("openalex")) {
        parallelTasks.push(
          this.queryOpenAlexTopicsAndAuthors(
            allPublicQueries,
            config.personalization.followedAuthors,
            fromDateIso,
            ctrl.signal,
            resolvedSeedByOaId,
          ).then((r) => {
            rawCandidates.push(...r.candidates);
            sourceStatuses.push({
              source: "openalex",
              ok: oaOk || r.ok,
              fetchedCount: oaCitationCount + r.candidates.length,
              error: oaOk || r.ok ? undefined : r.error ?? oaErr,
            });
          }),
        );
      }

      if (enabled.has("arxiv")) {
        parallelTasks.push(
          this.queryArXivRecent(
            allPublicQueries,
            config.personalization.followedAuthors,
            ctrl.signal,
          ).then((r) => {
            rawCandidates.push(...r.candidates);
            sourceStatuses.push({
              source: "arxiv",
              ok: r.ok,
              fetchedCount: r.candidates.length,
              error: r.error,
            });
          }),
        );
      }

      if (enabled.has("semantic_scholar")) {
        parallelTasks.push(
          this.querySemanticScholarRecent(allPublicQueries, config.lookbackDays, ctrl.signal).then(
            (r) => {
              rawCandidates.push(...r.candidates);
              sourceStatuses.push({
                source: "semantic_scholar",
                ok: r.ok,
                fetchedCount: r.candidates.length,
                error: r.error,
              });
            },
          ),
        );
      }

      if (enabled.has("pubmed")) {
        parallelTasks.push(
          this.queryPubMedRecent(allPublicQueries, config.lookbackDays, ctrl.signal).then((r) => {
            rawCandidates.push(...r.candidates);
            sourceStatuses.push({
              source: "pubmed",
              ok: r.ok,
              fetchedCount: r.candidates.length,
              error: r.error,
            });
          }),
        );
      }

      await Promise.all(parallelTasks);
      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      // ── Phase 4: Local Deduplication & Optional Dense Semantic Embedding ───
      emitProg(
        "deduplicating",
        70,
        `Deduplicating ${rawCandidates.length} fetched candidates against your Zotero library…`,
        sourceStatuses,
      );
      const libraryIndex = buildLibraryDeduplicationIndex(libData.libraryDedupeItems);

      // Compute local candidate embeddings ONLY on deduplicated, eligible (non-library, non-dismissed,
      // in-window) papers so embedding budget is never wasted on duplicates or already-owned papers!
      const hasAnyCentroid = profiles.some((p) => Boolean(p.embeddingCentroid));
      let usedEmbeddingModel: string | undefined;
      let candidateVectorsById: Map<string, number[]> | undefined;
      if (hasAnyCentroid && rawCandidates.length > 0) {
        const eligibleMerged = mergeRawCandidates(rawCandidates)
          .filter(
            (c) =>
              !isCandidateInLibrary(c, libraryIndex) &&
              !isCandidateDismissed(c, cache.dismissedPapers) &&
              isWithinLookbackWindow(c, config.lookbackDays),
          )
          .sort(
            (a, b) =>
              b.citesLibraryPapers.length - a.citesLibraryPapers.length ||
              (b.abstractText?.length ?? 0) - (a.abstractText?.length ?? 0),
          )
          .slice(0, 64);

        if (eligibleMerged.length > 0) {
          emitProg(
            "reranking",
            80,
            `Re-ranking ${eligibleMerged.length} unique candidates against your local Tier 1 semantic centroids…`,
            sourceStatuses,
          );
          const texts = eligibleMerged.map(
            (c) => `${c.title}. ${(c.abstractText ?? "").slice(0, 600)}`,
          );
          const embedded = await semanticIndexManager.embedTextsForLocalRerank(texts, ctrl.signal);
          if (embedded && embedded.vectors.length === eligibleMerged.length) {
            usedEmbeddingModel = embedded.embeddingModel;
            candidateVectorsById = new Map<string, number[]>();
            eligibleMerged.forEach((cand, idx) => {
              const vec = embedded.vectors[idx];
              if (vec && vec.length > 0) {
                candidateVectorsById!.set(cand.id, vec);
              }
            });
          }
        }
      } else {
        emitProg(
          "reranking",
          80,
          "Scoring candidates with personalized multi-signal ranking…",
          sourceStatuses,
        );
      }

      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      const personaKeywords = config.personalization.useResearchPersona
        ? this.extractNonSensitivePersonaKeywords(config.watchedCollectionKeys)
        : undefined;

      const rankedResult = rankFieldPulseCandidates({
        candidates: rawCandidates,
        collectionProfiles: profiles,
        config,
        libraryIndex,
        dismissedPapers: cache.dismissedPapers,
        positiveFeedback: cache.positiveFeedback,
        bookmarkedPapers: cache.bookmarkedPapers,
        personaKeywords,
        candidateVectorsById,
      });

      // ── Phase 5: Optional Fast LLM 1-Line Relevance Summaries ──────────────
      let usedFastLlmSummaries = false;
      const finalItems = rankedResult.items;
      if (
        !params.silentBackground &&
        config.personalization.useFastLlmSummaries &&
        finalItems.length > 0
      ) {
        const routing = providerStore.getTaskRouting();
        const summaries = providerStore.listSummaries();
        const activeId = providerStore.getActiveProviderId();
        const resolvedFast = resolveProviderForTask("fast", summaries, activeId, routing);
        if (resolvedFast.profile) {
          const full = providerStore.getProfile(resolvedFast.profile.id);
          const mat = full ? materializeProfileWithModel(full, resolvedFast.profile.model) : null;
          const apiKey = mat ? (credentialStore.getApiKey(mat.id) ?? "") : "";
          if (mat) {
            emitProg(
              "summarizing",
              90,
              `Crafting tailored 1-line summaries via ${mat.model}…`,
              sourceStatuses,
            );
            try {
              const persona = parseResearchPersonaPref(getPref<string>("researchPersona", "{}"));
              const targetLang = resolveTargetResponseLanguage(persona);
              const langInstr =
                !targetLang.isAuto && targetLang.promptLanguageName
                  ? targetLang.promptLanguageName
                  : null;
              const prompt = buildFastLlmWhyItMattersPrompt({
                items: finalItems,
                responseLanguageInstruction: langInstr,
              });
              const res = await streamChatCompletion({
                profile: mat,
                apiKey,
                messages: [
                  { role: "system", parts: [{ type: "text", text: prompt.system }] },
                  { role: "user", parts: [{ type: "text", text: prompt.user }] },
                ],
                reasoningEffort: "low",
                enableNativeTools: false,
                enablePromptCaching: false,
                maxTransientRetries: 1,
                signal: ctrl.signal,
                runtime: getProviderRuntime(),
              });
              if (!res.aborted && res.text) {
                if (res.usage) {
                  void usageLedgerManager.recordUsage({
                    profile: mat,
                    usage: res.usage,
                    kind: "chat",
                  });
                }
                const summaryMap = parseFastLlmWhyItMattersResponse(res.text);
                let appliedCount = 0;
                for (const item of finalItems) {
                  const custom = summaryMap[item.id];
                  if (custom) {
                    item.whyItMatters = custom;
                    item.whyItMattersSource = "fast_llm";
                    appliedCount += 1;
                  }
                }
                if (appliedCount > 0) usedFastLlmSummaries = true;
              }
            } catch (err) {
              logger.debug(`Field Pulse fast LLM summary skipped: ${String(err)}`);
            }
          }
        }
      }

      if (ctrl.signal.aborted) return { ok: false, aborted: true };

      const now = Date.now();
      const prevIds = new Set((cache.lastDigest?.items ?? []).map((i) => i.id));
      const newlyFoundCount = finalItems.filter((i) => !prevIds.has(i.id)).length;

      const digest: FieldPulseDigestRun = {
        id: `pulse-${createUuid().slice(0, 12)}`,
        generatedAt: now,
        lookbackDays: config.lookbackDays,
        rankingMode: rankedResult.rankingMode,
        embeddingModel: usedEmbeddingModel ?? libData.embeddingModel ?? undefined,
        usedFastLlmSummaries,
        fingerprints: profiles.map((p) => p.fingerprint),
        totalCandidatesFetched: rawCandidates.length,
        deduplicatedInLibrary: rankedResult.deduplicatedInLibrary,
        filteredDismissed: rankedResult.filteredDismissed,
        filteredOutsideWindow: rankedResult.filteredOutsideWindow,
        excludedProtectedCollections: fpResult.excludedProtectedCollections,
        excludedProtectedItems: fpResult.excludedProtectedItems,
        excludedUnpublishedItems: fpResult.excludedUnpublishedItems,
        sourceStatuses,
        items: finalItems,
      };

      cache.lastCheckedAt = now;
      cache.lastDigest = digest;
      if (params.silentBackground) {
        cache.unreadCount = Math.min(99, cache.unreadCount + newlyFoundCount);
      } else {
        cache.lastViewedAt = now;
        cache.unreadCount = 0;
      }
      await this.saveCache();

      emitProg("done", 100, `Found ${finalItems.length} personalized papers.`, sourceStatuses);
      await this.emitStatus();

      const tasteSummary = summarizeTasteMemory(
        cache.positiveFeedback,
        cache.dismissedPapers,
        cache.bookmarkedPapers,
      );
      return { ok: true, digest, tasteSummary };
    } catch (err) {
      return {
        ok: false,
        error: redactSecrets(err instanceof Error ? err.message : String(err)),
      };
    } finally {
      this.activeScans.delete(params.requestId);
      this.scanningCount = Math.max(0, this.scanningCount - 1);
      void this.emitStatus();
    }
  }

  // ── Online Personalization Feedback & Bookmarks ─────────────────────────────

  public async applyFeedback(params: {
    action: "like" | "unlike" | "dismiss" | "restore_dismissed" | "bookmark" | "unbookmark";
    paperId: string;
    item?: FieldPulseDigestItem;
    reason?: FieldPulseDismissReason;
  }): Promise<FieldPulseInitContext> {
    const cache = await this.ensureCacheLoaded();
    const config = this.getConfig();
    const targetItem =
      params.item ??
      cache.lastDigest?.items.find((i) => i.id === params.paperId) ??
      cache.bookmarkedPapers.find((b) => b.item.id === params.paperId)?.item;

    // Best-effort single-paper local embedding for Rocchio vector adaptation when liking/dismissing
    const resolveFeedbackVector = async (): Promise<number[] | undefined> => {
      if (!targetItem) return undefined;
      const semStatus = semanticIndexManager.getStatusSync();
      if (semStatus.tier1ItemCount === 0) return undefined;
      const emb = await semanticIndexManager.embedTextsForLocalRerank([
        `${targetItem.title}. ${(targetItem.abstractText ?? "").slice(0, 600)}`,
      ]);
      const vec = emb?.vectors[0];
      return vec && vec.length > 0 ? vec : undefined;
    };

    switch (params.action) {
      case "like": {
        if (targetItem) {
          cache.positiveFeedback = cache.positiveFeedback.filter((e) => e.paperId !== params.paperId);
          const vec = await resolveFeedbackVector();
          cache.positiveFeedback.unshift(
            buildFeedbackEntryFromDigestItem(targetItem, { vector: vec }),
          );
          if (cache.positiveFeedback.length > MAX_FEEDBACK_HISTORY) {
            cache.positiveFeedback.length = MAX_FEEDBACK_HISTORY;
          }
        }
        break;
      }
      case "unlike": {
        cache.positiveFeedback = cache.positiveFeedback.filter((e) => e.paperId !== params.paperId);
        break;
      }
      case "dismiss": {
        if (targetItem) {
          cache.dismissedPapers = cache.dismissedPapers.filter((e) => e.paperId !== params.paperId);
          const vec =
            params.reason === "already_know" ? undefined : await resolveFeedbackVector();
          cache.dismissedPapers.unshift(
            buildFeedbackEntryFromDigestItem(targetItem, {
              reason: params.reason ?? "off_topic",
              vector: vec,
            }),
          );
          if (cache.dismissedPapers.length > MAX_FEEDBACK_HISTORY) {
            cache.dismissedPapers.length = MAX_FEEDBACK_HISTORY;
          }
        }
        cache.positiveFeedback = cache.positiveFeedback.filter((e) => e.paperId !== params.paperId);
        cache.bookmarkedPapers = cache.bookmarkedPapers.filter((b) => b.item.id !== params.paperId);
        break;
      }
      case "restore_dismissed": {
        cache.dismissedPapers = cache.dismissedPapers.filter((e) => e.paperId !== params.paperId);
        break;
      }
      case "bookmark": {
        if (targetItem) {
          cache.bookmarkedPapers = cache.bookmarkedPapers.filter(
            (b) => b.item.id !== params.paperId,
          );
          cache.bookmarkedPapers.unshift({
            item: { ...targetItem, bookmarked: true },
            savedAt: Date.now(),
          });
          if (cache.bookmarkedPapers.length > MAX_BOOKMARKS) {
            cache.bookmarkedPapers.length = MAX_BOOKMARKS;
          }
        }
        break;
      }
      case "unbookmark": {
        cache.bookmarkedPapers = cache.bookmarkedPapers.filter((b) => b.item.id !== params.paperId);
        break;
      }
    }

    if (cache.lastDigest) {
      const personaKeywords = config.personalization.useResearchPersona
        ? this.extractNonSensitivePersonaKeywords(config.watchedCollectionKeys)
        : undefined;
      cache.lastDigest = rerankDigestOffline(
        cache.lastDigest,
        config,
        cache.dismissedPapers,
        cache.positiveFeedback,
        cache.bookmarkedPapers,
        personaKeywords,
      );
    }

    await this.saveCache();
    await this.emitStatus();
    return this.getInitContext();
  }

  public async resetFeedback(
    scope: "all" | "dismissed" | "likes",
  ): Promise<FieldPulseInitContext> {
    const cache = await this.ensureCacheLoaded();
    const config = this.getConfig();
    if (scope === "all" || scope === "dismissed") {
      cache.dismissedPapers = [];
    }
    if (scope === "all" || scope === "likes") {
      cache.positiveFeedback = [];
    }
    if (cache.lastDigest) {
      const personaKeywords = config.personalization.useResearchPersona
        ? this.extractNonSensitivePersonaKeywords(config.watchedCollectionKeys)
        : undefined;
      cache.lastDigest = rerankDigestOffline(
        cache.lastDigest,
        config,
        cache.dismissedPapers,
        cache.positiveFeedback,
        cache.bookmarkedPapers,
        personaKeywords,
      );
    }
    await this.saveCache();
    await this.emitStatus();
    return this.getInitContext();
  }

  // ── OA PDF Import Bridge (Routes into Existing Library Mutation Approval Flow) ──

  public async proposeImport(items: FieldPulseDigestItem[]): Promise<{
    proposal?: ApprovalProposal;
    paperIds: string[];
    error?: string;
  }> {
    const cleanItems = items.slice(0, 10);
    if (cleanItems.length === 0) {
      return { paperIds: [], error: "No papers selected to import." };
    }
    const paperIds = cleanItems.map((i) => i.id);
    const res = await libraryMutationManager.proposeImportPapers({
      summary:
        cleanItems.length === 1
          ? `Import "${cleanItems[0]!.title}" into ${cleanItems[0]!.matchedCollectionName}`
          : `Import ${cleanItems.length} Field Pulse papers into matched Zotero collections`,
      papers: cleanItems.map((item) => ({
        doi: item.doi,
        title: item.title,
        authors: item.authors,
        year: item.year,
        venue: item.venue,
        abstractText: item.abstractText,
        url: item.url,
        openAccessPdfUrl: item.openAccessPdfUrl,
        collectionKey: item.matchedCollectionKey || undefined,
        collectionName: item.matchedCollectionName || undefined,
        reason: item.whyItMatters,
      })),
    });
    return {
      proposal: res.proposal,
      paperIds,
      error: res.error,
    };
  }

  public async markPapersImported(
    importedItemKeys: Record<string, string>,
  ): Promise<FieldPulseTasteMemorySummary> {
    const cache = await this.ensureCacheLoaded();
    const semStatus = semanticIndexManager.getStatusSync();
    let changed = false;
    for (const [paperId, itemKey] of Object.entries(importedItemKeys)) {
      const digestItem = cache.lastDigest?.items.find((i) => i.id === paperId);
      const bm = cache.bookmarkedPapers.find((b) => b.item.id === paperId);
      const sourceItem = digestItem ?? bm?.item;
      if (digestItem) {
        digestItem.importedItemKey = itemKey;
        digestItem.liked = true;
        changed = true;
      }
      if (bm) {
        bm.item.importedItemKey = itemKey;
        bm.item.liked = true;
        changed = true;
      }
      // Importing a paper is the strongest positive taste signal!
      if (sourceItem && !cache.positiveFeedback.some((e) => e.paperId === paperId)) {
        let vec: number[] | undefined;
        if (semStatus.tier1ItemCount > 0) {
          const emb = await semanticIndexManager.embedTextsForLocalRerank([
            `${sourceItem.title}. ${(sourceItem.abstractText ?? "").slice(0, 600)}`,
          ]);
          const firstVec = emb?.vectors[0];
          if (firstVec && firstVec.length > 0) vec = firstVec;
        }
        cache.positiveFeedback.unshift(buildFeedbackEntryFromDigestItem(sourceItem, { vector: vec }));
        if (cache.positiveFeedback.length > MAX_FEEDBACK_HISTORY) {
          cache.positiveFeedback.length = MAX_FEEDBACK_HISTORY;
        }
        changed = true;
      }
    }
    if (changed) {
      await this.saveCache();
      await this.emitStatus();
    }
    return summarizeTasteMemory(
      cache.positiveFeedback,
      cache.dismissedPapers,
      cache.bookmarkedPapers,
    );
  }

  public async revertPapersImported(paperIds: string[]): Promise<void> {
    const cache = await this.ensureCacheLoaded();
    const idSet = new Set(paperIds);
    let changed = false;
    if (cache.lastDigest) {
      for (const item of cache.lastDigest.items) {
        if (idSet.has(item.id) && item.importedItemKey) {
          delete item.importedItemKey;
          changed = true;
        }
      }
    }
    for (const bm of cache.bookmarkedPapers) {
      if (idSet.has(bm.item.id) && bm.item.importedItemKey) {
        delete bm.item.importedItemKey;
        changed = true;
      }
    }
    if (changed) {
      await this.saveCache();
      await this.emitStatus();
    }
  }

  // ── Opt-In Weekly Background Check Scheduler (OFF by Default!) ───────────────

  public startWeeklyScheduler(): void {
    this.stopWeeklyScheduler();
    const config = this.getConfig();
    if (!config.autoCheckEnabled || config.watchedCollectionKeys.length === 0) {
      return;
    }

    const runIfDue = async () => {
      try {
        const latestConfig = this.getConfig();
        const cache = await this.ensureCacheLoaded();
        if (!isWeeklyAutoCheckDue(latestConfig, cache.lastCheckedAt)) return;
        if (this.scanningCount > 0) return;
        logger.debug("Running opt-in Weekly Field Pulse background check…");
        await this.runScan({
          requestId: `auto-pulse-${Date.now()}`,
          silentBackground: true,
        });
      } catch (err) {
        logger.debug(`Weekly Field Pulse background check skipped: ${String(err)}`);
      }
    };

    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      void runIfDue();
    }, STARTUP_CHECK_DELAY_MS);

    this.periodicTimer = setInterval(() => {
      void runIfDue();
    }, PERIODIC_CHECK_INTERVAL_MS);
  }

  public refreshWeeklyScheduler(): void {
    this.startWeeklyScheduler();
  }

  public stopWeeklyScheduler(): void {
    if (this.startupTimer !== null) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.periodicTimer !== null) {
      clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
  }

  public destroy(): void {
    this.stopWeeklyScheduler();
    for (const ctrl of this.activeScans.values()) {
      ctrl.abort();
    }
    this.activeScans.clear();
    this.statusListeners.clear();
  }
}

export const fieldPulseManager = new FieldPulseManager();
