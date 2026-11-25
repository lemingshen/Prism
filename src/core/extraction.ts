/**
 * Pure TypeScript Structured Research Extraction & Export Pipelines (Epic 9: FR-9.1 & FR-9.2):
 * - Extraction prompt builder & resilient per-cell JSON citation parser
 * - RFC-4180 CSV exporter (UTF-8 BOM for Excel compatibility)
 * - Zero-dependency PKZIP + valid multi-sheet Excel `.xlsx` (SpreadsheetML OOXML) builder
 * - Markdown literature review synthesis builder
 * - Zero-dependency citation-aware Microsoft Word `.docx` (WordprocessingML OOXML) builder
 *   with clickable `zotero://` / web hyperlinks, tables, headings, lists, and References
 *
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import { buildZoteroCitationUrl } from "./libraryMutations";
import {
  parseMarkdownBlocks,
  type MarkdownBlockNode,
  type MarkdownInlineNode,
} from "./markdown/parser";
import type {
  CitationAnchor,
  ExtractionCell,
  ExtractionColumn,
  ExtractionTableState,
} from "./types";

export const DEFAULT_EXTRACTION_COLUMNS: ExtractionColumn[] = [
  {
    id: "dataset",
    name: "Dataset",
    instruction: "Datasets, benchmarks, or cohorts evaluated in the study.",
  },
  {
    id: "architecture",
    name: "Model Architecture",
    instruction: "Core model, algorithm, or methodological design.",
  },
  {
    id: "baseline",
    name: "Baseline",
    instruction: "Primary baseline methods or control groups compared against.",
  },
  {
    id: "metric",
    name: "Key Metric",
    instruction: "Headline quantitative metrics and results reported.",
  },
  {
    id: "limitations",
    name: "Limitations",
    instruction: "Explicit limitations, assumptions, or threats to validity.",
  },
];

// eslint-disable-next-line no-control-regex
const XML_ILLEGAL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function escapeXml(raw: string): string {
  return raw
    .replace(XML_ILLEGAL_CHARS_RE, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ============================================================================
// Pure Minimal PKZIP Archive Builder (STORE method 0 + IEEE 802.3 CRC-32)
// Produces 100% standard `.xlsx` and `.docx` binaries with zero dependencies.
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const textEncoder = new TextEncoder();

export interface ZipEntryInput {
  path: string;
  data: Uint8Array | string;
}

export function buildZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = textEncoder.encode(entry.path);
    const dataBytes =
      typeof entry.data === "string" ? textEncoder.encode(entry.data) : entry.data;
    const crc = computeCrc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression: STORE (0)
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0x5421, true); // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // STORE
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra length
    cv.setUint16(32, 0, true); // Comment length
    cv.setUint16(34, 0, true); // Disk number
    cv.setUint16(36, 0, true); // Internal attrs
    cv.setUint32(38, 0, true); // External attrs
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralDirOffset = offset;
  let centralDirSize = 0;
  for (const part of centralParts) centralDirSize += part.length;

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // EOCD signature
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, centralDirOffset, true);
  ev.setUint16(20, 0, true);

  const totalLength = centralDirOffset + centralDirSize + eocd.length;
  const archive = new Uint8Array(totalLength);
  let pos = 0;
  for (const part of localParts) {
    archive.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    archive.set(part, pos);
    pos += part.length;
  }
  archive.set(eocd, pos);
  return archive;
}

// ============================================================================
// FR-9.1 Extraction Prompt & Structured Per-Cell Citation Parser
// ============================================================================

export function buildExtractionPromptForPaper(input: {
  paperTitle: string;
  authorsSummary?: string;
  year?: string;
  venue?: string;
  pages: Array<{ pageNumber: number; text: string }>;
  columns: ExtractionColumn[];
}): { system: string; user: string } {
  const colSpecs = input.columns
    .map((c) => `- "${c.id}" (${c.name}): ${c.instruction || c.name}`)
    .join("\n");

  const system = [
    "You are a meticulous systematic-review data extraction assistant.",
    "Extract concise, factual entries for each requested column strictly from the provided paper excerpts.",
    "For every cell, include the exact 1-based `pageNumber` and a short verbatim `quoteSnippet` (<= 160 chars) supporting the extracted value.",
    'If a field is genuinely not reported in the provided excerpts, set `value` to "Not reported".',
    "Return ONLY valid JSON matching this exact schema (no markdown commentary outside JSON):",
    '{ "cells": { "<columnId>": { "value": "concise summary", "pageNumber": 1, "quoteSnippet": "exact supporting quote" } } }',
  ].join("\n");

  const pageBlocks = input.pages
    .map((p) => `--- PAGE ${p.pageNumber} ---\n${p.text.slice(0, 6000)}`)
    .join("\n\n");

  const user = [
    `Paper: ${input.paperTitle}`,
    input.authorsSummary ? `Authors: ${input.authorsSummary}` : "",
    input.year ? `Year: ${input.year}` : "",
    input.venue ? `Venue: ${input.venue}` : "",
    "",
    "Columns to extract:",
    colSpecs,
    "",
    "Paper excerpts:",
    pageBlocks,
  ]
    .filter(Boolean)
    .join("\n");

  return { system, user };
}

export function parseExtractionModelResponse(
  rawText: string,
  columns: ExtractionColumn[],
  meta: { itemKey: string; attachmentKey?: string },
): Record<string, ExtractionCell> {
  const out: Record<string, ExtractionCell> = {};
  const trimmed = rawText.trim();

  // Extract JSON object from fenced ```json ... ``` or outermost { ... }
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidateJson = fencedMatch?.[1]?.trim() ?? (() => {
    const first = trimmed.indexOf("{");
    const last = trimmed.lastIndexOf("}");
    return first !== -1 && last > first ? trimmed.slice(first, last + 1) : trimmed;
  })();

  let parsedObj: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(candidateJson) as unknown;
    if (parsed && typeof parsed === "object") {
      const root = parsed as Record<string, unknown>;
      parsedObj =
        root.cells && typeof root.cells === "object"
          ? (root.cells as Record<string, unknown>)
          : root;
    }
  } catch {
    parsedObj = null;
  }

  for (const col of columns) {
    const rawEntry =
      parsedObj?.[col.id] ??
      parsedObj?.[col.name] ??
      parsedObj?.[col.name.toLowerCase()];

    if (typeof rawEntry === "string") {
      out[col.id] = {
        columnId: col.id,
        value: rawEntry.trim() || "Not reported",
        itemKey: meta.itemKey,
        attachmentKey: meta.attachmentKey,
      };
    } else if (rawEntry && typeof rawEntry === "object") {
      const obj = rawEntry as Record<string, unknown>;
      const val = String(obj.value ?? obj.text ?? obj.summary ?? "").trim() || "Not reported";
      const pageNum = Number(obj.pageNumber ?? obj.page);
      const quote = typeof obj.quoteSnippet === "string"
        ? obj.quoteSnippet.trim()
        : typeof obj.quote === "string"
          ? obj.quote.trim()
          : undefined;
      out[col.id] = {
        columnId: col.id,
        value: val,
        pageNumber: Number.isFinite(pageNum) && pageNum > 0 ? Math.round(pageNum) : undefined,
        quoteSnippet: quote || undefined,
        itemKey: meta.itemKey,
        attachmentKey: meta.attachmentKey,
      };
    } else {
      out[col.id] = {
        columnId: col.id,
        value: "Not reported",
        itemKey: meta.itemKey,
        attachmentKey: meta.attachmentKey,
      };
    }
  }

  return out;
}

// ============================================================================
// FR-9.2 Export Pipeline A: RFC-4180 CSV
// ============================================================================

function escapeCsvField(raw: string): string {
  const s = String(raw ?? "");
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportExtractionTableToCsv(table: ExtractionTableState): string {
  const headers = [
    "Paper",
    "Authors",
    "Year",
    "Venue",
    "DOI",
    ...table.columns.map((c) => c.name),
  ];

  const lines: string[] = [headers.map(escapeCsvField).join(",")];

  for (const row of table.rows) {
    const values = [
      row.paperTitle,
      row.authorsSummary,
      row.year ?? "",
      row.venue ?? "",
      row.doi ?? "",
      ...table.columns.map((col) => {
        const cell = row.cells[col.id];
        if (!cell) return "";
        const pageTag = cell.pageNumber ? ` [p. ${cell.pageNumber}]` : "";
        return `${cell.value}${pageTag}`;
      }),
    ];
    lines.push(values.map(escapeCsvField).join(","));
  }

  // UTF-8 BOM ensures Excel opens Unicode/CJK research titles seamlessly
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

// ============================================================================
// FR-9.2 Export Pipeline B: Native Multi-Sheet Excel `.xlsx` (OOXML)
// ============================================================================

function excelColLetter(zeroBasedCol: number): string {
  let n = zeroBasedCol + 1;
  let letters = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function buildWorksheetXml(
  rows: string[][],
  colWidths: number[],
): string {
  const colsXml = colWidths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`,
    )
    .join("");

  const rowsXml = rows
    .map((cells, rIdx) => {
      const rowNum = rIdx + 1;
      const styleIdx = rIdx === 0 ? 1 : 2;
      const cellsXml = cells
        .map((val, cIdx) => {
          const ref = `${excelColLetter(cIdx)}${rowNum}`;
          return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
        })
        .join("");
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join("");

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml}</sheetData>` +
    "</worksheet>"
  );
}

/**
 * Generates a valid two-sheet Excel `.xlsx` binary (`Extraction Matrix` + `Cell Citations`) (`FR-9.2`).
 */
