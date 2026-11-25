/**
 * Built-In Local Inbound MCP Server (FR-8.3):
 * Registers a Streamable HTTP JSON-RPC 2.0 MCP endpoint directly on Zotero's built-in
 * loopback HTTP server (`Zotero.Server.Endpoints["/prism/mcp"]`), requiring zero sidecars.
 *
 * Permission Modes:
 * - `disabled` (default)
 * - `read-only` (search items, full-text, semantic index, annotations, notes, read pages)
 * - `additive` (+ `create_note`)
 * - `ask-for-approval` (+ mutating tools gated by native Zotero confirmation prompt)
 */

import {
  buildInboundMcpConfigSnippet,
  buildMcpJsonRpcError,
  buildMcpJsonRpcSuccess,
  isLoopbackAddress,
  MCP_PROTOCOL_VERSION,
  type JsonRpcRequest,
} from "../core/mcpProtocol";
import type { AnnotationKind, InboundMcpMode, InboundMcpStatus } from "../core/types";
import { getPref, setPref } from "../utils/prefs";
import { annotationManager } from "./annotationManager";
import { PRISM_CHAT_STORE_TAG, PRISM_WORKSPACE_TAG } from "./chatStore";
import { libraryMutationManager } from "./libraryMutationManager";
import { searchStructuredLibrary } from "./librarySearch";
import { logger } from "./logger";
import { extractPaperBundle, selectRelevantPagesFromBundle } from "./pdfTextIndex";
import { semanticIndexManager } from "./semanticIndexManager";

const MCP_ENDPOINT_PATH = "/prism/mcp";
const VALID_MODES = new Set<InboundMcpMode>([
  "disabled",
  "read-only",
  "additive",
  "ask-for-approval",
]);

interface McpExposedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
  minMode: "read-only" | "additive" | "ask-for-approval";
}

const INBOUND_MCP_TOOLS: McpExposedTool[] = [
  {
    name: "search_library_metadata",
    description:
      "Search Zotero items by title, creator, year range, venue, DOI, tag, collection, or keywords.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        title: { type: "string" },
        creator: { type: "string" },
        yearFrom: { type: "integer" },
        yearTo: { type: "integer" },
        venue: { type: "string" },
        doi: { type: "string" },
        tag: { type: "string" },
        collectionKey: { type: "string" },
        limit: { type: "integer" },
      },
    },
    annotations: { readOnlyHint: true },
    minMode: "read-only",
  },
  {
    name: "search_library_fulltext",
    description:
      "Search Zotero's built-in full-text PDF index and return matching page-numbered snippets.",
    inputSchema: {
      type: "object",
      properties: {
        fulltextQuery: { type: "string" },
        collectionKey: { type: "string" },
        tag: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["fulltextQuery"],
    },
    annotations: { readOnlyHint: true },
    minMode: "read-only",
  },
  {
    name: "semantic_search_library",
    description:
      "Run hybrid local vector + lexical semantic search across Prism's local Zotero index.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        tier: { type: "string", enum: ["all", "tier1", "tier2"] },
        collectionKey: { type: "string" },
        tag: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["query"],
    },
    annotations: { readOnlyHint: true },
    minMode: "read-only",
  },
  {
    name: "search_annotations",
    description: "Search PDF highlights, comments, tags, and colors across the Zotero library.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        comment: { type: "string" },
        tag: { type: "string" },
        color: { type: "string" },
        annotationType: { type: "string" },
        author: { type: "string" },
        collectionKey: { type: "string" },
        limit: { type: "integer" },
      },
    },
    annotations: { readOnlyHint: true },
    minMode: "read-only",
  },
  {
    name: "read_paper_pages",
    description: "Read page-numbered text passages from a Zotero paper by itemKey.",
    inputSchema: {
      type: "object",
      properties: {
        itemKey: { type: "string" },
        startPage: { type: "integer" },
        endPage: { type: "integer" },
        query: { type: "string" },
      },
      required: ["itemKey"],
    },
    annotations: { readOnlyHint: true },
    minMode: "read-only",
  },
  {
    name: "get_paper_notes",
    description: "List user-authored child Zotero notes attached to a paper by itemKey.",
    inputSchema: {
      type: "object",
      properties: {
        itemKey: { type: "string" },
        maxNotes: { type: "integer" },
      },
      required: ["itemKey"],
    },
    annotations: { readOnlyHint: true },
    minMode: "read-only",
  },
  {
    name: "read_note_content",
    description: "Read the text content of a Zotero note by noteKey.",
    inputSchema: {
      type: "object",
      properties: { noteKey: { type: "string" } },
      required: ["noteKey"],
    },
    annotations: { readOnlyHint: true },
    minMode: "read-only",
  },
  {
    name: "list_library_taxonomy",
    description: "List existing Zotero collections and library tags.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    minMode: "read-only",
  },
  {
    name: "create_note",
    description: "Create a new Zotero child note or standalone note from Markdown.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        markdown: { type: "string" },
        parentItemKey: { type: "string" },
        standalone: { type: "boolean" },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["title", "markdown"],
    },
    annotations: { readOnlyHint: false },
    minMode: "additive",
  },
  {
    name: "manage_tags",
    description: "Add or remove tags on Zotero items (requires user confirmation).",
    inputSchema: {
      type: "object",
      properties: {
        changes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              itemKey: { type: "string" },
              addTags: { type: "array", items: { type: "string" } },
              removeTags: { type: "array", items: { type: "string" } },
            },
            required: ["itemKey"],
          },
        },
      },
      required: ["changes"],
    },
    annotations: { readOnlyHint: false },
    minMode: "ask-for-approval",
  },
];

