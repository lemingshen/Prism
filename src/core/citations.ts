/**
 * Grounded citation catalog builder, streaming tag stripper, structured citation extractor,
 * and fallback page/author citation grounder (FR-4.1, FR-4.2, FR-4.4).
 * Pure TypeScript — zero Zotero/DOM dependencies, 100% unit-testable.
 */

import type { CitationAnchor } from "./types";

export interface EvidenceSource {
  /** Short stable prompt ID, e.g. "S1", "S2" */
  sourceId: string;
  itemKey: string;
  attachmentKey?: string;
  paperTitle: string;
  /** Compact author-year label, e.g. "Shen 2024" or "Diao et al. 2021" */
  authorYear?: string;
  /** 1-based page number */
  pageNumber: number;
  /** 0-based page index for Zotero Reader / PDF.js */
  pageIndex: number;
  /** Verbatim text excerpt from this page/passage */
  excerpt: string;
}

const CITATION_BLOCK_START = "<!--prism-citations";
const FENCED_CITATION_START = "```prism-citations";
const CITATION_COMMENT_GLOBAL_RE = /<!--\s*prism-citations\b:?([\s\S]*?)(?:-->|$)/gi;
const CITATION_FENCE_GLOBAL_RE = /```\s*prism-citations\b[^\n]*\n?([\s\S]*?)(?:```|$)/gi;

