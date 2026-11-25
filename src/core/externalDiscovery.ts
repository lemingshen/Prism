/**
 * Pure TypeScript parsers for Web Fetch, Optional BYOK Web Search, and Free Off-the-Shelf
 * Multi-Engine Search Fallback (DuckDuckGo, Wikipedia, OpenAlex, arXiv, Crossref,
 * Semantic Scholar, PubMed, and self-hosted SearXNG) (FR-8.2+).
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import type { FreeSearchEngineId } from "./types";

export interface WebSearchHit {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
  /** Source engine identifier (e.g. "openalex", "arxiv", "duckduckgo", "wikipedia") */
  source?: string;
  authors?: string[];
  year?: number;
  venue?: string;
  doi?: string;
  arxivId?: string;
  citationCount?: number;
  openAccessPdfUrl?: string;
}

export interface FreeSearchEngineMeta {
  id: FreeSearchEngineId;
  label: string;
  category: "web" | "academic";
  description: string;
}

export const DEFAULT_FREE_SEARCH_ENGINES: FreeSearchEngineId[] = [
  "duckduckgo",
  "wikipedia",
  "openalex",
  "arxiv",
  "crossref",
  "semantic_scholar",
  "pubmed",
];

export const FREE_SEARCH_ENGINE_LIST: FreeSearchEngineMeta[] = [
  {
    id: "duckduckgo",
    label: "DuckDuckGo",
    category: "web",
    description: "General web search & instant answers (no API key)",
  },
  {
    id: "wikipedia",
    label: "Wikipedia",
    category: "web",
    description: "Encyclopedic concepts, definitions & background (EN / ZH)",
  },
  {
    id: "openalex",
    label: "OpenAlex",
    category: "academic",
    description: "250M+ scholarly works with DOIs, citations & OA PDFs",
  },
  {
    id: "arxiv",
    label: "arXiv",
    category: "academic",
    description: "CS, ML, physics & math preprints with direct PDF links",
  },
  {
    id: "crossref",
    label: "Crossref",
    category: "academic",
    description: "Authoritative DOI registry across academic journals & conferences",
  },
  {
    id: "semantic_scholar",
    label: "Semantic Scholar",
    category: "academic",
    description: "AI research graph with abstracts, citations & OA PDFs",
  },
  {
    id: "pubmed",
    label: "PubMed (NCBI)",
    category: "academic",
    description: "NIH biomedical & life sciences literature index",
  },
];

const VALID_FREE_ENGINE_SET = new Set<FreeSearchEngineId>(DEFAULT_FREE_SEARCH_ENGINES);

export function sanitizeFreeSearchEngines(raw: unknown): FreeSearchEngineId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_FREE_SEARCH_ENGINES];
  const filtered = raw.filter((v): v is FreeSearchEngineId =>
    VALID_FREE_ENGINE_SET.has(v as FreeSearchEngineId),
  );
  return Array.from(new Set(filtered));
}

export function isValidSearXNGUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Validates that a URL is an allowed public HTTP(S) web URL (`FR-8.2`).
 */
export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      !host ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host === "::1" ||
      host === "::" ||
      host === "0.0.0.0" ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(?:1[6-9]|2\d|3[01])\./.test(host) ||
      /^f[cd][0-9a-f]{2}:/i.test(host) ||
      /^fe[89ab][0-9a-f]:/i.test(host) ||
      /^::ffff:(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Detects HTTP(S) URLs embedded in a user's prompt so pasted URLs are surfaced cleanly (`FR-8.2`).
 */
export function extractHttpUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>()[\]"']+/gi) ?? [];
  const unique = new Set<string>();
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,;:!?)]+$/, "");
    if (isSafeHttpUrl(cleaned)) {
      unique.add(cleaned);
    }
  }
  return Array.from(unique).slice(0, 6);
}

/**
 * Extracts clean title & readable article body text from raw HTML (`FR-8.2`).
 */
export function extractReadableTextFromHtml(
  html: string,
  maxChars = 10_000,
): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

  // Prefer `<main>` or `<article>` body if present and substantial
  const mainMatch =
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ??
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ??
    html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ??
    html;

  const cleaned = mainMatch
    .replace(/<(script|style|noscript|svg|nav|footer|header|aside|form)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|section|article)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    title,
    text: cleaned.slice(0, maxChars),
  };
}

