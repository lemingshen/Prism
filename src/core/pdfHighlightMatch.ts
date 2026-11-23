/**
 * Pure TypeScript sentence-level quote-to-PDF.js text-layer span matcher & rect merger (FR-4.3).
 * Maps cited `quoteSnippet` strings against PDF.js `.textLayer` spans (handling hyphenated line
 * wraps, ligatures, punctuation differences, and partial ellipses) to highlight exact sentences.
 */

export interface TextLayerSpan {
  index: number;
  text: string;
}

export interface QuoteSpanMatch {
  matchedSpanIndices: number[];
  confidence: number;
  matchedText: string;
}

export interface RectBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function normalizeChar(ch: string): string {
  const lower = ch.toLowerCase();
  if (lower === "ﬁ") return "fi";
  if (lower === "ﬂ") return "fl";
  if (lower === "ﬀ") return "ff";
  if (lower === "ﬃ") return "ffi";
  if (lower === "ﬄ") return "ffl";
  if (/[a-z0-9\u4e00-\u9fff]/.test(lower)) return lower;
  return " ";
}

function normalizeSnippet(text: string): string {
  let out = "";
  let prevSpace = true;
  // Rejoin hyphenated line wraps (`learn-\ning` -> `learning`)
  const dehyphenated = text.replace(/([a-zA-Z])[\u2010-\u2015-]\s*\n+\s*([a-zA-Z])/g, "$1$2");
  for (const ch of dehyphenated) {
    const mapped = normalizeChar(ch);
    if (mapped === " ") {
      if (!prevSpace) {
        out += " ";
        prevSpace = true;
      }
    } else {
      out += mapped;
      prevSpace = false;
    }
  }
  return out.trim();
}

/**
 * Builds a single normalized text string across all PDF.js text spans while tracking
 * which span index produced each normalized character.
 */
function buildNormalizedSpanMap(
  spans: TextLayerSpan[],
  keepHyphenBoundarySpace = false,
): {
  normalized: string;
  charToSpan: number[];
} {
  let normalized = "";
  const charToSpan: number[] = [];
  let prevSpace = true;

  for (let sIdx = 0; sIdx < spans.length; sIdx += 1) {
    const span = spans[sIdx]!;
    let raw = span.text;
    const endsWithHyphen = /[a-zA-Z][\u2010-\u2015-]\s*$/.test(raw);
    if (endsWithHyphen) {
      raw = raw.replace(/[\u2010-\u2015-]\s*$/, "");
    }

    for (const ch of raw) {
      const mapped = normalizeChar(ch);
      if (mapped === " ") {
        if (!prevSpace) {
          normalized += " ";
          charToSpan.push(span.index);
          prevSpace = true;
        }
      } else {
        for (const c of mapped) {
          normalized += c;
          charToSpan.push(span.index);
        }
        prevSpace = false;
      }
    }

    // Add word boundary space between spans unless joining a line-wrap hyphenated word
    if ((!endsWithHyphen || keepHyphenBoundarySpace) && !prevSpace) {
      normalized += " ";
      charToSpan.push(span.index);
      prevSpace = true;
    }
  }

  return { normalized: normalized.trimEnd(), charToSpan };
}

function collectUniqueSpanIndices(
  charToSpan: number[],
  startChar: number,
  endChar: number,
): number[] {
  const seen = new Set<number>();
  const out: number[] = [];
  const safeStart = Math.max(0, startChar);
  const safeEnd = Math.min(charToSpan.length, endChar);
  for (let i = safeStart; i < safeEnd; i += 1) {
    const idx = charToSpan[i]!;
    if (!seen.has(idx)) {
      seen.add(idx);
      out.push(idx);
    }
  }
  return out;
}

interface WordEntry {
  word: string;
  startChar: number;
  endChar: number;
}

function tokenizeWithPositions(normalized: string): WordEntry[] {
  const words: WordEntry[] = [];
  const regex = /[a-z0-9\u4e00-\u9fff]+/g;
  for (const m of normalized.matchAll(regex)) {
    const startChar = m.index ?? 0;
    words.push({
      word: m[0],
      startChar,
      endChar: startChar + m[0].length,
    });
  }
  return words;
}

/**
 * Maps a cited `quoteSnippet` to the exact PDF.js text-layer span indices on the target page
 * for sentence-level bounding-box highlighting (`FR-4.3`).
 */
