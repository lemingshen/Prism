/**
 * Pure TypeScript parsers for Web Fetch & Optional BYOK Web Search (FR-8.2):
 * - Safe URL validation & HTML-to-readable-text extraction
 * - Tavily, Brave Search, and Serper BYOK search result parsers
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

export interface WebSearchHit {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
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
