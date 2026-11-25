/**
 * Host runtime for Direct URL Fetch, Free Multi-Engine Search Fallback & Optional BYOK Web Search
 * (FR-8.2+):
 * - Direct URL text extraction (`fetch_web_url`)
 * - Free off-the-shelf zero-key search engines automatically provided when a model provider does
 *   NOT inherently include native web search (e.g. DeepSeek, Ollama, LM Studio, OpenRouter,
 *   custom endpoints): DuckDuckGo, Wikipedia (EN/ZH), OpenAlex, arXiv, Crossref, Semantic Scholar,
 *   and PubMed (NCBI), plus optional self-hosted SearXNG
 * - Optional BYOK Web Search (Tavily, Brave Search, Serper) with keys in `Services.logins`
 */

import {
  deduplicateAndRankWebHits,
  DEFAULT_FREE_SEARCH_ENGINES,
  extractReadableTextFromHtml,
  hasCjkCharacters,
  isSafeHttpUrl,
  isValidSearXNGUrl,
  parseArXivAtomXml,
  parseBraveResponse,
  parseCrossrefResponse,
  parseDuckDuckGoHtmlResponse,
  parseDuckDuckGoInstantAnswerResponse,
  parseOpenAlexResponse,
  parsePubMedSummaryResponse,
  parseSearXNGResponse,
  parseSemanticScholarResponse,
  parseSerperResponse,
  parseTavilyResponse,
  parseWikipediaSearchResponse,
  sanitizeFreeSearchEngines,
  selectAutoFreeEngines,
  type WebSearchHit,
} from "../core/externalDiscovery";
import { redactSecrets } from "../core/redact";
import type {
  FreeSearchEngineId,
  WebSearchConfigSummary,
  WebSearchProviderKind,
  WebSearchSaveInput,
} from "../core/types";
import { getPref, setPref } from "../utils/prefs";
import { credentialStore } from "./credentialStore";
import { logger } from "./logger";
import { isLocalEndpointUrl } from "./zoteroDbHelpers";

const WEB_SEARCH_KEY_ID = "default-web-search";
const VALID_SEARCH_PROVIDERS = new Set<WebSearchProviderKind>([
  "free",
  "none",
  "tavily",
  "brave",
  "serper",
  "searxng",
]);

const FREE_ENGINE_SET = new Set<FreeSearchEngineId>(DEFAULT_FREE_SEARCH_ENGINES);

async function httpRequest(
  method: "GET" | "POST",
  url: string,
  options?: { headers?: Record<string, string>; body?: string; timeoutMs?: number },
): Promise<{ ok: boolean; status: number; text: string }> {
  const headers: Record<string, string> = {
    "User-Agent": "ZoteroPrism/1.0 (https://github.com/lemingshen/Prism; mailto:prism-plugin@users.noreply.github.com)",
    ...(options?.headers ?? {}),
  };
  const timeoutMs = options?.timeoutMs ?? 12_000;

  // Use native fetch for local self-hosted SearXNG so Zotero's offline guard never blocks localhost
  if (isLocalEndpointUrl(url) && typeof fetch === "function") {
    try {
      const resp = await fetch(url, { method, headers, body: options?.body });
      return { ok: resp.ok, status: resp.status, text: await resp.text() };
    } catch {
      // Fall through to Zotero.HTTP.request
    }
  }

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
    const res = await zoteroHttp.request(method, url, {
      headers,
      body: options?.body,
      timeout: timeoutMs,
      noCache: true,
      successCodes: false,
    });
    const status = Number(res?.status ?? 0);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: typeof res?.responseText === "string" ? res.responseText : "",
    };
  }

  const resp = await fetch(url, {
    method,
    headers,
    body: options?.body,
  });
  return {
    ok: resp.ok,
    status: resp.status,
    text: await resp.text(),
  };
}

/**
 * Fetches a public web URL and extracts clean readable article text (`FR-8.2`).
 */
