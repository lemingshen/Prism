import { describe, expect, it } from "vitest";
import {
  buildExtractionPromptForPaper,
  buildZipArchive,
  computeCrc32,
  DEFAULT_EXTRACTION_COLUMNS,
  exportExtractionTableToCsv,
  exportExtractionTableToMarkdown,
  exportExtractionTableToXlsx,
  exportLiteratureReviewToDocx,
  parseExtractionModelResponse,
} from "../../src/core/extraction";
import type { ExtractionTableState } from "../../src/core/types";

const decoder = new TextDecoder();

function readZipEntryTexts(zipBytes: Uint8Array): Map<string, string> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const files = new Map<string, string>();
  let offset = 0;

  while (offset + 30 <= zipBytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const crcStored = view.getUint32(offset + 14, true);

    const name = decoder.decode(zipBytes.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const dataSlice = zipBytes.subarray(dataStart, dataStart + compSize);
    expect(computeCrc32(dataSlice)).toBe(crcStored);
    files.set(name, decoder.decode(dataSlice));
    offset = dataStart + compSize;
  }

  return files;
}

const SAMPLE_TABLE: ExtractionTableState = {
  id: "ext-1",
  title: "Efficient Attention Review",
  sourceLabel: "Collection: Efficiency",
  columns: DEFAULT_EXTRACTION_COLUMNS.slice(0, 3),
  rows: [
    {
      itemKey: "PAPER1",
      attachmentKey: "PDF1",
      paperTitle: 'FlashAttention: "Fast" Exact Attention',
      authorsSummary: "Tri Dao, Daniel Fu",
      year: "2022",
      venue: "NeurIPS",
      doi: "10.48550/arXiv.2205.14135",
      status: "done",
      cells: {
        dataset: {
          columnId: "dataset",
          value: "GPT-2, BERT, Long Range Arena",
          pageNumber: 6,
          quoteSnippet: "We evaluate FlashAttention on GPT-2 and Long Range Arena.",
          itemKey: "PAPER1",
          attachmentKey: "PDF1",
        },
        architecture: {
          columnId: "architecture",
          value: "IO-aware SRAM-tiled exact attention",
          pageNumber: 3,
          quoteSnippet: "We split Q, K, V into blocks and load them into fast on-chip SRAM.",
          itemKey: "PAPER1",
          attachmentKey: "PDF1",
        },
        baseline: {
          columnId: "baseline",
          value: "Standard PyTorch & Megatron-LM attention",
          pageNumber: 7,
          quoteSnippet: "FlashAttention outperforms Megatron-LM by 15%.",
          itemKey: "PAPER1",
          attachmentKey: "PDF1",
        },
      },
    },
  ],
  running: false,
  completedCount: 1,
  totalCount: 1,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
};

describe("Research Extraction Table prompt & response parsing (FR-9.1)", () => {
  it("builds structured extraction prompts and parses fenced JSON with per-cell page citations", () => {
    const prompt = buildExtractionPromptForPaper({
      paperTitle: "FlashAttention",
      authorsSummary: "Tri Dao",
      year: "2022",
      pages: [{ pageNumber: 3, text: "We use IO-aware tiling in SRAM." }],
      columns: DEFAULT_EXTRACTION_COLUMNS.slice(0, 2),
    });
    expect(prompt.system).toContain("pageNumber");
    expect(prompt.user).toContain("--- PAGE 3 ---");

    const parsed = parseExtractionModelResponse(
      '```json\n{"cells":{"dataset":{"value":"WikiText-103","pageNumber":6,"quoteSnippet":"Trained on WikiText-103."},"architecture":{"value":"Tiled attention","pageNumber":3,"quoteSnippet":"IO-aware tiling"}}}\n```',
      DEFAULT_EXTRACTION_COLUMNS.slice(0, 2),
      { itemKey: "P1", attachmentKey: "A1" },
    );
    expect(parsed.dataset!.value).toBe("WikiText-103");
    expect(parsed.dataset!.pageNumber).toBe(6);
    expect(parsed.architecture!.quoteSnippet).toBe("IO-aware tiling");
  });
});

