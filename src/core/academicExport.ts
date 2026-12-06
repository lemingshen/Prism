/**
 * Academic Copy & BibTeX Export Engine (Epic 12: FR-12.2).
 * - Resolves Better BibTeX / Zotero native `citationKey` / `Extra` `Citation Key:` keys,
 *   with deterministic `authorYearFirstword` fallback (e.g. `diao2021heterofl`).
 * - Converts Markdown + inline Prism citations (`[1]`, `[14]`, `[S1]`, `[p. 4]`, `[Page 4]`,
 *   `[Fig. 3, p. 4]`, `[Author 2024, p. 4]`, `[1, 2]`, `[1][2]`, `(p. 4)`) into:
 *     - LaTeX / Overleaf: genuine compilable LaTeX (`\section`, `\textbf`, `\emph`, `\texttt`,
 *       `\begin{itemize}`, `\begin{enumerate}`, `\begin{tabular}`, `\begin{quote}`,
 *       `\begin{verbatim}`, `\href`, `\url`, prose special-character escaping, preserved math,
 *       and `\cite[p.~N]{key}` / `\cite{key1,key2}`).
 *     - Obsidian / Pandoc: Obsidian-ready Markdown with Pandoc citations (`[@key, p. N]`),
 *       MathJax delimiters normalized (`\(...\)` -> `$...$`, `\[...\]` -> `$$...$$`),
 *       collapsible `<details>` converted to Obsidian callouts (`> [!note]- ...`), and
 *       normalized GFM tables.
 *     - Clean plain text (`formatMarkdownToPlainText`) with tables, callouts, and formatting stripped.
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
 * Synthesizes a deterministic fallback citekey directly from a `CitationAnchor`
 * when its Zotero item cannot be queried (e.g. deleted item or offline/history snapshot).
 */
export function resolveCitekeyFromAnchor(anchor: CitationAnchor): string {
  const ay = (anchor.authorYear ?? "").trim();
  const year = ay.match(/\b(1[5-9]\d{2}|20\d{2})\b/)?.[0] ?? "";
  const authorRaw = ay
    .replace(/\b(1[5-9]\d{2}|20\d{2})[a-z]?\b/g, "")
    .replace(/\bet\s+al\.?/gi, "")
    .replace(/&.*/g, "")
    .trim();
  const author = authorRaw ? foldAsciiAlnum(authorRaw.split(/[\s,]+/)[0] ?? authorRaw) : "";
  const titleWord = anchor.paperTitle ? extractFirstTitleWord(anchor.paperTitle) : "";
  const combined = `${author}${year}${titleWord}`;
  if (combined && /[a-z]/.test(combined)) {
    return combined;
  }
  const keyFallback = (anchor.itemKey ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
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
      candidate =
        suffixIdx <= 25
          ? `${base}${String.fromCharCode(97 + suffixIdx)}`
          : `${base}_${suffixIdx + 1}`;
      suffixIdx += 1;
    }
    used.add(candidate.toLowerCase());
    map[item.itemKey] = candidate;
  }

  return map;
}

// ============================================================================
// Shared Markdown Preprocessing & Citation Resolution
// ============================================================================

const PRISM_CITATIONS_COMMENT_RE = /<!--\s*prism-citations[\s\S]*?-->/gi;

function stripPrismArtifacts(markdown: string): string {
  return markdown.replace(/\r\n/g, "\n").replace(PRISM_CITATIONS_COMMENT_RE, "").trim();
}

/**
 * Normalizes blank lines that some LLMs insert between GFM table rows while preserving
 * fenced code blocks untouched.
 */
function normalizeLooseGfmTables(markdown: string): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  let inFence = false;
  const isSep = (s: string) =>
    s.includes("|") && /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(s);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (!inFence && trimmed === "") {
      const prev = (out[out.length - 1] ?? "").trim();
      const next = (lines[i + 1] ?? "").trim();
      const nextAfter = (lines[i + 2] ?? "").trim();
      const nextStartsNewTable = next.includes("|") && isSep(nextAfter);
      if (
        !nextStartsNewTable &&
        prev.includes("|") &&
        next.includes("|") &&
        !prev.startsWith("#") &&
        !next.startsWith("#")
      ) {
        continue;
      }
    }
    out.push(line);
  }
  return out.join("\n");
}

function isEscapedNonMathBracket(inner: string): boolean {
  return (
    inner.includes("\\]") ||
    /^(?:!(?:NOTE|TIP|HINT|IMPORTANT|WARNING|CAUTION|DANGER|ABSTRACT|SUMMARY|INFO|EXAMPLE|QUESTION|QUOTE)|\^[A-Za-z0-9_.-]+|[ xX]?|\d+(?:\s*[,;]\s*\d+)*)$/i.test(
      inner.trim(),
    )
  );
}

/**
 * Matches inline `$...$` math safely while rejecting currency like `$5 and $10` or `$10-$20`.
 */
function findInlineDollarMathEnd(src: string, start: number): number {
  const max = src.length;
  if (start + 1 >= max) return -1;
  const nextCh = src.charCodeAt(start + 1);
  if (nextCh === 0x24 || nextCh === 0x20 || nextCh === 0x09 || nextCh === 0x0a) {
    return -1;
  }
  for (let j = start + 1; j < max; j += 1) {
    const ch = src.charCodeAt(j);
    if (ch === 0x5c /* \ */) {
      j += 1;
      continue;
    }
    if (ch === 0x0a) {
      return -1;
    }
    if (ch === 0x24 /* $ */) {
      const prevCh = src.charCodeAt(j - 1);
      if (prevCh !== 0x20 && prevCh !== 0x09) {
        const candidate = src.slice(start + 1, j);
        // Reject currency pairs like `$10 and $20`, `$5-$10`, `$10, $20`
        if (
          /^\d[\d,.]*\s+[A-Za-z]/.test(candidate) ||
          /^\d[\d,.]*\s*[-–/,]\s*$/.test(candidate)
        ) {
          return -1;
        }
        return j;
      }
    }
  }
  return -1;
}

interface ResolvedCitationToken {
  citekey: string;
  itemKey: string;
  pageNumber?: number;
}

interface CitationLookupContext {
  anchors: CitationAnchor[];
  lookup: Map<string, CitationAnchor>;
  citekeyByItemKeyLower: Map<string, string>;
  fallbackCitekey?: { itemKey: string; citekey: string };
}