export function parseTavilyResponse(json: unknown): WebSearchHit[] {
  if (!json || typeof json !== "object") return [];
  const results = (json as { results?: unknown[] }).results;
  if (!Array.isArray(results)) return [];
  return results
    .map((r): WebSearchHit | null => {
      if (!r || typeof r !== "object") return null;
      const obj = r as Record<string, unknown>;
      const url = typeof obj.url === "string" ? obj.url.trim() : "";
      if (!url) return null;
      return {
        title: String(obj.title ?? url).trim(),
        url,
        snippet: String(obj.content ?? obj.snippet ?? "").trim().slice(0, 600),
        publishedDate: typeof obj.published_date === "string" ? obj.published_date : undefined,
      };
    })
    .filter((h): h is WebSearchHit => h !== null);
}

export function parseBraveResponse(json: unknown): WebSearchHit[] {
  if (!json || typeof json !== "object") return [];
  const results = (json as { web?: { results?: unknown[] } }).web?.results;
  if (!Array.isArray(results)) return [];
  return results
    .map((r): WebSearchHit | null => {
      if (!r || typeof r !== "object") return null;
      const obj = r as Record<string, unknown>;
      const url = typeof obj.url === "string" ? obj.url.trim() : "";
      if (!url) return null;
      return {
        title: String(obj.title ?? url).trim(),
        url,
        snippet: String(obj.description ?? "").trim().slice(0, 600),
        publishedDate: typeof obj.age === "string" ? obj.age : undefined,
      };
    })
    .filter((h): h is WebSearchHit => h !== null);
}

export function parseSerperResponse(json: unknown): WebSearchHit[] {
  if (!json || typeof json !== "object") return [];
  const results = (json as { organic?: unknown[] }).organic;
  if (!Array.isArray(results)) return [];
  return results
    .map((r): WebSearchHit | null => {
      if (!r || typeof r !== "object") return null;
      const obj = r as Record<string, unknown>;
      const url = typeof obj.link === "string" ? obj.link.trim() : "";
      if (!url) return null;
      return {
        title: String(obj.title ?? url).trim(),
        url,
        snippet: String(obj.snippet ?? "").trim().slice(0, 600),
        publishedDate: typeof obj.date === "string" ? obj.date : undefined,
      };
    })
    .filter((h): h is WebSearchHit => h !== null);
}

/**
 * Returns true when the user prompt explicitly requests searching external / Internet
 * sources (web, online, arXiv, OpenAlex, Google Scholar, etc.) rather than their local
 * Zotero library, so the agent goes directly to web/scholarly search first.
 */
export function isExplicitExternalSearchQuery(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (
    /\b(?:my|local|zotero)\s+(?:library|collection|collections|papers|database)\b|我的(?:文献)?库|本地库/i.test(
      trimmed,
    )
  ) {
    return false;
  }
  return /\b(?:from|on|via|over|across|in|using)\s+(?:the\s+)?(?:internet|web|online|arxiv|google\s+scholar|scholar|openalex|semantic\s+scholar|pubmed|external(?:\s+(?:sources?|literature|databases?))?)\b|\b(?:search|find|discover|look\s*up|fetch|get|check)\b[^.!?\n]{0,60}\b(?:internet|web|online|arxiv|google\s+scholar|openalex|external)\b|\b(?:internet|web|online)\s+(?:search|lookup|papers?)\b|在网上|从网上|互联网|联网(?:搜索|查|找)/i.test(
    trimmed,
  );
}

function decodeXmlAndHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : "";
    });
}

