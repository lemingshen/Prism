/**
 * Pure TypeScript PDF annotation coordinate engine, Zotero color palette mapping,
 * and library-wide multi-facet annotation search & ranking (FR-5.1 & FR-5.2).
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import { matchQuoteToTextSpans, type TextLayerSpan } from "./pdfHighlightMatch";
import type { AnnotationSearchQuery, AnnotationSearchResult } from "./types";

export interface ZoteroColorEntry {
  name: string;
  hex: string;
  aliases: string[];
}

/**
 * Zotero 7–10 canonical built-in PDF annotation highlight palette.
 */
export const ZOTERO_ANNOTATION_COLORS: ZoteroColorEntry[] = [
  { name: "Yellow", hex: "#ffd400", aliases: ["yellow", "gold", "amber", "黄", "黄色"] },
  { name: "Red", hex: "#ff6666", aliases: ["red", "crimson", "coral", "rose", "红", "红色"] },
  { name: "Green", hex: "#5fb236", aliases: ["green", "emerald", "lime", "绿", "绿色"] },
  { name: "Blue", hex: "#2ea8e5", aliases: ["blue", "cyan", "sky", "azure", "蓝", "蓝色"] },
  { name: "Purple", hex: "#a28ae5", aliases: ["purple", "violet", "lavender", "indigo", "紫", "紫色"] },
  { name: "Magenta", hex: "#e56eee", aliases: ["magenta", "pink", "fuchsia", "粉", "品红"] },
  { name: "Orange", hex: "#f19837", aliases: ["orange", "tangerine", "橙", "橙色"] },
  { name: "Gray", hex: "#aaaaaa", aliases: ["gray", "grey", "silver", "slate", "灰", "灰色"] },
];

export function normalizeAnnotationColor(raw?: string): { hex: string; name: string } {
  const cleaned = (raw ?? "").trim().toLowerCase();
  if (!cleaned) {
    return { hex: "#ffd400", name: "Yellow" };
  }
  const byHex = ZOTERO_ANNOTATION_COLORS.find((c) => c.hex.toLowerCase() === cleaned);
  if (byHex) {
    return { hex: byHex.hex, name: byHex.name };
  }
  const byAlias = ZOTERO_ANNOTATION_COLORS.find(
    (c) => c.name.toLowerCase() === cleaned || c.aliases.includes(cleaned),
  );
  if (byAlias) {
    return { hex: byAlias.hex, name: byAlias.name };
  }
  if (/^#[0-9a-f]{6}$/i.test(cleaned)) {
    return { hex: cleaned.toLowerCase(), name: cleaned.toUpperCase() };
  }
  return { hex: "#ffd400", name: "Yellow" };
}

export function getAnnotationColorName(hex?: string): string {
  return normalizeAnnotationColor(hex).name;
}

export interface PdfTextItemLike {
  str: string;
  /** 6-element PDF affine transform `[a, b, c, d, tx, ty]` in PDF user space (origin bottom-left) */
  transform: ArrayLike<number>;
  width: number;
  height?: number;
  hasEOL?: boolean;
  /** PDF.js font identifier (e.g. `g_d0_f2`), useful for bold/caption/heading boundary detection */
  fontName?: string;
}

export type PdfRect = [number, number, number, number];

/**
 * Merges adjacent PDF user-space `[x1, y1, x2, y2]` rectangles on the same text line
 * into clean, continuous highlight boxes matching Zotero's native `annotationPosition.rects` format.
 * Uses strictly transitive vertical clustering so superscripts/subscripts and multi-column layouts
 * stay cleanly separated and properly ordered.
 */
