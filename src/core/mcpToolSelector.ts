/**
 * Smart External MCP Tool Selection, Deferred Loading, and Schema Compaction.
 *
 * Large remote MCP servers (for example, Notion's 77-tool catalog totaling ~254 KB / ~64k tokens)
 * severely inflate request latency and input token cost if blindly attached to unrelated paper
 * reading turns. This module:
 * 1. Keeps lightweight MCP servers (`<= 12` tools and `<= 24 KB` total schema bytes) eagerly
 *    attached for instant zero-step invocation and warm prompt caching.
 * 2. Eagerly attaches any server explicitly invoked via `/` commands or mentioned by name/tool in
 *    the active conversation, with schema compaction to trim multi-kilobyte descriptions.
 * 3. Defers unmentioned large servers behind a single compact `load_mcp_tools` meta-tool (~350 B)
 *    that the model can invoke on demand to activate relevant server tools mid-turn.
 *
 * Pure TypeScript (zero Zotero/DOM globals) so every heuristic is 100% unit-testable in Vitest.
 */

import type { ExternalMcpServerSummary, McpDiscoveredTool, ToolDefinition } from "./types";

export const LOAD_MCP_TOOLS_NAME = "load_mcp_tools";
export const EAGER_MCP_MAX_TOOLS = 12;
export const EAGER_MCP_MAX_SCHEMA_BYTES = 24_000;
export const MAX_MCP_TOOL_DESC_CHARS = 360;
export const COMPACT_SCHEMA_BYTE_THRESHOLD = 3_500;
export const MAX_DYNAMICALLY_LOADED_MCP_TOOLS = 20;

export interface DeferredMcpServerInfo {
  id: string;
  name: string;
  toolCount: number;
  sampleToolNames: string[];
}

export interface SelectMcpToolsForTurnResult {
  /** Compacted MCP tools to attach directly on step 0 (sorted deterministically by name). */
  eagerTools: ToolDefinition[];
  /** Large enabled servers deferred behind `LOAD_MCP_TOOLS_NAME` until requested or needed. */
  deferredServers: DeferredMcpServerInfo[];
  /** Compact meta-tool appended when `deferredServers.length > 0`. */
  loaderTool?: ToolDefinition;
}

function clampDescription(raw: string, maxChars: number): string {
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function stripDeepSchemaNoise(node: unknown, depth: number): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => stripDeepSchemaNoise(item, depth + 1));
  }
  if (!node || typeof node !== "object") {
    return node;
  }
  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(src)) {
    // Drop verbose non-structural annotations inside deep nested schemas (depth >= 2)
    if (
      depth >= 2 &&
      (key === "examples" || key === "default" || key === "$comment" || key === "title")
    ) {
      continue;
    }
    if (key === "description" && typeof val === "string") {
      if (depth >= 3) {
        // Keep structural shape (type/enum/properties/required) while dropping deeply nested prose
        continue;
      }
      out[key] = clampDescription(val, depth <= 1 ? 140 : 80);
      continue;
    }
    out[key] = stripDeepSchemaNoise(val, depth + 1);
  }
  return out;
}

/**
 * Converts a discovered MCP tool into a provider-ready `ToolDefinition`, compacting excessively
 * long descriptions and deeply nested schema prose while keeping full JSON Schema validity.
 */