function isToolPermitted(tool: McpExposedTool, mode: InboundMcpMode): boolean {
  if (mode === "disabled") return false;
  if (tool.minMode === "read-only") return true;
  if (tool.minMode === "additive") return mode === "additive" || mode === "ask-for-approval";
  return mode === "ask-for-approval";
}

function confirmInboundMutation(title: string, message: string): boolean {
  try {
    const promptSvc = (
      Services as unknown as {
        prompt?: { confirm?: (win: Window | null, title: string, text: string) => boolean };
      }
    )?.prompt;
    const win = Zotero.getMainWindow?.() ?? null;
    if (promptSvc && typeof promptSvc.confirm === "function") {
      return Boolean(promptSvc.confirm(win, title, message));
    }
  } catch (err) {
    logger.error(err, "Failed displaying Zotero MCP approval prompt");
  }
  return false;
}

function getZoteroServerPort(): number {
  try {
    const srv = (Zotero as unknown as { Server?: { port?: number } }).Server;
    if (typeof srv?.port === "number" && srv.port > 0) return srv.port;
    const prefPort = Number(
      (
        Services as unknown as {
          prefs?: { getIntPref?: (k: string, def: number) => number };
        }
      )?.prefs?.getIntPref?.("extensions.zotero.httpServer.port", 23119),
    );
    if (Number.isFinite(prefPort) && prefPort > 0) return prefPort;
  } catch {
    // Fallback to standard Zotero port
  }
  return 23119;
}

class InboundMcpServer {
  private registered = false;

  public getMode(): InboundMcpMode {
    const raw = getPref<string>("inboundMcpMode", "disabled");
    return VALID_MODES.has(raw as InboundMcpMode) ? (raw as InboundMcpMode) : "disabled";
  }

  public getEndpointUrl(): string {
    return `http://127.0.0.1:${getZoteroServerPort()}${MCP_ENDPOINT_PATH}`;
  }

  public getStatus(): InboundMcpStatus {
    const mode = this.getMode();
    const endpointUrl = this.getEndpointUrl();
    const serverApi =
      typeof Zotero !== "undefined"
        ? (Zotero as unknown as { Server?: { isEnabled?: boolean; Endpoints?: Record<string, unknown> } })
            .Server
        : undefined;
    const serverReady = Boolean(serverApi?.Endpoints && serverApi.isEnabled !== false);
    return {
      mode,
      endpointUrl,
      listening: this.registered && serverReady && mode !== "disabled",
      clientConfigSnippet: buildInboundMcpConfigSnippet(endpointUrl),
    };
  }

  public setMode(mode: InboundMcpMode): InboundMcpStatus {
    const safeMode: InboundMcpMode = VALID_MODES.has(mode) ? mode : "disabled";
    setPref("inboundMcpMode", safeMode);
    if (safeMode === "disabled") {
      this.unregisterEndpoint();
    } else {
      this.registerEndpoint();
    }
    return this.getStatus();
  }

  public syncWithPrefs(): void {
    if (this.getMode() === "disabled") {
      this.unregisterEndpoint();
    } else {
      this.registerEndpoint();
    }
  }

