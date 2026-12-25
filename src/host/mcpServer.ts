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
  getDescendantCollectionKeys,
  parseEditNoteOccurrenceIndex,
  resolveCollectionReferences,
} from "../core/libraryMutations";
import {
  acceptHeaderRequestsEventStream,
  buildInboundMcpConfigSnippet,
  buildMcpJsonRpcError,
  buildMcpJsonRpcSuccess,
  getHeaderCaseInsensitive,
  isAllowedLoopbackOrigin,
  isLoopbackAddress,
  MCP_LATEST_PROTOCOL_VERSION,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
  negotiateMcpProtocolVersion,
  utf8ByteLength,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from "../core/mcpProtocol";
import { isPrivacyGuardActive } from "../core/privacyGuard";
import type {
  AnnotationKind,
  InboundMcpMode,
  InboundMcpStatus,
  InboundMcpTestResult,
} from "../core/types";
import { getPref, setPref } from "../utils/prefs";
import { annotationManager } from "./annotationManager";
import { PRISM_BRIEF_TAG, PRISM_CHAT_STORE_TAG, PRISM_WORKSPACE_TAG } from "./chatStore";
import { libraryMutationManager } from "./libraryMutationManager";
import { searchStructuredLibrary } from "./librarySearch";
import { logger } from "./logger";
import {
  getPrivacyGuardConfig,
  isZoteroItemBlockedForCloudProvider,
  listLibraryCollectionsWithHierarchyStrict,
} from "./privacyGuardHost";
import { resolveMainWindowFromContext } from "./zotero11Compat";
import { extractPaperBundle, selectRelevantPagesFromBundle } from "./pdfTextIndex";
import { detectReadingContext } from "./contextDetector";
import { semanticIndexManager } from "./semanticIndexManager";

const MCP_ENDPOINT_PATH = "/prism/mcp";
const MAX_TRACKED_SESSIONS = 200;
const EXTERNAL_METADATA_PRIVACY_PROBE_URL = "https://api.crossref.org/works";
const VALID_MODES = new Set<InboundMcpMode>([
  "disabled",
  "read-only",
  "additive",
  "ask-for-approval",
]);

interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

interface McpExposedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: McpToolAnnotations;
  minMode: "read-only" | "additive" | "ask-for-approval";
}