export function compactMcpToolDefinition(
  serverName: string,
  tool: McpDiscoveredTool,
): ToolDefinition {
  const prefixedDesc = `[MCP: ${serverName}] ${tool.description || tool.name}`;
  const description = clampDescription(prefixedDesc, MAX_MCP_TOOL_DESC_CHARS);
  const rawParams =
    tool.inputSchema && typeof tool.inputSchema === "object"
      ? tool.inputSchema
      : { type: "object", properties: {} };

  let parameters = rawParams;
  try {
    const serializedLen = JSON.stringify(rawParams).length;
    if (serializedLen > COMPACT_SCHEMA_BYTE_THRESHOLD) {
      parameters = stripDeepSchemaNoise(rawParams, 0) as Record<string, unknown>;
    }
  } catch {
    parameters = rawParams;
  }

  return {
    name: tool.qualifiedName,
    description,
    parameters,
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isServerReferencedInText(server: ExternalMcpServerSummary, lowerText: string): boolean {
  if (!lowerText) return false;
  const cleanName = server.name.trim().toLowerCase();
  if (cleanName.length >= 2) {
    // Match whole word for ASCII names (e.g. "notion", "github", "linear"), or substring for CJK
    const isAsciiWord = /^[a-z0-9_-]+$/i.test(cleanName);
    if (isAsciiWord) {
      const re = new RegExp(`(?:^|[^a-z0-9_])${escapeRegExp(cleanName)}(?:$|[^a-z0-9_])`, "i");
      if (re.test(lowerText)) return true;
    } else if (lowerText.includes(cleanName)) {
      return true;
    }
  }
  for (const tool of server.tools) {
    const rawName = tool.name.trim().toLowerCase();
    const qualName = tool.qualifiedName.trim().toLowerCase();
    if (qualName && lowerText.includes(qualName)) return true;
    if (rawName.length >= 6 && lowerText.includes(rawName)) return true;
  }
  return false;
}

/**
 * Selects which external MCP tools should be sent eagerly on step 0 vs deferred behind
 * `load_mcp_tools` so massive external MCP catalogs never stall unrelated paper-reading turns.
 */
export function selectMcpToolsForTurn(input: {
  servers: ExternalMcpServerSummary[];
  requestedServerIds?: Iterable<string>;
  explicitToolNames?: Iterable<string>;
  conversationText?: string;
}): SelectMcpToolsForTurnResult {
  const requestedSet = new Set(input.requestedServerIds ?? []);
  const explicitToolsSet = new Set(input.explicitToolNames ?? []);
  const lowerText = (input.conversationText ?? "").toLowerCase();

  const enabledServers = input.servers
    .filter((srv) => srv.enabled && srv.tools.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));

  if (enabledServers.length === 0) {
    return { eagerTools: [], deferredServers: [] };
  }

  const eagerTools: ToolDefinition[] = [];
  const deferredServers: DeferredMcpServerInfo[] = [];
  let eagerSchemaBytes = 0;

  for (const srv of enabledServers) {
    const compacted = srv.tools
      .map((tool) => compactMcpToolDefinition(srv.name, tool))
      .sort((a, b) => a.name.localeCompare(b.name));
    const serverBytes = compacted.reduce((acc, t) => acc + JSON.stringify(t).length, 0);

    const explicitlyInvokedTools = compacted.filter((t) => explicitToolsSet.has(t.name));
    const explicitlyRequestedServer = requestedSet.has(srv.id);
    const mentionedInConversation = isServerReferencedInText(srv, lowerText);

    if (explicitlyInvokedTools.length > 0 && !explicitlyRequestedServer && compacted.length > EAGER_MCP_MAX_TOOLS) {
      // User invoked specific tool(s) on a huge server via slash command: attach those exact tools
      // eagerly and keep the rest of the server available via `load_mcp_tools`.
      eagerTools.push(...explicitlyInvokedTools);
      deferredServers.push({
        id: srv.id,
        name: srv.name,
        toolCount: srv.tools.length,
        sampleToolNames: srv.tools.slice(0, 6).map((t) => t.name),
      });
      continue;
    }

    if (explicitlyRequestedServer || mentionedInConversation) {
      eagerTools.push(...compacted);
      continue;
    }

    const fitsEagerBudget =
      srv.tools.length <= EAGER_MCP_MAX_TOOLS &&
      serverBytes <= EAGER_MCP_MAX_SCHEMA_BYTES &&
      eagerTools.length + compacted.length <= EAGER_MCP_MAX_TOOLS &&
      eagerSchemaBytes + serverBytes <= EAGER_MCP_MAX_SCHEMA_BYTES;

    if (fitsEagerBudget) {
      eagerTools.push(...compacted);
      eagerSchemaBytes += serverBytes;
    } else {
      deferredServers.push({
        id: srv.id,
        name: srv.name,
        toolCount: srv.tools.length,
        sampleToolNames: srv.tools.slice(0, 6).map((t) => t.name),
      });
    }
  }

  eagerTools.sort((a, b) => a.name.localeCompare(b.name));

  if (deferredServers.length === 0) {
    return { eagerTools, deferredServers };
  }

  const serverSummary = deferredServers
    .map((s) => `${s.name} (${s.toolCount} tools, e.g. ${s.sampleToolNames.slice(0, 4).join(", ")})`)
    .join("; ");

  const loaderTool: ToolDefinition = {
    name: LOAD_MCP_TOOLS_NAME,
    description: `Load external MCP server tools on demand when needed. Connected deferred servers: ${serverSummary}. Call this ONLY if the user's request requires interacting with one of these external services.`,
    parameters: {
      type: "object",
      properties: {
        server_name: {
          type: "string",
          description: "Name of the connected MCP server to load tools from (e.g., 'Notion').",
        },
        query: {
          type: "string",
          description:
            "Optional short keywords describing the action you need (e.g., 'search page', 'create issue') so only the most relevant tools are activated.",
        },
      },
      required: ["server_name"],
    },
  };

  return { eagerTools, deferredServers, loaderTool };
}

/**
 * Resolves a `load_mcp_tools` call by matching the target server and ranking its tools against
 * optional query keywords, returning up to `MAX_DYNAMICALLY_LOADED_MCP_TOOLS` compacted tools.
 */
export function resolveDeferredMcpToolsToLoad(input: {
  servers: ExternalMcpServerSummary[];
  serverName: string;
  query?: string;
  limit?: number;
}): {
  matchedServer?: ExternalMcpServerSummary;
  tools: ToolDefinition[];
} {
  const needle = input.serverName.trim().toLowerCase();
  const enabled = input.servers.filter((s) => s.enabled && s.tools.length > 0);
  const matchedServer =
    enabled.find((s) => s.name.trim().toLowerCase() === needle) ??
    enabled.find((s) => s.name.trim().toLowerCase().includes(needle)) ??
    enabled.find((s) => s.id.toLowerCase() === needle);

  if (!matchedServer) {
    return { tools: [] };
  }

  const maxCount = Math.max(1, input.limit ?? MAX_DYNAMICALLY_LOADED_MCP_TOOLS);
  const queryTokens = (input.query ?? "")
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff]+/i)
    .map((tok) => tok.trim())
    .filter((tok) => tok.length >= 2);

  let selected = matchedServer.tools;
  if (queryTokens.length > 0 && selected.length > maxCount) {
    const scored = selected.map((tool) => {
      const hay = `${tool.name} ${tool.description}`.toLowerCase();
      let score = 0;
      for (const tok of queryTokens) {
        if (tool.name.toLowerCase().includes(tok)) score += 4;
        else if (hay.includes(tok)) score += 1;
      }
      return { tool, score };
    });
    scored.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name));
    selected = scored.slice(0, maxCount).map((s) => s.tool);
  } else if (selected.length > maxCount) {
    selected = [...selected].sort((a, b) => a.name.localeCompare(b.name)).slice(0, maxCount);
  }

  return {
    matchedServer,
    tools: selected
      .map((tool) => compactMcpToolDefinition(matchedServer.name, tool))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