function buildCitationLookupContext(
  citations: CitationAnchor[],
  citekeyByItemKey: Record<string, string>,
  fallbackItemKey?: string,
): CitationLookupContext {
  const lookup = new Map<string, CitationAnchor>();
  const usedBadges = new Set<string>();
  let nextSeq = 1;

  citations.forEach((cit, idx) => {
    const trimmedId = (cit.id ?? "").trim();
    let badge: string;
    if (/^\d{1,2}$/.test(trimmedId) && !usedBadges.has(trimmedId)) {
      badge = trimmedId;
    } else {
      while (usedBadges.has(String(nextSeq))) {
        nextSeq += 1;
      }
      badge = String(nextSeq);
      nextSeq += 1;
    }
    usedBadges.add(badge);

    // Match `markdownItEngine.ts:buildCitationIndex` 1-to-1:
    // 1-based index, compact badge number, raw id, label, and normalized page keys.
    const indexKey = String(idx + 1);
    if (!lookup.has(indexKey)) lookup.set(indexKey, cit);
    if (!lookup.has(badge)) lookup.set(badge, cit);

    if (trimmedId) {
      const k = trimmedId.toLowerCase();
      if (!lookup.has(k)) lookup.set(k, cit);
    }
    if (cit.label?.trim()) {
      const lbl = cit.label.trim().toLowerCase();
      if (!lookup.has(lbl)) lookup.set(lbl, cit);
      const compactLbl = lbl.replace(/\bp\.\s+/g, "p.");
      if (!lookup.has(compactLbl)) lookup.set(compactLbl, cit);
    }
    if (cit.pageNumber > 0) {
      for (const pageKey of [
        `p. ${cit.pageNumber}`,
        `p.${cit.pageNumber}`,
        `page ${cit.pageNumber}`,
      ]) {
        if (!lookup.has(pageKey)) lookup.set(pageKey, cit);
      }
    }
  });

  const citekeyByItemKeyLower = new Map<string, string>();
  for (const [k, v] of Object.entries(citekeyByItemKey)) {
    if (k && v) {
      citekeyByItemKeyLower.set(k.toLowerCase(), v);
    }
  }

  let fallbackCitekey: { itemKey: string; citekey: string } | undefined;
  if (fallbackItemKey) {
    const ck = citekeyByItemKey[fallbackItemKey] ?? citekeyByItemKeyLower.get(fallbackItemKey.toLowerCase());
    if (ck) {
      fallbackCitekey = { itemKey: fallbackItemKey, citekey: ck };
    }
  } else if (citations.length > 0) {
    const distinctKeys = new Set(citations.map((c) => c.itemKey).filter(Boolean));
    if (distinctKeys.size === 1) {
      const onlyKey = Array.from(distinctKeys)[0]!;
      const ck = citekeyByItemKey[onlyKey] ?? citekeyByItemKeyLower.get(onlyKey.toLowerCase());
      if (ck) {
        fallbackCitekey = { itemKey: onlyKey, citekey: ck };
      }
    }
  }

  return {
    anchors: citations,
    lookup,
    citekeyByItemKeyLower,
    fallbackCitekey,
  };
}

const PAGE_ONLY_CITATION_RE =
  /^(?:(?:fig(?:ure)?\.?|sec(?:tion)?\.?|table|eq(?:uation)?\.?|alg(?:orithm)?\.?|appendix)\s*[\w.-]+,\s*)?(?:pp?\.?|pages?)\s*(\d+)(?:[-–]\d+)?$/i;