  private registerEndpoint(): void {
    if (this.registered || typeof Zotero === "undefined") return;
    const serverApi = (
      Zotero as unknown as {
        Server?: {
          Endpoints?: Record<string, unknown>;
        };
      }
    ).Server;
    if (!serverApi?.Endpoints) {
      logger.debug("Zotero.Server.Endpoints unavailable; inbound MCP server not registered.");
      return;
    }

    const handleRpc = this.handleHttpRequest.bind(this);
    const EndpointCtor = function (this: Record<string, unknown>) {
      // Constructor invoked per request by Zotero.Server
    } as unknown as {
      new (): Record<string, unknown>;
      prototype: Record<string, unknown>;
    };
    EndpointCtor.prototype.supportedMethods = ["POST", "GET", "OPTIONS"];
    EndpointCtor.prototype.supportedDataTypes = ["application/json", "text/plain"];
    EndpointCtor.prototype.permitBookmarklet = false;
    EndpointCtor.prototype.init = async function (requestData: Record<string, unknown>) {
      return handleRpc(requestData);
    };

    serverApi.Endpoints[MCP_ENDPOINT_PATH] = EndpointCtor;
    this.registered = true;
    logger.debug(`Registered Prism inbound MCP endpoint at ${this.getEndpointUrl()}`);
  }

  private unregisterEndpoint(): void {
    if (!this.registered || typeof Zotero === "undefined") return;
    const serverApi = (
      Zotero as unknown as {
        Server?: { Endpoints?: Record<string, unknown> };
      }
    ).Server;
    if (serverApi?.Endpoints && MCP_ENDPOINT_PATH in serverApi.Endpoints) {
      delete serverApi.Endpoints[MCP_ENDPOINT_PATH];
    }
    this.registered = false;
    logger.debug("Unregistered Prism inbound MCP endpoint.");
  }

