import { describe, expect, it } from "vitest";
import {
  buildZoteroSortIndex,
  computePdfRectsFromTextItems,
  filterAndRankAnnotations,
  getAnnotationColorName,
  mergePdfRects,
  normalizeAnnotationColor,
  reconstructPageTextFromPdfItems,
  type PdfTextItemLike,
} from "../../src/core/annotations";
import type { AnnotationSearchResult } from "../../src/core/types";

describe("Zotero annotation color normalization (FR-5.1)", () => {
  it("maps canonical hex values, English aliases, and Chinese aliases to Zotero palette colors", () => {
    expect(normalizeAnnotationColor("yellow")).toEqual({ hex: "#ffd400", name: "Yellow" });
    expect(normalizeAnnotationColor("BLUE")).toEqual({ hex: "#2ea8e5", name: "Blue" });
    expect(normalizeAnnotationColor("crimson")).toEqual({ hex: "#ff6666", name: "Red" });
    expect(normalizeAnnotationColor("绿色")).toEqual({ hex: "#5fb236", name: "Green" });
    expect(normalizeAnnotationColor("#a28ae5")).toEqual({ hex: "#a28ae5", name: "Purple" });
    expect(normalizeAnnotationColor("pink")).toEqual({ hex: "#e56eee", name: "Magenta" });
    expect(normalizeAnnotationColor("grey")).toEqual({ hex: "#aaaaaa", name: "Gray" });
  });

  it("preserves custom 6-digit hex colors and falls back to Yellow for unknown inputs", () => {
    expect(normalizeAnnotationColor("#12ab34")).toEqual({ hex: "#12ab34", name: "#12AB34" });
    expect(normalizeAnnotationColor("")).toEqual({ hex: "#ffd400", name: "Yellow" });
    expect(normalizeAnnotationColor("not-a-color")).toEqual({ hex: "#ffd400", name: "Yellow" });
    expect(getAnnotationColorName("#2ea8e5")).toBe("Blue");
  });
});

