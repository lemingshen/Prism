import { describe, expect, it } from "vitest";
import {
  buildCitationGroundingPrompt,
  extractStructuredCitations,
  stripStreamingCitationsBlock,
  type EvidenceSource,
} from "../../src/core/citations";
import { parseMarkdownInline } from "../../src/core/markdown/parser";
import {
  matchQuoteToTextSpans,
  mergeLineRects,
  type TextLayerSpan,
} from "../../src/core/pdfHighlightMatch";

const SAMPLE_CATALOG: EvidenceSource[] = [
  {
    sourceId: "S1",
    itemKey: "FEDCONV01",
    attachmentKey: "ATT_FED01",
    paperTitle: "FedConv: A Learning-on-Model Paradigm for Heterogeneous Federated Clients",
    authorYear: "Shen et al. 2024",
    pageNumber: 4,
    pageIndex: 3,
    excerpt:
      "The server applies convolutional compression directly to the global model weights so heterogeneous clients train compact submodels without decompressing them.",
  },
  {
    sourceId: "S2",
    itemKey: "HETEROFL2",
    attachmentKey: "ATT_HET02",
    paperTitle: "HeteroFL: Computation and Communication Efficient Federated Learning",
    authorYear: "Diao et al. 2021",
    pageNumber: 3,
    pageIndex: 2,
    excerpt:
      "HeteroFL extracts static width-sliced subnetworks from the global model to match client computation budgets and aggregates overlapping parameters.",
  },
];

describe("Grounded citation streaming & extraction (FR-4.1 / FR-4.4)", () => {
  it("strips partial and complete hidden citation manifests during live streaming", () => {
    expect(stripStreamingCitationsBlock("Answer with [1].\n<!--pri")).toBe("Answer with [1].");
    expect(
      stripStreamingCitationsBlock('Answer with [1].\n<!--prism-citations\n[{"id":"1"'),
    ).toBe("Answer with [1].");
    expect(
      stripStreamingCitationsBlock(
        'Answer with [1].\n<!--prism-citations\n[{"id":"1","pageNumber":4}]\n-->',
      ),
    ).toBe("Answer with [1].");
  });

  it("extracts and enriches structured cross-paper citations from the hidden manifest", () => {
    const raw = [
      "FedConv learns convolutional submodels [Shen et al. 2024, p. 4], whereas HeteroFL slices static channels [Diao et al. 2021, p. 3].",
      "<!--prism-citations",
      JSON.stringify([
        {
          id: "Shen et al. 2024, p. 4",
          sourceId: "S1",
          pageNumber: 4,
          label: "Shen et al. 2024, p. 4",
          quoteSnippet: "The server applies convolutional compression directly to the global model weights",
        },
        {
          id: "Diao et al. 2021, p. 3",
          sourceId: "S2",
          pageNumber: 3,
          label: "Diao et al. 2021, p. 3",
          quoteSnippet: "HeteroFL extracts static width-sliced subnetworks from the global model",
        },
      ]),
      "-->",
    ].join("\n");

    const { cleanMarkdown, citations } = extractStructuredCitations(raw, SAMPLE_CATALOG, {
      crossPaper: true,
    });
    expect(cleanMarkdown).not.toContain("prism-citations");
    expect(citations).toHaveLength(2);
    expect(citations[0]).toMatchObject({
      itemKey: "FEDCONV01",
      attachmentKey: "ATT_FED01",
      pageNumber: 4,
      pageIndex: 3,
      label: "Shen et al. 2024, p. 4",
    });
    expect(citations[1]).toMatchObject({
      itemKey: "HETEROFL2",
      attachmentKey: "ATT_HET02",
      pageNumber: 3,
      pageIndex: 2,
      label: "Diao et al. 2021, p. 3",
    });
  });

  it("auto-grounds inline `[p. 4]` and `[Shen et al. 2024, p. 4]` citations even without a JSON manifest", () => {
    const raw =
      "Convolutional compression avoids client decompression [Shen et al. 2024, p. 4], unlike width slicing [Diao et al. 2021, p. 3].";
    const { citations } = extractStructuredCitations(raw, SAMPLE_CATALOG, { crossPaper: true });
    expect(citations).toHaveLength(2);
    expect(citations[0]?.itemKey).toBe("FEDCONV01");
    expect(citations[0]?.quoteSnippet).toContain("convolutional compression");
    expect(citations[1]?.itemKey).toBe("HETEROFL2");
    expect(citations[1]?.pageNumber).toBe(3);
  });

  it("builds single-paper and Cross-Paper Synthesis grounding prompts", () => {
    const single = buildCitationGroundingPrompt([SAMPLE_CATALOG[0]!], { crossPaper: false });
    expect(single).toContain("[S1]");
    expect(single).toContain("<!--prism-citations");
    expect(single).not.toContain("Cross-Paper Synthesis Mode");

    const multi = buildCitationGroundingPrompt(SAMPLE_CATALOG, {
      crossPaper: true,
      scopeLabel: "Federated Learning",
    });
    expect(multi).toContain("Cross-Paper Synthesis Mode");
    expect(multi).toContain("Federated Learning");
    expect(multi).toContain("[S2]");
  });

  it("parses numeric, multi-numeric, page, and author-year-page inline citation chips", () => {
    const citations = extractStructuredCitations(
      'Compare [1, 2] and [Shen et al. 2024, p. 4].\n<!--prism-citations\n[{"id":"1","sourceId":"S1","pageNumber":4,"label":"1"},{"id":"2","sourceId":"S2","pageNumber":3,"label":"2"},{"id":"Shen et al. 2024, p. 4","sourceId":"S1","pageNumber":4,"label":"Shen et al. 2024, p. 4"}]\n-->',
      SAMPLE_CATALOG,
    ).citations;

    const nodes = parseMarkdownInline(
      "Compare [1, 2] and [Shen et al. 2024, p. 4] with [p. 3].",
      citations,
    );
    const chipNodes = nodes.filter((n) => n.type === "citation");
    expect(chipNodes).toHaveLength(4);
    expect(chipNodes.map((c) => (c.type === "citation" ? c.citation?.itemKey : undefined))).toEqual([
      "FEDCONV01",
      "HETEROFL2",
      "FEDCONV01",
      "HETEROFL2",
    ]);
  });
});

