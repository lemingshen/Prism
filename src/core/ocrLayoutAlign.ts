/**
 * Pure-TypeScript OCR Layout Parser & Canvas Ink-Line Alignment Engine.
 *
 * Combines compact Vision LLM block bounding boxes (`[[bbox: x0=.. y0=.. x1=.. y1=..]]`)
 * with deterministic sub-5ms ink-projection line segmentation from the rendered page canvas
 * so embedded invisible PDF text layers align tightly over every printed word, column,
 * heading, table, and equation — even on multi-column scanned papers or legacy OCR caches.
 */

import type { OcrLayoutBlock, OcrTextLine } from "./types";

export interface OcrPageInkGrid {
  width: number;
  height: number;
  /** Binary ink mask of length `width * height` (`1` = dark printed ink, `0` = page background). */
  ink: Uint8Array;
}

/** Full-width East Asian ideographs, kana, Hangul, and CJK/fullwidth punctuation. */
const FULLWIDTH_VISUAL_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u;

/**
 * Non-space-delimited scripts where line breaks may occur between grapheme clusters
 * (Chinese Han incl. Ext A–G, Japanese Hiragana/Katakana, Thai, Lao, Khmer, Myanmar).
 * Note: Korean Hangul is intentionally excluded here because Korean uses spaces between words (`어절`).
 */
const NO_SPACE_WRAP_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

const CJK_CLOSING_PUNCT_RE = /^[，。、；：！？）》】」』〉》〕〗〙〛％‰.,;:!?]$/;
const CJK_OPENING_PUNCT_RE = /^[（《【「『〈《〔〖〘〚]$/;
const COMBINING_MARK_RE = /^\p{Mn}$|^\p{Me}$/u;
const RTL_SCRIPT_RE = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const CYRILLIC_GREEK_UPPER_RE = /[\u0391-\u03a9\u0400-\u042f]/;

function isZeroWidthMarkChar(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    cp === 0x200c ||
    cp === 0x200d ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    COMBINING_MARK_RE.test(ch)
  );
}

/**
 * Splits a normalized Unicode string into user-perceived grapheme clusters so combining
 * marks (Devanagari matras, Thai tone marks, Vietnamese accents, Arabic harakat, ZWJ joins)
 * are never detached from their base character during line wrapping.
 */
function segmentGraphemeClusters(input: string): string[] {
  const clusters: string[] = [];
  let joinNext = false;
  for (const ch of input.normalize("NFC")) {
    if (joinNext && clusters.length > 0) {
      clusters[clusters.length - 1] += ch;
      joinNext = false;
      continue;
    }
    if (ch === "\u200d" && clusters.length > 0) {
      clusters[clusters.length - 1] += ch;
      joinNext = true;
      continue;
    }
    if (isZeroWidthMarkChar(ch) && clusters.length > 0) {
      clusters[clusters.length - 1] += ch;
      continue;
    }
    clusters.push(ch);
  }
  return clusters;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Normalizes a `[x0, y0, x1, y1]` 0–1000 bounding box, returning `null` if degenerate.
 */
export function normalizeBbox1000(
  raw: readonly [number, number, number, number],
): [number, number, number, number] | null {
  const [ax, ay, bx, by] = raw;
  if (![ax, ay, bx, by].every((n) => typeof n === "number" && Number.isFinite(n))) {
    return null;
  }
  const x0 = clamp(Math.round(Math.min(ax, bx)), 0, 1000);
  const y0 = clamp(Math.round(Math.min(ay, by)), 0, 1000);
  const x1 = clamp(Math.round(Math.max(ax, bx)), 0, 1000);
  const y1 = clamp(Math.round(Math.max(ay, by)), 0, 1000);
  if (x1 - x0 < 4 || y1 - y0 < 4) {
    return null;
  }
  return [x0, y0, x1, y1];
}

/**
 * Downsamples an RGBA page canvas buffer into a compact binary ink grid (`~420px` wide)
 * using adaptive background luminance estimation so aged/yellowed paper scans segment
 * just as cleanly as crisp white pages.
 */
export function buildInkGridFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  srcWidth: number,
  srcHeight: number,
  maxWidth = 420,
): OcrPageInkGrid | null {
  if (srcWidth <= 0 || srcHeight <= 0 || rgba.length < srcWidth * srcHeight * 4) {
    return null;
  }
  const scale = Math.min(1, maxWidth / srcWidth);
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));
  const total = width * height;
  const lum = new Uint8Array(total);
  const hist = new Uint32Array(256);

  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(srcHeight - 1, Math.floor((y + 0.5) / scale));
    const rowOff = sy * srcWidth * 4;
    const dstOff = y * width;
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(srcWidth - 1, Math.floor((x + 0.5) / scale));
      const idx = rowOff + sx * 4;
      const a = rgba[idx + 3] ?? 255;
      // Blend against white background if transparent
      const r = a < 255 ? Math.round(((rgba[idx] ?? 255) * a + 255 * (255 - a)) / 255) : (rgba[idx] ?? 255);
      const g =
        a < 255 ? Math.round(((rgba[idx + 1] ?? 255) * a + 255 * (255 - a)) / 255) : (rgba[idx + 1] ?? 255);
      const b =
        a < 255 ? Math.round(((rgba[idx + 2] ?? 255) * a + 255 * (255 - a)) / 255) : (rgba[idx + 2] ?? 255);
      const yLum = (r * 77 + g * 150 + b * 29) >> 8;
      lum[dstOff + x] = yLum;
      hist[yLum] = (hist[yLum] ?? 0) + 1;
    }
  }

  // Estimate page paper brightness from the 80th percentile luminance
  const targetCount = Math.floor(total * 0.8);
  let acc = 0;
  let bgLum = 245;
  for (let i = 0; i < 256; i += 1) {
    acc += hist[i] ?? 0;
    if (acc >= targetCount) {
      bgLum = i;
      break;
    }
  }
  const threshold = clamp(bgLum - 38, 60, 222);

  const ink = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    ink[i] = (lum[i] ?? 255) < threshold ? 1 : 0;
  }

  return { width, height, ink };
}