export function mergePdfRects(
  rects: PdfRect[],
  lineTolerancePt = 4.5,
  gapTolerancePt = 12,
): PdfRect[] {
  const valid = rects.filter((r) => r[2] > r[0] + 0.5 && r[3] > r[1] + 0.5);
  if (valid.length <= 1) {
    return valid.map((r) => [
      Number(r[0].toFixed(2)),
      Number(r[1].toFixed(2)),
      Number(r[2].toFixed(2)),
      Number(r[3].toFixed(2)),
    ]);
  }

  // Strictly transitive sort top-to-bottom by vertical midpoint (`yCenter` descending), then left-to-right (`x1` ascending)
  const byVertical = [...valid].sort((a, b) => {
    const cyA = (a[1] + a[3]) * 0.5;
    const cyB = (b[1] + b[3]) * 0.5;
    return cyB !== cyA ? cyB - cyA : a[0] - b[0];
  });

  // Cluster into horizontal line buckets
  const lineBuckets: Array<{ centerY: number; rects: PdfRect[] }> = [];
  for (const r of byVertical) {
    const cy = (r[1] + r[3]) * 0.5;
    let placed = false;
    for (const bucket of lineBuckets) {
      if (Math.abs(cy - bucket.centerY) <= lineTolerancePt) {
        bucket.rects.push(r);
        placed = true;
        break;
      }
    }
    if (!placed) {
      lineBuckets.push({ centerY: cy, rects: [r] });
    }
  }

  // Within each line bucket, sort strictly left-to-right and merge horizontally adjacent boxes
  const merged: PdfRect[] = [];
  for (const bucket of lineBuckets) {
    bucket.rects.sort((a, b) => a[0] - b[0]);
    const lineMerged: PdfRect[] = [[...bucket.rects[0]!] as PdfRect];
    for (let i = 1; i < bucket.rects.length; i += 1) {
      const curr = bucket.rects[i]!;
      const prev = lineMerged[lineMerged.length - 1]!;
      if (curr[0] <= prev[2] + gapTolerancePt) {
        prev[0] = Math.min(prev[0], curr[0]);
        prev[1] = Math.min(prev[1], curr[1]);
        prev[2] = Math.max(prev[2], curr[2]);
        prev[3] = Math.max(prev[3], curr[3]);
      } else {
        lineMerged.push([...curr] as PdfRect);
      }
    }
    merged.push(...lineMerged);
  }

  return merged.map((r) => [
    Number(r[0].toFixed(2)),
    Number(r[1].toFixed(2)),
    Number(r[2].toFixed(2)),
    Number(r[3].toFixed(2)),
  ]);
}

/**
 * Formats Zotero's canonical `annotationSortIndex` (`"PPPPP|OOOOOO|TTTTT"`) so AI-created
 * annotations sort in exact reading order inside Zotero's native annotation sidebar.
 */
export function buildZoteroSortIndex(
  pageIndex: number,
  charOffset: number,
  topOffsetPt: number,
): string {
  const p = String(Math.max(0, Math.round(pageIndex))).padStart(5, "0");
  const o = String(Math.max(0, Math.round(charOffset))).padStart(6, "0");
  const t = String(Math.max(0, Math.round(topOffsetPt))).padStart(5, "0");
  return `${p}|${o}|${t}`;
}

function getValidTransform(t: ArrayLike<number> | undefined | null): [number, number, number, number, number, number] | null {
  if (!t || typeof t.length !== "number" || t.length < 6) {
    return null;
  }
  const vals: [number, number, number, number, number, number] = [
    Number(t[0] ?? 0),
    Number(t[1] ?? 0),
    Number(t[2] ?? 0),
    Number(t[3] ?? 0),
    Number(t[4] ?? 0),
    Number(t[5] ?? 0),
  ];
  return vals.every(Number.isFinite) ? vals : null;
}

/**
 * Reconstructs clean, paragraph-structured page text from PDF.js `getTextContent().items`.
 * - Eliminates bogus spaces inside kerning-split words (e.g. `F`+`edConv`, `U`+`nlike`) using
 *   horizontal advance geometry (`xGap < fontH * 0.16`)
 * - Rejoins hyphenated line wraps (`decom-\npression` -> `decompression`)
 * - Preserves visual paragraph breaks (`\n\n`) from vertical spacing, font-size/heading transitions,
 *   column boundaries, and academic first-line indentation (e.g. ACM/IEEE two-column papers).
 */
