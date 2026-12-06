/**
 * Pure TypeScript Inline Web Source Marker Engine.
 *
 * Places compact inline Markdown web-source markers (`[↗](url "Title")`) directly beside the
 * corresponding sentence/claim in assistant prose so `markdownItEngine.ts` renders them as sleek
 * circular link-chain icon chips — visually distinct from Prism's green numbered Zotero PDF
 * citation chips (`1`, `2`, `3`).
 *
 * Works across two complementary layers:
 * 1. Exact native provider grounding spans (Gemini `groundingMetadata.groundingSupports` and
 *    OpenAI Responses `url_citation` `end_index`).
 * 2. Deterministic title / acronym / token sentence grounding for remaining unlinked `webSources`
 *    (e.g., `web_search`, `search_academic_papers`, or models that didn't emit inline `[↗](url)`
 *    markers themselves).
 *
 * Zero Zotero/DOM/Node dependencies — 100% unit-testable in Vitest.
 */

import { extractHttpUrlsFromText } from "./externalDiscovery";
import type { ProviderWebGroundingSpan, ProviderWebSource } from "./types";
import { canonicalizeWebSourceUrl } from "./webSourceUrl";

const COMPACT_INLINE_SOURCE_LINK_RE =
  /\[(?:↗|🔗|🌐|source|src|link|web|ref|w\d{1,2}|s\d{1,2}|\d{1,2})\]\((https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\)/gi;

const PAREN_DOMAIN_CITATION_RE =
  /\(\[([a-z0-9-]+(?:\.[a-z0-9-]+)+)\]\((https?:\/\/[^\s)]+)(?:\s+"[^"]*")?\)\)/gi;

/**
 * Extracts canonical URLs already referenced via compact inline source markers
 * (`[↗](url)`, `[🔗](url)`, `[source](url)`, `[1](url)`, or OpenAI-style `([domain.tld](url))`)
 * in Markdown prose.
 */
export function extractCompactInlineSourceUrls(markdown: string): Set<string> {
  const out = new Set<string>();
  if (!markdown) return out;
  const { body } = splitTrailingSourcesSection(markdown);
  let m: RegExpExecArray | null;
  COMPACT_INLINE_SOURCE_LINK_RE.lastIndex = 0;
  while ((m = COMPACT_INLINE_SOURCE_LINK_RE.exec(body)) !== null) {
    if (m[1]) {
      out.add(canonicalizeWebSourceUrl(m[1]));
    }
  }
  PAREN_DOMAIN_CITATION_RE.lastIndex = 0;
  while ((m = PAREN_DOMAIN_CITATION_RE.exec(body)) !== null) {
    const label = (m[1] ?? "").toLowerCase().replace(/^www\./, "");
    const href = m[2] ?? "";
    if (!label || !href) continue;
    try {
      const host = new URL(href).hostname.toLowerCase().replace(/^www\./, "");
      if (label === host || host.endsWith(`.${label}`) || label.endsWith(`.${host}`)) {
        out.add(canonicalizeWebSourceUrl(href));
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return out;
}

const MAX_MARKERS_PER_SENTENCE = 3;

const TITLE_STOPWORDS = new Set([
  "a",
  "an",
  "the",
  "of",
  "for",
  "in",
  "on",
  "to",
  "with",
  "and",
  "or",
  "by",
  "via",
  "from",
  "at",
  "as",
  "is",
  "are",
  "be",
  "that",
  "this",
  "what",
  "when",
  "how",
  "why",
  "into",
  "over",
  "under",
  "using",
  "based",
  "towards",
  "toward",
  "study",
  "paper",
  "approach",
  "method",
  "methods",
  "model",
  "models",
  "system",
  "systems",
  "policy",
  "policies",
  "learning",
  "framework",
  "real",
  "time",
  "fast",
  "robust",
  "large",
  "deep",
  "neural",
  "control",
  "arxiv",
  "github",
  "wikipedia",
  "org",
  "com",
]);

function sanitizeMarkerTitle(rawTitle: string, fallbackUrl: string): string {
  const cleaned = (rawTitle || "")
    // Replace pipe `|` with `·` so an injected link title NEVER splits a GFM Markdown table row!
    .replace(/\s*\|\s*/g, " · ")
    .replace(/\s+/g, " ")
    .replace(/["\\\r\n`$<>]/g, "")
    .replace(/[[\]()]/g, "")
    .trim();
  if (!cleaned) {
    try {
      return new URL(fallbackUrl).hostname.replace(/^www\./i, "");
    } catch {
      return "Source";
    }
  }
  return cleaned.length > 140 ? `${cleaned.slice(0, 137).trimEnd()}…` : cleaned;
}

function sanitizeMarkerUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29")
    .replace(/\|/g, "%7C")
    .replace(/\s+/g, "%20");
}

export function formatInlineWebSourceToken(src: ProviderWebSource): string {
  const safeUrl = sanitizeMarkerUrl(src.url);
  const safeTitle = sanitizeMarkerTitle(src.title, src.url);
  // Standard Markdown link with title attribute: degrades cleanly to plain Markdown while
  // signaling `markdownItEngine.ts` to render the distinct inline link-chain icon chip.
  return `[↗](${safeUrl} "${safeTitle}")`;
}

/**
 * Splits off any trailing `---\n**Sources:**` or `### Sources` block so inline markers are
 * never injected inside the reference list itself.
 */
function splitTrailingSourcesSection(markdown: string): { body: string; tail: string } {
  const m = markdown.match(
    /\n+(?:---+\s*\n+)?(?:#{1,6}\s+|\*\*)?(?:web\s+sources?|sources?|references?|参考来源|參考來源|来源|來源|出典|출처)(?:\*\*)?\s*[:：]?(?:\*\*)?\s*(?:\n|\[)/i,
  );
  if (!m || typeof m.index !== "number" || m.index < 12) {
    return { body: markdown, tail: "" };
  }
  return {
    body: markdown.slice(0, m.index),
    tail: markdown.slice(m.index),
  };
}

interface TextRange {
  start: number;
  end: number;
}

/**
 * Collects character ranges that must NEVER be edited (fenced code blocks, inline code,
 * display math blocks, and existing Markdown links).
 */
function collectProtectedRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];

  // 1. Fenced code blocks (``` or ~~~)
  const fenceRe = /(^|\n)[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]{0,3}\2[ \t]*(?=\n|$)|$)/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRe.exec(text)) !== null) {
    ranges.push({ start: m.index, end: m.index + m[0].length });
  }

  // 2. Display math blocks ($$...$$)
  const mathBlockRe = /\$\$[\s\S]*?\$\$/g;
  while ((m = mathBlockRe.exec(text)) !== null) {
    ranges.push({ start: m.index, end: m.index + m[0].length });
  }

  // 3. Inline code spans (`...`)
  const inlineCodeRe = /`[^`\n]+`/g;
  while ((m = inlineCodeRe.exec(text)) !== null) {
    ranges.push({ start: m.index, end: m.index + m[0].length });
  }

  // 4. Existing Markdown links (`[label](url)`)
  const mdLinkRe = /\[[^\]\n]+\]\((?:https?:\/\/|zotero:\/\/)[^)\s]+(?:\s+"[^"]*")?\)/g;
  while ((m = mdLinkRe.exec(text)) !== null) {
    ranges.push({ start: m.index, end: m.index + m[0].length });
  }

  return ranges;
}

function isInsideRanges(pos: number, ranges: readonly TextRange[]): TextRange | null {
  for (const r of ranges) {
    if (pos > r.start && pos < r.end) return r;
  }
  return null;
}

function isInCodeOrMath(pos: number, ranges: readonly TextRange[]): boolean {
  for (const r of ranges) {
    if (pos >= r.start && pos <= r.end) return true;
  }
  return false;
}

/**
 * Finds the best insertion offset near `rawPos` (right after immediate sentence punctuation
 * or existing inline link, never splitting a word, markdown link, or code block).
 */
function snapInsertionOffset(text: string, rawPos: number, protectedRanges: readonly TextRange[]): number | null {
  let pos = Math.max(0, Math.min(text.length, rawPos));
  const inside = isInsideRanges(pos, protectedRanges);
  if (inside) {
    // If inside a Markdown link `[label](url)`, snap right after it; if inside code/math block, abort
    const slice = text.slice(inside.start, inside.end);
    if (/^\[/.test(slice)) {
      pos = inside.end;
    } else {
      return null;
    }
  }
  // If we landed right before a closing bold/italic or sentence period, step past it cleanly
  while (pos < text.length && /^[*_"'”’)\]]/.test(text[pos]!)) {
    // Never step into a new citation `[1]` or markdown link `[`
    if (text[pos] === "[") break;
    pos += 1;
  }
  if (pos < text.length && /^[.!?。！？;；]/.test(text[pos]!)) {
    pos += 1;
  }
  // Never insert after the trailing `|` of a GFM table row
  const lineStartIdx = text.lastIndexOf("\n", Math.max(0, pos - 1)) + 1;
  const lineEndIdxRaw = text.indexOf("\n", pos);
  const lineEndIdx = lineEndIdxRaw < 0 ? text.length : lineEndIdxRaw;
  const lineStr = text.slice(lineStartIdx, lineEndIdx);
  if (lineStr.trimStart().startsWith("|")) {
    const lastPipeInLine = lineStr.lastIndexOf("|");
    if (lastPipeInLine > 0) {
      const lastPipeAbs = lineStartIdx + lastPipeInLine;
      if (pos >= lastPipeAbs) {
        const beforePipe = lineStr.slice(0, lastPipeInLine).replace(/\s+$/, "");
        pos = lineStartIdx + beforePipe.length;
      }
    }
  }
  return pos;
}

interface CandidateSentence {
  start: number;
  end: number;
  text: string;
  lower: string;
  isHeading: boolean;
  isTableRow: boolean;
}

function splitProseSentences(body: string, codeMathRanges: readonly TextRange[]): CandidateSentence[] {
  const out: CandidateSentence[] = [];
  let lineStart = 0;
  const lines = body.split("\n");

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const lineEnd = lineStart + line.length;
    const trimmed = line.trim();

    if (
      trimmed.length >= 12 &&
      !isInCodeOrMath(lineStart + Math.floor(line.length / 2), codeMathRanges) &&
      !/^[-*_=]{3,}$/.test(trimmed) &&
      !/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(trimmed)
    ) {
      const isHeading = /^#{1,6}\s+/.test(trimmed);
      const isTableRow = trimmed.startsWith("|");
      // Split multi-sentence paragraphs while keeping headings/table rows cohesive
      if (isHeading || isTableRow) {
        let safeEnd = lineEnd;
        if (isTableRow) {
          // Never insert after the trailing `|` of a GFM table row — snap inside the last cell
          const lastPipe = line.lastIndexOf("|");
          if (lastPipe > 0) {
            const beforePipe = line.slice(0, lastPipe).replace(/\s+$/, "");
            safeEnd = lineStart + beforePipe.length;
          }
        }
        out.push({
          start: lineStart,
          end: safeEnd,
          text: line,
          lower: line.toLowerCase(),
          isHeading,
          isTableRow,
        });
      } else {
        // Sentence split on `. ` / `! ` / `? ` / `。` / `！` / `？` (avoiding `et al.` / `e.g.` / `Fig.`)
        const sentRe = /[^.!?。！？\n]+(?:(?:et\s+al|e\.g|i\.e|fig|eq|vs|dr|prof|no|pp?)\.[^.!?。！？\n]*)*[.!?。！？]?/gi;
        let sm: RegExpExecArray | null;
        while ((sm = sentRe.exec(line)) !== null) {
          const sText = sm[0];
          if (sText.trim().length < 10) continue;
          const sStart = lineStart + sm.index;
          // Trim trailing whitespace from insertion point
          const trimmedRightLen = sText.replace(/\s+$/, "").length;
          const sEnd = sStart + trimmedRightLen;
          if (sEnd <= sStart) continue;
          out.push({
            start: sStart,
            end: sEnd,
            text: sText.trim(),
            lower: sText.trim().toLowerCase(),
            isHeading: false,
            isTableRow: false,
          });
        }
      }
    }
    lineStart = lineEnd + 1;
  }

  return out;
}

function extractSourceMatchSignals(src: ProviderWebSource): {
  shortPhrases: string[];
  tokens: string[];
} {
  const title = (src.title || "").trim();
  const shortPhrases: string[] = [];

  // 1. Colon/dash prefix method name, e.g. "PACT-VLA: Speculative..." -> "pact-vla"
  const colonSplit = title.split(/[:—–|]/);
  const head = (colonSplit[0] ?? "").trim();
  if (head.length >= 4 && head.length <= 56) {
    const headLower = head.toLowerCase();
    if (!TITLE_STOPWORDS.has(headLower) && !/^https?:\/\//.test(headLower)) {
      shortPhrases.push(headLower);
    }
    // Also extract distinctive mixed-case/all-caps lead identifier from 2-word heads like "TEDi Policy" -> "tedi"
    const headWords = head.split(/\s+/).filter(Boolean);
    if (headWords.length === 2 && TITLE_STOPWORDS.has(headWords[1]!.toLowerCase())) {
      const lead = headWords[0]!;
      const leadLower = lead.toLowerCase();
      const isDistinctiveAcronym =
        lead.length >= 4 &&
        !TITLE_STOPWORDS.has(leadLower) &&
        (/[A-Z]{2,}/.test(lead) || /[a-z][A-Z]/.test(lead) || lead.includes("-"));
      if (isDistinctiveAcronym) {
        shortPhrases.push(leadLower);
      }
    }
  }

  // 2. Quoted subtitle or parenthesized acronym, e.g. `("Catch Me If You Can")` or `(RAVEL)`
  const quoteMatch = title.match(/["“]([^"”]{4,48})["”]/);
  if (quoteMatch?.[1]) {
    shortPhrases.push(quoteMatch[1].trim().toLowerCase());
  }
  const parenAcronym = title.match(/\(([A-Za-z][A-Za-z0-9-]{2,18})\)/);
  if (parenAcronym?.[1]) {
    shortPhrases.push(parenAcronym[1].trim().toLowerCase());
  }

  // 3. Distinctive title tokens
  const rawTokens = title
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !TITLE_STOPWORDS.has(w));
  const tokens = Array.from(new Set(rawTokens));

  return {
    shortPhrases: Array.from(new Set(shortPhrases)),
    tokens,
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function scoreSentenceForSource(
  sent: CandidateSentence,
  signals: { shortPhrases: string[]; tokens: string[] },
): number {
  let score = 0;

  for (const phrase of signals.shortPhrases) {
    // Word-boundary match for short acronyms/names so "ravel" doesn't match "travel"
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(phrase)}(?:$|[^a-z0-9])`, "i");
    if (re.test(sent.text)) {
      score += phrase.length >= 7 ? 14 : 11;
    }
  }

  if (signals.tokens.length > 0) {
    let matched = 0;
    for (const tok of signals.tokens) {
      if (sent.lower.includes(tok)) {
        matched += 1;
      }
    }
    const ratio = matched / signals.tokens.length;
    if (matched >= 3 && ratio >= 0.35) {
      score += 6 + matched * 1.5;
    } else if (matched >= 2 && signals.tokens.length <= 3 && ratio >= 0.65) {
      score += 6 + matched;
    }
  }

  // Prefer body sentences over pure headings when both match
  if (sent.isHeading && score > 0) {
    score -= 3;
  }

  return score;
}

