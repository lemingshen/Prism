/**
 * Lightweight zero-dependency URL canonicalization utilities for web/academic sources.
 * Shared between provider clients, Markdown rendering (`sidebar.js`), and inline source markers
 * without pulling provider/network code into the UI bundle.
 */

const ARXIV_URL_RE =
  /(?:^|\/\/)(?:(?:www|export)\.)?(?:arxiv\.org\/(?:abs|pdf|html)|ar5iv\.labs\.arxiv\.org\/html)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?(?:\.pdf)?(?:[/?#]|$)/i;
const DOI_URL_RE = /(?:^|\/\/)(?:dx\.)?doi\.org\/(10\.\d{4,9}\/[^\s#?]+)/i;
const ACL_URL_RE = /(?:^|\/\/)(?:www\.)?aclanthology\.org\/([A-Za-z0-9._-]+?)(?:\.pdf)?(?:\/|[?#]|$)/i;
const TRACKING_QUERY_PARAMS = new Set([
  "ref",
  "source",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "si",
  "spm",
]);

export function extractArxivIdFromUrl(rawUrl: string): string | null {
  const m = rawUrl.match(ARXIV_URL_RE);
  return m?.[1] ? m[1].toLowerCase() : null;
}

/**
 * Normalizes a web source URL to a canonical identity key so mirrors/variants of the same
 * paper (e.g. `arxiv.org/abs/2010.01264` vs `arxiv.org/pdf/2010.01264v2.pdf`, OpenReview
 * `/forum` vs `/pdf`, tracking params, fragments, trailing slashes) deduplicate cleanly.
 */
export function canonicalizeWebSourceUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const arxivId = extractArxivIdFromUrl(trimmed);
  if (arxivId) {
    return `arxiv:${arxivId}`;
  }
  const doiMatch = trimmed.match(DOI_URL_RE);
  if (doiMatch?.[1]) {
    return `doi:${doiMatch[1].toLowerCase().replace(/\/+$/, "")}`;
  }
  const aclMatch = trimmed.match(ACL_URL_RE);
  if (aclMatch?.[1]) {
    return `acl:${aclMatch[1].toLowerCase()}`;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase().replace(/^(?:www|m)\./, "");
    if (host === "openreview.net" && /^\/(?:forum|pdf)\/?$/i.test(parsed.pathname)) {
      const id = parsed.searchParams.get("id")?.trim();
      if (id) {
        return `openreview:${id}`;
      }
    }
    const cleanParams: Array<[string, string]> = [];
    parsed.searchParams.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (lower.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(lower)) {
        return;
      }
      cleanParams.push([key, value]);
    });
    cleanParams.sort(([a], [b]) => a.localeCompare(b));
    const query =
      cleanParams.length > 0
        ? `?${cleanParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")}`
        : "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${host}${pathname}${query}`;
  } catch {
    return trimmed.replace(/#.*$/, "").replace(/\/+$/, "").toLowerCase();
  }
}
