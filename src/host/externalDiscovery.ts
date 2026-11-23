/**
 * Host runtime for External Literature Discovery & Optional Web Fetch/Search (FR-8.1 & FR-8.2):
 * - OpenAlex REST API search & citation/reference network traversal (zero account required)
 * - Direct URL text extraction (`fetch_web_url`)
 * - Optional BYOK Web Search (Tavily, Brave Search, Serper) with keys in `Services.logins`
 */

import {
  extractReadableTextFromHtml,
  isSafeHttpUrl,
  parseBraveResponse,
  parseOpenAlexWork,
  parseOpenAlexWorksResponse,
  parseSerperResponse,
  parseTavilyResponse,
  type OpenAlexWorkSummary,
  type WebSearchHit,
} from "../core/externalDiscovery";
import { normalizeDoi } from "../core/libraryMutations";
import type {
  WebSearchConfigSummary,
  WebSearchProviderKind,
  WebSearchSaveInput,
} from "../core/types";
import { getPref, setPref } from "../utils/prefs";
import { credentialStore } from "./credentialStore";
import { logger } from "./logger";

const WEB_SEARCH_KEY_ID = "default-web-search";
const VALID_SEARCH_PROVIDERS = new Set<WebSearchProviderKind>(["none", "tavily", "brave", "serper"]);