export function reconstructPageTextFromPdfItems(textItems: PdfTextItemLike[]): string {
  interface PlacedItem {
    str: string;
    x: number;
    y: number;
    width: number;
    fontH: number;
    hasEOL: boolean;
  }

  const placed: PlacedItem[] = [];
  for (let i = 0; i < textItems.length; i += 1) {
    const it = textItems[i];
    if (!it) continue;
    const str = typeof it.str === "string" ? it.str : "";
    const t = getValidTransform(it.transform);
    if (!t) {
      if (str.trim()) {
        placed.push({
          str,
          x: 0,
          y: 0,
          width: 0,
          fontH: 10,
          hasEOL: Boolean(it.hasEOL),
        });
      }
      continue;
    }
    const fontH = Math.max(5, Number(it.height) || Math.hypot(t[2], t[3]) || Math.hypot(t[0], t[1]) || 10);
    const width = Math.max(0, Number(it.width) || 0);
    // Keep empty items that carry `hasEOL` so explicit line breaks aren't lost
    if (str.length === 0 && !it.hasEOL) continue;
    placed.push({
      str,
      x: t[4],
      y: t[5],
      width,
      fontH,
      hasEOL: Boolean(it.hasEOL),
    });
  }

  if (placed.length === 0) return "";

  interface ReconstructedLine {
    text: string;
    x: number;
    rightX: number;
    y: number;
    fontH: number;
  }

  const lines: ReconstructedLine[] = [];
  let curParts: PlacedItem[] = [];

  const flushLine = () => {
    const nonEmpty = curParts.filter((p) => p.str.length > 0);
    curParts = [];
    if (nonEmpty.length === 0) return;

    let lineText = "";
    let minX = nonEmpty[0]!.x;
    let maxRight = nonEmpty[0]!.x + nonEmpty[0]!.width;
    let weightedFontH = 0;
    let totalChars = 0;
    let prev: PlacedItem | null = null;

    for (const part of nonEmpty) {
      if (prev) {
        const prevEndsWs = /\s$/.test(lineText);
        const currStartsWs = /^\s/.test(part.str);
        if (!prevEndsWs && !currStartsWs) {
          const refFontH = Math.max(prev.fontH, part.fontH, 6);
          const xGap = part.x - (prev.x + prev.width);
          // Only insert a space when the geometric advance gap exceeds tight kerning tolerance
          const isSameWordKerning =
            prev.width > 0 && xGap >= -refFontH * 0.5 && xGap < refFontH * 0.16;
          if (!isSameWordKerning) {
            lineText += " ";
          }
        }
      }
      lineText += part.str;
      if (part.str.trim().length > 0) {
        minX = Math.min(minX, part.x);
        maxRight = Math.max(maxRight, part.x + part.width);
        const chars = part.str.trim().length;
        weightedFontH += part.fontH * chars;
        totalChars += chars;
      }
      prev = part;
    }

    const cleaned = lineText.replace(/[ \t]+/g, " ").trim();
    if (!cleaned) return;
    const avgFontH = totalChars > 0 ? weightedFontH / totalChars : nonEmpty[0]!.fontH;
    lines.push({
      text: cleaned,
      x: minX,
      rightX: maxRight,
      y: nonEmpty[0]!.y,
      fontH: avgFontH,
    });
  };

  for (let i = 0; i < placed.length; i += 1) {
    const curr = placed[i]!;
    if (curParts.length > 0) {
      const prev = curParts[curParts.length - 1]!;
      const refFontH = Math.max(prev.fontH, curr.fontH, 6);
      const yDelta = Math.abs(curr.y - prev.y);
      const movedBackLeft = curr.x < prev.x - Math.max(36, refFontH * 3.5);
      if (yDelta > refFontH * 0.45 || movedBackLeft) {
        flushLine();
      }
    }
    if (curr.str.length > 0) {
      curParts.push(curr);
    }
    if (curr.hasEOL) {
      flushLine();
    }
  }
  flushLine();

  if (lines.length === 0) return "";
  if (lines.length === 1) return lines[0]!.text;

  // Estimate normal body line spacing (median positive downward dy between consecutive lines)
  const positiveDeltas: number[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const dy = lines[i - 1]!.y - lines[i]!.y;
    const refH = Math.max(lines[i - 1]!.fontH, lines[i]!.fontH, 6);
    if (dy > refH * 0.6 && dy < refH * 2.4) {
      positiveDeltas.push(dy);
    }
  }
  positiveDeltas.sort((a, b) => a - b);
  const medianLeading =
    positiveDeltas.length > 0
      ? positiveDeltas[Math.floor(positiveDeltas.length / 2)]!
      : Math.max(10, lines[0]!.fontH * 1.2);

  // Estimate column left margins so we can recognize indented first lines of paragraphs (ACM/IEEE style)
  // Group line left-x coordinates within 4pt bins to find frequent margin anchors.
  const marginCounts = new Map<number, number>();
  for (const ln of lines) {
    const bin = Math.round(ln.x / 4) * 4;
    marginCounts.set(bin, (marginCounts.get(bin) ?? 0) + 1);
  }
  const columnMargins = Array.from(marginCounts.entries())
    .filter(([, count]) => count >= 3)
    .map(([bin]) => bin);

  const nearestColumnMargin = (x: number): number | null => {
    let best: number | null = null;
    let bestDist = Infinity;
    for (const m of columnMargins) {
      const d = x - m;
      if (d >= -4 && d <= 28 && Math.abs(d) < bestDist) {
        bestDist = Math.abs(d);
        best = m;
      }
    }
    return best;
  };

  const paragraphs: string[] = [];
  let curPara = lines[0]!.text;

  for (let i = 1; i < lines.length; i += 1) {
    const prev = lines[i - 1]!;
    const curr = lines[i]!;
    const dy = prev.y - curr.y;
    const refH = Math.max(prev.fontH, curr.fontH, 6);
    const isColumnJump = dy < -refH * 2;
    const isLargeVerticalGap = dy > Math.max(medianLeading * 1.38, refH * 1.75);
    const isFontSizeChange = Math.abs(curr.fontH - prev.fontH) > 1.25;
    const isBulletStart = /^(?:[•●▪◦‣–—-]|\(\d+\)|\d+[.)])\s+/.test(curr.text);
    const prevEndsSentence = /[.!?:]["'”’)\]]*$/.test(prev.text);

    // Detect indented paragraph start (e.g. ACM/IEEE ~9–18pt first-line indent)
    const currMargin = nearestColumnMargin(curr.x);
    const prevMargin = nearestColumnMargin(prev.x);
    const isFirstLineIndent =
      currMargin !== null &&
      curr.x - currMargin >= Math.max(6, refH * 0.65) &&
      curr.x - currMargin <= Math.max(26, refH * 2.8) &&
      (prevMargin === null || Math.abs(prev.x - prevMargin) <= 5 || prevEndsSentence);

    let startNewParagraph = false;
    if (isColumnJump) {
      // If a sentence wraps seamlessly across columns (no terminal punctuation and continues lowercase), keep one paragraph
      const continuesSentence = !prevEndsSentence && /^[a-z([]/.test(curr.text);
      startNewParagraph = !continuesSentence;
    } else if (isLargeVerticalGap || isFontSizeChange || isBulletStart || isFirstLineIndent) {
      startNewParagraph = true;
    }

    if (startNewParagraph) {
      paragraphs.push(curPara.trim());
      curPara = curr.text;
    } else if (/[a-zA-Z][\u2010-\u2015-]$/.test(curPara) && /^[a-z]/.test(curr.text)) {
      // Rejoin hyphenated line wrap cleanly (`decom-` + `pression` -> `decompression`)
      curPara = `${curPara.replace(/[\u2010-\u2015-]$/, "")}${curr.text}`;
    } else {
      curPara = `${curPara} ${curr.text}`;
    }
  }

  if (curPara.trim()) {
    paragraphs.push(curPara.trim());
  }

  return paragraphs
    .join("\n\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Maps a cited quote string onto PDF.js `getTextContent().items` and produces exact
 * Zotero native PDF-user-space `rects` + `sortIndex` ready for `Zotero.Item("annotation")` (`FR-5.1`).
 */
export function computePdfRectsFromTextItems(
  quoteText: string,
  textItems: PdfTextItemLike[],
  pageIndex: number,
  pageHeightPt = 792,
  viewBox?: [number, number, number, number],
): { rects: PdfRect[]; sortIndex: string; confidence: number; matchedText: string } | null {
  if (!quoteText.trim() || textItems.length === 0) {
    return null;
  }

  // Keep only non-empty text runs while preserving original indices, and infer geometric
  // kerning joins (when PDF.js splits a single word like `F`+`edConv` across adjacent items).
  const nonEmptyEntries: Array<{ index: number; item: PdfTextItemLike }> = [];
  for (let i = 0; i < textItems.length; i += 1) {
    const it = textItems[i];
    if (it && typeof it.str === "string" && it.str.length > 0) {
      nonEmptyEntries.push({ index: i, item: it });
    }
  }
  if (nonEmptyEntries.length === 0) {
    return null;
  }

  const spans: TextLayerSpan[] = nonEmptyEntries.map((entry, idx) => {
    const curr = entry.item;
    const next = nonEmptyEntries[idx + 1]?.item;
    let joinNext = false;

    if (
      next &&
      !curr.hasEOL &&
      curr.str.trim().length > 0 &&
      next.str.trim().length > 0 &&
      !/\s$/.test(curr.str) &&
      !/^\s/.test(next.str)
    ) {
      const tCurr = getValidTransform(curr.transform);
      const tNext = getValidTransform(next.transform);
      if (tCurr && tNext) {
        const fontH = Math.max(6, Number(curr.height) || Math.hypot(tCurr[2], tCurr[3]) || 10);
        const currW = Number(curr.width) || 0;
        if (Math.abs(tNext[5] - tCurr[5]) <= Math.max(2.5, fontH * 0.25) && currW > 0) {
          const xGap = tNext[4] - (tCurr[4] + currW);
          if (xGap >= -fontH * 0.5 && xGap < fontH * 0.16) {
            joinNext = true;
          }
        }
      }
    }

    return {
      index: entry.index,
      text: curr.str,
      joinNext,
    };
  });

  const match = matchQuoteToTextSpans(quoteText, spans);
  if (!match || match.matchedSpanIndices.length === 0) {
    return null;
  }

  const rawRects: PdfRect[] = [];
  let charOffsetBeforeFirst = 0;
  const firstIdx = match.matchedSpanIndices[0]!;
  const lastIdx = match.matchedSpanIndices[match.matchedSpanIndices.length - 1]!;
  for (let i = 0; i < firstIdx; i += 1) {
    charOffsetBeforeFirst += (textItems[i]?.str ?? "").length;
  }

  for (const idx of match.matchedSpanIndices) {
    const item = textItems[idx];
    if (!item || !item.str.trim()) continue;
    const t = getValidTransform(item.transform);
    if (!t) continue;

    const [a, b, c, d, tx, ty] = t;
    const scaleX = Math.hypot(a, b);
    const scaleY = Math.hypot(c, d);
    const fontH = Math.max(6, Number(item.height) || scaleY || scaleX || 11);
    const width = Math.max(2, Number(item.width) || item.str.length * fontH * 0.48);

    // Sub-span proportional start/end trimming so highlights snap cleanly to the start and end of the quote
    let startFrac = 0;
    let endFrac = 1;
    const strLen = item.str.length;
    if (strLen > 0) {
      if (idx === firstIdx && typeof match.firstSpanCharStart === "number" && match.firstSpanCharStart > 0) {
        startFrac = Math.min(0.95, match.firstSpanCharStart / strLen);
      }
      if (idx === lastIdx && typeof match.lastSpanCharEnd === "number" && match.lastSpanCharEnd < strLen) {
        let adjEnd = match.lastSpanCharEnd;
        while (adjEnd < strLen && /[.,;:!?)}\]"'”’%]/.test(item.str[adjEnd]!)) {
          adjEnd += 1;
        }
        if (adjEnd < strLen) {
          endFrac = Math.max(startFrac + 0.04, adjEnd / strLen);
        }
      }
      // Fallback exact substring interpolation for single-span matches when edge offsets weren't set
      if (
        match.matchedSpanIndices.length === 1 &&
        startFrac === 0 &&
        endFrac === 1
      ) {
        const lowerRun = item.str.toLowerCase();
        const lowerQuote = quoteText.trim().toLowerCase();
        const subPos = lowerRun.indexOf(lowerQuote);
        if (subPos !== -1) {
          startFrac = subPos / strLen;
          endFrac = (subPos + lowerQuote.length) / strLen;
        }
      }
    }

    const s0 = startFrac * width;
    const s1 = Math.max(s0 + 1, endFrac * width);
    const descent = -fontH * 0.22;
    const ascent = fontH * 0.94;

    if (Math.abs(b) > Math.abs(a) * 0.25) {
      // Rotated text run (e.g. 90°/270° rotated PDF pages): project the 4 text-box corners into PDF user space
      const ux = scaleX > 0 ? a / scaleX : 1;
      const uy = scaleX > 0 ? b / scaleX : 0;
      const vx = scaleY > 0 ? c / scaleY : -uy;
      const vy = scaleY > 0 ? d / scaleY : ux;
      const corners: Array<[number, number]> = [
        [tx + s0 * ux + descent * vx, ty + s0 * uy + descent * vy],
        [tx + s1 * ux + descent * vx, ty + s1 * uy + descent * vy],
        [tx + s0 * ux + ascent * vx, ty + s0 * uy + ascent * vy],
        [tx + s1 * ux + ascent * vx, ty + s1 * uy + ascent * vy],
      ];
      const xs = corners.map((pt) => pt[0]);
      const ys = corners.map((pt) => pt[1]);
      rawRects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    } else {
      const dir = a < 0 ? -1 : 1;
      const rx1 = tx + dir * s0;
      const rx2 = tx + dir * s1;
      const x1 = Math.min(rx1, rx2);
      const x2 = Math.max(rx1, rx2);
      const y1 = ty + descent;
      const y2 = ty + ascent;
      rawRects.push([x1, y1, x2, y2]);
    }
  }

  const merged = mergePdfRects(rawRects);
  if (merged.length === 0) {
    return null;
  }

  const pageTopY = viewBox ? Math.max(viewBox[1], viewBox[3]) : pageHeightPt;
  const topOffsetPt = Math.max(0, pageTopY - merged[0]![3]);
  const sortIndex = buildZoteroSortIndex(pageIndex, charOffsetBeforeFirst, topOffsetPt);

  return {
    rects: merged,
    sortIndex,
    confidence: match.confidence,
    matchedText: match.matchedText,
  };
}

function parseDateFloorMs(raw?: string): number | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  const ms = Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s);
  return Number.isFinite(ms) ? ms : null;
}