export function exportExtractionTableToXlsx(table: ExtractionTableState): Uint8Array {
  const matrixRows: string[][] = [
    ["Paper", "Authors", "Year", "Venue", "DOI", ...table.columns.map((c) => c.name)],
  ];
  const citationRows: string[][] = [
    ["Paper", "Column", "Extracted Value", "Page", "Supporting Quote", "Zotero Link"],
  ];

  for (const row of table.rows) {
    matrixRows.push([
      row.paperTitle,
      row.authorsSummary,
      row.year ?? "",
      row.venue ?? "",
      row.doi ?? "",
      ...table.columns.map((col) => {
        const cell = row.cells[col.id];
        if (!cell) return "";
        return cell.pageNumber ? `${cell.value} [p. ${cell.pageNumber}]` : cell.value;
      }),
    ]);

    for (const col of table.columns) {
      const cell = row.cells[col.id];
      if (!cell || (!cell.pageNumber && !cell.quoteSnippet)) continue;
      const zoteroUrl = buildZoteroCitationUrl({
        id: `${row.itemKey}-${col.id}`,
        itemKey: row.itemKey,
        attachmentKey: row.attachmentKey,
        pageNumber: cell.pageNumber ?? 1,
        pageIndex: Math.max(0, (cell.pageNumber ?? 1) - 1),
        quoteSnippet: cell.quoteSnippet ?? "",
      });
      citationRows.push([
        row.paperTitle,
        col.name,
        cell.value,
        cell.pageNumber ? String(cell.pageNumber) : "",
        cell.quoteSnippet ?? "",
        zoteroUrl,
      ]);
    }
  }

  const sheet1Xml = buildWorksheetXml(matrixRows, [
    36,
    24,
    8,
    22,
    24,
    ...table.columns.map(() => 32),
  ]);
  const sheet2Xml = buildWorksheetXml(citationRows, [32, 18, 32, 8, 48, 44]);

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF1F2937"/><name val="Calibri"/></font>' +
    "</fonts>" +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE8EEF9"/><bgColor indexed="64"/></patternFill></fill>' +
    "</fills>" +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
    "</cellXfs>" +
    "</styleSheet>";

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    "<sheets>" +
    '<sheet name="Extraction Matrix" sheetId="1" r:id="rId1"/>' +
    '<sheet name="Cell Citations" sheetId="2" r:id="rId2"/>' +
    "</sheets>" +
    "</workbook>";

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    "</Relationships>";

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    "</Relationships>";

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    "</Types>";

  return buildZipArchive([
    { path: "[Content_Types].xml", data: contentTypesXml },
    { path: "_rels/.rels", data: rootRelsXml },
    { path: "xl/workbook.xml", data: workbookXml },
    { path: "xl/_rels/workbook.xml.rels", data: workbookRelsXml },
    { path: "xl/styles.xml", data: stylesXml },
    { path: "xl/worksheets/sheet1.xml", data: sheet1Xml },
    { path: "xl/worksheets/sheet2.xml", data: sheet2Xml },
  ]);
}

