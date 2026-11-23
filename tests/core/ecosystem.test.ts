import { describe, expect, it } from "vitest";
import {
  extractHttpUrlsFromText,
  extractReadableTextFromHtml,
  isSafeHttpUrl,
  parseBraveResponse,
  parseOpenAlexWorksResponse,
  parseSerperResponse,
  parseTavilyResponse,
} from "../../src/core/externalDiscovery";
import {
  buildInboundMcpConfigSnippet,
  extractMcpToolCallText,
  isLoopbackAddress,
  isMcpToolReadOnly,
  normalizeDiscoveredMcpTools,
  parseMcpHttpResponse,
  qualifyMcpToolName,
} from "../../src/core/mcpProtocol";
import {
  BUILTIN_RESEARCH_SKILLS,
  extractExplicitSlashInvocations,
  extractSlashCommandQuery,
  parseSkillMarkdown,
  scoreAndFilterSlashCommands,
  serializeSkillToMarkdown,
} from "../../src/core/skills";

describe("External Literature Discovery & Web Fetch/Search parsers (FR-8.1 & FR-8.2)", () => {
  it("parses OpenAlex works including reconstructed abstract, venue, DOI, and OA PDF URL", () => {
    const works = parseOpenAlexWorksResponse({
      results: [
        {
          id: "https://openalex.org/W2741809807",
          doi: "https://doi.org/10.48550/arXiv.1706.03762",
          display_name: "Attention Is All You Need",
          publication_year: 2017,
          cited_by_count: 120000,
          authorships: [
            { author: { display_name: "Ashish Vaswani" } },
            { author: { display_name: "Noam Shazeer" } },
          ],
          primary_location: {
            source: { display_name: "NeurIPS" },
            pdf_url: "https://arxiv.org/pdf/1706.03762.pdf",
          },
          abstract_inverted_index: {
            We: [0],
            propose: [1],
            "Transformer.": [2],
          },
          referenced_works: ["W1", "W2"],
        },
      ],
    });

    expect(works).toHaveLength(1);
    expect(works[0]).toMatchObject({
      openAlexId: "W2741809807",
      doi: "10.48550/arXiv.1706.03762",
      title: "Attention Is All You Need",
      year: 2017,
      venue: "NeurIPS",
      citedByCount: 120000,
      abstractText: "We propose Transformer.",
      openAccessPdfUrl: "https://arxiv.org/pdf/1706.03762.pdf",
      referencedWorksCount: 2,
    });
  });

  it("validates public HTTP(S) URLs, extracts pasted URLs, and cleans HTML bodies", () => {
    expect(isSafeHttpUrl("https://arxiv.org/abs/1706.03762")).toBe(true);
    expect(isSafeHttpUrl("http://127.0.0.1:23119/prism/mcp")).toBe(false);
    expect(isSafeHttpUrl("file:///etc/passwd")).toBe(false);

    expect(
      extractHttpUrlsFromText(
        "Please summarize https://arxiv.org/abs/1706.03762. Also check http://localhost:3000/bad!",
      ),
    ).toEqual(["https://arxiv.org/abs/1706.03762"]);

    const extracted = extractReadableTextFromHtml(
      "<html><head><title>Paper Blog</title><style>body{color:red}</style></head>" +
        "<body><nav>Home</nav><article><h1>Method</h1><p>Key result &amp; proof.</p><script>alert(1)</script></article></body></html>",
    );
    expect(extracted.title).toBe("Paper Blog");
    expect(extracted.text).toContain("Key result & proof.");
    expect(extracted.text).not.toContain("alert(1)");
    expect(extracted.text).not.toContain("Home");
  });

  it("parses Tavily, Brave Search, and Serper BYOK search responses", () => {
    expect(
      parseTavilyResponse({
        results: [{ title: "T1", url: "https://a.com", content: "Snippet A" }],
      })[0],
    ).toEqual({ title: "T1", url: "https://a.com", snippet: "Snippet A", publishedDate: undefined });

    expect(
      parseBraveResponse({
        web: { results: [{ title: "B1", url: "https://b.com", description: "Snippet B", age: "2d" }] },
      })[0],
    ).toEqual({ title: "B1", url: "https://b.com", snippet: "Snippet B", publishedDate: "2d" });

    expect(
      parseSerperResponse({
        organic: [{ title: "S1", link: "https://c.com", snippet: "Snippet C", date: "2026" }],
      })[0],
    ).toEqual({ title: "S1", url: "https://c.com", snippet: "Snippet C", publishedDate: "2026" });
  });
});