function parseDateCeilMs(raw?: string): number | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  const ms = Date.parse(s.length === 10 ? `${s}T23:59:59.999Z` : s);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Multi-facet library-wide annotation filter & relevance ranker (`FR-5.2`):
 * filters by highlighted text, comment body, tag, highlight color, annotation type,
 * parent paper author, parent collection, itemKey, and ISO date range.
 */
export function filterAndRankAnnotations(
  records: AnnotationSearchResult[],
  query: AnnotationSearchQuery,
): AnnotationSearchResult[] {
  const textTerms = (query.text ?? "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const commentQuery = (query.comment ?? "").trim().toLowerCase();
  const tagQuery = (query.tag ?? "").trim().toLowerCase().replace(/^#/, "");
  const colorFilterHex = query.color?.trim()
    ? normalizeAnnotationColor(query.color).hex.toLowerCase()
    : null;
  const typeFilter =
    query.annotationType && query.annotationType !== "all" ? query.annotationType : null;
  const authorQuery = (query.author ?? "").trim().toLowerCase();
  const collectionFilter = (query.collectionKey ?? "").trim();
  const collectionFilterSet =
    query.collectionKeys && query.collectionKeys.length > 0
      ? new Set(query.collectionKeys.map((k) => k.trim()).filter(Boolean))
      : collectionFilter
        ? new Set([collectionFilter])
        : null;
  const itemFilter = (query.itemKey ?? "").trim();
  const attachmentFilter = (query.attachmentKey ?? "").trim();
  const dateFromMs = parseDateFloorMs(query.dateFrom);
  const dateToMs = parseDateCeilMs(query.dateTo);
  const limit = Math.min(500, Math.max(1, query.limit ?? 50));

  const scored: Array<{ rec: AnnotationSearchResult; score: number }> = [];

  for (const rec of records) {
    if (itemFilter || attachmentFilter) {
      const matchesPaper =
        (itemFilter && (rec.itemKey === itemFilter || rec.attachmentKey === itemFilter)) ||
        (attachmentFilter &&
          (rec.attachmentKey === attachmentFilter || rec.itemKey === attachmentFilter));
      if (!matchesPaper) continue;
    }
    if (typeFilter && rec.annotationType !== typeFilter) continue;
    if (collectionFilterSet && !rec.collectionKeys.some((ck) => collectionFilterSet.has(ck))) {
      continue;
    }

    if (colorFilterHex) {
      const recHex = normalizeAnnotationColor(rec.color).hex.toLowerCase();
      if (recHex !== colorFilterHex) continue;
    }

    if (tagQuery) {
      const hasTag = rec.tags.some((t) => t.toLowerCase().includes(tagQuery));
      if (!hasTag) continue;
    }

    if (authorQuery) {
      if (!rec.authorsSummary.toLowerCase().includes(authorQuery)) continue;
    }

    if (commentQuery) {
      if (!rec.comment.toLowerCase().includes(commentQuery)) continue;
    }

    if (dateFromMs !== null || dateToMs !== null) {
      const recMs = Date.parse(rec.dateModified);
      if (!Number.isFinite(recMs)) continue;
      if (dateFromMs !== null && recMs < dateFromMs) continue;
      if (dateToMs !== null && recMs > dateToMs) continue;
    }

    let score = 1;
    if (textTerms.length > 0) {
      const textLower = rec.text.toLowerCase();
      const commentLower = rec.comment.toLowerCase();
      const titleLower = rec.paperTitle.toLowerCase();
      const tagsLower = rec.tags.join(" ").toLowerCase();
      const metaLower = `${rec.colorName} p.${rec.pageNumber} p. ${rec.pageNumber} page ${rec.pageNumber}`.toLowerCase();
      let allMatched = true;
      for (const term of textTerms) {
        if (textLower.includes(term)) {
          score += 4;
        } else if (commentLower.includes(term)) {
          score += 3;
        } else if (tagsLower.includes(term)) {
          score += 2;
        } else if (titleLower.includes(term)) {
          score += 1.5;
        } else if (metaLower.includes(term)) {
          score += 1;
        } else {
          allMatched = false;
          break;
        }
      }
      if (!allMatched) continue;
    }

    scored.push({ rec, score });
  }

  const singlePaperBrowse = textTerms.length === 0 && Boolean(itemFilter || attachmentFilter);
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (singlePaperBrowse) {
      if (a.rec.pageIndex !== b.rec.pageIndex) {
        return a.rec.pageIndex - b.rec.pageIndex;
      }
      if (a.rec.sortIndex && b.rec.sortIndex && a.rec.sortIndex !== b.rec.sortIndex) {
        return a.rec.sortIndex.localeCompare(b.rec.sortIndex);
      }
    }
    return (Date.parse(b.rec.dateModified) || 0) - (Date.parse(a.rec.dateModified) || 0);
  });

  return scored.slice(0, limit).map((entry) => entry.rec);
}
