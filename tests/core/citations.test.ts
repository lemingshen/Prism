import { describe, expect, it } from "vitest";
import {
  buildCitationGroundingPrompt,
  buildInlineCitationClosingPrompt,
  ensureInlineCitationMarkers,
  extractStructuredCitations,
  findBestPageMatchInBundle,
  stripStreamingCitationsBlock,
  type EvidenceSource,
} from "../../src/core/citations";
import { renderMarkdownDocument } from "../../src/core/markdown/markdownItEngine";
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

  it("auto-embeds missing inline [1]/[2] markers onto best-matching prose sentences and preserves authorYear", () => {
    const raw = [
      "FedConv compresses global weights convolutionally so clients skip decompression.",
      "HeteroFL slices static channel widths to fit heterogeneous client compute budgets.",
      "<!--prism-citations",
      JSON.stringify([
        {
          id: "1",
          sourceId: "S1",
          pageNumber: 4,
          quoteSnippet:
            "The server applies convolutional compression directly to the global model weights",
        },
        {
          id: "2",
          sourceId: "S2",
          pageNumber: 3,
          quoteSnippet:
            "HeteroFL extracts static width-sliced subnetworks from the global model",
        },
      ]),
      "-->",
    ].join("\n");

    const { cleanMarkdown, citations } = extractStructuredCitations(raw, SAMPLE_CATALOG, {
      crossPaper: true,
    });
    expect(citations).toHaveLength(2);
    expect(citations[0]?.authorYear).toBe("Shen et al. 2024");
    expect(citations[1]?.authorYear).toBe("Diao et al. 2021");

    const lines = cleanMarkdown.split("\n");
    expect(lines[0]).toContain("[1]");
    expect(lines[1]).toContain("[2]");

    // Already-embedded markers must not be duplicated
    expect(ensureInlineCitationMarkers(cleanMarkdown, citations)).toBe(cleanMarkdown);
  });

  it("renders adjacent [1][2] and named citations as compact numbered inline badges", () => {
    const { cleanMarkdown, citations } = extractStructuredCitations(
      'Supported by both papers [1][2] and [Shen et al. 2024, p. 4].\n<!--prism-citations\n[{"id":"1","sourceId":"S1","pageNumber":4,"quoteSnippet":"convolutional compression"},{"id":"2","sourceId":"S2","pageNumber":3,"quoteSnippet":"static width-sliced subnetworks"}]\n-->',
      SAMPLE_CATALOG,
      { crossPaper: true },
    );

    const doc = renderMarkdownDocument(cleanMarkdown, citations);
    expect(doc.citations).toHaveLength(3);
    expect(doc.citations.map((c) => c.label)).toEqual(["1", "2", "1"]);
    expect(doc.html).toContain('prism-citation-chip is-grounded prism-cit-idx-0');
    expect(doc.html).toContain('>1</span><span class="prism-citation-chip is-grounded prism-cit-idx-1"');
    expect(doc.html).toContain('aria-label="Shen et al. 2024, Page 4"');
    // Must never emit `<button>` or `<input>` inside markdown HTML (Gecko chrome:// nsTreeSanitizer drops form elements)
    expect(doc.html).not.toMatch(/<(?:button|input)\b/i);
  });

  it("recovers citations from fenced blocks, colons, trailing commas, and converts parenthetical (p. N)/(Page N) fallbacks", () => {
    // 1. Fenced ```prism-citations with trailing comma
    const fencedRaw = [
      "The first steps remain frozen [1].",
      "```prism-citations",
      '[{"id":"1","itemKey":"FEDCONV01","pageNumber":4,"quoteSnippet":"The server applies convolutional compression directly",},]',
      "```",
    ].join("\n");
    const fencedRes = extractStructuredCitations(fencedRaw, SAMPLE_CATALOG);
    expect(fencedRes.cleanMarkdown).toBe("The first steps remain frozen [1].");
    expect(fencedRes.citations).toHaveLength(1);
    expect(fencedRes.citations[0]?.pageNumber).toBe(4);
    expect(stripStreamingCitationsBlock("Answer.\n```prism-citations\n[{\"id\":\"1\"")).toBe("Answer.");

    // 2. Colon after <!--prism-citations: and unclosed EOF manifest
    const colonRaw =
      'Details on overlap [1].\n<!--prism-citations: [{"id":"1","itemKey":"FEDCONV01","pageNumber":4,"quoteSnippet":"The server applies convolutional compression directly"}]';
    const colonRes = extractStructuredCitations(colonRaw, SAMPLE_CATALOG);
    expect(colonRes.cleanMarkdown).toBe("Details on overlap [1].");
    expect(colonRes.citations).toHaveLength(1);

    // 3. Natural parenthetical `(Figure 3, p. 4)` and `(Page 3)` converted into grounded inline badges (while leaving code untouched)
    const parenRaw =
      "See the architecture (Figure 3, p. 4) and results (Page 3), not `fn(p. 9)` or $f(p. 8)$.";
    const parenRes = extractStructuredCitations(parenRaw, SAMPLE_CATALOG);
    expect(parenRes.cleanMarkdown).toContain("(Figure 3) [1]");
    expect(parenRes.cleanMarkdown).toContain("results [2]");
    expect(parenRes.cleanMarkdown).toContain("`fn(p. 9)`");
    expect(parenRes.cleanMarkdown).toContain("$f(p. 8)$");
    expect(parenRes.citations).toHaveLength(2);
    expect(parenRes.citations[0]?.pageNumber).toBe(4);
    expect(parenRes.citations[1]?.pageNumber).toBe(3);

    // 4. End-of-prompt closing citation contract includes active paper itemKey & authorYear
    const closingPrompt = buildInlineCitationClosingPrompt({
      activePaper: {
        itemKey: "PAPER999",
        paperTitle: "Real-Time Execution of Action Chunking Flow Policies",
        authorYear: "Black et al. 2025",
      },
    });
    expect(closingPrompt).toContain("PAPER999");
    expect(closingPrompt).toContain("Black et al. 2025");
    expect(closingPrompt).toContain("<!--prism-citations");
  });

  it("recovers citations containing unescaped double quotes or LaTeX braces and grounds omitted higher-numbered [14]..[17] markers", () => {
    // 1. Manifest with unescaped inner double quotes (`"never give up"`) and LaTeX `{...}` plus truncated tail (`[14]`/`[15]` missing from manifest)
    const raw = [
      "The server applies convolutional compression directly to global weights [1].",
      'Robustness is not a defense because a "never give up" agent keeps retrying [2].',
      "HeteroFL extracts static width-sliced subnetworks for clients [14].",
      "<!--prism-citations",
      '[{"id":"1","itemKey":"FEDCONV01","pageNumber":4,"quoteSnippet":"uses weights $W_{0:3}$ directly"},{"id":"2","itemKey":"FEDCONV01","pageNumber":9,"quoteSnippet":"a "never give up" agent drives the multi-step chain"}',
      "-->",
    ].join("\n");

    const { cleanMarkdown, citations } = extractStructuredCitations(raw, SAMPLE_CATALOG);
    expect(citations.map((c) => c.id)).toEqual(["1", "2", "14"]);
    expect(citations[0]?.quoteSnippet).toContain("$W_{0:3}$");
    expect(citations[1]?.pageNumber).toBe(9);
    expect(citations[1]?.quoteSnippet).toContain("never give up");
    // [14] exceeds SAMPLE_CATALOG.length (2), yet is grounded by claim matching to HeteroFL (p. 3)!
    expect(citations[2]?.itemKey).toBe("HETEROFL2");
    expect(citations[2]?.pageNumber).toBe(3);

    // Every rendered badge in the message is grounded & clickable (zero `.is-disabled` dead chips)
    const doc = renderMarkdownDocument(cleanMarkdown, citations);
    expect(doc.citations).toHaveLength(3);
    expect(doc.citations.every((c) => Boolean(c.citation))).toBe(true);
    expect(doc.html).not.toContain("is-disabled");

    // 2. Native-PDF mode (`evidenceCatalog = []`) with omitted `[14]` creates a provisional anchor
    //    that `findBestPageMatchInBundle` resolves to the exact PDF page & sentence
    const nativeRaw = [
      "Stealth achieves 0/67 on VirusTotal [13].",
      "Autonomy bonus: agents walk through accessibility-settings menus on their own [14].",
      "<!--prism-citations",
      '[{"id":"13","itemKey":"NATIVE01","authorYear":"Zhang et al. 2026","pageNumber":8,"quoteSnippet":"0/67 on VirusTotal"}]',
      "-->",
    ].join("\n");
    const nativeParsed = extractStructuredCitations(nativeRaw, [], {
      defaultActivePaper: {
        itemKey: "NATIVE01",
        attachmentKey: "ATT_NAT",
        paperTitle: "Temporal Rebinding Attacks",
        authorYear: "Zhang et al. 2026",
      },
    });
    expect(nativeParsed.citations.map((c) => c.id)).toEqual(["13", "14"]);
    expect(nativeParsed.citations[1]?.itemKey).toBe("NATIVE01");
    expect(nativeParsed.citations[1]?.quoteSnippet).toBe("");

    const resolved = findBestPageMatchInBundle(
      [
        { pageNumber: 8, text: "VirusTotal detection is 0/67 and VirSCAN is 0/48." },
        {
          pageNumber: 10,
          text: "Autonomy bonus: after one atomic rebind, agents walk through accessibility-settings menus autonomously.",
        },
      ],
      "Autonomy bonus: agents walk through accessibility-settings menus on their own",
    );
    expect(resolved?.pageNumber).toBe(10);
    expect(resolved?.quoteSnippet).toContain("accessibility-settings menus");

    // 3. Ungrounded stray brackets like `[99]` stay plain text instead of dimmed dead chips
    const strayDoc = renderMarkdownDocument("Supported claim [1] and unrelated bibliography [99].", [
      { id: "1", itemKey: "FEDCONV01", pageNumber: 4, pageIndex: 3, quoteSnippet: "q1" },
    ]);
    expect(strayDoc.citations).toHaveLength(1);
    expect(strayDoc.html).not.toContain("is-disabled");
    expect(strayDoc.html).toContain("[99]");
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
