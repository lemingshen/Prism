/**
 * Host Citation & Related-Work Graph Manager (Epic 18: FR-18.2).
 *
 * - Orchestrates zero-key OpenAlex (primary), Semantic Scholar (fallback), and Crossref
 *   (DOI reference fallback) lookups with polite concurrency, exponential backoff, and
 *   AbortSignal cancellation.
 * - Enforces Privacy Guardrail (`NFR-4`): if any seed paper is protected (or metadata is
 *   ambiguous), fails closed to 100% offline `local_only` mode with zero network requests.
 * - Persists a device-local 7-day TTL cache at `<profileDir>/prism-cache/graph-cache.json`.
 * - Re-matches cached graphs against the live Zotero library so `inLibrary` status is always exact.
 */

import {
  buildGraphCacheKey,
  buildGraphFromExternalNeighborhood,
  buildLocalLibraryCitationGraph,
  CITATION_GRAPH_CACHE_TTL_MS,
  CITATION_GRAPH_DEFAULT_MAX_NODES,
  CITATION_GRAPH_MAX_SEEDS,
  computeTitleSimilarity,
  createEmptyGraphCacheStore,
  extractArxivId,
  getFreshGraphCacheEntry,
  normalizeCrossrefWork,
  normalizeGraphDoi,
  normalizeOpenAlexId,
  normalizeOpenAlexWork,
  normalizePmid,
  normalizeSemanticScholarPaper,
  parseGraphCacheStore,
  putGraphCacheEntry,
  refreshGraphLibraryMembership,
  type CitationGraphCacheStore,
  type ExternalSeedNeighborhood,
  type ExternalWorkRecord,
  type LocalLibraryPaperRecord,
} from "../core/citationGraph";
import type {
  CitationGraphCatalogSnapshot,
  CitationGraphCollectionOption,
  CitationGraphData,
  CitationGraphMode,
  CitationGraphSeedCandidate,
  PrismPaperBrief,
  ProviderProfile,
} from "../core/types";
import { detectReadingContext } from "./contextDetector";
import { logger } from "./logger";
import { paperBriefManager } from "./paperBriefManager";
import { evaluatePrivacyForZoteroTargets } from "./privacyGuardHost";
import { formatZoteroError, getLocalProfileDir } from "./zoteroDbHelpers";

const GRAPH_CACHE_FILENAME = "graph-cache.json";
const MAX_CONCURRENT_REQUESTS = 3;
const POLITE_EMAIL = "prism-plugin@users.noreply.github.com";
const POLITE_USER_AGENT =
  `ZoteroPrism/1.5 (https://github.com/lemingshen/Prism; mailto:${POLITE_EMAIL})`;
const OPENALEX_MAILTO_PARAM = `&mailto=${encodeURIComponent(POLITE_EMAIL)}`;
const OPENALEX_WORK_SELECT =
  "id,ids,doi,title,display_name,publication_year,cited_by_count,referenced_works_count,referenced_works,related_works,primary_location,best_oa_location,open_access,authorships,abstract_inverted_index";