function stripTagsCompact(raw: string): string {
  return decodeXmlAndHtmlEntities(raw.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Classifies whether a query targets scholarly literature vs. general web information so
 * free multi-engine auto-routing prioritizes the highest-signal zero-key engines.
 */
export function isLikelyAcademicSearchQuery(query: string): boolean {
  return /\b(?:paper|papers|study|studies|journal|conference|preprint|arxiv|doi|survey|review|benchmark|ablation|dataset|theorem|proof|algorithm|architecture|transformer|federated|diffusion|neural|llm|clinical|trial|cohort|citation|cited|et\s+al|icml|neurips|iclr|cvpr|acl|emnlp|nature|science|ieee|acm|springer)\b|论文|文献|综述|期刊|会议|实验|数据集|算法|基准|引用/i.test(
    query,
  );
}

export function isLikelyBiomedicalSearchQuery(query: string): boolean {
  return /\b(?:clinical|patient|patients|cancer|tumor|protein|gene|genomic|mrna|crispr|drug|therapy|disease|diagnosis|biomedical|pubmed|neuroscience|fmri|eeg|cardiac|immunology|vaccine|covid|alzheimer|diabetes|pathology|cell|cells|receptor|cohort|meta-analysis|randomized)\b|临床|患者|基因|蛋白|药物|疾病|医学|生物|肿瘤|免疫/i.test(
    query,
  );
}

export function hasCjkCharacters(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

export function selectAutoFreeEngines(
  query: string,
  enabledEngines: FreeSearchEngineId[],
  mode: "auto" | "web" | "academic" = "auto",
): FreeSearchEngineId[] {
  const allowed = new Set(enabledEngines);
  const pick = (candidates: FreeSearchEngineId[]): FreeSearchEngineId[] =>
    candidates.filter((id) => allowed.has(id));

  if (mode === "academic") {
    const bio = isLikelyBiomedicalSearchQuery(query);
    return pick(
      bio
        ? ["openalex", "pubmed", "crossref", "arxiv", "semantic_scholar"]
        : ["openalex", "arxiv", "crossref", "semantic_scholar", "pubmed"],
    );
  }

  if (mode === "web") {
    return pick(["duckduckgo", "wikipedia"]);
  }

  // Auto mode: blend general web & scholarly engines based on query intent
  if (isLikelyAcademicSearchQuery(query)) {
    const bio = isLikelyBiomedicalSearchQuery(query);
    return pick(
      bio
        ? ["openalex", "pubmed", "crossref", "duckduckgo", "wikipedia"]
        : ["openalex", "arxiv", "crossref", "duckduckgo", "wikipedia"],
    );
  }

  return pick(["duckduckgo", "wikipedia", "openalex"]);
}

/**
 * Reconstructs plain abstract text from OpenAlex's `abstract_inverted_index` map.
 */
export function reconstructOpenAlexAbstract(
  invertedIndex: unknown,
  maxChars = 700,
): string {
  if (!invertedIndex || typeof invertedIndex !== "object" || Array.isArray(invertedIndex)) {
    return "";
  }
  const positions: Array<[number, string]> = [];
  for (const [word, idxs] of Object.entries(invertedIndex as Record<string, unknown>)) {
    if (!Array.isArray(idxs)) continue;
    for (const pos of idxs) {
      if (typeof pos === "number" && Number.isFinite(pos) && pos >= 0) {
        positions.push([pos, word]);
      }
    }
  }
  if (positions.length === 0) return "";
  positions.sort((a, b) => a[0] - b[0]);
  return positions
    .map((p) => p[1])
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxChars);
}

/**
 * Parses OpenAlex `/works` JSON results (zero API key, 250M+ scholarly works).
 */
export function parseOpenAlexResponse(json: unknown): WebSearchHit[] {
  if (!json || typeof json !== "object") return [];
  const results = (json as { results?: unknown[] }).results;
  if (!Array.isArray(results)) return [];

  const hits: WebSearchHit[] = [];
  for (const raw of results) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const title = String(obj.display_name ?? obj.title ?? "").replace(/\s+/g, " ").trim();
    if (!title) continue;

    const rawDoi = typeof obj.doi === "string" ? obj.doi.trim() : "";
    const doi = rawDoi ? rawDoi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "") : undefined;

    const primaryLoc =
      obj.primary_location && typeof obj.primary_location === "object"
        ? (obj.primary_location as Record<string, unknown>)
        : undefined;
    const primarySource =
      primaryLoc?.source && typeof primaryLoc.source === "object"
        ? (primaryLoc.source as Record<string, unknown>)
        : undefined;
    const openAccess =
      obj.open_access && typeof obj.open_access === "object"
        ? (obj.open_access as Record<string, unknown>)
        : undefined;

    const venue =
      typeof primarySource?.display_name === "string"
        ? primarySource.display_name.trim()
        : undefined;
    const pdfCandidate =
      (typeof primaryLoc?.pdf_url === "string" && primaryLoc.pdf_url.trim()) ||
      (typeof openAccess?.oa_url === "string" && openAccess.oa_url.trim()) ||
      undefined;
    const landingUrl =
      (typeof primaryLoc?.landing_page_url === "string" && primaryLoc.landing_page_url.trim()) ||
      (doi ? `https://doi.org/${doi}` : "") ||
      (typeof obj.id === "string" ? obj.id.trim() : "");
    if (!landingUrl) continue;

    const authors: string[] = [];
    if (Array.isArray(obj.authorships)) {
      for (const a of obj.authorships.slice(0, 8)) {
        const authorName = (a as { author?: { display_name?: string } })?.author?.display_name;
        if (typeof authorName === "string" && authorName.trim()) {
          authors.push(authorName.trim());
        }
      }
    }

    const year =
      typeof obj.publication_year === "number" && Number.isFinite(obj.publication_year)
        ? obj.publication_year
        : undefined;
    const citationCount =
      typeof obj.cited_by_count === "number" && Number.isFinite(obj.cited_by_count)
        ? obj.cited_by_count
        : undefined;

    const abstractText = reconstructOpenAlexAbstract(obj.abstract_inverted_index, 520);
    const metaParts = [
      authors.length > 0 ? authors.slice(0, 3).join(", ") + (authors.length > 3 ? " et al." : "") : "",
      venue ?? "",
      year ? String(year) : "",
      typeof citationCount === "number" ? `${citationCount} citations` : "",
    ].filter(Boolean);

    hits.push({
      title,
      url: landingUrl,
      snippet: abstractText || metaParts.join(" · ") || title,
      publishedDate: year ? String(year) : undefined,
      source: "openalex",
      authors: authors.length > 0 ? authors : undefined,
      year,
      venue,
      doi,
      citationCount,
      openAccessPdfUrl: pdfCandidate && isSafeHttpUrl(pdfCandidate) ? pdfCandidate : undefined,
    });
  }
  return hits;
}

