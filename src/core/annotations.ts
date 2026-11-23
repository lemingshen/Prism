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
  transform: number[];
  width: number;
  height?: number;
}

export type PdfRect = [number, number, number, number];

/**
 * Merges adjacent PDF user-space `[x1, y1, x2, y2]` rectangles on the same text line
 * into clean, continuous highlight boxes matching Zotero's native `annotationPosition.rects` format.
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

  // PDF coordinates have larger `y` near the TOP of the page, so sort top-to-bottom (`y2` descending), then left-to-right (`x1` ascending)
  const sorted = [...valid].sort((a, b) =>
    Math.abs(a[1] - b[1]) <= lineTolerancePt ? a[0] - b[0] : b[1] - a[1],
  );

  const merged: PdfRect[] = [[...sorted[0]!] as PdfRect];
  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i]!;
    const prev = merged[merged.length - 1]!;
    const sameLine = Math.abs(curr[1] - prev[1]) <= lineTolerancePt;
    const closeX = curr[0] <= prev[2] + gapTolerancePt;

    if (sameLine && closeX) {
      prev[0] = Math.min(prev[0], curr[0]);
      prev[1] = Math.min(prev[1], curr[1]);
      prev[2] = Math.max(prev[2], curr[2]);
      prev[3] = Math.max(prev[3], curr[3]);
    } else {
      merged.push([...curr] as PdfRect);
    }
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

/**
 * Maps a cited quote string onto PDF.js `getTextContent().items` and produces exact
 * Zotero native PDF-user-space `rects` + `sortIndex` ready for `Zotero.Item("annotation")` (`FR-5.1`).
 */
export function computePdfRectsFromTextItems(
  quoteText: string,
  textItems: PdfTextItemLike[],
  pageIndex: number,
  pageHeightPt = 792,
): { rects: PdfRect[]; sortIndex: string; confidence: number; matchedText: string } | null {
  if (!quoteText.trim() || textItems.length === 0) {
    return null;
  }

  const spans: TextLayerSpan[] = textItems.map((it, index) => ({
    index,
    text: it.str ?? "",
  }));

  const match = matchQuoteToTextSpans(quoteText, spans);
  if (!match || match.matchedSpanIndices.length === 0) {
    return null;
  }

  const rawRects: PdfRect[] = [];
  let charOffsetBeforeFirst = 0;
  const firstIdx = match.matchedSpanIndices[0]!;
  for (let i = 0; i < firstIdx; i += 1) {
    charOffsetBeforeFirst += (textItems[i]?.str ?? "").length;
  }

  for (const idx of match.matchedSpanIndices) {
    const item = textItems[idx];
    if (!item || !item.str.trim()) continue;
    const t = item.transform;
    if (!Array.isArray(t) || t.length < 6) continue;

    const tx = Number(t[4] ?? 0);
    const ty = Number(t[5] ?? 0);
    const fontH = Math.max(
      6,
      Number(item.height) || Math.hypot(Number(t[2] ?? 0), Number(t[3] ?? 0)) || 11,
    );
    const width = Math.max(
      4,
      Number(item.width) || item.str.length * fontH * 0.48,
    );

    let x1 = tx;
    let x2 = tx + width;

    // If quote matches strictly inside a single long PDF text run, interpolate sub-span x1/x2 cleanly
    if (match.matchedSpanIndices.length === 1 && item.str.length > 0) {
      const lowerRun = item.str.toLowerCase();
      const lowerQuote = quoteText.trim().toLowerCase();
      const subPos = lowerRun.indexOf(lowerQuote);
      if (subPos !== -1) {
        x1 = tx + (subPos / item.str.length) * width;
        x2 = tx + ((subPos + lowerQuote.length) / item.str.length) * width;
      }
    }

    const y1 = Math.max(0, ty - fontH * 0.22);
    const y2 = ty + fontH * 0.94;
    rawRects.push([x1, y1, x2, y2]);
  }

  const merged = mergePdfRects(rawRects);
  if (merged.length === 0) {
    return null;
  }

  const topOffsetPt = Math.max(0, pageHeightPt - merged[0]![3]);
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
  const itemFilter = (query.itemKey ?? "").trim();
  const dateFromMs = parseDateFloorMs(query.dateFrom);
  const dateToMs = parseDateCeilMs(query.dateTo);
  const limit = Math.min(120, Math.max(1, query.limit ?? 50));

  const scored: Array<{ rec: AnnotationSearchResult; score: number }> = [];

  for (const rec of records) {
    if (itemFilter && rec.itemKey !== itemFilter) continue;
    if (typeFilter && rec.annotationType !== typeFilter) continue;
    if (collectionFilter && !rec.collectionKeys.includes(collectionFilter)) continue;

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
        } else {
          allMatched = false;
          break;
        }
      }
      if (!allMatched) continue;
    }

    scored.push({ rec, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (Date.parse(b.rec.dateModified) || 0) - (Date.parse(a.rec.dateModified) || 0);
  });

  return scored.slice(0, limit).map((entry) => entry.rec);
}
