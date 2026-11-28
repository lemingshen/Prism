import { describe, expect, it } from "vitest";
import {
  buildCustomSelectionLabel,
  buildExtractionPromptForPaper,
  buildZipArchive,
  computeCrc32,
  createEmptyExtractionHistoryStore,
  DEFAULT_EXTRACTION_COLUMNS,
  deleteExtractionHistoryEntry,
  exportExtractionTableToCsv,
  exportExtractionTableToMarkdown,
  exportExtractionTableToXlsx,
  exportLiteratureReviewToDocx,
  EXTRACTION_COLUMN_PRESETS,
  filterExtractionHistorySummaries,
  filterExtractionPapers,
  filterExtractionTableRows,
  parseExtractionHistoryStore,
  parseExtractionModelResponse,
  parseExtractionModelResponseDetailed,
  renameExtractionHistoryEntry,
  repairExtractionJson,
  selectExtractionPagesForPaper,
  selectAllVisiblePapers,
  sortExtractionHistorySummaries,
  summarizeExtractionTable,
  togglePaperSelection,
  togglePinExtractionHistoryEntry,
  upsertExtractionHistory,
} from "../../src/core/extraction";
import type { ExtractionPaperItem, ExtractionTableState } from "../../src/core/types";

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

describe("Multi-paper free selection, filtering, and research column presets", () => {
  const SAMPLE_PAPERS: ExtractionPaperItem[] = [
    {
      itemKey: "P1",
      title: "FlashAttention: Fast and Memory-Efficient Exact Attention",
      authorsSummary: "Tri Dao, Daniel Fu",
      year: "2022",
      venue: "NeurIPS",
      tags: ["attention", "gpu"],
      collectionKeys: ["COL_ROOT", "COL_LLM"],
      hasPdf: true,
      attachmentKey: "PDF1",
      isZoteroSelected: true,
    },
    {
      itemKey: "P2",
      title: "Cosmo: Contrastive Fusion Learning with Small Data",
      authorsSummary: "Xiaomin Ouyang",
      year: "2022",
      venue: "MobiCom",
      tags: ["multimodal", "har"],
      collectionKeys: ["COL_ROOT", "COL_SENSING"],
      hasPdf: true,
      attachmentKey: "PDF2",
      isActivePaper: true,
    },
    {
      itemKey: "P3",
      title: "Ring Attention with Blockwise Transformers",
      authorsSummary: "Hao Liu, Pieter Abbeel",
      year: "2023",
      venue: "ICLR",
      tags: ["attention", "long-context"],
      collectionKeys: ["COL_ROOT", "COL_LLM"],
      hasPdf: false,
      isZoteroSelected: true,
    },
  ];

  it("filters papers across hierarchical collections, Zotero selection, selected-only view, and multi-token search", () => {
    // Hierarchical parent collection matches all nested papers; child collection scopes tightly
    expect(
      filterExtractionPapers(SAMPLE_PAPERS, { scopeId: "col:COL_ROOT" }).map((p) => p.itemKey),
    ).toEqual(["P1", "P2", "P3"]);
    expect(
      filterExtractionPapers(SAMPLE_PAPERS, { scopeId: "col:COL_LLM" }).map((p) => p.itemKey),
    ).toEqual(["P1", "P3"]);

    // Zotero selection & active paper scopes
    expect(
      filterExtractionPapers(SAMPLE_PAPERS, { scopeId: "selected" }).map((p) => p.itemKey),
    ).toEqual(["P1", "P3"]);
    expect(
      filterExtractionPapers(SAMPLE_PAPERS, { scopeId: "active" }).map((p) => p.itemKey),
    ).toEqual(["P2"]);

    // Multi-token search across title, author, venue, year, and tags
    expect(
      filterExtractionPapers(SAMPLE_PAPERS, { query: "attention 2023 iclr" }).map((p) => p.itemKey),
    ).toEqual(["P3"]);
    expect(
      filterExtractionPapers(SAMPLE_PAPERS, { query: "ouyang multimodal" }).map((p) => p.itemKey),
    ).toEqual(["P2"]);

    // Selected-only tab preserves user picks across collections
    expect(
      filterExtractionPapers(SAMPLE_PAPERS, {
        selectedOnly: true,
        selectedKeys: ["P1", "P2"],
      }).map((p) => p.itemKey),
    ).toEqual(["P1", "P2"]);
  });

  it("toggles and batch-selects papers while enforcing maximum paper cap and generating clean labels", () => {
    const first = togglePaperSelection(["P1"], "P2", 2);
    expect(first).toEqual({ next: ["P1", "P2"], capped: false });

    const capped = togglePaperSelection(["P1", "P2"], "P3", 2);
    expect(capped).toEqual({ next: ["P1", "P2"], capped: true });

    const removed = togglePaperSelection(["P1", "P2"], "P1", 2);
    expect(removed).toEqual({ next: ["P2"], capped: false });

    const batch = selectAllVisiblePapers(["P1"], ["P1", "P2", "P3"], 2);
    expect(batch).toEqual({ next: ["P1", "P2"], addedCount: 1, capped: true });

    expect(buildCustomSelectionLabel(["Paper Alpha", "Paper Beta"])).toBe(
      "Paper Alpha vs. Paper Beta",
    );
    expect(buildCustomSelectionLabel(["A", "B", "C"])).toBe("3 Selected Papers");
  });

  it("provides research column presets and filters matrix rows by extracted cell values and quotes", () => {
    expect(EXTRACTION_COLUMN_PRESETS.ml.length).toBeGreaterThanOrEqual(4);
    expect(EXTRACTION_COLUMN_PRESETS.empirical.length).toBeGreaterThanOrEqual(4);
    expect(EXTRACTION_COLUMN_PRESETS.survey.length).toBeGreaterThanOrEqual(4);

    // Matches extracted cell text & verbatim quote snippet
    expect(filterExtractionTableRows(SAMPLE_TABLE.rows, SAMPLE_TABLE.columns, "SRAM-tiled")).toHaveLength(1);
    expect(filterExtractionTableRows(SAMPLE_TABLE.rows, SAMPLE_TABLE.columns, "outperforms Megatron")).toHaveLength(1);
    expect(filterExtractionTableRows(SAMPLE_TABLE.rows, SAMPLE_TABLE.columns, "nonexistent-xyz")).toHaveLength(0);
  });
});

