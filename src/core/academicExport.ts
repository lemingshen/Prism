/**
 * Academic Citation Copy & BibTeX Export Engine (Epic 12: FR-12.2).
 * - Resolves Better BibTeX / Zotero native `citationKey` / `Extra` `Citation Key:` keys,
 *   with deterministic `authorYearFirstword` fallback (e.g. `diao2021heterofl`).
 * - Converts inline Prism citations (`[1]`, `[p. 4]`, `[Author 2024, p. 4]`, `[1, 2]`) into
 *   LaTeX / Overleaf (`\cite{...}` / `\cite[p.~4]{...}`) or Obsidian / Pandoc (`[@..., p. 4]`)
 *   without touching math (`$...$`, `$$...$$`, `\[...\]`) or code blocks.
 * - Generates clean BibTeX entries for all cited Zotero items.
 *
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable in Vitest.
 */

import type { CitationAnchor } from "./types";

export interface AcademicCreator {
  firstName?: string;
  lastName?: string;
  name?: string;
  creatorType?: string;
}

export interface AcademicItemMetadata {
  itemKey: string;
  itemType?: string;
  title: string;
  creators: AcademicCreator[];
  date?: string;
  year?: string;
  publicationTitle?: string;
  proceedingsTitle?: string;
  conferenceName?: string;
  bookTitle?: string;
  publisher?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  url?: string;
  isbn?: string;
  issn?: string;
  archiveID?: string;
  extra?: string;
  /** Native Zotero 8+ `citationKey` field, if present */
  citationKeyField?: string;
  /** Better BibTeX KeyManager citekey, if BBT is installed */
  betterBibTeXKey?: string;
}

const CITEKEY_STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "in",
  "on",
  "for",
  "to",
  "with",
  "and",
  "or",
  "at",
  "by",
  "from",
  "into",
  "as",
  "is",
  "are",
  "be",
  "via",
  "towards",
  "toward",
  "about",
  "over",
  "under",
]);

