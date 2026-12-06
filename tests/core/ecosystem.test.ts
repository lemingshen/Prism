import { describe, expect, it } from "vitest";
import {
  extractHttpUrlsFromText,
  extractReadableTextFromHtml,
  isExplicitExternalSearchQuery,
  isSafeHttpUrl,
  parseBraveResponse,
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
  buildMcpSlashCommandCandidates,
  BUILTIN_RESEARCH_SKILLS,
  extractExplicitSlashInvocations,
  extractSlashCommandQuery,
  filterSlashPickerCommands,
  formatSkillCategoryBadge,
  parseSkillMarkdown,
  scoreAndFilterSlashCommands,
  serializeSkillToMarkdown,
} from "../../src/core/skills";
import { BUILTIN_ZOTERO_TOOLS } from "../../src/host/builtinTools";

describe("External Web Fetch/Search parsers (FR-8.2)", () => {
  it("validates public HTTP(S) URLs, extracts pasted URLs, and cleans HTML bodies", () => {
    expect(isSafeHttpUrl("https://arxiv.org/abs/1706.03762")).toBe(true);
    expect(isSafeHttpUrl("http://127.0.0.1:23119/prism/mcp")).toBe(false);
    expect(isSafeHttpUrl("http://[::1]:23119/prism/mcp")).toBe(false);
    expect(isSafeHttpUrl("http://sub.localhost:8080/api")).toBe(false);
    expect(isSafeHttpUrl("http://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(isSafeHttpUrl("http://172.16.0.1/internal")).toBe(false);
    expect(isSafeHttpUrl("http://[fe80::1]/")).toBe(false);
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

  it("imports Beaver SKILL.md frontmatter aliases (title, command, tools, category, empty tools: []) cleanly", () => {
    const beaverQuick = [
      "---",
      'id: "quick"',
      'title: "Quick answer"',
      'command: "/quick"',
      'description: "Answer directly with no tools."',
      'category: "research"',
      "tools: []",
      "---",
      "",
      "# Quick Answer",
      "Do not call any tools.",
    ].join("\n");

    const parsedQuick = parseSkillMarkdown(beaverQuick, { id: "user-quick" });
    expect(parsedQuick.name).toBe("Quick answer");
    expect(parsedQuick.trigger).toBe("/quick");
    expect(parsedQuick.category).toBe("research");
    expect(parsedQuick.disableTools).toBe(true);
    expect(parsedQuick.allowedTools).toBeUndefined();

    const roundTripped = parseSkillMarkdown(serializeSkillToMarkdown(parsedQuick), {
      id: "user-quick",
    });
    expect(roundTripped.category).toBe("research");
    expect(roundTripped.disableTools).toBe(true);

    const beaverCompare = [
      "---",
      'title: "Compare papers"',
      'command: "/compare-custom"',
      'category: "reading"',
      'tools: ["read_paper_pages", "view_paper_pages"]',
      "---",
      "",
      "Compare two papers side by side.",
    ].join("\n");
    const parsedCompare = parseSkillMarkdown(beaverCompare);
    expect(parsedCompare.trigger).toBe("/compare-custom");
    expect(parsedCompare.category).toBe("reading");
    expect(parsedCompare.allowedTools).toEqual(["read_paper_pages", "view_paper_pages"]);
    expect(parsedCompare.disableTools).toBeUndefined();
  });

  it("ships curated built-in skills with unique IDs/triggers, valid categories, and 100% valid Prism tool names", () => {
    const validToolNames = new Set(BUILTIN_ZOTERO_TOOLS.map((t) => t.name));
    const ids = new Set<string>();
    const slugs = new Set<string>();

    expect(BUILTIN_RESEARCH_SKILLS.length).toBeGreaterThanOrEqual(20);

    for (const skill of BUILTIN_RESEARCH_SKILLS) {
      expect(ids.has(skill.id)).toBe(false);
      expect(slugs.has(skill.slug)).toBe(false);
      ids.add(skill.id);
      slugs.add(skill.slug);

      expect(skill.trigger).toBe(`/${skill.slug}`);
      expect(skill.description.length).toBeGreaterThan(15);
      expect(skill.instructions.length).toBeGreaterThan(40);
      expect(skill.category).toBeTruthy();
      expect(formatSkillCategoryBadge(skill)).not.toBe("Skill");

      // Every recommended tool MUST correspond to a real Prism built-in tool (zero stale Beaver tool names)
      for (const toolName of skill.allowedTools ?? []) {
        expect(validToolNames.has(toolName), `Unknown tool "${toolName}" in skill ${skill.trigger}`).toBe(
          true,
        );
      }
    }

    // Verify `/quick` explicitly disables tools for fast direct answers
    const quick = BUILTIN_RESEARCH_SKILLS.find((s) => s.slug === "quick");
    expect(quick?.disableTools).toBe(true);
    expect(quick?.allowedTools).toBeUndefined();

    // Verify `/` slash picker returns all built-in skills without premature 16-item truncation
    const allCandidates = BUILTIN_RESEARCH_SKILLS.map((s) => ({
      id: `skill:${s.id}`,
      kind: "skill" as const,
      trigger: s.trigger,
      label: s.name,
      description: s.description,
      badge: formatSkillCategoryBadge(s),
      skillId: s.id,
    }));
    expect(scoreAndFilterSlashCommands(allCandidates, "").length).toBe(BUILTIN_RESEARCH_SKILLS.length);
    const annotateMatches = scoreAndFilterSlashCommands(allCandidates, "annotate");
    expect(annotateMatches.some((c) => c.trigger === "/annotate")).toBe(true);
    expect(annotateMatches.some((c) => c.trigger === "/annotate-guide")).toBe(true);
    expect(annotateMatches.some((c) => c.trigger === "/find-annotations")).toBe(true);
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
          trigger: "/fetch_web_url",
          label: "fetch_web_url",
          description: "Fetch web URL",
          badge: "Tool",
          toolName: "fetch_web_url",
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

    const builtInToolsRanked = scoreAndFilterSlashCommands(
      [
        {
          id: "skill:builtin-summarize",
          kind: "skill",
          trigger: "/summarize",
          label: "Summarize Paper",
          description: "Produce a structured summary",
          badge: "Reading",
          skillId: "builtin-summarize",
        },
        {
          id: "tool:math_audit",
          kind: "tool",
          trigger: "/audit-numbers",
          label: "Math & Table Audit",
          description: "Audit tables, sample splits, and percentage gain claims",
          badge: "Audit",
          toolName: "math_audit",
        },
        {
          id: "tool:toy_repro",
          kind: "tool",
          trigger: "/toy-repro",
          label: "Toy Reproduction Lab (.ipynb)",
          description: "Synthesize a self-contained Jupyter Notebook (.ipynb)",
          badge: ".ipynb",
          toolName: "toy_repro",
        },
      ],
      "audit-",
    );
    expect(builtInToolsRanked[0]!.trigger).toBe("/audit-numbers");

    const toyRanked = scoreAndFilterSlashCommands(
      [
        {
          id: "tool:math_audit",
          kind: "tool",
          trigger: "/audit-numbers",
          label: "Math & Table Audit",
          description: "Audit tables",
          badge: "Audit",
          toolName: "math_audit",
        },
        {
          id: "tool:toy_repro",
          kind: "tool",
          trigger: "/toy-repro",
          label: "Toy Reproduction Lab (.ipynb)",
          description: "Synthesize a self-contained Jupyter Notebook (.ipynb)",
          badge: ".ipynb",
          toolName: "toy_repro",
        },
      ],
      "toy",
    );
    expect(toyRanked[0]!.trigger).toBe("/toy-repro");

    const invoked = extractExplicitSlashInvocations(
      "/lit-review compare these using /fetch_web_url and /github",
      BUILTIN_RESEARCH_SKILLS,
      ["fetch_web_url", "read_paper_pages"],
      [{ serverId: "srv-gh", trigger: "/github" }],
    );
    expect(invoked.matchedSkillIds).toEqual(["builtin-lit-review"]);
    expect(invoked.matchedToolNames).toEqual(["fetch_web_url"]);
    expect(invoked.matchedMcpServerIds).toEqual(["srv-gh"]);

    // Interactive `/` picker in composer & edit box displays ONLY skills and server-level MCPs
    const pickerOnly = filterSlashPickerCommands([
      {
        id: "skill:summarize",
        kind: "skill",
        trigger: "/summarize",
        label: "Summarize Paper",
        description: "Summarize the active paper",
        badge: "Reading",
        skillId: "builtin-summarize",
      },
      {
        id: "tool:code_bridge",
        kind: "tool",
        trigger: "/code-bridge",
        label: "Paper ↔ Code Repository Companion",
        description: "Inspect official repo",
        badge: "Code",
        toolName: "code_bridge",
      },
      {
        id: "tool:research_canvas",
        kind: "tool",
        trigger: "/canvas",
        label: "Research Canvas",
        description: "Open spatial canvas",
        badge: "Canvas",
        toolName: "research_canvas",
      },
      {
        id: "mcp-server:srv-gh",
        kind: "mcp",
        trigger: "/github",
        label: "GitHub",
        description: "Use GitHub MCP server",
        badge: "MCP",
        serverId: "srv-gh",
        serverName: "GitHub",
      },
      {
        id: "mcp-tool:srv-gh:search",
        kind: "mcp",
        trigger: "/github:search",
        label: "search",
        description: "Individual MCP tool",
        badge: "MCP",
        serverId: "srv-gh",
        serverName: "GitHub",
        toolName: "search",
      },
    ]);
    expect(pickerOnly.map((c) => c.trigger)).toEqual(["/summarize", "/github"]);
  });

  it("exposes only enabled external MCP server names (not individual tools) in `/` slash commands with collision-safe triggers", () => {
    const usedTriggers = new Set<string>(["/summarize"]);
    const mcpCandidates = buildMcpSlashCommandCandidates(
      [
        {
          id: "srv-github",
          name: "GitHub",
          transport: "http",
          url: "https://mcp.github.example/mcp",
          enabled: true,
          safetyPolicy: "auto-read",
          hasAuthToken: true,
          health: "connected",
          tools: [
            {
              name: "search_issues",
              qualifiedName: "mcp_github_search_issues",
              description: "Search GitHub issues",
              inputSchema: { type: "object", properties: {} },
              readOnlyHint: true,
            },
            {
              name: "get_file",
              qualifiedName: "mcp_github_get_file",
              description: "Get file contents",
              inputSchema: { type: "object", properties: {} },
              readOnlyHint: true,
            },
          ],
        },
        {
          id: "srv-notion",
          name: "Notion",
          transport: "http",
          url: "https://mcp.notion.example/mcp",
          enabled: true,
          safetyPolicy: "ask",
          hasAuthToken: false,
          health: "idle",
          tools: [],
        },
        {
          id: "srv-collide",
          name: "Summarize",
          transport: "http",
          url: "https://mcp.summarize.example/mcp",
          enabled: true,
          safetyPolicy: "ask",
          hasAuthToken: false,
          health: "idle",
          tools: [],
        },
        {
          id: "srv-disabled",
          name: "Disabled MCP",
          transport: "http",
          url: "https://mcp.disabled.example/mcp",
          enabled: false,
          safetyPolicy: "ask",
          hasAuthToken: false,
          health: "idle",
          tools: [],
        },
      ],
      usedTriggers,
    );

    // Disabled server is skipped; only 1 server-level entry per enabled MCP server (zero tool-level entries)
    expect(mcpCandidates).toHaveLength(3);
    expect(mcpCandidates.every((c) => c.toolName === undefined)).toBe(true);
    expect(mcpCandidates.some((c) => c.serverId === "srv-disabled")).toBe(false);

    const ghServer = mcpCandidates.find((c) => c.id === "mcp-server:srv-github");
    expect(ghServer).toBeDefined();
    expect(ghServer?.trigger).toBe("/github");
    expect(ghServer?.label).toBe("GitHub");
    expect(ghServer?.badge).toBe("MCP");
    expect(ghServer?.description).not.toContain("search_issues");
    expect(ghServer?.description).toContain("2 tools");

    // Enabled server with 0 cached tools still shows up for first-use auto-discovery
    const notionServer = mcpCandidates.find((c) => c.id === "mcp-server:srv-notion");
    expect(notionServer?.trigger).toBe("/notion");
    expect(notionServer?.description).toContain("auto-discovers");

    // Server whose slug collides with an existing skill trigger falls back to `/mcp-<slug>`
    const collideServer = mcpCandidates.find((c) => c.id === "mcp-server:srv-collide");
    expect(collideServer?.trigger).toBe("/mcp-summarize");

    // Searching by server name or "mcp" returns only matching server entries
    const byName = scoreAndFilterSlashCommands(mcpCandidates, "github");
    expect(byName.map((c) => c.id)).toEqual(["mcp-server:srv-github"]);

    const byMcp = scoreAndFilterSlashCommands(mcpCandidates, "mcp");
    expect(byMcp.length).toBe(3);
  });

  it("detects explicit Internet/web literature search requests without overriding local library queries", () => {
    expect(
      isExplicitExternalSearchQuery(
        "Help me find some related papers to this paper from the Internet.",
      ),
    ).toBe(true);
    expect(isExplicitExternalSearchQuery("Search online for recent FedConv follow-ups")).toBe(true);
    expect(isExplicitExternalSearchQuery("Find papers on arXiv about heterogeneous FL")).toBe(true);
    expect(isExplicitExternalSearchQuery("联网搜索这篇论文的相关工作")).toBe(true);

    expect(isExplicitExternalSearchQuery("Find related papers in my library")).toBe(false);
    expect(
      isExplicitExternalSearchQuery("Search my library and the internet for related papers"),
    ).toBe(false);
    expect(isExplicitExternalSearchQuery("Summarize section 3 of this paper")).toBe(false);
  });
});