export async function fetchWebUrlContent(
  rawUrl: string,
  maxChars = 10_000,
): Promise<{ ok: boolean; url: string; title?: string; text?: string; error?: string }> {
  const url = rawUrl.trim();
  if (!isSafeHttpUrl(url)) {
    return {
      ok: false,
      url,
      error: "Only public http:// or https:// URLs can be fetched.",
    };
  }

  try {
    const res = await httpRequest("GET", url, {
      headers: { Accept: "text/html, text/plain, application/json;q=0.8" },
      timeoutMs: 15_000,
    });
    if (!res.ok) {
      return { ok: false, url, error: `Remote server returned HTTP ${res.status}.` };
    }
    const body = res.text;
    if (/^\s*</.test(body)) {
      const extracted = extractReadableTextFromHtml(body, maxChars);
      return {
        ok: true,
        url,
        title: extracted.title || url,
        text: extracted.text,
      };
    }
    return {
      ok: true,
      url,
      title: url,
      text: body.slice(0, maxChars),
    };
  } catch (err) {
    return {
      ok: false,
      url,
      error: redactSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
}

function readEnabledFreeEnginesPref(): FreeSearchEngineId[] {
  const raw = getPref<string>("webSearchFreeEngines", "");
  if (!raw || !raw.trim()) {
    return [...DEFAULT_FREE_SEARCH_ENGINES];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeFreeSearchEngines(parsed);
  } catch {
    return [...DEFAULT_FREE_SEARCH_ENGINES];
  }
}

export function getWebSearchConfigSummary(): WebSearchConfigSummary {
  const rawProvider = getPref<string>("webSearchProvider", "free");
  const provider: WebSearchProviderKind = VALID_SEARCH_PROVIDERS.has(
    rawProvider as WebSearchProviderKind,
  )
    ? (rawProvider as WebSearchProviderKind)
    : "free";
  const maxResults = Math.min(
    12,
    Math.max(1, Number(getPref<number>("webSearchMaxResults", 6)) || 6),
  );
  const searxngUrl = getPref<string>("webSearchSearxngUrl", "").trim() || undefined;
  const enabledFreeEngines = readEnabledFreeEnginesPref();
  return {
    provider,
    hasApiKey: credentialStore.hasSecret("websearch", WEB_SEARCH_KEY_ID),
    maxResults,
    searxngUrl,
    enabledFreeEngines,
  };
}

export async function saveWebSearchConfig(
  input: WebSearchSaveInput,
): Promise<WebSearchConfigSummary> {
  const provider: WebSearchProviderKind = VALID_SEARCH_PROVIDERS.has(input.provider)
    ? input.provider
    : "free";
  setPref("webSearchProvider", provider);
  if (typeof input.maxResults === "number" && Number.isFinite(input.maxResults)) {
    setPref("webSearchMaxResults", Math.min(12, Math.max(1, Math.round(input.maxResults))));
  }
  if (typeof input.searxngUrl === "string") {
    const trimmed = input.searxngUrl.trim().replace(/\/+$/, "");
    setPref("webSearchSearxngUrl", trimmed && isValidSearXNGUrl(trimmed) ? trimmed : "");
  }
  if (Array.isArray(input.enabledFreeEngines)) {
    const cleaned = sanitizeFreeSearchEngines(input.enabledFreeEngines);
    setPref("webSearchFreeEngines", JSON.stringify(cleaned));
  }
  if (typeof input.apiKey === "string") {
    await credentialStore.setSecret("websearch", WEB_SEARCH_KEY_ID, input.apiKey);
  }
  return getWebSearchConfigSummary();
}

// ── Individual Zero-Key Free Search Engine Runners ────────────────────────────────

async function queryOpenAlex(
  query: string,
  limit: number,
  yearFrom?: number,
): Promise<WebSearchHit[]> {
  const filterParam =
    typeof yearFrom === "number" && yearFrom >= 1900
      ? `&filter=from_publication_date:${Math.round(yearFrom)}-01-01`
      : "";
  const url =
    `https://api.openalex.org/works?search=${encodeURIComponent(query)}` +
    `&per-page=${limit}${filterParam}` +
    `&select=id,doi,title,display_name,publication_year,cited_by_count,primary_location,open_access,authorships,abstract_inverted_index`;
  const res = await httpRequest("GET", url, {
    headers: { Accept: "application/json" },
    timeoutMs: 11_000,
  });
  if (!res.ok) return [];
  return parseOpenAlexResponse(JSON.parse(res.text)).slice(0, limit);
}

async function queryArXiv(query: string, limit: number): Promise<WebSearchHit[]> {
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=${limit}&sortBy=relevance&sortOrder=descending`;
  const res = await httpRequest("GET", url, {
    headers: { Accept: "application/atom+xml, application/xml, text/xml" },
    timeoutMs: 11_000,
  });
  if (!res.ok) return [];
  return parseArXivAtomXml(res.text).slice(0, limit);
}

async function queryCrossref(
  query: string,
  limit: number,
  yearFrom?: number,
): Promise<WebSearchHit[]> {
  const filterParam =
    typeof yearFrom === "number" && yearFrom >= 1900
      ? `&filter=from-pub-date:${Math.round(yearFrom)}`
      : "";
  const url = `https://api.crossref.org/works?query=${encodeURIComponent(query)}&rows=${limit}${filterParam}`;
  const res = await httpRequest("GET", url, {
    headers: { Accept: "application/json" },
    timeoutMs: 11_000,
  });
  if (!res.ok) return [];
  return parseCrossrefResponse(JSON.parse(res.text)).slice(0, limit);
}

async function querySemanticScholar(
  query: string,
  limit: number,
  yearFrom?: number,
): Promise<WebSearchHit[]> {
  const yearParam =
    typeof yearFrom === "number" && yearFrom >= 1900 ? `&year=${Math.round(yearFrom)}-` : "";
  const fields = "paperId,title,year,authors,venue,citationCount,url,externalIds,openAccessPdf,abstract";
  const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query)}&limit=${limit}${yearParam}&fields=${fields}`;
  const res = await httpRequest("GET", url, {
    headers: { Accept: "application/json" },
    timeoutMs: 10_000,
  });
  if (!res.ok) return [];
  return parseSemanticScholarResponse(JSON.parse(res.text)).slice(0, limit);
}

async function queryPubMed(
  query: string,
  limit: number,
  yearFrom?: number,
): Promise<WebSearchHit[]> {
  const dateFilter =
    typeof yearFrom === "number" && yearFrom >= 1900
      ? `&mindate=${Math.round(yearFrom)}/01/01&datetype=pdat`
      : "";
  const searchUrl =
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json` +
    `&sort=relevance&retmax=${limit}${dateFilter}&term=${encodeURIComponent(query)}`;
  const searchRes = await httpRequest("GET", searchUrl, {
    headers: { Accept: "application/json" },
    timeoutMs: 10_000,
  });
  if (!searchRes.ok) return [];
  const searchJson = JSON.parse(searchRes.text) as { esearchresult?: { idlist?: string[] } };
  const ids = (searchJson?.esearchresult?.idlist ?? []).filter(Boolean).slice(0, limit);
  if (ids.length === 0) return [];

  const sumUrl = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${encodeURIComponent(ids.join(","))}`;
  const sumRes = await httpRequest("GET", sumUrl, {
    headers: { Accept: "application/json" },
    timeoutMs: 10_000,
  });
  if (!sumRes.ok) return [];
  return parsePubMedSummaryResponse(JSON.parse(sumRes.text)).slice(0, limit);
}

async function queryWikipedia(query: string, limit: number): Promise<WebSearchHit[]> {
  const lang: "en" | "zh" = hasCjkCharacters(query) ? "zh" : "en";
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${limit}&utf8=1&format=json`;
  const res = await httpRequest("GET", url, {
    headers: { Accept: "application/json" },
    timeoutMs: 9_000,
  });
  if (!res.ok) return [];
  return parseWikipediaSearchResponse(JSON.parse(res.text), lang).slice(0, limit);
}