// ============================================================================
// FR-9.2 Export Pipeline C: Structured Markdown Synthesis Draft
// ============================================================================

function escapeMdCell(raw: string): string {
  return raw.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function exportExtractionTableToMarkdown(table: ExtractionTableState): {
  markdown: string;
  citations: CitationAnchor[];
} {
  const citations: CitationAnchor[] = [];
  const lines: string[] = [
    `# ${table.title}`,
    "",
    `- **Source:** ${table.sourceLabel}`,
    `- **Papers:** ${table.rows.length}`,
    `- **Generated:** ${new Date(table.updatedAt).toISOString().slice(0, 10)}`,
    "",
    "## Comparison Matrix",
    "",
  ];

  const headerCols = ["Paper", ...table.columns.map((c) => c.name)];
  lines.push(`| ${headerCols.map(escapeMdCell).join(" | ")} |`);
  lines.push(`| ${headerCols.map(() => "---").join(" | ")} |`);

  for (const row of table.rows) {
    const paperCell = `${row.paperTitle}${row.year ? ` (${row.year})` : ""}`;
    const cells = table.columns.map((col) => {
      const cell = row.cells[col.id];
      if (!cell) return "—";
      if (cell.pageNumber || cell.quoteSnippet) {
        const citIdx = citations.length + 1;
        citations.push({
          id: String(citIdx),
          itemKey: row.itemKey,
          attachmentKey: row.attachmentKey,
          pageNumber: cell.pageNumber ?? 1,
          pageIndex: Math.max(0, (cell.pageNumber ?? 1) - 1),
          quoteSnippet: cell.quoteSnippet ?? cell.value,
          paperTitle: row.paperTitle,
          label: `[${citIdx}]`,
        });
        const pageSuffix = cell.pageNumber ? ` (p. ${cell.pageNumber})` : "";
        return `${escapeMdCell(cell.value)}${pageSuffix} [${citIdx}]`;
      }
      return escapeMdCell(cell.value);
    });
    lines.push(`| ${[escapeMdCell(paperCell), ...cells].join(" | ")} |`);
  }

  if (citations.length > 0) {
    lines.push("", "## Evidence & Citations", "");
    citations.forEach((cit, idx) => {
      const href = buildZoteroCitationUrl(cit);
      lines.push(
        `${idx + 1}. **[${cit.paperTitle ?? cit.itemKey}, p. ${cit.pageNumber}](${href})** — “${cit.quoteSnippet}”`,
      );
    });
  }

  return { markdown: lines.join("\n") + "\n", citations };
}

// ============================================================================
// FR-9.2 Export Pipeline D: Citation-Aware Word `.docx` (WordprocessingML OOXML)
// ============================================================================

interface DocxRelCollector {
  nextId: number;
  rels: Array<{ id: string; target: string }>;
  addExternalLink: (url: string) => string;
}

function createRelCollector(): DocxRelCollector {
  const rels: Array<{ id: string; target: string }> = [];
  let nextId = 2; // rId1 reserved for styles.xml
  return {
    get nextId() {
      return nextId;
    },
    rels,
    addExternalLink(url: string) {
      const existing = rels.find((r) => r.target === url);
      if (existing) return existing.id;
      const id = `rId${nextId++}`;
      rels.push({ id, target: url });
      return id;
    },
  };
}

function renderRunXml(
  text: string,
  opts?: { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; linkStyle?: boolean },
): string {
  const rPr: string[] = [];
  if (opts?.bold) rPr.push("<w:b/>");
  if (opts?.italic) rPr.push("<w:i/>");
  if (opts?.strike) rPr.push("<w:strike/>");
  if (opts?.code) {
    rPr.push('<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>');
    rPr.push('<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>');
  }
  if (opts?.linkStyle) {
    rPr.push('<w:color w:val="1D4ED8"/>');
    rPr.push('<w:u w:val="single"/>');
  }
  const rPrXml = rPr.length > 0 ? `<w:rPr>${rPr.join("")}</w:rPr>` : "";
  return `<w:r>${rPrXml}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function renderInlineNodesToDocxRuns(
  nodes: MarkdownInlineNode[],
  rels: DocxRelCollector,
  inherit: { bold?: boolean; italic?: boolean; strike?: boolean } = {},
): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
          return renderRunXml(node.value, inherit);
        case "br":
          return "<w:r><w:br/></w:r>";
        case "strong":
          return renderInlineNodesToDocxRuns(node.children, rels, { ...inherit, bold: true });
        case "em":
          return renderInlineNodesToDocxRuns(node.children, rels, { ...inherit, italic: true });
        case "del":
          return renderInlineNodesToDocxRuns(node.children, rels, { ...inherit, strike: true });
        case "code":
          return renderRunXml(node.value, { ...inherit, code: true });
        case "math_inline":
          return renderRunXml(`$${node.latex}$`, { ...inherit, italic: true });
        case "link": {
          if (/^(https?:\/\/|zotero:\/\/|mailto:)/i.test(node.href)) {
            const rid = rels.addExternalLink(node.href);
            return `<w:hyperlink r:id="${rid}">${renderRunXml(node.label, { ...inherit, linkStyle: true })}</w:hyperlink>`;
          }
          return renderRunXml(node.label, inherit);
        }
        case "image":
          return renderRunXml(`[Figure: ${node.alt || "Embedded image"}]`, { italic: true });
        case "citation": {
          if (node.citation) {
            const href = buildZoteroCitationUrl(node.citation);
            const rid = rels.addExternalLink(href);
            const display = node.label.startsWith("[") ? node.label : `[${node.label}]`;
            return `<w:hyperlink r:id="${rid}">${renderRunXml(display, { ...inherit, bold: true, linkStyle: true })}</w:hyperlink>`;
          }
          return renderRunXml(node.label, { ...inherit, bold: true });
        }
      }
    })
    .join("");
}

function renderBlocksToDocxXml(blocks: MarkdownBlockNode[], rels: DocxRelCollector): string {
  const parts: string[] = [];

  for (const block of blocks) {
    switch (block.type) {
      case "heading": {
        const level = Math.min(3, Math.max(1, block.level));
        const runs = renderInlineNodesToDocxRuns(block.children, rels, { bold: true });
        parts.push(`<w:p><w:pPr><w:pStyle w:val="Heading${level}"/></w:pPr>${runs}</w:p>`);
        break;
      }
      case "paragraph": {
        const runs = renderInlineNodesToDocxRuns(block.children, rels);
        parts.push(`<w:p>${runs}</w:p>`);
        break;
      }
      case "math_block": {
        parts.push(
          `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${renderRunXml(`$$${block.latex}$$`, { italic: true })}</w:p>`,
        );
        break;
      }
      case "code": {
        const lines = block.code.split("\n");
        const runs = lines
          .map((line, i) => (i > 0 ? `<w:r><w:br/></w:r>` : "") + renderRunXml(line, { code: true }))
          .join("");
        parts.push(`<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/></w:pPr>${runs}</w:p>`);
        break;
      }
      case "blockquote": {
        const inner = renderBlocksToDocxXml(block.blocks, rels);
        parts.push(inner);
        break;
      }
      case "list": {
        block.items.forEach((item, idx) => {
          const bullet = block.ordered
            ? `${idx + 1}. `
            : typeof item.checked === "boolean"
              ? item.checked
                ? "☑ "
                : "☐ "
              : "• ";
          const runs =
            renderRunXml(bullet, { bold: true }) + renderInlineNodesToDocxRuns(item.children, rels);
          parts.push(`<w:p><w:pPr><w:ind w:left="360"/></w:pPr>${runs}</w:p>`);
        });
        break;
      }
      case "table": {
        const borderXml =
          '<w:tblBorders>' +
          '<w:top w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>' +
          '<w:left w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>' +
          '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>' +
          '<w:right w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/>' +
          '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/>' +
          '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/>' +
          "</w:tblBorders>";

        const headerCells = block.headers
          .map(
            (cellNodes) =>
              `<w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="E8EEF9"/></w:tcPr><w:p>${renderInlineNodesToDocxRuns(
                cellNodes,
                rels,
                { bold: true },
              )}</w:p></w:tc>`,
          )
          .join("");
        const bodyRows = block.rows
          .map(
            (row) =>
              `<w:tr>${row
                .map(
                  (cellNodes) =>
                    `<w:tc><w:p>${renderInlineNodesToDocxRuns(cellNodes, rels)}</w:p></w:tc>`,
                )
                .join("")}</w:tr>`,
          )
          .join("");

        parts.push(
          `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${borderXml}</w:tblPr><w:tr>${headerCells}</w:tr>${bodyRows}</w:tbl>`,
        );
        break;
      }
      case "hr": {
        parts.push(
          '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="D1D5DB"/></w:pBdr></w:pPr></w:p>',
        );
        break;
      }
    }
  }

  return parts.join("");
}

/**
 * Generates a valid, citation-aware Microsoft Word `.docx` binary from Markdown + CitationAnchors (`FR-9.2`).
 */
export function exportLiteratureReviewToDocx(
  markdown: string,
  options?: { title?: string; citations?: CitationAnchor[] },
): Uint8Array {
  const citations = options?.citations ?? [];
  const blocks = parseMarkdownBlocks(markdown, citations);
  const rels = createRelCollector();

  const bodyParts: string[] = [];
  const trimmedTitle = options?.title?.trim();
  const startsWithHeading = blocks[0]?.type === "heading";
  if (trimmedTitle && !startsWithHeading) {
    bodyParts.push(
      `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${renderRunXml(trimmedTitle, { bold: true })}</w:p>`,
    );
  }

  bodyParts.push(renderBlocksToDocxXml(blocks, rels));

  if (citations.length > 0 && !/##\s+(?:References|Evidence & Citations)/i.test(markdown)) {
    bodyParts.push(
      `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr>${renderRunXml("References", { bold: true })}</w:p>`,
    );
    citations.forEach((cit, idx) => {
      const href = buildZoteroCitationUrl(cit);
      const rid = rels.addExternalLink(href);
      const label = `${idx + 1}. ${cit.paperTitle ?? `Item ${cit.itemKey}`}, p. ${cit.pageNumber}`;
      const quote = cit.quoteSnippet ? ` — “${cit.quoteSnippet.slice(0, 220)}”` : "";
      bodyParts.push(
        `<w:p><w:hyperlink r:id="${rid}">${renderRunXml(label, { bold: true, linkStyle: true })}</w:hyperlink>${renderRunXml(quote)}</w:p>`,
      );
    });
  }

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<w:body>${bodyParts.join("")}<w:sectPr/></w:body>` +
    "</w:document>";

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:color w:val="111827"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="1F2937"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="23"/><w:color w:val="374151"/></w:rPr></w:style>' +
    "</w:styles>";

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    rels.rels
      .map(
        (rel) =>
          `<Relationship Id="${rel.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(rel.target)}" TargetMode="External"/>`,
      )
      .join("") +
    "</Relationships>";

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    "</Relationships>";

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    "</Types>";

  return buildZipArchive([
    { path: "[Content_Types].xml", data: contentTypesXml },
    { path: "_rels/.rels", data: rootRelsXml },
    { path: "word/document.xml", data: documentXml },
    { path: "word/_rels/document.xml.rels", data: docRelsXml },
    { path: "word/styles.xml", data: stylesXml },
  ]);
}
