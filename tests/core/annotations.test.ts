import { describe, expect, it } from "vitest";
import {
  buildZoteroSortIndex,
  computePdfRectsFromTextItems,
  filterAndRankAnnotations,
  getAnnotationColorName,
  mergePdfRects,
  normalizeAnnotationColor,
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
});