describe("Sentence-level PDF.js quote-to-span matching & rect merging (FR-4.3)", () => {
  const spans: TextLayerSpan[] = [
    { index: 0, text: "3. Methodology" },
    { index: 1, text: "The server applies convolu-" },
    { index: 2, text: "tional compression directly" },
    { index: 3, text: "to the global model weights" },
    { index: 4, text: "for efﬁcient heterogeneous training." },
    { index: 5, text: "Clients never decompress the submodel." },
  ];

  it("matches exact sentences across hyphenated line wraps and ligatures", () => {
    const match = matchQuoteToTextSpans(
      "The server applies convolutional compression directly to the global model weights for efficient heterogeneous training.",
      spans,
    );
    expect(match).not.toBeNull();
    expect(match?.confidence).toBe(1);
    expect(match?.matchedSpanIndices).toEqual([1, 2, 3, 4]);
  });

  it("matches quotes with ellipses and fuzzy PDF noise cleanly", () => {
    const ellipsisMatch = matchQuoteToTextSpans(
      "The server applies convolutional compression ... Clients never decompress the submodel.",
      spans,
    );
    expect(ellipsisMatch).not.toBeNull();
    expect(ellipsisMatch?.matchedSpanIndices).toContain(1);
    expect(ellipsisMatch?.matchedSpanIndices).toContain(5);

    const fuzzyMatch = matchQuoteToTextSpans(
      "server applies convolutional compression to global weights heterogeneous training",
      spans,
    );
    expect(fuzzyMatch).not.toBeNull();
    expect(fuzzyMatch?.matchedSpanIndices.length).toBeGreaterThanOrEqual(3);

    expect(matchQuoteToTextSpans("completely unrelated astrophysics supernova quote", spans)).toBeNull();
  });

  it("merges adjacent same-line span rects while keeping multi-line boxes separate", () => {
    const merged = mergeLineRects([
      { left: 40, top: 100, width: 60, height: 12 },
      { left: 105, top: 101, width: 80, height: 12 },
      { left: 40, top: 120, width: 110, height: 12 },
    ]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual({ left: 40, top: 100, width: 145, height: 13 });
    expect(merged[1]).toEqual({ left: 40, top: 120, width: 110, height: 12 });
  });
});