const PARTIAL_CITATION_TAIL_RE =
  /(?:<(?:!(?:-(?:-(?:\s*p(?:r(?:i(?:s(?:m(?:-(?:c(?:i(?:t(?:a(?:t(?:i(?:o(?:n(?:s)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?|```(?:\s*p(?:r(?:i(?:s(?:m(?:-(?:c(?:i(?:t(?:a(?:t(?:i(?:o(?:n(?:s)?)?)?)?)?)?)?)?)?)?)?)?)?)?)?)$/i;

/**
 * Hides any trailing partial or complete `<!--prism-citations ... -->` or
 * fenced ```` ```prism-citations ... ``` ```` JSON payload during live token
 * streaming so raw JSON never flickers in the chat bubble.
 * Optimized to O(1) amortized on normal streaming tokens (avoids full-string lowercasing
 * and global regex passes unless a citation marker is actually present).
 */
export function stripStreamingCitationsBlock(rawMarkdown: string): string {
  if (!rawMarkdown) return "";

  // Fast check: only run full-string strip regexes if the text actually contains "prism-citations"
  let cleaned = rawMarkdown;
  const hasMarker =
    rawMarkdown.includes("prism-citations") || /prism-citations/i.test(rawMarkdown);
  if (hasMarker) {
    cleaned = rawMarkdown
      .replace(/<!--\s*prism-citations\b[\s\S]*?-->/gi, "")
      .replace(/```\s*prism-citations\b[\s\S]*?```/gi, "");

    // Hide any incomplete trailing comment or fenced citation block while streaming
    const lower = cleaned.toLowerCase();
    const partialCommentIdx = lower.lastIndexOf(CITATION_BLOCK_START);
    const partialFenceIdx = lower.lastIndexOf(FENCED_CITATION_START);
    const partialIdx = Math.max(partialCommentIdx, partialFenceIdx);
    if (partialIdx !== -1) {
      return cleaned.slice(0, partialIdx).trimEnd();
    }
  }

  // Guard against partial opening prefix right at the tail (`<`, `<!--`, `<!--pri...`, ```` ```pri... ````)
  // by inspecting only the last 36 chars instead of running a regex across the full accumulated message.
  const tailStart = Math.max(0, cleaned.length - 36);
  const tail = cleaned.slice(tailStart);
  if (tail.includes("<") || tail.includes("```")) {
    const tailMatch = tail.match(PARTIAL_CITATION_TAIL_RE);
    if (tailMatch && typeof tailMatch.index === "number") {
      return cleaned.slice(0, tailStart + tailMatch.index).trimEnd();
    }
  }
  return cleaned.trimEnd();
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2010-\u2015-]\s+/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Picks the most relevant sentence from an evidence excerpt given surrounding claim context
 * or a partial quote snippet.
 */
export function pickBestSentenceFromExcerpt(excerpt: string, hintText: string): string {
  const cleanExcerpt = excerpt.replace(/\s+/g, " ").trim();
  if (!cleanExcerpt) return "";

  const sentences = cleanExcerpt
    .split(/(?<=[.!?。！？])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 16);

  if (sentences.length === 0) {
    return cleanExcerpt.slice(0, 220);
  }

  const hintTokens = new Set(
    normalizeForMatch(hintText)
      .split(" ")
      .filter((t) => t.length >= 3),
  );
  if (hintTokens.size === 0) {
    return sentences[0]!.slice(0, 240);
  }

  let best = sentences[0]!;
  let bestScore = -1;
  for (const sentence of sentences) {
    const tokens = normalizeForMatch(sentence).split(" ");
    let overlap = 0;
    for (const tok of tokens) {
      if (hintTokens.has(tok)) overlap += 1;
    }
    const score = overlap / Math.sqrt(Math.max(4, tokens.length));
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  }
  return best.slice(0, 260);
}

interface RawCitationJson {
  id?: string | number;
  sourceId?: string;
  itemKey?: string;
  attachmentKey?: string;
  pageNumber?: number;
  pageIndex?: number;
  page?: number;
  quoteSnippet?: string;
  quote?: string;
  paperTitle?: string;
  authorYear?: string;
  label?: string;
}

function parsePositivePageField(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    return Math.round(val);
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number.parseInt(trimmed, 10);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return null;
}

function parseNonNegativeIndexField(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
    return Math.round(val);
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number.parseInt(trimmed, 10);
      if (Number.isFinite(n) && n >= 0) return n;
    }
  }
  return null;
}

function findMatchingSource(
  raw: RawCitationJson,
  sources: EvidenceSource[],
): EvidenceSource | undefined {
  if (raw.sourceId) {
    const byId = sources.find(
      (s) => s.sourceId.toLowerCase() === String(raw.sourceId).trim().toLowerCase(),
    );
    if (byId) return byId;
  }

  const parsedPageIndex = parseNonNegativeIndexField(raw.pageIndex);
  const pageNum =
    parsePositivePageField(raw.pageNumber) ??
    parsePositivePageField(raw.page) ??
    (parsedPageIndex !== null ? parsedPageIndex + 1 : null);

  if (raw.itemKey && pageNum) {
    const exact = sources.find((s) => s.itemKey === raw.itemKey && s.pageNumber === pageNum);
    if (exact) return exact;
  }

  if (raw.itemKey) {
    const byItem = sources.find((s) => s.itemKey === raw.itemKey);
    if (byItem) return byItem;
  }

  if (raw.label) {
    const normLabel = normalizeForMatch(raw.label);
    const byAuthorPage = sources.find((s) => {
      const ay = s.authorYear ? normalizeForMatch(s.authorYear) : "";
      const authorToken = ay.split(" ")[0] ?? "";
      const matchesAuthor = authorToken.length >= 3 && normLabel.includes(authorToken);
      const matchesPage = !pageNum || s.pageNumber === pageNum;
      return matchesAuthor && matchesPage;
    });
    if (byAuthorPage) return byAuthorPage;
  }

  if (pageNum) {
    const byPage = sources.find((s) => s.pageNumber === pageNum);
    if (byPage) return byPage;
  }

  const quote = raw.quoteSnippet ?? raw.quote ?? "";
  if (quote.trim().length >= 12) {
    const normQuote = normalizeForMatch(quote);
    const bySnippet = sources.find((s) => normalizeForMatch(s.excerpt).includes(normQuote.slice(0, 36)));
    if (bySnippet) return bySnippet;
  }

  return sources[0];
}

function buildDefaultLabel(
  source: EvidenceSource,
  id: string,
  crossPaper: boolean,
): string {
  if (crossPaper && source.authorYear) {
    return `${source.authorYear}, p. ${source.pageNumber}`;
  }
  return id;
}

export interface DefaultActivePaperAnchor {
  itemKey: string;
  attachmentKey?: string;
  paperTitle?: string;
  authorYear?: string;
}

/**
 * Scores every page/excerpt against a claim hint and returns the best-matching page
 * and verbatim sentence. Used both for catalog-backed fallback grounding and post-turn
 * native-PDF resolution of `[N]` markers whose manifest entries were omitted/truncated.
 */
export function findBestPageMatchInBundle(
  pages: readonly { pageNumber: number; text: string }[],
  claimHint: string,
): { pageNumber: number; quoteSnippet: string; overlap: number } | null {
  if (pages.length === 0) return null;
  const hintTokens = new Set(
    normalizeForMatch(claimHint)
      .split(" ")
      .filter((t) => t.length >= 3),
  );
  if (hintTokens.size === 0) {
    const first = pages[0]!;
    return {
      pageNumber: first.pageNumber,
      quoteSnippet: pickBestSentenceFromExcerpt(first.text, ""),
      overlap: 0,
    };
  }

  let bestPage = pages[0]!;
  let bestScore = -1;
  let bestOverlap = 0;

  for (const page of pages) {
    const normPage = normalizeForMatch(page.text);
    if (!normPage) continue;
    const pageTokens = new Set(normPage.split(" ").filter((t) => t.length >= 3));
    let overlap = 0;
    for (const tok of hintTokens) {
      if (pageTokens.has(tok)) overlap += 1;
    }
    if (overlap === 0) continue;
    // Also reward matching a concrete 2+ digit number / percentage mentioned in the claim
    const claimNums = claimHint.match(/\b\d+(?:\.\d+)?%?\b/g) ?? [];
    let numBonus = 0;
    for (const num of claimNums) {
      if (num.length >= 2 && page.text.includes(num)) {
        numBonus += 0.6;
      }
    }
    const score = (overlap + numBonus) / Math.sqrt(Math.max(12, pageTokens.size));
    if (score > bestScore) {
      bestScore = score;
      bestOverlap = overlap;
      bestPage = page;
    }
  }

  if (bestOverlap === 0) return null;
  return {
    pageNumber: bestPage.pageNumber,
    quoteSnippet: pickBestSentenceFromExcerpt(bestPage.text, claimHint),
    overlap: bestOverlap,
  };
}

function findBestEvidenceSourceForClaim(
  sources: readonly EvidenceSource[],
  claimHint: string,
): EvidenceSource | undefined {
  if (sources.length === 0) return undefined;
  const match = findBestPageMatchInBundle(
    sources.map((s, idx) => ({ pageNumber: idx, text: s.excerpt })),
    claimHint,
  );
  if (!match || match.overlap < 1) return undefined;
  return sources[match.pageNumber];
}

/**
 * Extracts balanced top-level `{ ... }` object slices from a potentially truncated
 * or malformed JSON array, safely handling nested `{...}` (e.g. LaTeX braces) inside strings.
 */
function extractBalancedJsonObjects(raw: string): string[] {
  const objects: string[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let objStart = -1;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        // Heuristic: only close string if next non-whitespace char looks like valid JSON punctuation
        // (guards against unescaped inner quotes like `"a "never give up" agent"` inside quoteSnippet).
        let j = i + 1;
        while (j < raw.length && /\s/.test(raw[j]!)) j += 1;
        const nextCh = raw[j];
        if (
          nextCh === "," ||
          nextCh === "}" ||
          nextCh === "]" ||
          nextCh === ":" ||
          nextCh === undefined
        ) {
          inString = false;
        }
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      if (depth === 0) {
        objStart = i;
      }
      depth += 1;
    } else if (ch === "}") {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && objStart !== -1) {
          objects.push(raw.slice(objStart, i + 1));
          objStart = -1;
        }
      }
    }
  }
  return objects;
}

/**
 * Recovers fields from a single citation JSON object that failed strict `JSON.parse`
 * (most commonly because the LLM wrote unescaped double quotes inside `quoteSnippet`).
 */
function parseLooseCitationObject(chunk: string): RawCitationJson | null {
  const flat = chunk.replace(/\r?\n/g, " ");
  const idMatch = flat.match(/"id"\s*:\s*(?:"([^"]+)"|(\d+))/i);
  const pageMatch = flat.match(/"(?:pageNumber|page)"\s*:\s*(\d+)/i);
  const pageIndexMatch = flat.match(/"pageIndex"\s*:\s*(\d+)/i);
  const itemKeyMatch = flat.match(/"itemKey"\s*:\s*"([^"]+)"/i);
  const sourceIdMatch = flat.match(/"sourceId"\s*:\s*"([^"]+)"/i);
  const attachmentKeyMatch = flat.match(/"attachmentKey"\s*:\s*"([^"]+)"/i);
  const authorYearMatch = flat.match(/"authorYear"\s*:\s*"([^"]+)"/i);
  const paperTitleMatch = flat.match(/"paperTitle"\s*:\s*"([^"]+)"/i);
  const labelMatch = flat.match(/"label"\s*:\s*"([^"]+)"/i);
  const quoteMatch = flat.match(
    /"(?:quoteSnippet|quote)"\s*:\s*"([\s\S]*?)"(?=\s*(?:,\s*"[a-zA-Z_]|\}))/i,
  );

  const id = idMatch?.[1] ?? idMatch?.[2];
  if (!id && !pageMatch && !sourceIdMatch && !quoteMatch) {
    return null;
  }

  return {
    ...(id !== undefined ? { id } : {}),
    ...(sourceIdMatch?.[1] ? { sourceId: sourceIdMatch[1] } : {}),
    ...(itemKeyMatch?.[1] ? { itemKey: itemKeyMatch[1] } : {}),
    ...(attachmentKeyMatch?.[1] ? { attachmentKey: attachmentKeyMatch[1] } : {}),
    ...(pageMatch?.[1] ? { pageNumber: Number(pageMatch[1]) } : {}),
    ...(pageIndexMatch?.[1] ? { pageIndex: Number(pageIndexMatch[1]) } : {}),
    ...(authorYearMatch?.[1] ? { authorYear: authorYearMatch[1] } : {}),
    ...(paperTitleMatch?.[1] ? { paperTitle: paperTitleMatch[1] } : {}),
    ...(labelMatch?.[1] ? { label: labelMatch[1] } : {}),
    ...(quoteMatch?.[1]
      ? { quoteSnippet: quoteMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim() }
      : {}),
  };
}

function parseCitationJsonList(rawBlock: string): RawCitationJson[] {
  const stripped = rawBlock
    .trim()
    .replace(/^:\s*/, "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  if (!stripped) return [];

  const toList = (parsed: unknown): RawCitationJson[] => {
    if (Array.isArray(parsed)) return parsed as RawCitationJson[];
    if (parsed && typeof parsed === "object") {
      const obj = parsed as { citations?: unknown };
      if (Array.isArray(obj.citations)) return obj.citations as RawCitationJson[];
      return [parsed as RawCitationJson];
    }
    return [];
  };

  const tryParse = (candidate: string): RawCitationJson[] | null => {
    try {
      const list = toList(JSON.parse(candidate));
      return list.length > 0 ? list : null;
    } catch {
      return null;
    }
  };

  // 1. Direct strict JSON parse
  const direct = tryParse(stripped);
  if (direct) return direct;

  // 2. Clean common LLM JSON quirks: leading/trailing prose around `[...]`, trailing commas, raw newlines
  const bracketStart = stripped.indexOf("[");
  const bracketEnd = stripped.lastIndexOf("]");
  const sliceCandidate =
    bracketStart !== -1 && bracketEnd > bracketStart
      ? stripped.slice(bracketStart, bracketEnd + 1)
      : stripped;
  const cleaned = sliceCandidate
    .replace(/,\s*([}\]])/g, "$1")
    .replace(/\r?\n/g, " ");
  const cleanedResult = tryParse(cleaned);
  if (cleanedResult) return cleanedResult;

  // 3. Balanced object-by-object recovery (handles truncated streams, LaTeX `{...}` braces,
  //    and unescaped inner quotes like `a "never give up" agent` inside `quoteSnippet`).
  const recovered: RawCitationJson[] = [];
  for (const rawObj of extractBalancedJsonObjects(stripped)) {
    const chunk = rawObj.replace(/,\s*\}/g, "}").replace(/\r?\n/g, " ");
    const parsedObj = tryParse(chunk);
    if (parsedObj) {
      recovered.push(...parsedObj);
    } else {
      const loose = parseLooseCitationObject(chunk);
      if (loose) {
        recovered.push(loose);
      }
    }
  }
  return recovered;
}

/**
 * Extracts structured `CitationAnchor[]` from an LLM response (combining the structured
 * `<!--prism-citations [...] -->` payload with automatic fallback grounding for inline
 * `[1]`, `[p. 4]`, `[Page 4]`, `[Author 2024, p. 4]`, and parenthetical `(p. 4)` / `(Page 4)` tokens),
 * and returns the clean Markdown text.
 */
export function extractStructuredCitations(
  rawMarkdown: string,
  evidenceCatalog: EvidenceSource[],
  options?: {
    crossPaper?: boolean;
    defaultActivePaper?: DefaultActivePaperAnchor;
    /** Skip numeric-only `[1]` / `[1, 2]` fallback grounding (e.g. on `/translate` turns to avoid hijacking original bibliography numbers) */
    disableNumericFallback?: boolean;
  },
): { cleanMarkdown: string; citations: CitationAnchor[] } {
  const crossPaper = Boolean(options?.crossPaper);
  const defaultPaper = options?.defaultActivePaper;
  const disableNumericFallback = Boolean(options?.disableNumericFallback);
  const manifestBlocks: string[] = [];
  for (const m of rawMarkdown.matchAll(CITATION_COMMENT_GLOBAL_RE)) {
    if (m[1]?.trim()) manifestBlocks.push(m[1]);
  }
  for (const m of rawMarkdown.matchAll(CITATION_FENCE_GLOBAL_RE)) {
    if (m[1]?.trim()) manifestBlocks.push(m[1]);
  }

  let cleanMarkdown = stripStreamingCitationsBlock(rawMarkdown);
  const anchors: CitationAnchor[] = [];
  const seenKeys = new Set<string>();

  const pushAnchor = (anchor: CitationAnchor): CitationAnchor => {
    const dedupeKey = `${anchor.id.toLowerCase()}|${anchor.label?.toLowerCase() ?? ""}|${anchor.itemKey}|${anchor.pageNumber}`;
    if (seenKeys.has(dedupeKey)) {
      return (
        anchors.find(
          (a) =>
            `${a.id.toLowerCase()}|${a.label?.toLowerCase() ?? ""}|${a.itemKey}|${a.pageNumber}` ===
            dedupeKey,
        ) ?? anchor
      );
    }
    seenKeys.add(dedupeKey);
    anchors.push(anchor);
    return anchor;
  };

  for (const rawBlock of manifestBlocks) {
    const list = parseCitationJsonList(rawBlock);
    list.forEach((raw) => {
      if (!raw || typeof raw !== "object") return;
      const matchedSource = findMatchingSource(raw, evidenceCatalog);
      const itemKey = String(
        raw.itemKey || matchedSource?.itemKey || defaultPaper?.itemKey || "",
      ).trim();
      if (!itemKey) return;

      const parsedPageIdx = parseNonNegativeIndexField(raw.pageIndex);
      const pageNumber =
        parsePositivePageField(raw.pageNumber) ??
        parsePositivePageField(raw.page) ??
        (parsedPageIdx !== null ? parsedPageIdx + 1 : null) ??
        matchedSource?.pageNumber ??
        1;
      const pageIndex = Math.max(0, pageNumber - 1);

      const id =
        raw.id !== undefined && String(raw.id).trim()
          ? String(raw.id).trim()
          : String(anchors.length + 1);
      const rawQuote = String(raw.quoteSnippet ?? raw.quote ?? "").trim();
      const quoteSnippet =
        rawQuote.length >= 8
          ? rawQuote.slice(0, 320)
          : matchedSource
            ? pickBestSentenceFromExcerpt(matchedSource.excerpt, raw.label ?? "")
            : "";
      const label =
        typeof raw.label === "string" && raw.label.trim()
          ? raw.label.trim()
          : matchedSource
            ? buildDefaultLabel(matchedSource, id, crossPaper)
            : `p. ${pageNumber}`;

      pushAnchor({
        id,
        itemKey,
        attachmentKey: raw.attachmentKey || matchedSource?.attachmentKey || defaultPaper?.attachmentKey,
        pageNumber,
        pageIndex,
        quoteSnippet: quoteSnippet || `Cited passage on page ${pageNumber}.`,
        paperTitle: raw.paperTitle || matchedSource?.paperTitle || defaultPaper?.paperTitle,
        authorYear:
          (typeof raw.authorYear === "string" && raw.authorYear.trim()
            ? raw.authorYear.trim()
            : undefined) ||
          matchedSource?.authorYear ||
          defaultPaper?.authorYear,
        label,
      });
    });
  }

  // Fallback grounding: resolve any inline `[1]`, `[p. 4]`, `[Page 4]`, `[Fig. 3, p. 4]`,
  // and `[Author 2024, p. 4]` tokens that aren't already anchored.
  if (evidenceCatalog.length > 0 || defaultPaper?.itemKey) {
    const existingIds = new Set(anchors.map((a) => a.id.toLowerCase()));
    const existingLabels = new Set(anchors.map((a) => (a.label ?? "").toLowerCase()));

    const resolvePageAnchor = (
      id: string,
      pageNum: number,
      claimContext: string,
      preferredAuthor?: { surname: string; year?: string },
    ): CitationAnchor | null => {
      const src = preferredAuthor
        ? (evidenceCatalog.find((s) => {
            const ay = (s.authorYear ?? "").toLowerCase();
            return (
              ay.includes(preferredAuthor.surname) &&
              (!preferredAuthor.year || ay.includes(preferredAuthor.year)) &&
              s.pageNumber === pageNum
            );
          }) ??
          evidenceCatalog.find((s) => {
            const hay = `${s.authorYear ?? ""} ${s.paperTitle}`.toLowerCase();
            return hay.includes(preferredAuthor.surname) && s.pageNumber === pageNum;
          }) ??
          evidenceCatalog.find((s) =>
            `${s.authorYear ?? ""} ${s.paperTitle}`.toLowerCase().includes(preferredAuthor.surname),
          ))
        : (evidenceCatalog.find((s) => s.pageNumber === pageNum) ?? evidenceCatalog[0]);

      if (src) {
        return pushAnchor({
          id,
          itemKey: src.itemKey,
          attachmentKey: src.attachmentKey,
          pageNumber: pageNum,
          pageIndex: Math.max(0, pageNum - 1),
          quoteSnippet: pickBestSentenceFromExcerpt(src.excerpt, claimContext),
          paperTitle: src.paperTitle,
          authorYear: src.authorYear,
          label: `p. ${pageNum}`,
        });
      }
      if (defaultPaper?.itemKey) {
        return pushAnchor({
          id,
          itemKey: defaultPaper.itemKey,
          attachmentKey: defaultPaper.attachmentKey,
          pageNumber: pageNum,
          pageIndex: Math.max(0, pageNum - 1),
          quoteSnippet: `Cited passage on page ${pageNum}.`,
          paperTitle: defaultPaper.paperTitle,
          authorYear: defaultPaper.authorYear,
          label: `p. ${pageNum}`,
        });
      }
      return null;
    };

    // Match `[p. 4]`, `[Page 4]`, `[Fig. 3, p. 4]`, `[Author 2024, p. 4]`, `[1]`, `[S1]` (excluding markdown links `[x](url)`)
    const inlineTokenRegex = /\[([^\]]+)\](?!\()/g;
    for (const match of cleanMarkdown.matchAll(inlineTokenRegex)) {
      const inner = (match[1] ?? "").trim();
      if (!inner || inner.length > 64) continue;
      const lower = inner.toLowerCase();
      if (existingIds.has(lower) || existingLabels.has(lower)) continue;

      const pos = match.index ?? 0;
      const claimContext = cleanMarkdown.slice(Math.max(0, pos - 160), pos);

      // 1. `[S1]` explicit source ID
      const sourceIdMatch = inner.match(/^S(\d+)$/i);
      if (sourceIdMatch) {
        const src = evidenceCatalog.find((s) => s.sourceId.toLowerCase() === lower);
        if (src) {
          pushAnchor({
            id: inner,
            itemKey: src.itemKey,
            attachmentKey: src.attachmentKey,
            pageNumber: src.pageNumber,
            pageIndex: src.pageIndex,
            quoteSnippet: pickBestSentenceFromExcerpt(src.excerpt, claimContext),
            paperTitle: src.paperTitle,
            authorYear: src.authorYear,
            label: crossPaper && src.authorYear ? `${src.authorYear}, p. ${src.pageNumber}` : inner,
          });
          existingIds.add(lower);
        }
        continue;
      }

      // 2. `[p. 4]`, `[p.4]`, `[pp. 4-5]`, `[Page 4]`, `[Pages 4-5]`, or `[Fig. 3, p. 4]` / `[Section 3, page 4]`
      const pageOnlyMatch = inner.match(
        /^(?:(?:fig(?:ure)?|sec(?:tion)?|table|eq(?:uation)?|alg(?:orithm)?|appendix)\s*[\w.-]+,\s*)?(?:pp?\.?|pages?)\s*(\d+)(?:[-–]\d+)?$/i,
      );
      if (pageOnlyMatch) {
        const pageNum = Number(pageOnlyMatch[1]);
        if (pageNum > 0 && pageNum <= 2000) {
          const added = resolvePageAnchor(inner, pageNum, claimContext);
          if (added) {
            existingIds.add(lower);
            existingLabels.add(`p. ${pageNum}`);
          }
        }
        continue;
      }

      // 3. `[Author 2024, p. 4]`, `[Author et al., 2021, p. 3]`, `[张 2024, p. 4]`, `[van der Maaten 2008, p. 3]`
      const authorYearMatch = inner.match(
        /^([\p{L}][\p{L}.'-]*(?:\s+(?:(?:van|von|de|del|der|la|le|da|di|el)\s+)*[\p{L}][\p{L}.'-]*)*)(?:\s+(?:et\s+al\.?|&\s+[\p{L}][\p{L}.'-]*))?,?\s+((?:19|20)\d{2})[a-z]?(?:,\s*(?:pp?\.?|pages?)\s*(\d+)(?:[-–]\d+)?)?$/iu,
      );
      if (authorYearMatch) {
        const surname = authorYearMatch[1]!.toLowerCase();
        const year = authorYearMatch[2]!;
        const pageNum = authorYearMatch[3] ? Number(authorYearMatch[3]) : null;
        const src =
          evidenceCatalog.find((s) => {
            const ay = (s.authorYear ?? "").toLowerCase();
            return ay.includes(surname) && ay.includes(year) && (!pageNum || s.pageNumber === pageNum);
          }) ??
          evidenceCatalog.find((s) => {
            const hay = `${s.authorYear ?? ""} ${s.paperTitle}`.toLowerCase();
            return hay.includes(surname) && (!pageNum || s.pageNumber === pageNum);
          }) ??
          evidenceCatalog.find((s) => `${s.authorYear ?? ""} ${s.paperTitle}`.toLowerCase().includes(surname));

        if (src) {
          const resolvedPage = pageNum ?? src.pageNumber;
          pushAnchor({
            id: inner,
            itemKey: src.itemKey,
            attachmentKey: src.attachmentKey,
            pageNumber: resolvedPage,
            pageIndex: Math.max(0, resolvedPage - 1),
            quoteSnippet: pickBestSentenceFromExcerpt(src.excerpt, claimContext),
            paperTitle: src.paperTitle,
            authorYear: src.authorYear,
            label: inner,
          });
          existingIds.add(lower);
          existingLabels.add(lower);
        } else if (pageNum && defaultPaper?.itemKey) {
          const added = resolvePageAnchor(inner, pageNum, claimContext);
          if (added) {
            existingIds.add(lower);
            existingLabels.add(lower);
          }
        }
        continue;
      }

      // 4. Plain numeric `[1]`..`[99]` or multi-numeric `[1, 2]` / `[1; 2]` omitted/truncated from the manifest:
      //    Skip `[0]`, identifier-attached array subscripts like `arr[1]`, and disabled numeric fallback turns (e.g. `/translate`).
      if (!disableNumericFallback && /^\d{1,2}(?:\s*[,;]\s*\d{1,2})*$/.test(inner)) {
        const charBefore = pos > 0 ? cleanMarkdown[pos - 1] ?? "" : "";
        const looksLikeSubscript = /[A-Za-z0-9_$]/.test(charBefore);
        if (!looksLikeSubscript) {
          const numTokens = inner
            .split(/[,;]/)
            .map((s) => s.trim())
            .filter(Boolean);
          for (const numToken of numTokens) {
            const num = Number(numToken);
            const numLower = numToken.toLowerCase();
            if (num < 1 || existingIds.has(numLower)) continue;
            if (evidenceCatalog.length > 0) {
              const bestByClaim = findBestEvidenceSourceForClaim(evidenceCatalog, claimContext);
              const src =
                bestByClaim ??
                evidenceCatalog[num - 1] ??
                (anchors.length > 0 ? evidenceCatalog[0] : undefined);
              if (src) {
                pushAnchor({
                  id: numToken,
                  itemKey: src.itemKey,
                  attachmentKey: src.attachmentKey,
                  pageNumber: src.pageNumber,
                  pageIndex: src.pageIndex,
                  quoteSnippet: pickBestSentenceFromExcerpt(src.excerpt, claimContext),
                  paperTitle: src.paperTitle,
                  authorYear: src.authorYear,
                  label:
                    crossPaper && src.authorYear ? `${src.authorYear}, p. ${src.pageNumber}` : numToken,
                });
                existingIds.add(numLower);
              }
            } else if (defaultPaper?.itemKey && anchors.length > 0) {
              // Native-PDF mode: the model already emitted numbered citations in this reply,
              // so create a provisional anchor (`quoteSnippet: ""`) that `sidebarHost.ts`
              // resolves to the exact PDF page & verbatim sentence via claim matching!
              const fallbackPage = anchors[anchors.length - 1]?.pageNumber ?? 1;
              pushAnchor({
                id: numToken,
                itemKey: defaultPaper.itemKey,
                attachmentKey: defaultPaper.attachmentKey,
                pageNumber: fallbackPage,
                pageIndex: Math.max(0, fallbackPage - 1),
                quoteSnippet: "",
                paperTitle: defaultPaper.paperTitle,
                authorYear: defaultPaper.authorYear,
                label: numToken,
              });
              existingIds.add(numLower);
            }
          }
        }
      }
    }

    // 5. Parenthetical paper page references fallback: when a model writes natural `(p. 4)`,
    //    `(Page 4)`, `(Figure 3, p. 4)`, or `(Black et al., 2025, p. 4)` without creating
    //    a manifest entry, convert them into grounded inline `[N]` badges outside code/math!
    const nextNumericId = (): string => {
      let n = 1;
      const used = new Set(anchors.map((a) => a.id.trim()));
      while (used.has(String(n))) n += 1;
      return String(n);
    };

    const parenLines = cleanMarkdown.split("\n");
    let inFence = false;
    let inMath = false;
    const parenPageRe =
      /\((?:((?:Fig(?:ure)?|Sec(?:tion)?|Table|Eq(?:uation)?|Alg(?:orithm)?|Appendix)\s*[\w.-]+)\s*,\s*)?(?:pp?\.?|pages?)\s*(\d+)(?:\s*[-–]\s*\d+)?\)/gi;
    const parenAuthorPageRe =
      /\(([\p{L}][\p{L}.'-]*(?:\s+(?:(?:van|von|de|del|der|la|le|da|di|el)\s+)*[\p{L}][\p{L}.'-]*)*)(?:\s+(?:et\s+al\.?|&\s+[\p{L}][\p{L}.'-]*))?,?\s+((?:19|20)\d{2})[a-z]?,\s*(?:pp?\.?|pages?)\s*(\d+)(?:\s*[-–]\s*\d+)?\)/giu;

    for (let li = 0; li < parenLines.length; li += 1) {
      const rawLine = parenLines[li] ?? "";
      const trimmed = rawLine.trim();
      if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
        inFence = !inFence;
        continue;
      }
      if (!inFence && (trimmed === "$$" || trimmed === "\\[" || trimmed === "\\]")) {
        inMath = !inMath;
        continue;
      }
      if (inFence || inMath) continue;

      // Split line by inline code (`...`) and inline math ($...$) so we never alter code or LaTeX
      const segments = rawLine.split(/(`[^`]+`|\$[^$\n]+\$)/g);
      let lineChanged = false;

      for (let si = 0; si < segments.length; si += 2) {
        let seg = segments[si] ?? "";
        if (!seg.includes("(")) continue;

        seg = seg.replace(parenAuthorPageRe, (full, authorRaw: string, yearRaw: string, pageRaw: string, offset: number) => {
          const pageNum = Number(pageRaw);
          if (!(pageNum > 0 && pageNum <= 2000)) return full;
          const claimCtx = seg.slice(Math.max(0, offset - 140), offset);
          const existing = anchors.find(
            (a) =>
              a.pageNumber === pageNum &&
              ((a.authorYear ?? "").toLowerCase().includes(authorRaw.toLowerCase()) ||
                (a.paperTitle ?? "").toLowerCase().includes(authorRaw.toLowerCase())),
          );
          if (existing) {
            lineChanged = true;
            const numId = /^\d+$/.test(existing.id) ? existing.id : String(anchors.indexOf(existing) + 1);
            return `[${numId}]`;
          }
          const id = nextNumericId();
          const added = resolvePageAnchor(id, pageNum, claimCtx, {
            surname: authorRaw.toLowerCase(),
            year: yearRaw,
          });
          if (!added) return full;
          lineChanged = true;
          return `[${added.id}]`;
        });

        seg = seg.replace(parenPageRe, (full, prefix: string | undefined, pageRaw: string, offset: number) => {
          const pageNum = Number(pageRaw);
          if (!(pageNum > 0 && pageNum <= 2000)) return full;
          const claimCtx = seg.slice(Math.max(0, offset - 140), offset);
          const existing = anchors.find((a) => a.pageNumber === pageNum);
          let badgeId: string;
          if (existing) {
            badgeId = /^\d+$/.test(existing.id) ? existing.id : String(anchors.indexOf(existing) + 1);
          } else {
            const id = nextNumericId();
            const added = resolvePageAnchor(id, pageNum, claimCtx);
            if (!added) return full;
            badgeId = added.id;
          }
          lineChanged = true;
          return prefix ? `(${prefix.trim()}) [${badgeId}]` : `[${badgeId}]`;
        });

        segments[si] = seg;
      }

      if (lineChanged) {
        parenLines[li] = segments.join("");
      }
    }
    cleanMarkdown = parenLines.join("\n");
  }

  const finalMarkdown = ensureInlineCitationMarkers(cleanMarkdown, anchors);
  return { cleanMarkdown: finalMarkdown, citations: anchors };
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function markdownHasInlineMarkerForCitation(
  markdown: string,
  citation: CitationAnchor,
  oneBasedIdx: number,
): boolean {
  const candidates = new Set<string>([String(oneBasedIdx)]);
  if (citation.id.trim()) candidates.add(citation.id.trim());
  if (citation.label?.trim()) candidates.add(citation.label.trim());

  // Strip fenced code blocks so `[1]` inside code doesn't count as an inline prose citation
  const withoutCode = markdown.replace(/```[\s\S]*?```/g, "");

  for (const token of candidates) {
    const exactRe = new RegExp(`\\[${escapeRegExp(token)}\\](?!\\()`, "i");
    if (exactRe.test(withoutCode)) return true;

    if (/^\d+$/.test(token)) {
      // Also match comma/semicolon lists like `[1, 2]` or `[1, 3]`
      const listRe = new RegExp(
        `\\[(?:\\d+\\s*[,;]\\s*)*${escapeRegExp(token)}(?:\\s*[,;]\\s*\\d+)*\\](?!\\()`,
      );
      if (listRe.test(withoutCode)) return true;
    }
  }
  return false;
}

/**
 * Safety net: if an LLM returned structured citations in `<!--prism-citations [...] -->`
 * without placing one or more `[N]` markers inline in the prose, embeds each missing `[N]`
 * directly at the end of the best-matching sentence in the response (outside code/math blocks)
 * so references always appear inline rather than being hidden or dropped.
 */
export function ensureInlineCitationMarkers(
  markdown: string,
  citations: CitationAnchor[],
): string {
  if (!markdown.trim() || citations.length === 0) {
    return markdown;
  }

  const missing: Array<{ marker: string; citation: CitationAnchor }> = [];
  citations.forEach((cit, idx) => {
    const oneBased = idx + 1;
    if (!markdownHasInlineMarkerForCitation(markdown, cit, oneBased)) {
      const marker = /^\d+$/.test(cit.id.trim()) ? cit.id.trim() : String(oneBased);
      missing.push({ marker, citation: cit });
    }
  });

  if (missing.length === 0) {
    return markdown;
  }

  // Split markdown into line spans, identifying prose lines eligible for inline markers
  const lines = markdown.split("\n");
  let inFence = false;
  let inMathBlock = false;
  const proseLineIndices: number[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inFence = !inFence;
      continue;
    }
    if (!inFence && (trimmed === "$$" || trimmed === "\\[" || trimmed === "\\]")) {
      inMathBlock = !inMathBlock;
      continue;
    }
    if (inFence || inMathBlock || !trimmed) continue;
    // Skip headings, horizontal rules, table separator lines, and pure math lines
    if (
      /^#{1,6}\s/.test(trimmed) ||
      /^[-*_]{3,}$/.test(trimmed) ||
      /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(trimmed) ||
      (trimmed.startsWith("$$") && trimmed.endsWith("$$")) ||
      (trimmed.startsWith("\\[") && trimmed.endsWith("\\]"))
    ) {
      continue;
    }
    if (trimmed.length >= 20) {
      proseLineIndices.push(i);
    }
  }

  if (proseLineIndices.length === 0) {
    return markdown;
  }

  for (const { marker, citation } of missing) {
    const hintText = [citation.quoteSnippet, citation.authorYear, citation.paperTitle]
      .filter(Boolean)
      .join(" ");
    const hintTokens = new Set(
      normalizeForMatch(hintText)
        .split(" ")
        .filter((tok) => tok.length >= 3),
    );

    let bestLineIdx = proseLineIndices[proseLineIndices.length - 1]!;
    let bestScore = -1;

    for (const lineIdx of proseLineIndices) {
      const lineText = lines[lineIdx] ?? "";
      const normLine = normalizeForMatch(lineText);
      const tokens = normLine.split(" ").filter((tok) => tok.length >= 3);
      let overlap = 0;
      for (const tok of tokens) {
        if (hintTokens.has(tok)) overlap += 1;
      }
      const score =
        hintTokens.size > 0 && tokens.length > 0
          ? overlap / Math.sqrt(Math.max(4, tokens.length))
          : 0;
      if (score > bestScore) {
        bestScore = score;
        bestLineIdx = lineIdx;
      }
    }

    const targetLine = lines[bestLineIdx] ?? "";
    // Avoid appending inside a markdown table row trailing pipe
    if (targetLine.trim().startsWith("|") && targetLine.trim().endsWith("|")) {
      const lastPipe = targetLine.lastIndexOf("|");
      lines[bestLineIdx] = `${targetLine.slice(0, lastPipe).trimEnd()} [${marker}] |`;
    } else {
      lines[bestLineIdx] = `${targetLine.trimEnd()} [${marker}]`;
    }
  }

  return lines.join("\n");
}

/**
 * Formats an `EvidenceSource[]` catalog and grounding instructions for the LLM system prompt
 * so both single-paper Q&A and cross-paper synthesis produce verifiable citations (FR-4.1 & FR-4.4).
 */
export function buildCitationGroundingPrompt(
  sources: EvidenceSource[],
  options: { crossPaper: boolean; scopeLabel?: string },
): string {
  if (sources.length === 0) {
    return "";
  }

  const lines: string[] = [
    "",
    options.crossPaper
      ? `## Grounded Evidence Catalog — Cross-Paper Synthesis${options.scopeLabel ? ` (${options.scopeLabel})` : ""}`
      : "## Grounded Evidence Catalog (Verifiable Page Passages)",
    "Ground factual claims about the papers in the user's local passages below (or full pages retrieved via `read_paper_pages` / `search_library_papers`). When the user asks to quote, repeat, or translate passages from their open paper, you may quote sentences or full paragraphs verbatim directly from the provided text.",
  ];

  if (options.crossPaper) {
    lines.push(
      "You are in **Cross-Paper Synthesis Mode**: explicitly compare methodologies, findings, agreements, and contradictions across papers, anchoring every paper-specific claim directly in your prose with compact numbered inline markers `[1]`, `[2]`, `[3]`, ... right after the sentence or clause it supports. Do NOT add a separate 'References' or 'Citations' list at the bottom of your visible response.",
    );
  } else {
    lines.push(
      "Anchor every factual claim, figure/table explanation, or finding directly in your prose using compact numbered inline markers `[1]`, `[2]`, `[3]`, ... right after the sentence or clause it supports (like Gemini inline citations). Do NOT add a separate 'References' or 'Citations' list at the bottom of your visible response.",
    );
  }

  lines.push(
    "At the VERY END of your response, append a hidden citation manifest comment mapping EVERY inline `[1]`, `[2]`, ... marker you placed in the prose to its exact source, page number, and verbatim supporting quote:",
    "<!--prism-citations",
    options.crossPaper
      ? '[{"id":"1","sourceId":"S1","itemKey":"ITEMKEY","authorYear":"Shen et al. 2024","pageNumber":4,"quoteSnippet":"exact verbatim sentence from source"}]'
      : '[{"id":"1","sourceId":"S1","itemKey":"ITEMKEY","authorYear":"Black et al. 2025","pageNumber":4,"quoteSnippet":"exact verbatim sentence from source"}]',
    "-->",
    "Rules: always embed `[1]`, `[2]`, ... inline inside your prose right where each claim is made (never only at the bottom). Every single `[N]` marker you place in prose MUST have a matching `\"id\":\"N\"` entry in the JSON manifest (never stop early or omit higher numbers). Give each distinct cited passage its own number (`1`, `2`, `3`, ...), or reuse the same number when citing the exact same passage again. Keep each `quoteSnippet` concise and verbatim (8–20 words, escaping any inner double quotes as `\\\"`) so Prism can hover-preview and flash-highlight the exact sentence in Zotero's PDF reader. Never fabricate quotes or page numbers.",
    "",
  );

  const excerptCap = options.crossPaper ? 2600 : 12000;
  for (const src of sources) {
    const header = [
      `[${src.sourceId}]`,
      src.authorYear ? `${src.authorYear}` : null,
      `"${src.paperTitle}"`,
      `(itemKey: ${src.itemKey}, p. ${src.pageNumber})`,
    ]
      .filter(Boolean)
      .join(" · ");
    lines.push(header);
    lines.push(src.excerpt.slice(0, excerptCap));
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Lightweight citation instructions used when the complete raw PDF binary is attached
 * natively via the provider's Files / Document API (zero text pre-processing).
 */
export function buildNativePdfCitationPrompt(paper: DefaultActivePaperAnchor): string {
  const sampleEntry = JSON.stringify([
    {
      id: "1",
      itemKey: paper.itemKey,
      ...(paper.authorYear ? { authorYear: paper.authorYear } : {}),
      pageNumber: 4,
      quoteSnippet: "exact verbatim sentence from the attached PDF",
    },
  ]);
  return [
    "",
    "## Native Attached PDF Document (Full Unprocessed PDF)",
    `The complete, unprocessed raw PDF of "${paper.paperTitle ?? "the active paper"}"${paper.authorYear ? ` (${paper.authorYear})` : ""} (itemKey: ${paper.itemKey}) is attached directly to this conversation via your native file/document interface.`,
    "Read text, paragraphs, figures, tables, equations, and page numbers directly from the attached PDF—you do NOT need to call `read_paper_pages` for this paper.",
    "Embed compact numbered inline citations (`[1]`, `[2]`, `[3]`, ...) directly inside your response prose right after every supported claim, sentence, or figure explanation (do NOT append a separate References list at the bottom), and append the hidden citation manifest at the VERY END so Prism shows hover previews and click-to-jump flash highlights in Zotero's PDF reader:",
    "<!--prism-citations",
    sampleEntry,
    "-->",
    "Rules: always place `[1]`, `[2]`, ... inline in your visible prose where each claim is made, and include a matching `\"id\":\"N\"` entry in the manifest for EVERY `[N]` you used (never truncate or omit higher numbers). Keep each `quoteSnippet` to 8–20 verbatim words from the PDF page (escaping inner double quotes as `\\\"`). Never fabricate quotes or page numbers.",
  ].join("\n");
}

/**
 * High-salience closing reminder appended at the VERY END of the dynamic system prompt
 * (recency position, after all long paper excerpts & tool catalogs) so models reliably emit
 * embedded inline `[1]`, `[2]` markers and a valid `<!--prism-citations [...] -->` block
 * whenever answering questions grounded in Zotero papers.
 */
export function buildInlineCitationClosingPrompt(options: {
  activePaper?: DefaultActivePaperAnchor;
  crossPaper?: boolean;
}): string {
  const sampleKey = options.activePaper?.itemKey ?? "ITEMKEY";
  const sampleAuthor = options.activePaper?.authorYear ?? "Author et al. 2025";
  const scopeNote = options.crossPaper
    ? "When referencing or comparing any paper in context or retrieved via tools, cite each paper's exact `itemKey`, `authorYear`, `pageNumber`, and verbatim `quoteSnippet`."
    : options.activePaper
      ? `Active paper reference metadata: itemKey="${options.activePaper.itemKey}"${options.activePaper.authorYear ? `, authorYear="${options.activePaper.authorYear}"` : ""}${options.activePaper.paperTitle ? `, title="${options.activePaper.paperTitle}"` : ""}.`
      : "Whenever your answer draws on any paper read from the user's Zotero library (e.g. via `read_paper_pages` or `@` mentions), cite its exact `itemKey`, `authorYear`, `pageNumber`, and verbatim `quoteSnippet`.";

  return [
    "",
    "## Required Inline Paper Citations (Always Follow When Referencing Papers)",
    "Whenever your response states a fact, explanation, method detail, figure/table interpretation, equation meaning, quantitative result, or comparison from a paper (omit citations ONLY for pure greetings or off-topic chat not about any paper):",
    "1. **Embed compact numbered citations `[1]`, `[2]`, `[3]` directly inside your prose** right after the specific sentence or clause they support (like Gemini inline citations). Do **NOT** append a separate 'References' or 'Citations' list at the bottom of your visible answer.",
    "2. **Use a distinct number (`1`, `2`, `3`, …) for each distinct cited passage/page** (you may reuse the same number if citing the exact same passage again).",
    "3. **Always append the hidden JSON manifest at the VERY END of your response** using strict valid JSON (double quotes only, escape inner double quotes as `\\\"`, no trailing commas), with a matching `\"id\":\"N\"` entry for **EVERY** `[N]` marker placed in your prose (never stop early or omit higher numbers; keep each `quoteSnippet` to 8–20 verbatim words) so Prism renders hover previews and click-to-jump flashing highlights in Zotero:",
    scopeNote,
    "",
    "Example format (mirror this exact structure):",
    "The first $d$ actions remain frozen while intermediate actions receive decaying guidance weights [1]. Across the overlap region, the mask decays smoothly from 1 to 0 [2].",
    "<!--prism-citations",
    JSON.stringify([
      {
        id: "1",
        itemKey: sampleKey,
        authorYear: sampleAuthor,
        pageNumber: 4,
        quoteSnippet: "exact 8-20 word verbatim quote from page 4 supporting claim 1",
      },
      {
        id: "2",
        itemKey: sampleKey,
        authorYear: sampleAuthor,
        pageNumber: 4,
        quoteSnippet: "exact 8-20 word verbatim quote from page 4 supporting claim 2",
      },
    ]),
    "-->",
  ].join("\n");
}