function foldAsciiAlnum(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function sanitizeCitekey(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[{}(),\\~#%"]/g, "");
}

/**
 * Extracts a pinned `Citation Key: ...` line from a Zotero item's `Extra` field.
 */
export function extractExtraCitationKey(extra?: string): string | null {
  if (!extra) return null;
  const match = extra.match(/^\s*Citation\s+Key\s*:\s*([^\r\n]+)$/im);
  if (!match?.[1]) return null;
  const cleaned = sanitizeCitekey(match[1]);
  return cleaned || null;
}

function extractYearString(meta: Pick<AcademicItemMetadata, "year" | "date">): string {
  const fromYear = (meta.year ?? "").match(/\b(1[5-9]\d{2}|20\d{2})\b/)?.[0];
  if (fromYear) return fromYear;
  const fromDate = (meta.date ?? "").match(/\b(1[5-9]\d{2}|20\d{2})\b/)?.[0];
  return fromDate ?? "";
}

function extractFirstAuthorSurname(creators: AcademicCreator[]): string {
  const authors = creators.filter(
    (c) => !c.creatorType || c.creatorType === "author" || c.creatorType === "presenter",
  );
  const first = authors[0] ?? creators[0];
  if (!first) return "";
  if (first.lastName?.trim()) {
    return foldAsciiAlnum(first.lastName);
  }
  if (first.name?.trim()) {
    const tokens = first.name.trim().split(/\s+/);
    return foldAsciiAlnum(tokens[tokens.length - 1] ?? first.name);
  }
  if (first.firstName?.trim()) {
    return foldAsciiAlnum(first.firstName);
  }
  return "";
}

function extractFirstTitleWord(title: string): string {
  const words = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  for (const word of words) {
    if (word.length >= 2 && !CITEKEY_STOP_WORDS.has(word)) {
      return word;
    }
  }
  return words[0] ?? "";
}

/**
 * Resolves a single item's citekey with priority:
 * 1. Better BibTeX runtime key (`betterBibTeXKey`)
 * 2. Zotero native `citationKey` field (`citationKeyField`)
 * 3. `Extra` field `Citation Key: ...`
 * 4. Deterministic `firstAuthorLastName + year + firstTitleWord` (e.g. `diao2021heterofl`)
 */
export function resolveCitekey(meta: AcademicItemMetadata): string {
  const bbt = meta.betterBibTeXKey ? sanitizeCitekey(meta.betterBibTeXKey) : "";
  if (bbt) return bbt;

  const nativeField = meta.citationKeyField ? sanitizeCitekey(meta.citationKeyField) : "";
  if (nativeField) return nativeField;

  const fromExtra = extractExtraCitationKey(meta.extra);
  if (fromExtra) return fromExtra;

  const author = extractFirstAuthorSurname(meta.creators);
  const year = extractYearString(meta);
  const titleWord = extractFirstTitleWord(meta.title);
  const combined = `${author}${year}${titleWord}`;
  if (combined && /[a-z]/.test(combined)) {
    return combined;
  }

  const keyFallback = meta.itemKey.toLowerCase().replace(/[^a-z0-9]/g, "");
  return `ref${keyFallback || "item"}`;
}

/**
 * Resolves deterministic, collision-free citekeys for a set of items.
 */
export function resolveCitekeysForItems(items: AcademicItemMetadata[]): Record<string, string> {
  const map: Record<string, string> = {};
  const used = new Set<string>();

  for (const item of items) {
    if (!item.itemKey || map[item.itemKey]) continue;
    const base = resolveCitekey(item);
    let candidate = base;
    let suffixIdx = 1;
    while (used.has(candidate.toLowerCase())) {
      candidate = suffixIdx <= 25 ? `${base}${String.fromCharCode(97 + suffixIdx)}` : `${base}_${suffixIdx + 1}`;
      suffixIdx += 1;
    }
    used.add(candidate.toLowerCase());
    map[item.itemKey] = candidate;
  }

  return map;
}

interface ProtectedTextResult {
  masked: string;
  restore: (text: string) => string;
}

/**
 * Temporarily masks fenced code blocks, inline code spans, and LaTeX math segments
 * (`$$...$$`, `$...$`, `\[...\]`, `\(...\)`) so citation rewriting never corrupts
 * code arrays (`arr[1]`) or mathematical notation (`x[1]`, `f[n]`).
 */
function protectCodeAndMath(markdown: string): ProtectedTextResult {
  const placeholders: string[] = [];
  const tokenFor = (idx: number) => `\uE000PRISM_KEEP_${idx}\uE001`;
  const stash = (match: string): string => {
    const idx = placeholders.length;
    placeholders.push(match);
    return tokenFor(idx);
  };

  let masked = markdown;
  // 1. Fenced code blocks
  masked = masked.replace(/(^|\n)(```|~~~)[^\n]*\n[\s\S]*?\n\2(?=\n|$)/g, stash);
  // 2. Inline code spans
  masked = masked.replace(/`+[^`\n]+`+/g, stash);
  // 3. Display math $$...$$ and \[...\]
  masked = masked.replace(/\$\$[\s\S]*?\$\$/g, stash);
  masked = masked.replace(/\\\[[\s\S]*?\\\]/g, stash);
  // 4. Inline math \(...\) and $...$ (non-greedy, single-line, avoiding escaped \$ and currency like "$5 and $10")
  masked = masked.replace(/\\\([\s\S]*?\\\)/g, stash);
  masked = masked.replace(/(?<!\\)\$(?!\s)(?:\\.|[^$\\\n])+(?<!\s)\$/g, stash);

  return {
    masked,
    restore: (text: string) =>
      text.replace(/\uE000PRISM_KEEP_(\d+)\uE001/g, (_m, idxStr: string) => {
        const idx = Number(idxStr);
        return placeholders[idx] ?? "";
      }),
  };
}

interface ResolvedCitationToken {
  citekey: string;
  itemKey: string;
  pageNumber?: number;
}

function buildAnchorLookup(citations: CitationAnchor[]): Map<string, CitationAnchor> {
  const map = new Map<string, CitationAnchor>();
  for (const cit of citations) {
    if (cit.id?.trim()) {
      const k = cit.id.trim().toLowerCase();
      if (!map.has(k)) map.set(k, cit);
    }
    if (cit.label?.trim()) {
      const k = cit.label.trim().toLowerCase();
      if (!map.has(k)) map.set(k, cit);
    }
    if (cit.pageNumber > 0) {
      const pageKey = `p. ${cit.pageNumber}`;
      if (!map.has(pageKey)) map.set(pageKey, cit);
    }
  }
  return map;
}

function resolveBracketCitations(
  inner: string,
  lookup: Map<string, CitationAnchor>,
  citekeyByItemKey: Record<string, string>,
  fallbackCitekey?: { itemKey: string; citekey: string },
): ResolvedCitationToken[] | null {
  const trimmed = inner.trim();
  if (!trimmed || trimmed.length > 96) return null;

  const toToken = (anchor: CitationAnchor, explicitPage?: number): ResolvedCitationToken | null => {
    const citekey = citekeyByItemKey[anchor.itemKey];
    if (!citekey) return null;
    const pageNumber =
      explicitPage && explicitPage > 0
        ? explicitPage
        : anchor.pageNumber > 0
          ? anchor.pageNumber
          : undefined;
    return { citekey, itemKey: anchor.itemKey, pageNumber };
  };

  // Direct exact match (`[1]`, `[S1]`, `[Diao et al. 2021, p. 4]`, `[p. 4]`)
  const direct = lookup.get(trimmed.toLowerCase());
  if (direct) {
    const tok = toToken(direct);
    return tok ? [tok] : null;
  }

  // Fallback `[p. N]` or `[pp. N-M]` when single active paper is known
  const pageOnly = trimmed.match(/^pp?\.\s*(\d+)(?:[-–]\d+)?$/i);
  if (pageOnly && fallbackCitekey) {
    const pageNum = Number(pageOnly[1]);
    return [
      {
        citekey: fallbackCitekey.citekey,
        itemKey: fallbackCitekey.itemKey,
        pageNumber: Number.isFinite(pageNum) && pageNum > 0 ? pageNum : undefined,
      },
    ];
  }

  // Multi-citation bracket lists like `[1, 2]` or `[1; 2; 3]`
  if (/[,;]/.test(trimmed)) {
    const parts = trimmed
      .split(/\s*[;,]\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2 && parts.length <= 12) {
      const resolved: ResolvedCitationToken[] = [];
      for (const part of parts) {
        const hit = lookup.get(part.toLowerCase());
        if (!hit) {
          return null;
        }
        const tok = toToken(hit);
        if (!tok) return null;
        resolved.push(tok);
      }
      if (resolved.length === parts.length) {
        return resolved;
      }
    }
  }

  return null;
}

function renderCitationGroup(
  tokens: ResolvedCitationToken[],
  style: "latex" | "obsidian",
): string {
  // Deduplicate exact (citekey, pageNumber) pairs in order
  const unique: ResolvedCitationToken[] = [];
  const seen = new Set<string>();
  for (const t of tokens) {
    const sig = `${t.citekey}|${t.pageNumber ?? ""}`;
    if (!seen.has(sig)) {
      seen.add(sig);
      unique.push(t);
    }
  }

  if (style === "obsidian") {
    const inner = unique
      .map((t) => (t.pageNumber ? `@${t.citekey}, p. ${t.pageNumber}` : `@${t.citekey}`))
      .join("; ");
    return `[${inner}]`;
  }

  // LaTeX / Overleaf formatting:
  // - Single citation with page -> `\cite[p.~4]{key}`
  // - Multiple citations with no distinct pages -> `\cite{key1,key2}`
  // - Multiple citations where pages are present -> combine into `\cite[p.~4]{key1}\cite[p.~7]{key2}` or `\cite{key1,key2}` if none have pages
  if (unique.length === 1) {
    const t = unique[0]!;
    return t.pageNumber ? `\\cite[p.~${t.pageNumber}]{${t.citekey}}` : `\\cite{${t.citekey}}`;
  }

  const allSameNoPage = unique.every((t) => !t.pageNumber);
  if (allSameNoPage) {
    const keys = Array.from(new Set(unique.map((t) => t.citekey)));
    return `\\cite{${keys.join(",")}}`;
  }

  return unique
    .map((t) => (t.pageNumber ? `\\cite[p.~${t.pageNumber}]{${t.citekey}}` : `\\cite{${t.citekey}}`))
    .join("");
}

/**
 * Rewrites inline Prism citation markers in Markdown into LaTeX (`\cite{...}`) or
 * Obsidian / Pandoc (`[@...]`) citations while preserving all LaTeX math and code blocks.
 */
export function formatMarkdownWithAcademicCitations(
  markdown: string,
  citations: CitationAnchor[],
  citekeyByItemKey: Record<string, string>,
  style: "latex" | "obsidian",
  options?: { fallbackItemKey?: string },
): { text: string; citedItemKeys: string[]; convertedCount: number } {
  if (!markdown) {
    return { text: "", citedItemKeys: [], convertedCount: 0 };
  }

  const lookup = buildAnchorLookup(citations);
  const fallbackKey = options?.fallbackItemKey;
  const fallbackCitekey =
    fallbackKey && citekeyByItemKey[fallbackKey]
      ? { itemKey: fallbackKey, citekey: citekeyByItemKey[fallbackKey]! }
      : undefined;

  const { masked, restore } = protectCodeAndMath(markdown);
  const citedKeysSet = new Set<string>();
  let convertedCount = 0;

  // Match runs of one or more adjacent citation brackets: `[1]`, `[1][2]`, `[1], [2]`
  const runRegex = /(\[[^\]\n]+\])(?!\()(?:\s*,?\s*(\[[^\]\n]+\])(?!\())*/g;

  const rewritten = masked.replace(runRegex, (fullMatch) => {
    const brackets = Array.from(fullMatch.matchAll(/\[([^\]\n]+)\]/g)).map((m) => m[1] ?? "");
    const allTokens: ResolvedCitationToken[] = [];

    for (const inner of brackets) {
      const resolved = resolveBracketCitations(inner, lookup, citekeyByItemKey, fallbackCitekey);
      if (!resolved || resolved.length === 0) {
        // Leave non-citation bracket runs (e.g. prose notes or markdown checkboxes `[x]`) untouched
        return fullMatch;
      }
      allTokens.push(...resolved);
    }

    for (const tok of allTokens) {
      citedKeysSet.add(tok.itemKey);
    }
    convertedCount += allTokens.length;
    return renderCitationGroup(allTokens, style);
  });

  // Also include explicitly attached citations even if the author referenced them prose-only
  for (const cit of citations) {
    if (cit.itemKey && citekeyByItemKey[cit.itemKey]) {
      citedKeysSet.add(cit.itemKey);
    }
  }

  return {
    text: restore(rewritten),
    citedItemKeys: Array.from(citedKeysSet),
    convertedCount,
  };
}

function escapeBibTeXValue(raw: string): string {
  return raw
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%#_])/g, "\\$1");
}

function mapZoteroTypeToBibTeX(itemType?: string, meta?: AcademicItemMetadata): string {
  switch ((itemType ?? "").trim()) {
    case "journalArticle":
    case "magazineArticle":
    case "newspaperArticle":
      return "article";
    case "conferencePaper":
      return "inproceedings";
    case "book":
      return "book";
    case "bookSection":
      return "incollection";
    case "thesis":
      return "phdthesis";
    case "report":
      return "techreport";
    case "preprint":
    case "manuscript":
      return "misc";
    default:
      if (meta?.proceedingsTitle || meta?.conferenceName) return "inproceedings";
      if (meta?.publicationTitle) return "article";
      return "misc";
  }
}

function formatBibTeXAuthors(creators: AcademicCreator[]): string {
  const filtered = creators.filter(
    (c) => !c.creatorType || c.creatorType === "author" || c.creatorType === "presenter",
  );
  const list = filtered.length > 0 ? filtered : creators;
  const formatted: string[] = [];
  for (const c of list) {
    if (c.lastName && c.firstName) {
      formatted.push(`${escapeBibTeXValue(c.lastName)}, ${escapeBibTeXValue(c.firstName)}`);
    } else if (c.lastName) {
      formatted.push(escapeBibTeXValue(c.lastName));
    } else if (c.name) {
      formatted.push(`{${escapeBibTeXValue(c.name)}}`);
    } else if (c.firstName) {
      formatted.push(escapeBibTeXValue(c.firstName));
    }
  }
  return formatted.join(" and ");
}

function extractArXivId(meta: AcademicItemMetadata): string | null {
  const candidates = [meta.archiveID, meta.extra, meta.url].filter(
    (s): s is string => Boolean(s && s.trim()),
  );
  for (const text of candidates) {
    const match = text.match(/arXiv[:/\s]+(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})/i);
    if (match?.[1]) return match[1];
  }
  return null;
}

/**
 * Generates a clean BibTeX entry for a single Zotero item.
 */
export function formatBibTeXEntry(meta: AcademicItemMetadata, citekey?: string): string {
  const key = citekey?.trim() || resolveCitekey(meta);
  const entryType = mapZoteroTypeToBibTeX(meta.itemType, meta);
  const fields: Array<[string, string]> = [];

  const authors = formatBibTeXAuthors(meta.creators);
  if (authors) fields.push(["author", `{${authors}}`]);

  if (meta.title?.trim()) {
    fields.push(["title", `{{${escapeBibTeXValue(meta.title)}}}`]);
  }

  const venue =
    entryType === "inproceedings"
      ? meta.proceedingsTitle || meta.conferenceName || meta.publicationTitle
      : entryType === "incollection"
        ? meta.bookTitle || meta.publicationTitle
        : meta.publicationTitle;

  if (venue?.trim()) {
    const fieldName =
      entryType === "inproceedings" || entryType === "incollection" ? "booktitle" : "journal";
    fields.push([fieldName, `{${escapeBibTeXValue(venue)}}`]);
  }

  const year = extractYearString(meta);
  if (year) fields.push(["year", `{${year}}`]);

  if (meta.volume?.trim()) fields.push(["volume", `{${escapeBibTeXValue(meta.volume)}}`]);
  if (meta.issue?.trim()) fields.push(["number", `{${escapeBibTeXValue(meta.issue)}}`]);
  if (meta.pages?.trim()) {
    fields.push(["pages", `{${escapeBibTeXValue(meta.pages.replace(/\u2013|\u2014/g, "--"))}}`]);
  }
  if (meta.publisher?.trim()) {
    fields.push(["publisher", `{${escapeBibTeXValue(meta.publisher)}}`]);
  }
  if (meta.doi?.trim()) {
    fields.push(["doi", `{${meta.doi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")}}`]);
  }

  const arxivId = extractArXivId(meta);
  if (arxivId) {
    fields.push(["eprint", `{${arxivId}}`]);
    fields.push(["archivePrefix", "{arXiv}"]);
  }

  if (meta.isbn?.trim()) fields.push(["isbn", `{${meta.isbn.trim()}}`]);
  if (meta.issn?.trim()) fields.push(["issn", `{${meta.issn.trim()}}`]);
  if (meta.url?.trim()) fields.push(["url", `{${meta.url.trim()}}`]);

  const lines = [`@${entryType}{${key},`];
  fields.forEach(([name, val], idx) => {
    const comma = idx < fields.length - 1 ? "," : "";
    lines.push(`  ${name} = ${val}${comma}`);
  });
  lines.push("}");
  return lines.join("\n");
}

/**
 * Generates a formatted multi-entry `.bib` string for all cited Zotero items.
 */
export function formatBibTeXCollection(
  items: AcademicItemMetadata[],
  citekeyMap?: Record<string, string>,
): string {
  const keys = citekeyMap ?? resolveCitekeysForItems(items);
  const seen = new Set<string>();
  const entries: string[] = [];

  for (const item of items) {
    if (!item.itemKey || seen.has(item.itemKey)) continue;
    seen.add(item.itemKey);
    entries.push(formatBibTeXEntry(item, keys[item.itemKey]));
  }

  return entries.join("\n\n");
}