const READ_ONLY_LOCAL_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const INBOUND_MCP_TOOLS: McpExposedTool[] = [
  {
    name: "get_active_paper_metadata",
    description:
      "Retrieve full structured bibliographic metadata, tags, and collections for the active Zotero paper or a specific itemKey.",
    inputSchema: {
      type: "object",
      properties: {
        itemKey: { type: "string", description: "Optional Zotero item key. Defaults to the currently active paper." },
        libraryID: { type: "integer", description: "Optional Zotero library ID (defaults to user library)." },
      },
    },
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
    minMode: "read-only",
  },
  {
    name: "search_library_metadata",
    description:
      "Search Zotero items by title, creator, year range, venue, DOI, tag, collection, or keywords.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "General keyword query across title, creators, abstract, and tags." },
        title: { type: "string", description: "Substring filter for item title." },
        creator: { type: "string", description: "Author or creator name filter." },
        yearFrom: { type: "integer", description: "Minimum publication year (inclusive)." },
        yearTo: { type: "integer", description: "Maximum publication year (inclusive)." },
        venue: { type: "string", description: "Journal, conference, or repository name filter." },
        doi: { type: "string", description: "Exact or partial DOI." },
        tag: { type: "string", description: "Filter items carrying this Zotero tag." },
        collectionKey: { type: "string", description: "Filter by collection key, name, or 'Parent / Child' path." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
        limit: { type: "integer", description: "Maximum number of items to return (default 12)." },
      },
    },
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
    minMode: "read-only",
  },
  {
    name: "search_library_fulltext",
    description:
      "Search Zotero's built-in full-text PDF index and return matching page-numbered snippets.",
    inputSchema: {
      type: "object",
      properties: {
        fulltextQuery: { type: "string", description: "Phrase or keywords to search inside indexed PDF text." },
        collectionKey: { type: "string", description: "Optional collection key, name, or path filter." },
        tag: { type: "string", description: "Optional Zotero tag filter." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
        limit: { type: "integer", description: "Maximum results to return (default 10)." },
      },
      required: ["fulltextQuery"],
    },
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
    minMode: "read-only",
  },
  {
    name: "semantic_search_library",
    description:
      "Run hybrid local vector + lexical semantic search across Prism's local Zotero index.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Natural-language research question or concept to search for." },
        tier: { type: "string", enum: ["all", "tier1", "tier2"], description: "Index tier: 'tier1' (metadata/abstracts), 'tier2' (full-text chunks), or 'all'." },
        collectionKey: { type: "string", description: "Optional collection key, name, or path filter." },
        tag: { type: "string", description: "Optional Zotero tag filter." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
        limit: { type: "integer", description: "Maximum results to return (default 10)." },
      },
      required: ["query"],
    },
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
    minMode: "read-only",
  },
  {
    name: "get_paper_annotations",
    description:
      "Retrieve PDF highlights, comments, colors, and tags for the active Zotero paper or a specified itemKey.",
    inputSchema: {
      type: "object",
      properties: {
        itemKey: { type: "string", description: "Optional Zotero item key. Defaults to the active paper." },
        text: { type: "string", description: "Filter by highlighted quote text." },
        comment: { type: "string", description: "Filter by annotation margin comment text." },
        tag: { type: "string", description: "Filter by annotation tag." },
        color: { type: "string", description: "Filter by highlight color name or hex code." },
        annotationType: { type: "string", description: "Annotation type filter (e.g. 'all', 'highlight', 'underline', 'note', 'image')." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
        limit: { type: "integer", description: "Maximum annotations to return (default 40)." },
      },
    },
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
    minMode: "read-only",
  },
  {
    name: "search_annotations",
    description: "Search PDF highlights, comments, tags, and colors across the Zotero library.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Filter by highlighted text substring." },
        comment: { type: "string", description: "Filter by comment substring." },
        tag: { type: "string", description: "Filter by annotation tag." },
        color: { type: "string", description: "Filter by highlight color name or hex." },
        annotationType: { type: "string", description: "Annotation type filter ('all', 'highlight', 'underline', 'note', 'image')." },
        author: { type: "string", description: "Filter by parent paper author." },
        collectionKey: { type: "string", description: "Filter by collection key, name, or path." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
        limit: { type: "integer", description: "Maximum annotations to return (default 25)." },
      },
    },
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
    minMode: "read-only",
  },
  {
    name: "read_paper_pages",
    description: "Read page-numbered text passages from a Zotero paper by itemKey.",
    inputSchema: {
      type: "object",
      properties: {
        itemKey: { type: "string", description: "Zotero item key of the paper (or PDF attachment)." },
        startPage: { type: "integer", description: "1-based starting page number (reads up to 8 pages per call)." },
        endPage: { type: "integer", description: "1-based ending page number (inclusive)." },
        query: { type: "string", description: "Optional search query to automatically pick the most relevant pages when startPage is omitted." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
      },
      required: ["itemKey"],
    },
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
    minMode: "read-only",
  },
  {
    name: "get_paper_notes",
    description: "List user-authored child Zotero notes attached to a paper by itemKey.",
    inputSchema: {
      type: "object",
      properties: {
        itemKey: { type: "string", description: "Zotero item key of the paper." },
        maxNotes: { type: "integer", description: "Maximum child notes to return (1-25, default 10)." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
      },
      required: ["itemKey"],
    },
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
    minMode: "read-only",
  },
  {
    name: "read_note_content",
    description: "Read the text content of a Zotero note by noteKey.",
    inputSchema: {
      type: "object",
      properties: {
        noteKey: { type: "string", description: "Zotero item key of the note." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
      },
      required: ["noteKey"],
    },
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
    minMode: "read-only",
  },
  {
    name: "list_library_taxonomy",
    description: "List existing Zotero collections (with hierarchical paths) and library tags.",
    inputSchema: {
      type: "object",
      properties: {
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
      },
    },
    annotations: READ_ONLY_LOCAL_ANNOTATIONS,
    minMode: "read-only",
  },
  {
    name: "inspect_library_metadata_issues",
    description:
      "Inspect Zotero items for missing DOIs, abstracts, dates, venues, creators, or tags.",
    inputSchema: {
      type: "object",
      properties: {
        itemKeys: { type: "array", items: { type: "string" }, description: "Specific Zotero item keys to audit." },
        collectionKey: { type: "string", description: "Optional collection key, name, or path to audit." },
        lookupExternal: { type: "boolean", description: "When true, query Crossref/arXiv to suggest missing fields for non-private papers." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
        limit: { type: "integer", description: "Maximum items to audit (default 10)." },
      },
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    minMode: "read-only",
  },
  {
    name: "create_note",
    description: "Create a new Zotero child note or standalone note from Markdown.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Note heading/title." },
        markdown: { type: "string", description: "Note body in Markdown." },
        parentItemKey: { type: "string", description: "Optional parent paper itemKey to attach as a child note." },
        standalone: { type: "boolean", description: "Create a standalone top-level note when true or when parentItemKey is omitted." },
        tags: { type: "array", items: { type: "string" }, description: "Optional tags to apply to the new note." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
      },
      required: ["title", "markdown"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    minMode: "additive",
  },
  {
    name: "edit_note",
    description:
      "Apply a targeted search-and-replace edit to an existing Zotero note (requires user confirmation).",
    inputSchema: {
      type: "object",
      properties: {
        noteKey: { type: "string", description: "Zotero key of the note to edit." },
        findText: { type: "string", description: "Exact text snippet to find in the note." },
        replaceText: { type: "string", description: "Replacement text." },
        occurrenceIndex: { type: "string", description: "Optional 1-based match index (e.g. '1') or 'all'." },
        summary: { type: "string", description: "Brief description of the edit." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
      },
      required: ["noteKey", "findText", "replaceText"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    minMode: "ask-for-approval",
  },
  {
    name: "manage_tags",
    description: "Add or remove tags on Zotero items (requires user confirmation).",
    inputSchema: {
      type: "object",
      properties: {
        changes: {
          type: "array",
          description: "List of per-item tag additions and removals.",
          items: {
            type: "object",
            properties: {
              itemKey: { type: "string", description: "Target Zotero item key." },
              addTags: { type: "array", items: { type: "string" }, description: "Tags to add." },
              removeTags: { type: "array", items: { type: "string" }, description: "Tags to remove." },
            },
            required: ["itemKey"],
          },
        },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
      },
      required: ["changes"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    minMode: "ask-for-approval",
  },
  {
    name: "assign_collections",
    description:
      "Add or remove Zotero items from collections by key, name, or hierarchical 'Parent / Child' path (requires user confirmation).",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "Brief description of the collection change." },
        createIfMissing: { type: "boolean", description: "Create missing collections automatically when true." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
        assignments: {
          type: "array",
          description: "Per-item collection additions and removals.",
          items: {
            type: "object",
            properties: {
              itemKey: { type: "string", description: "Target Zotero item key." },
              addCollections: { type: "array", items: { type: "string" }, description: "Collection keys, names, or 'Parent / Child' paths to add." },
              removeCollections: { type: "array", items: { type: "string" }, description: "Collection keys, names, or paths to remove." },
              createIfMissing: { type: "boolean", description: "Create missing collections for this item." },
            },
            required: ["itemKey"],
          },
        },
      },
      required: ["assignments"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    minMode: "ask-for-approval",
  },
  {
    name: "update_metadata",
    description:
      "Update bibliographic metadata fields, creators, or itemType on Zotero items (requires user confirmation).",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "Brief description of the metadata update." },
        libraryID: { type: "integer", description: "Optional Zotero library ID." },
        updates: {
          type: "array",
          description: "Per-item metadata updates.",
          items: {
            type: "object",
            properties: {
              itemKey: { type: "string", description: "Target Zotero item key." },
              fields: {
                type: "object",
                description: "Map of Zotero field names to values (e.g. DOI, date, publicationTitle, abstractNote, url, volume, issue, pages).",
                properties: {},
                additionalProperties: { type: "string" },
              },
              authors: { type: "array", items: { type: "string" }, description: "Ordered list of full author names." },
              itemType: { type: "string", description: "Optional target Zotero itemType (e.g. journalArticle, conferencePaper, preprint)." },
              autoLookupExternal: { type: "boolean", description: "Query Crossref/arXiv to fill missing fields for non-private items." },
              overwriteExisting: { type: "boolean", description: "Overwrite already-populated fields (defaults to false)." },
            },
            required: ["itemKey"],
          },
        },
      },
      required: ["updates"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    minMode: "ask-for-approval",
  },
];

function generateSessionId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `prism-${crypto.randomUUID()}`;
    }
  } catch {
    // Fall through to timestamp + random hex
  }
  const rand = Math.random().toString(16).slice(2, 14).padEnd(12, "0");
  return `prism-${Date.now().toString(36)}-${rand}`;
}

function getPrismVersion(): string {
  try {
    if (typeof Zotero !== "undefined" && Zotero.Prism?.data?.info?.version) {
      return String(Zotero.Prism.data.info.version);
    }
  } catch {
    // Fallback
  }
  return "1.0.0";
}

function ensureZoteroResponseCodes(serverApi: { responseCodes?: Record<number, string> }): void {
  const codes = serverApi.responseCodes;
  if (!codes || typeof codes !== "object") return;
  if (!codes[202]) codes[202] = "Accepted";
  if (!codes[405]) codes[405] = "Method Not Allowed";
  if (!codes[406]) codes[406] = "Not Acceptable";
  if (!codes[415]) codes[415] = "Unsupported Media Type";
}

function isRpcNotificationOrClientResponse(msg: unknown): boolean {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return false;
  const rec = msg as Record<string, unknown>;
  if (rec.jsonrpc !== "2.0") return false;
  // Client JSON-RPC response (result/error without method)
  if (typeof rec.method !== "string" && ("result" in rec || "error" in rec)) {
    return true;
  }
  // JSON-RPC 2.0 notification: has method, omits `id`
  if (typeof rec.method === "string" && rec.id === undefined) {
    return true;
  }
  return false;
}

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
    const win = resolveMainWindowFromContext() ?? null;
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
  private readonly sessions = new Map<string, { protocolVersion: string; createdAt: number }>();

  public getMode(): InboundMcpMode {
    const raw = getPref<string>("inboundMcpMode", "disabled");
    return VALID_MODES.has(raw as InboundMcpMode) ? (raw as InboundMcpMode) : "disabled";
  }

  public getEndpointUrl(): string {
    return `http://127.0.0.1:${getZoteroServerPort()}${MCP_ENDPOINT_PATH}`;
  }

  public getPermittedToolCount(mode = this.getMode()): number {
    return INBOUND_MCP_TOOLS.filter((t) => isToolPermitted(t, mode)).length;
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
      toolCount: this.getPermittedToolCount(mode),
      protocolVersion: MCP_LATEST_PROTOCOL_VERSION,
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

  private createSession(protocolVersion: string): string {
    if (this.sessions.size >= MAX_TRACKED_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey) this.sessions.delete(oldestKey);
    }
    const id = generateSessionId();
    this.sessions.set(id, { protocolVersion, createdAt: Date.now() });
    return id;
  }

  private buildHttpResponse(
    status: number,
    body: string,
    opts?: {
      contentType?: string;
      loopbackOrigin?: string;
      extraHeaders?: Record<string, string>;
    },
  ): [number, Record<string, string>, string] {
    const headers: Record<string, string> = {
      "Cache-Control": "no-store",
    };
    if (opts?.contentType) {
      headers["Content-Type"] = opts.contentType;
    }
    if (body.length > 0) {
      // Explicit UTF-8 Content-Length helps HTTP/1.1 clients (fetch/undici, reqwest, httpx)
      // frame Zotero's HTTP/1.0 responses cleanly without waiting on EOF.
      // Omit when empty because Zotero.Server._generateResponse appends Content-Length: 0.
      headers["Content-Length"] = String(utf8ByteLength(body));
    }
    if (opts?.loopbackOrigin) {
      headers["Access-Control-Allow-Origin"] = opts.loopbackOrigin;
      headers["Access-Control-Allow-Methods"] = "POST, GET, DELETE, OPTIONS";
      headers["Access-Control-Allow-Headers"] =
        "Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID";
      headers["Access-Control-Expose-Headers"] = "Mcp-Session-Id, MCP-Protocol-Version";
      headers["Vary"] = "Origin";
    }
    if (opts?.extraHeaders) {
      for (const [k, v] of Object.entries(opts.extraHeaders)) {
        if (v !== undefined && v !== "") {
          headers[k] = v;
        }
      }
    }
    return [status, headers, body];
  }

  private registerEndpoint(): void {
    if (this.registered || typeof Zotero === "undefined") return;
    const serverApi = (
      Zotero as unknown as {
        Server?: {
          Endpoints?: Record<string, unknown>;
          responseCodes?: Record<number, string>;
        };
      }
    ).Server;
    if (!serverApi?.Endpoints) {
      logger.debug("Zotero.Server.Endpoints unavailable; inbound MCP server not registered.");
      return;
    }

    // Ensure Zotero's HTTP/1.0 serializer has valid reason phrases for 202 and 405
    ensureZoteroResponseCodes(serverApi);

    const handleRpc = this.handleHttpRequest.bind(this);
    const EndpointCtor = function (this: Record<string, unknown>) {
      // Constructor invoked per request by Zotero.Server
    } as unknown as {
      new (): Record<string, unknown>;
      prototype: Record<string, unknown>;
    };
    EndpointCtor.prototype.supportedMethods = ["POST", "GET", "DELETE", "OPTIONS"];
    EndpointCtor.prototype.supportedDataTypes = ["application/json"];
    EndpointCtor.prototype.permitBookmarklet = false;
    // Allow local Electron/Chromium-based AI clients (Cherry Studio, Cursor, VS Code,
    // Windsurf, Cline, local MCP Inspector) that send `Mozilla/` User-Agent or loopback
    // `Origin` headers without Zotero silently dropping their TCP sockets.
    // Anti-CSRF & DNS-rebinding enforcement is strictly applied inside `handleHttpRequest`.
    EndpointCtor.prototype.allowRequestsFromUnsafeWebContent = true;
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
    this.sessions.clear();
    this.registered = false;
    logger.debug("Unregistered Prism inbound MCP endpoint.");
  }

  public async handleHttpRequest(
    req: Record<string, unknown>,
  ): Promise<[number, Record<string, string>, string]> {
    const mode = this.getMode();
    const headers = (req.headers as Record<string, string> | undefined) ?? {};
    const hostHeader = getHeaderCaseInsensitive(headers, "host");
    const originHeader = getHeaderCaseInsensitive(headers, "origin").trim();
    const secFetchSite = getHeaderCaseInsensitive(headers, "sec-fetch-site").trim().toLowerCase();
    const acceptHeader = getHeaderCaseInsensitive(headers, "accept");
    const incomingSessionId = getHeaderCaseInsensitive(headers, "mcp-session-id").trim();
    const incomingProtocolHeader = getHeaderCaseInsensitive(headers, "mcp-protocol-version").trim();
    const remoteAddr = typeof req.remoteAddress === "string" ? req.remoteAddress : "";

    if (mode === "disabled") {
      return this.buildHttpResponse(
        403,
        JSON.stringify(buildMcpJsonRpcError(null, -32001, "Prism MCP server is disabled.")),
        { contentType: "application/json; charset=utf-8" },
      );
    }

    // Strict loopback & anti-CSRF / DNS-rebinding guard (FR-8.3)
    if (
      (remoteAddr && !isLoopbackAddress(remoteAddr)) ||
      (hostHeader && !isLoopbackAddress(hostHeader))
    ) {
      return this.buildHttpResponse(
        403,
        JSON.stringify(
          buildMcpJsonRpcError(null, -32001, "Only loopback (127.0.0.1) access is allowed."),
        ),
        { contentType: "application/json; charset=utf-8" },
      );
    }
    if (originHeader && !isAllowedLoopbackOrigin(originHeader)) {
      return this.buildHttpResponse(
        403,
        JSON.stringify(
          buildMcpJsonRpcError(null, -32001, "Cross-origin browser requests are blocked."),
        ),
        { contentType: "application/json; charset=utf-8" },
      );
    }
    // Block cross-site browser probes that omit Origin (e.g., no-cors GET/navigation probes)
    if (secFetchSite === "cross-site" && !originHeader) {
      return this.buildHttpResponse(
        403,
        JSON.stringify(
          buildMcpJsonRpcError(null, -32001, "Cross-site browser requests are blocked."),
        ),
        { contentType: "application/json; charset=utf-8" },
      );
    }

    const verifiedLoopbackOrigin = originHeader || undefined;
    const method = String(req.method ?? "POST").toUpperCase();

    if (method === "OPTIONS") {
      return this.buildHttpResponse(204, "", {
        loopbackOrigin: verifiedLoopbackOrigin,
        extraHeaders: { Allow: "POST, GET, DELETE, OPTIONS" },
      });
    }

    if (method === "DELETE") {
      if (incomingSessionId) {
        this.sessions.delete(incomingSessionId);
      }
      return this.buildHttpResponse(204, "", {
        loopbackOrigin: verifiedLoopbackOrigin,
      });
    }

    if (method === "GET") {
      // Per MCP Streamable HTTP spec (2025-03-26+), servers that do not expose a GET SSE
      // notification stream MUST return HTTP 405 Method Not Allowed when a client requests
      // `Accept: text/event-stream`, so SDKs (`@modelcontextprotocol/sdk`, `mcp-remote`,
      // Codex `rmcp`, Python `mcp`) skip SSE cleanly without throwing or reconnect-looping.
      if (acceptHeaderRequestsEventStream(acceptHeader)) {
        return this.buildHttpResponse(
          405,
          JSON.stringify(
            buildMcpJsonRpcError(
              null,
              -32000,
              "GET SSE event stream is not offered on this endpoint; send JSON-RPC requests via POST.",
            ),
          ),
          {
            contentType: "application/json; charset=utf-8",
            loopbackOrigin: verifiedLoopbackOrigin,
            extraHeaders: { Allow: "POST, DELETE, OPTIONS" },
          },
        );
      }

      // Friendly JSON health / discovery metadata for plain curl or browser checks
      return this.buildHttpResponse(
        200,
        JSON.stringify({
          ok: true,
          name: "zotero-prism",
          title: "Zotero Prism",
          version: getPrismVersion(),
          transport: "streamable-http",
          protocolVersion: MCP_LATEST_PROTOCOL_VERSION,
          supportedProtocolVersions: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
          mode,
          toolCount: this.getPermittedToolCount(mode),
          endpoint: this.getEndpointUrl(),
        }),
        {
          contentType: "application/json; charset=utf-8",
          loopbackOrigin: verifiedLoopbackOrigin,
          extraHeaders: { "MCP-Protocol-Version": MCP_LATEST_PROTOCOL_VERSION },
        },
      );
    }

    if (method !== "POST") {
      return this.buildHttpResponse(
        405,
        JSON.stringify(buildMcpJsonRpcError(null, -32000, `Unsupported HTTP method "${method}".`)),
        {
          contentType: "application/json; charset=utf-8",
          loopbackOrigin: verifiedLoopbackOrigin,
          extraHeaders: { Allow: "POST, GET, DELETE, OPTIONS" },
        },
      );
    }

    let parsedPayload: unknown;
    try {
      const rawData = req.data;
      parsedPayload = typeof rawData === "string" ? JSON.parse(rawData) : rawData;
    } catch {
      return this.buildHttpResponse(
        400,
        JSON.stringify(buildMcpJsonRpcError(null, -32700, "Invalid JSON-RPC request body.")),
        {
          contentType: "application/json; charset=utf-8",
          loopbackOrigin: verifiedLoopbackOrigin,
        },
      );
    }

    const isBatch = Array.isArray(parsedPayload);
    if (isBatch && (parsedPayload as unknown[]).length === 0) {
      return this.buildHttpResponse(
        400,
        JSON.stringify(buildMcpJsonRpcError(null, -32600, "Empty JSON-RPC batch is not allowed.")),
        {
          contentType: "application/json; charset=utf-8",
          loopbackOrigin: verifiedLoopbackOrigin,
        },
      );
    }

    const items: unknown[] = isBatch ? (parsedPayload as unknown[]) : [parsedPayload];
    const trackedSession = incomingSessionId ? this.sessions.get(incomingSessionId) : undefined;
    let activeSessionId = incomingSessionId;
    let activeProtocolVersion =
      trackedSession?.protocolVersion ??
      (incomingProtocolHeader
        ? negotiateMcpProtocolVersion(incomingProtocolHeader)
        : MCP_LATEST_PROTOCOL_VERSION);

    const responses: JsonRpcResponse[] = [];
    for (const item of items) {
      if (isRpcNotificationOrClientResponse(item)) {
        // Notifications (including `notifications/initialized`, `notifications/cancelled`)
        // and client responses expect no JSON-RPC response object.
        continue;
      }

      if (!item || typeof item !== "object" || Array.isArray(item)) {
        if (!isBatch) {
          return this.buildHttpResponse(
            400,
            JSON.stringify(buildMcpJsonRpcError(null, -32600, "Invalid JSON-RPC 2.0 envelope.")),
            {
              contentType: "application/json; charset=utf-8",
              loopbackOrigin: verifiedLoopbackOrigin,
            },
          );
        }
        responses.push(buildMcpJsonRpcError(null, -32600, "Invalid JSON-RPC 2.0 envelope."));
        continue;
      }

      const rpc = item as JsonRpcRequest;
      const id = rpc.id ?? null;
      if (rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") {
        if (!isBatch) {
          return this.buildHttpResponse(
            400,
            JSON.stringify(buildMcpJsonRpcError(id, -32600, "Invalid JSON-RPC 2.0 envelope.")),
            {
              contentType: "application/json; charset=utf-8",
              loopbackOrigin: verifiedLoopbackOrigin,
            },
          );
        }
        responses.push(buildMcpJsonRpcError(id, -32600, "Invalid JSON-RPC 2.0 envelope."));
        continue;
      }

      const handled = await this.dispatchJsonRpcRequest(rpc, mode);
      if (handled.sessionId) {
        activeSessionId = handled.sessionId;
      }
      if (handled.protocolVersion) {
        activeProtocolVersion = handled.protocolVersion;
      }
      responses.push(handled.response);
    }

    const extraHeaders: Record<string, string> = {
      "MCP-Protocol-Version": activeProtocolVersion,
    };
    if (activeSessionId) {
      extraHeaders["Mcp-Session-Id"] = activeSessionId;
    }

    // Per MCP Streamable HTTP spec, when POST contains only notifications or client responses,
    // return HTTP 202 Accepted with an empty body.
    if (responses.length === 0) {
      return this.buildHttpResponse(202, "", {
        loopbackOrigin: verifiedLoopbackOrigin,
        extraHeaders,
      });
    }

    const body = JSON.stringify(isBatch ? responses : responses[0]!);
    return this.buildHttpResponse(200, body, {
      contentType: "application/json; charset=utf-8",
      loopbackOrigin: verifiedLoopbackOrigin,
      extraHeaders,
    });
  }

  private async dispatchJsonRpcRequest(
    rpc: JsonRpcRequest,
    mode: InboundMcpMode,
  ): Promise<{
    response: JsonRpcResponse;
    sessionId?: string;
    protocolVersion?: string;
  }> {
    const id = rpc.id ?? null;

    if (rpc.method === "initialize") {
      const requestedVersion = rpc.params?.protocolVersion;
      const negotiatedVersion = negotiateMcpProtocolVersion(requestedVersion);
      const sessionId = this.createSession(negotiatedVersion);
      return {
        sessionId,
        protocolVersion: negotiatedVersion,
        response: buildMcpJsonRpcSuccess(id, {
          protocolVersion: negotiatedVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: "zotero-prism",
            title: "Zotero Prism",
            version: getPrismVersion(),
          },
          instructions:
            "Local Zotero library and PDF research tools exposed by Prism. Use search_library_metadata, search_library_fulltext, or semantic_search_library to find papers, then read_paper_pages, get_paper_annotations, or get_paper_notes to read grounded details. Mutating tools may require confirmation in Zotero.",
        }),
      };
    }

    if (
      rpc.method === "ping" ||
      rpc.method === "notifications/initialized" ||
      rpc.method === "logging/setLevel"
    ) {
      return { response: buildMcpJsonRpcSuccess(id, {}) };
    }

    // Optional MCP probe methods queried automatically by several AI clients (Cursor,
    // Gemini CLI, Codex, Cline, Cherry Studio) right after `initialize`.
    if (rpc.method === "resources/list") {
      return { response: buildMcpJsonRpcSuccess(id, { resources: [] }) };
    }
    if (rpc.method === "resources/templates/list") {
      return { response: buildMcpJsonRpcSuccess(id, { resourceTemplates: [] }) };
    }
    if (rpc.method === "prompts/list") {
      return { response: buildMcpJsonRpcSuccess(id, { prompts: [] }) };
    }
    if (rpc.method === "completion/complete") {
      return {
        response: buildMcpJsonRpcSuccess(id, { completion: { values: [], hasMore: false } }),
      };
    }

    if (rpc.method === "tools/list") {
      const tools = INBOUND_MCP_TOOLS.filter((t) => isToolPermitted(t, mode)).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: t.annotations,
      }));
      return { response: buildMcpJsonRpcSuccess(id, { tools }) };
    }

    if (rpc.method === "tools/call") {
      const params = rpc.params && typeof rpc.params === "object" ? rpc.params : {};
      const toolName = typeof params.name === "string" ? params.name.trim() : "";
      if (!toolName) {
        return {
          response: buildMcpJsonRpcError(id, -32602, "Missing required tool name in tools/call."),
        };
      }
      const rawArgs = params.arguments;
      const args =
        rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
          ? (rawArgs as Record<string, unknown>)
          : {};
      const toolDef = INBOUND_MCP_TOOLS.find((t) => t.name === toolName);
      if (!toolDef || !isToolPermitted(toolDef, mode)) {
        return {
          response: buildMcpJsonRpcError(
            id,
            -32601,
            `Tool "${toolName}" is not permitted under current MCP mode ("${mode}").`,
          ),
        };
      }

      try {
        const resultObj = await this.executeInboundTool(toolName, args, mode);
        const rec =
          resultObj && typeof resultObj === "object"
            ? (resultObj as { error?: unknown; ok?: unknown })
            : {};
        return {
          response: buildMcpJsonRpcSuccess(id, {
            content: [{ type: "text", text: JSON.stringify(resultObj, null, 2) }],
            isError: Boolean(rec.error || rec.ok === false),
          }),
        };
      } catch (err) {
        return {
          response: buildMcpJsonRpcSuccess(id, {
            content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
            isError: true,
          }),
        };
      }
    }

    return {
      response: buildMcpJsonRpcError(id, -32601, `Unknown MCP method "${rpc.method}".`),
    };
  }

  /**
   * Executes a real loopback HTTP Streamable HTTP handshake against the live endpoint
   * (`POST initialize` → `POST notifications/initialized` (202) → `GET text/event-stream` (405)
   * → `POST tools/list` (200) → `DELETE` (204)) so users can verify end-to-end connectivity
   * from Settings.
   */
  public async runSelfTest(): Promise<InboundMcpTestResult> {
    const endpointUrl = this.getEndpointUrl();
    const mode = this.getMode();
    if (mode === "disabled") {
      return {
        ok: false,
        endpointUrl,
        message: "Local MCP server is disabled. Select a permission mode first.",
      };
    }

    const startedAt = Date.now();
    const doFetch = async (
      method: string,
      headers: Record<string, string>,
      body?: string,
    ): Promise<{ status: number; getHeader: (name: string) => string; text: string }> => {
      if (typeof fetch === "function") {
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
        try {
          const resp = await fetch(endpointUrl, {
            method,
            headers,
            body,
            signal: controller?.signal,
          });
          const text = await resp.text();
          return {
            status: resp.status,
            getHeader: (name) => resp.headers.get(name) ?? "",
            text,
          };
        } finally {
          if (timer) clearTimeout(timer);
        }
      }

      const zoteroHttp =
        typeof Zotero !== "undefined"
          ? (
              Zotero as unknown as {
                HTTP?: {
                  request?: (
                    m: string,
                    u: string,
                    opts: Record<string, unknown>,
                  ) => Promise<{
                    status: number;
                    responseText?: string;
                    getResponseHeader?: (name: string) => string | null;
                  }>;
                };
              }
            ).HTTP
          : undefined;
      if (zoteroHttp && typeof zoteroHttp.request === "function") {
        const xhr = await zoteroHttp.request(method, endpointUrl, {
          headers,
          body,
          timeout: 5000,
          noCache: true,
          successCodes: false,
          logBodyLength: 0,
        });
        return {
          status: Number(xhr?.status ?? 0),
          getHeader: (name) => xhr?.getResponseHeader?.(name) ?? "",
          text: String(xhr?.responseText ?? ""),
        };
      }
      throw new Error("No local HTTP client available in this environment.");
    };

    try {
      // 1. Initialize handshake
      const initResp = await doFetch(
        "POST",
        {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: MCP_LATEST_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: "prism-self-test", version: getPrismVersion() },
          },
        }),
      );
      if (initResp.status !== 200) {
        return {
          ok: false,
          endpointUrl,
          message: `Initialize returned HTTP ${initResp.status}: ${initResp.text.slice(0, 160)}`,
        };
      }
      const initJson = JSON.parse(initResp.text) as {
        result?: { protocolVersion?: string };
        error?: { message?: string };
      };
      if (initJson.error) {
        return {
          ok: false,
          endpointUrl,
          message: initJson.error.message ?? "Initialize returned a JSON-RPC error.",
        };
      }
      const negotiatedVersion = initJson.result?.protocolVersion ?? MCP_LATEST_PROTOCOL_VERSION;
      const sessionId = initResp.getHeader("mcp-session-id").trim();
      const sessionHeaders: Record<string, string> = {
        "MCP-Protocol-Version": negotiatedVersion,
        ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
      };

      // 2. Notification ack (expects HTTP 202 Accepted)
      const notifResp = await doFetch(
        "POST",
        {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...sessionHeaders,
        },
        JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      );
      if (notifResp.status !== 202 && notifResp.status !== 204 && notifResp.status !== 200) {
        return {
          ok: false,
          endpointUrl,
          message: `notifications/initialized returned unexpected HTTP ${notifResp.status}.`,
        };
      }

      // 3. Streamable HTTP GET SSE probe (expects HTTP 405 Method Not Allowed)
      const sseProbeResp = await doFetch("GET", {
        Accept: "text/event-stream",
        ...sessionHeaders,
      });
      if (sseProbeResp.status !== 405) {
        return {
          ok: false,
          endpointUrl,
          message: `GET text/event-stream probe returned HTTP ${sseProbeResp.status} (expected 405).`,
        };
      }

      // 4. List exposed tools
      const listResp = await doFetch(
        "POST",
        {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          ...sessionHeaders,
        },
        JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
      );
      if (listResp.status !== 200) {
        return {
          ok: false,
          endpointUrl,
          message: `tools/list returned HTTP ${listResp.status}.`,
        };
      }
      const listJson = JSON.parse(listResp.text) as {
        result?: { tools?: unknown[] };
      };
      const toolCount = Array.isArray(listJson.result?.tools) ? listJson.result!.tools!.length : 0;

      // 5. Terminate session cleanly (DELETE)
      await doFetch("DELETE", sessionHeaders).catch(() => undefined);

      const latencyMs = Math.max(1, Date.now() - startedAt);
      return {
        ok: true,
        endpointUrl,
        protocolVersion: negotiatedVersion,
        toolCount,
        latencyMs,
        message: `Reachable (${toolCount} tools · MCP ${negotiatedVersion} · ${latencyMs} ms)`,
      };
    } catch (err) {
      return {
        ok: false,
        endpointUrl,
        message: `Could not reach ${endpointUrl}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  private async executeInboundTool(
    toolName: string,
    args: Record<string, unknown>,
    mode: InboundMcpMode,
  ): Promise<unknown> {
    const win = (resolveMainWindowFromContext() ?? null) as Window;
    const activeCtx = win ? detectReadingContext(win) : null;
    const rawLibId =
      typeof args.libraryID === "number" && Number.isInteger(args.libraryID) && args.libraryID > 0
        ? args.libraryID
        : undefined;
    const libraryID = rawLibId ?? activeCtx?.libraryID ?? Zotero.Libraries.userLibraryID;

    const safeField = (item: Zotero.Item, field: string): string => {
      try {
        return String(item.getField?.(field) ?? "").trim();
      } catch {
        return "";
      }
    };

    if (toolName === "get_active_paper_metadata") {
      const targetKey =
        (typeof args.itemKey === "string" && args.itemKey.trim()) || activeCtx?.itemKey || "";
      if (!targetKey) {
        return { error: "No active paper or itemKey provided." };
      }
      const rawItem = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, targetKey);
      if (!rawItem || rawItem.deleted) {
        return { error: `Paper item "${targetKey}" not found.` };
      }
      const item =
        rawItem.isAttachment?.() && rawItem.parentItem && !rawItem.parentItem.deleted
          ? rawItem.parentItem
          : rawItem;
      const taxonomy = await libraryMutationManager.getLibraryTaxonomy(libraryID);
      const colById = new Map(taxonomy.collections.map((c) => [c.key, c]));
      const collections: Array<{ key: string; name: string; path: string }> = [];
      for (const colId of item.getCollections?.() ?? []) {
        const col = Zotero.Collections.get(colId);
        if (col && !col.deleted) {
          const meta = colById.get(col.key);
          collections.push({
            key: col.key,
            name: col.name,
            path: meta?.path ?? col.name,
          });
        }
      }
      return {
        itemKey: item.key,
        libraryID,
        itemType: item.itemType,
        title: safeField(item, "title"),
        authors: (item.getCreators?.() ?? [])
          .map((c) => [c.firstName, c.lastName].filter(Boolean).join(" ").trim())
          .filter(Boolean),
        date: safeField(item, "date"),
        publicationTitle:
          safeField(item, "publicationTitle") ||
          safeField(item, "proceedingsTitle") ||
          safeField(item, "conferenceName") ||
          safeField(item, "bookTitle") ||
          safeField(item, "repository"),
        DOI: safeField(item, "DOI"),
        url: safeField(item, "url"),
        abstract: safeField(item, "abstractNote"),
        tags: (item.getTags?.() ?? [])
          .map((t) => t.tag)
          .filter((t) => Boolean(t) && !t.startsWith("_ai_")),
        collections,
      };
    }

    if (toolName === "search_library_metadata") {
      const hits = await searchStructuredLibrary(
        win,
        {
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
        },
        libraryID,
      );
      return { count: hits.length, papers: hits };
    }

    if (toolName === "search_library_fulltext") {
      const fulltextQuery = String(args.fulltextQuery ?? args.query ?? "").trim();
      if (!fulltextQuery) {
        return { error: "Missing required fulltextQuery parameter." };
      }
      const hits = await searchStructuredLibrary(
        win,
        {
          fulltextQuery,
          collectionKey: typeof args.collectionKey === "string" ? args.collectionKey : undefined,
          tag: typeof args.tag === "string" ? args.tag : undefined,
          limit: Number(args.limit) || 10,
        },
        libraryID,
      );
      return { count: hits.length, papers: hits };
    }

    if (toolName === "semantic_search_library") {
      let resolvedCollectionKey =
        typeof args.collectionKey === "string" && args.collectionKey.trim()
          ? args.collectionKey.trim()
          : undefined;
      let resolvedCollectionKeys: string[] | undefined;
      if (resolvedCollectionKey) {
        const taxonomy = await libraryMutationManager.getLibraryTaxonomy(libraryID);
        const resolved = resolveCollectionReferences([resolvedCollectionKey], taxonomy.collections, {
          createIfMissing: false,
        });
        const matched = resolved.matched[0];
        if (matched?.key) {
          resolvedCollectionKey = matched.key;
          resolvedCollectionKeys = getDescendantCollectionKeys(matched.key, taxonomy.collections);
        }
      }
      return semanticIndexManager.hybridSearch(String(args.query ?? ""), {
        tier: args.tier === "tier1" || args.tier === "tier2" ? args.tier : "all",
        collectionKey: resolvedCollectionKey,
        collectionKeys: resolvedCollectionKeys,
        tag: typeof args.tag === "string" ? args.tag : undefined,
        limit: Number(args.limit) || 10,
      });
    }

    if (toolName === "get_paper_annotations") {
      const targetKey =
        (typeof args.itemKey === "string" && args.itemKey.trim()) || activeCtx?.itemKey || "";
      if (!targetKey) {
        return { error: "No active paper or itemKey provided." };
      }
      const rawType = typeof args.annotationType === "string" ? args.annotationType : "all";
      const { results } = await annotationManager.searchPaperAnnotations(
        win,
        {
          itemKey: targetKey,
          text: typeof args.text === "string" ? args.text : undefined,
          comment: typeof args.comment === "string" ? args.comment : undefined,
          tag: typeof args.tag === "string" ? args.tag : undefined,
          color: typeof args.color === "string" ? args.color : undefined,
          annotationType: rawType as "all" | AnnotationKind,
          libraryID,
          limit: Number(args.limit) || 40,
        },
        libraryID,
      );
      return { itemKey: targetKey, count: results.length, annotations: results };
    }

    if (toolName === "search_annotations") {
      const rawType = typeof args.annotationType === "string" ? args.annotationType : "all";
      const { results } = await annotationManager.searchLibraryAnnotations(
        {
          text: typeof args.text === "string" ? args.text : undefined,
          comment: typeof args.comment === "string" ? args.comment : undefined,
          tag: typeof args.tag === "string" ? args.tag : undefined,
          color: typeof args.color === "string" ? args.color : undefined,
          annotationType: rawType as "all" | AnnotationKind,
          author: typeof args.author === "string" ? args.author : undefined,
          collectionKey: typeof args.collectionKey === "string" ? args.collectionKey : undefined,
          libraryID,
          limit: Number(args.limit) || 25,
        },
        libraryID,
      );
      return { count: results.length, annotations: results };
    }

    if (toolName === "get_paper_notes") {
      const itemKey = String(args.itemKey ?? "").trim() || activeCtx?.itemKey || "";
      const rawItem = itemKey
        ? await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey)
        : false;
      const item =
        rawItem && rawItem.isAttachment?.() && rawItem.parentItem && !rawItem.parentItem.deleted
          ? rawItem.parentItem
          : rawItem;
      if (!item || item.deleted || !item.isRegularItem?.()) {
        return { error: `Paper item "${itemKey}" not found.` };
      }
      const maxNotes = Math.min(25, Math.max(1, Number(args.maxNotes) || 10));
      const noteIds = (item.getNotes?.() ?? []).slice(0, maxNotes);
      const itemsApi = Zotero.Items as unknown as {
        getAsync?: (ids: number[]) => Promise<Zotero.Item[]>;
      };
      let loadedNotes: Zotero.Item[] = [];
      if (noteIds.length > 0 && typeof itemsApi.getAsync === "function") {
        try {
          const res = await itemsApi.getAsync(noteIds);
          if (Array.isArray(res)) loadedNotes = res;
        } catch {
          // Fall back to synchronous get below
        }
      }
      if (loadedNotes.length === 0) {
        loadedNotes = noteIds
          .map((id) => Zotero.Items.get(id))
          .filter((n): n is Zotero.Item => Boolean(n && typeof n === "object"));
      }
      const notes = loadedNotes
        .filter((n): n is Zotero.Item => {
          if (!n || n.deleted) return false;
          if (
            n.hasTag?.(PRISM_CHAT_STORE_TAG) ||
            n.hasTag?.(PRISM_WORKSPACE_TAG) ||
            n.hasTag?.(PRISM_BRIEF_TAG)
          ) {
            return false;
          }
          const html = String(n.getNote?.() ?? "");
          return !html.includes('data-prism-chat-store="1"') && !html.includes('data-prism-brief="1"');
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
      const itemKey = String(args.itemKey ?? "").trim() || activeCtx?.itemKey || "";
      const item = itemKey
        ? await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey)
        : false;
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
      const note = await libraryMutationManager.readNoteByKey(
        String(args.noteKey ?? ""),
        libraryID,
      );
      return note ?? { error: "Note not found." };
    }

    if (toolName === "list_library_taxonomy") {
      return libraryMutationManager.getLibraryTaxonomy(libraryID);
    }

    if (toolName === "inspect_library_metadata_issues") {
      const itemKeys = Array.isArray(args.itemKeys)
        ? args.itemKeys.map((k) => String(k ?? "").trim()).filter(Boolean)
        : undefined;
      const lookupExternal = Boolean(args.lookupExternal);
      let excludeItemPredicate: ((item: Zotero.Item) => boolean) | undefined;
      if (lookupExternal) {
        const privacyConfig = getPrivacyGuardConfig();
        if (isPrivacyGuardActive(privacyConfig)) {
          const hierarchy = listLibraryCollectionsWithHierarchyStrict(libraryID);
          excludeItemPredicate = (it) =>
            isZoteroItemBlockedForCloudProvider(it, EXTERNAL_METADATA_PRIVACY_PROBE_URL, {
              config: privacyConfig,
              allCollections: hierarchy.collections,
              hierarchyFailed: hierarchy.failed,
            });
        }
      }
      const report = await libraryMutationManager.inspectMetadataIssues({
        itemKeys,
        collectionKey: typeof args.collectionKey === "string" ? args.collectionKey : undefined,
        lookupExternal,
        limit: Number(args.limit) || 10,
        libraryID,
        excludeItemPredicate,
      });
      return { count: report.length, items: report };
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
        libraryID,
      });
    }

    if (toolName === "edit_note") {
      const noteKey = String(args.noteKey ?? "").trim();
      const findText = String(args.findText ?? "");
      const replaceText = String(args.replaceText ?? "");
      const ok = confirmInboundMutation(
        "Prism MCP Approval Request",
        `An external MCP client wants to edit Zotero note "${noteKey}". Allow this change?`,
      );
      if (!ok) return { error: "Denied by Zotero user." };
      const proposed = await libraryMutationManager.proposeEditNote({
        noteKey,
        findText,
        replaceText,
        occurrenceIndex: parseEditNoteOccurrenceIndex(args.occurrenceIndex),
        summary: typeof args.summary === "string" ? args.summary : undefined,
        libraryID,
      });
      if (proposed.error || !proposed.proposal) return { error: proposed.error ?? "Failed." };
      const committed = await libraryMutationManager.commitProposal(proposed.proposal.id, {
        libraryID,
      });
      return {
        ok: committed?.status === "committed",
        appliedCount: committed?.appliedCount ?? 0,
        ...(committed?.error ? { error: committed.error } : {}),
      };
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
      const proposed = await libraryMutationManager.proposeManageTags({ changes, libraryID });
      if (proposed.error || !proposed.proposal) return { error: proposed.error ?? "Failed." };
      const committed = await libraryMutationManager.commitProposal(proposed.proposal.id, {
        libraryID,
      });
      return {
        ok: committed?.status === "committed",
        appliedCount: committed?.appliedCount ?? 0,
        ...(committed?.error ? { error: committed.error } : {}),
      };
    }

    if (toolName === "assign_collections") {
      const assignments = Array.isArray(args.assignments)
        ? (args.assignments as Array<{
            itemKey: string;
            addCollections?: string[];
            removeCollections?: string[];
            createIfMissing?: boolean;
          }>)
        : [];
      const ok = confirmInboundMutation(
        "Prism MCP Approval Request",
        `An external MCP client wants to update collection memberships for ${assignments.length} Zotero item(s). Allow this change?`,
      );
      if (!ok) return { error: "Denied by Zotero user." };
      const proposed = await libraryMutationManager.proposeAssignCollections({
        summary: typeof args.summary === "string" ? args.summary : undefined,
        createIfMissing: Boolean(args.createIfMissing),
        assignments,
        libraryID,
      });
      if (proposed.error || !proposed.proposal) {
        return {
          error: proposed.error ?? "Failed.",
          ...(proposed.unresolvedCollections
            ? { unresolvedCollections: proposed.unresolvedCollections }
            : {}),
        };
      }
      const committed = await libraryMutationManager.commitProposal(proposed.proposal.id, {
        libraryID,
      });
      return {
        ok: committed?.status === "committed",
        appliedCount: committed?.appliedCount ?? 0,
        ...(committed?.error ? { error: committed.error } : {}),
      };
    }

    if (toolName === "update_metadata") {
      const rawUpdates = Array.isArray(args.updates)
        ? (args.updates as Array<{
            itemKey: string;
            fields?: Record<string, unknown>;
            authors?: string[];
            itemType?: string;
            autoLookupExternal?: boolean;
            overwriteExisting?: boolean;
          }>)
        : [];
      const ok = confirmInboundMutation(
        "Prism MCP Approval Request",
        `An external MCP client wants to update bibliographic metadata on ${rawUpdates.length} Zotero item(s). Allow this change?`,
      );
      if (!ok) return { error: "Denied by Zotero user." };

      // Fail-closed privacy guard before any external Crossref/arXiv lookup
      let updates = rawUpdates;
      if (rawUpdates.some((u) => u.autoLookupExternal)) {
        const privacyConfig = getPrivacyGuardConfig();
        if (isPrivacyGuardActive(privacyConfig)) {
          const hierarchy = listLibraryCollectionsWithHierarchyStrict(libraryID);
          updates = await Promise.all(
            rawUpdates.map(async (u) => {
              if (!u.autoLookupExternal) return u;
              try {
                const it = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, u.itemKey);
                const blocked = isZoteroItemBlockedForCloudProvider(
                  it || null,
                  EXTERNAL_METADATA_PRIVACY_PROBE_URL,
                  {
                    config: privacyConfig,
                    allCollections: hierarchy.collections,
                    hierarchyFailed: hierarchy.failed,
                  },
                );
                return blocked ? { ...u, autoLookupExternal: false } : u;
              } catch {
                return { ...u, autoLookupExternal: false };
              }
            }),
          );
        }
      }

      const proposed = await libraryMutationManager.proposeUpdateMetadata({
        summary: typeof args.summary === "string" ? args.summary : undefined,
        updates,
        libraryID,
      });
      if (proposed.error || !proposed.proposal) {
        return { error: proposed.error ?? "Failed." };
      }
      const committed = await libraryMutationManager.commitProposal(proposed.proposal.id, {
        libraryID,
      });
      return {
        ok: committed?.status === "committed",
        appliedCount: committed?.appliedCount ?? 0,
        ...(committed?.error ? { error: committed.error } : {}),
      };
    }

    return { error: `Unsupported tool "${toolName}".` };
  }

  public destroy(): void {
    this.unregisterEndpoint();
  }
}

export const inboundMcpServer = new InboundMcpServer();