const OPENALEX_NODE_SELECT =
  "id,ids,doi,title,display_name,publication_year,cited_by_count,referenced_works_count,referenced_works,primary_location,best_oa_location,open_access,authorships,abstract_inverted_index";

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

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new Error("Aborted"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function extractYearFromItem(item: Zotero.Item): number | undefined {
  const raw = String(item.getField?.("year") || item.getField?.("date") || "").trim();
  const m = raw.match(/\b(18|19|20)\d{2}\b/);
  return m?.[0] ? Number(m[0]) : undefined;
}

function extractAuthorsFromItem(item: Zotero.Item): string[] {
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
    .slice(0, 12);
}

function formatCompactAuthors(authors: string[]): string {
  if (authors.length === 0) return "";
  const firstLast = (a: string) => {
    const parts = a.trim().split(/\s+/);
    return parts[parts.length - 1] || a;
  };
  if (authors.length === 1) return firstLast(authors[0]!);
  if (authors.length === 2) return `${firstLast(authors[0]!)} & ${firstLast(authors[1]!)}`;
  return `${firstLast(authors[0]!)} et al.`;
}

function extractCitedHintsFromExtra(extra: string): {
  citedDois: string[];
  citedArxivIds: string[];
} {
  const citedDois = new Set<string>();
  const citedArxivIds = new Set<string>();
  if (!extra) return { citedDois: [], citedArxivIds: [] };
  const doiMatches = extra.match(/10\.\d{4,9}\/[^\s<>"',;)\]]+/gi) ?? [];
  for (const m of doiMatches) {
    const norm = normalizeGraphDoi(m);
    if (norm) citedDois.add(norm);
  }
  const arxivMatches =
    extra.match(/(?:arxiv[:/\s.]+|arxiv\.org\/(?:abs|pdf)\/)(\d{4}\.\d{4,5})/gi) ?? [];
  for (const m of arxivMatches) {
    const id = extractArxivId(m);
    if (id) citedArxivIds.add(id);
  }
  return {
    citedDois: Array.from(citedDois),
    citedArxivIds: Array.from(citedArxivIds),
  };
}

function isAbortError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error && (err.name === "AbortError" || err.message === "Aborted")) {
    return true;
  }
  return String(err).toLowerCase().includes("abort");
}

class CitationGraphManager {
  private cacheStore: CitationGraphCacheStore | null = null;
  private cacheLoadPromise: Promise<CitationGraphCacheStore> | null = null;
  private cacheWriteSeq: Promise<void> = Promise.resolve();
  private activeBuilds = new Map<string, AbortController>();

  // Polite global HTTP concurrency queue (max 3 simultaneous requests)
  private inFlightRequests = 0;
  private readonly requestWaiters: Array<() => void> = [];

  private getCacheFilePath(): string | null {
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!pathUtils || !profileDir) return null;
    return pathUtils.join(profileDir, "prism-cache", GRAPH_CACHE_FILENAME);
  }

  private async ensureCacheLoaded(): Promise<CitationGraphCacheStore> {
    if (this.cacheStore) return this.cacheStore;
    if (this.cacheLoadPromise) return this.cacheLoadPromise;

    this.cacheLoadPromise = (async () => {
      const io = getIoUtils();
      const filePath = this.getCacheFilePath();
      if (!io || !filePath) {
        this.cacheStore = createEmptyGraphCacheStore();
        return this.cacheStore;
      }
      try {
        if (await io.exists(filePath)) {
          const raw = await io.readUTF8(filePath);
          this.cacheStore = parseGraphCacheStore(JSON.parse(raw));
          return this.cacheStore;
        }
      } catch (err) {
        logger.debug(`Failed reading graph-cache.json; starting fresh: ${formatZoteroError(err)}`);
      }
      this.cacheStore = createEmptyGraphCacheStore();
      return this.cacheStore;
    })();

    try {
      return await this.cacheLoadPromise;
    } finally {
      this.cacheLoadPromise = null;
    }
  }

  private schedulePersistCache(store: CitationGraphCacheStore): void {
    const io = getIoUtils();
    const pathUtils = getPathUtils();
    const profileDir = getLocalProfileDir();
    if (!io || !pathUtils || !profileDir) return;

    const dir = pathUtils.join(profileDir, "prism-cache");
    const filePath = pathUtils.join(dir, GRAPH_CACHE_FILENAME);
    const serialized = JSON.stringify(store);
    this.cacheWriteSeq = this.cacheWriteSeq
      .then(async () => {
        await io.makeDirectory(dir, { ignoreExisting: true, createAncestors: true });
        await io.writeUTF8(filePath, serialized);
      })
      .catch((err) => {
        logger.debug(`Failed persisting graph-cache.json: ${formatZoteroError(err)}`);
      });
  }

  private async withRequestSlot<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) throw new Error("Aborted");
    if (this.inFlightRequests >= MAX_CONCURRENT_REQUESTS) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const idx = this.requestWaiters.indexOf(onReady);
          if (idx >= 0) this.requestWaiters.splice(idx, 1);
          reject(new Error("Aborted"));
        };
        const onReady = () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        };
        this.requestWaiters.push(onReady);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    this.inFlightRequests += 1;
    try {
      return await fn();
    } finally {
      this.inFlightRequests -= 1;
      const next = this.requestWaiters.shift();
      if (next) next();
    }
  }

  private async politeGetJson(
    url: string,
    signal?: AbortSignal,
    timeoutMs = 12_000,
  ): Promise<{ ok: boolean; status: number; data: unknown }> {
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      if (signal?.aborted) throw new Error("Aborted");
      let result: { status: number; text: string; retryAfter: string | null } | null = null;
      let transientError = false;
      try {
        result = await this.withRequestSlot(async () => {
          const headers: Record<string, string> = {
            Accept: "application/json",
            "User-Agent": POLITE_USER_AGENT,
          };
          const zoteroHttp =
            typeof Zotero !== "undefined"
              ? (
                  Zotero as unknown as {
                    HTTP?: {
                      request?: (
                        method: string,
                        u: string,
                        opts: Record<string, unknown>,
                      ) => Promise<{
                        status: number;
                        responseText?: string;
                        getResponseHeader?: (name: string) => string | null;
                      }>;
                    };
                  }
                ).HTTP
              : undefined;

          if (zoteroHttp && typeof zoteroHttp.request === "function") {
            const reqPromise = zoteroHttp.request("GET", url, {
              headers,
              timeout: timeoutMs,
              noCache: false,
              successCodes: false,
            });
            const res = signal
              ? await new Promise<Awaited<typeof reqPromise>>((resolve, reject) => {
                  if (signal.aborted) {
                    reject(new Error("Aborted"));
                    return;
                  }
                  const onAbort = () => reject(new Error("Aborted"));
                  signal.addEventListener("abort", onAbort, { once: true });
                  reqPromise.then(
                    (val) => {
                      signal.removeEventListener("abort", onAbort);
                      resolve(val);
                    },
                    (err) => {
                      signal.removeEventListener("abort", onAbort);
                      reject(err);
                    },
                  );
                })
              : await reqPromise;
            const status = Number(res?.status ?? 0);
            const retryAfter = res?.getResponseHeader?.("Retry-After") ?? null;
            const text = typeof res?.responseText === "string" ? res.responseText : "";
            return { status, text, retryAfter };
          }

          const resp = await fetch(url, { method: "GET", headers, signal });
          const text = await resp.text();
          return {
            status: resp.status,
            text,
            retryAfter: resp.headers.get("Retry-After"),
          };
        }, signal);
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) {
          throw new Error("Aborted", { cause: err });
        }
        transientError = true;
      }

      if (result && result.status >= 200 && result.status < 300) {
        try {
          return { ok: true, status: result.status, data: JSON.parse(result.text) };
        } catch {
          return { ok: false, status: result.status, data: null };
        }
      }

      const retryableStatus = result
        ? result.status === 429 || result.status === 503 || result.status === 502 || result.status === 0
        : transientError;
      if (retryableStatus && attempt + 1 < maxAttempts) {
        const retrySec = Number(result?.retryAfter ?? "");
        const backoffMs =
          Number.isFinite(retrySec) && retrySec > 0
            ? Math.min(4_500, retrySec * 1_000)
            : 650 * Math.pow(2, attempt);
        await sleepWithAbort(backoffMs, signal);
        continue;
      }

      return { ok: false, status: result?.status ?? 0, data: null };
    }
    return { ok: false, status: 0, data: null };
  }

  private buildCollectionPathMap(libraryID: number): {
    byId: Map<number, Zotero.Collection>;
    byKey: Map<string, CitationGraphCollectionOption>;
    ordered: CitationGraphCollectionOption[];
  } {
    const byId = new Map<number, Zotero.Collection>();
    const byKey = new Map<string, CitationGraphCollectionOption>();
    const ordered: CitationGraphCollectionOption[] = [];
    if (typeof Zotero === "undefined") return { byId, byKey, ordered };

    try {
      const cols = Zotero.Collections.getByLibrary(libraryID, true) ?? [];
      for (const c of cols) {
        if (c && !c.deleted) byId.set(c.id, c);
      }

      const resolvePath = (col: Zotero.Collection): string => {
        const names: string[] = [];
        let cur: Zotero.Collection | undefined = col;
        let guard = 0;
        while (cur && guard < 12) {
          names.unshift(cur.name);
          cur = typeof cur.parentID === "number" ? byId.get(cur.parentID) : undefined;
          guard += 1;
        }
        return names.join(" / ");
      };

      for (const col of byId.values()) {
        const parentCol =
          typeof col.parentID === "number" ? byId.get(col.parentID) : undefined;
        let itemCount = 0;
        try {
          itemCount = (col.getChildItems?.(true) ?? []).length;
        } catch {
          itemCount = 0;
        }
        const entry: CitationGraphCollectionOption = {
          key: col.key,
          name: col.name,
          parentKey: parentCol?.key ?? null,
          path: resolvePath(col),
          itemCount,
        };
        byKey.set(col.key, entry);
        ordered.push(entry);
      }
      ordered.sort((a, b) => a.path.localeCompare(b.path));
    } catch (err) {
      logger.debug(`Failed building collection map for graph: ${formatZoteroError(err)}`);
    }
    return { byId, byKey, ordered };
  }

  private itemToLocalRecord(
    item: Zotero.Item,
    colById: Map<number, Zotero.Collection>,
  ): LocalLibraryPaperRecord {
    const title = String(item.getField?.("title") ?? "").trim() || "Untitled paper";
    const authors = extractAuthorsFromItem(item);
    const year = extractYearFromItem(item);
    const venue = String(
      item.getField?.("publicationTitle") ||
        item.getField?.("proceedingsTitle") ||
        item.getField?.("conferenceName") ||
        item.getField?.("bookTitle") ||
        item.getField?.("repository") ||
        "",
    ).trim() || undefined;
    const rawDoi = String(item.getField?.("DOI") ?? "").trim();
    const rawUrl = String(item.getField?.("url") ?? "").trim();
    const extra = String(item.getField?.("extra") ?? "");
    const doi =
      normalizeGraphDoi(rawDoi) ??
      normalizeGraphDoi(extra.match(/DOI:\s*([^\s]+)/i)?.[1]);
    const arxivId =
      extractArxivId(extra) ?? extractArxivId(rawDoi) ?? extractArxivId(rawUrl);
    const pmid = normalizePmid(extra.match(/PMID:\s*(\d+)/i)?.[1]) ?? normalizePmid(rawUrl);
    const abstractText = String(item.getField?.("abstractNote") ?? "").trim() || undefined;
    const tags = ((item.getTags?.() ?? []) as Array<{ tag?: string }>)
      .map((t) => String(t?.tag ?? "").trim())
      .filter(Boolean);

    const colIds = (item.getCollections?.() ?? []) as number[];
    const collectionKeys: string[] = [];
    const collectionNames: string[] = [];
    for (const cid of colIds) {
      const col = colById.get(cid);
      if (col) {
        collectionKeys.push(col.key);
        collectionNames.push(col.name);
      }
    }

    const { citedDois, citedArxivIds } = extractCitedHintsFromExtra(extra);
    // Avoid self-citation hints from the item's own DOI/arXiv inside `extra`
    const filteredCitedDois = citedDois.filter((d) => d !== doi);
    const filteredCitedArxiv = citedArxivIds.filter((a) => a !== arxivId);

    return {
      itemKey: item.key,
      libraryID: item.libraryID,
      title,
      authors,
      year,
      venue,
      doi,
      arxivId,
      pmid,
      abstractText,
      url: rawUrl || (doi ? `https://doi.org/${doi}` : undefined),
      tags,
      collectionKeys,
      collectionNames,
      citedDois: filteredCitedDois.length > 0 ? filteredCitedDois : undefined,
      citedArxivIds: filteredCitedArxiv.length > 0 ? filteredCitedArxiv : undefined,
    };
  }

  /**
   * Reads regular Zotero items in the target library with cooperative yielding every 120 items
   * so building a citation graph never freezes Gecko on large libraries.
   */
  public async readLocalLibraryRecords(
    libraryID?: number,
    signal?: AbortSignal,
  ): Promise<{
    records: LocalLibraryPaperRecord[];
    byKey: Map<string, LocalLibraryPaperRecord>;
    colById: Map<number, Zotero.Collection>;
  }> {
    if (typeof Zotero === "undefined") {
      return { records: [], byKey: new Map(), colById: new Map() };
    }
    const libId = libraryID ?? Zotero.Libraries.userLibraryID;
    const { byId: colById } = this.buildCollectionPathMap(libId);
    const itemsApi = Zotero.Items as unknown as {
      getAll?: (
        libId: number,
        onlyTopLevel?: boolean,
        includeDeleted?: boolean,
        asIDs?: boolean,
      ) => Promise<Array<Zotero.Item | number>>;
    };
    const rawItems =
      typeof itemsApi?.getAll === "function" ? await itemsApi.getAll(libId, true, false, false) : [];
    const records: LocalLibraryPaperRecord[] = [];
    const byKey = new Map<string, LocalLibraryPaperRecord>();

    for (let i = 0; i < rawItems.length; i += 1) {
      if (i > 0 && i % 120 === 0) {
        if (signal?.aborted) throw new Error("Aborted");
        await yieldToMainThread();
      }
      const entry = rawItems[i];
      const item = typeof entry === "number" ? Zotero.Items.get(entry) : entry;
      if (!item || typeof item !== "object" || item.deleted || !item.isRegularItem?.()) continue;
      const rec = this.itemToLocalRecord(item, colById);
      records.push(rec);
      byKey.set(rec.itemKey, rec);
    }

    return { records, byKey, colById };
  }

  /**
   * Builds the seed & collection picker catalog for the standalone Citation Graph window.
   */
  public async buildCatalogSnapshot(
    win: Window,
    preset?: {
      seedItemKeys?: string[];
      collectionKey?: string;
      selectionMode?: "selected" | "active" | "collection";
    },
  ): Promise<{ catalog: CitationGraphCatalogSnapshot; initialSeedItemKeys: string[] }> {
    const ctx = detectReadingContext(win, { includeViewportPassage: false });
    const libraryID =
      ctx.libraryID ??
      (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
    const { ordered: collections, byId: colById } = this.buildCollectionPathMap(libraryID);

    const selectedKeys: string[] = [];
    try {
      const zoteroPane = (win as unknown as { ZoteroPane?: { getSelectedItems?: () => Zotero.Item[] } })
        .ZoteroPane;
      const rawSel = zoteroPane?.getSelectedItems?.() ?? [];
      for (const raw of rawSel) {
        if (!raw || raw.deleted) continue;
        const reg =
          raw.isRegularItem?.()
            ? raw
            : raw.parentItem?.isRegularItem?.()
              ? raw.parentItem
              : null;
        if (reg?.key && !selectedKeys.includes(reg.key)) {
          selectedKeys.push(reg.key);
          if (selectedKeys.length >= CITATION_GRAPH_MAX_SEEDS) break;
        }
      }
    } catch {
      // Ignore selection lookup errors
    }

    const activeItemKey = ctx.itemKey || selectedKeys[0];
    const activeCollectionKey = preset?.collectionKey || ctx.collectionKey || undefined;

    // Resolve initial seeds cleanly (explicit preset -> collection items -> selected -> active paper)
    let initialSeedItemKeys: string[] = [];
    if (preset?.seedItemKeys && preset.seedItemKeys.length > 0) {
      initialSeedItemKeys = Array.from(new Set(preset.seedItemKeys)).slice(
        0,
        CITATION_GRAPH_MAX_SEEDS,
      );
    } else if (
      (preset?.selectionMode === "collection" || preset?.collectionKey) &&
      activeCollectionKey &&
      typeof Zotero !== "undefined"
    ) {
      try {
        const col = Zotero.Collections.getByLibraryAndKey(libraryID, activeCollectionKey);
        const childItems = col ? (col.getChildItems?.(false) ?? []) : [];
        for (const it of childItems) {
          if (it && !it.deleted && it.isRegularItem?.() && it.key) {
            initialSeedItemKeys.push(it.key);
            if (initialSeedItemKeys.length >= CITATION_GRAPH_MAX_SEEDS) break;
          }
        }
      } catch {
        // Fallback below
      }
    }

    if (initialSeedItemKeys.length === 0) {
      if (preset?.selectionMode === "active" && activeItemKey) {
        initialSeedItemKeys = [activeItemKey];
      } else if (selectedKeys.length > 0) {
        initialSeedItemKeys = selectedKeys.slice(0, CITATION_GRAPH_MAX_SEEDS);
      } else if (activeItemKey) {
        initialSeedItemKeys = [activeItemKey];
      }
    }

    const { records } = await this.readLocalLibraryRecords(libraryID);
    const prioritySet = new Set([...initialSeedItemKeys, ...selectedKeys]);
    const sorted = [...records].sort((a, b) => {
      const pa = prioritySet.has(a.itemKey) ? 1 : 0;
      const pb = prioritySet.has(b.itemKey) ? 1 : 0;
      if (pb !== pa) return pb - pa;
      const ca = activeCollectionKey && a.collectionKeys?.includes(activeCollectionKey) ? 1 : 0;
      const cb = activeCollectionKey && b.collectionKeys?.includes(activeCollectionKey) ? 1 : 0;
      if (cb !== ca) return cb - ca;
      return (b.year ?? 0) - (a.year ?? 0) || a.title.localeCompare(b.title);
    });

    const seedCandidates: CitationGraphSeedCandidate[] = sorted.slice(0, 400).map((r) => ({
      itemKey: r.itemKey,
      title: r.title,
      authors: formatCompactAuthors(r.authors),
      year: r.year,
      venue: r.venue,
      hasDoi: Boolean(r.doi || r.arxivId || r.pmid),
      collectionKeys: r.collectionKeys ?? [],
    }));

    // Keep unused variable lint clean if needed
    void colById;

    return {
      catalog: {
        libraryID,
        selectedItemKeys: selectedKeys,
        activeItemKey,
        activeCollectionKey,
        collections,
        seedCandidates,
      },
      initialSeedItemKeys,
    };
  }

  public cancelBuild(requestId: string): void {
    const ctrl = this.activeBuilds.get(requestId);
    if (ctrl) {
      try {
        ctrl.abort();
      } catch {
        // Ignore abort errors
      }
      this.activeBuilds.delete(requestId);
    }
  }

  public cancelAllBuilds(): void {
    for (const ctrl of this.activeBuilds.values()) {
      try {
        ctrl.abort();
      } catch {
        // Ignore
      }
    }
    this.activeBuilds.clear();
  }

  /**
   * Fetches a single OpenAlex work by DOI, arXiv DOI, PMID, or verified title search.
   */
  private async resolveOpenAlexSeedWork(
    seed: LocalLibraryPaperRecord,
    signal?: AbortSignal,
  ): Promise<ExternalWorkRecord | null> {
    const doi = normalizeGraphDoi(seed.doi);
    const arxiv = extractArxivId(seed.arxivId) ?? extractArxivId(seed.url);
    const pmid = normalizePmid(seed.pmid);

    const lookupUrls: string[] = [];
    if (doi) {
      lookupUrls.push(
        `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}?select=${OPENALEX_WORK_SELECT}${OPENALEX_MAILTO_PARAM}`,
      );
    }
    if (arxiv && (!doi || !doi.includes(arxiv))) {
      lookupUrls.push(
        `https://api.openalex.org/works/https://doi.org/10.48550/arXiv.${encodeURIComponent(arxiv)}?select=${OPENALEX_WORK_SELECT}${OPENALEX_MAILTO_PARAM}`,
      );
    }
    if (pmid) {
      lookupUrls.push(
        `https://api.openalex.org/works/pmid:${encodeURIComponent(pmid)}?select=${OPENALEX_WORK_SELECT}${OPENALEX_MAILTO_PARAM}`,
      );
    }

    for (const url of lookupUrls) {
      const res = await this.politeGetJson(url, signal);
      if (res.ok && res.data) {
        const work = normalizeOpenAlexWork(res.data);
        if (work) return work;
      }
    }

    // Verified title search fallback when paper has no DOI/arXiv/PMID
    if (seed.title && seed.title.length >= 8) {
      const searchUrl = `https://api.openalex.org/works?search=${encodeURIComponent(seed.title)}&per-page=4&select=${OPENALEX_WORK_SELECT}${OPENALEX_MAILTO_PARAM}`;
      const res = await this.politeGetJson(searchUrl, signal);
      if (res.ok && res.data && typeof res.data === "object") {
        const results = (res.data as { results?: unknown[] }).results;
        if (Array.isArray(results)) {
          for (const raw of results) {
            const candidate = normalizeOpenAlexWork(raw);
            if (!candidate) continue;
            const sim = computeTitleSimilarity(seed.title, candidate.title);
            const yearOk =
              !seed.year || !candidate.year || Math.abs(seed.year - candidate.year) <= 1;
            if (sim >= 0.78 && yearOk) {
              return candidate;
            }
          }
        }
      }
    }
    return null;
  }

  private async fetchOpenAlexWorksByIds(
    oaIds: string[],
    signal?: AbortSignal,
    maxIds = 45,
  ): Promise<ExternalWorkRecord[]> {
    const unique = Array.from(
      new Set(oaIds.map((id) => normalizeOpenAlexId(id)).filter((id): id is string => Boolean(id))),
    ).slice(0, maxIds);
    if (unique.length === 0) return [];

    const out: ExternalWorkRecord[] = [];
    // OpenAlex supports up to 50 pipe-delimited IDs per `filter=openalex:` query
    for (let i = 0; i < unique.length; i += 45) {
      const batch = unique.slice(i, i + 45);
      const url = `https://api.openalex.org/works?filter=openalex:${batch.join("|")}&per-page=${batch.length}&select=${OPENALEX_NODE_SELECT}${OPENALEX_MAILTO_PARAM}`;
      const res = await this.politeGetJson(url, signal);
      if (res.ok && res.data && typeof res.data === "object") {
        const results = (res.data as { results?: unknown[] }).results;
        if (Array.isArray(results)) {
          for (const raw of results) {
            const work = normalizeOpenAlexWork(raw);
            if (work) out.push(work);
          }
        }
      }
    }
    return out;
  }

  private async fetchOpenAlexReferences(
    openAlexId: string,
    fallbackRefIds: string[],
    limit: number,
    signal?: AbortSignal,
  ): Promise<ExternalWorkRecord[]> {
    // `filter=cited_by:<W...>&sort=cited_by_count:desc` surfaces the highest-impact foundational references in 1 call
    const url =
      `https://api.openalex.org/works?filter=cited_by:${encodeURIComponent(openAlexId)}` +
      `&sort=cited_by_count:desc&per-page=${Math.min(50, Math.max(5, limit))}` +
      `&select=${OPENALEX_NODE_SELECT}${OPENALEX_MAILTO_PARAM}`;
    const res = await this.politeGetJson(url, signal);
    if (res.ok && res.data && typeof res.data === "object") {
      const results = (res.data as { results?: unknown[] }).results;
      if (Array.isArray(results) && results.length > 0) {
        const normalized = results
          .map((r) => normalizeOpenAlexWork(r))
          .filter((w): w is ExternalWorkRecord => Boolean(w));
        if (normalized.length > 0) return normalized;
      }
    }
    if (fallbackRefIds.length > 0) {
      return this.fetchOpenAlexWorksByIds(fallbackRefIds, signal, limit);
    }
    return [];
  }

  private async fetchOpenAlexCitations(
    openAlexId: string,
    limit: number,
    signal?: AbortSignal,
  ): Promise<ExternalWorkRecord[]> {
    const url =
      `https://api.openalex.org/works?filter=cites:${encodeURIComponent(openAlexId)}` +
      `&sort=cited_by_count:desc&per-page=${Math.min(50, Math.max(5, limit))}` +
      `&select=${OPENALEX_NODE_SELECT}${OPENALEX_MAILTO_PARAM}`;
    const res = await this.politeGetJson(url, signal);
    if (!res.ok || !res.data || typeof res.data !== "object") return [];
    const results = (res.data as { results?: unknown[] }).results;
    if (!Array.isArray(results)) return [];
    return results
      .map((r) => normalizeOpenAlexWork(r))
      .filter((w): w is ExternalWorkRecord => Boolean(w));
  }

  private async fetchSemanticScholarNeighborhood(
    seed: LocalLibraryPaperRecord,
    mode: Exclude<CitationGraphMode, "local_only">,
    perSideLimit: number,
    signal?: AbortSignal,
  ): Promise<ExternalSeedNeighborhood | null> {
    const doi = normalizeGraphDoi(seed.doi);
    const arxiv = extractArxivId(seed.arxivId) ?? extractArxivId(seed.url);
    const pmid = normalizePmid(seed.pmid);

    const paperFields =
      "paperId,title,year,authors,venue,citationCount,referenceCount,url,externalIds,openAccessPdf,abstract";
    const nestedFields =
      "paperId,title,year,authors,venue,citationCount,url,externalIds,openAccessPdf";
    const fullFields = `${paperFields},references.${nestedFields.replace(/,/g, ",references.")},citations.${nestedFields.replace(/,/g, ",citations.")}`;

    const idQueries: string[] = [];
    if (doi) idQueries.push(`DOI:${encodeURIComponent(doi)}`);
    if (arxiv) idQueries.push(`ARXIV:${encodeURIComponent(arxiv)}`);
    if (pmid) idQueries.push(`PMID:${encodeURIComponent(pmid)}`);

    let rawPaper: Record<string, unknown> | null = null;

    for (const paperIdQuery of idQueries) {
      const res = await this.politeGetJson(
        `https://api.semanticscholar.org/graph/v1/paper/${paperIdQuery}?fields=${encodeURIComponent(fullFields)}`,
        signal,
      );
      if (res.ok && res.data && typeof res.data === "object") {
        rawPaper = res.data as Record<string, unknown>;
        break;
      }
    }

    if (!rawPaper && seed.title && seed.title.length >= 8) {
      const searchRes = await this.politeGetJson(
        `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(seed.title)}&limit=3&fields=${encodeURIComponent(paperFields)}`,
        signal,
      );
      if (searchRes.ok && searchRes.data && typeof searchRes.data === "object") {
        const list = (searchRes.data as { data?: unknown[] }).data;
        if (Array.isArray(list)) {
          for (const item of list) {
            const cand = normalizeSemanticScholarPaper(item);
            if (!cand?.semanticScholarId) continue;
            const sim = computeTitleSimilarity(seed.title, cand.title);
            const yearOk = !seed.year || !cand.year || Math.abs(seed.year - cand.year) <= 1;
            if (sim >= 0.78 && yearOk) {
              const detailRes = await this.politeGetJson(
                `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(cand.semanticScholarId)}?fields=${encodeURIComponent(fullFields)}`,
                signal,
              );
              if (detailRes.ok && detailRes.data && typeof detailRes.data === "object") {
                rawPaper = detailRes.data as Record<string, unknown>;
              }
              break;
            }
          }
        }
      }
    }

    if (!rawPaper) return null;
    const seedWork = normalizeSemanticScholarPaper(rawPaper);
    if (!seedWork) return null;

    const references = (Array.isArray(rawPaper.references) ? rawPaper.references : [])
      .map((r) => normalizeSemanticScholarPaper(r))
      .filter((w): w is ExternalWorkRecord => Boolean(w))
      .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
      .slice(0, perSideLimit);

    const citations = (Array.isArray(rawPaper.citations) ? rawPaper.citations : [])
      .map((c) => normalizeSemanticScholarPaper(c))
      .filter((w): w is ExternalWorkRecord => Boolean(w))
      .sort((a, b) => (b.citationCount ?? 0) - (a.citationCount ?? 0))
      .slice(0, perSideLimit);

    let related: ExternalWorkRecord[] = [];
    if (mode === "co_citation_related" && seedWork.semanticScholarId) {
      const recRes = await this.politeGetJson(
        `https://api.semanticscholar.org/recommendations/v1/papers/forpaper/${encodeURIComponent(seedWork.semanticScholarId)}?limit=${Math.min(25, perSideLimit)}&fields=${encodeURIComponent(nestedFields)}`,
        signal,
      );
      if (recRes.ok && recRes.data && typeof recRes.data === "object") {
        const recs = (recRes.data as { recommendedPapers?: unknown[] }).recommendedPapers;
        if (Array.isArray(recs)) {
          related = recs
            .map((r) => normalizeSemanticScholarPaper(r))
            .filter((w): w is ExternalWorkRecord => Boolean(w));
        }
      }
    }

    return {
      seedItemKey: seed.itemKey,
      seedWork,
      references,
      citations,
      related,
    };
  }

  private async fetchCrossrefReferencesFallback(
    seed: LocalLibraryPaperRecord,
    perSideLimit: number,
    signal?: AbortSignal,
  ): Promise<ExternalSeedNeighborhood | null> {
    const doi = normalizeGraphDoi(seed.doi);
    if (!doi) return null;
    const res = await this.politeGetJson(
      `https://api.crossref.org/works/${encodeURIComponent(doi)}`,
      signal,
    );
    if (!res.ok || !res.data) return null;
    const { work, references } = normalizeCrossrefWork(res.data);
    if (!work && references.length === 0) return null;
    return {
      seedItemKey: seed.itemKey,
      seedWork: work,
      references: references.slice(0, perSideLimit),
      citations: [],
      related: [],
    };
  }

  private async fetchExternalSeedNeighborhood(
    seed: LocalLibraryPaperRecord,
    mode: Exclude<CitationGraphMode, "local_only">,
    perSideLimit: number,
    signal?: AbortSignal,
  ): Promise<ExternalSeedNeighborhood> {
    // 1. OpenAlex primary
    const oaSeed = await this.resolveOpenAlexSeedWork(seed, signal);
    if (oaSeed?.openAlexId) {
      const refIds = (oaSeed.referencedOpenAlexIds ?? []).slice(0, perSideLimit);
      const relatedCap =
        mode === "co_citation_related"
          ? Math.min(25, perSideLimit)
          : Math.min(10, perSideLimit);
      const relatedIds = (oaSeed.relatedOpenAlexIds ?? []).slice(0, relatedCap);

      const [references, citations, related] = await Promise.all([
        this.fetchOpenAlexReferences(oaSeed.openAlexId, refIds, perSideLimit, signal),
        this.fetchOpenAlexCitations(oaSeed.openAlexId, perSideLimit, signal),
        relatedIds.length > 0
          ? this.fetchOpenAlexWorksByIds(relatedIds, signal, relatedCap)
          : Promise.resolve([]),
      ]);

      if (references.length > 0 || citations.length > 0 || related.length > 0) {
        return {
          seedItemKey: seed.itemKey,
          seedWork: oaSeed,
          references,
          citations,
          related,
        };
      }
    }

    // 2. Semantic Scholar fallback
    const s2 = await this.fetchSemanticScholarNeighborhood(seed, mode, perSideLimit, signal);
    if (s2 && (s2.references.length > 0 || s2.citations.length > 0 || s2.related.length > 0)) {
      return s2;
    }

    // 3. Crossref DOI references fallback
    const cr = await this.fetchCrossrefReferencesFallback(seed, perSideLimit, signal);
    if (cr) {
      return {
        ...cr,
        seedWork: oaSeed ?? s2?.seedWork ?? cr.seedWork,
      };
    }

    return {
      seedItemKey: seed.itemKey,
      seedWork: oaSeed ?? s2?.seedWork ?? null,
      references: [],
      citations: [],
      related: [],
    };
  }

  /**
   * Builds (or retrieves from 7-day TTL cache) the interactive citation & related-work graph.
   */
  public async buildGraph(params: {
    requestId: string;
    seedItemKeys: string[];
    mode: CitationGraphMode;
    libraryID?: number;
    forceRefresh?: boolean;
    maxNodes?: number;
    onProgress?: (phase: string, completed: number, total: number, detail?: string) => void;
  }): Promise<CitationGraphData> {
    const controller = new AbortController();
    this.activeBuilds.set(params.requestId, controller);
    const { signal } = controller;

    try {
      const libId =
        params.libraryID ??
        (typeof Zotero !== "undefined" ? Zotero.Libraries.userLibraryID : 1);
      const requestedKeys = Array.from(new Set(params.seedItemKeys.filter(Boolean))).slice(
        0,
        CITATION_GRAPH_MAX_SEEDS,
      );
      if (requestedKeys.length === 0) {
        throw new Error("Select at least one paper in Zotero to build a citation graph.");
      }

      params.onProgress?.("scanning_library", 0, requestedKeys.length + 1);
      const { records: libraryItems, byKey } = await this.readLocalLibraryRecords(libId, signal);
      const seeds = requestedKeys
        .map((k) => byKey.get(k))
        .filter((r): r is LocalLibraryPaperRecord => Boolean(r));
      if (seeds.length === 0) {
        throw new Error("Selected seed paper(s) could not be found in this Zotero library.");
      }

      let effectiveMode: CitationGraphMode = params.mode;
      let privacyForcedLocal = false;
      let privacyReason: string | undefined;

      // Enforce Fail-Closed Privacy Guardrail (NFR-4): protected items never send titles/DOIs to external APIs
      if (effectiveMode !== "local_only") {
        const syntheticCloudProfile: ProviderProfile = {
          id: "prism-citation-graph-cloud",
          name: "Academic Citation Graph APIs",
          category: "other",
          apiStyle: "openai",
          baseUrl: "https://api.openalex.org",
          model: "openalex",
        };
        const privacyRes = await evaluatePrivacyForZoteroTargets({
          profile: syntheticCloudProfile,
          itemKeys: seeds.map((s) => s.itemKey),
          libraryID: libId,
        });
        if (!privacyRes.decision.allowed) {
          effectiveMode = "local_only";
          privacyForcedLocal = true;
          const matchedTitles = privacyRes.decision.matches
            .map((m) => m.title || m.itemKey)
            .slice(0, 2)
            .join(", ");
          privacyReason =
            privacyRes.decision.reason === "metadata_ambiguous"
              ? "Privacy Guardrail switched to Local Library Only because item metadata could not be verified."
              : `Privacy Guardrail switched to Local Library Only to protect confidential item(s): ${matchedTitles}.`;
        }
      }

      // 100% Offline Local Library Only mode
      if (effectiveMode === "local_only") {
        params.onProgress?.("building_local", 1, 2);
        const localGraph = buildLocalLibraryCitationGraph({
          seeds,
          libraryItems,
          maxNodes: params.maxNodes ?? CITATION_GRAPH_DEFAULT_MAX_NODES,
          privacyForcedLocal,
          privacyReason,
        });
        params.onProgress?.("done", 2, 2);
        return { ...localGraph, libraryID: libId };
      }

      // Check 7-day device-local TTL cache before hitting external APIs
      const cacheKey = buildGraphCacheKey(seeds, effectiveMode);
      const cacheStore = await this.ensureCacheLoaded();
      if (!params.forceRefresh) {
        const cached = getFreshGraphCacheEntry(cacheStore, cacheKey);
        if (cached) {
          params.onProgress?.("done", requestedKeys.length + 1, requestedKeys.length + 1);
          // Re-match cached nodes against current live Zotero holdings so newly imported papers light up immediately
          return { ...refreshGraphLibraryMembership(cached, libraryItems), libraryID: libId };
        }
      }

      // Query OpenAlex -> Semantic Scholar -> Crossref with polite concurrency
      const perSideLimit =
        seeds.length === 1 ? 42 : seeds.length <= 3 ? 24 : seeds.length <= 6 ? 16 : 12;
      const warnings: string[] = [];
      const neighborhoods: ExternalSeedNeighborhood[] = [];
      let completedSeeds = 0;

      for (const seed of seeds) {
        if (signal.aborted) throw new Error("Aborted");
        params.onProgress?.(
          "fetching_citations",
          completedSeeds + 1,
          seeds.length + 1,
          seed.title,
        );
        try {
          const nb = await this.fetchExternalSeedNeighborhood(
            seed,
            effectiveMode,
            perSideLimit,
            signal,
          );
          neighborhoods.push(nb);
          if (
            nb.references.length === 0 &&
            nb.citations.length === 0 &&
            nb.related.length === 0
          ) {
            warnings.push(`No external citation links found for "${seed.title.slice(0, 60)}".`);
          }
        } catch (err) {
          if (isAbortError(err)) throw err;
          warnings.push(
            `External lookup failed for "${seed.title.slice(0, 60)}": ${formatZoteroError(err)}`,
          );
          neighborhoods.push({
            seedItemKey: seed.itemKey,
            seedWork: null,
            references: [],
            citations: [],
            related: [],
          });
        }
        completedSeeds += 1;
      }

      const graph: CitationGraphData = {
        ...buildGraphFromExternalNeighborhood({
          seeds,
          neighborhoods,
          libraryItems,
          mode: effectiveMode,
          maxNodes: params.maxNodes ?? CITATION_GRAPH_DEFAULT_MAX_NODES,
          warnings,
        }),
        libraryID: libId,
      };

      // Persist into 7-day TTL cache when we retrieved at least one external neighbor
      if (graph.nodes.length > seeds.length) {
        const updatedCache = putGraphCacheEntry(
          cacheStore,
          cacheKey,
          graph,
          Date.now(),
          CITATION_GRAPH_CACHE_TTL_MS,
        );
        this.cacheStore = updatedCache;
        this.schedulePersistCache(updatedCache);
      }

      params.onProgress?.("done", seeds.length + 1, seeds.length + 1);
      return graph;
    } finally {
      if (this.activeBuilds.get(params.requestId) === controller) {
        this.activeBuilds.delete(params.requestId);
      }
    }
  }

  /**
   * Loads cached Prism Brief + fresh Zotero collection/abstract details for an inspected in-library node.
   */
  public async inspectLocalNodeDetails(
    itemKey: string,
    libraryID?: number,
  ): Promise<{
    brief: PrismPaperBrief | null;
    abstractText?: string;
    collectionKeys?: string[];
    collectionNames?: string[];
  }> {
    if (typeof Zotero === "undefined" || !itemKey) {
      return { brief: null };
    }
    const libId = libraryID ?? Zotero.Libraries.userLibraryID;
    const item = Zotero.Items.getByLibraryAndKey(libId, itemKey);
    if (!item || item.deleted) {
      return { brief: null };
    }

    const { byId: colById } = this.buildCollectionPathMap(libId);
    const colIds = (item.getCollections?.() ?? []) as number[];
    const collectionKeys: string[] = [];
    const collectionNames: string[] = [];
    for (const cid of colIds) {
      const col = colById.get(cid);
      if (col) {
        collectionKeys.push(col.key);
        collectionNames.push(col.name);
      }
    }
    const abstractText = String(item.getField?.("abstractNote") ?? "").trim() || undefined;

    let brief: PrismPaperBrief | null;
    try {
      const lookup = await paperBriefManager.loadCachedBrief(item);
      brief = lookup.brief ?? null;
    } catch {
      brief = null;
    }

    return {
      brief,
      abstractText,
      collectionKeys,
      collectionNames,
    };
  }
}

export const citationGraphManager = new CitationGraphManager();