/**
 * Parses official arXiv Atom XML feeds (`https://export.arxiv.org/api/query`).
 */
export function parseArXivAtomXml(xml: string): WebSearchHit[] {
  if (!xml || !xml.includes("<entry")) return [];
  const entries = xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? [];
  const hits: WebSearchHit[] = [];

  for (const entry of entries) {
    const idRaw = entry.match(/<id[^>]*>([\s\S]*?)<\/id>/i)?.[1]?.trim() ?? "";
    const titleRaw = entry.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
    const summaryRaw = entry.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i)?.[1] ?? "";
    const publishedRaw = entry.match(/<published[^>]*>([\s\S]*?)<\/published>/i)?.[1]?.trim() ?? "";

    const title = stripTagsCompact(titleRaw);
    if (!title || !idRaw) continue;

    const arxivMatch = idRaw.match(/arxiv\.org\/abs\/([^\s<]+)/i);
    const arxivId = arxivMatch?.[1]?.trim();
    const absUrl = arxivId ? `https://arxiv.org/abs/${arxivId}` : idRaw;
    const pdfUrl = arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : undefined;

    const authors = Array.from(entry.matchAll(/<author\b[\s\S]*?<name[^>]*>([\s\S]*?)<\/name>[\s\S]*?<\/author>/gi))
      .map((m) => stripTagsCompact(m[1] ?? ""))
      .filter(Boolean)
      .slice(0, 10);

    const yearMatch = publishedRaw.match(/\b(19|20)\d{2}\b/);
    const year = yearMatch ? Number(yearMatch[0]) : undefined;
    const doiRaw = entry.match(/<arxiv:doi[^>]*>([\s\S]*?)<\/arxiv:doi>/i)?.[1]?.trim();

    hits.push({
      title,
      url: absUrl,
      snippet: stripTagsCompact(summaryRaw).slice(0, 560),
      publishedDate: publishedRaw ? publishedRaw.slice(0, 10) : undefined,
      source: "arxiv",
      authors: authors.length > 0 ? authors : undefined,
      year,
      venue: "arXiv",
      doi: doiRaw || undefined,
      arxivId,
      openAccessPdfUrl: pdfUrl,
    });
  }
  return hits;
}

/**
 * Parses Crossref `/works` JSON results (zero API key, authoritative DOI registry).
 */
