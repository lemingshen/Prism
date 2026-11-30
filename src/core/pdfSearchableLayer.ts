/**
 * Pure-TypeScript Searchable PDF Invisible Text Layer Embedder (ISO 32000-1 `3 Tr`).
 *
 * Embeds OCR-recognized text as a spec-compliant invisible Unicode Type0/CIDFontType2 text
 * layer (`3 Tr`) directly into PDF pages using `pdf-lib` and a tiny (~520-byte) embedded
 * 2-glyph GlyphLess TrueType font + exact `/ToUnicode` CMap + per-character `/W` widths.
 *
 * Key properties:
 * - Zero font binary bloat (~3–8 KB total per PDF) while supporting 100% of Unicode
 *   (Latin, CJK Chinese/Japanese/Korean, Greek, Cyrillic, math symbols, surrogate pairs).
 * - Pixel-identical visual rendering (`3 Tr` draws zero ink) and preserves all existing images,
 *   vector graphics, bookmarks, links, and Zotero annotations.
 * - Handles arbitrary `/CropBox` / `/MediaBox` origins, `/Rotate` (0°, 90°, 180°, 270°),
 *   unbalanced `cm` transforms in existing scanner content streams (via `q ... Q` isolation),
 *   and idempotent re-embedding (replaces prior Prism OCR layers cleanly via `/PrismOCRLayer`).
 */

import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from "pdf-lib";
import type { OcrTextLine } from "./types";

const PRISM_OCR_LAYER_KEY = PDFName.of("PrismOCRLayer");
const PRISM_OCR_WRAP_KEY = PDFName.of("PrismOCRWrap");
const PRISM_OCR_FONT_NAME = PDFName.of("FPrismOCR");
const PRISM_OCR_COMMENT_PREFIX = "% PrismOCRTextLayer";

const FULLWIDTH_GLYPH_RE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/u;
const HALFWIDTH_KATAKANA_RE = /[\uff61-\uff9f]/;
const COMBINING_MARK_RE = /^\p{Mn}$|^\p{Me}$/u;
const RTL_STRONG_RE = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const UNICODE_ALNUM_RE = /[\p{L}\p{N}]/u;
const CYRILLIC_GREEK_UPPER_RE = /[\u0391-\u03a9\u0400-\u042f]/;

function isLtrStrongChar(ch: string): boolean {
  return !RTL_STRONG_RE.test(ch) && UNICODE_ALNUM_RE.test(ch);
}

function isZeroWidthCombiningChar(ch: string): boolean {
  const cp = ch.codePointAt(0) ?? 0;
  return (
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    COMBINING_MARK_RE.test(ch)
  );
}

/**
 * Converts a logical Unicode line containing RTL scripts (Arabic, Persian, Urdu, Hebrew, Syriac)
 * into PDF visual left-to-right glyph order so PDF.js / Zotero Reader BiDi reconstructs the
 * exact logical reading order on selection and copy while aligning glyphs visually across the box.
 */
export function convertLogicalLineToPdfVisualOrder(logical: string): string {
  const normalized = logical.normalize("NFC");
  if (!RTL_STRONG_RE.test(normalized)) {
    return normalized;
  }

  let isRtlBase = false;
  for (const ch of normalized) {
    if (RTL_STRONG_RE.test(ch)) {
      isRtlBase = true;
      break;
    }
    if (isLtrStrongChar(ch)) {
      isRtlBase = false;
      break;
    }
  }

  const runs: Array<{ dir: "rtl" | "ltr" | "neutral"; chars: string[] }> = [];
  for (const ch of normalized) {
    const dir: "rtl" | "ltr" | "neutral" = RTL_STRONG_RE.test(ch)
      ? "rtl"
      : isLtrStrongChar(ch)
        ? "ltr"
        : "neutral";
    const prev = runs[runs.length - 1];
    if (prev && prev.dir === dir) {
      prev.chars.push(ch);
    } else {
      runs.push({ dir, chars: [ch] });
    }
  }

  const baseDir: "rtl" | "ltr" = isRtlBase ? "rtl" : "ltr";
  for (let i = 0; i < runs.length; i += 1) {
    if (runs[i]!.dir !== "neutral") continue;
    const prevDir = i > 0 ? runs[i - 1]!.dir : baseDir;
    const nextDir = i + 1 < runs.length ? runs[i + 1]!.dir : baseDir;
    runs[i]!.dir = prevDir === nextDir ? prevDir : baseDir;
  }

  const merged: Array<{ dir: "rtl" | "ltr"; chars: string[] }> = [];
  for (const r of runs) {
    const dir: "rtl" | "ltr" = r.dir === "rtl" ? "rtl" : "ltr";
    const prev = merged[merged.length - 1];
    if (prev && prev.dir === dir) {
      prev.chars.push(...r.chars);
    } else {
      merged.push({ dir, chars: [...r.chars] });
    }
  }

  const orderedRuns = isRtlBase ? [...merged].reverse() : merged;
  return orderedRuns
    .map((r) => (r.dir === "rtl" ? [...r.chars].reverse().join("") : r.chars.join("")))
    .join("");
}