  private async handleHttpRequest(
    req: Record<string, unknown>,
  ): Promise<[number, string, string]> {
    const mode = this.getMode();
    if (mode === "disabled") {
      return [
        403,
        "application/json",
        JSON.stringify(buildMcpJsonRpcError(null, -32001, "Prism MCP server is disabled.")),
      ];
    }

    // Strict loopback guard (FR-8.3)
    const headers = (req.headers as Record<string, string> | undefined) ?? {};
    const hostHeader = headers.host ?? headers.Host ?? "";
    const remoteAddr = typeof req.remoteAddress === "string" ? req.remoteAddress : "";
    if ((remoteAddr && !isLoopbackAddress(remoteAddr)) || (hostHeader && !isLoopbackAddress(hostHeader))) {
      return [
        403,
        "application/json",
        JSON.stringify(buildMcpJsonRpcError(null, -32001, "Only loopback (127.0.0.1) access is allowed.")),
      ];
    }

    const method = String(req.method ?? "POST").toUpperCase();
    if (method === "OPTIONS") {
      return [204, "text/plain", ""];
    }
    if (method === "GET") {
      return [
        200,
        "application/json",
        JSON.stringify({
          name: "zotero-prism-mcp",
          protocolVersion: MCP_PROTOCOL_VERSION,
          mode,
          endpoint: this.getEndpointUrl(),
        }),
      ];
    }

    let rpc: JsonRpcRequest;
    try {
      const rawData = req.data;
      rpc = (typeof rawData === "string" ? JSON.parse(rawData) : rawData) as JsonRpcRequest;
    } catch {
      return [
        400,
        "application/json",
        JSON.stringify(buildMcpJsonRpcError(null, -32700, "Invalid JSON-RPC request body.")),
      ];
    }

    const id = rpc?.id ?? null;
    if (!rpc || rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
      return [
        400,
        "application/json",
        JSON.stringify(buildMcpJsonRpcError(id, -32600, "Invalid JSON-RPC 2.0 envelope.")),
      ];
    }

    if (rpc.method === "initialize") {
      return [
        200,
        "application/json",
        JSON.stringify(
          buildMcpJsonRpcSuccess(id, {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: {
              name: "zotero-prism",
              version: Zotero.Prism?.data.info?.version ?? "1.0.0",
            },
          }),
        ),
      ];
    }

    // JSON-RPC 2.0 notifications have no `id` and expect HTTP 204/202 with empty body per Streamable HTTP MCP spec
    if (rpc.method.startsWith("notifications/") && rpc.id === undefined) {
      return [204, "text/plain", ""];
    }

    if (rpc.method === "notifications/initialized" || rpc.method === "ping") {
      return [200, "application/json", JSON.stringify(buildMcpJsonRpcSuccess(id, {}))];
    }

    if (rpc.method === "tools/list") {
      const tools = INBOUND_MCP_TOOLS.filter((t) => isToolPermitted(t, mode)).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: t.annotations,
      }));
      return [200, "application/json", JSON.stringify(buildMcpJsonRpcSuccess(id, { tools }))];
    }

    if (rpc.method === "tools/call") {
      const params = rpc.params ?? {};
      const toolName = String(params.name ?? "");
      const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
      const toolDef = INBOUND_MCP_TOOLS.find((t) => t.name === toolName);
      if (!toolDef || !isToolPermitted(toolDef, mode)) {
        return [
          200,
          "application/json",
          JSON.stringify(
            buildMcpJsonRpcError(
              id,
              -32601,
              `Tool "${toolName}" is not permitted under current MCP mode ("${mode}").`,
            ),
          ),
        ];
      }

      try {
        const resultObj = await this.executeInboundTool(toolName, args, mode);
        const rec = resultObj && typeof resultObj === "object" ? (resultObj as { error?: unknown; ok?: unknown }) : {};
        return [
          200,
          "application/json",
          JSON.stringify(
            buildMcpJsonRpcSuccess(id, {
              content: [{ type: "text", text: JSON.stringify(resultObj, null, 2) }],
              isError: Boolean(rec.error || rec.ok === false),
            }),
          ),
        ];
      } catch (err) {
        return [
          200,
          "application/json",
          JSON.stringify(
            buildMcpJsonRpcSuccess(id, {
              content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
              isError: true,
            }),
          ),
        ];
      }
    }

    return [
      200,
      "application/json",
      JSON.stringify(buildMcpJsonRpcError(id, -32601, `Unknown MCP method "${rpc.method}".`)),
    ];
  }

  private async executeInboundTool(
    toolName: string,
    args: Record<string, unknown>,
    mode: InboundMcpMode,
  ): Promise<unknown> {
    const win = Zotero.getMainWindow?.() as Window;

    if (toolName === "search_library_metadata") {
      const hits = await searchStructuredLibrary(win, {
        query: typeof args.query === "string" ? args.query : undefined,
        title: typeof args.title === "string" ? args.title : undefined,
        creator: typeof args.creator === "string" ? args.creator : undefined,
        yearFrom: typeof args.yearFrom === "number" ? args.yearFrom : undefined,
        yearTo: typeof args.yearTo === "number" ? args.yearTo : undefined,
        venue: typeof args.venue === "string" ? args.venue : undefined,
        doi: typeof args.doi === "string" ? args.doi : undefined,
        tag: typeof args.tag === "string" ? args.tag : undefined,
        collectionKey: typeof args.collectionKey === "string" ? args.collectionKey : undefined,
        limit: Number(args.limit) || 12,
      });
      return { count: hits.length, papers: hits };
    }

    if (toolName === "search_library_fulltext") {
      const hits = await searchStructuredLibrary(win, {
        fulltextQuery: String(args.fulltextQuery ?? ""),
        collectionKey: typeof args.collectionKey === "string" ? args.collectionKey : undefined,
        tag: typeof args.tag === "string" ? args.tag : undefined,
        limit: Number(args.limit) || 10,
      });
      return { count: hits.length, papers: hits };
    }

    if (toolName === "semantic_search_library") {
      return semanticIndexManager.hybridSearch(String(args.query ?? ""), {
        tier: args.tier === "tier1" || args.tier === "tier2" ? args.tier : "all",
        collectionKey: typeof args.collectionKey === "string" ? args.collectionKey : undefined,
        tag: typeof args.tag === "string" ? args.tag : undefined,
        limit: Number(args.limit) || 10,
      });
    }

    if (toolName === "search_annotations") {
      const rawType = typeof args.annotationType === "string" ? args.annotationType : "all";
      const { results } = await annotationManager.searchLibraryAnnotations({
        text: typeof args.text === "string" ? args.text : undefined,
        comment: typeof args.comment === "string" ? args.comment : undefined,
        tag: typeof args.tag === "string" ? args.tag : undefined,
        color: typeof args.color === "string" ? args.color : undefined,
        annotationType: rawType as "all" | AnnotationKind,
        author: typeof args.author === "string" ? args.author : undefined,
        collectionKey: typeof args.collectionKey === "string" ? args.collectionKey : undefined,
        limit: Number(args.limit) || 25,
      });
      return { count: results.length, annotations: results };
    }

    if (toolName === "get_paper_notes") {
      const itemKey = String(args.itemKey ?? "").trim();
      const item = await Zotero.Items.getByLibraryAndKeyAsync(Zotero.Libraries.userLibraryID, itemKey);
      if (!item || item.deleted || !item.isRegularItem?.()) {
        return { error: `Paper item "${itemKey}" not found.` };
      }
      const maxNotes = Math.min(25, Math.max(1, Number(args.maxNotes) || 10));
      const notes = (item.getNotes?.() ?? [])
        .slice(0, maxNotes)
        .map((id) => Zotero.Items.get(id))
        .filter((n): n is Zotero.Item => {
          if (!n || n.deleted) return false;
          if (n.hasTag?.(PRISM_CHAT_STORE_TAG) || n.hasTag?.(PRISM_WORKSPACE_TAG)) return false;
          return !String(n.getNote?.() ?? "").includes('data-prism-chat-store="1"');
        })
        .map((n) => ({
          noteKey: n.key,
          text: String(n.getNote?.() ?? "")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 4000),
        }));
      return { count: notes.length, notes };
    }

    if (toolName === "read_paper_pages") {
      const itemKey = String(args.itemKey ?? "").trim();
      const item = await Zotero.Items.getByLibraryAndKeyAsync(Zotero.Libraries.userLibraryID, itemKey);
      if (!item || item.deleted) return { error: `Item "${itemKey}" not found.` };
      const startPage = typeof args.startPage === "number" && args.startPage > 0 ? Math.floor(args.startPage) : undefined;
      const endPage = typeof args.endPage === "number" && args.endPage > 0 ? Math.floor(args.endPage) : undefined;
      const requestedPages: number[] = [];
      if (startPage !== undefined) {
        const upper = Math.min(startPage + 7, endPage ?? startPage + 2);
        for (let p = startPage; p <= upper; p += 1) requestedPages.push(p);
      }
      const bundle = await extractPaperBundle(
        win,
        item,
        startPage ?? null,
        requestedPages.length > 0 ? requestedPages : undefined,
      );
      const pages =
        startPage !== undefined
          ? bundle.pages.filter((p) => p.pageNumber >= startPage && p.pageNumber <= Math.min(startPage + 7, endPage ?? startPage + 2))
          : typeof args.query === "string" && args.query.trim()
            ? selectRelevantPagesFromBundle(bundle, args.query.trim(), { maxPages: 6 })
            : bundle.pages.slice(0, 6);
      return {
        itemKey: bundle.itemKey,
        paperTitle: bundle.paperTitle,
        totalPages: bundle.totalPages ?? bundle.pages.length,
        pages,
      };
    }

    if (toolName === "read_note_content") {
      const note = await libraryMutationManager.readNoteByKey(String(args.noteKey ?? ""));
      return note ?? { error: "Note not found." };
    }

    if (toolName === "list_library_taxonomy") {
      return libraryMutationManager.getLibraryTaxonomy();
    }

    if (toolName === "create_note") {
      if (mode === "ask-for-approval") {
        const ok = confirmInboundMutation(
          "Prism MCP Approval Request",
          `An external MCP client wants to create a Zotero note titled "${String(args.title ?? "Untitled")}". Allow this change?`,
        );
        if (!ok) return { error: "Denied by Zotero user." };
      }
      return libraryMutationManager.saveReplyAsZoteroNote({
        title: String(args.title ?? "MCP Note"),
        markdown: String(args.markdown ?? ""),
        parentItemKey: typeof args.parentItemKey === "string" ? args.parentItemKey : null,
        standalone: Boolean(args.standalone || !args.parentItemKey),
        tags: Array.isArray(args.tags) ? args.tags.map(String) : ["MCP Note"],
      });
    }

    if (toolName === "manage_tags") {
      const changes = Array.isArray(args.changes)
        ? (args.changes as Array<{ itemKey: string; addTags?: string[]; removeTags?: string[] }>)
        : [];
      const ok = confirmInboundMutation(
        "Prism MCP Approval Request",
        `An external MCP client wants to modify tags on ${changes.length} Zotero item(s). Allow this change?`,
      );
      if (!ok) return { error: "Denied by Zotero user." };
      const proposed = await libraryMutationManager.proposeManageTags({ changes });
      if (proposed.error || !proposed.proposal) return { error: proposed.error ?? "Failed." };
      const committed = await libraryMutationManager.commitProposal(proposed.proposal.id, {});
      return { ok: committed?.status === "committed", appliedCount: committed?.appliedCount ?? 0 };
    }

    return { error: `Unsupported tool "${toolName}".` };
  }

  public destroy(): void {
    this.unregisterEndpoint();
  }
}

export const inboundMcpServer = new InboundMcpServer();
