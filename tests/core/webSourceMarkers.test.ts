import { describe, expect, it } from "vitest";
import { formatMarkdownToPlainText } from "../../src/core/academicExport";
import { renderMarkdownDocument } from "../../src/core/markdown/markdownItEngine";
import { parseProviderSseEvent } from "../../src/core/providers/adapters";
import type { CitationAnchor, ProviderWebSource } from "../../src/core/types";
import {
  extractCompactInlineSourceUrls,
  formatInlineWebSourceToken,
  injectInlineWebSourceMarkers,
} from "../../src/core/webSourceMarkers";

describe("Inline Web Source Icon Chips — Grounding & Markdown Engine", () => {
  const sampleVlaSources: ProviderWebSource[] = [
    {
      title: "PACT-VLA: Speculative Action-Chunk Verification with Pre-Commit Observations",
      url: "https://arxiv.org/abs/2501.00002",
      cited: true,
    },
    {
      title: "AsyncVLA: An Asynchronous VLA for Fast and Robust Navigation on the Edge",
      url: "https://arxiv.org/abs/2501.00004",
      cited: true,
    },
    {
      title: "RAVEL: Asynchronous Rolling Inference for Flow-Based Vision-Language-Action Models",
      url: "https://arxiv.org/abs/2501.00006",
      cited: true,
    },
    {
      title: "Catch Me If You Can: Real-Time Feedback Denoising for Responsive VLAs",
      url: "https://arxiv.org/abs/2501.00007",
      cited: true,
    },
    {
      title: "TEDi Policy: Temporally Entangled Diffusion for Robotic Control",
      url: "https://arxiv.org/abs/2501.00008",
      cited: true,
    },
  ];

  it("injects native Gemini groundingSupports spans right after matching sentences", () => {
    const md = [
      "Scope and subfield: This manuscript studies text-to-SQL agents reviewed without supplementary files.",
      "",
      "The framework achieves lower latency than baseline pipelines.",
    ].join("\n");

    const res = injectInlineWebSourceMarkers(md, [sampleVlaSources[0]!], [
      {
        segmentText: "reviewed without supplementary files",
        sources: [
          {
            title: "GOVERN-SLM Technical Report",
            url: "https://arxiv.org/abs/2502.12345",
            cited: true,
          },
        ],
      },
    ]);

    expect(res.markdown).toContain(
      'reviewed without supplementary files. [↗](https://arxiv.org/abs/2502.12345 "GOVERN-SLM Technical Report")',
    );
    expect(res.injectedUrls.has("arxiv:2502.12345")).toBe(true);
  });

  it("injects OpenAI/Anthropic endIndex spans cleanly past punctuation and never corrupts code or math", () => {
    const firstSentence = "Asynchronous inference reduces robot control latency significantly.";
    const md = `${firstSentence}\n\n\`\`\`python\n# PACT-VLA code sample\nprint("hello")\n\`\`\`\n\n$$x = y + z$$`;

    const res = injectInlineWebSourceMarkers(md, [], [
      {
        // End index right before the trailing period
        endIndex: firstSentence.length - 1,
        sources: [sampleVlaSources[1]!],
      },
      {
        // End index inside the fenced code block -> must be ignored
        endIndex: firstSentence.length + 20,
        sources: [sampleVlaSources[0]!],
      },
    ]);

    expect(res.markdown).toContain(
      `Asynchronous inference reduces robot control latency significantly. ${formatInlineWebSourceToken(sampleVlaSources[1]!)}`,
    );
    expect(res.markdown).toContain('```python\n# PACT-VLA code sample\nprint("hello")\n```');
    expect(res.markdown).toContain("$$x = y + z$$");
    expect(res.injectedUrls.has("arxiv:2501.00004")).toBe(true);
    expect(res.injectedUrls.has("arxiv:2501.00002")).toBe(false);
  });

  it("deterministically matches VLA paper acronyms, quoted subtitles, and mixed-case leads without mutating trailing Sources", () => {
    const md = [
      "- **PACT-VLA** introduces speculative action-chunk verification for dynamic tasks.",
      "- **AsyncVLA** targets edge navigation under compute constraints.",
      "- **RAVEL** uses rolling inference on flow-based action trajectories.",
      '- You didn\'t select VLA-Feedback ("Catch Me If You Can") or TEDi, so they weren\'t imported.',
      "",
      "---",
      "**Sources:**",
      "- [PACT-VLA](https://arxiv.org/abs/2501.00002)",
      "- [AsyncVLA](https://arxiv.org/abs/2501.00004)",
      "- [RAVEL](https://arxiv.org/abs/2501.00006)",
      "- [Catch Me If You Can](https://arxiv.org/abs/2501.00007)",
      "- [TEDi Policy](https://arxiv.org/abs/2501.00008)",
    ].join("\n");

    const res = injectInlineWebSourceMarkers(md, sampleVlaSources);

    expect(res.markdown).toContain(
      'dynamic tasks. [↗](https://arxiv.org/abs/2501.00002 "PACT-VLA: Speculative Action-Chunk Verification with Pre-Commit Observations")',
    );
    expect(res.markdown).toContain(
      'compute constraints. [↗](https://arxiv.org/abs/2501.00004 "AsyncVLA: An Asynchronous VLA for Fast and Robust Navigation on the Edge")',
    );
    expect(res.markdown).toContain(
      'action trajectories. [↗](https://arxiv.org/abs/2501.00006 "RAVEL: Asynchronous Rolling Inference for Flow-Based Vision-Language-Action Models")',
    );
    // Both "Catch Me If You Can" and "TEDi" appear in the final bullet
    expect(res.markdown).toContain("https://arxiv.org/abs/2501.00007");
    expect(res.markdown).toContain("https://arxiv.org/abs/2501.00008");
    // Trailing Sources section must remain intact with no injected `[↗]` inside it
    const tail = res.markdown.split("**Sources:**")[1] ?? "";
    expect(tail).not.toContain("[↗]");
  });

  it("places inline markers inside the matched GFM table cell instead of breaking the trailing pipe", () => {
    const md = [
      "| Method | Key Idea |",
      "| --- | --- |",
      "| PACT-VLA | Speculative chunk verification |",
      "| AsyncVLA | Edge asynchronous navigation |",
    ].join("\n");

    const res = injectInlineWebSourceMarkers(md, [sampleVlaSources[0]!, sampleVlaSources[1]!]);

    expect(res.markdown).toContain(
      '| PACT-VLA [↗](https://arxiv.org/abs/2501.00002 "PACT-VLA: Speculative Action-Chunk Verification with Pre-Commit Observations") | Speculative chunk verification |',
    );
    expect(res.markdown).toContain(
      '| AsyncVLA [↗](https://arxiv.org/abs/2501.00004 "AsyncVLA: An Asynchronous VLA for Fast and Robust Navigation on the Edge") | Edge asynchronous navigation |',
    );
  });

  it("avoids duplicating already-linked URLs and extracts compact inline source URLs accurately", () => {
    const md = [
      'PACT-VLA improves latency [↗](https://arxiv.org/abs/2501.00002 "PACT-VLA").',
      "See also [AsyncVLA](https://arxiv.org/abs/2501.00004) for edge deployment.",
    ].join("\n");

    const compactUrls = extractCompactInlineSourceUrls(md);
    expect(compactUrls.has("arxiv:2501.00002")).toBe(true);
    expect(compactUrls.has("arxiv:2501.00004")).toBe(false);

    const res = injectInlineWebSourceMarkers(md, [sampleVlaSources[0]!, sampleVlaSources[1]!]);
    expect(res.injectedUrls.size).toBe(0);
    expect(res.markdown).toBe(md);
  });

  it("parses native webGroundingSpans from Gemini, OpenAI Responses, and Anthropic SSE events", () => {
    // 1. Gemini groundingMetadata.groundingSupports
    const geminiEvent = parseProviderSseEvent("google", {
      event: "message",
      data: JSON.stringify({
        candidates: [
          {
            content: { parts: [{ text: "AsyncVLA runs on edge robots." }] },
            groundingMetadata: {
              groundingChunks: [
                { web: { uri: "https://arxiv.org/abs/2501.00004", title: "AsyncVLA Paper" } },
              ],
              groundingSupports: [
                {
                  segment: { text: "AsyncVLA runs on edge robots.", endIndex: 29 },
                  groundingChunkIndices: [0],
                },
              ],
            },
          },
        ],
      }),
    });
    expect(geminiEvent?.webGroundingSpans).toHaveLength(1);
    expect(geminiEvent?.webGroundingSpans?.[0]?.segmentText).toBe("AsyncVLA runs on edge robots.");
    expect(geminiEvent?.webGroundingSpans?.[0]?.sources[0]?.url).toBe(
      "https://arxiv.org/abs/2501.00004",
    );

    // 2. OpenAI Responses url_citation
    const openaiEvent = parseProviderSseEvent("openai", {
      event: "response.output_text.annotation.added",
      data: JSON.stringify({
        type: "response.output_text.annotation.added",
        annotation: {
          type: "url_citation",
          url: "https://arxiv.org/abs/2501.00002",
          title: "PACT-VLA",
          end_index: 42,
        },
      }),
    });
    expect(openaiEvent?.webGroundingSpans).toHaveLength(1);
    expect(openaiEvent?.webGroundingSpans?.[0]?.endIndex).toBe(42);
    expect(openaiEvent?.webGroundingSpans?.[0]?.sources[0]?.url).toBe(
      "https://arxiv.org/abs/2501.00002",
    );

    // 3. Anthropic citations_delta (sentinel endIndex -1 resolved against live text length in client)
    const claudeEvent = parseProviderSseEvent("claude", {
      event: "content_block_delta",
      data: JSON.stringify({
        type: "content_block_delta",
        index: 0,
        delta: {
          type: "citations_delta",
          citation: {
            type: "web_search_result_location",
            url: "https://arxiv.org/abs/2501.00006",
            title: "RAVEL",
          },
        },
      }),
    });
    expect(claudeEvent?.webGroundingSpans).toHaveLength(1);
    expect(claudeEvent?.webGroundingSpans?.[0]?.endIndex).toBe(-1);
    expect(claudeEvent?.webGroundingSpans?.[0]?.sources[0]?.url).toBe(
      "https://arxiv.org/abs/2501.00006",
    );
  });

  it("renders distinct Gecko-safe inline web-source chips alongside green Zotero PDF citation badges", () => {
    const zoteroCitations: CitationAnchor[] = [
      {
        id: "cit-1",
        itemKey: "ITEM0001",
        label: "1",
        pageNumber: 4,
        pageIndex: 3,
        quoteSnippet: "Our baseline achieves 82.4% accuracy on the benchmark.",
        authorYear: "Smith et al., 2024",
      },
    ];

    const md = [
      'The active paper reports 82.4% accuracy [1], while PACT-VLA adds speculative verification [↗](https://arxiv.org/pdf/2501.00002v1.pdf) and AsyncVLA targets edge navigation ([source](https://arxiv.org/abs/2501.00004)).',
      "",
      "You can also read [RAVEL](https://arxiv.org/abs/2501.00006) or check [W2] directly.",
      "",
      "---",
      "**Sources:**",
      "- [PACT-VLA: Speculative Action-Chunk Verification](https://arxiv.org/abs/2501.00002)",
      "- [AsyncVLA: Fast Navigation on the Edge](https://arxiv.org/abs/2501.00004)",
    ].join("\n");

    const doc = renderMarkdownDocument(md, zoteroCitations);

    // Gecko chrome:// nsTreeSanitizer guardrail: zero <button>, <input>, or <svg> in HTML!
    expect(doc.html).not.toMatch(/<button\b/i);
    expect(doc.html).not.toMatch(/<input\b/i);
    expect(doc.html).not.toMatch(/<svg\b/i);

    // Zotero PDF citation [1] remains a green numbered `.prism-citation-chip`
    expect(doc.html).toContain('class="prism-citation-chip is-grounded prism-cit-idx-0"');
    expect(doc.citations).toHaveLength(1);

    // Three inline web-source chips: `[↗](...)`, `([source](...))` (parentheses unwrapped), and `[W2]`
    expect(doc.webSources).toHaveLength(3);
    expect(doc.webSources[0]).toMatchObject({
      index: 0,
      host: "arxiv.org",
      sourceNumber: 1,
      title: "PACT-VLA: Speculative Action-Chunk Verification",
    });
    expect(doc.webSources[1]).toMatchObject({
      index: 1,
      host: "arxiv.org",
      sourceNumber: 2,
      title: "AsyncVLA: Fast Navigation on the Edge",
    });
    expect(doc.webSources[2]).toMatchObject({
      index: 2,
      host: "arxiv.org",
      sourceNumber: 2,
      title: "AsyncVLA: Fast Navigation on the Edge",
    });

    expect(doc.html).toContain("prism-web-source-chip prism-wsrc-idx-0 prism-wsrc-num-1");
    expect(doc.html).toContain("prism-web-source-chip prism-wsrc-idx-1 prism-wsrc-num-2");
    expect(doc.html).toContain("prism-web-source-chip prism-wsrc-idx-2 prism-wsrc-num-2");
    // Unwrapped parentheses around `([source](...))`
    expect(doc.html).not.toContain('(<span class="prism-web-source-chip');

    // Bottom `SOURCES` rows have matching `prism-md-src-num-N` hover-sync classes
    expect(doc.html).toContain("prism-md-source-item prism-md-src-num-1");
    expect(doc.html).toContain("prism-md-source-item prism-md-src-num-2");

    // Normal descriptive link `[RAVEL](url)` stays a normal underlined `<a>` text link
    expect(doc.html).toContain('<a href="https://arxiv.org/abs/2501.00006" class="prism-md-link"');
    expect(doc.html).toContain(">RAVEL</a>");
  });

  it("strips inline web-source icon tokens cleanly when copying plain text", () => {
    const md =
      'AsyncVLA reduces latency [↗](https://arxiv.org/abs/2501.00004 "AsyncVLA") on edge robots [🔗](https://example.com).';
    const plain = formatMarkdownToPlainText(md);
    expect(plain).toBe("AsyncVLA reduces latency on edge robots.");
    expect(plain).not.toContain("↗");
    expect(plain).not.toContain("🔗");
    expect(plain).not.toContain("https://");
  });

  it("sanitizes pipe characters in source titles, deduplicates long OpenAI domain links, and renders OpenAI ([domain](url)) citations as circular icon chips inside GFM tables", () => {
    const longSamsungUrl =
      "https://research.samsung.com/blog/FjORD_Fair_and_Accurate_Federated_Learning_under_heterogeneous_targets_with_Ordered_Dropout";
    const samsungSource: ProviderWebSource = {
      title: "BLOG | Samsung Research",
      url: longSamsungUrl,
      cited: true,
    };

    // 1. Injected token never contains literal `|` (would break GFM tables) and escapes parens in URLs
    const token = formatInlineWebSourceToken(samsungSource);
    expect(token).not.toContain("|");
    expect(token).toContain('"BLOG · Samsung Research"');

    const wikiToken = formatInlineWebSourceToken({
      title: "Dropout (neural networks)",
      url: "https://en.wikipedia.org/wiki/Dropout_(neural_networks)",
      cited: true,
    });
    expect(wikiToken).toContain("Dropout_%28neural_networks%29");

    // 2. Does NOT duplicate a long (>140 char) OpenAI `([domain](url?utm_source=openai))` citation
    const openaiTableMd = [
      "| Blog post | Why it's worth reading |",
      "| --- | --- |",
      `| **Samsung Research — FjORD** | Ordered dropout fits device resources. ([research.samsung.com](${longSamsungUrl}?utm_source=openai)) |`,
      "| **Flower** | Dirichlet partitioning for CIFAR-10. ([flower.ai](https://flower.ai/docs/datasets?utm_source=openai)) |",
      "",
      "---",
      "**Sources:**",
      `- [BLOG | Samsung Research](${longSamsungUrl})`,
      "- [Flower Datasets](https://flower.ai/docs/datasets)",
    ].join("\n");

    const compactUrls = extractCompactInlineSourceUrls(openaiTableMd);
    expect(compactUrls.has("research.samsung.com/blog/FjORD_Fair_and_Accurate_Federated_Learning_under_heterogeneous_targets_with_Ordered_Dropout")).toBe(true);
    expect(compactUrls.has("flower.ai/docs/datasets")).toBe(true);

    const injected = injectInlineWebSourceMarkers(openaiTableMd, [samsungSource], [
      {
        endIndex: openaiTableMd.indexOf(")) |") + 2,
        sources: [samsungSource],
      },
    ]);
    expect(injected.injectedUrls.size).toBe(0);
    expect(injected.markdown).not.toContain("[↗]");

    // 3. Even if an already-saved message contains a broken pipe-in-title `[↗](url "BLOG | Samsung Research")`
    //    right next to `([research.samsung.com](url?utm_source=openai))` inside a GFM table,
    //    `renderMarkdownDocument` heals the table, converts `([domain](url))` to chips, and collapses duplicates!
    const legacyBrokenTableMd = [
      "| Blog post | Why it's worth reading |",
      "| --- | --- |",
      `| **Samsung Research — FjORD** | Ordered dropout fits device resources. ([research.samsung.com](${longSamsungUrl}?utm_source=openai)) [↗](${longSamsungUrl} "BLOG | Samsung Research") |`,
      "| **Flower** | Dirichlet partitioning for CIFAR-10. ([flower.ai](https://flower.ai/docs/datasets?utm_source=openai)) |",
      "",
      "---",
      "**Sources:**",
      `- [BLOG | Samsung Research](${longSamsungUrl})`,
      "- [Flower Datasets](https://flower.ai/docs/datasets)",
    ].join("\n");

    const doc = renderMarkdownDocument(legacyBrokenTableMd);
    expect(doc.html).toContain("<table");
    // No broken raw `[↗](` or truncated `"BLOG` text in rendered HTML!
    expect(doc.html).not.toContain("[↗](");
    expect(doc.html).not.toContain('&quot;BLOG');
    // No ugly parenthesized `(research.samsung.com)` or `(flower.ai)` link text left behind
    expect(doc.html).not.toContain(">research.samsung.com</a>");
    expect(doc.html).not.toContain(">flower.ai</a>");
    // Deduplicated to exactly 2 inline web-source icon chips (1 for Samsung, 1 for Flower), synced to #1 & #2
    expect(doc.webSources).toHaveLength(2);
    expect(doc.webSources[0]).toMatchObject({
      host: "research.samsung.com",
      sourceNumber: 1,
      title: "BLOG | Samsung Research",
    });
    expect(doc.webSources[1]).toMatchObject({
      host: "flower.ai",
      sourceNumber: 2,
      title: "Flower Datasets",
    });
  });
});
