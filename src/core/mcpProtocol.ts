/**
 * Pure TypeScript Model Context Protocol (MCP) JSON-RPC 2.0 protocol helpers (FR-8.3 & FR-8.4).
 * Covers Streamable HTTP / SSE parsing, loopback enforcement, tool name qualification,
 * read-only annotation heuristics, and client configuration snippet generation.
 * Zero Zotero/DOM globals — 100% unit-testable in Vitest.
 */

import type { McpDiscoveredTool } from "./types";

export const MCP_PROTOCOL_VERSION = "2025-03-26";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export function buildMcpJsonRpcRequest(
  id: string | number,
  method: string,
  params?: Record<string, unknown>,
): JsonRpcRequest {
  return params ? { jsonrpc: "2.0", id, method, params } : { jsonrpc: "2.0", id, method };
}

export function buildMcpJsonRpcSuccess(
  id: string | number | null,
  result: unknown,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

export function buildMcpJsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

/**
 * Strictly validates that an inbound MCP HTTP request originates from loopback (`FR-8.3`).
 */
export function isLoopbackAddress(hostOrIp?: string | null): boolean {
  const cleaned = (hostOrIp ?? "").trim().toLowerCase();
  if (!cleaned) return true; // Local Zotero.Server.Endpoints binds 127.0.0.1 by default

  let host = cleaned;
  if (host.startsWith("[")) {
    // Bracketed IPv6 like `[::1]` or `[::1]:23119`
    const close = host.indexOf("]");
    if (close !== -1) {
      host = host.slice(1, close);
    }
  } else {
    // Strip single `:port` suffix (do NOT strip multi-colon bare IPv6 like `::1` or `::ffff:127.0.0.1`)
    const firstColon = host.indexOf(":");
    const lastColon = host.lastIndexOf(":");
    if (firstColon !== -1 && firstColon === lastColon) {
      host = host.slice(0, firstColon);
    }
  }

  return (
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "::ffff:127.0.0.1" ||
    host === "localhost"
  );
}

/**
 * Parses either a direct JSON-RPC response body OR a Streamable HTTP `text/event-stream` SSE body
 * returned by an external MCP server (`FR-8.4`).
 */
export function parseMcpHttpResponse(
  rawBody: string,
  contentType = "application/json",
): JsonRpcResponse | null {
  const trimmed = rawBody.trim();
  if (!trimmed) return null;

  if (contentType.toLowerCase().includes("text/event-stream") || trimmed.startsWith("event:") || trimmed.startsWith("data:")) {
    const blocks = trimmed.replace(/\r\n?/g, "\n").split(/\n\n+/);
    let lastValid: JsonRpcResponse | null = null;
    for (const block of blocks) {
      const dataLines = block
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .filter(Boolean);
      if (dataLines.length === 0) continue;
      const joined = dataLines.join("\n");
      try {
        const parsed = JSON.parse(joined) as JsonRpcResponse;
        if (parsed && parsed.jsonrpc === "2.0") {
          lastValid = parsed;
        }
      } catch {
        // Ignore non-JSON SSE heartbeat frames
      }
    }
    return lastValid;
  }

  try {
    const parsed = JSON.parse(trimmed) as JsonRpcResponse;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Creates a safe provider-compatible qualified tool name (`^[a-zA-Z0-9_-]{1,64}$`) for an
 * external MCP server tool so it never collides with built-in Zotero tools (`FR-8.4`).
 */
export function qualifyMcpToolName(serverId: string, rawToolName: string): string {
  const sSlug =
    serverId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 14) || "srv";
  const tSlug =
    rawToolName
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 42) || "tool";
  return `mcp_${sSlug}_${tSlug}`.slice(0, 64);
}

const READ_ONLY_VERB_RE =
  /^(get|list|search|find|read|fetch|query|lookup|inspect|describe|show|check|count|resolve|view|browse)[_-]?/i;
const MUTATING_VERB_RE =
  /(create|write|update|edit|delete|remove|drop|insert|patch|set|put|post|send|execute|run|apply|modify|add|move|rename|clear|purge)/i;

/**
 * Determines whether a discovered MCP tool is safe to auto-run under the `auto-read` policy (`FR-8.4`).
 * Trusts explicit MCP `annotations.readOnlyHint` first; falls back to conservative verb inspection.
 */
export function isMcpToolReadOnly(tool: {
  name: string;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  readOnlyHint?: boolean;
}): boolean {
  if (tool.annotations?.destructiveHint === true) return false;
  if (typeof tool.annotations?.readOnlyHint === "boolean") {
    return tool.annotations.readOnlyHint;
  }
  if (typeof tool.readOnlyHint === "boolean") {
    return tool.readOnlyHint;
  }
  if (MUTATING_VERB_RE.test(tool.name)) return false;
  return READ_ONLY_VERB_RE.test(tool.name);
}

export function normalizeDiscoveredMcpTools(
  serverId: string,
  rawTools: unknown,
): McpDiscoveredTool[] {
  if (!Array.isArray(rawTools)) return [];
  const out: McpDiscoveredTool[] = [];
  const usedQualified = new Set<string>();
  for (const raw of rawTools) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as {
      name?: unknown;
      description?: unknown;
      inputSchema?: unknown;
      annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
    };
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) continue;
    const inputSchema =
      obj.inputSchema && typeof obj.inputSchema === "object"
        ? (obj.inputSchema as Record<string, unknown>)
        : { type: "object", properties: {} };
    const baseQualified = qualifyMcpToolName(serverId, name);
    let qualifiedName = baseQualified;
    let suffix = 2;
    while (usedQualified.has(qualifiedName)) {
      const tag = `_${suffix}`;
      qualifiedName = `${baseQualified.slice(0, Math.max(1, 64 - tag.length))}${tag}`;
      suffix += 1;
    }
    usedQualified.add(qualifiedName);
    out.push({
      name,
      qualifiedName,
      description: typeof obj.description === "string" ? obj.description.trim() : name,
      inputSchema,
      readOnlyHint: isMcpToolReadOnly({ name, annotations: obj.annotations }),
    });
  }
  return out;
}

/**
 * Formats an MCP `tools/call` result payload into concise text for the LLM tool loop.
 */
export function extractMcpToolCallText(result: unknown): { text: string; isError: boolean } {
  if (!result || typeof result !== "object") {
    return { text: String(result ?? ""), isError: false };
  }
  const obj = result as {
    isError?: boolean;
    content?: Array<{ type?: string; text?: string; mimeType?: string; data?: string }>;
  };
  const parts: string[] = [];
  if (Array.isArray(obj.content)) {
    for (const block of obj.content) {
      if (block.type === "text" && typeof block.text === "string") {
        parts.push(block.text);
      } else if (block.type === "image") {
        parts.push(`[Image output: ${block.mimeType ?? "image/*"}]`);
      } else {
        parts.push(JSON.stringify(block));
      }
    }
  } else {
    parts.push(JSON.stringify(result));
  }
  return {
    text: parts.join("\n").slice(0, 12_000),
    isError: Boolean(obj.isError),
  };
}

/**
 * Builds a copy-ready MCP client config snippet for Claude Code, Cursor, Claude Desktop, and Cherry Studio (`FR-8.3`).
 */
export function buildInboundMcpConfigSnippet(endpointUrl: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        "zotero-prism": {
          type: "streamable-http",
          url: endpointUrl,
        },
      },
    },
    null,
    2,
  );
}