export function parseCrossrefResponse(json: unknown): WebSearchHit[] {
  if (!json || typeof json !== "object") return [];
  const items = (json as { message?: { items?: unknown[] } }).message?.items;
  if (!Array.isArray(items)) return [];

  const hits: WebSearchHit[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const rawTitles = Array.isArray(obj.title) ? obj.title : [];
    const title = stripTagsCompact(String(rawTitles[0] ?? ""));
    if (!title) continue;

    const doi = typeof obj.DOI === "string" && obj.DOI.trim() ? obj.DOI.trim() : undefined;
    const url =
      (typeof obj.URL === "string" && obj.URL.trim()) ||
      (doi ? `https://doi.org/${doi}` : "");
    if (!url) continue;

    const authors: string[] = [];
    if (Array.isArray(obj.author)) {
      for (const a of obj.author.slice(0, 8)) {
        const ao = a as { given?: string; family?: string; name?: string };
        const full = [ao.given, ao.family].filter(Boolean).join(" ").trim() || ao.name?.trim() || "";
        if (full) authors.push(full);
      }
    }

    const venueArr = Array.isArray(obj["container-title"]) ? obj["container-title"] : [];
    const venue = venueArr[0] ? stripTagsCompact(String(venueArr[0])) : undefined;

    const dateParts =
      (obj.published as { "date-parts"?: number[][] } | undefined)?.["date-parts"]?.[0] ??
      (obj["published-print"] as { "date-parts"?: number[][] } | undefined)?.["date-parts"]?.[0] ??
      (obj["published-online"] as { "date-parts"?: number[][] } | undefined)?.["date-parts"]?.[0] ??
      (obj.issued as { "date-parts"?: number[][] } | undefined)?.["date-parts"]?.[0];
    const year = typeof dateParts?.[0] === "number" ? dateParts[0] : undefined;
    const citationCount =
      typeof obj["is-referenced-by-count"] === "number"
        ? obj["is-referenced-by-count"]
        : undefined;

    let pdfUrl: string | undefined;
    if (Array.isArray(obj.link)) {
      for (const l of obj.link) {
        const lo = l as { URL?: string; "content-type"?: string };
        if (
          typeof lo.URL === "string" &&
          String(lo["content-type"] ?? "").toLowerCase().includes("pdf") &&
          isSafeHttpUrl(lo.URL)
        ) {
          pdfUrl = lo.URL;
          break;
        }
      }
    }

    const abstractText =
      typeof obj.abstract === "string" ? stripTagsCompact(obj.abstract).slice(0, 520) : "";
    const metaSummary = [
      authors.slice(0, 3).join(", ") + (authors.length > 3 ? " et al." : ""),
      venue ?? "",
      year ? String(year) : "",
    ]
      .filter(Boolean)
      .join(" · ");

    hits.push({
      title,
      url,
      snippet: abstractText || metaSummary || title,
      publishedDate: year ? String(year) : undefined,
      source: "crossref",
      authors: authors.length > 0 ? authors : undefined,
      year,
      venue,
      doi,
      citationCount,
      openAccessPdfUrl: pdfUrl,
    });
  }
  return hits;
}

/**
 * Parses Semantic Scholar public Graph API paper search JSON results.
 */
export function parseSemanticScholarResponse(json: unknown): WebSearchHit[] {
  if (!json || typeof json !== "object") return [];
  const data = (json as { data?: unknown[] }).data;
  if (!Array.isArray(data)) return [];

  const hits: WebSearchHit[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const title = String(obj.title ?? "").replace(/\s+/g, " ").trim();
    if (!title) continue;

    const extIds =
      obj.externalIds && typeof obj.externalIds === "object"
        ? (obj.externalIds as Record<string, unknown>)
        : undefined;
    const doi = typeof extIds?.DOI === "string" ? extIds.DOI.trim() : undefined;
    const arxivId = typeof extIds?.ArXiv === "string" ? extIds.ArXiv.trim() : undefined;

    const url =
      (typeof obj.url === "string" && obj.url.trim()) ||
      (doi ? `https://doi.org/${doi}` : "") ||
      (arxivId ? `https://arxiv.org/abs/${arxivId}` : "");
    if (!url) continue;

    const authors = Array.isArray(obj.authors)
      ? obj.authors
          .map((a) => String((a as { name?: string })?.name ?? "").trim())
          .filter(Boolean)
          .slice(0, 8)
      : [];
    const year = typeof obj.year === "number" ? obj.year : undefined;
    const venue = typeof obj.venue === "string" && obj.venue.trim() ? obj.venue.trim() : undefined;
    const citationCount =
      typeof obj.citationCount === "number" ? obj.citationCount : undefined;
    const oaPdfRaw = (obj.openAccessPdf as { url?: string } | undefined)?.url?.trim();
    const openAccessPdfUrl =
      oaPdfRaw && isSafeHttpUrl(oaPdfRaw)
        ? oaPdfRaw
        : arxivId
          ? `https://arxiv.org/pdf/${arxivId}.pdf`
          : undefined;
    const abstractText = typeof obj.abstract === "string" ? obj.abstract.trim().slice(0, 560) : "";

    hits.push({
      title,
      url,
      snippet: abstractText || [authors.slice(0, 3).join(", "), venue, year].filter(Boolean).join(" · ") || title,
      publishedDate: year ? String(year) : undefined,
      source: "semantic_scholar",
      authors: authors.length > 0 ? authors : undefined,
      year,
      venue,
      doi,
      arxivId,
      citationCount,
      openAccessPdfUrl,
    });
  }
  return hits;
}