function u16(v: number): [number, number] {
  return [(v >> 8) & 0xff, v & 0xff];
}

function i16(v: number): [number, number] {
  return u16(v & 0xffff);
}

function u32(v: number): [number, number, number, number] {
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

function sfntChecksum(buf: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < buf.length; i += 4) {
    const val =
      ((buf[i] ?? 0) << 24) |
      ((buf[i + 1] ?? 0) << 16) |
      ((buf[i + 2] ?? 0) << 8) |
      (buf[i + 3] ?? 0);
    sum = (sum + (val >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

let cachedGlyphLessTtf: Uint8Array | null = null;

/**
 * Generates a minimal spec-compliant 2-glyph TrueType font (`GID 0` = `.notdef`,
 * `GID 1` = empty zero-contour glyph) with valid OpenType table directory & checksums.
 * Satisfies Zotero PDF.js, Adobe Acrobat, macOS Preview/Quartz, Chrome PDFium, and MuPDF.
 */
export function buildGlyphLessTrueTypeFont(): Uint8Array {
  if (cachedGlyphLessTtf) return cachedGlyphLessTtf;

  const tables = new Map<string, Uint8Array>();

  // head (54 bytes)
  tables.set(
    "head",
    new Uint8Array([
      ...u32(0x00010000), // version 1.0
      ...u32(0x00010000), // fontRevision
      ...u32(0), // checkSumAdjustment (filled below)
      ...u32(0x5f0f3cf5), // magicNumber
      ...u16(0x000b), // flags
      ...u16(1000), // unitsPerEm
      0, 0, 0, 0, 0, 0, 0, 0, // created
      0, 0, 0, 0, 0, 0, 0, 0, // modified
      ...i16(0), ...i16(0), ...i16(1000), ...i16(1000), // bbox
      ...u16(0), // macStyle
      ...u16(8), // lowestRecPPEM
      ...i16(2), // fontDirectionHint
      ...i16(0), // indexToLocFormat = 0 (short uint16 offsets)
      ...i16(0), // glyphDataFormat
    ]),
  );

  // hhea (36 bytes)
  tables.set(
    "hhea",
    new Uint8Array([
      ...u32(0x00010000),
      ...i16(800), // ascender
      ...i16(-200), // descender
      ...i16(0), // lineGap
      ...u16(1000), // advanceWidthMax
      ...i16(0), ...i16(0), ...i16(1000),
      ...i16(1), ...i16(0), ...i16(0),
      0, 0, 0, 0, 0, 0, 0, 0,
      ...i16(0), // metricDataFormat
      ...u16(2), // numberOfHMetrics = 2 (GID 0 + GID 1)
    ]),
  );

  // maxp (32 bytes, TrueType v1.0)
  tables.set(
    "maxp",
    new Uint8Array([
      ...u32(0x00010000),
      ...u16(2), // numGlyphs = 2 (GID 0 = .notdef, GID 1 = empty glyph)
      ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u16(1), ...u16(0), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
    ]),
  );

  // OS/2 (78 bytes, version 1)
  const os2 = new Uint8Array(78);
  const dv = new DataView(os2.buffer);
  dv.setUint16(0, 1); // version
  dv.setInt16(2, 500); // xAvgCharWidth
  dv.setUint16(4, 400); // usWeightClass (Normal)
  dv.setUint16(6, 5); // usWidthClass (Medium)
  dv.setUint16(62, 0x0040); // fsSelection = REGULAR
  dv.setUint16(64, 0x0020); // usFirstCharIndex
  dv.setUint16(66, 0xffff); // usLastCharIndex
  dv.setInt16(68, 800); // sTypoAscender
  dv.setInt16(70, -200); // sTypoDescender
  dv.setInt16(72, 0); // sTypoLineGap
  dv.setUint16(74, 800); // usWinAscent
  dv.setUint16(76, 200); // usWinDescent
  tables.set("OS/2", os2);

  // hmtx (8 bytes: 2 glyphs, each advanceWidth=1000, lsb=0)
  tables.set("hmtx", new Uint8Array([...u16(1000), ...i16(0), ...u16(1000), ...i16(0)]));

  // loca (6 bytes: short format, numGlyphs+1 = 3 offsets -> [0, 0, 0] -> both glyphs empty)
  tables.set("loca", new Uint8Array([...u16(0), ...u16(0), ...u16(0)]));

  // glyf (4 bytes zero padding)
  tables.set("glyf", new Uint8Array([0, 0, 0, 0]));

  // cmap (minimal format 4 table mapping U+0020 -> GID 1)
  tables.set(
    "cmap",
    new Uint8Array([
      ...u16(0), ...u16(1), // version=0, numTables=1
      ...u16(3), ...u16(1), ...u32(12), // Win Unicode BMP
      ...u16(4), ...u16(32), ...u16(0), // format 4, length=32
      ...u16(4), ...u16(4), ...u16(1), ...u16(0), // segCountX2=4 (2 segments)
      ...u16(0x0020), ...u16(0xffff), // endCode
      ...u16(0), // reservedPad
      ...u16(0x0020), ...u16(0xffff), // startCode
      ...i16(-31), ...i16(1), // idDelta (0x0020 - 31 = 1)
      ...u16(0), ...u16(0), // idRangeOffset
    ]),
  );

  // post (format 3.0, 32 bytes)
  tables.set(
    "post",
    new Uint8Array([
      ...u32(0x00030000),
      ...u32(0), ...i16(-100), ...i16(50), ...u32(0),
      ...u32(0), ...u32(0), ...u32(0), ...u32(0),
    ]),
  );

  // name (empty 6-byte table)
  tables.set("name", new Uint8Array([...u16(0), ...u16(0), ...u16(6)]));

  const tags = Array.from(tables.keys()).sort();
  const numTables = tags.length;
  const maxPow2 = Math.pow(2, Math.floor(Math.log2(numTables)));
  const searchRange = maxPow2 * 16;
  const entrySelector = Math.floor(Math.log2(numTables));
  const rangeShift = numTables * 16 - searchRange;

  let offset = 12 + numTables * 16;
  const records: Array<{ tag: string; checksum: number; offset: number; length: number }> = [];
  const chunks: Uint8Array[] = [];
  let headOffset = 0;

  for (const tag of tags) {
    const data = tables.get(tag)!;
    if (tag === "head") headOffset = offset;
    const paddedLen = (data.length + 3) & ~3;
    const padded = new Uint8Array(paddedLen);
    padded.set(data);
    records.push({ tag, checksum: sfntChecksum(padded), offset, length: data.length });
    chunks.push(padded);
    offset += paddedLen;
  }

  const out = new Uint8Array(offset);
  out.set(
    [
      ...u32(0x00010000),
      ...u16(numTables),
      ...u16(searchRange),
      ...u16(entrySelector),
      ...u16(rangeShift),
    ],
    0,
  );

  let pos = 12;
  for (const r of records) {
    for (let i = 0; i < 4; i += 1) {
      out[pos] = r.tag.charCodeAt(i);
      pos += 1;
    }
    out.set([...u32(r.checksum), ...u32(r.offset), ...u32(r.length)], pos);
    pos += 12;
  }
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }

  const checkSumAdjustment = (0xb1b0afba - sfntChecksum(out)) >>> 0;
  out.set(u32(checkSumAdjustment), headOffset + 8);
  cachedGlyphLessTtf = out;
  return out;
}

/**
 * Estimates character advance width in 1/1000 em PDF glyph units so sub-line word selection
 * stays aligned across combining marks, Latin, Cyrillic, Greek, Arabic/Hebrew, Indic/Thai,
 * halfwidth Katakana, and full-width CJK/Hangul ideographs.
 */
export function estimateGlyphWidth1000(ch: string): number {
  if (isZeroWidthCombiningChar(ch)) return 0;
  if (ch === " " || ch === "\u00a0") return 280;
  if (FULLWIDTH_GLYPH_RE.test(ch)) return 1000;
  if (HALFWIDTH_KATAKANA_RE.test(ch)) return 500;
  if (RTL_STRONG_RE.test(ch)) return 460;
  if ("ilI|!.,:;'\"".includes(ch)) return 280;
  if ("fjrt()[]-`".includes(ch)) return 360;
  if ("mwMW@%&".includes(ch)) return 840;
  if ((ch >= "A" && ch <= "Z") || CYRILLIC_GREEK_UPPER_RE.test(ch)) return 680;
  return 530;
}

function toUtf16BeHex(ch: string): string {
  let hex = "";
  for (let i = 0; i < ch.length; i += 1) {
    hex += ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0");
  }
  return hex;
}

function buildToUnicodeCMap(cidChars: ReadonlyArray<string>): string {
  const parts: string[] = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
  ];

  // Adobe CMap specification limits each `beginbfchar` block to at most 100 entries.
  const CHUNK_SIZE = 100;
  for (let start = 0; start < cidChars.length; start += CHUNK_SIZE) {
    const end = Math.min(cidChars.length, start + CHUNK_SIZE);
    parts.push(`${end - start} beginbfchar`);
    for (let i = start; i < end; i += 1) {
      const cidHex = (i + 1).toString(16).toUpperCase().padStart(4, "0");
      parts.push(`<${cidHex}> <${toUtf16BeHex(cidChars[i]!)}>`);
    }
    parts.push("endbfchar");
  }

  parts.push(
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  );
  return parts.join("\n");
}

function formatNum(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/**
 * Checks whether an existing PDF content stream object is a previously embedded Prism OCR layer.
 */
function isPrismOcrLayerStream(doc: PDFDocument, item: unknown): boolean {
  const resolved = item instanceof PDFRef ? doc.context.lookup(item) : item;
  if (!(resolved instanceof PDFStream)) return false;
  if (resolved.dict.get(PRISM_OCR_LAYER_KEY) === PDFBool.True) {
    return true;
  }
  if (resolved instanceof PDFRawStream) {
    try {
      const head = new TextDecoder("latin1").decode(resolved.contents.subarray(0, 32));
      if (head.startsWith(PRISM_OCR_COMMENT_PREFIX)) return true;
    } catch {
      // Ignore decode failure on compressed streams
    }
  }
  return false;
}

function isPrismWrapStream(doc: PDFDocument, item: unknown): boolean {
  const resolved = item instanceof PDFRef ? doc.context.lookup(item) : item;
  return resolved instanceof PDFStream && resolved.dict.get(PRISM_OCR_WRAP_KEY) === PDFBool.True;
}

/**
 * Computes PDF text-matrix parameters `(a, b, c, d, tx, ty, fontSize, tz)` for a line
 * specified in normalized `0..1000` visual image coordinates (top-left origin), accounting
 * for arbitrary `CropBox`/`MediaBox` offsets and `/Rotate` (0°, 90°, 180°, 270°).
 */
function computeLineTextMatrix(
  line: OcrTextLine,
  box: { x: number; y: number; width: number; height: number },
  rotationDeg: number,
  naturalWidthPerEm: number,
  isRtlBase = false,
): {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
  fontSize: number;
  tz: number;
} {
  const nx0 = Math.max(0, Math.min(1, line.bbox[0] / 1000));
  const ny0 = Math.max(0, Math.min(1, line.bbox[1] / 1000));
  const nx1 = Math.max(nx0 + 0.004, Math.min(1, line.bbox[2] / 1000));
  const ny1 = Math.max(ny0 + 0.004, Math.min(1, line.bbox[3] / 1000));

  const rot = ((rotationDeg % 360) + 360) % 360;
  const visualW = rot === 90 || rot === 270 ? box.height : box.width;
  const visualH = rot === 90 || rot === 270 ? box.width : box.height;

  const targetLineW = Math.max(4, (nx1 - nx0) * visualW);
  const targetLineH = Math.max(4, (ny1 - ny0) * visualH);
  // Font size ~88% of line bounding box height; baseline sits ~18% up from box bottom
  const fontSize = Math.max(4, Math.min(96, targetLineH * 0.88));
  const naturalLineW = Math.max(1, naturalWidthPerEm * fontSize);
  // Cap Tz at 180% so space advances stay below PDF.js's chunk-splitting threshold (preserving
  // cohesive single-line selection & RTL BiDi ordering even on short headings/equations).
  const tz = Math.max(35, Math.min(180, (targetLineW / naturalLineW) * 100));
  const renderedLineW = naturalLineW * (tz / 100);
  const renderedNormW = renderedLineW / Math.max(1, visualW);

  // Visual baseline coordinates (in normalized [0..1] top-left visual frame);
  // right-align short RTL lines against nx1 since Arabic/Hebrew lines start at the right margin.
  const vx =
    isRtlBase && renderedNormW < nx1 - nx0 ? Math.max(nx0, nx1 - renderedNormW) : nx0;
  const vy = ny1 - (ny1 - ny0) * 0.18;

  if (rot === 90) {
    // Visual right (+x) -> PDF +y; visual down (+y) -> PDF +x
    return {
      a: 0,
      b: 1,
      c: -1,
      d: 0,
      tx: box.x + vy * box.width,
      ty: box.y + vx * box.height,
      fontSize,
      tz,
    };
  }
  if (rot === 180) {
    return {
      a: -1,
      b: 0,
      c: 0,
      d: -1,
      tx: box.x + (1 - vx) * box.width,
      ty: box.y + vy * box.height,
      fontSize,
      tz,
    };
  }
  if (rot === 270) {
    // Visual right (+x) -> PDF -y; visual down (+y) -> PDF -x
    return {
      a: 0,
      b: -1,
      c: 1,
      d: 0,
      tx: box.x + (1 - vy) * box.width,
      ty: box.y + (1 - vx) * box.height,
      fontSize,
      tz,
    };
  }

  // Standard 0° upright page
  return {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    tx: box.x + vx * box.width,
    ty: box.y + (1 - vy) * box.height,
    fontSize,
    tz,
  };
}

export interface SearchablePdfPageInput {
  /** 1-based PDF page number */
  pageNumber: number;
  lines: ReadonlyArray<OcrTextLine>;
}

/**
 * Embeds an invisible, selectable, copyable, searchable Unicode PDF text layer (`3 Tr`)
 * into the specified pages of `pdfBytes`.
 */
export async function embedSelectableTextLayerIntoPdf(
  pdfBytes: Uint8Array,
  pagesToEmbed: ReadonlyArray<SearchablePdfPageInput>,
): Promise<{ bytes: Uint8Array; embeddedPages: number[] }> {
  const validTargets = pagesToEmbed.filter(
    (p) => Number.isInteger(p.pageNumber) && p.pageNumber >= 1 && p.lines.length > 0,
  );
  if (validTargets.length === 0) {
    return { bytes: new Uint8Array(pdfBytes), embeddedPages: [] };
  }

  const doc = await PDFDocument.load(pdfBytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  const totalPages = doc.getPageCount();
  const inRangeTargets = validTargets.filter((p) => p.pageNumber <= totalPages);
  if (inRangeTargets.length === 0) {
    return { bytes: new Uint8Array(pdfBytes), embeddedPages: [] };
  }

  // 1. Pre-normalize lines (NFC + PDF visual BiDi order for RTL) and collect unique Unicode chars
  const preparedTargets = inRangeTargets.map((target) => ({
    pageNumber: target.pageNumber,
    lines: target.lines
      .map((line) => {
        const cleanLogical = line.text
          .normalize("NFC")
          .split("\u0000")
          .join("")
          .replace(/[\r\n]+/g, " ")
          .trim();
        if (!cleanLogical) return null;
        return {
          text: convertLogicalLineToPdfVisualOrder(cleanLogical),
          logicalText: cleanLogical,
          bbox: line.bbox,
        };
      })
      .filter(
        (
          item,
        ): item is {
          text: string;
          logicalText: string;
          bbox: [number, number, number, number];
        } => item !== null,
      ),
  }));

  const charToCid = new Map<string, number>();
  const cidChars: string[] = [];
  for (const target of preparedTargets) {
    for (const line of target.lines) {
      for (const ch of line.text) {
        if (ch === "\r" || ch === "\n" || ch === "\u0000") continue;
        if (!charToCid.has(ch) && cidChars.length < 65_530) {
          cidChars.push(ch);
          charToCid.set(ch, cidChars.length);
        }
      }
    }
  }
  if (cidChars.length === 0) {
    return { bytes: new Uint8Array(pdfBytes), embeddedPages: [] };
  }

  // 2. Register ONE shared Type0 / CIDFontType2 GlyphLess Unicode font for the whole document
  const ttfBytes = buildGlyphLessTrueTypeFont();
  const fontFileRef = doc.context.register(
    doc.context.flateStream(ttfBytes, { Length1: ttfBytes.length }),
  );
  const fontDescRef = doc.context.register(
    doc.context.obj({
      Type: "FontDescriptor",
      FontName: PDFName.of("PrismOCR-GlyphLess"),
      Flags: 4,
      FontBBox: [0, -200, 1000, 800],
      ItalicAngle: 0,
      Ascent: 800,
      Descent: -200,
      CapHeight: 700,
      StemV: 80,
      FontFile2: fontFileRef,
    }),
  );

  // CIDToGIDMap: CID 0 -> GID 0 (.notdef); CID 1..N -> GID 1 (valid empty glyph)
  const cidToGidBytes = new Uint8Array((cidChars.length + 1) * 2);
  for (let cid = 1; cid <= cidChars.length; cid += 1) {
    cidToGidBytes[cid * 2] = 0;
    cidToGidBytes[cid * 2 + 1] = 1;
  }
  const cidToGidRef = doc.context.register(doc.context.flateStream(cidToGidBytes));

  // Per-CID advance width array `/W [ 1 [ w1 w2 ... wN ] ]`
  const widthsList = PDFArray.withContext(doc.context);
  for (const ch of cidChars) {
    widthsList.push(PDFNumber.of(estimateGlyphWidth1000(ch)));
  }
  const wArray = PDFArray.withContext(doc.context);
  wArray.push(PDFNumber.of(1));
  wArray.push(widthsList);

  const cidFontRef = doc.context.register(
    doc.context.obj({
      Type: "Font",
      Subtype: "CIDFontType2",
      BaseFont: PDFName.of("PrismOCR-GlyphLess"),
      CIDSystemInfo: doc.context.obj({
        Registry: PDFString.of("Adobe"),
        Ordering: PDFString.of("Identity"),
        Supplement: 0,
      }),
      FontDescriptor: fontDescRef,
      DW: 1000,
      W: wArray,
      CIDToGIDMap: cidToGidRef,
    }),
  );

  const toUnicodeRef = doc.context.register(
    doc.context.flateStream(buildToUnicodeCMap(cidChars)),
  );

  const type0FontRef = doc.context.register(
    doc.context.obj({
      Type: "Font",
      Subtype: "Type0",
      BaseFont: PDFName.of("PrismOCR-GlyphLess"),
      Encoding: PDFName.of("Identity-H"),
      DescendantFonts: [cidFontRef],
      ToUnicode: toUnicodeRef,
    }),
  );

  const embeddedPages: number[] = [];

  // 3. Embed invisible `3 Tr` text streams onto each target page
  for (const target of preparedTargets) {
    if (target.lines.length === 0) continue;
    const page = doc.getPage(target.pageNumber - 1);
    const cropBox = page.getCropBox();
    const mediaBox = page.getMediaBox();
    const box =
      cropBox && cropBox.width > 10 && cropBox.height > 10 ? cropBox : mediaBox;
    const rotationDeg = page.getRotation()?.angle ?? 0;

    // Ensure the page has its own mutable /Resources /Font dictionary before registering `/FPrismOCR`
    page.node.normalize();
    const resources = page.node.Resources();
    if (resources instanceof PDFDict) {
      let fontsDict = resources.lookupMaybe(PDFName.of("Font"), PDFDict);
      if (!fontsDict) {
        fontsDict = doc.context.obj({});
        resources.set(PDFName.of("Font"), fontsDict);
      }
      fontsDict.set(PRISM_OCR_FONT_NAME, type0FontRef);
    } else {
      page.node.setFontDictionary(PRISM_OCR_FONT_NAME, type0FontRef);
    }

    // Remove any previously embedded Prism OCR layer so re-running OCR never duplicates text
    const contentsVal = page.node.get(PDFName.of("Contents"));
    const contentsArr =
      contentsVal instanceof PDFRef ? doc.context.lookup(contentsVal) : contentsVal;
    let hasWrapAlready = false;
    if (contentsArr instanceof PDFArray) {
      for (let i = contentsArr.size() - 1; i >= 0; i -= 1) {
        const entry = contentsArr.get(i);
        if (isPrismOcrLayerStream(doc, entry)) {
          contentsArr.remove(i);
        } else if (isPrismWrapStream(doc, entry)) {
          hasWrapAlready = true;
        }
      }
    }

    // Isolate existing page graphics state (`q ... Q`) so leftover `cm` transforms don't shift OCR text
    if (!hasWrapAlready) {
      const startWrap = doc.context.register(
        doc.context.flateStream("q\n", { PrismOCRWrap: PDFBool.True }),
      );
      const endWrap = doc.context.register(
        doc.context.flateStream("\nQ\n", { PrismOCRWrap: PDFBool.True }),
      );
      page.node.wrapContentStreams(startWrap, endWrap);
    }

    // Build invisible `3 Tr` text operators (each line in its own `BT ... ET` block so
    // RTL / combining marks never bleed across adjacent lines in PDF.js)
    const ops: string[] = [
      `${PRISM_OCR_COMMENT_PREFIX} v1`,
      "q",
      "/PrismOCR BMC",
    ];

    let emittedLines = 0;
    for (const line of target.lines) {
      const boxW = Math.max(1, line.bbox[2] - line.bbox[0]);
      const boxH = Math.max(1, line.bbox[3] - line.bbox[1]);
      const codepoints = Array.from(line.text);

      // Vertical East Asian text column (tategaki): stack glyphs cleanly top-to-bottom down the column
      const isVerticalCjk =
        boxH > boxW * 2.2 && codepoints.length >= 2 && FULLWIDTH_GLYPH_RE.test(line.logicalText);
      if (isVerticalCjk) {
        const stepY = boxH / codepoints.length;
        for (let ci = 0; ci < codepoints.length; ci += 1) {
          const ch = codepoints[ci]!;
          const cid = charToCid.get(ch);
          if (!cid) continue;
          const charY0 = line.bbox[1] + ci * stepY;
          const charY1 = Math.min(line.bbox[3], charY0 + stepY);
          const charW1000 = Math.max(200, estimateGlyphWidth1000(ch));
          const m = computeLineTextMatrix(
            { text: ch, bbox: [line.bbox[0], charY0, line.bbox[2], charY1] },
            box,
            rotationDeg,
            charW1000 / 1000,
          );
          const hexCid = cid.toString(16).toUpperCase().padStart(4, "0");
          ops.push(
            "BT",
            "3 Tr",
            `/FPrismOCR ${formatNum(m.fontSize)} Tf`,
            `${formatNum(m.a)} ${formatNum(m.b)} ${formatNum(m.c)} ${formatNum(m.d)} ${formatNum(m.tx)} ${formatNum(m.ty)} Tm`,
            `${formatNum(m.tz)} Tz`,
            `<${hexCid}> Tj`,
            "ET",
          );
        }
        emittedLines += 1;
        continue;
      }

      let hexCids = "";
      let totalWidth1000 = 0;
      for (const ch of codepoints) {
        const cid = charToCid.get(ch);
        if (!cid) continue;
        hexCids += cid.toString(16).toUpperCase().padStart(4, "0");
        totalWidth1000 += estimateGlyphWidth1000(ch);
      }
      if (!hexCids) continue;
      if (totalWidth1000 <= 0) totalWidth1000 = 500;

      let isRtlLine = false;
      for (const ch of line.logicalText) {
        if (RTL_STRONG_RE.test(ch)) {
          isRtlLine = true;
          break;
        }
        if (isLtrStrongChar(ch)) {
          isRtlLine = false;
          break;
        }
      }
      const m = computeLineTextMatrix(line, box, rotationDeg, totalWidth1000 / 1000, isRtlLine);
      ops.push(
        "BT",
        "3 Tr",
        `/FPrismOCR ${formatNum(m.fontSize)} Tf`,
        `${formatNum(m.a)} ${formatNum(m.b)} ${formatNum(m.c)} ${formatNum(m.d)} ${formatNum(m.tx)} ${formatNum(m.ty)} Tm`,
        `${formatNum(m.tz)} Tz`,
        `<${hexCids}> Tj`,
        "ET",
      );
      emittedLines += 1;
    }

    if (emittedLines === 0) continue;

    ops.push("EMC", "Q", "");
    const ocrStreamRef = doc.context.register(
      doc.context.flateStream(ops.join("\n"), { PrismOCRLayer: PDFBool.True }),
    );
    page.node.addContentStream(ocrStreamRef);
    embeddedPages.push(target.pageNumber);
  }

  const bytes = await doc.save({ useObjectStreams: false });
  return { bytes, embeddedPages };
}