export function matchQuoteToTextSpans(
  quoteSnippet: string,
  spans: TextLayerSpan[],
): QuoteSpanMatch | null {
  if (!quoteSnippet || spans.length === 0) {
    return null;
  }

  const normQuote = normalizeSnippet(quoteSnippet);
  if (normQuote.length < 6) {
    return null;
  }

  const { normalized, charToSpan } = buildNormalizedSpanMap(spans);
  if (!normalized) {
    return null;
  }

  // Pass 1: Exact normalized substring match (handles both `learn-\ning` -> `learning` and compound `self-\nattention` -> `self-attention`)
  const exactIdx = normalized.indexOf(normQuote);
  if (exactIdx !== -1) {
    const indices = collectUniqueSpanIndices(charToSpan, exactIdx, exactIdx + normQuote.length);
    if (indices.length > 0) {
      return {
        matchedSpanIndices: indices,
        confidence: 1,
        matchedText: normalized.slice(exactIdx, exactIdx + normQuote.length),
      };
    }
  }

  const compoundMap = buildNormalizedSpanMap(spans, true);
  const compoundIdx = compoundMap.normalized.indexOf(normQuote);
  if (compoundIdx !== -1) {
    const indices = collectUniqueSpanIndices(
      compoundMap.charToSpan,
      compoundIdx,
      compoundIdx + normQuote.length,
    );
    if (indices.length > 0) {
      return {
        matchedSpanIndices: indices,
        confidence: 1,
        matchedText: compoundMap.normalized.slice(compoundIdx, compoundIdx + normQuote.length),
      };
    }
  }

  // Pass 2: Match significant sub-segments split on ellipses (`...` or `…`)
  const quoteSegments = quoteSnippet
    .split(/(?:\.{3}|…)/)
    .map((seg) => normalizeSnippet(seg))
    .filter((seg) => seg.length >= 14);
  if (quoteSegments.length > 1) {
    const union = new Set<number>();
    for (const seg of quoteSegments) {
      const idx = normalized.indexOf(seg);
      if (idx !== -1) {
        for (const s of collectUniqueSpanIndices(charToSpan, idx, idx + seg.length)) {
          union.add(s);
        }
      }
    }
    if (union.size > 0) {
      const sorted = Array.from(union).sort((a, b) => a - b);
      return {
        matchedSpanIndices: sorted,
        confidence: 0.9,
        matchedText: quoteSegments.join(" … "),
      };
    }
  }

  // Pass 3: Sliding-window word-overlap matcher (resilient to minor OCR/PDF.js math/symbol gaps)
  const quoteWords = tokenizeWithPositions(normQuote).map((w) => w.word);
  const pageWords = tokenizeWithPositions(normalized);
  if (quoteWords.length < 3 || pageWords.length === 0) {
    return null;
  }

  const quoteSet = new Set(quoteWords.filter((w) => w.length >= 2));
  if (quoteSet.size === 0) return null;

  const winLen = Math.min(pageWords.length, Math.max(quoteWords.length, Math.ceil(quoteWords.length * 1.25)));
  let bestStart = -1;
  let bestEnd = -1;
  let bestScore = 0;

  for (let i = 0; i <= pageWords.length - Math.min(3, winLen); i += 1) {
    // Quick skip if starting word isn't in quote
    if (!quoteSet.has(pageWords[i]!.word)) continue;

    const endBound = Math.min(pageWords.length, i + winLen);
    const matched = new Set<string>();
    let lastMatchPos = i;
    let hits = 0;
    for (let j = i; j < endBound; j += 1) {
      const w = pageWords[j]!.word;
      if (quoteSet.has(w)) {
        matched.add(w);
        hits += 1;
        lastMatchPos = j;
      }
    }

    const recall = matched.size / quoteSet.size;
    const spanLen = Math.max(1, lastMatchPos - i + 1);
    const density = hits / spanLen;
    const score = recall * 0.72 + Math.min(1, density) * 0.28;

    if (score > bestScore && (recall >= 0.52 || matched.size >= 4)) {
      bestScore = score;
      bestStart = i;
      bestEnd = lastMatchPos;
    }
  }

  if (bestStart === -1 || bestEnd < bestStart) {
    return null;
  }

  const charStart = pageWords[bestStart]!.startChar;
  const charEnd = pageWords[bestEnd]!.endChar;
  const indices = collectUniqueSpanIndices(charToSpan, charStart, charEnd);
  if (indices.length === 0) {
    return null;
  }

  return {
    matchedSpanIndices: indices,
    confidence: Math.min(0.95, Number(bestScore.toFixed(2))),
    matchedText: normalized.slice(charStart, charEnd),
  };
}

/**
 * Merges adjacent same-line PDF.js text-span rectangles into clean, continuous sentence highlight bars.
 */
export function mergeLineRects(rects: RectBox[], lineTolerancePx = 6, gapTolerancePx = 14): RectBox[] {
  const valid = rects.filter((r) => r.width > 0.5 && r.height > 0.5);
  if (valid.length <= 1) return valid;

  const sorted = [...valid].sort((a, b) =>
    Math.abs(a.top - b.top) <= lineTolerancePx ? a.left - b.left : a.top - b.top,
  );

  const merged: RectBox[] = [{ ...sorted[0]! }];
  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i]!;
    const prev = merged[merged.length - 1]!;
    const sameLine = Math.abs(curr.top - prev.top) <= lineTolerancePx;
    const closeHorizontally = curr.left <= prev.left + prev.width + gapTolerancePx;

    if (sameLine && closeHorizontally) {
      const nextRight = Math.max(prev.left + prev.width, curr.left + curr.width);
      const nextBottom = Math.max(prev.top + prev.height, curr.top + curr.height);
      prev.left = Math.min(prev.left, curr.left);
      prev.top = Math.min(prev.top, curr.top);
      prev.width = nextRight - prev.left;
      prev.height = nextBottom - prev.top;
    } else {
      merged.push({ ...curr });
    }
  }

  return merged;
}