async function queryDuckDuckGo(query: string, limit: number): Promise<WebSearchHit[]> {
  // 1. Try DuckDuckGo HTML endpoint cleanly (if challenge/anti-bot page appears, returns [] immediately)
  try {
    const htmlUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    const res = await httpRequest("GET", htmlUrl, {
      headers: { Accept: "text/html,application/xhtml+xml" },
      timeoutMs: 9_000,
    });
    if (res.ok && res.text) {
      const parsed = parseDuckDuckGoHtmlResponse(res.text);
      if (parsed.length > 0) {
        return parsed.slice(0, limit);
      }
    }
  } catch {
    // Fall through to official Instant Answer JSON API
  }

  // 2. Fallback to official DuckDuckGo Instant Answer JSON API
  try {
    const iaUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const res = await httpRequest("GET", iaUrl, {
      headers: { Accept: "application/json" },
      timeoutMs: 8_000,
    });
    if (res.ok && res.text) {
      return parseDuckDuckGoInstantAnswerResponse(JSON.parse(res.text)).slice(0, limit);
    }
  } catch {
    // Non-fatal
  }
  return [];
}

async function querySearXNG(
  baseUrl: string,
  query: string,
  limit: number,
): Promise<WebSearchHit[]> {
  const normalized = baseUrl.trim().replace(/\/+$/, "");
  if (!isValidSearXNGUrl(normalized)) return [];
  const url = `${normalized}/search?q=${encodeURIComponent(query)}&format=json`;
  const res = await httpRequest("GET", url, {
    headers: { Accept: "application/json" },
    timeoutMs: 12_000,
  });
  if (!res.ok) return [];
  return parseSearXNGResponse(JSON.parse(res.text)).slice(0, limit);
}