describe("Export Pipelines: CSV, Excel .xlsx, Markdown, and citation-aware Word .docx (FR-9.2)", () => {
  it("generates RFC-4180 CSV with UTF-8 BOM, escaped quotes/commas, and page citations", () => {
    const csv = exportExtractionTableToCsv(SAMPLE_TABLE);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"FlashAttention: ""Fast"" Exact Attention"');
    expect(csv).toContain('"GPT-2, BERT, Long Range Arena [p. 6]"');
  });

  it("produces a valid PKZIP two-sheet Excel .xlsx workbook with CRC-32 integrity", () => {
    const zip = buildZipArchive([{ path: "hello.txt", data: "world" }]);
    expect(readZipEntryTexts(zip).get("hello.txt")).toBe("world");

    const xlsx = exportExtractionTableToXlsx(SAMPLE_TABLE);
    const entries = readZipEntryTexts(xlsx);

    expect(entries.has("[Content_Types].xml")).toBe(true);
    expect(entries.has("xl/workbook.xml")).toBe(true);
    expect(entries.get("xl/workbook.xml")).toContain("Extraction Matrix");
    expect(entries.get("xl/workbook.xml")).toContain("Cell Citations");
    expect(entries.get("xl/worksheets/sheet1.xml")).toContain("IO-aware SRAM-tiled exact attention [p. 3]");
    expect(entries.get("xl/worksheets/sheet2.xml")).toContain(
      "zotero://open-pdf/library/items/PDF1?page=3",
    );
  });

  it("exports Markdown synthesis tables and valid citation-aware Word .docx with zotero:// hyperlinks", () => {
    const { markdown, citations } = exportExtractionTableToMarkdown(SAMPLE_TABLE);
    expect(markdown).toContain("## Comparison Matrix");
    expect(markdown).toContain("zotero://open-pdf/library/items/PDF1?page=6");
    expect(citations).toHaveLength(3);

    const docx = exportLiteratureReviewToDocx(markdown, {
      title: SAMPLE_TABLE.title,
      citations,
    });
    const entries = readZipEntryTexts(docx);

    expect(entries.has("[Content_Types].xml")).toBe(true);
    expect(entries.has("word/document.xml")).toBe(true);
    expect(entries.has("word/styles.xml")).toBe(true);
    expect(entries.has("word/_rels/document.xml.rels")).toBe(true);

    const docXml = entries.get("word/document.xml")!;
    const relsXml = entries.get("word/_rels/document.xml.rels")!;
    expect(docXml).toContain("<w:tbl>");
    expect(docXml).toContain("<w:hyperlink");
    expect(relsXml).toContain("zotero://open-pdf/library/items/PDF1?page=3");
  });

  it("strips XML 1.0 illegal control characters from extracted PDF text in .xlsx and .docx exports", () => {
    const dirtyTable: ExtractionTableState = {
      ...SAMPLE_TABLE,
      title: "Dirty\u0000\u0007Title\u000BTest",
      rows: [
        {
          ...SAMPLE_TABLE.rows[0]!,
          paperTitle: "PDF\u0008Ligature\u001FTitle",
        },
      ],
    };
    const hasIllegalControl = (s: string) =>
      Array.from(s).some((ch) => {
        const code = ch.charCodeAt(0);
        return (
          (code >= 0x00 && code <= 0x08) ||
          code === 0x0b ||
          code === 0x0c ||
          (code >= 0x0e && code <= 0x1f)
        );
      });

    const xlsx = exportExtractionTableToXlsx(dirtyTable);
    const sheetXml = readZipEntryTexts(xlsx).get("xl/worksheets/sheet1.xml")!;
    expect(sheetXml).toContain("PDFLigatureTitle");
    expect(hasIllegalControl(sheetXml)).toBe(false);

    const docx = exportLiteratureReviewToDocx("Summary with \u0007bell\u0000 and [link](zotero://open-pdf/library/items/PDF1?page=2)", {
      title: dirtyTable.title,
    });
    const docXml = readZipEntryTexts(docx).get("word/document.xml")!;
    const relsXml = readZipEntryTexts(docx).get("word/_rels/document.xml.rels")!;
    expect(hasIllegalControl(docXml)).toBe(false);
    expect(relsXml).toContain("zotero://open-pdf/library/items/PDF1?page=2");
  });
});