/**
 * Parses official NCBI PubMed `esummary.fcgi?retmode=json` results (zero API key).
 */
export function parsePubMedSummaryResponse(json: unknown): WebSearchHit[] {
  if (!json || typeof json !== "object") return [];
  const result = (json as { result?: Record<string, unknown> }).result;
  if (!result || typeof result !== "object") return [];
  const uids = Array.isArray(result.uids) ? result.uids.map(String) : [];

  const hits: WebSearchHit[] = [];
  for (const pmid of uids) {
    const rec = result[pmid] as Record<string, unknown> | undefined;
    if (!rec || typeof rec !== "object") continue;
    const title = stripTagsCompact(String(rec.title ?? "")).replace(/\.$/, "");
    if (!title) continue;

    const authors = Array.isArray(rec.authors)
      ? rec.authors
          .map((a) => String((a as { name?: string })?.name ?? "").trim())
          .filter(Boolean)
          .slice(0, 8)
      : [];
    const pubDate = String(rec.pubdate ?? "").trim();
    const yearMatch = pubDate.match(/\b(19|20)\d{2}\b/);
    const year = yearMatch ? Number(yearMatch[0]) : undefined;
    const venue = String(rec.fulljournalname ?? rec.source ?? "").trim() || undefined;

    let doi: string | undefined;
    let pmcId: string | undefined;
    if (Array.isArray(rec.articleids)) {
      for (const aid of rec.articleids) {
        const ao = aid as { idtype?: string; value?: string };
        if (ao.idtype === "doi" && ao.value) doi = ao.value.trim();
        if (ao.idtype === "pmc" && ao.value) pmcId = ao.value.trim();
      }
    }

    const snippet = [
      authors.slice(0, 3).join(", ") + (authors.length > 3 ? " et al." : ""),
      venue ?? "",
      pubDate,
      `PMID: ${pmid}`,
      doi ? `DOI: ${doi}` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    hits.push({
      title,
      url: `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(pmid)}/`,
      snippet,
      publishedDate: pubDate || undefined,
      source: "pubmed",
      authors: authors.length > 0 ? authors : undefined,
      year,
      venue,
      doi,
      openAccessPdfUrl: pmcId
        ? `https://pmc.ncbi.nlm.nih.gov/articles/${encodeURIComponent(pmcId)}/pdf/`
        : undefined,
    });
  }
  return hits;
}

/**
 * Parses MediaWiki / Wikipedia `action=query&list=search&format=json` results.
 */
export function parseWikipediaSearchResponse(
  json: unknown,
  lang: "en" | "zh" = "en",
): WebSearchHit[] {
  if (!json || typeof json !== "object") return [];
  const list = (json as { query?: { search?: unknown[] } }).query?.search;
  if (!Array.isArray(list)) return [];

  const hits: WebSearchHit[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const title = String(obj.title ?? "").trim();
    if (!title) continue;
    const snippet = stripTagsCompact(String(obj.snippet ?? "")).slice(0, 500);
    const url = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
    hits.push({
      title: `${title} — Wikipedia`,
      url,
      snippet: snippet || title,
      publishedDate: typeof obj.timestamp === "string" ? obj.timestamp.slice(0, 10) : undefined,
      source: "wikipedia",
    });
  }
  return hits;
}

function unwrapDuckDuckGoRedirectUrl(rawHref: string): string {
  const decoded = decodeXmlAndHtmlEntities(rawHref).trim();
  const normalized = decoded.startsWith("//") ? `https:${decoded}` : decoded;
  try {
    const u = new URL(normalized);
    if (u.hostname.endsWith("duckduckgo.com") && u.pathname.startsWith("/l/")) {
      const uddg = u.searchParams.get("uddg");
      if (uddg && isSafeHttpUrl(uddg)) {
        return uddg;
      }
    }
    return isSafeHttpUrl(u.toString()) ? u.toString() : "";
  } catch {
    return "";
  }
}

/**
 * Parses DuckDuckGo HTML / Lite search pages cleanly.
 * If DuckDuckGo returns an anti-bot or challenge page, immediately returns `[]` without
 * attempting any bypass so fallback engines handle the query smoothly.
 */
export function parseDuckDuckGoHtmlResponse(html: string): WebSearchHit[] {
  if (!html || !html.trim()) return [];
  // Respect anti-bot / CAPTCHA pages strictly: abort parsing cleanly
  if (
    /anomaly-modal|challenge-form|please\s+complete\s+the\s+following\s+challenge|verify\s+you\s+are\s+human|g-recaptcha|cf-challenge/i.test(
      html,
    )
  ) {
    return [];
  }

  const hits: WebSearchHit[] = [];
  const seenUrls = new Set<string>();

  // Format A: html.duckduckgo.com/html/ (`result__a` + `result__snippet`)
  const linkRegex =
    /<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex =
    /<(?:a|div|span)\b[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/gi;

  const links = Array.from(html.matchAll(linkRegex));
  const snippets = Array.from(html.matchAll(snippetRegex)).map((m) => stripTagsCompact(m[1] ?? ""));

  links.forEach((m, idx) => {
    const url = unwrapDuckDuckGoRedirectUrl(m[1] ?? "");
    const title = stripTagsCompact(m[2] ?? "");
    if (!url || !title || seenUrls.has(url)) return;
    seenUrls.add(url);
    hits.push({
      title,
      url,
      snippet: (snippets[idx] ?? title).slice(0, 520),
      source: "duckduckgo",
    });
  });

  if (hits.length > 0) {
    return hits;
  }

  // Format B: lite.duckduckgo.com/lite/ (`result-link` + `result-snippet`)
  const liteLinks = Array.from(
    html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*class="[^"]*result-link[^"]*"[^>]*>([\s\S]*?)<\/a>/gi),
  );
  const liteSnippets = Array.from(
    html.matchAll(/<td\b[^>]*class="[^"]*result-snippet[^"]*"[^>]*>([\s\S]*?)<\/td>/gi),
  ).map((m) => stripTagsCompact(m[1] ?? ""));

  liteLinks.forEach((m, idx) => {
    const url = unwrapDuckDuckGoRedirectUrl(m[1] ?? "");
    const title = stripTagsCompact(m[2] ?? "");
    if (!url || !title || seenUrls.has(url)) return;
    seenUrls.add(url);
    hits.push({
      title,
      url,
      snippet: (liteSnippets[idx] ?? title).slice(0, 520),
      source: "duckduckgo",
    });
  });

  return hits;
}

/**
 * Parses DuckDuckGo Instant Answer JSON API (`https://api.duckduckgo.com/?format=json`).
 */
export function parseDuckDuckGoInstantAnswerResponse(json: unknown): WebSearchHit[] {
  if (!json || typeof json !== "object") return [];
  const obj = json as Record<string, unknown>;
  const hits: WebSearchHit[] = [];

  const abstractText = String(obj.AbstractText ?? "").trim();
  const abstractUrl = String(obj.AbstractURL ?? "").trim();
  const heading = String(obj.Heading ?? "").trim();
  if (abstractText && abstractUrl && isSafeHttpUrl(abstractUrl)) {
    hits.push({
      title: heading || abstractUrl,
      url: abstractUrl,
      snippet: abstractText.slice(0, 600),
      source: "duckduckgo",
    });
  }

  const walkTopics = (topics: unknown[]) => {
    for (const entry of topics) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      if (Array.isArray(item.Topics)) {
        walkTopics(item.Topics);
        continue;
      }
      const firstUrl = typeof item.FirstURL === "string" ? item.FirstURL.trim() : "";
      const text = typeof item.Text === "string" ? item.Text.trim() : "";
      if (firstUrl && text && isSafeHttpUrl(firstUrl)) {
        const dashIdx = text.indexOf(" - ");
        const title = dashIdx > 0 && dashIdx < 90 ? text.slice(0, dashIdx).trim() : text.slice(0, 80);
        hits.push({
          title,
          url: firstUrl,
          snippet: text.slice(0, 500),
          source: "duckduckgo",
        });
      }
      if (hits.length >= 8) break;
    }
  };

  if (Array.isArray(obj.RelatedTopics)) {
    walkTopics(obj.RelatedTopics);
  }

  return hits;
}

