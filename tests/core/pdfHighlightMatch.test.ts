import { describe, expect, it } from "vitest";
import {
  computeCenteredScrollTarget,
  matchQuoteToTextSpans,
  mergeLineRects,
  type TextLayerSpan,
} from "../../src/core/pdfHighlightMatch";
import { executeComputeRequest } from "../../src/worker/computeWorker";

describe("PDF text-to-citation span matching & rect merging (FR-4.3 & NFR-4)", () => {
  it("matches exact quotes across hyphenated line wraps and ligatures", () => {
    const spans: TextLayerSpan[] = [
      { index: 0, text: "We introduce a scalable multi-head self-" },
      { index: 1, text: "attention mechanism that achieves signiﬁcant" },
      { index: 2, text: "gains in ﬂexibility across translation tasks." },
    ];

    const match = matchQuoteToTextSpans(
      "self-attention mechanism that achieves significant gains in flexibility",
      spans,
    );
    expect(match).not.toBeNull();
    expect(match!.confidence).toBe(1);
    expect(match!.matchedSpanIndices).toEqual([0, 1, 2]);

    const dehyphenMatch = matchQuoteToTextSpans(
      "representation learning across domains",
      [
        { index: 0, text: "Effective representation learn-" },
        { index: 1, text: "ing across domains improves accuracy." },
      ],
    );
    expect(dehyphenMatch).not.toBeNull();
    expect(dehyphenMatch!.confidence).toBe(1);
    expect(dehyphenMatch!.matchedSpanIndices).toEqual([0, 1]);
  });

  it("matches elided quotes split on ellipses (… or ...)", () => {
    const spans: TextLayerSpan[] = [
      { index: 0, text: "Table 2 summarizes the ablation results on WMT14." },
      { index: 1, text: "Removing positional encodings degrades BLEU severely." },
      { index: 2, text: "Label smoothing improves generalization across seeds." },
    ];

    const match = matchQuoteToTextSpans(
      "Table 2 summarizes the ablation results … Label smoothing improves generalization",
      spans,
    );
    expect(match).not.toBeNull();
    expect(match!.matchedSpanIndices).toEqual([0, 2]);
    expect(match!.confidence).toBeGreaterThanOrEqual(0.85);
  });

  it("falls back to sliding-window fuzzy overlap when symbols/math differ slightly", () => {
    const spans: TextLayerSpan[] = [
      { index: 0, text: "Background introduction." },
      { index: 1, text: "Our scaled dot product attention divides queries by square root of dk." },
      { index: 2, text: "This prevents softmax saturation during backpropagation." },
    ];

    const match = matchQuoteToTextSpans(
      "scaled dot-product attention divides queries by sqrt dk preventing saturation",
      spans,
    );
    expect(match).not.toBeNull();
    expect(match!.matchedSpanIndices).toContain(1);
    expect(match!.confidence).toBeGreaterThan(0.5);
  });

  it("merges adjacent same-line bounding rectangles while preserving separate lines", () => {
    const merged = mergeLineRects([
      { left: 100, top: 200, width: 60, height: 14 },
      { left: 165, top: 201, width: 80, height: 13 }, // same line within gap tolerance
      { left: 100, top: 222, width: 120, height: 14 }, // next line
    ]);

    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual({ left: 100, top: 200, width: 145, height: 14 });
    expect(merged[1]).toEqual({ left: 100, top: 222, width: 120, height: 14 });
  });

  it("executes quote span matching cleanly through the off-main-thread compute worker dispatcher (NFR-1)", () => {
    const result = executeComputeRequest({
      id: "req-1",
      op: "matchQuoteSpans",
      quoteSnippet: "attention is all you need for sequence transduction",
      spans: [
        { index: 0, text: "Attention is all you need" },
        { index: 1, text: "for sequence transduction models." },
      ],
    }) as { matchedSpanIndices: number[]; confidence: number } | null;

    expect(result).not.toBeNull();
    expect(result?.matchedSpanIndices).toEqual([0, 1]);
  });

  it("matches kerning-split spans via spaceless matching and reports accurate sub-span edge offsets", () => {
    const spans: TextLayerSpan[] = [
      { index: 0, text: "Background text. Un" },
      { index: 1, text: "like traditional comp" },
      { index: 2, text: "ression methods in Fed" },
      { index: 3, text: "Conv. Trailing sentence." },
    ];

    const match = matchQuoteToTextSpans(
      "Unlike traditional compression methods in FedConv.",
      spans,
    );

    expect(match).not.toBeNull();
    expect(match!.confidence).toBeGreaterThanOrEqual(0.95);
    expect(match!.matchedSpanIndices).toEqual([0, 1, 2, 3]);
    expect(match!.firstSpanCharStart).toBe(17); // `"Un"` inside `"Background text. Un"`
    expect(match!.lastSpanCharEnd).toBe(4); // `"Conv"` inside `"Conv. Trailing sentence."`
  });

  it("centers single-line and multi-line PDF citation rects vertically and clamps to scroll bounds", () => {
    // Multi-line passage spanning top=120..180 (midpoint=150) on a page currently at pageTop=10
    // inside an 800px-tall container at scrollTop=2000 -> target docY = 2000 + 10 + 150 = 2160
    // -> centered scrollTop = 2160 - 400 = 1760
    const centered = computeCenteredScrollTarget({
      containerScrollTop: 2000,
      containerScrollLeft: 0,
      containerClientHeight: 800,
      containerClientWidth: 900,
      containerScrollHeight: 10000,
      containerScrollWidth: 900,
      containerTop: 0,
      containerLeft: 0,
      pageTop: 10,
      pageLeft: 40,
      rects: [
        { left: 320, top: 120, width: 240, height: 14 },
        { left: 320, top: 142, width: 240, height: 14 },
        { left: 320, top: 166, width: 180, height: 14 },
      ],
    });
    expect(centered.top).toBe(1760);
    expect(centered.left).toBeUndefined();
    expect(centered.currentCenterOffsetInViewport).toBe(160);

    // Clamps cleanly at top (0) when near top of page 1
    const nearTop = computeCenteredScrollTarget({
      containerScrollTop: 0,
      containerScrollLeft: 0,
      containerClientHeight: 800,
      containerClientWidth: 900,
      containerScrollHeight: 4000,
      containerScrollWidth: 900,
      containerTop: 0,
      containerLeft: 0,
      pageTop: 10,
      pageLeft: 0,
      rects: [{ left: 50, top: 60, width: 200, height: 14 }],
    });
    expect(nearTop.top).toBe(0);

    // Horizontally centers when zoomed in and highlight is clipped off to the right
    const zoomedHoriz = computeCenteredScrollTarget({
      containerScrollTop: 1000,
      containerScrollLeft: 0,
      containerClientHeight: 800,
      containerClientWidth: 600,
      containerScrollHeight: 10000,
      containerScrollWidth: 1400,
      containerTop: 0,
      containerLeft: 0,
      pageTop: 0,
      pageLeft: 0,
      rects: [{ left: 750, top: 300, width: 250, height: 16 }],
    });
    expect(zoomedHoriz.top).toBe(908);
    expect(zoomedHoriz.left).toBe(575);

    // Page-only fallback (empty rects) frames top of page with 16px breathing margin
    const pageFallback = computeCenteredScrollTarget({
      containerScrollTop: 500,
      containerScrollLeft: 0,
      containerClientHeight: 800,
      containerClientWidth: 900,
      containerScrollHeight: 10000,
      containerScrollWidth: 900,
      containerTop: 0,
      containerLeft: 0,
      pageTop: 200,
      pageLeft: 0,
      rects: [],
    });
    expect(pageFallback.top).toBe(684);
  });
});