async function runSingleFreeEngine(
  engine: FreeSearchEngineId,
  query: string,
  limit: number,
  yearFrom?: number,
): Promise<WebSearchHit[]> {
  try {
    switch (engine) {
      case "openalex":
        return await queryOpenAlex(query, limit, yearFrom);
      case "arxiv":
        return await queryArXiv(query, limit);
      case "crossref":
        return await queryCrossref(query, limit, yearFrom);
      case "semantic_scholar":
        return await querySemanticScholar(query, limit, yearFrom);
      case "pubmed":
        return await queryPubMed(query, limit, yearFrom);
      case "wikipedia":
        return await queryWikipedia(query, limit);
      case "duckduckgo":
        return await queryDuckDuckGo(query, limit);
    }
  } catch (err) {
    logger.debug(`Free search engine "${engine}" skipped: ${String(err)}`);
    return [];
  }
}

async function runFreeMultiEngineSearch(
  query: string,
  engines: FreeSearchEngineId[],
  limit: number,
  yearFrom?: number,
): Promise<{ enginesUsed: FreeSearchEngineId[]; hits: WebSearchHit[] }> {
  if (engines.length === 0) {
    return { enginesUsed: [], hits: [] };
  }
  const perEngineLimit = Math.min(8, Math.max(3, Math.ceil((limit * 1.4) / Math.max(1, engines.length)) + 1));

  const settled = await Promise.allSettled(
    engines.map(async (eng) => ({
      engine: eng,
      hits: await runSingleFreeEngine(eng, query, perEngineLimit, yearFrom),
    })),
  );

  // Round-robin interleave results across engines so every engine's top hits appear cleanly
  const buckets: WebSearchHit[][] = [];
  const enginesUsed: FreeSearchEngineId[] = [];
  for (const outcome of settled) {
    if (outcome.status === "fulfilled" && outcome.value.hits.length > 0) {
      enginesUsed.push(outcome.value.engine);
      buckets.push(outcome.value.hits);
    }
  }

  const interleaved: WebSearchHit[] = [];
  const maxBucketLen = buckets.reduce((m, b) => Math.max(m, b.length), 0);
  for (let idx = 0; idx < maxBucketLen; idx += 1) {
    for (const bucket of buckets) {
      const hit = bucket[idx];
      if (hit) interleaved.push(hit);
    }
  }

  return {
    enginesUsed,
    hits: deduplicateAndRankWebHits(interleaved, limit),
  };
}