const AUTHOR_YEAR_CITATION_RE =
  /^([\p{L}][\p{L}.'-]*(?:\s+(?:(?:van|von|de|del|der|la|le|da|di|el)\s+)*[\p{L}][\p{L}.'-]*)*)(?:\s+(?:et\s+al\.?|&\s+[\p{L}][\p{L}.'-]*))?,?\s+((?:19|20)\d{2})[a-z]?(?:,\s*(?:pp?\.?|pages?)\s*(\d+)(?:[-–]\d+)?)?$/iu;

function resolveSingleCitationSegment(
  segment: string,
  ctx: CitationLookupContext,
): ResolvedCitationToken | null {
  const trimmed = segment.trim();
  if (!trimmed || trimmed.length > 120) return null;

  const toToken = (anchor: CitationAnchor, explicitPage?: number): ResolvedCitationToken | null => {
    const citekey =
      ctx.citekeyByItemKeyLower.get(anchor.itemKey.toLowerCase()) ??
      (anchor.attachmentKey
        ? ctx.citekeyByItemKeyLower.get(anchor.attachmentKey.toLowerCase())
        : undefined);
    if (!citekey) return null;
    const pageNumber =
      explicitPage && explicitPage > 0
        ? explicitPage
        : anchor.pageNumber > 0
          ? anchor.pageNumber
          : undefined;
    return { citekey, itemKey: anchor.itemKey, pageNumber };
  };

  const lower = trimmed.toLowerCase();
  const direct = ctx.lookup.get(lower) ?? ctx.lookup.get(lower.replace(/\bp\.\s+/g, "p."));
  if (direct) {
    return toToken(direct);
  }

  // Page-only or section/figure+page reference: `[p. 4]`, `[p.4]`, `[pp. 4-5]`, `[Page 4]`, `[Fig. 3, p. 4]`
  const pageMatch = trimmed.match(PAGE_ONLY_CITATION_RE);
  if (pageMatch) {
    const pageNum = Number(pageMatch[1]);
    if (Number.isFinite(pageNum) && pageNum > 0) {
      const byPage = ctx.anchors.find((a) => a.pageNumber === pageNum);
      if (byPage) {
        return toToken(byPage, pageNum);
      }
      if (ctx.fallbackCitekey) {
        return {
          citekey: ctx.fallbackCitekey.citekey,
          itemKey: ctx.fallbackCitekey.itemKey,
          pageNumber: pageNum,
        };
      }
    }
  }

  // Author-year (+ optional page) reference: `[Smith et al., 2024, p. 4]`, `[Diao 2021, p. 4]`
  const authorMatch = trimmed.match(AUTHOR_YEAR_CITATION_RE);
  if (authorMatch) {
    const surname = authorMatch[1]!.toLowerCase();
    const year = authorMatch[2]!;
    const explicitPage = authorMatch[3] ? Number(authorMatch[3]) : undefined;

    const matchedAnchor =
      ctx.anchors.find((c) => {
        const hay = `${c.authorYear ?? ""} ${c.label ?? ""} ${c.paperTitle ?? ""}`.toLowerCase();
        return hay.includes(surname) && hay.includes(year) && (!explicitPage || c.pageNumber === explicitPage);
      }) ??
      ctx.anchors.find((c) => {
        const hay = `${c.authorYear ?? ""} ${c.label ?? ""} ${c.paperTitle ?? ""}`.toLowerCase();
        return hay.includes(surname) && (!explicitPage || c.pageNumber === explicitPage);
      }) ??
      ctx.anchors.find((c) =>
        `${c.authorYear ?? ""} ${c.label ?? ""}`.toLowerCase().includes(surname),
      ) ??
      (explicitPage ? ctx.anchors.find((c) => c.pageNumber === explicitPage) : undefined);

    if (matchedAnchor) {
      return toToken(matchedAnchor, explicitPage);
    }
    if (explicitPage && ctx.fallbackCitekey) {
      return {
        citekey: ctx.fallbackCitekey.citekey,
        itemKey: ctx.fallbackCitekey.itemKey,
        pageNumber: explicitPage,
      };
    }
  }

  return null;
}

function resolveBracketCitations(
  inner: string,
  ctx: CitationLookupContext,
): ResolvedCitationToken[] | null {
  const trimmed = inner.trim();
  if (!trimmed || trimmed.length > 140) return null;

  // 1. Try resolving the whole bracket expression first (so `[Smith 2024, p. 4]` isn't split on its comma)
  const single = resolveSingleCitationSegment(trimmed, ctx);
  if (single) {
    return [single];
  }

  // 2. Semicolon-separated list (e.g. `[Smith 2024, p. 4; Lee 2025, p. 7]` or `[1; 2]`)
  if (trimmed.includes(";")) {
    const parts = trimmed
      .split(/\s*;\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2 && parts.length <= 16) {
      const resolved: ResolvedCitationToken[] = [];
      for (const part of parts) {
        const tok = resolveSingleCitationSegment(part, ctx);
        if (!tok) return null;
        resolved.push(tok);
      }
      return resolved;
    }
  }

  // 3. Comma-separated list (e.g. `[1, 2]`, `[1, 2, 3]`, `[S1, S2]`, `[p. 4, p. 7]`)
  if (trimmed.includes(",")) {
    const parts = trimmed
      .split(/\s*,\s*/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2 && parts.length <= 16) {
      const resolved: ResolvedCitationToken[] = [];
      for (const part of parts) {
        const tok = resolveSingleCitationSegment(part, ctx);
        if (!tok) return null;
        resolved.push(tok);
      }
      return resolved;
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
 * Rewrites inline bracketed (`[1]`, `[1][2]`, `[1], [2]`, `[p. 4]`, `[Author 2024, p. 4]`) and
 * parenthetical (`(p. 4)`, `(Author 2024, p. 4)`) citations inside a safe text segment
 * (already cleared of code spans, math, and markdown links).
 * Optionally passes every rendered citation through `wrapRendered` (e.g. to stash it as a placeholder).
 */
function rewriteCitationsInText(
  text: string,
  ctx: CitationLookupContext,
  style: "latex" | "obsidian",
  stats: { citedKeysSet: Set<string>; convertedCount: number },
  wrapRendered?: (rendered: string) => string,
): string {
  const emit = (tokens: ResolvedCitationToken[]): string => {
    for (const tok of tokens) {
      stats.citedKeysSet.add(tok.itemKey);
    }
    stats.convertedCount += tokens.length;
    const rendered = renderCitationGroup(tokens, style);
    return wrapRendered ? wrapRendered(rendered) : rendered;
  };

  // Match bracket runs, then preserve any non-citation bracket inside a run while still converting
  // adjacent valid citations (e.g. `[Note] [14]` -> `[Note] \cite[p.~8]{key}`).
  const runRegex = /(\[[^\]\n]+\])(?!\()(?:\s*,?\s*(\[[^\]\n]+\])(?!\())*/g;

  let out = text.replace(runRegex, (fullMatch) => {
    // Tokenize into alternating bracket matches and raw separators
    const parts: Array<{ bracket?: string; raw: string; resolved: ResolvedCitationToken[] | null }> = [];
    const bracketRe = /\[([^\]\n]+)\]/g;
    let lastIdx = 0;
    let m: RegExpExecArray | null;
    while ((m = bracketRe.exec(fullMatch)) !== null) {
      if (m.index > lastIdx) {
        parts.push({ raw: fullMatch.slice(lastIdx, m.index), resolved: null });
      }
      const inner = m[1] ?? "";
      parts.push({
        bracket: inner,
        raw: m[0],
        resolved: resolveBracketCitations(inner, ctx),
      });
      lastIdx = m.index + m[0].length;
    }
    if (lastIdx < fullMatch.length) {
      parts.push({ raw: fullMatch.slice(lastIdx), resolved: null });
    }

    let result = "";
    let i = 0;
    while (i < parts.length) {
      const part = parts[i]!;
      if (!part.resolved) {
        result += part.raw;
        i += 1;
        continue;
      }
      // Merge consecutive resolved citation brackets (either directly touching `[1][2]`
      // or separated only by optional comma/whitespace `[1], [2]` / `[1] [2]`)
      const group: ResolvedCitationToken[] = [...part.resolved];
      let j = i + 1;
      while (j < parts.length) {
        if (parts[j]!.resolved) {
          group.push(...parts[j]!.resolved!);
          j += 1;
        } else if (
          parts[j]!.bracket === undefined &&
          j + 1 < parts.length &&
          parts[j + 1]!.resolved
        ) {
          group.push(...parts[j + 1]!.resolved!);
          j += 2;
        } else {
          break;
        }
      }
      result += emit(group);
      i = j;
    }
    return result;
  });

  // Also convert parenthetical page/author-page citations `(p. 4)`, `(Page 4)`, `(Fig. 3, p. 4)`,
  // `(Smith et al., 2024, p. 4)` when a grounded anchor or active paper citekey exists.
  if (ctx.anchors.length > 0 || ctx.fallbackCitekey) {
    const parenCitationRe =
      /\(\s*((?:(?:fig(?:ure)?\.?|sec(?:tion)?\.?|table|eq(?:uation)?\.?|alg(?:orithm)?\.?|appendix)\s*[\w.-]+,\s*)?(?:pp?\.?|pages?)\s*\d+(?:[-–]\d+)?|[\p{L}][\p{L}.'-]*(?:\s+(?:(?:van|von|de|del|der|la|le|da|di|el)\s+)*[\p{L}][\p{L}.'-]*)*(?:\s+(?:et\s+al\.?|&\s+[\p{L}][\p{L}.'-]*))?,?\s+(?:19|20)\d{2}[a-z]?,\s*(?:pp?\.?|pages?)\s*\d+(?:[-–]\d+)?)\s*\)/giu;
    out = out.replace(parenCitationRe, (fullMatch, inner: string) => {
      const resolved = resolveSingleCitationSegment(inner, ctx);
      if (!resolved) return fullMatch;
      return emit([resolved]);
    });
  }

  return out;
}

// ============================================================================
// Obsidian / Pandoc Formatter
// ============================================================================

function convertDetailsToObsidianCallouts(markdown: string): string {
  return markdown.replace(
    /<details(?:\s+open)?>\s*<summary>([\s\S]*?)<\/summary>\s*([\s\S]*?)\s*<\/details>/gi,
    (_m, summary: string, body: string) => {
      const title = summary.replace(/<[^>]+>/g, "").trim() || "Details";
      const bodyLines = body
        .trim()
        .split("\n")
        .map((line) => (line.trim() ? `> ${line}` : ">"));
      return `> [!note]- ${title}\n${bodyLines.join("\n")}`;
    },
  );
}

/**
 * Converts Markdown into Obsidian / Pandoc format:
 * - Preserves fenced code blocks and inline code spans untouched.
 * - Normalizes LaTeX math delimiters (`\(...\)` -> `$...$`, `\[...\]` -> `$$...$$`) for Obsidian MathJax.
 * - Converts `<details><summary>...</summary>...</details>` into Obsidian foldable callouts (`> [!note]- ...`).
 * - Normalizes loose GFM tables so Obsidian renders them cleanly.
 * - Converts all Prism inline citations into Pandoc / Obsidian citations (`[@citekey, p. N]`).
 */
function formatMarkdownForObsidian(
  markdown: string,
  ctx: CitationLookupContext,
  stats: { citedKeysSet: Set<string>; convertedCount: number },
): string {
  let working = normalizeLooseGfmTables(stripPrismArtifacts(markdown));

  const codePlaceholders: string[] = [];
  const stashCode = (raw: string): string => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(raw);
    return `\uE000PRISM_OBS_CODE_${idx}\uE001`;
  };

  // 1. Protect fenced code blocks and inline code spans BEFORE math & callout conversion
  working = working.replace(/(^|\n)(```|~~~)[^\n]*\n[\s\S]*?\n\2(?=\n|$)/g, stashCode);
  working = working.replace(/`+[^`\n]+`+/g, stashCode);

  // 2. Convert `<details><summary>...</summary>...</details>` into native Obsidian foldable callouts
  working = convertDetailsToObsidianCallouts(working);

  // 3. Normalize `\[...\]` display math -> `$$...$$` and `\(...\)` inline math -> `$...$`
  working = working.replace(/\\\[([\s\S]*?)\\\]/g, (fullMatch, inner: string) => {
    if (isEscapedNonMathBracket(inner)) return fullMatch;
    const trimmed = inner.trim();
    if (!trimmed) return fullMatch;
    return inner.includes("\n") ? `$$\n${trimmed}\n$$` : `$$${trimmed}$$`;
  });

  working = working.replace(/\\\(([\s\S]*?)\\\)/g, (fullMatch, inner: string) => {
    const trimmed = inner.trim();
    if (!trimmed) return fullMatch;
    return `$${trimmed}$`;
  });

  // 4. Protect math (`$$...$$`, `$...$`) and markdown links/images so citation rewriting never corrupts them
  const safePlaceholders: string[] = [];
  const stashSafe = (raw: string): string => {
    const idx = safePlaceholders.length;
    safePlaceholders.push(raw);
    return `\uE000PRISM_OBS_SAFE_${idx}\uE001`;
  };

  working = working.replace(/\$\$[\s\S]*?\$\$/g, stashSafe);

  // Stash inline `$...$` math safely (avoiding currency like `$10 and $20`)
  {
    let out = "";
    let i = 0;
    while (i < working.length) {
      if (working.charCodeAt(i) === 0x5c /* \ */ && working[i + 1] === "$") {
        out += working.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (working.charCodeAt(i) === 0x24 /* $ */) {
        const end = findInlineDollarMathEnd(working, i);
        if (end > i) {
          out += stashSafe(working.slice(i, end + 1));
          i = end + 1;
          continue;
        }
      }
      out += working[i]!;
      i += 1;
    }
    working = out;
  }

  // Stash markdown images and links `[label](url)` so brackets inside link labels don't collide
  working = working.replace(/!?\[[^\]\n]*\]\([^)\n]+\)/g, stashSafe);

  // 5. Rewrite all Prism inline citations into `[@citekey, p. N]`
  working = rewriteCitationsInText(working, ctx, "obsidian", stats);

  // 6. Restore stashed math/links and code blocks
  working = working.replace(/\uE000PRISM_OBS_SAFE_(\d+)\uE001/g, (_m, idxStr: string) => {
    return safePlaceholders[Number(idxStr)] ?? "";
  });
  working = working.replace(/\uE000PRISM_OBS_CODE_(\d+)\uE001/g, (_m, idxStr: string) => {
    return codePlaceholders[Number(idxStr)] ?? "";
  });

  return working;
}

// ============================================================================
// Genuine Markdown -> LaTeX / Overleaf Converter
// ============================================================================

const LATEX_UNICODE_MATH_MAP: Record<string, string> = {
  "→": "$\\rightarrow$",
  "←": "$\\leftarrow$",
  "↔": "$\\leftrightarrow$",
  "⇒": "$\\Rightarrow$",
  "⇐": "$\\Leftarrow$",
  "⇔": "$\\Leftrightarrow$",
  "≤": "$\\le$",
  "≥": "$\\ge$",
  "≠": "$\\neq$",
  "≈": "$\\approx$",
  "±": "$\\pm$",
  "×": "$\\times$",
  "÷": "$\\div$",
  "∞": "$\\infty$",
  "·": "$\\cdot$",
};

function escapeLaTeXProse(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    switch (ch) {
      case "\\":
        out += "\\textbackslash{}";
        break;
      case "{":
        out += "\\{";
        break;
      case "}":
        out += "\\}";
        break;
      case "&":
        out += "\\&";
        break;
      case "%":
        out += "\\%";
        break;
      case "#":
        out += "\\#";
        break;
      case "_":
        out += "\\_";
        break;
      case "$":
        out += "\\$";
        break;
      case "~":
        out += "\\textasciitilde{}";
        break;
      case "^":
        out += "\\textasciicircum{}";
        break;
      default: {
        const mapped = LATEX_UNICODE_MATH_MAP[ch];
        out += mapped ?? ch;
      }
    }
  }
  return out;
}

function escapeLaTeXCode(raw: string): string {
  return raw
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .replace(/&/g, "\\&")
    .replace(/%/g, "\\%")
    .replace(/#/g, "\\#")
    .replace(/_/g, "\\_")
    .replace(/\$/g, "\\$")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

function escapeLaTeXUrl(raw: string): string {
  return raw.trim().replace(/%/g, "\\%").replace(/#/g, "\\#");
}

function splitMarkdownTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);

  const cells: string[] = [];
  let cur = "";
  let inCode = false;
  let inDollar = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!;
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (!inCode && ch === "$" && s[i - 1] !== "\\") {
      inDollar = !inDollar;
      cur += ch;
      continue;
    }
    if (!inCode && !inDollar && ch === "|") {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

const TABLE_SEP_LINE_RE = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/;

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes("-") && TABLE_SEP_LINE_RE.test(trimmed);
}

function parseTableAlignments(sepLine: string, colCount: number): string {
  const cells = splitMarkdownTableRow(sepLine);
  const cols: string[] = [];
  for (let i = 0; i < colCount; i += 1) {
    const spec = (cells[i] ?? "").trim();
    const left = spec.startsWith(":");
    const right = spec.endsWith(":");
    if (left && right) cols.push("c");
    else if (right) cols.push("r");
    else cols.push("l");
  }
  return cols.join("");
}

function convertInlineMarkdownToLaTeX(
  raw: string,
  ctx: CitationLookupContext,
  stats: { citedKeysSet: Set<string>; convertedCount: number },
  options?: { inTableCell?: boolean },
): string {
  if (!raw) return "";

  const placeholders: string[] = [];
  const stash = (latexFragment: string): string => {
    const idx = placeholders.length;
    placeholders.push(latexFragment);
    return `\uE002LTX_${idx}\uE003`;
  };

  let s = raw;

  // 1. Stash inline code spans (`` `code` `` -> `\texttt{escaped}`)
  s = s.replace(/(`+)([^`\n]+?)\1/g, (_m, _ticks: string, code: string) => {
    return stash(`\\texttt{${escapeLaTeXCode(code)}}`);
  });

  // 2. Stash inline/inline-embedded display math (`$$...$$`, `\[...\]`, `\(...\)`, `$...$`)
  s = s.replace(/\$\$([^\n]+?)\$\$/g, (_m, inner: string) => {
    const trimmed = inner.trim();
    return trimmed ? stash(`\\[${trimmed}\\]`) : "";
  });
  s = s.replace(/\\\[([^\n]+?)\\\]/g, (fullMatch, inner: string) => {
    if (isEscapedNonMathBracket(inner)) return fullMatch;
    const trimmed = inner.trim();
    return trimmed ? stash(`\\[${trimmed}\\]`) : fullMatch;
  });
  s = s.replace(/\\\([\s\S]*?\\\)/g, (match) => stash(match));
  {
    let out = "";
    let i = 0;
    while (i < s.length) {
      if (s.charCodeAt(i) === 0x5c /* \ */ && s[i + 1] === "$") {
        // Explicit Markdown escaped `\$` -> literal dollar sign in LaTeX
        out += stash("\\$");
        i += 2;
        continue;
      }
      if (s.charCodeAt(i) === 0x24 /* $ */) {
        const end = findInlineDollarMathEnd(s, i);
        if (end > i) {
          out += stash(s.slice(i, end + 1));
          i = end + 1;
          continue;
        }
      }
      out += s[i]!;
      i += 1;
    }
    s = out;
  }

  // 3. Stash Markdown images `![alt](src)` (avoid dumping raw base64 data URIs)
  s = s.replace(/!\[([^\]\n]*)\]\(([^)\n]+)\)/g, (_m, alt: string) => {
    const cleanAlt = alt.trim();
    return cleanAlt ? stash(`\\emph{[Figure: ${escapeLaTeXProse(cleanAlt)}]}`) : "";
  });

  // 4. Stash Markdown links `[label](url)` -> `\href{url}{label}` or `\url{url}`
  s = s.replace(/\[([^\]\n]+)\]\(([^)\n]+)\)/g, (_m, label: string, url: string) => {
    const cleanUrl = escapeLaTeXUrl(url);
    const trimmedLabel = label.trim();
    if (!cleanUrl) {
      return convertInlineMarkdownToLaTeX(trimmedLabel, ctx, stats, options);
    }
    if (trimmedLabel === url.trim()) {
      return stash(`\\url{${cleanUrl}}`);
    }
    const formattedLabel = convertInlineMarkdownToLaTeX(trimmedLabel, ctx, stats, options);
    return stash(`\\href{${cleanUrl}}{${formattedLabel}}`);
  });

  // 5. Rewrite inline Prism citations -> `\cite[p.~N]{key}` and stash immediately
  s = rewriteCitationsInText(s, ctx, "latex", stats, stash);

  // 6. Stash bare autolinks `https://...`, `http://...`, `zotero://...`
  s = s.replace(/(^|[\s(])((?:https?|zotero):\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g, (_m, lead: string, url: string) => {
    return `${lead}${stash(`\\url{${escapeLaTeXUrl(url)}}`)}`;
  });

  // 7. Convert safe inline HTML tags Prism supports
  s = s.replace(/<br\s*\/?>/gi, () => stash(options?.inTableCell ? "; " : "\\\\ "));
  s = s.replace(/<(sub|sup|u|del|s|mark|kbd)>([\s\S]+?)<\/\1>/gi, (_m, tag: string, inner: string) => {
    const lower = tag.toLowerCase();
    const formatted =
      lower === "kbd"
        ? escapeLaTeXCode(inner)
        : convertInlineMarkdownToLaTeX(inner, ctx, stats, options);
    switch (lower) {
      case "sub":
        return stash(`\\textsubscript{${formatted}}`);
      case "sup":
        return stash(`\\textsuperscript{${formatted}}`);
      case "u":
        return stash(`\\underline{${formatted}}`);
      case "del":
      case "s":
        return stash(`\\sout{${formatted}}`);
      case "mark":
        return stash(`\\textbf{${formatted}}`);
      case "kbd":
        return stash(`\\texttt{${formatted}}`);
      default:
        return formatted;
    }
  });

  // 8. Convert inline Markdown emphasis/strikethrough/highlight/sup/sub recursively
  //    Order: `***...***` -> `**...**` -> `__...__` -> `~~...~~` -> `==...==` -> `*...*` -> `_..._` -> `^...^` -> `~...~`
  s = s.replace(/\*\*\*(?=\S)([^*\n]+?\S|\S)\*\*\*/g, (_m, inner: string) => {
    return stash(`\\textbf{\\emph{${convertInlineMarkdownToLaTeX(inner, ctx, stats, options)}}}`);
  });
  s = s.replace(/\*\*(?=\S)((?:(?!\*\*(?!\*)).)+?\S|\S)\*\*(?!\*)/g, (_m, inner: string) => {
    return stash(`\\textbf{${convertInlineMarkdownToLaTeX(inner, ctx, stats, options)}}`);
  });
  s = s.replace(/(?<![A-Za-z0-9])__(?=\S)((?:(?!__(?!_)).)+?\S|\S)__(?![A-Za-z0-9_])/g, (_m, inner: string) => {
    return stash(`\\textbf{${convertInlineMarkdownToLaTeX(inner, ctx, stats, options)}}`);
  });
  s = s.replace(/~~(?=\S)((?:(?!~~).)+?\S|\S)~~/g, (_m, inner: string) => {
    return stash(`\\sout{${convertInlineMarkdownToLaTeX(inner, ctx, stats, options)}}`);
  });
  s = s.replace(/==(?=\S)([^=\n]*\S)==/g, (_m, inner: string) => {
    return stash(`\\textbf{${convertInlineMarkdownToLaTeX(inner, ctx, stats, options)}}`);
  });
  s = s.replace(/(?<!\*)\*(?=\S)([^*\n]+?\S|\S)\*(?!\*)/g, (_m, inner: string) => {
    return stash(`\\emph{${convertInlineMarkdownToLaTeX(inner, ctx, stats, options)}}`);
  });
  s = s.replace(/(?<![A-Za-z0-9_])_(?=\S)([^_\n]+?\S|\S)_(?![A-Za-z0-9_])/g, (_m, inner: string) => {
    return stash(`\\emph{${convertInlineMarkdownToLaTeX(inner, ctx, stats, options)}}`);
  });
  s = s.replace(/\^([^\s^]+)\^/g, (_m, inner: string) => {
    return stash(`\\textsuperscript{${convertInlineMarkdownToLaTeX(inner, ctx, stats, options)}}`);
  });
  s = s.replace(/(?<!~)~([^\s~]+)~(?!~)/g, (_m, inner: string) => {
    return stash(`\\textsubscript{${convertInlineMarkdownToLaTeX(inner, ctx, stats, options)}}`);
  });

  // 9. Escape all remaining plain prose special characters
  //    (Placeholders use `\uE002LTX_N\uE003` which contain `_`, so split around placeholders first!)
  const parts = s.split(/(\uE002LTX_\d+\uE003)/g);
  const escaped = parts
    .map((part) => {
      const ph = part.match(/^\uE002LTX_(\d+)\uE003$/);
      if (ph) return part;
      return escapeLaTeXProse(part);
    })
    .join("");

  // 10. Restore placeholders (multi-pass in case nested spans contain inner placeholders)
  let restored = escaped;
  for (let pass = 0; pass < 6 && restored.includes("\uE002LTX_"); pass += 1) {
    restored = restored.replace(/\uE002LTX_(\d+)\uE003/g, (_m, idxStr: string) => {
      return placeholders[Number(idxStr)] ?? "";
    });
  }
  return restored;
}

const HEADING_COMMANDS = [
  "\\section",
  "\\subsection",
  "\\subsubsection",
  "\\paragraph",
  "\\subparagraph",
  "\\subparagraph",
] as const;

function convertBlocksMarkdownToLaTeX(
  markdown: string,
  ctx: CitationLookupContext,
  stats: { citedKeysSet: Set<string>; convertedCount: number },
): string {
  const blockPlaceholders: string[] = [];
  const stashBlock = (latexBlock: string): string => {
    const idx = blockPlaceholders.length;
    blockPlaceholders.push(latexBlock);
    return `\n\n\uE000PRISM_LTX_BLK_${idx}\uE001\n\n`;
  };

  let working = normalizeLooseGfmTables(markdown);

  // 1. Extract fenced code blocks into `\begin{verbatim}...\end{verbatim}`
  working = working.replace(
    /(^|\n)(```|~~~)([^\n]*)\n([\s\S]*?)\n\2(?=\n|$)/g,
    (_m, lead: string, _fence: string, info: string, code: string) => {
      const lang = info.trim().split(/\s+/)[0] ?? "";
      const header = lang ? `% ${lang}\n` : "";
      return `${lead}${stashBlock(`${header}\\begin{verbatim}\n${code}\n\\end{verbatim}`)}`;
    },
  );

  // 2. Extract standalone LaTeX math environments (`\begin{equation}...\end{equation}`, `align`, etc.)
  working = working.replace(
    /\\begin\{(equation\*?|align\*?|gather\*?|multline\*?|eqnarray\*?|alignat\*?)\}[\s\S]*?\\end\{\1\}/g,
    (match) => stashBlock(match.trim()),
  );

  // 3. Extract standalone display math blocks (`$$...$$` -> `\[...\]`, `\[...\]` preserved);
  //    inline-embedded `$$...$$` inside a sentence is converted inline by `convertInlineMarkdownToLaTeX`.
  working = working.replace(
    /(^|\n)[ \t]*\$\$([\s\S]*?)\$\$[ \t]*(?=\n|$)/g,
    (_m, lead: string, inner: string) => {
      const trimmed = inner.trim();
      if (!trimmed) return lead;
      return `${lead}${stashBlock(inner.includes("\n") ? `\\[\n${trimmed}\n\\]` : `\\[${trimmed}\\]`)}`;
    },
  );

  working = working.replace(
    /(^|\n)[ \t]*\\\[([\s\S]*?)\\\][ \t]*(?=\n|$)/g,
    (fullMatch, lead: string, inner: string) => {
      if (isEscapedNonMathBracket(inner)) return fullMatch;
      const trimmed = inner.trim();
      if (!trimmed) return fullMatch;
      return `${lead}${stashBlock(inner.includes("\n") ? `\\[\n${trimmed}\n\\]` : `\\[${trimmed}\\]`)}`;
    },
  );

  // 4. Extract `<details><summary>...</summary>...</details>` blocks
  working = working.replace(
    /<details(?:\s+open)?>\s*<summary>([\s\S]*?)<\/summary>\s*([\s\S]*?)\s*<\/details>/gi,
    (_m, summary: string, body: string) => {
      const title = convertInlineMarkdownToLaTeX(
        summary.replace(/<[^>]+>/g, "").trim() || "Details",
        ctx,
        stats,
      );
      const innerLatex = convertBlocksMarkdownToLaTeX(body.trim(), ctx, stats);
      return stashBlock(`\\begin{quote}\n\\textbf{${title}}\n\n${innerLatex}\n\\end{quote}`);
    },
  );

  // 5. Block-by-block structural conversion
  const lines = working.split("\n");
  const outBlocks: string[] = [];

  type ListFrame = { indent: number; env: "itemize" | "enumerate" };
  const listStack: ListFrame[] = [];
  let listLines: string[] = [];

  const flushList = () => {
    if (listStack.length === 0) return;
    while (listStack.length > 0) {
      const popped = listStack.pop()!;
      const pad = "  ".repeat(listStack.length);
      listLines.push(`${pad}\\end{${popped.env}}`);
    }
    outBlocks.push(listLines.join("\n"));
    listLines = [];
  };

  let paraLines: string[] = [];
  const flushPara = () => {
    if (paraLines.length === 0) return;
    const converted = paraLines
      .map((l) => convertInlineMarkdownToLaTeX(l, ctx, stats))
      .join("\n");
    outBlocks.push(converted);
    paraLines = [];
  };

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();

    // Blank line
    if (!trimmed) {
      flushPara();
      // Keep list open across a single blank line only if next non-blank line continues the same list type
      if (listStack.length > 0) {
        let peek = i + 1;
        while (peek < lines.length && !(lines[peek] ?? "").trim()) peek += 1;
        const nextLine = lines[peek] ?? "";
        const nextListMatch = nextLine.match(/^(\s*)(?:([-*+])|(\d+[.)]))\s+/);
        const nextEnv = nextListMatch ? (nextListMatch[3] ? "enumerate" : "itemize") : null;
        if (!nextEnv || nextEnv !== listStack[0]!.env) {
          flushList();
        }
      }
      i += 1;
      continue;
    }

    // Stashed block placeholder
    if (/^\uE000PRISM_LTX_BLK_\d+\uE001$/.test(trimmed)) {
      flushPara();
      flushList();
      outBlocks.push(trimmed);
      i += 1;
      continue;
    }

    // Horizontal rule (`---`, `***`, `___`)
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      flushPara();
      flushList();
      outBlocks.push("\\medskip\\hrule\\medskip");
      i += 1;
      continue;
    }

    // Heading (`#`..`######`)
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+?)(?:\s+#+)?$/);
    if (headingMatch) {
      flushPara();
      flushList();
      const level = Math.min(headingMatch[1]!.length, 6);
      const cmd = HEADING_COMMANDS[level - 1] ?? "\\paragraph";
      const headingText = convertInlineMarkdownToLaTeX(headingMatch[2]!.trim(), ctx, stats);
      outBlocks.push(`${cmd}{${headingText}}`);
      i += 1;
      continue;
    }

    // GFM Table (header + separator row + 0..N body rows)
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1] ?? "")
    ) {
      flushPara();
      flushList();
      const headerCells = splitMarkdownTableRow(rawLine);
      const sepLine = lines[i + 1]!;
      const bodyRows: string[][] = [];
      let j = i + 2;
      while (j < lines.length) {
        const rowLine = (lines[j] ?? "").trim();
        if (!rowLine || !rowLine.includes("|") || isTableSeparatorLine(rowLine)) break;
        bodyRows.push(splitMarkdownTableRow(lines[j]!));
        j += 1;
      }

      const colCount = Math.max(
        headerCells.length,
        ...bodyRows.map((r) => r.length),
      );
      const colSpec = parseTableAlignments(sepLine, colCount);

      const formatHeaderCell = (cell: string): string => {
        const rendered = convertInlineMarkdownToLaTeX(cell, ctx, stats, { inTableCell: true });
        if (!rendered) return "";
        if (rendered.startsWith("\\textbf{") && rendered.endsWith("}")) {
          return rendered;
        }
        return `\\textbf{${rendered}}`;
      };

      const padRow = (row: string[]): string[] => {
        const padded = row.slice(0, colCount);
        while (padded.length < colCount) padded.push("");
        return padded;
      };

      const tableLines: string[] = [
        `\\begin{tabular}{${colSpec}}`,
        "\\hline",
        `${padRow(headerCells).map(formatHeaderCell).join(" & ")} \\\\`,
        "\\hline",
      ];
      for (const row of bodyRows) {
        const renderedCells = padRow(row).map((c) =>
          convertInlineMarkdownToLaTeX(c, ctx, stats, { inTableCell: true }),
        );
        tableLines.push(`${renderedCells.join(" & ")} \\\\`);
      }
      tableLines.push("\\hline", "\\end{tabular}");
      outBlocks.push(tableLines.join("\n"));
      i = j;
      continue;
    }

    // Blockquote / Obsidian-GFM Callout (`> ...`)
    if (/^\s*>\s?/.test(rawLine)) {
      flushPara();
      flushList();
      const quoteLines: string[] = [];
      let j = i;
      while (j < lines.length && /^\s*>\s?/.test(lines[j] ?? "")) {
        quoteLines.push((lines[j] ?? "").replace(/^\s*>\s?/, ""));
        j += 1;
      }

      // Detect Obsidian/GFM callout header `> [!NOTE] Optional title`
      const firstQ = (quoteLines[0] ?? "").trim();
      const calloutMatch = firstQ.match(/^\[!([A-Za-z]+)\][+-]?\s*(.*)$/);
      if (calloutMatch) {
        const rawKind = calloutMatch[1]!;
        const kindLabel = rawKind.charAt(0).toUpperCase() + rawKind.slice(1).toLowerCase();
        const extraTitle = calloutMatch[2]?.trim();
        const header = extraTitle
          ? `${kindLabel}: ${convertInlineMarkdownToLaTeX(extraTitle, ctx, stats)}`
          : kindLabel;
        const bodyMd = quoteLines.slice(1).join("\n").trim();
        const bodyLatex = bodyMd ? convertBlocksMarkdownToLaTeX(bodyMd, ctx, stats) : "";
        outBlocks.push(
          bodyLatex
            ? `\\begin{quote}\n\\textbf{${header}}\n\n${bodyLatex}\n\\end{quote}`
            : `\\begin{quote}\n\\textbf{${header}}\n\\end{quote}`,
        );
      } else {
        const innerLatex = convertBlocksMarkdownToLaTeX(quoteLines.join("\n"), ctx, stats);
        outBlocks.push(`\\begin{quote}\n${innerLatex}\n\\end{quote}`);
      }
      i = j;
      continue;
    }

    // List item (unordered `-`, `*`, `+` or ordered `1.`, `1)`)
    const listMatch = rawLine.match(/^(\s*)(?:([-*+])|(\d+[.)]))\s+(.*)$/);
    if (listMatch) {
      flushPara();
      const indent = listMatch[1]!.replace(/\t/g, "  ").length;
      const env: "itemize" | "enumerate" = listMatch[3] ? "enumerate" : "itemize";
      let itemBody = listMatch[4] ?? "";

      // Handle GFM task checkbox `[x]` / `[ ]` safely so LaTeX doesn't parse `[x]` as `\item[...]` option
      let taskPrefix = "";
      const taskMatch = itemBody.match(/^\[([ xX])\]\s+(.*)$/);
      if (taskMatch) {
        taskPrefix = taskMatch[1]!.toLowerCase() === "x" ? "{[x]} " : "{[ ]} ";
        itemBody = taskMatch[2] ?? "";
      }

      // Adjust nesting stack
      while (listStack.length > 0 && listStack[listStack.length - 1]!.indent > indent) {
        const popped = listStack.pop()!;
        listLines.push(`${"  ".repeat(listStack.length)}\\end{${popped.env}}`);
      }
      if (
        listStack.length > 0 &&
        listStack[listStack.length - 1]!.indent === indent &&
        listStack[listStack.length - 1]!.env !== env
      ) {
        const popped = listStack.pop()!;
        listLines.push(`${"  ".repeat(listStack.length)}\\end{${popped.env}}`);
      }
      if (listStack.length === 0 || listStack[listStack.length - 1]!.indent < indent) {
        listLines.push(`${"  ".repeat(listStack.length)}\\begin{${env}}`);
        listStack.push({ indent, env });
      }

      const itemPad = "  ".repeat(listStack.length);
      const convertedItem = convertInlineMarkdownToLaTeX(itemBody, ctx, stats);
      listLines.push(`${itemPad}\\item ${taskPrefix}${convertedItem}`);
      i += 1;
      continue;
    }

    // Continuation line for an active list item (indented non-list line)
    if (listStack.length > 0 && /^\s{2,}\S/.test(rawLine)) {
      const itemPad = "  ".repeat(listStack.length);
      listLines.push(`${itemPad}${convertInlineMarkdownToLaTeX(trimmed, ctx, stats)}`);
      i += 1;
      continue;
    }

    // Regular paragraph line
    flushList();
    paraLines.push(rawLine);
    i += 1;
  }

  flushPara();
  flushList();

  let result = outBlocks.join("\n\n");
  result = result.replace(/\uE000PRISM_LTX_BLK_(\d+)\uE001/g, (_m, idxStr: string) => {
    return blockPlaceholders[Number(idxStr)] ?? "";
  });
  return result.replace(/\n{3,}/g, "\n\n").trim();
}

function formatMarkdownForLaTeX(
  markdown: string,
  ctx: CitationLookupContext,
  stats: { citedKeysSet: Set<string>; convertedCount: number },
): string {
  const cleaned = stripPrismArtifacts(markdown);
  if (!cleaned) return "";
  return convertBlocksMarkdownToLaTeX(cleaned, ctx, stats);
}

// ============================================================================
// Public Formatting Entry Points
// ============================================================================

/**
 * Formats a Prism Markdown reply for academic writing:
 * - `"latex"`: converts full Markdown structure + inline styling + citations into compilable
 *   LaTeX / Overleaf syntax with `\cite[p.~N]{key}` and preserved math/code.
 * - `"obsidian"`: converts inline citations into Obsidian / Pandoc `[@key, p. N]`, normalizes
 *   LaTeX math delimiters (`\(...\)` -> `$...$`, `\[...\]` -> `$$...$$`), converts `<details>`
 *   into Obsidian callouts, and preserves code blocks untouched.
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

  const ctx = buildCitationLookupContext(citations, citekeyByItemKey, options?.fallbackItemKey);
  const stats = { citedKeysSet: new Set<string>(), convertedCount: 0 };

  const text =
    style === "latex"
      ? formatMarkdownForLaTeX(markdown, ctx, stats)
      : formatMarkdownForObsidian(markdown, ctx, stats);

  // Also include explicitly attached citations even if referenced prose-only
  for (const cit of citations) {
    if (cit.itemKey && ctx.citekeyByItemKeyLower.has(cit.itemKey.toLowerCase())) {
      stats.citedKeysSet.add(cit.itemKey);
    }
  }

  return {
    text,
    citedItemKeys: Array.from(stats.citedKeysSet),
    convertedCount: stats.convertedCount,
  };
}

/**
 * Strips Markdown formatting into clean, readable plain text:
 * - Preserves code contents and underscores inside identifiers (`snake_case_name`)
 * - Converts GFM tables into clean tab-separated lines (removing `|---|---|` rules)
 * - Unwraps `<details><summary>...</summary>...</details>` and safe inline HTML
 * - Converts bullet prefixes (`- `, `* `) to clean `• ` bullets
 */
export function formatMarkdownToPlainText(markdown: string): string {
  if (!markdown) return "";

  let text = normalizeLooseGfmTables(stripPrismArtifacts(markdown));

  // Unwrap `<details><summary>Title</summary>body</details>`
  text = text.replace(
    /<details(?:\s+open)?>\s*<summary>([\s\S]*?)<\/summary>\s*([\s\S]*?)\s*<\/details>/gi,
    (_m, summary: string, body: string) => {
      const title = summary.replace(/<[^>]+>/g, "").trim();
      const inner = body.trim();
      return title ? `${title}:\n${inner}` : inner;
    },
  );

  // Convert fenced code blocks to plain indented/raw code text
  const codePlaceholders: string[] = [];
  text = text.replace(/(^|\n)(```|~~~)[^\n]*\n([\s\S]*?)\n\2(?=\n|$)/g, (_m, lead: string, _f: string, code: string) => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(code);
    return `${lead}\uE000PRISM_PLAIN_CODE_${idx}\uE001`;
  });

  // Convert GFM tables into clean tab-separated lines
  const lines = text.split("\n");
  const processedLines: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1] ?? "")) {
      processedLines.push(splitMarkdownTableRow(line).join("\t"));
      i += 1; // skip separator
      while (i + 1 < lines.length) {
        const nextTrim = (lines[i + 1] ?? "").trim();
        if (!nextTrim || !nextTrim.includes("|") || isTableSeparatorLine(nextTrim)) break;
        i += 1;
        processedLines.push(splitMarkdownTableRow(lines[i]!).join("\t"));
      }
      continue;
    }
    // Strip horizontal rules
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      processedLines.push("");
      continue;
    }
    processedLines.push(line);
  }
  text = processedLines.join("\n");

  // Strip inline markdown & HTML safely
  text = text
    .replace(/`+([^`\n]+?)`+/g, "$1")
    .replace(/!\[([^\]\n]*)\]\([^)\n]+\)/g, "$1")
    .replace(/\s*\[(?:↗|🔗|🌐)\]\([^)\n]+\)/g, "")
    .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, "$1")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:sub|sup|u|del|s|mark|kbd|abbr)(?:\s+[^>]*)?>/gi, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*>\s*\[!([A-Za-z]+)\][+-]?\s*/gm, (_m, kind: string) => `${kind.toUpperCase()}: `)
    .replace(/^\s*>\s?/gm, "")
    .replace(/^(\s*)[-*+]\s+\[([ xX])\]\s+/gm, (_m, indent: string, check: string) =>
      `${indent}${check.toLowerCase() === "x" ? "[x]" : "[ ]"} `,
    )
    .replace(/^(\s*)[-*+]\s+/gm, "$1• ")
    .replace(/\*\*\*(?=\S)([^*\n]+?\S|\S)\*\*\*/g, "$1")
    .replace(/\*\*(?=\S)((?:(?!\*\*(?!\*)).)+?\S|\S)\*\*(?!\*)/g, "$1")
    .replace(/(?<![A-Za-z0-9])__(?=\S)((?:(?!__(?!_)).)+?\S|\S)__(?![A-Za-z0-9_])/g, "$1")
    .replace(/~~(?=\S)((?:(?!~~).)+?\S|\S)~~/g, "$1")
    .replace(/==(?=\S)([^=\n]*\S)==/g, "$1")
    .replace(/(?<!\*)\*(?=\S)([^*\n]+?\S|\S)\*(?!\*)/g, "$1")
    .replace(/(?<![A-Za-z0-9_])_(?=\S)([^_\n]+?\S|\S)_(?![A-Za-z0-9_])/g, "$1")
    .replace(/\n{3,}/g, "\n\n");

  // Restore fenced code blocks verbatim
  text = text.replace(/\uE000PRISM_PLAIN_CODE_(\d+)\uE001/g, (_m, idxStr: string) => {
    return codePlaceholders[Number(idxStr)] ?? "";
  });

  return text.trim();
}

// ============================================================================
// BibTeX Export
// ============================================================================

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