async function httpRequest(
  method: "GET" | "POST",
  url: string,
  options?: { headers?: Record<string, string>; body?: string; timeoutMs?: number },
): Promise<{ ok: boolean; status: number; text: string }> {
  const headers: Record<string, string> = {
    "User-Agent": "ZoteroPrism/0.1 (mailto:prism-plugin@users.noreply.github.com)",
    ...(options?.headers ?? {}),
  };
  const timeoutMs = options?.timeoutMs ?? 15_000;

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
 * Searches OpenAlex's 240M+ scholarly works catalog (`FR-8.1`, zero account needed).
 */
export async function searchOpenAlexWorks(input: {
  query: string;
  yearFrom?: number;
  yearTo?: number;
  openAccessOnly?: boolean;
  sort?: "relevance" | "cited_by_count" | "publication_date";
  limit?: number;
}): Promise<{ works: OpenAlexWorkSummary[]; error?: string }> {
  const q = input.query.trim();
  if (!q) return { works: [], error: "Provide a search query for OpenAlex." };

  const perPage = Math.min(20, Math.max(1, input.limit ?? 8));
  const params = new URLSearchParams();
  params.set("search", q);
  params.set("per-page", String(perPage));

  const filters: string[] = [];
  if (typeof input.yearFrom === "number" && Number.isFinite(input.yearFrom)) {
    filters.push(`from_publication_date:${Math.floor(input.yearFrom)}-01-01`);
  }
  if (typeof input.yearTo === "number" && Number.isFinite(input.yearTo)) {
    filters.push(`to_publication_date:${Math.floor(input.yearTo)}-12-31`);
  }
  if (input.openAccessOnly) {
    filters.push("is_oa:true");
  }
  if (filters.length > 0) {
    params.set("filter", filters.join(","));
  }

  if (input.sort === "cited_by_count") {
    params.set("sort", "cited_by_count:desc");
  } else if (input.sort === "publication_date") {
    params.set("sort", "publication_date:desc");
  }

  try {
    const res = await httpRequest("GET", `https://api.openalex.org/works?${params.toString()}`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      return { works: [], error: `OpenAlex returned HTTP ${res.status}.` };
    }
    const json = JSON.parse(res.text) as unknown;
    return { works: parseOpenAlexWorksResponse(json) };
  } catch (err) {
    logger.error(err, "OpenAlex search failed");
    return { works: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Resolves a single OpenAlex work by OpenAlex ID (`W...`) or DOI (`FR-8.1`).
 */
export async function resolveOpenAlexWork(ref: {
  openAlexId?: string;
  doi?: string;
}): Promise<OpenAlexWorkSummary | null> {
  const cleanId = ref.openAlexId?.trim().replace(/^https?:\/\/openalex\.org\//i, "");
  const cleanDoi = ref.doi ? normalizeDoi(ref.doi) : "";
  const url = cleanId
    ? `https://api.openalex.org/works/${encodeURIComponent(cleanId)}`
    : cleanDoi
      ? `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(cleanDoi)}`
      : "";
  if (!url) return null;

  try {
    const res = await httpRequest("GET", url, { headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    return parseOpenAlexWork(JSON.parse(res.text));
  } catch {
    return null;
  }
}

/**
 * Inspects OpenAlex citation / reference networks (`cited_by` or `references`) (`FR-8.1`).
 */
export async function getOpenAlexCitationNetwork(input: {
  openAlexId?: string;
  doi?: string;
  direction: "cited_by" | "references";
  limit?: number;
}): Promise<{ seedWork?: OpenAlexWorkSummary; works: OpenAlexWorkSummary[]; error?: string }> {
  const seed = await resolveOpenAlexWork({ openAlexId: input.openAlexId, doi: input.doi });
  if (!seed) {
    return { works: [], error: "Could not resolve target work on OpenAlex from the given DOI or OpenAlex ID." };
  }

  const perPage = Math.min(20, Math.max(1, input.limit ?? 8));
  const filterExpr =
    input.direction === "cited_by"
      ? `cites:${seed.openAlexId}`
      : `cited_by:${seed.openAlexId}`;
  const url = `https://api.openalex.org/works?filter=${encodeURIComponent(filterExpr)}&sort=cited_by_count:desc&per-page=${perPage}`;

  try {
    const res = await httpRequest("GET", url, { headers: { Accept: "application/json" } });
    if (!res.ok) {
      return { seedWork: seed, works: [], error: `OpenAlex returned HTTP ${res.status}.` };
    }
    return {
      seedWork: seed,
      works: parseOpenAlexWorksResponse(JSON.parse(res.text)),
    };
  } catch (err) {
    return {
      seedWork: seed,
      works: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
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
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function getWebSearchConfigSummary(): WebSearchConfigSummary {
  const rawProvider = getPref<string>("webSearchProvider", "none");
  const provider: WebSearchProviderKind = VALID_SEARCH_PROVIDERS.has(
    rawProvider as WebSearchProviderKind,
  )
    ? (rawProvider as WebSearchProviderKind)
    : "none";
  const maxResults = Math.min(12, Math.max(1, Number(getPref<number>("webSearchMaxResults", 5)) || 5));
  return {
    provider,
    hasApiKey: credentialStore.hasSecret("websearch", WEB_SEARCH_KEY_ID),
    maxResults,
  };
}

export async function saveWebSearchConfig(
  input: WebSearchSaveInput,
): Promise<WebSearchConfigSummary> {
  const provider: WebSearchProviderKind = VALID_SEARCH_PROVIDERS.has(input.provider)
    ? input.provider
    : "none";
  setPref("webSearchProvider", provider);
  if (typeof input.maxResults === "number" && Number.isFinite(input.maxResults)) {
    setPref("webSearchMaxResults", Math.min(12, Math.max(1, Math.round(input.maxResults))));
  }
  if (typeof input.apiKey === "string") {
    await credentialStore.setSecret("websearch", WEB_SEARCH_KEY_ID, input.apiKey);
  }
  return getWebSearchConfigSummary();
}

/**
 * Executes a live BYOK web search via Tavily, Brave Search, or Serper (`FR-8.2`).
 */
export async function runByokWebSearch(
  query: string,
  limitOverride?: number,
): Promise<{ provider: WebSearchProviderKind; hits: WebSearchHit[]; error?: string }> {
  const cfg = getWebSearchConfigSummary();
  if (cfg.provider === "none") {
    return {
      provider: "none",
      hits: [],
      error:
        "Live web search is disabled. Configure Tavily, Brave Search, or Serper under Prism Settings → MCP & Web, or use `search_openalex` / `fetch_web_url`.",
    };
  }

  const apiKey = credentialStore.getSecret("websearch", WEB_SEARCH_KEY_ID);
  if (!apiKey) {
    return {
      provider: cfg.provider,
      hits: [],
      error: `No API key saved for ${cfg.provider}. Add your key under Prism Settings → MCP & Web.`,
    };
  }

  const limit = Math.min(12, Math.max(1, limitOverride ?? cfg.maxResults));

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
      if (!res.ok) return { provider: "tavily", hits: [], error: `Tavily returned HTTP ${res.status}.` };
      return { provider: "tavily", hits: parseTavilyResponse(JSON.parse(res.text)) };
    }

    if (cfg.provider === "brave") {
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`;
      const res = await httpRequest("GET", url, {
        headers: {
          Accept: "application/json",
          "X-Subscription-Token": apiKey,
        },
      });
      if (!res.ok) return { provider: "brave", hits: [], error: `Brave Search returned HTTP ${res.status}.` };
      return { provider: "brave", hits: parseBraveResponse(JSON.parse(res.text)) };
    }

    // Serper
    const res = await httpRequest("POST", "https://google.serper.dev/search", {
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-API-KEY": apiKey,
      },
      body: JSON.stringify({ q: query, num: limit }),
    });
    if (!res.ok) return { provider: "serper", hits: [], error: `Serper returned HTTP ${res.status}.` };
    return { provider: "serper", hits: parseSerperResponse(JSON.parse(res.text)) };
  } catch (err) {
    logger.error(err, `BYOK web search (${cfg.provider}) failed`);
    return {
      provider: cfg.provider,
      hits: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