/**
 * Parses self-hosted SearXNG JSON API results (`/search?format=json`).
 */
export function parseSearXNGResponse(json: unknown): WebSearchHit[] {
  if (!json || typeof json !== "object") return [];
  const results = (json as { results?: unknown[] }).results;
  if (!Array.isArray(results)) return [];
  const hits: WebSearchHit[] = [];
  for (const raw of results) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const url = typeof obj.url === "string" ? obj.url.trim() : "";
    if (!url || !isSafeHttpUrl(url)) continue;
    const title = String(obj.title ?? url).replace(/\s+/g, " ").trim();
    const snippet = String(obj.content ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
    const engine = typeof obj.engine === "string" && obj.engine.trim() ? obj.engine.trim() : "searxng";
    hits.push({
      title,
      url,
      snippet: snippet || title,
      publishedDate: typeof obj.publishedDate === "string" ? obj.publishedDate : undefined,
      source: `searxng:${engine}`,
    });
  }
  return hits;
}

function canonicalizeDedupeUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = "";
    for (const k of Array.from(u.searchParams.keys())) {
      if (k.toLowerCase().startsWith("utm_") || k === "ref") {
        u.searchParams.delete(k);
      }
    }
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .trim();
}

/**
 * Deduplicates and merges hits returned across multiple free search engines (preserving
 * the richest DOI, arXiv ID, open-access PDF URL, citation count, and longest abstract/snippet).
 */