describe("PDF user-space coordinate calculation & merging (FR-5.1)", () => {
  it("merges adjacent same-line PDF rects and orders multi-line rects top-to-bottom", () => {
    const merged = mergePdfRects([
      [72, 600, 180, 612], // lower line
      [184, 600, 310, 612], // same lower line, within gap tolerance
      [72, 620, 210, 632], // upper line (larger PDF y)
      [216, 620, 350, 632], // same upper line
    ]);

    expect(merged).toEqual([
      [72, 620, 350, 632],
      [72, 600, 310, 612],
    ]);
  });

  it("formats canonical zero-padded Zotero sortIndex strings", () => {
    expect(buildZoteroSortIndex(3, 142, 88.6)).toBe("00003|000142|00089");
    expect(buildZoteroSortIndex(0, 0, 0)).toBe("00000|000000|00000");
  });

  it("interpolates sub-range x1/x2 when quote matches inside a single long PDF text span", () => {
    const items: PdfTextItemLike[] = [
      {
        str: "The quick brown fox jumps over the lazy dog.",
        transform: [10, 0, 0, 10, 100, 700],
        width: 220,
        height: 10,
      },
    ];

    const res = computePdfRectsFromTextItems("brown fox", items, 2, 792);
    expect(res).not.toBeNull();
    expect(res!.rects).toHaveLength(1);
    const [x1, y1, x2, y2] = res!.rects[0]!;
    expect(x1).toBeGreaterThan(140);
    expect(x2).toBeLessThan(205);
    expect(x2).toBeGreaterThan(x1);
    expect(y1).toBeCloseTo(697.8, 1);
    expect(y2).toBeCloseTo(709.4, 1);
    expect(res!.sortIndex.startsWith("00002|000000|")).toBe(true);
    expect(res!.confidence).toBeGreaterThanOrEqual(0.9);
  });

  it("produces multi-line merged rects across line-wrapped PDF.js text spans", () => {
    const items: PdfTextItemLike[] = [
      { str: "Introduction:", transform: [10, 0, 0, 10, 72, 720], width: 65, height: 10 },
      {
        str: "Transformer models achieve strong",
        transform: [10, 0, 0, 10, 72, 700],
        width: 180,
        height: 10,
      },
      {
        str: "results on translation benchmarks",
        transform: [10, 0, 0, 10, 256, 700],
        width: 170,
        height: 10,
      },
      {
        str: "without recurrence or convolutions.",
        transform: [10, 0, 0, 10, 72, 684],
        width: 190,
        height: 10,
      },
    ];

    const res = computePdfRectsFromTextItems(
      "Transformer models achieve strong results on translation benchmarks without recurrence or convolutions.",
      items,
      0,
      792,
    );

    expect(res).not.toBeNull();
    expect(res!.rects).toHaveLength(2);
    // Line 1 merged from 72..426
    expect(res!.rects[0]![0]).toBe(72);
    expect(res!.rects[0]![2]).toBe(426);
    // Line 2 from 72..262
    expect(res!.rects[1]![0]).toBe(72);
    expect(res!.rects[1]![2]).toBe(262);
    // Character offset skips "Introduction:" (13 chars)
    expect(res!.sortIndex.startsWith("00000|000013|")).toBe(true);
  });

  it("matches kerning-split LaTeX/ACM text items and trims start/end of multi-span sentences accurately", () => {
    // Models Linux Libertine / ACM acmart PDF.js getTextContent() kerning splits (`U`+`nlike`, `F`+`edConv`, `decom-`+`pression`)
    const items: PdfTextItemLike[] = [
      { str: "Prior work is slow. ", transform: [9, 0, 0, 9, 54, 520], width: 85, height: 9 },
      { str: "U", transform: [9, 0, 0, 9, 139, 520], width: 6.5, height: 9 },
      { str: "nlike traditional", transform: [9, 0, 0, 9, 145.2, 520], width: 72, height: 9, hasEOL: true },
      { str: "", transform: [9, 0, 0, 9, 217, 520], width: 0, height: 9, hasEOL: true },
      { str: "compression methods, the compressed models in ", transform: [9, 0, 0, 9, 54, 509], width: 190, height: 9 },
      { str: "F", transform: [9, 0, 0, 9, 244, 509], width: 5.2, height: 9 },
      { str: "edConv", transform: [9, 0, 0, 9, 249.0, 509], width: 32, height: 9, hasEOL: true },
      {
        str: "can be directly trained on clients without decom-",
        transform: [9, 0, 0, 9, 54, 498],
        width: 220,
        height: 9,
        hasEOL: true,
      },
      {
        str: "pression. Next sentence starts here.",
        transform: new Float32Array([9, 0, 0, 9, 54, 487]),
        width: 160,
        height: 9,
      },
    ];

    const res = computePdfRectsFromTextItems(
      "Unlike traditional compression methods, the compressed models in FedConv can be directly trained on clients without decompression.",
      items,
      0,
      792,
    );

    expect(res).not.toBeNull();
    expect(res!.confidence).toBeGreaterThanOrEqual(0.95);
    expect(res!.rects).toHaveLength(4);
    // First line should start right at `U` (x=139), NOT at `Prior work is slow.` (x=54)
    expect(res!.rects[0]![0]).toBeCloseTo(139, 1);
    // Last line should stop right after `pression.` (~9/36 of 160pt ≈ 40pt -> x2 ≈ 94pt), NOT span the entire 214pt line
    expect(res!.rects[3]![0]).toBe(54);
    expect(res!.rects[3]![2]).toBeLessThan(110);
    expect(res!.rects[3]![2]).toBeGreaterThan(85);
  });

  it("keeps two-column rects separated across column gutters and merges superscripts transitively", () => {
    const merged = mergePdfRects([
      [54, 500, 180, 510], // left column line
      [184, 502.5, 198, 511], // superscript citation `[12]` on same left-column line
      [201, 500, 290, 510], // rest of left column line
      [318, 500, 550, 510], // right column at same y (28pt gutter > 12pt)
    ]);

    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual([54, 500, 290, 511]);
    expect(merged[1]).toEqual([318, 500, 550, 510]);
  });

  it("reconstructs clean paragraph-structured PDF text without kerning spaces and with indented paragraph breaks", () => {
    const items: PdfTextItemLike[] = [
      // Section heading (larger font size)
      { str: "1 INTRODUCTION", transform: [12, 0, 0, 12, 54, 540], width: 110, height: 12, hasEOL: true },
      // Paragraph 1 (left column margin x=54, kerning split `F`+`edConv`, hyphenated wrap `decom-`+`pression`)
      { str: "F", transform: [9, 0, 0, 9, 54, 520], width: 5.2, height: 9 },
      { str: "edConv enables heterogeneous clients to train", transform: [9, 0, 0, 9, 59.0, 520], width: 220, height: 9, hasEOL: true },
      { str: "compressed models without client decom-", transform: [9, 0, 0, 9, 54, 509], width: 210, height: 9, hasEOL: true },
      { str: "pression in federated learning.", transform: [9, 0, 0, 9, 54, 498], width: 150, height: 9, hasEOL: true },
      // Paragraph 2 (ACM style: same 11pt leading, indented by 10pt at x=64!)
      { str: "U", transform: [9, 0, 0, 9, 64, 487], width: 6.2, height: 9 },
      { str: "nlike traditional parameter sharing,", transform: [9, 0, 0, 9, 70.0, 487], width: 170, height: 9, hasEOL: true },
      { str: "clients retain full representation power", transform: [9, 0, 0, 9, 54, 476], width: 195, height: 9, hasEOL: true },
      // Seamless continuation at top of right column (x=318, y=700, starts lowercase after non-terminal prev line)
      { str: "across diverse mobile hardware.", transform: [9, 0, 0, 9, 318, 700], width: 155, height: 9, hasEOL: true },
    ];

    const text = reconstructPageTextFromPdfItems(items);
    const paragraphs = text.split("\n\n");
    expect(paragraphs).toHaveLength(3);
    expect(paragraphs[0]).toBe("1 INTRODUCTION");
    expect(paragraphs[1]).toBe(
      "FedConv enables heterogeneous clients to train compressed models without client decompression in federated learning.",
    );
    expect(paragraphs[2]).toBe(
      "Unlike traditional parameter sharing, clients retain full representation power across diverse mobile hardware.",
    );
  });
});

