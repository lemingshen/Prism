import { describe, expect, it } from "vitest";
import {
  compactMcpToolDefinition,
  LOAD_MCP_TOOLS_NAME,
  resolveDeferredMcpToolsToLoad,
  selectMcpToolsForTurn,
} from "../../src/core/mcpToolSelector";
import type { ExternalMcpServerSummary, McpDiscoveredTool } from "../../src/core/types";

function makeNotionLikeServer(toolCount = 77): ExternalMcpServerSummary {
  const tools: McpDiscoveredTool[] = Array.from({ length: toolCount }, (_, idx) => ({
    name: idx === 0 ? "notion-search" : idx === 1 ? "notion-create-pages" : `notion-tool-${idx}`,
    qualifiedName: `mcp_notion_${idx === 0 ? "notion-search" : idx === 1 ? "notion-create-pages" : `notion-tool-${idx}`}`,
    description:
      `Notion tool #${idx} with verbose API reference documentation. ` + "Detail ".repeat(120),
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query text. " + "Long nested prose. ".repeat(40),
        },
        filter: {
          type: "object",
          description: "Complex nested filter object. " + "Filter docs. ".repeat(40),
          properties: {
            nested: {
              type: "object",
              title: "NestedFilter",
              examples: [{ a: 1 }],
              properties: {
                field: {
                  type: "string",
                  description: "Deeply nested redundant description that should be pruned",
                },
              },
            },
          },
        },
      },
      required: ["query"],
    },
  }));
  return {
    id: "mcp-notion",
    name: "Notion",
    transport: "http",
    enabled: true,
    safetyPolicy: "ask",
    health: "connected",
    hasAuthToken: true,
    tools,
  };
}

function makeTinyServer(): ExternalMcpServerSummary {
  return {
    id: "mcp-small",
    name: "TickTick",
    transport: "http",
    enabled: true,
    safetyPolicy: "ask",
    health: "connected",
    hasAuthToken: true,
    tools: [
      {
        name: "create_task",
        qualifiedName: "mcp_small_create_task",
        description: "Create a to-do task in TickTick.",
        inputSchema: {
          type: "object",
          properties: { title: { type: "string" } },
          required: ["title"],
        },
      },
    ],
  };
}

describe("Smart External MCP Tool Selection & Deferred Loading", () => {
  it("defers massive unmentioned MCP catalogs (e.g. 77 Notion tools) behind a single compact load_mcp_tools meta-tool", () => {
    const notion = makeNotionLikeServer(77);
    const small = makeTinyServer();

    const res = selectMcpToolsForTurn({
      servers: [notion, small],
      conversationText:
        "Explain the attached passage about convolution parameters in easy-to-understand language.",
    });

    // Lightweight server stays eager, massive unmentioned Notion server is deferred
    expect(res.eagerTools.map((t) => t.name)).toEqual(["mcp_small_create_task"]);
    expect(res.deferredServers).toHaveLength(1);
    expect(res.deferredServers[0]?.name).toBe("Notion");
    expect(res.deferredServers[0]?.toolCount).toBe(77);
    expect(res.loaderTool?.name).toBe(LOAD_MCP_TOOLS_NAME);
    expect(res.loaderTool?.description).toContain("Notion (77 tools");
  });

  it("eagerly attaches a large MCP server with compacted schemas when mentioned in conversation or explicitly invoked", () => {
    const notion = makeNotionLikeServer(30);

    const byMention = selectMcpToolsForTurn({
      servers: [notion],
      conversationText: "Please save this literature summary to my Notion workspace.",
    });
    expect(byMention.eagerTools).toHaveLength(30);
    expect(byMention.deferredServers).toHaveLength(0);
    expect(byMention.loaderTool).toBeUndefined();

    // Verify schema compaction trims bloated descriptions & deeply nested annotations
    const rawBytes = JSON.stringify(notion.tools[0]).length;
    const compacted = compactMcpToolDefinition("Notion", notion.tools[0]!);
    const compactBytes = JSON.stringify(compacted).length;
    expect(compactBytes).toBeLessThan(rawBytes);
    expect(compacted.description.length).toBeLessThanOrEqual(365);

    // Explicit slash command for one tool on a large server loads that tool eagerly and defers the rest
    const bySingleTool = selectMcpToolsForTurn({
      servers: [notion],
      explicitToolNames: ["mcp_notion_notion-search"],
      conversationText: "/mcp_notion_notion-search find reading notes",
    });
    expect(bySingleTool.eagerTools.map((t) => t.name)).toEqual(["mcp_notion_notion-search"]);
    expect(bySingleTool.deferredServers).toHaveLength(1);
  });

  it("resolves deferred MCP tools on demand ranked by query keywords", () => {
    const notion = makeNotionLikeServer(77);
    const loaded = resolveDeferredMcpToolsToLoad({
      servers: [notion],
      serverName: "Notion",
      query: "create pages search",
      limit: 5,
    });

    expect(loaded.matchedServer?.name).toBe("Notion");
    expect(loaded.tools).toHaveLength(5);
    const names = loaded.tools.map((t) => t.name);
    expect(names).toContain("mcp_notion_notion-search");
    expect(names).toContain("mcp_notion_notion-create-pages");
  });
});