export function deduplicateAndRankWebHits(hits: WebSearchHit[], limit: number): WebSearchHit[] {
  const merged: WebSearchHit[] = [];
  const indexByKey = new Map<string, number>();

  for (const hit of hits) {
    if (!hit.url || !hit.title) continue;
    const keys: string[] = [];
    if (hit.doi) keys.push(`doi:${hit.doi.toLowerCase().trim()}`);
    if (hit.arxivId) keys.push(`arxiv:${hit.arxivId.toLowerCase().replace(/v\d+$/, "")}`);
    keys.push(`url:${canonicalizeDedupeUrl(hit.url)}`);
    const titleKey = normalizeTitleKey(hit.title);
    if (titleKey.length >= 16) keys.push(`title:${titleKey}`);

    let existingIdx: number | undefined;
    for (const k of keys) {
      if (indexByKey.has(k)) {
        existingIdx = indexByKey.get(k);
        break;
      }
    }

    if (existingIdx !== undefined) {
      const prev = merged[existingIdx]!;
      const combinedSources = Array.from(
        new Set([prev.source, hit.source].filter(Boolean).flatMap((s) => String(s).split("+"))),
      ).join("+");
      merged[existingIdx] = {
        ...prev,
        snippet: hit.snippet.length > prev.snippet.length ? hit.snippet : prev.snippet,
        publishedDate: prev.publishedDate ?? hit.publishedDate,
        authors: prev.authors && prev.authors.length >= (hit.authors?.length ?? 0) ? prev.authors : (hit.authors ?? prev.authors),
        year: prev.year ?? hit.year,
        venue: prev.venue && prev.venue !== "arXiv" ? prev.venue : (hit.venue ?? prev.venue),
        doi: prev.doi ?? hit.doi,
        arxivId: prev.arxivId ?? hit.arxivId,
        citationCount:
          typeof prev.citationCount === "number" && typeof hit.citationCount === "number"
            ? Math.max(prev.citationCount, hit.citationCount)
            : (prev.citationCount ?? hit.citationCount),
        openAccessPdfUrl: prev.openAccessPdfUrl ?? hit.openAccessPdfUrl,
        source: combinedSources || prev.source,
      };
      for (const k of keys) indexByKey.set(k, existingIdx);
    } else {
      const idx = merged.length;
      merged.push({ ...hit });
      for (const k of keys) indexByKey.set(k, idx);
    }
  }

  return merged.slice(0, Math.max(1, limit));
}
