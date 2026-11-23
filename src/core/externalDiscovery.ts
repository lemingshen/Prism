/**
 * Pure TypeScript parsers for External Literature Discovery & Web Fetch/Search (FR-8.1 & FR-8.2):
 * - OpenAlex academic works & citation/reference network parsing
 * - Safe URL validation & HTML-to-readable-text extraction
 * - Tavily, Brave Search, and Serper BYOK search result parsers
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import { normalizeDoi, reconstructOpenAlexAbstract } from "./libraryMutations";

export interface OpenAlexWorkSummary {
  openAlexId: string;
  doi?: string;
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  citedByCount: number;
  abstractText: string;
  url?: string;
  openAccessPdfUrl?: string;
  referencedWorksCount: number;
}

export interface WebSearchHit {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
}

/**
 * Parses a single OpenAlex Work JSON object into a compact, grounded scholarly record (`FR-8.1`).
 */
export function parseOpenAlexWork(raw: unknown): OpenAlexWorkSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const w = raw as Record<string, unknown>;
  const idRaw = typeof w.id === "string" ? w.id.trim() : "";
  const title = typeof w.display_name === "string"
    ? w.display_name.trim()
    : typeof w.title === "string"
      ? w.title.trim()
      : "";
  if (!idRaw && !title) return null;

  const openAlexId = idRaw.replace(/^https?:\/\/openalex\.org\//i, "");
  const doi = typeof w.doi === "string" && w.doi.trim() ? normalizeDoi(w.doi) : undefined;
  const year = typeof w.publication_year === "number" ? w.publication_year : undefined;
  const citedByCount = typeof w.cited_by_count === "number" ? w.cited_by_count : 0;

  const authors: string[] = [];
  if (Array.isArray(w.authorships)) {
    for (const a of w.authorships.slice(0, 12)) {
      const name = (a as { author?: { display_name?: string } })?.author?.display_name?.trim();
      if (name) authors.push(name);
    }
  }

  const primaryLoc = w.primary_location as
    | {
        source?: { display_name?: string };
        landing_page_url?: string;
        pdf_url?: string;
      }
    | undefined;
  const openAccess = w.open_access as { oa_url?: string } | undefined;
  const venue = primaryLoc?.source?.display_name?.trim() || undefined;
  const openAccessPdfUrl = primaryLoc?.pdf_url?.trim() || openAccess?.oa_url?.trim() || undefined;
  const url =
    primaryLoc?.landing_page_url?.trim() ||
    (doi ? `https://doi.org/${doi}` : undefined) ||
    (openAlexId ? `https://openalex.org/${openAlexId}` : undefined);

  const abstractText = reconstructOpenAlexAbstract(
    w.abstract_inverted_index as Record<string, number[]> | undefined,
  );
  const referencedWorksCount = Array.isArray(w.referenced_works) ? w.referenced_works.length : 0;

  return {
    openAlexId,
    doi,
    title: title || "Untitled work",
    authors,
    year,
    venue,
    citedByCount,
    abstractText: abstractText.slice(0, 1200),
    url,
    openAccessPdfUrl,
    referencedWorksCount,
  };
}

export function parseOpenAlexWorksResponse(json: unknown): OpenAlexWorkSummary[] {
  if (!json || typeof json !== "object") return [];
  const obj = json as { results?: unknown[] };
  if (!Array.isArray(obj.results)) return [];
  return obj.results
    .map((item) => parseOpenAlexWork(item))
    .filter((w): w is OpenAlexWorkSummary => w !== null);
}

/**
 * Validates that a URL is an allowed public HTTP(S) web URL (`FR-8.2`).
 */
export function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (!host || host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "0.0.0.0") {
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