/**
 * Injects compact inline `[↗](url "Title")` markers directly into the corresponding sentences
 * of an assistant Markdown response using:
 *  1) Exact provider native grounding spans (Gemini `groundingSupports`, OpenAI `url_citation`),
 *  2) Smart title/acronym sentence matching for remaining unlinked `webSources`.
 */
export function injectInlineWebSourceMarkers(
  markdown: string,
  webSources: readonly ProviderWebSource[],
  groundingSpans?: readonly ProviderWebGroundingSpan[],
): { markdown: string; injectedUrls: Set<string> } {
  const injectedUrls = new Set<string>();
  if (!markdown.trim() || (webSources.length === 0 && (!groundingSpans || groundingSpans.length === 0))) {
    return { markdown, injectedUrls };
  }

  const { body, tail } = splitTrailingSourcesSection(markdown);
  if (!body.trim()) {
    return { markdown, injectedUrls };
  }

  const protectedRanges = collectProtectedRanges(body);
  // Ranges strictly for code & display math (used when splitting prose sentences)
  const codeMathRanges = protectedRanges.filter((r) => {
    const ch = body[r.start];
    return ch === "`" || ch === "~" || ch === "$" || ch === "\n";
  });

  // Track already-linked canonical URLs in the body so we never duplicate an inline link the LLM wrote
  const alreadyLinkedInBody = new Set(
    extractHttpUrlsFromText(body).map((u) => canonicalizeWebSourceUrl(u)),
  );

  // Map: insertionOffset -> ProviderWebSource[]
  const insertionsByOffset = new Map<number, ProviderWebSource[]>();

  const registerInsertion = (offset: number, src: ProviderWebSource) => {
    const canon = canonicalizeWebSourceUrl(src.url);
    const list = insertionsByOffset.get(offset) ?? [];
    if (list.length >= MAX_MARKERS_PER_SENTENCE) return;
    if (list.some((existing) => canonicalizeWebSourceUrl(existing.url) === canon)) return;
    // Avoid duplicating if this exact canonical URL is already linked nearby (wide window handles
    // long 150–300 char URLs like `([research.samsung.com](https://...long_slug?utm_source=openai))`)
    const nearby = body.slice(Math.max(0, offset - 450), Math.min(body.length, offset + 120));
    if (
      extractHttpUrlsFromText(nearby).some((u) => canonicalizeWebSourceUrl(u) === canon)
    ) {
      return;
    }
    // Also check any protected Markdown link ending/starting right beside `offset`
    for (const r of protectedRanges) {
      if (r.start <= offset + 24 && r.end >= offset - 24) {
        const slice = body.slice(r.start, r.end);
        if (
          slice.startsWith("[") &&
          extractHttpUrlsFromText(slice).some((u) => canonicalizeWebSourceUrl(u) === canon)
        ) {
          return;
        }
      }
    }
    list.push(src);
    insertionsByOffset.set(offset, list);
    injectedUrls.add(canon);
  };

  // Pass 1: Exact native provider grounding spans (Gemini groundingSupports / OpenAI url_citation)
  if (groundingSpans && groundingSpans.length > 0) {
    for (const span of groundingSpans) {
      if (!span.sources || span.sources.length === 0) continue;
      let rawOffset: number | null = null;

      if (span.segmentText && span.segmentText.trim().length >= 6) {
        const needle = span.segmentText.trim();
        const exactIdx = body.indexOf(needle);
        if (exactIdx >= 0) {
          rawOffset = exactIdx + needle.length;
        } else {
          // Whitespace-flexible fallback
          const words = needle.split(/\s+/).filter(Boolean).slice(0, 12);
          if (words.length >= 3) {
            const flexRe = new RegExp(words.map(escapeRegExp).join("\\s+"), "i");
            const fm = flexRe.exec(body);
            if (fm) {
              rawOffset = fm.index + fm[0].length;
            }
          }
        }
      }

      if (rawOffset === null && typeof span.endIndex === "number" && span.endIndex > 0 && span.endIndex <= body.length) {
        rawOffset = span.endIndex;
      }

      if (rawOffset === null) continue;
      const snapped = snapInsertionOffset(body, rawOffset, protectedRanges);
      if (snapped === null) continue;

      for (const src of span.sources.slice(0, MAX_MARKERS_PER_SENTENCE)) {
        registerInsertion(snapped, src);
      }
    }
  }

  // Pass 2: Deterministic sentence/bullet matching for remaining unlinked webSources
  const remainingSources = webSources.filter((src) => {
    const canon = canonicalizeWebSourceUrl(src.url);
    return !alreadyLinkedInBody.has(canon) && !injectedUrls.has(canon);
  });

  if (remainingSources.length > 0) {
    const sentences = splitProseSentences(body, codeMathRanges);
    for (const src of remainingSources) {
      const signals = extractSourceMatchSignals(src);
      if (signals.shortPhrases.length === 0 && signals.tokens.length < 2) continue;

      let bestSent: CandidateSentence | null = null;
      let bestScore = 0;

      for (const sent of sentences) {
        const score = scoreSentenceForSource(sent, signals);
        if (score > bestScore) {
          bestScore = score;
          bestSent = sent;
        }
      }

      if (bestSent && bestScore >= 7) {
        let targetEnd = bestSent.end;
        // For Markdown table rows, place the link icon inside the first cell matching the source
        // (e.g. `| PACT-VLA [↗](url) | ... |`) instead of after the trailing pipe.
        if (bestSent.isTableRow) {
          const line = bestSent.text;
          let cellStart = 0;
          for (let pos = 0; pos <= line.length; pos += 1) {
            if (pos === line.length || line[pos] === "|") {
              if (pos > cellStart) {
                const cellSlice = line.slice(cellStart, pos);
                const cellTrim = cellSlice.trim();
                if (cellTrim) {
                  const cellMatches =
                    signals.shortPhrases.some((phrase) =>
                      new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(phrase)}(?:$|[^a-z0-9])`, "i").test(
                        cellTrim,
                      ),
                    ) ||
                    signals.tokens.filter((tok) => cellTrim.toLowerCase().includes(tok)).length >= 2;
                  if (cellMatches) {
                    const cellContentEnd = cellStart + cellSlice.replace(/\s+$/, "").length;
                    targetEnd = bestSent.start + cellContentEnd;
                    break;
                  }
                }
              }
              cellStart = pos + 1;
            }
          }
        }
        const snapped = snapInsertionOffset(body, targetEnd, protectedRanges);
        if (snapped !== null) {
          registerInsertion(snapped, src);
        }
      }
    }
  }

  if (insertionsByOffset.size === 0) {
    return { markdown, injectedUrls };
  }

  // Apply insertions from right to left so earlier offsets remain exact
  const sortedOffsets = Array.from(insertionsByOffset.keys()).sort((a, b) => b - a);
  let patchedBody = body;
  for (const offset of sortedOffsets) {
    const sourcesAtOffset = insertionsByOffset.get(offset)!;
    const tokens = sourcesAtOffset.map((s) => formatInlineWebSourceToken(s)).join("");
    const prefix = offset > 0 && !/\s$/.test(patchedBody.slice(0, offset)) ? " " : "";
    patchedBody = `${patchedBody.slice(0, offset)}${prefix}${tokens}${patchedBody.slice(offset)}`;
  }

  return {
    markdown: `${patchedBody}${tail}`,
    injectedUrls,
  };
}