describe("MCP JSON-RPC 2.0 protocol, loopback security & tool discovery (FR-8.3 & FR-8.4)", () => {
  it("enforces strict loopback address checks for the inbound MCP server", () => {
    expect(isLoopbackAddress("127.0.0.1")).toBe(true);
    expect(isLoopbackAddress("127.0.0.1:23119")).toBe(true);
    expect(isLoopbackAddress("::1")).toBe(true);
    expect(isLoopbackAddress("localhost:23119")).toBe(true);
    expect(isLoopbackAddress("192.168.1.12")).toBe(false);
    expect(isLoopbackAddress("example.com")).toBe(false);
  });

  it("parses both JSON and Streamable HTTP SSE MCP responses cleanly", () => {
    const sse =
      "event: message\n" +
      'data: {"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"search_arxiv","description":"Search arXiv"}]}}\n\n';
    const parsed = parseMcpHttpResponse(sse, "text/event-stream");
    expect(parsed?.id).toBe(2);
    const tools = normalizeDiscoveredMcpTools(
      "arxiv-srv",
      (parsed?.result as { tools?: unknown }).tools,
    );
    expect(tools).toHaveLength(1);
    expect(tools[0]!.qualifiedName).toBe(qualifyMcpToolName("arxiv-srv", "search_arxiv"));
    expect(tools[0]!.readOnlyHint).toBe(true);
  });

  it("classifies read-only vs mutating MCP tools accurately and extracts call output", () => {
    expect(isMcpToolReadOnly({ name: "get_paper", annotations: { readOnlyHint: true } })).toBe(true);
    expect(isMcpToolReadOnly({ name: "get_paper", annotations: { destructiveHint: true } })).toBe(false);
    expect(isMcpToolReadOnly({ name: "delete_record" })).toBe(false);
    expect(isMcpToolReadOnly({ name: "search_records" })).toBe(true);

    const out = extractMcpToolCallText({
      isError: false,
      content: [{ type: "text", text: "Found 3 citations." }],
    });
    expect(out).toEqual({ text: "Found 3 citations.", isError: false });

    const snippet = buildInboundMcpConfigSnippet("http://127.0.0.1:23119/prism/mcp");
    expect(snippet).toContain("zotero-prism");
    expect(snippet).toContain("http://127.0.0.1:23119/prism/mcp");
  });
});

describe("Custom Skills SKILL.md YAML frontmatter & `/` slash picker (FR-8.5)", () => {
  it("parses and round-trips SKILL.md YAML frontmatter including multiline allowed-tools", () => {
    const md = [
      "---",
      'name: "Statistical Rigor Audit"',
      "trigger: /stats-audit",
      'description: "Verify p-values and sample sizes."',
      "allowed-tools:",
      "  - read_paper_pages",
      "  - get_paper_annotations",
      "---",
      "",
      "Check every reported statistical test and flag missing confidence intervals.",
    ].join("\n");

    const parsed = parseSkillMarkdown(md, { id: "skill-test" });
    expect(parsed.name).toBe("Statistical Rigor Audit");
    expect(parsed.trigger).toBe("/stats-audit");
    expect(parsed.slug).toBe("stats-audit");
    expect(parsed.allowedTools).toEqual(["read_paper_pages", "get_paper_annotations"]);
    expect(parsed.instructions).toContain("missing confidence intervals");

    const roundTripped = parseSkillMarkdown(serializeSkillToMarkdown(parsed), { id: "skill-test" });
    expect(roundTripped.name).toBe(parsed.name);
    expect(roundTripped.trigger).toBe(parsed.trigger);
    expect(roundTripped.allowedTools).toEqual(parsed.allowedTools);
  });

  it("extracts `/` triggers without false positives on URLs or ratios, and ranks slash commands", () => {
    expect(extractSlashCommandQuery("/lit")).toEqual({ query: "lit", startOffset: 0, endOffset: 4 });
    expect(extractSlashCommandQuery("Please run /peer")).toEqual({
      query: "peer",
      startOffset: 11,
      endOffset: 16,
    });
    expect(extractSlashCommandQuery("See https://arxiv.org/abs")).toBeNull();
    expect(extractSlashCommandQuery("input/output")).toBeNull();

    const ranked = scoreAndFilterSlashCommands(
      [
        {
          id: "t1",
          kind: "tool",
          trigger: "/search_openalex",
          label: "search_openalex",
          description: "Search OpenAlex",
          badge: "Tool",
          toolName: "search_openalex",
        },
        {
          id: "s1",
          kind: "skill",
          trigger: "/lit-review",
          label: "Literature Review",
          description: "Synthesize papers",
          badge: "Skill",
          skillId: "builtin-lit-review",
        },
      ],
      "lit",
    );
    expect(ranked[0]!.trigger).toBe("/lit-review");

    const invoked = extractExplicitSlashInvocations(
      "/lit-review compare these using /search_openalex",
      BUILTIN_RESEARCH_SKILLS,
      ["search_openalex", "read_paper_pages"],
    );
    expect(invoked.matchedSkillIds).toEqual(["builtin-lit-review"]);
    expect(invoked.matchedToolNames).toEqual(["search_openalex"]);
  });
});