/**
 * Converts Markdown OCR text into clean human-copyable plain text for the embedded PDF text
 * layer (strips decorative Markdown delimiters while preserving headings, prose, lists,
 * table cell values, and readable math expressions).
 */
export function markdownToSelectablePlainText(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (out.length > 0 && out[out.length - 1] !== "") {
        out.push("");
      }
      continue;
    }
    // Skip Markdown table alignment separator rows (`|---|:---:|---|`)
    if (/^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(trimmed)) {
      continue;
    }
    // Skip pure horizontal rules
    if (/^[-*_]{3,}$/.test(trimmed)) {
      continue;
    }
    // Skip bare fenced code markers
    if (/^```/.test(trimmed)) {
      continue;
    }

    let cleaned = trimmed;
    // Strip Markdown heading prefix
    cleaned = cleaned.replace(/^#{1,6}\s+/, "");
    // Strip blockquote prefix
    cleaned = cleaned.replace(/^>\s*/, "");
    // Convert Markdown table row pipes into clean column spacing
    if (cleaned.startsWith("|") && cleaned.endsWith("|") && cleaned.includes("|")) {
      const cells = cleaned
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim())
        .filter((c) => c.length > 0);
      cleaned = cells.join("  ");
    }
    // Strip Markdown links `[label](url)` -> `label`
    cleaned = cleaned.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
    // Strip bold/italic/strikethrough/inline-code wrappers while keeping inner text
    cleaned = cleaned.replace(/\*\*([^*]+)\*\*/g, "$1");
    cleaned = cleaned.replace(/__([^_]+)__/g, "$1");
    cleaned = cleaned.replace(/\*([^*\n]+)\*/g, "$1");
    cleaned = cleaned.replace(/~~([^~]+)~~/g, "$1");
    cleaned = cleaned.replace(/`([^`]+)`/g, "$1");
    // Unwrap display/inline LaTeX `$` / `$$` delimiters while preserving the math expression itself
    cleaned = cleaned.replace(/\$\$([\s\S]*?)\$\$/g, "$1");
    cleaned = cleaned.replace(/(?<!\\)\$([^$\n]+?)(?<!\\)\$/g, "$1");
    cleaned = cleaned.replace(/\\\$/g, "$");
    // Collapse excess internal whitespace
    cleaned = cleaned.replace(/\s+/g, " ").trim();
    if (cleaned) {
      out.push(cleaned);
    }
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Estimates visual relative width of a Unicode string across all scripts (used to distribute
 * words/clusters across detected ink lines proportionally to each line's measured pixel width).
 */
export function estimateTextVisualUnits(text: string): number {
  let units = 0;
  for (const ch of text.normalize("NFC")) {
    if (isZeroWidthMarkChar(ch)) {
      continue;
    }
    if (ch === " " || ch === "\u00a0") {
      units += 0.32;
    } else if (FULLWIDTH_VISUAL_RE.test(ch)) {
      units += 1.0;
    } else if (RTL_SCRIPT_RE.test(ch)) {
      units += 0.48;
    } else if ("ilI|!.,:;'\"".includes(ch)) {
      units += 0.32;
    } else if ("mwMW@%".includes(ch)) {
      units += 0.85;
    } else if ((ch >= "A" && ch <= "Z") || CYRILLIC_GREEK_UPPER_RE.test(ch)) {
      units += 0.68;
    } else {
      units += 0.54;
    }
  }
  return Math.max(0.5, units);
}

/**
 * Splits a string into word-level tokens for space-delimited scripts (Latin, Cyrillic, Greek,
 * Korean, Arabic, Hebrew, Devanagari, Vietnamese) and grapheme-cluster tokens for non-space
 * scripts (Chinese, Japanese, Thai, Lao, Khmer, Myanmar) without ever splitting combining marks
 * or detaching CJK opening/closing punctuation.
 */
function tokenizeForLineWrap(text: string): string[] {
  const clusters = segmentGraphemeClusters(text);
  const tokens: string[] = [];
  let buf = "";
  const flush = () => {
    if (buf) {
      tokens.push(buf);
      buf = "";
    }
  };

  for (const cluster of clusters) {
    if (/^\s+$/.test(cluster)) {
      flush();
      continue;
    }
    if (CJK_CLOSING_PUNCT_RE.test(cluster)) {
      if (buf) {
        buf += cluster;
        flush();
      } else if (tokens.length > 0) {
        tokens[tokens.length - 1] += cluster;
      } else {
        tokens.push(cluster);
      }
      continue;
    }
    if (CJK_OPENING_PUNCT_RE.test(cluster)) {
      flush();
      buf = cluster;
      continue;
    }
    if (NO_SPACE_WRAP_RE.test(cluster)) {
      if (buf && !CJK_OPENING_PUNCT_RE.test(buf)) {
        flush();
      }
      tokens.push(buf + cluster);
      buf = "";
      continue;
    }
    buf += cluster;
  }
  flush();
  return tokens;
}

function shouldOmitSpaceBetween(prevToken: string, currToken: string): boolean {
  const prevChars = Array.from(prevToken);
  const currChars = Array.from(currToken);
  const prevLast = prevChars[prevChars.length - 1] ?? "";
  const currFirst = currChars[0] ?? "";
  if (CJK_CLOSING_PUNCT_RE.test(currFirst) || CJK_OPENING_PUNCT_RE.test(prevLast)) {
    return true;
  }
  // Omit spaces between adjacent Chinese/Japanese/Thai/Lao/Khmer/Myanmar clusters,
  // while PRESERVING spaces between Korean Hangul words and all space-delimited scripts!
  return (
    (NO_SPACE_WRAP_RE.test(prevLast) || CJK_CLOSING_PUNCT_RE.test(prevLast)) &&
    (NO_SPACE_WRAP_RE.test(currFirst) || CJK_OPENING_PUNCT_RE.test(currFirst))
  );
}

function joinWrappedTokens(tokens: string[]): string {
  let out = "";
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (i === 0) {
      out += tok;
      continue;
    }
    const prev = tokens[i - 1]!;
    out += shouldOmitSpaceBetween(prev, tok) ? tok : ` ${tok}`;
  }
  return out.trim();
}

/**
 * Distributes text across `boxes` proportional to each box's horizontal width.
 */
function distributeTextAcrossBoxes(
  text: string,
  boxes: ReadonlyArray<[number, number, number, number]>,
): OcrTextLine[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned || boxes.length === 0) return [];
  if (boxes.length === 1) {
    return [{ text: cleaned, bbox: boxes[0]! }];
  }

  const tokens = tokenizeForLineWrap(cleaned);
  if (tokens.length === 0) return [];
  if (tokens.length <= boxes.length) {
    // Fewer tokens than detected ink bands — place one token per leading band
    const out: OcrTextLine[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      out.push({ text: tokens[i]!, bbox: boxes[i]! });
    }
    return out;
  }

  const tokenWeights = tokens.map((tok, idx) => {
    const w = estimateTextVisualUnits(tok);
    const prev = idx > 0 ? tokens[idx - 1]! : "";
    const spaceBonus = idx > 0 && !shouldOmitSpaceBetween(prev, tok) ? 0.32 : 0;
    return w + spaceBonus;
  });
  const totalWeight = tokenWeights.reduce((a, b) => a + b, 0);
  const boxWidths = boxes.map((b) => Math.max(10, b[2] - b[0]));
  const totalBoxWidth = boxWidths.reduce((a, b) => a + b, 0);

  const result: OcrTextLine[] = [];
  let tokIdx = 0;
  let consumedWeight = 0;
  let cumulativeBoxWidth = 0;

  for (let bIdx = 0; bIdx < boxes.length && tokIdx < tokens.length; bIdx += 1) {
    cumulativeBoxWidth += boxWidths[bIdx]!;
    const remainingBoxes = boxes.length - bIdx - 1;
    const targetWeight = (cumulativeBoxWidth / totalBoxWidth) * totalWeight;
    const lineTokens: string[] = [];

    if (remainingBoxes === 0) {
      while (tokIdx < tokens.length) {
        lineTokens.push(tokens[tokIdx]!);
        consumedWeight += tokenWeights[tokIdx]!;
        tokIdx += 1;
      }
    } else {
      // Always consume at least 1 token per line if enough remain
      while (tokIdx < tokens.length - remainingBoxes) {
        const nextW = tokenWeights[tokIdx]!;
        const distBefore = Math.abs(targetWeight - consumedWeight);
        const distAfter = Math.abs(targetWeight - (consumedWeight + nextW));
        if (lineTokens.length > 0 && distAfter > distBefore) {
          break;
        }
        lineTokens.push(tokens[tokIdx]!);
        consumedWeight += nextW;
        tokIdx += 1;
      }
      if (lineTokens.length === 0 && tokIdx < tokens.length) {
        lineTokens.push(tokens[tokIdx]!);
        consumedWeight += tokenWeights[tokIdx]!;
        tokIdx += 1;
      }
    }

    const lineText = joinWrappedTokens(lineTokens);
    if (lineText) {
      result.push({ text: lineText, bbox: boxes[bIdx]! });
    }
  }

  return result;
}

/**
 * Detects individual printed ink text lines inside a normalized `[x0, y0, x1, y1]` (0–1000)
 * sub-rectangle of `grid`.
 */
export function detectInkLinesInRegion(
  grid: OcrPageInkGrid,
  bbox: readonly [number, number, number, number],
  options?: { expandMargin?: boolean; skipFigures?: boolean },
): Array<[number, number, number, number]> {
  const expandX = options?.expandMargin !== false ? 12 : 0;
  const expandY = options?.expandMargin !== false ? 10 : 0;

  const gx0 = clamp(Math.floor(((bbox[0] - expandX) / 1000) * grid.width), 0, grid.width - 1);
  const gy0 = clamp(Math.floor(((bbox[1] - expandY) / 1000) * grid.height), 0, grid.height - 1);
  const gx1 = clamp(Math.ceil(((bbox[2] + expandX) / 1000) * grid.width), gx0 + 1, grid.width);
  const gy1 = clamp(Math.ceil(((bbox[3] + expandY) / 1000) * grid.height), gy0 + 1, grid.height);

  const regionW = gx1 - gx0;
  const regionH = gy1 - gy0;
  if (regionW < 3 || regionH < 3) return [];

  // Horizontal ink projection per row
  const rowCounts = new Uint16Array(regionH);
  for (let y = gy0; y < gy1; y += 1) {
    const off = y * grid.width;
    let cnt = 0;
    for (let x = gx0; x < gx1; x += 1) {
      cnt += grid.ink[off + x]!;
    }
    rowCounts[y - gy0] = cnt;
  }

  // Minimum ink pixels in a row to count as text (filters single-pixel scanner dust)
  const minRowInk = Math.max(2, Math.min(4, Math.floor(regionW * 0.012)));

  // Extract contiguous non-empty horizontal bands
  const rawBands: Array<{ y0: number; y1: number; inkPixels: number }> = [];
  let inBand = false;
  let bandStart = 0;
  let bandInk = 0;
  for (let r = 0; r < regionH; r += 1) {
    const c = rowCounts[r]!;
    if (c >= minRowInk) {
      if (!inBand) {
        inBand = true;
        bandStart = r;
        bandInk = c;
      } else {
        bandInk += c;
      }
    } else if (inBand) {
      rawBands.push({ y0: gy0 + bandStart, y1: gy0 + r, inkPixels: bandInk });
      inBand = false;
      bandInk = 0;
    }
  }
  if (inBand) {
    rawBands.push({ y0: gy0 + bandStart, y1: gy1, inkPixels: bandInk });
  }

  // Merge tiny 1-pixel accent/dot gaps (e.g. dot on 'i' or CJK top strokes)
  const mergedBands: Array<{ y0: number; y1: number; inkPixels: number }> = [];
  for (const band of rawBands) {
    const prev = mergedBands[mergedBands.length - 1];
    const h = band.y1 - band.y0;
    if (prev && band.y0 - prev.y1 <= 1 && (h <= 2 || prev.y1 - prev.y0 <= 2)) {
      prev.y1 = band.y1;
      prev.inkPixels += band.inkPixels;
    } else {
      mergedBands.push({ ...band });
    }
  }

  // Filter noise specks, thin horizontal separator rules, and solid dark figure blocks
  const minLineHeightPx = Math.max(2, Math.floor(grid.height * 0.005));
  const maxFigureBandPx = Math.floor(grid.height * 0.085);

  const lines: Array<[number, number, number, number]> = [];
  for (const band of mergedBands) {
    const h = band.y1 - band.y0;
    if (h < minLineHeightPx) continue;

    // Measure exact horizontal ink bounds inside this line band
    let lx0 = gx1;
    let lx1 = gx0;
    for (let x = gx0; x < gx1; x += 1) {
      let colInk = 0;
      for (let y = band.y0; y < band.y1; y += 1) {
        colInk += grid.ink[y * grid.width + x]!;
      }
      if (colInk >= 1) {
        if (x < lx0) lx0 = x;
        if (x + 1 > lx1) lx1 = x + 1;
      }
    }
    const lineW = lx1 - lx0;
    if (lineW < 3) continue;

    // Skip solid dark photos/figures during whole-page fallback scans
    if (options?.skipFigures && h > maxFigureBandPx) {
      const density = band.inkPixels / Math.max(1, lineW * h);
      if (density > 0.42) continue;
    }

    // Pad vertical box slightly by 1px for crisp visual selection height
    const nx0 = clamp(Math.round((lx0 / grid.width) * 1000), 0, 1000);
    const ny0 = clamp(Math.round((Math.max(0, band.y0 - 1) / grid.height) * 1000), 0, 1000);
    const nx1 = clamp(Math.round((lx1 / grid.width) * 1000), 0, 1000);
    const ny1 = clamp(Math.round((Math.min(grid.height, band.y1 + 1) / grid.height) * 1000), 0, 1000);
    if (nx1 - nx0 >= 6 && ny1 - ny0 >= 5) {
      lines.push([nx0, ny0, nx1, ny1]);
    }
  }

  return lines;
}

/**
 * Fallback recursive XY-Cut ink line detector for full pages (handles single- and two-column
 * academic layouts in natural top-to-bottom, left-before-right reading order when Vision LLM
 * block coordinates are unavailable).
 */
export function detectPageInkLinesXYCut(
  grid: OcrPageInkGrid,
): Array<[number, number, number, number]> {
  const pageBox: [number, number, number, number] = [15, 15, 985, 985];
  const minGutterWidthPx = Math.max(5, Math.floor(grid.width * 0.018));

  const segmentRect = (
    rx0: number,
    ry0: number,
    rx1: number,
    ry1: number,
    depth: number,
  ): Array<[number, number, number, number]> => {
    const w = rx1 - rx0;
    const h = ry1 - ry0;
    if (w < 12 || h < 8) return [];

    // Try finding a clear vertical column gutter in the central 35%..65% zone (for 2-column layouts)
    if (depth < 2 && w >= grid.width * 0.55 && h >= grid.height * 0.14) {
      const searchStart = rx0 + Math.floor(w * 0.35);
      const searchEnd = rx0 + Math.floor(w * 0.65);
      let bestStart = -1;
      let bestLen = 0;
      let curStart = -1;
      for (let x = searchStart; x < searchEnd; x += 1) {
        let colInk = 0;
        for (let y = ry0; y < ry1; y += 1) {
          colInk += grid.ink[y * grid.width + x]!;
        }
        // Allow up to 1 stray noise pixel in a gutter column
        if (colInk <= 1) {
          if (curStart === -1) curStart = x;
        } else {
          if (curStart !== -1 && x - curStart > bestLen) {
            bestLen = x - curStart;
            bestStart = curStart;
          }
          curStart = -1;
        }
      }
      if (curStart !== -1 && searchEnd - curStart > bestLen) {
        bestLen = searchEnd - curStart;
        bestStart = curStart;
      }

      if (bestLen >= minGutterWidthPx && bestStart > rx0 + 10) {
        const splitX = bestStart + Math.floor(bestLen / 2);
        return [
          ...segmentRect(rx0, ry0, splitX, ry1, depth + 1),
          ...segmentRect(splitX, ry0, rx1, ry1, depth + 1),
        ];
      }
    }

    // Try splitting horizontally on large vertical whitespace gaps (separating title/abstract from columns)
    if (depth < 2 && h >= grid.height * 0.22) {
      const minGapPx = Math.max(6, Math.floor(grid.height * 0.016));
      const gaps: Array<{ yMid: number }> = [];
      let emptyStart = -1;
      let seenInkBefore = false;
      for (let y = ry0; y < ry1; y += 1) {
        const off = y * grid.width;
        let rowInk = 0;
        for (let x = rx0; x < rx1; x += 1) {
          rowInk += grid.ink[off + x]!;
        }
        if (rowInk <= 2) {
          if (seenInkBefore && emptyStart === -1) emptyStart = y;
        } else {
          if (emptyStart !== -1 && y - emptyStart >= minGapPx) {
            gaps.push({ yMid: Math.floor((emptyStart + y) / 2) });
          }
          emptyStart = -1;
          seenInkBefore = true;
        }
      }

      if (gaps.length > 0 && gaps.length <= 12) {
        const out: Array<[number, number, number, number]> = [];
        let curY = ry0;
        for (const g of gaps) {
          if (g.yMid > curY + 6) {
            out.push(...segmentRect(rx0, curY, rx1, g.yMid, depth + 1));
            curY = g.yMid;
          }
        }
        if (ry1 > curY + 6) {
          out.push(...segmentRect(rx0, curY, rx1, ry1, depth + 1));
        }
        return out;
      }
    }

    const normBox: [number, number, number, number] = [
      Math.round((rx0 / grid.width) * 1000),
      Math.round((ry0 / grid.height) * 1000),
      Math.round((rx1 / grid.width) * 1000),
      Math.round((ry1 / grid.height) * 1000),
    ];
    return detectInkLinesInRegion(grid, normBox, { expandMargin: false, skipFigures: true });
  };

  const gx0 = Math.floor((pageBox[0] / 1000) * grid.width);
  const gy0 = Math.floor((pageBox[1] / 1000) * grid.height);
  const gx1 = Math.ceil((pageBox[2] / 1000) * grid.width);
  const gy1 = Math.ceil((pageBox[3] / 1000) * grid.height);
  return segmentRect(gx0, gy0, gx1, gy1, 0);
}

/**
 * Synthesizes clean evenly-spaced lines inside `bbox` when no canvas ink bitmap is available
 * (or when ink detection found zero bands in an ultra-faint scan).
 */
function synthesizeLinesInBox(
  plainText: string,
  bbox: readonly [number, number, number, number],
): OcrTextLine[] {
  const [x0, y0, x1, y1] = bbox;
  const boxW = Math.max(20, x1 - x0);
  const boxH = Math.max(10, y1 - y0);

  const explicitLines = plainText
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (explicitLines.length === 0) return [];

  // Estimate target visual line count from text length & box aspect ratio
  const combined = explicitLines.join(" ");
  const totalUnits = estimateTextVisualUnits(combined);
  // Typical academic line height is ~1.6-2.4% of page height; estimate how many lines fit in boxH
  const estimatedCharWidthNorm = clamp((boxH / Math.max(1, explicitLines.length)) * 0.45, 7, 26);
  const estLinesFromWidth = Math.max(1, Math.ceil((totalUnits * estimatedCharWidthNorm) / boxW));
  const maxLinesInBox = Math.max(1, Math.floor(boxH / 12));
  const lineCount =
    explicitLines.length > 1
      ? Math.min(maxLinesInBox, Math.max(explicitLines.length, Math.min(estLinesFromWidth, explicitLines.length * 2)))
      : clamp(estLinesFromWidth, 1, maxLinesInBox);

  const step = boxH / lineCount;
  const lineH = Math.max(6, step * 0.82);
  const boxes: Array<[number, number, number, number]> = [];
  for (let i = 0; i < lineCount; i += 1) {
    const ly0 = clamp(Math.round(y0 + i * step), 0, 996);
    const ly1 = clamp(Math.round(Math.min(y1, ly0 + lineH)), ly0 + 4, 1000);
    boxes.push([x0, ly0, x1, ly1]);
  }

  if (explicitLines.length === boxes.length) {
    return explicitLines.map((lineText, idx) => ({
      text: lineText,
      bbox: boxes[idx]!,
    }));
  }
  return distributeTextAcrossBoxes(combined, boxes);
}

/**
 * Aligns parsed Vision OCR layout blocks (or plain Markdown fallback) against the rendered
 * page's ink grid to produce exact selectable line regions in normalized `0..1000` coordinates.
 */
export function alignOcrBlocksToSelectableLines(input: {
  blocks?: ReadonlyArray<OcrLayoutBlock>;
  markdown: string;
  inkGrid?: OcrPageInkGrid | null;
}): OcrTextLine[] {
  const { blocks, markdown, inkGrid } = input;
  const validBlocks = (blocks ?? []).filter((b) => {
    const norm = normalizeBbox1000(b.bbox);
    return Boolean(norm && b.text.trim());
  });

  // Path A: Use Vision LLM block bboxes refined against canvas ink lines
  if (validBlocks.length > 0) {
    const allLines: OcrTextLine[] = [];
    for (const block of validBlocks) {
      const normBox = normalizeBbox1000(block.bbox);
      if (!normBox) continue;
      const plain = markdownToSelectablePlainText(block.text);
      if (!plain) continue;

      // Preserve vertical East Asian (tategaki) columns directly as vertical line boxes
      const normW = normBox[2] - normBox[0];
      const normH = normBox[3] - normBox[1];
      if (normH > normW * 2.2 && FULLWIDTH_VISUAL_RE.test(plain) && !plain.includes("\n")) {
        allLines.push({ text: plain, bbox: normBox });
        continue;
      }

      const inkBoxes = inkGrid ? detectInkLinesInRegion(inkGrid, normBox) : [];
      if (inkBoxes.length > 0) {
        const explicitLines = plain
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        // Preserve 1-to-1 line alignment for tables / lists / equations when counts match closely
        if (explicitLines.length > 1 && explicitLines.length === inkBoxes.length) {
          for (let i = 0; i < explicitLines.length; i += 1) {
            allLines.push({ text: explicitLines[i]!, bbox: inkBoxes[i]! });
          }
        } else {
          allLines.push(...distributeTextAcrossBoxes(explicitLines.join(" "), inkBoxes));
        }
      } else {
        allLines.push(...synthesizeLinesInBox(plain, normBox));
      }
    }
    if (allLines.length > 0) {
      return allLines;
    }
  }

  // Path B: Plain Markdown fallback -> map onto XY-cut page ink lines (or default page frame)
  const plainPage = markdownToSelectablePlainText(markdown);
  if (!plainPage) return [];

  if (inkGrid) {
    const pageInkLines = detectPageInkLinesXYCut(inkGrid);
    if (pageInkLines.length > 0) {
      return distributeTextAcrossBoxes(plainPage.replace(/\n+/g, " "), pageInkLines);
    }
  }

  return synthesizeLinesInBox(plainPage, [72, 65, 928, 935]);
}