describe("Persistent Extraction History store helpers", () => {
  it("upserts, sorts pinned-first, renames, filters, deletes, and preserves pinned entries on pruning", () => {
    const t1: ExtractionTableState = { ...SAMPLE_TABLE, id: "ext-1", updatedAt: 1000 };
    const t2: ExtractionTableState = {
      ...SAMPLE_TABLE,
      id: "ext-2",
      title: "Vision Transformers Comparison",
      sourceLabel: "ViT vs. Swin",
      updatedAt: 2000,
    };
    const t3: ExtractionTableState = {
      ...SAMPLE_TABLE,
      id: "ext-3",
      title: "Diffusion Models Review",
      sourceLabel: "DDPM vs. Flow Matching",
      updatedAt: 3000,
    };

    let store = createEmptyExtractionHistoryStore();
    store = upsertExtractionHistory(store, t1, 2);
    store = togglePinExtractionHistoryEntry(store, "ext-1");
    store = upsertExtractionHistory(store, t2, 2);
    // Adding t3 with maxEntries=2 must keep pinned ext-1 and newest ext-3, pruning unpinned ext-2
    store = upsertExtractionHistory(store, t3, 2);
    expect(store.tables.map((t) => t.id)).toEqual(["ext-3", "ext-1"]);
    expect(store.pinnedIds).toEqual(["ext-1"]);

    const summaries = sortExtractionHistorySummaries(
      store.tables.map((t) => summarizeExtractionTable(t, store.pinnedIds.includes(t.id))),
    );
    expect(summaries[0]!.id).toBe("ext-1");
    expect(summaries[0]!.pinned).toBe(true);
    expect(summaries[0]!.citationCount).toBe(3);
    expect(summaries[1]!.id).toBe("ext-3");

    // Rename & search filter
    const renamed = renameExtractionHistoryEntry(store, "ext-3", "Flow Matching Benchmark");
    expect(renamed.updated?.sourceLabel).toBe("Flow Matching Benchmark");
    store = renamed.store;
    const renamedSummaries = store.tables.map((t) =>
      summarizeExtractionTable(t, store.pinnedIds.includes(t.id)),
    );
    expect(filterExtractionHistorySummaries(renamedSummaries, "flow benchmark")).toHaveLength(1);
    expect(filterExtractionHistorySummaries(renamedSummaries, "baseline")).toHaveLength(2);

    // Delete
    store = deleteExtractionHistoryEntry(store, "ext-1");
    expect(store.tables.map((t) => t.id)).toEqual(["ext-3"]);
    expect(store.pinnedIds).toEqual([]);
  });

  it("recovers crashed running tables cleanly when parsing persisted JSON", () => {
    const raw = {
      version: 1,
      pinnedIds: ["ext-crash", "missing-id"],
      tables: [
        {
          ...SAMPLE_TABLE,
          id: "ext-crash",
          running: true,
          rows: [
            { ...SAMPLE_TABLE.rows[0]!, status: "extracting" as const },
          ],
        },
      ],
    };
    const parsed = parseExtractionHistoryStore(raw);
    expect(parsed.tables).toHaveLength(1);
    expect(parsed.tables[0]!.running).toBe(false);
    expect(parsed.tables[0]!.rows[0]!.status).toBe("error");
    expect(parsed.tables[0]!.rows[0]!.error).toBe("Interrupted");
    expect(parsed.pinnedIds).toEqual(["ext-crash"]);
  });

  it("preserves modelLabel across history summary & persisted JSON parsing", () => {
    const withModel: ExtractionTableState = {
      ...SAMPLE_TABLE,
      id: "ext-model",
      modelLabel: "Claude · Sonnet 4.6",
    };
    const summary = summarizeExtractionTable(withModel, false);
    expect(summary.modelLabel).toBe("Claude · Sonnet 4.6");

    const parsed = parseExtractionHistoryStore({
      version: 1,
      tables: [withModel],
      pinnedIds: [],
    });
    expect(parsed.tables[0]!.modelLabel).toBe("Claude · Sonnet 4.6");
  });
});