export interface WebSearchRunResult {
  provider: WebSearchProviderKind;
  enginesUsed?: string[];
  hits: WebSearchHit[];
  error?: string;
}

/**
 * Executes a live web or scholarly search using the user's configured BYOK/SearXNG engine
 * OR automatic free off-the-shelf multi-engine fallback (DuckDuckGo, Wikipedia, OpenAlex,
 * arXiv, Crossref, Semantic Scholar, PubMed).
 */
export async function runWebSearch(
  rawQuery: string,
  options?: { engine?: string; limit?: number; yearFrom?: number },
): Promise<WebSearchRunResult> {
  const query = rawQuery.trim();
  if (!query) {
    return { provider: "free", hits: [], error: "Search query cannot be empty." };
  }

  const cfg = getWebSearchConfigSummary();
  if (cfg.provider === "none") {
    return {
      provider: "none",
      hits: [],
      error:
        "External web search is disabled in Prism Settings → MCP & Web. Enable Free Multi-Engine Search or a BYOK provider there, or use `fetch_web_url` on a direct URL.",
    };
  }

  const limit = Math.min(12, Math.max(1, options?.limit ?? cfg.maxResults));
  const enabledFree = cfg.enabledFreeEngines ?? [...DEFAULT_FREE_SEARCH_ENGINES];
  const requestedEngine = (options?.engine ?? "auto").trim().toLowerCase();

  // 1. Explicit single free engine requested by the model (e.g. engine: "arxiv" or "wikipedia")
  if (FREE_ENGINE_SET.has(requestedEngine as FreeSearchEngineId)) {
    const engineId = requestedEngine as FreeSearchEngineId;
    const hits = await runSingleFreeEngine(engineId, query, limit, options?.yearFrom);
    return {
      provider: "free",
      enginesUsed: hits.length > 0 ? [engineId] : [],
      hits,
      error: hits.length === 0 ? `No results returned from ${engineId} for "${query}".` : undefined,
    };
  }

  // 2. Explicit "academic" mode always queries the free multi-database scholarly engines
  if (requestedEngine === "academic") {
    const acadEngines = selectAutoFreeEngines(query, enabledFree, "academic");
    const res = await runFreeMultiEngineSearch(query, acadEngines, limit, options?.yearFrom);
    return {
      provider: "free",
      enginesUsed: res.enginesUsed,
      hits: res.hits,
      error:
        res.hits.length === 0
          ? "No academic papers matched across the enabled free scholarly engines."
          : undefined,
    };
  }

  // 3. Configured BYOK provider or self-hosted SearXNG (with graceful free fallback if unavailable)
  if (cfg.provider === "searxng" && cfg.searxngUrl) {
    try {
      const hits = await querySearXNG(cfg.searxngUrl, query, limit);
      if (hits.length > 0) {
        return { provider: "searxng", enginesUsed: ["searxng"], hits };
      }
    } catch (err) {
      logger.debug(`SearXNG search failed, falling back to free engines: ${String(err)}`);
    }
  } else if (cfg.provider === "tavily" || cfg.provider === "brave" || cfg.provider === "serper") {
    const apiKey = credentialStore.getSecret("websearch", WEB_SEARCH_KEY_ID);
    if (apiKey) {
      try {
        if (cfg.provider === "tavily") {
          const res = await httpRequest("POST", "https://api.tavily.com/search", {
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({
              api_key: apiKey,
              query,
              max_results: limit,
              search_depth: "basic",
            }),
          });
          if (res.ok) {
            return {
              provider: "tavily",
              enginesUsed: ["tavily"],
              hits: parseTavilyResponse(JSON.parse(res.text)),
            };
          }
        } else if (cfg.provider === "brave") {
          const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`;
          const res = await httpRequest("GET", url, {
            headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
          });
          if (res.ok) {
            return {
              provider: "brave",
              enginesUsed: ["brave"],
              hits: parseBraveResponse(JSON.parse(res.text)),
            };
          }
        } else {
          const res = await httpRequest("POST", "https://google.serper.dev/search", {
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              "X-API-KEY": apiKey,
            },
            body: JSON.stringify({ q: query, num: limit }),
          });
          if (res.ok) {
            return {
              provider: "serper",
              enginesUsed: ["serper"],
              hits: parseSerperResponse(JSON.parse(res.text)),
            };
          }
        }
      } catch (err) {
        logger.debug(`BYOK web search (${cfg.provider}) fell back to free engines: ${String(err)}`);
      }
    }
  }

  // 4. Free Multi-Engine Search (Auto / Web) — zero API key!
  const mode = requestedEngine === "web" ? "web" : "auto";
  const selectedEngines = selectAutoFreeEngines(query, enabledFree, mode);
  const freeRes = await runFreeMultiEngineSearch(query, selectedEngines, limit, options?.yearFrom);
  return {
    provider: "free",
    enginesUsed: freeRes.enginesUsed,
    hits: freeRes.hits,
    error:
      freeRes.hits.length === 0
        ? `No search results found across free engines (${selectedEngines.join(", ") || "none enabled"}).`
        : undefined,
  };
}

/**
 * Backward-compatible alias for `runWebSearch`.
 */
export async function runByokWebSearch(
  query: string,
  limitOverride?: number,
): Promise<WebSearchRunResult> {
  return runWebSearch(query, { limit: limitOverride });
}

/**
 * Dedicated multi-database free scholarly literature search across OpenAlex, arXiv, Crossref,
 * Semantic Scholar, and PubMed — returns structured bibliographic fields + open-access PDF links.
 */
export async function runAcademicPaperSearch(
  rawQuery: string,
  options?: {
    sources?: string[];
    yearFrom?: number;
    limit?: number;
  },
): Promise<WebSearchRunResult> {
  const query = rawQuery.trim();
  if (!query) {
    return { provider: "free", hits: [], error: "Academic search query cannot be empty." };
  }

  const cfg = getWebSearchConfigSummary();
  if (cfg.provider === "none") {
    return {
      provider: "none",
      hits: [],
      error: "External search is disabled in Prism Settings → MCP & Web.",
    };
  }

  const limit = Math.min(12, Math.max(1, options?.limit ?? cfg.maxResults));
  const academicIds: FreeSearchEngineId[] = [
    "openalex",
    "arxiv",
    "crossref",
    "semantic_scholar",
    "pubmed",
  ];
  const enabledFree = cfg.enabledFreeEngines ?? [...DEFAULT_FREE_SEARCH_ENGINES];

  let targetEngines: FreeSearchEngineId[];
  if (Array.isArray(options?.sources) && options.sources.length > 0) {
    const requested = options.sources
      .map((s) => String(s).trim().toLowerCase() as FreeSearchEngineId)
      .filter((s) => academicIds.includes(s));
    targetEngines = requested.length > 0 ? Array.from(new Set(requested)) : selectAutoFreeEngines(query, enabledFree, "academic");
  } else {
    targetEngines = selectAutoFreeEngines(query, enabledFree, "academic");
  }

  const res = await runFreeMultiEngineSearch(query, targetEngines, limit, options?.yearFrom);
  return {
    provider: "free",
    enginesUsed: res.enginesUsed,
    hits: res.hits,
    error:
      res.hits.length === 0
        ? `No papers returned from ${targetEngines.join(", ") || "academic search engines"}.`
        : undefined,
  };
}