describe("Library-wide multi-facet annotation search (FR-5.2)", () => {
  const sampleRecords: AnnotationSearchResult[] = [
    {
      annotationKey: "ANN1",
      itemKey: "PAPER1",
      attachmentKey: "PDF1",
      paperTitle: "Attention Is All You Need",
      authorsSummary: "Ashish Vaswani, Noam Shazeer",
      year: "2017",
      collectionKeys: ["COL_NLP", "COL_CORE"],
      annotationType: "highlight",
      color: "#ffd400",
      colorName: "Yellow",
      pageNumber: 2,
      pageIndex: 1,
      text: "Self-attention relates different positions of a single sequence.",
      comment: "Core key finding on attention complexity",
      tags: ["key-finding", "architecture"],
      dateModified: "2026-03-10T12:00:00Z",
    },
    {
      annotationKey: "ANN2",
      itemKey: "PAPER2",
      attachmentKey: "PDF2",
      paperTitle: "LoRA: Low-Rank Adaptation",
      authorsSummary: "Edward Hu, Yelong Shen",
      year: "2021",
      collectionKeys: ["COL_EFFICIENCY"],
      annotationType: "underline",
      color: "#2ea8e5",
      colorName: "Blue",
      pageNumber: 4,
      pageIndex: 3,
      text: "We freeze pretrained model weights and inject trainable rank decomposition matrices.",
      comment: "Adapter methodology details",
      tags: ["method", "peft"],
      dateModified: "2026-04-02T09:30:00Z",
    },
    {
      annotationKey: "ANN3",
      itemKey: "PAPER1",
      attachmentKey: "PDF1",
      paperTitle: "Attention Is All You Need",
      authorsSummary: "Ashish Vaswani, Noam Shazeer",
      year: "2017",
      collectionKeys: ["COL_NLP", "COL_CORE"],
      annotationType: "note",
      color: "#ff6666",
      colorName: "Red",
      pageNumber: 8,
      pageIndex: 7,
      text: "Quadratic memory growth with sequence length.",
      comment: "Major limitation for long documents",
      tags: ["limitation"],
      dateModified: "2026-05-15T18:45:00Z",
    },
    {
      annotationKey: "ANN4",
      itemKey: "PAPER3",
      attachmentKey: "PDF3",
      paperTitle: "FlashAttention",
      authorsSummary: "Tri Dao, Daniel Fu",
      year: "2022",
      collectionKeys: ["COL_EFFICIENCY"],
      annotationType: "image",
      color: "#5fb236",
      colorName: "Green",
      pageNumber: 5,
      pageIndex: 4,
      text: "",
      comment: "IO-aware tiling diagram for SRAM",
      tags: ["figure", "hardware"],
      dateModified: "2026-06-01T10:00:00Z",
    },
  ];

  it("filters by highlight color name or hex", () => {
    expect(filterAndRankAnnotations(sampleRecords, { color: "blue" }).map((r) => r.annotationKey)).toEqual([
      "ANN2",
    ]);
    expect(filterAndRankAnnotations(sampleRecords, { color: "#ff6666" }).map((r) => r.annotationKey)).toEqual([
      "ANN3",
    ]);
  });

  it("filters by annotation type (highlight, underline, image, note)", () => {
    expect(
      filterAndRankAnnotations(sampleRecords, { annotationType: "image" }).map((r) => r.annotationKey),
    ).toEqual(["ANN4"]);
    expect(
      filterAndRankAnnotations(sampleRecords, { annotationType: "underline" }).map(
        (r) => r.annotationKey,
      ),
    ).toEqual(["ANN2"]);
  });

  it("filters by comment, tag, author, collection, itemKey, and date range", () => {
    expect(
      filterAndRankAnnotations(sampleRecords, { comment: "tiling" }).map((r) => r.annotationKey),
    ).toEqual(["ANN4"]);
    expect(
      filterAndRankAnnotations(sampleRecords, { tag: "#limitation" }).map((r) => r.annotationKey),
    ).toEqual(["ANN3"]);
    expect(
      filterAndRankAnnotations(sampleRecords, { author: "vaswani" }).map((r) => r.annotationKey),
    ).toEqual(["ANN3", "ANN1"]);
    expect(
      filterAndRankAnnotations(sampleRecords, { collectionKey: "COL_EFFICIENCY" }).map(
        (r) => r.annotationKey,
      ),
    ).toEqual(["ANN4", "ANN2"]);
    expect(
      filterAndRankAnnotations(sampleRecords, {
        dateFrom: "2026-04-01",
        dateTo: "2026-05-20",
      }).map((r) => r.annotationKey),
    ).toEqual(["ANN3", "ANN2"]);
  });

  it("ranks direct highlighted text matches above title/comment matches across combined filters", () => {
    const matches = filterAndRankAnnotations(sampleRecords, {
      text: "attention",
      collectionKey: "COL_NLP",
    });
    expect(matches.map((r) => r.annotationKey)).toEqual(["ANN1", "ANN3"]);
  });

  it("sorts paper-scoped browsing in reading order and supports >120 annotations without silent truncation", () => {
    const manyRecords: AnnotationSearchResult[] = Array.from({ length: 145 }, (_, idx) => ({
      annotationKey: `A${idx}`,
      itemKey: "OPEN_PAPER",
      attachmentKey: "OPEN_PDF",
      paperTitle: "Heavily Annotated Paper",
      authorsSummary: "Author A",
      collectionKeys: [],
      annotationType: "highlight",
      color: "#ffd400",
      colorName: "Yellow",
      pageNumber: (145 - idx), // intentionally inserted in reverse page order
      pageIndex: (144 - idx),
      sortIndex: `${String(144 - idx).padStart(5, "0")}|000000|00100`,
      text: `Highlight number ${idx}`,
      comment: "",
      tags: [],
      dateModified: "2026-05-01T00:00:00Z",
    }));

    const results = filterAndRankAnnotations(manyRecords, {
      itemKey: "OPEN_PAPER",
      limit: 500,
    });
    expect(results).toHaveLength(145);
    expect(results[0]?.pageNumber).toBe(1);
    expect(results[144]?.pageNumber).toBe(145);
  });
});