describe("Resilient JSON parsing, LaTeX repair & context-aware page selection", () => {
  it("repairs unescaped LaTeX backslashes, trailing commas, and strips <think> tags", () => {
    const raw =
      '<think>Let me analyze \\pi_0 carefully.</think>\n```json\n' +
      '{"cells":{' +
      '"dataset":{"value":"Evaluated on \\pi_0 robot tasks (\\beta=0.5, \\text{LIBERO})","pageNumber":5,"quoteSnippet":"We evaluate \\pi_0 across 12 tasks."},' +
      '"Model Architecture":{"value":"Flow-matching VLA with \\alpha-guided chunking","pageNumber":"p. 3","quoteSnippet":"Our \\alpha-guided flow policy"},' +
      '"limitations":{"value":"Not reported","pageNumber":9,"quoteSnippet":"should be omitted"},' +
      '}}\n```';

    const repaired = repairExtractionJson('{"v":"\\pi_0 and \\beta and \\frac{1}{2}",}');
    expect(() => JSON.parse(repaired)).not.toThrow();

    const res = parseExtractionModelResponseDetailed(raw, DEFAULT_EXTRACTION_COLUMNS, {
      itemKey: "P1",
      attachmentKey: "A1",
    });
    expect(res.parsedOk).toBe(true);
    expect(res.emptyResponse).toBe(false);
    expect(res.matchedColumns).toBe(3);
    expect(res.cells.dataset!.value).toContain("\\pi_0");
    expect(res.cells.dataset!.pageNumber).toBe(5);
    expect(res.cells.architecture!.value).toContain("Flow-matching VLA");
    expect(res.cells.architecture!.pageNumber).toBe(3);
    // "Not reported" cells must not keep bogus page numbers or quotes
    expect(res.cells.limitations!.value).toBe("Not reported");
    expect(res.cells.limitations!.pageNumber).toBeUndefined();
    expect(res.cells.limitations!.quoteSnippet).toBeUndefined();
  });

  it("salvages completed column entries from truncated JSON and flags empty/broken outputs as parsedOk=false", () => {
    const truncated =
      '{"cells":{"dataset":{"value":"LIBERO & SimplerEnv","pageNumber":6,"quoteSnippet":"We evaluate on LIBERO."},"architecture":{"value":"Asynchronous VLA with ';
    const partial = parseExtractionModelResponseDetailed(truncated, DEFAULT_EXTRACTION_COLUMNS, {
      itemKey: "P2",
    });
    expect(partial.parsedOk).toBe(true);
    expect(partial.recoveredFromPartial).toBe(true);
    expect(partial.cells.dataset!.value).toBe("LIBERO & SimplerEnv");
    expect(partial.cells.dataset!.pageNumber).toBe(6);

    const empty = parseExtractionModelResponseDetailed("   ", DEFAULT_EXTRACTION_COLUMNS, {
      itemKey: "P3",
    });
    expect(empty.parsedOk).toBe(false);
    expect(empty.emptyResponse).toBe(true);

    const prose = parseExtractionModelResponseDetailed(
      "Here is a summary of the paper without JSON.",
      DEFAULT_EXTRACTION_COLUMNS,
      { itemKey: "P4" },
    );
    expect(prose.parsedOk).toBe(false);
    expect(prose.emptyResponse).toBe(false);
  });

  it("selects all pages for standard conference papers and prioritizes front + limitations + relevant pages for oversized docs", () => {
    const shortPaper = Array.from({ length: 12 }, (_, i) => ({
      pageNumber: i + 1,
      text: `Page ${i + 1} content about datasets, baselines, and metrics.`.repeat(30),
    }));
    const fullSelected = selectExtractionPagesForPaper(
      shortPaper,
      "Dataset Baseline Key Metric Limitations",
      { contextWindowTokens: 128_000 },
    );
    expect(fullSelected).toHaveLength(12);

    const longBook = Array.from({ length: 30 }, (_, i) => ({
      pageNumber: i + 1,
      text:
        i === 24
          ? "Conclusion and Limitations: Our method assumes static calibration and has latency constraints.".repeat(
              40,
            )
          : i >= 26
            ? "References\n[1] Smith (2024) arXiv.\n[2] Jones (2023) NeurIPS.\n".repeat(30)
            : `Body page ${i + 1} discussing ${i === 10 ? "dataset benchmark baseline accuracy" : "background"}.`.repeat(
                50,
              ),
    }));
    const bounded = selectExtractionPagesForPaper(
      longBook,
      "dataset benchmark baseline accuracy limitations",
      { contextWindowTokens: 16_000 },
    );
    expect(bounded.length).toBeLessThanOrEqual(6);
    const pageNums = bounded.map((p) => p.pageNumber);
    expect(pageNums).toContain(1);
    expect(pageNums).toContain(2);
    expect(pageNums).toContain(25); // Limitations page preserved
    expect(pageNums).toContain(11); // High-relevance Experiments page preserved
  });
});
