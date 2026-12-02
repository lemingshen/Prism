import { describe, expect, it } from "vitest";
import { stripStreamingCitationsBlock } from "../../src/core/citations";
import {
  appendCompactionCheckpoint,
  appendNode,
  buildLlmHistoryFromPath,
  createEmptySession,
  estimateActivePathTokens,
  getActivePath,
} from "../../src/core/chat/tree";
import {
  clearKatexRenderCache,
  renderLatexWithKatex,
} from "../../src/core/markdown/katexRenderer";
import {
  clearMarkdownDocumentCache,
  renderMarkdownDocument,
  splitStreamingMarkdownBlocks,
} from "../../src/core/markdown/markdownItEngine";
import { runChatWithTools, type FetchLike } from "../../src/core/providers/client";
import type { CitationAnchor, ProviderProfile } from "../../src/core/types";
import { estimateTokens } from "../../src/core/uiHelpers";

describe("Performance & anti-freeze optimization regressions", () => {
  it("strips streaming citations in O(1) amortized time across plain prose, partial markers, and full manifests", () => {
    const longProse = "Federated learning improves privacy across heterogeneous clients. "
      .repeat(400)
      .trimEnd();
    expect(stripStreamingCitationsBlock(longProse)).toBe(longProse);
    expect(stripStreamingCitationsBlock(`${longProse}<`)).toBe(longProse);
    expect(stripStreamingCitationsBlock(`${longProse}<!--pri`)).toBe(longProse);
    expect(stripStreamingCitationsBlock(`${longProse}\n\`\`\`prism-cit`)).toBe(longProse);
    expect(
      stripStreamingCitationsBlock(
        `${longProse}\n<!--prism-citations:[{"id":"1","sourceId":"S1"}]-->`,
      ),
    ).toBe(longProse);
    expect(
      stripStreamingCitationsBlock(
        `${longProse}\n\`\`\`prism-citations\n[{"id":"1","sourceId":"S1"}]\n\`\`\``,
      ),
    ).toBe(longProse);
  });

  it("caches KaTeX formulas and finalized Markdown documents while invalidating on citation changes", () => {
    clearKatexRenderCache();
    clearMarkdownDocumentCache();

    const firstMath = renderLatexWithKatex("\\frac{1}{N}\\sum_{i=1}^{N} x_i", "block");
    const secondMath = renderLatexWithKatex("\\frac{1}{N}\\sum_{i=1}^{N} x_i", "block");
    expect(secondMath).toBe(firstMath);
    expect(firstMath).toContain("katex");

    const citationsA: CitationAnchor[] = [
      {
        id: "1",
        itemKey: "PAPER1",
        attachmentKey: "ATT1",
        pageNumber: 3,
        pageIndex: 2,
        quoteSnippet: "First quote",
        label: "1",
      },
    ];
    const citationsB: CitationAnchor[] = [
      {
        id: "1",
        itemKey: "PAPER1",
        attachmentKey: "ATT1",
        pageNumber: 7,
        pageIndex: 6,
        quoteSnippet: "Different page quote",
        label: "1",
      },
    ];

    const md = "See result [1] with $\\alpha + \\beta$.\n\n```python\nprint(1)\n```";
    const doc1 = renderMarkdownDocument(md, citationsA);
    const doc2 = renderMarkdownDocument(md, citationsA.map((c) => ({ ...c })));
    // Finalized LRU cache returns the exact cached object for identical markdown + citation metadata
    expect(doc2).toBe(doc1);

    // Changing citation metadata invalidates cache hit cleanly
    const doc3 = renderMarkdownDocument(md, citationsB);
    expect(doc3).not.toBe(doc1);
    expect(doc3.citations[0]?.citation?.pageNumber).toBe(7);

    // Streaming renders bypass finalized doc cache
    const streamingDoc = renderMarkdownDocument(md, citationsB, { isStreaming: true });
    expect(streamingDoc).not.toBe(doc3);
  });

  it("splits completed streaming Markdown blocks safely without breaking fences, display math, lists, or footnotes", () => {
    const streaming = [
      "## Findings",
      "",
      "First settled paragraph with **bold** text.",
      "",
      "```python",
      "def add(a, b):",
      "",
      "    return a + b",
      "```",
      "",
      "$$",
      "E = mc^2",
      "",
      "+ p^2 c^2",
      "$$",
      "",
      "Currently streaming tail paragraph...",
    ].join("\n");

    const split = splitStreamingMarkdownBlocks(streaming);
    expect(split.hasUnclosedFence).toBe(false);
    expect(split.settled).toHaveLength(4);
    expect(split.settled[0]).toBe("## Findings");
    expect(split.settled[1]).toContain("First settled paragraph");
    expect(split.settled[2]).toContain("def add(a, b):");
    expect(split.settled[3]).toContain("E = mc^2");
    expect(split.tail).toBe("Currently streaming tail paragraph...");

    // Ordered lists separated by blank lines must stay together so numbering never resets to 1
    const looseList = "1. First step\n\n2. Second step\n\n3. Third step";
    const listSplit = splitStreamingMarkdownBlocks(looseList);
    expect(listSplit.settled).toHaveLength(0);
    expect(listSplit.tail).toBe(looseList);

    // Footnote definitions keep the document intact so cross-block references resolve
    const withFootnotes = "Main text[^1].\n\nSecond para.\n\n[^1]: Footnote body.";
    const fnSplit = splitStreamingMarkdownBlocks(withFootnotes);
    expect(fnSplit.settled).toHaveLength(0);
    expect(fnSplit.tail).toBe(withFootnotes);

    // Unclosed visual fences skip heavy diagram parsing while streaming and render once closed
    const openMermaid = "```mermaid\ngraph TD\n  A[Start] --> B[End]";
    const openSplit = splitStreamingMarkdownBlocks(openMermaid);
    expect(openSplit.hasUnclosedFence).toBe(true);
    const partialDoc = renderMarkdownDocument(openMermaid, [], { isStreaming: true });
    expect(partialDoc.codeBlocks[0]?.mermaid).toBeNull();
    expect(partialDoc.html).not.toContain("prism-md-diagram-slot");

    const closedMermaid = `${openMermaid}\n\`\`\``;
    const closedDoc = renderMarkdownDocument(closedMermaid, [], { isStreaming: true });
    expect(closedDoc.codeBlocks[0]?.mermaid).not.toBeNull();
    expect(closedDoc.html).toContain("prism-md-diagram-slot");
  });

  it("matches full LLM history token counts exactly with WeakMap-cached estimateActivePathTokens", () => {
    let sess = createEmptySession("paper", "Long Chat", 1_000, "s-tok");
    let parentId: string | null = null;
    for (let i = 0; i < 12; i += 1) {
      const u = appendNode(sess, {
        id: `u-${i}`,
        parentId,
        role: "user",
        text: `Question ${i}: explain method details and ablation table ${i}.`,
        attachedQuotes: i === 2 ? [{ text: "Important quote from page 4", pageNumber: 4 }] : undefined,
        now: 1_000 + i * 2,
      });
      sess = u.session;
      const a = appendNode(sess, {
        id: `a-${i}`,
        parentId: u.node.id,
        role: "assistant",
        text: `Detailed answer ${i} discussing convergence bounds and empirical speedups. `.repeat(6),
        now: 1_001 + i * 2,
      });
      sess = a.session;
      parentId = a.node.id;
    }

    const computeExact = (nodes: ReturnType<typeof getActivePath>) => {
      let sum = 0;
      for (const msg of buildLlmHistoryFromPath(nodes)) {
        for (const p of msg.parts) {
          if (p.type === "text") sum += estimateTokens(p.text);
        }
      }
      return sum;
    };

    const fullPath = getActivePath(sess);
    const exact1 = computeExact(fullPath);
    expect(estimateActivePathTokens(fullPath)).toBe(exact1);
    // Repeated call hits WeakMap cache with identical value
    expect(estimateActivePathTokens(fullPath)).toBe(exact1);

    // Compaction checkpoint slicing also matches exact count
    const compacted = appendCompactionCheckpoint(
      sess,
      parentId!,
      "Compacted summary covering turns 0..11.",
      {
        tokensBefore: exact1,
        tokensAfter: 12,
        now: 5_000,
      },
    );
    const postCompaction = appendNode(compacted.session, {
      id: "u-post",
      parentId: compacted.checkpointNode.id,
      role: "user",
      text: "Follow-up after compaction.",
      now: 5_001,
    }).session;
    const compactedPath = getActivePath(postCompaction);
    expect(estimateActivePathTokens(compactedPath)).toBe(computeExact(compactedPath));
  });

  it("bounds parallel agent tool execution concurrency to at most 3 simultaneous tools", async () => {
    const profile: ProviderProfile = {
      id: "openai-pool-test",
      name: "OpenAI Test",
      category: "openai",
      apiStyle: "openai",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o",
    };

    let fetchCount = 0;
    const mockFetch: FetchLike = async () => {
      fetchCount += 1;
      const body =
        fetchCount === 1
          ? [
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: Array.from({ length: 6 }, (_, idx) => ({
                        index: idx,
                        id: `call_${idx}`,
                        type: "function",
                        function: { name: "mock_tool", arguments: JSON.stringify({ idx }) },
                      })),
                    },
                  },
                ],
              })}\n\n`,
              `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}\n\n`,
              `data: [DONE]\n\n`,
            ].join("")
          : [
              `data: ${JSON.stringify({ choices: [{ delta: { content: "All 6 done." } }] })}\n\n`,
              `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`,
              `data: [DONE]\n\n`,
            ].join("");
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    };

    let activeCount = 0;
    let peakConcurrency = 0;
    const executedIndices: number[] = [];

    const result = await runChatWithTools({
      profile,
      apiKey: "test-key",
      messages: [{ role: "user", parts: [{ type: "text", text: "Run 6 tools" }] }],
      tools: [
        {
          name: "mock_tool",
          description: "Mock tool",
          parameters: { type: "object", properties: { idx: { type: "number" } } },
        },
      ],
      executeTool: async (call) => {
        activeCount += 1;
        peakConcurrency = Math.max(peakConcurrency, activeCount);
        const idx = Number(call.parsedArguments.idx);
        await new Promise((resolve) => setTimeout(resolve, 15));
        executedIndices.push(idx);
        activeCount -= 1;
        return {
          toolCallId: call.id,
          name: call.name,
          content: `ok-${idx}`,
        };
      },
      fetchImpl: mockFetch,
    });

    expect(result.text).toBe("All 6 done.");
    expect(executedIndices.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(peakConcurrency).toBeGreaterThanOrEqual(2);
    expect(peakConcurrency).toBeLessThanOrEqual(3);
  });
});
